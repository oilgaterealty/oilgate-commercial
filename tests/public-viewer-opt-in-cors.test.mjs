import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { transformSync } from 'esbuild';
import { applyMigrations, listMigrationFiles } from '../scripts/apply-migrations.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');

function loadOpenViewerPhotosEdgeFunction() {
  const ts = read('supabase/functions/open-viewer-photos/index.ts');
  const js = transformSync(ts, { loader: 'ts', format: 'cjs' }).code;
  const mod = { exports: {} };
  const localRequire = (spec) => {
    if (spec === 'jsr:@supabase/supabase-js@2') {
      return {
        createClient() {
          throw new Error('Unexpected default createClient call in test');
        },
      };
    }
    throw new Error(`Unexpected import: ${spec}`);
  };
  new Function('module', 'exports', 'require', js)(mod, mod.exports, localRequire);
  return mod.exports;
}

async function withMockDenoEnv(envMap, fn) {
  const prevDeno = globalThis.Deno;
  globalThis.Deno = {
    env: {
      get(key) {
        return Object.prototype.hasOwnProperty.call(envMap, key) ? envMap[key] : undefined;
      },
    },
  };
  try {
    return await fn();
  } finally {
    if (prevDeno === undefined) delete globalThis.Deno;
    else globalThis.Deno = prevDeno;
  }
}

/**
 * In-memory simulation of the 0068 commercial_open_viewer_public(p_slug) and
 * commercial_open_request_access_public(...) opt-in gate against a deals table.
 */
function simulatePublicViewerRpc(deals, rawSlug) {
  const vSlug = String(rawSlug ?? 'charlotte').trim().toLowerCase() || 'charlotte';
  const deal = deals.find(
    (d) => d.slug.toLowerCase() === vSlug && d.status === 'active' && d.public_viewer_enabled === true,
  );
  if (!deal) return null;
  return {
    deal: {
      id: deal.id,
      slug: deal.slug,
      title: deal.title,
      address: deal.address,
      units: 10,
      summary: deal.summary || '10-unit residential property.',
    },
    photos: (deal.photos || []).filter((p) => p.featured === true || p.share_public_viewer === true),
    walkthrough_photos: (deal.walkthrough_photos || []).filter((p) => p.share_public_viewer === true),
  };
}

test('0068 up migration adds public_viewer_enabled default false, opts in only charlotte, and gates both public RPCs', () => {
  const sql = read('supabase/migrations/0068_public_viewer_opt_in.sql');

  assert.match(sql, /^\s*--[\s\S]*begin;/i);
  assert.match(sql, /notify pgrst,\s*'reload schema';/);
  assert.match(sql, /commit;\s*$/i);
  assert.doesNotMatch(sql, /\b(drop table|drop column|truncate|delete from)\b/i);

  assert.match(
    sql,
    /alter table public\.commercial_deals[\s\S]*add column if not exists public_viewer_enabled boolean not null default false/i,
  );
  assert.match(
    sql,
    /update public\.commercial_deals[\s\S]*set public_viewer_enabled = true[\s\S]*where lower\(slug\) = 'charlotte';/i,
  );

  // commercial_open_viewer_public requires status = 'active' and public_viewer_enabled = true and keeps photo opt-in
  const viewerFn = sql.slice(
    sql.indexOf('create or replace function public.commercial_open_viewer_public'),
    sql.indexOf('create or replace function public.commercial_open_request_access_public'),
  );
  assert.match(viewerFn, /where lower\(d\.slug\) = v_slug\s+and d\.status = 'active'\s+and d\.public_viewer_enabled = true/i);
  assert.match(viewerFn, /if not found then\s+return null;\s+end if;/i);
  assert.match(viewerFn, /and \(u\.featured = true or u\.share_public_viewer = true\)/i);
  assert.match(viewerFn, /and p\.share_public_viewer = true/i);

  // commercial_open_request_access_public requires status = 'active' and public_viewer_enabled = true
  const reqFn = sql.slice(
    sql.indexOf('create or replace function public.commercial_open_request_access_public'),
  );
  assert.match(reqFn, /where lower\(d\.slug\) = v_slug\s+and d\.status = 'active'\s+and d\.public_viewer_enabled = true/i);
  assert.match(reqFn, /if v_deal_id is null then\s+return 'invalid';\s+end if;/i);

  // Grants preserved for both public RPCs
  assert.match(sql, /revoke all on function public\.commercial_open_viewer_public\(text\) from public;/i);
  assert.match(sql, /revoke all on function public\.commercial_open_request_access_public\(text, text, text, text, text, text\) from public;/i);
  assert.match(sql, /grant execute on function public\.commercial_open_viewer_public\(text\) to anon, authenticated;/i);
  assert.match(sql, /grant execute on function public\.commercial_open_request_access_public\(text, text, text, text, text, text\) to anon, authenticated;/i);
});

