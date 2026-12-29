import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const MIG_DIR = join(ROOT, 'supabase/migrations');

async function setupBridgeDb() {
  const db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create publication supabase_realtime;
    create schema auth;
    create schema extensions;
    create schema storage;
    create schema net;
    create function net.http_post(url text, body jsonb default '{}'::jsonb, params jsonb default '{}'::jsonb, headers jsonb default '{}'::jsonb, timeout_milliseconds int default 1000) returns bigint language sql as $$ select 1::bigint $$;
    create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz);
    create function auth.jwt() returns jsonb language sql stable as $$ select current_setting('request.jwt.claims', true)::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
    grant usage on schema auth to anon, authenticated;
    create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text);
    create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint);
    create function storage.foldername(text) returns text[] language sql stable as $$ select string_to_array($1, '/') $$;
  `);

  const files = readdirSync(MIG_DIR).filter((f) => f.endsWith('.sql') && f <= '0019_bridge.sql').sort();
  for (const f of files) {
    const sql = readFileSync(join(MIG_DIR, f), 'utf8')
      .replace(/^\uFEFF/, '')
      .replace('create extension if not exists pg_net with schema extensions;', '');
    await db.exec(sql);
  }
  return db;
}

test('commercial_bridge_snapshot enforces active superlab_owner token, excludes storage paths, and blocks revoked tokens', async () => {
  const db = await setupBridgeDb();
  const { rows: deals } = await db.query(`select id, slug from public.commercial_deals limit 1`);
  const deal = deals[0];
  const token = 'b'.repeat(64);
  const revokedToken = 'c'.repeat(64);
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const revokedHash = createHash('sha256').update(revokedToken).digest('hex');

  await db.query(
    `insert into public.commercial_uploads (deal_id, kind, visibility, file_name, mime, size_bytes, storage_path, uploaded_by_email, uploaded_by_role)
     values ($1, 'document', 'team', 'inspection.pdf', 'application/pdf', 2048, 'secret/path/inspection.pdf', 'alex@example.com', 'owner')`,
    [deal.id],
  );
  await db.query(
    `insert into public.commercial_bridge_tokens (deal_id, label, scope, token_hash, active)
     values ($1, 'active-reader', 'superlab_owner', $2, true),
            ($1, 'revoked-reader', 'superlab_owner', $3, false)`,
    [deal.id, tokenHash, revokedHash],
  );

  // Execute as anon role
  await db.exec('set role anon');
  const ok = await db.query(
    `select public.commercial_bridge_snapshot($1, $2) as snap`,
    [token, deal.slug],
  );
  const snap = ok.rows[0].snap;
  assert.equal(snap.deal.id, deal.id);
  assert.equal(snap.uploads.length, 1);
  assert.equal(snap.uploads[0].file_name, 'inspection.pdf');
  assert.equal(snap.uploads[0].mime, 'application/pdf');
  assert.equal(snap.uploads[0].size_bytes, 2048);

  const uploadJson = JSON.stringify(snap.uploads);
  assert.doesNotMatch(uploadJson, /storage_path|drive_file_id|signed|secret\/path|token/i);

  // Revoked token returns null
  const rev = await db.query(`select public.commercial_bridge_snapshot($1, $2) as snap`, [revokedToken, deal.slug]);
  assert.equal(rev.rows[0].snap, null);

  // Unknown token returns null
  const bad = await db.query(`select public.commercial_bridge_snapshot($1, $2) as snap`, ['wrong-token', deal.slug]);
  assert.equal(bad.rows[0].snap, null);

  await db.close();
});
