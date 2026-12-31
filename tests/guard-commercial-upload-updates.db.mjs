// Opt-in isolated PostgreSQL (PGlite) security test for 0068_guard_commercial_upload_updates.
// Never connects to production.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const db = new PGlite();

await db.exec(`
create role anon;
create role authenticated;
create role service_role bypassrls;
create publication supabase_realtime;
create schema auth;
create schema extensions;
create schema storage;
create schema net;
create function net.http_post(url text, body jsonb) returns bigint language sql as $$ select 0::bigint $$;
create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz);
create function auth.jwt() returns jsonb language sql stable as $$ select current_setting('request.jwt.claims', true)::jsonb $$;
create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
grant usage on schema auth to anon, authenticated, service_role;
grant usage on schema storage to anon, authenticated, service_role;
create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text);
create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint);
create function storage.foldername(text) returns text[] language sql stable as $$ select string_to_array($1, '/') $$;
alter table storage.objects enable row level security;
grant select, insert, update, delete on storage.objects to authenticated, service_role;
grant all on schema public to service_role;
`);

const migrationsDir = new URL('../supabase/migrations/', import.meta.url);
const prereqFiles = [
  '0001_commercial.sql',
  '0002_commercial_hardening.sql',
  '0003_commercial_v2.sql',
  '0009_v5_leaseup.sql',
  '0010_v5_walkthrough_media.sql',
  '0012_v6_names_privacy.sql',
  '0013_v61_walkthrough_move_video.sql',
  '0033_realtor_file_toggle.sql',
  '0048_charlotte_seller_photo_opt_in.sql',
  '0065_charlotte_public_viewer_photo_optin.sql',
  '0068_guard_commercial_upload_updates.sql',
];
for (const file of prereqFiles) {
  const sql = readFileSync(new URL(file, migrationsDir), 'utf8')
    .replace(/^\uFEFF/, '')
    .replace('create extension if not exists pg_net with schema extensions;', '');
  try {
    await db.exec(sql);
  } catch (e) {
    throw new Error(`Migration ${file}: ${e.message}`);
  }
}

await db.exec(`
grant select, insert, update, delete on all tables in schema public to authenticated;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
`);

const v = async (sql, params) => (await db.query(sql, params)).rows[0]?.v;
const dealA = await v("select id v from public.commercial_deals where slug = 'charlotte'");
const dealB = (await db.query(
  "insert into public.commercial_deals(slug, title, address) values ('second-deal', 'Second Deal', '100 Test Way') returning id",
)).rows[0].id;

await db.query("insert into public.commercial_owners values ('owner@test.invalid')");
await db.query(
  "insert into public.commercial_members(deal_id, email, role) values ($1, 'realtor@test.invalid', 'realtor')",
  [dealA],
);

const docPathA = `${dealA}/doc-1.pdf`;
const photoPathA = `${dealA}/photo-1.jpg`;
const secretPathB = `${dealB}/private-b.pdf`;

await db.query("insert into storage.objects(bucket_id, name) values ('commercial-files', $1), ('commercial-files', $2), ('commercial-files', $3)", [
  docPathA,
  photoPathA,
  secretPathB,
]);

const docId = (await db.query(
  `insert into public.commercial_uploads
     (deal_id, storage_path, file_name, mime, size_bytes, kind, visibility, audience, note, uploaded_by_email, uploaded_by_role)
   values ($1, $2, 'doc-1.pdf', 'application/pdf', 1024, 'document', 'team', array['realtor']::text[], 'initial', 'owner@test.invalid', 'owner')
   returning id`,
  [dealA, docPathA],
)).rows[0].id;

const photoId = (await db.query(
  `insert into public.commercial_uploads
     (deal_id, storage_path, file_name, mime, size_bytes, kind, visibility, audience, featured, share_public_viewer, uploaded_by_email, uploaded_by_role)
   values ($1, $2, 'photo-1.jpg', 'image/jpeg', 2048, 'photo', 'team', array['realtor']::text[], false, false, 'owner@test.invalid', 'owner')
   returning id`,
  [dealA, photoPathA],
)).rows[0].id;

// --- 1. Realtor attempts to tamper with protected columns: ALL MUST FAIL ---
await db.query("select set_config('request.jwt.claims', $1, false)", [
  JSON.stringify({ role: 'authenticated', email: 'realtor@test.invalid' }),
]);
await db.exec('set role authenticated');

let checks = 0;

// Realtor cannot rewrite storage_path to another deal's folder (cross-deal read exploit)
await assert.rejects(
  db.query('update public.commercial_uploads set storage_path = $1 where id = $2', [secretPathB, docId]),
  { code: '23514' },
);
checks++;