test('0068 undo migration exists under supabase/migrations/undo/ and is ignored cleanly by apply-migrations', async () => {
  const undoSql = read('supabase/migrations/undo/0068_public_viewer_opt_in_undo.sql');
  assert.match(undoSql, /^\s*--[\s\S]*begin;/i);
  assert.match(undoSql, /alter table public\.commercial_deals[\s\S]*drop column if exists public_viewer_enabled/i);
  assert.match(undoSql, /create or replace function public\.commercial_open_viewer_public/i);
  assert.match(undoSql, /create or replace function public\.commercial_open_request_access_public/i);
  assert.doesNotMatch(undoSql, /and d\.public_viewer_enabled = true/i);
  assert.match(undoSql, /notify pgrst,\s*'reload schema';/);
  assert.match(undoSql, /commit;\s*$/i);

  const migrationsDir = join(root, 'supabase/migrations');
  const listed = listMigrationFiles(migrationsDir).map((f) => f.name);
  assert.ok(listed.includes('0068_public_viewer_opt_in'));
  assert.equal(listed.some((name) => name.includes('undo')), false);

  let stderrBuf = '';
  const res = await applyMigrations({
    token: 'mock-token',
    projectRef: 'mockref',
    migrationsDir,
    baselinePath: join(root, 'supabase/migrations-baseline.json'),
    dryRun: true,
    fetchImpl: async () => ({ ok: true, status: 200, async text() { return '[]'; } }),
    stdout: { write() {} },
    stderr: { write(s) { stderrBuf += String(s); } },
  });
  assert.equal(res.exitCode, 0);
  assert.equal(stderrBuf, '');
  assert.ok(res.pending.includes('0068_public_viewer_opt_in'));
  assert.equal(res.pending.some((name) => name.includes('undo')), false);
});

