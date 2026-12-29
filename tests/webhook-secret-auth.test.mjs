import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { transformSync } from 'esbuild';
import { listMigrationFiles } from '../scripts/apply-migrations.mjs';

const readRepo = (relPath) => readFileSync(new URL(`../${relPath}`, import.meta.url), 'utf8');

function loadDealMailerHandler({ env = {}, createClientStub, createTransportStub }) {
  const src = readRepo('supabase/functions/deal-mailer/index.ts');
  const { code } = transformSync(src, { loader: 'ts', format: 'cjs' });

  let handler = null;
  const envReads = [];
  const denoShim = {
    env: {
      get(key) {
        envReads.push(key);
        return Object.prototype.hasOwnProperty.call(env, key) ? env[key] : undefined;
      },
    },
    serve(fn) {
      handler = fn;
    },
  };

  const requireShim = (specifier) => {
    if (specifier === 'jsr:@supabase/supabase-js@2') {
      return { createClient: createClientStub };
    }
    if (specifier === 'npm:nodemailer@6.9.16') {
      return { default: { createTransport: createTransportStub } };
    }
    throw new Error(`Unexpected import in deal-mailer: ${specifier}`);
  };

  const mod = { exports: {} };
  new Function('module', 'exports', 'require', 'Deno', code)(mod, mod.exports, requireShim, denoShim);
  assert.equal(typeof handler, 'function', 'deal-mailer must register a Deno.serve handler');
  return { handler, envReads };
}

function loadProformaSync({ storedSecret = '', feedPayload = { syncedAt: '2026-12-29T00:00:00Z', order: [], tabs: {} } } = {}) {
  const src = readRepo('google-sheet/ProformaSync.gs');
  const calls = {
    lockAttempts: 0,
    lockReleases: 0,
    identityTokenCalls: 0,
    fetchCalls: 0,
    sheetClears: 0,
  };

  const sandbox = {
    console,
    PropertiesService: {
      getScriptProperties() {
        return {
          getProperty(key) {
            return key === 'SHEET_SYNC_SECRET' ? storedSecret : null;
          },
        };
      },
    },
    ContentService: {
      createTextOutput(text) {
        return {
          getContent() {
            return text;
          },
        };
      },
    },
    LockService: {
      getScriptLock() {
        return {
          tryLock() {
            calls.lockAttempts += 1;
            return true;
          },
          releaseLock() {
            calls.lockReleases += 1;
          },
        };
      },
    },
    ScriptApp: {
      getIdentityToken() {
        calls.identityTokenCalls += 1;
        return 'fake-owner-id-token';
      },
      getProjectTriggers() {
        return [];
      },
    },
    UrlFetchApp: {
      fetch() {
        calls.fetchCalls += 1;
        return {
          getResponseCode() {
            return 200;
          },
          getContentText() {
            return JSON.stringify(feedPayload);
          },
        };
      },
    },
    SpreadsheetApp: {
      BorderStyle: { SOLID_MEDIUM: 'SOLID_MEDIUM' },
      getActiveSpreadsheet() {
        return {
          getSheetByName() {
            return {
              clear() {
                calls.sheetClears += 1;
              },
              getRange() {
                const chain = {
                  setValues: () => chain,
                  setFontFamily: () => chain,
                  setFontSize: () => chain,
                  setVerticalAlignment: () => chain,
                  setHorizontalAlignment: () => chain,
                  merge: () => chain,
                  setBackground: () => chain,
                  setFontColor: () => chain,
                  setFontWeight: () => chain,
                  setFontStyle: () => chain,
                  setWrap: () => chain,
                  setBorder: () => chain,
                };
                return chain;
              },
              setColumnWidth() {},
              setFrozenRows() {},
            };
          },
        };
      },
    },
  };

  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: 'google-sheet/ProformaSync.gs' });
  return { doPost: sandbox.doPost, calls };
}

