// Opt-in isolated PostgreSQL test for 0057 team submissions. Never connects to production.
// Run: PGLITE_MODULE=<path to @electric-sql/pglite dist/index.js> node tests/submissions.db.mjs
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const db = new PGlite();
// Minimal stand-ins for the Supabase pieces and earlier tables that 0057 relies on.
await db.exec(`
create role anon; create role authenticated; create publication supabase_realtime;
create schema auth; create schema extensions; create schema net; create schema commercial_access_private;
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
grant usage on schema auth, net to anon, authenticated;
create table net.calls(body jsonb);
create function net.http_post(url text, body jsonb) returns bigint language sql as $$ insert into net.calls values (body); select 1::bigint $$;
create table public.commercial_deals(id uuid primary key default gen_random_uuid(), slug text, title text);
create table public.commercial_owners(email text primary key);
create table public.commercial_members(deal_id uuid, email text, role text, status text default 'active', ntfy_topic text, display_name text);
create table public.commercial_activity(deal_id uuid, actor_email text, actor_role text, kind text, summary text, visibility text);
create table public.commercial_comps(id uuid primary key default gen_random_uuid(), deal_id uuid not null, address text not null, units int not null, sale_price numeric not null,
  created_at timestamptz default now(), sale_date date, source text not null default '', city text, distance_mi numeric, source_kind text, added_by_role text);
create function public.commercial_jwt_email() returns text language sql stable as $$ select lower(coalesce(auth.jwt()->>'email', '')) $$;
create function public.commercial_member_role(p_deal uuid) returns text language sql stable security definer set search_path = public as $$
  select case when exists (select 1 from commercial_owners where email = public.commercial_jwt_email()) then 'owner'
    else (select role from commercial_members where deal_id = p_deal and email = public.commercial_jwt_email() and status = 'active') end $$;
create function public.commercial_actor_name(p_deal uuid) returns text language sql stable security definer set search_path = public as $$
  select coalesce((select display_name from commercial_members where deal_id = p_deal and email = public.commercial_jwt_email()), '') $$;
create function public.commercial_record(p_deal uuid, p_kind text, p_summary text, p_visibility text) returns void language plpgsql security definer set search_path = public as $$
begin insert into commercial_activity values (p_deal, public.commercial_jwt_email(), public.commercial_member_role(p_deal), p_kind, p_summary, p_visibility); end $$;
grant execute on all functions in schema public to authenticated;
grant select on public.commercial_comps to authenticated;
`);
await db.exec(readFileSync(new URL('../supabase/migrations/0057_team_submissions.sql', import.meta.url), 'utf8'));

const did = (await db.query("insert into public.commercial_deals(slug,title) values ('charlotte','Charlotte') returning id")).rows[0].id;
const did2 = (await db.query("insert into public.commercial_deals(slug,title) values ('other','Other') returning id")).rows[0].id;
await db.query("insert into public.commercial_owners values ('owner@test.invalid')");
const people = { realtor: 1, reviewer: 2, lender: 3, seller: 4, viewer: 5 };
for (const [role, n] of Object.entries(people)) {
  await db.query('insert into public.commercial_members(deal_id,email,role,ntfy_topic,display_name) values($1,$2,$3,$4,$5)', [did, `${role}@test.invalid`, role, `t-${role}`, `${role} name`]);
}
const uid = (n) => '00000000-0000-0000-0000-' + String(n).padStart(12, '0');
const as = async (role) => {
  await db.exec('reset role');
  const n = role === 'owner' ? 9 : people[role];
  await db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: uid(n), email: `${role}@test.invalid` })]);
  await db.exec('set role authenticated');
};
const save = (deal, id, kind, title, body, data) => db.query('select public.commercial_submission_save($1,$2,$3,$4,$5,$6) v', [deal, id, kind, title, body, data]).then((r) => r.rows[0].v);
const count = async () => (await db.query('select count(*)::int c from public.commercial_submissions')).rows[0].c;
let checks = 0;