test('open-viewer-photos returns 404 without signing URLs for active deal with public_viewer_enabled = false, and 200 for opted-in deal', async () => {
  const { handleOpenViewerPhotosRequest } = loadOpenViewerPhotosEdgeFunction();

  const deals = [
    {
      id: 'deal-private',
      slug: 'private-deal',
      title: 'Private Deal',
      address: '100 Private Rd',
      status: 'active',
      public_viewer_enabled: false,
      photos: [{ id: 'p-priv', storage_path: 'private/p1.jpg', featured: true, share_public_viewer: true }],
      walkthrough_photos: [],
    },
    {
      id: 'deal-public',
      slug: 'charlotte',
      title: 'Public Deal',
      address: 'Public Location',
      status: 'active',
      public_viewer_enabled: true,
      photos: [
        { id: 'p-pub-1', storage_path: 'pub/cover.jpg', featured: true, share_public_viewer: false },
        { id: 'p-pub-2', storage_path: 'pub/hidden.jpg', featured: false, share_public_viewer: false },
      ],
      walkthrough_photos: [
        { id: 'w-pub-1', storage_path: 'pub/walk1.jpg', share_public_viewer: true },
        { id: 'w-pub-2', storage_path: 'pub/walk2.jpg', share_public_viewer: false },
      ],
    },
  ];

  // Verify RPC simulation directly for private vs opted-in and default slug behavior
  assert.equal(simulatePublicViewerRpc(deals, 'private-deal'), null);
  assert.ok(simulatePublicViewerRpc(deals, 'charlotte')?.deal?.slug === 'charlotte');
  assert.equal(
    simulatePublicViewerRpc(
      deals.map((d) => ({ ...d, public_viewer_enabled: false })),
      '',
    ),
    null,
  );

  const signedCalls = [];
  const mockCreateClient = () => ({
    rpc: async (name, params) => {
      if (name === 'commercial_open_viewer_public') {
        return { data: simulatePublicViewerRpc(deals, params.p_slug), error: null };
      }
      if (name === 'commercial_open_viewer') {
        return {
          data: {
            deal: { id: 'deal-private', slug: 'private-deal' },
            photos: [{ id: 'p-tok', storage_path: 'private/tok.jpg', featured: true }],
            walkthrough_photos: [],
          },
          error: null,
        };
      }
      return { data: null, error: null };
    },
    storage: {
      from: (bucket) => ({
        createSignedUrls: async (paths, expiresIn) => {
          signedCalls.push({ bucket, paths, expiresIn });
          return {
            data: paths.map((p) => ({ path: p, signedUrl: `https://signed.example/${p}` })),
            error: null,
          };
        },
      }),
    },
  });

  await withMockDenoEnv(
    {
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'test-key-value',
    },
    async () => {
      // 1. Non-opted-in active deal -> 404 and zero createSignedUrls calls
      const privateRes = await handleOpenViewerPhotosRequest(
        new Request('https://example.supabase.co/functions/v1/open-viewer-photos', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: 'https://2327charlotte.oilgateai.com',
          },
          body: JSON.stringify({ slug: 'private-deal' }),
        }),
        { createSupabaseClient: mockCreateClient },
      );
      assert.equal(privateRes.status, 404);
      assert.equal(privateRes.headers.get('Access-Control-Allow-Origin'), 'https://2327charlotte.oilgateai.com');
      assert.equal(privateRes.headers.get('Vary'), 'Origin');
      assert.deepEqual(await privateRes.json(), { photos: [] });
      assert.equal(signedCalls.length, 0);

      // 2. Opted-in active deal -> 200 with signed URLs for opted-in photos only
      const publicRes = await handleOpenViewerPhotosRequest(
        new Request('https://example.supabase.co/functions/v1/open-viewer-photos', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: 'https://2327charlotte.oilgateai.com',
          },
          body: JSON.stringify({ slug: 'charlotte' }),
        }),
        { createSupabaseClient: mockCreateClient },
      );
      assert.equal(publicRes.status, 200);
      assert.equal(publicRes.headers.get('Access-Control-Allow-Origin'), 'https://2327charlotte.oilgateai.com');
      assert.equal(publicRes.headers.get('Vary'), 'Origin');
      assert.deepEqual(await publicRes.json(), {
        photos: [{ id: 'p-pub-1', url: 'https://signed.example/pub/cover.jpg' }],
        walkthrough_photos: [{ id: 'w-pub-1', url: 'https://signed.example/pub/walk1.jpg' }],
      });
      assert.equal(signedCalls.length, 1);

      // 3. Token-gated commercial_open_viewer flow still works for private deals
      const tokenRes = await handleOpenViewerPhotosRequest(
        new Request('https://example.supabase.co/functions/v1/open-viewer-photos', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: 'https://2327charlotte.oilgateai.com',
          },
          body: JSON.stringify({ token: 'A'.repeat(40) }),
        }),
        { createSupabaseClient: mockCreateClient },
      );
      assert.equal(tokenRes.status, 200);
      assert.deepEqual(await tokenRes.json(), {
        photos: [{ id: 'p-tok', url: 'https://signed.example/private/tok.jpg' }],
        walkthrough_photos: [],
      });
    },
  );
});