test('deal-mailer rejects POST with 401 when x-mailer-secret is missing or wrong, without reading GMAIL_USER or calling createClient', async () => {
  let clientCalls = 0;
  const { handler, envReads } = loadDealMailerHandler({
    env: {
      DEAL_MAILER_SECRET: 'test-mailer-secret-0123456789abcdef',
      GMAIL_USER: 'mailer@example.test',
      GMAIL_APP_PASSWORD: 'fake-app-password',
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'fake-key',
    },
    createClientStub: () => {
      clientCalls += 1;
      throw new Error('createClient must not be called for unauthorized requests');
    },
    createTransportStub: () => {
      throw new Error('createTransport must not be called for unauthorized requests');
    },
  });

  const missingHeaderRes = await handler(new Request('https://example.test/deal-mailer', { method: 'POST' }));
  assert.equal(missingHeaderRes.status, 401);
  assert.deepEqual(await missingHeaderRes.json(), { error: 'unauthorized' });

  const wrongHeaderRes = await handler(
    new Request('https://example.test/deal-mailer', {
      method: 'POST',
      headers: { 'x-mailer-secret': 'wrong-secret' },
    }),
  );
  assert.equal(wrongHeaderRes.status, 401);
  assert.deepEqual(await wrongHeaderRes.json(), { error: 'unauthorized' });

  const sameLengthWrongRes = await handler(
    new Request('https://example.test/deal-mailer', {
      method: 'POST',
      headers: { 'x-mailer-secret': 'test-mailer-secret-0123456789abcde0' },
    }),
  );
  assert.equal(sameLengthWrongRes.status, 401);

  assert.equal(clientCalls, 0);
  assert.ok(!envReads.includes('GMAIL_USER'), 'must not read GMAIL_USER before verifying secret');
  assert.ok(!envReads.includes('GMAIL_APP_PASSWORD'), 'must not read GMAIL_APP_PASSWORD before verifying secret');
});

test('deal-mailer fails closed with 401 when DEAL_MAILER_SECRET is unset', async () => {
  let clientCalls = 0;
  const { handler, envReads } = loadDealMailerHandler({
    env: {
      GMAIL_USER: 'mailer@example.test',
      GMAIL_APP_PASSWORD: 'fake-app-password',
    },
    createClientStub: () => {
      clientCalls += 1;
      throw new Error('createClient must not be called when secret is unset');
    },
    createTransportStub: () => {
      throw new Error('createTransport must not be called when secret is unset');
    },
  });

  const res = await handler(
    new Request('https://example.test/deal-mailer', {
      method: 'POST',
      headers: { 'x-mailer-secret': 'anything' },
    }),
  );
  assert.equal(res.status, 401);
  assert.equal(clientCalls, 0);
  assert.ok(!envReads.includes('GMAIL_USER'));
});

test('deal-mailer allows POST with matching x-mailer-secret and calls commercial_outbox_claim', async () => {
  const rpcCalls = [];
  const { handler } = loadDealMailerHandler({
    env: {
      DEAL_MAILER_SECRET: 'test-mailer-secret-0123456789abcdef',
      GMAIL_USER: 'mailer@example.test',
      GMAIL_APP_PASSWORD: 'fake-app-password',
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'fake-key',
    },
    createClientStub: () => ({
      async rpc(name, args) {
        rpcCalls.push({ name, args });
        return { data: [], error: null };
      },
    }),
    createTransportStub: () => {
      throw new Error('createTransport not expected when queue is empty');
    },
  });

  const res = await handler(
    new Request('https://example.test/deal-mailer', {
      method: 'POST',
      headers: { 'x-mailer-secret': 'test-mailer-secret-0123456789abcdef' },
    }),
  );
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { sent: 0 });
  assert.deepEqual(rpcCalls, [{ name: 'commercial_outbox_claim', args: { p_limit: 20 } }]);
});