await as('realtor');
const comp = await save(did, null, 'comp', '', 'Sold fast', { address: 'Test 1 Main St', units: '8', sale_price: '640000', sale_date: '2026-05-01', city: 'Erwin' });
assert.equal(comp.status, 'sent'); assert.equal(comp.data.units, 8); assert.equal(comp.author_role, 'realtor'); checks += 3;
const note = await save(did, null, 'note', 'Roof', 'Roof looks newer than listed', {});
const offer = await save(did, null, 'offer', 'Counter', '', { changes: [{ label: 'Price', from: 275000, to: 260000 }], summary: 'x' });
assert.equal(offer.data.changes[0].to, 260000); checks++;
for (const [kind, data, body] of [
  ['comp', { address: 'X St', units: 'abc', sale_price: '5' }, ''],
  ['comp', { address: 'X St', units: '4', sale_price: '1e9x' }, ''],
  ['comp', { address: 'X St', units: '4', sale_price: '500000', sale_date: 'soon' }, ''],
  ['offer', { changes: [{ label: 'Price', to: '260k' }] }, ''],
  ['offer', { changes: [] }, ''],
  ['note', {}, '   '],
  ['terms', { program: 'bridge', fields: {} }, ''],
  ['bogus', {}, 'x'],
]) {
  await assert.rejects(save(did, null, kind, '', body, data), /must|needs|Change|Write|Fill|Unknown/); checks++;
}
await assert.rejects(db.query("insert into public.commercial_submissions(deal_id,author_uid,author_email,author_role,kind) values($1,$2,'x','realtor','note')", [did, uid(1)]), { code: '42501' }); checks++;
await assert.rejects(db.query("update public.commercial_submissions set status='accepted'"), { code: '42501' }); checks++;
await assert.rejects(save(did2, null, 'note', '', 'wrong deal', {}), { code: '42501' }); checks++;
assert.equal(await count(), 3); checks++;
await assert.rejects(db.query("select public.commercial_submission_decide($1,'accepted','')", [comp.id]), { code: '42501' }); checks++;
const edited = await save(did, note.id, 'note', 'Roof', 'Roof is newer, maybe 5 years', {});
assert.equal(edited.body, 'Roof is newer, maybe 5 years'); checks++;

await as('lender');
const terms = await save(did, null, 'terms', '', '', { program: 'bridge', program_label: 'Bridge loan', fields: { Rate: '11%', Points: '2' } });
assert.equal(terms.data.fields.Rate, '11%'); checks++;
assert.equal(await count(), 1); checks++; // sees only their own
await assert.rejects(save(did, note.id, 'note', '', 'hijack', {}), { code: '42501' }); checks++;

await as('reviewer');
assert.equal(await count(), 0); checks++;
await as('seller');
await assert.rejects(save(did, null, 'note', '', 'hi', {}), { code: '42501' }); checks++;
await as('viewer');
await assert.rejects(save(did, null, 'note', '', 'hi', {}), { code: '42501' }); checks++;
assert.equal(await count(), 0); checks++;

await as('owner');
assert.equal(await count(), 4); checks++;
await db.exec('reset role');
const compsBefore = (await db.query('select count(*)::int c from public.commercial_comps')).rows[0].c;
await as('owner');
const acc = (await db.query("select public.commercial_submission_decide($1,'accepted','Good one') v", [comp.id])).rows[0].v;
assert.equal(acc.status, 'accepted'); assert.ok(acc.accepted_comp_id); checks += 2;
const again = (await db.query("select public.commercial_submission_decide($1,'accepted','') v", [comp.id])).rows[0].v;
assert.equal(again.accepted_comp_id, acc.accepted_comp_id); checks++;
const off = (await db.query("select public.commercial_submission_decide($1,'accepted','') v", [offer.id])).rows[0].v;
assert.equal(off.accepted_comp_id, null); checks++;
await assert.rejects(db.query("select public.commercial_submission_decide($1,null,'')", [terms.id]), /Pick an answer/); checks++;
const rep = (await db.query("select public.commercial_submission_decide($1,null,'Can you do 10%?') v", [terms.id])).rows[0].v;
assert.equal(rep.status, 'sent'); assert.equal(rep.owner_reply, 'Can you do 10%?'); checks += 2;
await db.exec('reset role');
assert.equal((await db.query('select count(*)::int c from public.commercial_comps')).rows[0].c, compsBefore + 1); checks++;
const c = (await db.query('select * from public.commercial_comps where id=$1', [acc.accepted_comp_id])).rows[0];
assert.equal(c.units, 8); assert.equal(Number(c.sale_price), 640000); assert.equal(c.added_by_role, 'realtor'); checks += 3;
assert.ok((await db.query("select count(*)::int c from public.commercial_activity where kind='submission' and visibility='owner'")).rows[0].c >= 5); checks++;
assert.ok((await db.query("select count(*)::int c from net.calls where body->>'topic'='t-realtor'")).rows[0].c >= 1); checks++;

await as('realtor');
await assert.rejects(save(did, comp.id, 'comp', '', '', { address: 'Test 1 Main St', units: '9', sale_price: '640000' }), /Already answered/); checks++;
assert.equal(await count(), 3); checks++;
const seen = (await db.query('select owner_reply, status from public.commercial_submissions where id=$1', [comp.id])).rows[0];
assert.equal(seen.owner_reply, 'Good one'); assert.equal(seen.status, 'accepted'); checks += 2;
assert.equal((await db.query('select public.commercial_submission_delete($1) v', [note.id])).rows[0].v, true); checks++;
await assert.rejects(db.query('select public.commercial_submission_delete($1)', [comp.id]), { code: '42501' }); checks++;
assert.equal(await count(), 2); checks++;

await db.close();
console.log(`${checks} team submission permission, validation and accept assertions passed.`);