test('open-viewer-photos enforces ALLOWED_ORIGINS allowlist on OPTIONS and POST, sets Vary: Origin, and rejects disallowed origins and wildcard', async () => {
  const { handleOpenViewerPhotosRequest } = loadOpenViewerPhotosEdgeFunction();

  let rpcCalled = false;
  const mockCreateClient = () => ({
    rpc: async () => {
      rpcCalled = true;
      return {
        data: {
          deal: { id: 'd1', slug: 'charlotte' },
          photos: [{ id: 'p1', storage_path: 'd1/p1.jpg', featured: true }],
          walkthrough_photos: [],
        },
        error: null,
      };
    },
    storage: {
      from: () => ({
        createSignedUrls: async (paths) => ({
          data: paths.map((p) => ({ path: p, signedUrl: `https://signed.example/${p}` })),
          error: null,
        }),
      }),
    },
  });

  await withMockDenoEnv(
    {
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'test-key-value',
      ALLOWED_ORIGINS: 'https://2327charlotte.oilgateai.com, http://localhost:5173/',
    },
    async () => {
      // Allowlisted local dev origin on OPTIONS -> 204 with ACAO + Vary: Origin
      const okOptions = await handleOpenViewerPhotosRequest(
        new Request('https://example.supabase.co/functions/v1/open-viewer-photos', {
          method: 'OPTIONS',
          headers: { Origin: 'http://localhost:5173' },
        }),
        { createSupabaseClient: mockCreateClient },
      );
      assert.equal(okOptions.status, 204);
      assert.equal(okOptions.headers.get('Access-Control-Allow-Origin'), 'http://localhost:5173');
      assert.equal(okOptions.headers.get('Vary'), 'Origin');

      // Disallowed origin on OPTIONS -> 403, no ACAO, Vary: Origin
      const badOptions = await handleOpenViewerPhotosRequest(
        new Request('https://example.supabase.co/functions/v1/open-viewer-photos', {
          method: 'OPTIONS',
          headers: { Origin: 'https://evil.example' },
        }),
        { createSupabaseClient: mockCreateClient },
      );
      assert.equal(badOptions.status, 403);
      assert.equal(badOptions.headers.get('Access-Control-Allow-Origin'), null);
      assert.equal(badOptions.headers.get('Vary'), 'Origin');

      // Disallowed origin on POST -> 403, no ACAO, Vary: Origin, RPC never called
      const badPost = await handleOpenViewerPhotosRequest(
        new Request('https://example.supabase.co/functions/v1/open-viewer-photos', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: 'https://evil.example',
          },
          body: JSON.stringify({ slug: 'charlotte' }),
        }),
        { createSupabaseClient: mockCreateClient },
      );
      assert.equal(badPost.status, 403);
      assert.equal(badPost.headers.get('Access-Control-Allow-Origin'), null);
      assert.equal(badPost.headers.get('Vary'), 'Origin');
      assert.deepEqual(await badPost.json(), { error: 'origin_not_allowed' });
      assert.equal(rpcCalled, false);

      // Allowlisted local dev origin on POST -> 200 with ACAO matching that origin
      const okPost = await handleOpenViewerPhotosRequest(
        new Request('https://example.supabase.co/functions/v1/open-viewer-photos', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: 'http://localhost:5173',
          },
          body: JSON.stringify({ slug: 'charlotte' }),
        }),
        { createSupabaseClient: mockCreateClient },
      );
      assert.equal(okPost.status, 200);
      assert.equal(okPost.headers.get('Access-Control-Allow-Origin'), 'http://localhost:5173');
      assert.equal(okPost.headers.get('Vary'), 'Origin');
      assert.equal(rpcCalled, true);
    },
  );

  // Wildcard ALLOWED_ORIGINS='*' must fail closed and never emit Access-Control-Allow-Origin: *
  await withMockDenoEnv(
    {
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'test-key-value',
      ALLOWED_ORIGINS: '*',
    },
    async () => {
      const wildcardRes = await handleOpenViewerPhotosRequest(
        new Request('https://example.supabase.co/functions/v1/open-viewer-photos', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: 'https://2327charlotte.oilgateai.com',
          },
          body: JSON.stringify({ slug: 'charlotte' }),
        }),
        { createSupabaseClient: mockCreateClient },
      );
      assert.equal(wildcardRes.status, 403);
      assert.equal(wildcardRes.headers.get('Access-Control-Allow-Origin'), null);
      assert.equal(wildcardRes.headers.get('Vary'), 'Origin');
    },
  );
});