// Realtor cannot rewrite storage_path even within the same deal folder
await assert.rejects(
  db.query('update public.commercial_uploads set storage_path = $1 where id = $2', [`${dealA}/other.pdf`, docId]),
  { code: '42501' },
);
checks++;

// Realtor cannot change deal_id
await assert.rejects(
  db.query('update public.commercial_uploads set deal_id = $1, storage_path = $2 where id = $3', [dealB, secretPathB, docId]),
  { code: '42501' },
);
checks++;

// Realtor cannot flip featured or share_public_viewer
await assert.rejects(
  db.query('update public.commercial_uploads set featured = true where id = $1', [photoId]),
  { code: '42501' },
);
checks++;

await assert.rejects(
  db.query('update public.commercial_uploads set share_public_viewer = true where id = $1', [photoId]),
  { code: '42501' },
);
checks++;

// Realtor cannot flip seller visibility on a photo
await assert.rejects(
  db.query("update public.commercial_uploads set visibility = 'seller' where id = $1", [photoId]),
  { code: '42501' },
);
checks++;

// Realtor cannot change immutable metadata or drive_file_id
for (const [sql, params] of [
  ["update public.commercial_uploads set file_name = 'spoof.pdf' where id = $1", [docId]],
  ["update public.commercial_uploads set kind = 'photo' where id = $1", [docId]],
  ["update public.commercial_uploads set uploaded_by_email = 'realtor@test.invalid' where id = $1", [docId]],
  ["update public.commercial_uploads set uploaded_by_role = 'realtor' where id = $1", [docId]],
  ["update public.commercial_uploads set drive_file_id = 'fake-drive-id' where id = $1", [docId]],
]) {
  await assert.rejects(db.query(sql, params), { code: '42501' });
  checks++;
}

// Realtor cannot read dealB's storage object
assert.equal(
  await v("select count(*)::int v from storage.objects where bucket_id = 'commercial-files' and name = $1", [secretPathB]),
  0,
);
checks++;

// --- 2. Realtor permitted updates on documents: MUST SUCCEED ---
await db.query("update public.commercial_uploads set visibility = 'seller', note = 'shared by realtor' where id = $1", [docId]);
assert.equal(await v('select visibility v from public.commercial_uploads where id = $1', [docId]), 'seller');
assert.equal(await v('select note v from public.commercial_uploads where id = $1', [docId]), 'shared by realtor');
checks += 2;

await db.query("update public.commercial_uploads set audience = array['realtor','lender']::text[] where id = $1", [docId]);
assert.deepEqual(await v('select audience v from public.commercial_uploads where id = $1', [docId]), ['realtor', 'lender']);
checks++;

// --- 3. Owner updates to featured, share_public_viewer, and photo visibility: MUST SUCCEED ---
await db.exec('reset role');
await db.query("select set_config('request.jwt.claims', $1, false)", [
  JSON.stringify({ role: 'authenticated', email: 'owner@test.invalid' }),
]);
await db.exec('set role authenticated');

await db.query(
  "update public.commercial_uploads set featured = true, share_public_viewer = true, visibility = 'seller' where id = $1",
  [photoId],
);
assert.equal(await v('select featured v from public.commercial_uploads where id = $1', [photoId]), true);
assert.equal(await v('select share_public_viewer v from public.commercial_uploads where id = $1', [photoId]), true);
assert.equal(await v('select visibility v from public.commercial_uploads where id = $1', [photoId]), 'seller');
checks += 3;

// Even owner cannot violate the storage_path prefix invariant
await assert.rejects(
  db.query('update public.commercial_uploads set storage_path = $1 where id = $2', [secretPathB, docId]),
  { code: '23514' },
);
checks++;

// --- 4. Service role (e.g. drive-relay) setting drive_file_id: MUST SUCCEED ---
await db.exec('reset role');
await db.query("select set_config('request.jwt.claims', $1, false)", [
  JSON.stringify({ role: 'service_role' }),
]);
await db.exec('set role service_role');
await db.query("update public.commercial_uploads set drive_file_id = 'drive-file-123' where id = $1", [docId]);
assert.equal(await v('select drive_file_id v from public.commercial_uploads where id = $1', [docId]), 'drive-file-123');
checks++;

// --- 5. Undo migration cleanly reverts trigger and constraint ---
await db.exec('reset role');
const undoSql = readFileSync(new URL('../supabase/migrations/undo/0068_guard_commercial_upload_updates_undo.sql', import.meta.url), 'utf8');
await db.exec(undoSql);
assert.equal(
  await v("select count(*)::int v from pg_trigger where tgname = 'commercial_uploads_guard_update_trg'"),
  0,
);
assert.equal(
  await v("select count(*)::int v from pg_constraint where conname = 'commercial_uploads_storage_path_prefix_check'"),
  0,
);
checks += 2;

console.log(`guard-commercial-upload-updates.db.mjs passed (${checks} checks)`);
