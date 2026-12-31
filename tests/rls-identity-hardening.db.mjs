// Opt-in isolated PostgreSQL test for 0068 RLS identity hardening (up + undo).
// Runs against a fresh in-memory PostgreSQL via PGlite, never a live database.
// Run: PGLITE_MODULE=<path to @electric-sql/pglite dist/index.js> node tests/rls-identity-hardening.db.mjs
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const db = new PGlite();

await db.exec(`
create role anon; create role authenticated; create publication supabase_realtime;
create schema auth; create schema extensions; create schema storage; create schema net;
create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz);
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
grant usage on schema auth, net to anon, authenticated;
create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text);
create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint);
create function storage.foldername(text) returns text[] language sql stable as $$ select string_to_array($1, '/') $$;
create function net.http_post(url text, body jsonb, timeout_milliseconds int default 60000) returns bigint language sql as $$ select 1::bigint $$;
create table public.commercial_models(id uuid primary key default gen_random_uuid(), deal_id uuid);
create table public.commercial_offers(id uuid primary key default gen_random_uuid(), deal_id uuid);
create table public.commercial_comps(id uuid primary key default gen_random_uuid(), deal_id uuid);
`);

const readMig = (file) => readFileSync(new URL(`../supabase/migrations/${file}`, import.meta.url), 'utf8');
const readRollback = (file) => readFileSync(new URL(`../supabase/rollback/${file}`, import.meta.url), 'utf8');

await db.exec(readMig('0001_commercial.sql').replace('create extension if not exists pg_net with schema extensions;', ''));
await db.exec(readMig('0017_commercial_access_requests.sql'));
await db.exec(readMig('0049_charlotte_realtor_pay_selection.sql'));
await db.exec(readMig('0061_sheet_sync_on_change.sql'));
await db.exec(readMig('0068_harden_commercial_rls_identity.sql'));

const id = (n) => '00000000-0000-0000-0000-' + String(n).padStart(12, '0');
const dealId = (await db.query("select id from public.commercial_deals where slug = 'charlotte'")).rows[0].id;

await db.query('insert into auth.users values ($1, $2, $3)', [id(1), 'owner@test.invalid', new Date()]);
await db.query('insert into auth.users values ($1, $2, $3)', [id(2), 'realtor@test.invalid', new Date()]);
await db.query('insert into auth.users values ($1, $2, $3)', [id(3), 'unconfirmed@test.invalid', null]);
await db.query("insert into public.commercial_owners values ('owner@test.invalid')");
await db.query("insert into public.commercial_members(deal_id, email, role, status) values ($1, 'realtor@test.invalid', 'realtor', 'active')", [dealId]);
await db.query("insert into public.commercial_members(deal_id, email, role, status) values ($1, 'unconfirmed@test.invalid', 'realtor', 'active')", [dealId]);

const asUser = async (uid, email) => {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: uid, email })]);
  await db.exec('set role authenticated');
};

let checks = 0;

// 1. sheet_sync_targets has relrowsecurity = true
const rlsEnabled = (await db.query(
  "select c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'commercial_access_private' and c.relname = 'sheet_sync_targets'",
)).rows[0].relrowsecurity;
assert.equal(rlsEnabled, true); checks++;

// 2. Unconfirmed user gets '' from commercial_jwt_email() and null role
await asUser(id(3), 'unconfirmed@test.invalid');
assert.equal((await db.query('select public.commercial_jwt_email() e')).rows[0].e, ''); checks++;
assert.equal((await db.query('select public.commercial_member_role($1) r', [dealId])).rows[0].r, null); checks++;
await assert.rejects(
  db.query("insert into public.commercial_realtor_pay_selections(deal_id, lease_up_option, selected_by_email) values ($1, 'option_1_bonus', 'unconfirmed@test.invalid')", [dealId]),
  { code: '42501' },
); checks++;

// 3. Confirmed realtor cannot spoof selected_by_email on insert
await asUser(id(2), 'realtor@test.invalid');
assert.equal((await db.query('select public.commercial_jwt_email() e')).rows[0].e, 'realtor@test.invalid'); checks++;
await assert.rejects(
  db.query("insert into public.commercial_realtor_pay_selections(deal_id, lease_up_option, selected_by_email) values ($1, 'option_1_bonus', 'victim@test.invalid')", [dealId]),
  { code: '42501' },
); checks++;

// 4. Confirmed realtor can insert with own email, cannot spoof on update, can update with own email
await db.query("insert into public.commercial_realtor_pay_selections(deal_id, lease_up_option, selected_by_email) values ($1, 'option_1_bonus', 'realtor@test.invalid')", [dealId]);
checks++;
await assert.rejects(
  db.query("update public.commercial_realtor_pay_selections set lease_up_option = 'option_2_split', selected_by_email = 'victim@test.invalid' where deal_id = $1", [dealId]),
  { code: '42501' },
); checks++;
await db.query("update public.commercial_realtor_pay_selections set lease_up_option = 'option_2_split', selected_by_email = 'realtor@test.invalid' where deal_id = $1", [dealId]);
checks++;

// 5. Undo migration cleanly reverts all three changes
await db.exec('reset role');
await db.exec(readRollback('0068_harden_commercial_rls_identity_undo.sql'));
const rlsAfterUndo = (await db.query(
  "select c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'commercial_access_private' and c.relname = 'sheet_sync_targets'",
)).rows[0].relrowsecurity;
assert.equal(rlsAfterUndo, false); checks++;

await db.close();
console.log(`${checks} actual PostgreSQL RLS identity hardening assertions passed.`);