test('ProformaSync.gs doPost rejects missing, malformed, or wrong secret before acquiring LockService or calling syncProforma', () => {
  const secret = 'test-sheet-sync-secret-0123456789';
  const { doPost, calls } = loadProformaSync({ storedSecret: secret });

  assert.equal(doPost().getContent(), 'unauthorized');
  assert.equal(doPost({}).getContent(), 'unauthorized');
  assert.equal(doPost({ postData: { contents: 'not-json' } }).getContent(), 'unauthorized');
  assert.equal(doPost({ postData: { contents: JSON.stringify({ slug: 'charlotte' }) } }).getContent(), 'unauthorized');
  assert.equal(
    doPost({ postData: { contents: JSON.stringify({ slug: 'charlotte', secret: 'wrong-secret' }) } }).getContent(),
    'unauthorized',
  );
  assert.equal(
    doPost({ postData: { contents: JSON.stringify({ slug: 'charlotte', secret: 'test-sheet-sync-secret-0123456780' }) } }).getContent(),
    'unauthorized',
  );

  assert.equal(calls.lockAttempts, 0);
  assert.equal(calls.identityTokenCalls, 0);
  assert.equal(calls.fetchCalls, 0);
  assert.equal(calls.sheetClears, 0);
});

test('ProformaSync.gs doPost fails closed when SHEET_SYNC_SECRET Script Property is unset', () => {
  const { doPost, calls } = loadProformaSync({ storedSecret: '' });
  const out = doPost({ postData: { contents: JSON.stringify({ slug: 'charlotte', secret: 'anything' }) } });
  assert.equal(out.getContent(), 'unauthorized');
  assert.equal(calls.lockAttempts, 0);
  assert.equal(calls.fetchCalls, 0);
});

test('ProformaSync.gs doPost syncs when payload secret matches SHEET_SYNC_SECRET', () => {
  const secret = 'test-sheet-sync-secret-0123456789';
  const { doPost, calls } = loadProformaSync({
    storedSecret: secret,
    feedPayload: { syncedAt: '2026-12-29T12:00:00Z', order: ['Mobile Summary'], tabs: { 'Mobile Summary': [['Title'], ['Sub']] } },
  });
  const out = doPost({ postData: { contents: JSON.stringify({ slug: 'charlotte', secret }) } });
  assert.equal(out.getContent(), 'synced 2026-12-29T12:00:00Z');
  assert.equal(calls.lockAttempts, 1);
  assert.equal(calls.lockReleases, 1);
  assert.equal(calls.identityTokenCalls, 1);
  assert.equal(calls.fetchCalls, 1);
  assert.equal(calls.sheetClears, 1);
});

test('supabase/config.toml pins verify_jwt for deal-mailer, proforma-feed, and open-viewer-photos', () => {
  const config = readRepo('supabase/config.toml');
  for (const fn of ['deal-mailer', 'proforma-feed', 'open-viewer-photos']) {
    assert.match(config, new RegExp(`\\[functions\\.${fn}\\]\\s*\\nverify_jwt\\s*=\\s*(true|false)`), fn);
  }
});

test('paired 0068 up/undo migrations pass shared secrets and apply-migrations excludes *_undo.sql', () => {
  const upSql = readRepo('supabase/migrations/0068_webhook_secret_auth.sql');
  const undoSql = readRepo('supabase/migrations/0068_webhook_secret_auth_undo.sql');

  assert.match(upSql, /create table if not exists commercial_access_private\.webhook_secrets/);
  assert.match(upSql, /revoke all on commercial_access_private\.webhook_secrets from public, anon, authenticated/);
  assert.match(upSql, /'x-mailer-secret',\s*v_secret/);
  assert.match(upSql, /jsonb_build_object\('slug',\s*p_slug,\s*'secret',\s*v_secret\)/);
  assert.match(upSql, /select commercial_access_private\.flush_outbox\(\)/);

  assert.match(undoSql, /drop function if exists commercial_access_private\.flush_outbox\(\)/);
  assert.match(undoSql, /drop table if exists commercial_access_private\.webhook_secrets/);

  const discovered = listMigrationFiles(new URL('../supabase/migrations', import.meta.url).pathname).map((f) => f.name);
  assert.ok(discovered.includes('0068_webhook_secret_auth'), 'forward migration 0068 must be discovered');
  assert.ok(!discovered.includes('0068_webhook_secret_auth_undo'), 'undo migration 0068 must not be auto-applied');
});
