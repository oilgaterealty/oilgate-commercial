import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bundleFeed, FEED_BUNDLE } from '../scripts/build-proforma-feed.mjs';
import { buildProformaFeed, PROFORMA_SHEET_TABS } from '../src/lib/proformaFeed.js';
import { buildProformaSheetData } from '../src/acquisitions/lib/proformaSheet.js';
import { buildProformaTables } from '../src/acquisitions/lib/proformaTables.js';
import { buildLeadGuide } from '../src/acquisitions/lib/dealplan.js';
import { money } from '../src/acquisitions/lib/dealmath.js';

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
