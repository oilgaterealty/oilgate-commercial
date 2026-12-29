import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transform } from 'esbuild';
import { bundleFeed, FEED_BUNDLE } from '../scripts/build-proforma-feed.mjs';
import { buildProformaFeed, PROFORMA_SHEET_TABS } from '../src/lib/proformaFeed.js';
import { buildProformaSheetData } from '../src/lib/proformaSheet.js';
import { buildProformaTables } from '../src/lib/proformaTables.js';
import { buildLeadGuide } from '../src/lib/dealplan.js';
import { money } from '../src/lib/dealmath.js';

const PROFORMA_FEED_INDEX = 'supabase/functions/proforma-feed/index.ts';

async function loadProformaFeedModule({ env = {}, fetchImpl, createClientImpl } = {}) {
  const source = readFileSync(PROFORMA_FEED_INDEX, 'utf8')
    .replace(/^import\s+\{\s*createClient\s*\}\s+from\s+['"][^'"]+['"];?\s*$/m, '')
    .replace(/^import\s+\{\s*buildProformaFeed,\s*PROFORMA_SHEET_TABS\s*\}\s+from\s+['"][^'"]+['"];?\s*$/m, '');
  const { code } = await transform(source, { loader: 'ts', format: 'esm', target: 'es2022' });
  let handler = null;
  const Deno = {
    env: { get: (k) => (Object.prototype.hasOwnProperty.call(env, k) ? env[k] : undefined) },
    serve: (fn) => { handler = fn; },
  };
  const factory = new Function(
    'Deno',
    'fetch',
    'createClient',
    'buildProformaFeed',
    'PROFORMA_SHEET_TABS',
    `${code}\nreturn { googleEmailAllowed, sameKey };`,
  );
  const exports = factory(
    Deno,
    fetchImpl || (async () => { throw new Error('unexpected fetch'); }),
    createClientImpl || (() => { throw new Error('unexpected createClient'); }),
    buildProformaFeed,
    PROFORMA_SHEET_TABS,
  );
  return { ...exports, handler };
}

const VALID_JWT = 'header.payload.signature';
const FUTURE_EXP = String(Math.floor(Date.now() / 1000) + 3600);
const ALLOWED_AUD = '1234567890-apps-script.apps.googleusercontent.com';
const ROTATION_AUD = '9876543210-next-script.apps.googleusercontent.com';
const FOREIGN_AUD = '5555555555-other-client.apps.googleusercontent.com';

function mockTokenInfo(overrides = {}) {
  const payload = {
    iss: 'https://accounts.google.com',
    exp: FUTURE_EXP,
    email_verified: 'true',
    email: 'oilgaterealty@gmail.com',
    aud: ALLOWED_AUD,
    ...overrides,
  };
  return async () => new Response(JSON.stringify(payload), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

const base = { units: 10, rent: 1030, askPrice: 600000, purchasePrice: 275000, ourOffer: 275000, valueCapRate: 9, refiRate: 7.5, refiYears: 30, refiLtv: 75, refiDscr: 1.25, refiFeesFlat: 15000 };
const plan = { units: Array.from({ length: 10 }, (_, i) => ({ id: String(i + 1), rehab: i === 3 ? 30000 : 4000, ready: 0, occupied: false })), costs: [{ label: 'Building setup', group: 'systems', cost: 13500 }], contingency: 20000, refiMonth: 12 };
const wrap = { structure: 'wrap', is_lead: true, inputs: { note: 275000, rate: 6.5, amortYears: 25, renoFromSeller: true, renoRate: 8, closing: 5500, billsFromRent: true } };
wrap.seller_summary = { guide: buildLeadGuide(base, plan, wrap) };
const offers = [wrap, { structure: 'cash', name: 'Plan 1A bridge' }];

test('feed bundle in the edge function is built from the current app math', async () => {
  assert.equal(readFileSync(FEED_BUNDLE, 'utf8'), await bundleFeed({ write: false }), 'run: node scripts/build-proforma-feed.mjs');
});

test('Google Sheet tabs carry the same lines and numbers as the in-app Sheet tab', () => {
  const feed = buildProformaFeed({ base, planValue: JSON.stringify(plan), offers, comps: [] }, new Date('2026-12-04T19:00:00Z'));
  assert.deepEqual(Object.keys(feed.tabs), PROFORMA_SHEET_TABS);
  const data = buildProformaSheetData({ base, plan, offer: wrap, bridgeOffer: offers[1], guide: wrap.seller_summary.guide, comps: [], role: 'owner' });
  const app1a = buildProformaTables(data, '1a', base);
  const sheet1a = feed.tabs['Plan 1A — Bridge Loan'];
  for (const t of app1a.tables) for (const r of t.rows) {
    assert.ok(sheet1a.some((cells) => cells[0] === r.label && cells.slice(1, 1 + r.values.length).join('|') === r.values.join('|')), `${t.title}: ${r.label}`);
  }
  const summary = feed.tabs['Mobile Summary'];
  const find = (label) => summary.find((r) => r[0] === label);
  assert.equal(find('Purchase price')[1], money(275000));
  assert.equal(find('Base rent / unit / month')[1], money(1030));
  assert.equal(find('Net cash-out at refi · ex-contingency')[1], money(data.snapshot.plan1A.metrics.refiCash));
  assert.ok(feed.tabs['Deal Inputs'].some((r) => r[1] === 'askPrice' && r[3] === 600000));
  assert.ok(sheet1a.some((r) => r[0] === 'Seller’s ask · secondhand, not confirmed' && r[1] === money(600000)));
});

test('googleEmailAllowed accepts a Google ID token with an allowlisted aud', async () => {
  const { googleEmailAllowed } = await loadProformaFeedModule({
    env: { PROFORMA_FEED_AUDIENCE: ALLOWED_AUD },
    fetchImpl: mockTokenInfo({ aud: ALLOWED_AUD }),
  });
  assert.equal(await googleEmailAllowed(`Bearer ${VALID_JWT}`), true);
});

test('googleEmailAllowed supports comma-separated PROFORMA_FEED_AUDIENCE values for rotation', async () => {
  const { googleEmailAllowed } = await loadProformaFeedModule({
    env: { PROFORMA_FEED_AUDIENCE: ` ${ALLOWED_AUD} , ${ROTATION_AUD} ` },
    fetchImpl: mockTokenInfo({ aud: ROTATION_AUD }),
  });
  assert.equal(await googleEmailAllowed(`Bearer ${VALID_JWT}`), true);
});

test('googleEmailAllowed rejects a Google ID token with a foreign aud', async () => {
  const { googleEmailAllowed } = await loadProformaFeedModule({
    env: { PROFORMA_FEED_AUDIENCE: ALLOWED_AUD },
    fetchImpl: mockTokenInfo({ aud: FOREIGN_AUD }),
  });
  assert.equal(await googleEmailAllowed(`Bearer ${VALID_JWT}`), false);
});

test('googleEmailAllowed rejects a Google ID token with a missing, empty, or non-string aud', async () => {
  for (const aud of [undefined, null, '', '   ', [ALLOWED_AUD]]) {
    const { googleEmailAllowed } = await loadProformaFeedModule({
      env: { PROFORMA_FEED_AUDIENCE: ALLOWED_AUD },
      fetchImpl: mockTokenInfo({ aud }),
    });
    assert.equal(await googleEmailAllowed(`Bearer ${VALID_JWT}`), false, `expected rejection for aud=${JSON.stringify(aud)}`);
  }
});

test('googleEmailAllowed fails closed when PROFORMA_FEED_AUDIENCE is unset or empty', async () => {
  for (const env of [{}, { PROFORMA_FEED_AUDIENCE: '' }, { PROFORMA_FEED_AUDIENCE: ' ,  , ' }]) {
    let fetched = false;
    const { googleEmailAllowed } = await loadProformaFeedModule({
      env,
      fetchImpl: async (...args) => {
        fetched = true;
        return mockTokenInfo({ aud: ALLOWED_AUD })(...args);
      },
    });
    assert.equal(await googleEmailAllowed(`Bearer ${VALID_JWT}`), false, `expected fail-closed for env=${JSON.stringify(env)}`);
    assert.equal(fetched, false, 'should fail closed before querying tokeninfo when PROFORMA_FEED_AUDIENCE is not configured');
  }
});

test('proforma-feed handler returns 401 for foreign aud and keeps x-feed-key working without PROFORMA_FEED_AUDIENCE', async () => {
  const { handler: foreignHandler } = await loadProformaFeedModule({
    env: { PROFORMA_FEED_AUDIENCE: ALLOWED_AUD },
    fetchImpl: mockTokenInfo({ aud: FOREIGN_AUD }),
  });
  const denied = await foreignHandler(new Request('https://example.test/proforma-feed?slug=charlotte', {
    method: 'GET',
    headers: { authorization: `Bearer ${VALID_JWT}` },
  }));
  assert.equal(denied.status, 401);

  const { handler: keyHandler } = await loadProformaFeedModule({
    env: { PROFORMA_FEED_KEY: 'test-shared-secret' },
  });
  const badSlugWithValidKey = await keyHandler(new Request('https://example.test/proforma-feed?slug=BAD_SLUG', {
    method: 'GET',
    headers: { 'x-feed-key': 'test-shared-secret' },
  }));
  assert.equal(badSlugWithValidKey.status, 400);
});
