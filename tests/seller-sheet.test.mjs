import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { seenBy } from '../src/lib/visibility.js';
import { transformSync } from 'esbuild';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildProformaSheetData } from '../src/lib/proformaSheet.js';
import { buildProformaTables, proformaTabGrid } from '../src/lib/proformaTables.js';
import { buildDealSnapshot } from '../src/lib/dealSnapshot.js';
import { buildLeadGuide } from '../src/lib/dealplan.js';
import { money } from '../src/lib/dealmath.js';
import * as legacyDeal from '../src/lib/legacyDeal.js';

const base = { units: 10, rent: 1000, valueCapRate: 9, refiRate: 7.5, refiYears: 30, refiLtv: 75, refiDscr: 1.25, refiFeesFlat: 15000, realtorFeeAmount: 10000, opex: { taxesAnnual: 13544, insuranceAnnual: 6500, waterSewerTrashAnnual: 12000, commonAreaUtilitiesAnnual: 1800, wifiAnnual: 1140, camerasAnnual: 200, mgmtHelpAnnual: 1200, repairsMaintPct: 8, reservesPerUnitAnnual: 450, snowLawnAnnual: 3000, rentalRegPerUnitAnnual: 15, pestControlAnnual: 0, turnoverAnnual: 0, legalAccountingAnnual: 0, vacancyPct: 5, wifiRentAddPerUnit: 30, waterBillBackPct: 75, capRate: 9 } };
const plan = { units: Array.from({ length: 10 }, (_, i) => ({ id: String(i + 1), rehab: i === 8 ? 0 : 8000, ready: 0, occupied: i === 8 })), costs: [{ label: 'Speed Queen laundry', group: 'laundry', cost: 16390 }, { label: 'Building setup', group: 'systems', cost: 32050 }], contingency: 20000, refiMonth: 12 };
const offer = { structure: 'wrap', inputs: { note: 275000, rate: 6.5, amortYears: 25, renoFromSeller: true, renoRate: 8, closing: 5500, billsFromRent: true } };
const input = { base, plan, offer, guide: buildLeadGuide(base, plan, offer), role: 'owner' };

const read = (path) => readFileSync(path, 'utf8');
test('Sheet renders native financial tables and both safe external links without an iframe', () => {
  const require = createRequire(import.meta.url);
  const code = transformSync(read('src/components/ProformaSheetView.jsx'), { loader: 'jsx', format: 'cjs', jsx: 'automatic' }).code;
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', code)(mod, mod.exports, (id) => {
    if (id === './Shell.jsx') return { Card: ({ children }) => React.createElement('div', null, children), CardTitle: ({ children }) => React.createElement('h2', null, children) };
    if (id === '../lib/proformaSheet.js') return { buildProformaSheetData, rentCompBenchmarks: [] };
    if (id === '../lib/proformaTables.js') return { buildProformaTables };
    if (id === '../lib/dealmath.js') return { money };
    if (id === '../lib/legacyDeal.js') return legacyDeal;
    if (id === '../lib/useDealModel.js' || id === '../lib/supabase.js') return {};
    return require(id);
  });
  const sampleSheetBase = 'https://docs.google.com/spreadsheets/d/SAMPLE_SHEET_ID_1234567890';
  const html = renderToStaticMarkup(React.createElement(mod.exports.NativeProformaSheet, { ...input, dealSlug: legacyDeal.LEGACY_DEAL_SLUG, sheetUrl: sampleSheetBase }));
  assert.doesNotMatch(html, /<iframe/);
  assert.ok(html.includes(`href="${sampleSheetBase}/edit?usp=sharing"`));
  assert.ok(html.includes(`href="${sampleSheetBase}/copy"`));
  assert.match(html, /target="_blank" rel="noopener noreferrer"/);
  for (const label of ['Plan 1A', 'Plan 1B', 'Rent Comps', 'Key returns', 'Operating expenses', 'Stage 1', 'Stage 2', 'Itemized repairs']) assert.ok(html.includes(label), label);
  assert.match(html, /\$10,000/);

  const noSheetHtml = renderToStaticMarkup(React.createElement(mod.exports.NativeProformaSheet, { ...input, dealSlug: legacyDeal.LEGACY_DEAL_SLUG }));
  assert.doesNotMatch(noSheetHtml, /Open in Google Sheets|Make a copy/);
});

test('Sheet shows the seller ask as a low-profile row under purchase price only when set', () => {
  const require = createRequire(import.meta.url);
  const code = transformSync(read('src/components/ProformaSheetView.jsx'), { loader: 'jsx', format: 'cjs', jsx: 'automatic' }).code;
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', code)(mod, mod.exports, (id) => {
    if (id === './Shell.jsx') return { Card: ({ children }) => React.createElement('div', null, children), CardTitle: ({ children }) => React.createElement('h2', null, children) };
    if (id === '../lib/proformaSheet.js') return { buildProformaSheetData, rentCompBenchmarks: [] };
    if (id === '../lib/proformaTables.js') return { buildProformaTables };
    if (id === '../lib/dealmath.js') return { money };
    if (id === '../lib/legacyDeal.js') return legacyDeal;
    if (id === '../lib/useDealModel.js' || id === '../lib/supabase.js') return {};
    return require(id);
  });
  const withAsk = renderToStaticMarkup(React.createElement(mod.exports.NativeProformaSheet, { ...input, dealSlug: legacyDeal.LEGACY_DEAL_SLUG, base: { ...base, askPrice: 600000 }, role: 'reviewer' }));
  const at = withAsk.indexOf('Purchase price');
  const askAt = withAsk.indexOf('Seller’s ask · secondhand, not confirmed');
  assert.ok(at > -1 && askAt > at, 'ask row sits after purchase price');
  assert.ok(withAsk.slice(askAt).includes('$600,000'));
  const noAsk = renderToStaticMarkup(React.createElement(mod.exports.NativeProformaSheet, { ...input, role: 'reviewer' }));
  assert.ok(!noAsk.includes('Seller’s ask'));
});

test('Native sheet reconciles all 14 OpEx rows, repairs, realtor fee and both contingency cases to canonical snapshots', () => {
  for (const rent of [850, 1000, 1250]) for (const timing of ['closing', 'refi']) {
    const current = { ...input, base: { ...base, rent, realtorFeeTiming: timing } };
    const data = buildProformaSheetData(current);
    assert.equal(data.expenses.length, 14);
    assert.ok(Math.abs(data.expenses.reduce((s, l) => s + l.annual, 0) - data.calc.totalExpensesAnnual) < 0.01);
    assert.ok(Math.abs(data.egi - data.calc.totalExpensesAnnual - data.snapshot.noiAnnual) < 0.01);
    assert.equal(data.repairs.reduce((s, l) => s + (l.amount || 0), 0), data.snapshot.ledger1A.plannedRepairs);
    assert.deepEqual(data.snapshot, buildDealSnapshot({ ...current, contingencyUsed: 0 }));
    assert.deepEqual(data.withContingency, buildDealSnapshot({ ...current, contingencyUsed: 20000 }));
    for (const key of ['plan1A', 'plan1B']) assert.ok(data.withContingency[key].metrics.refiCash < data.snapshot[key].metrics.refiCash);
  }
});

test('Shared guide preserves the same financial figures without importing the private owner plan', () => {
  const shared = buildProformaSheetData({ ...input, plan: null, role: 'reviewer' });
  const owner = buildProformaSheetData(input);
  for (const k of ['noiAnnual', 'arv', 'refiLoan']) assert.equal(shared.snapshot[k], owner.snapshot[k]);
  assert.equal(shared.repairs.filter((r) => /^Unit /.test(r.label)).length, 10);
  assert.equal(shared.repairs.reduce((s, r) => s + (r.amount || 0), 0), owner.snapshot.ledger1A.plannedRepairs);
  assert.doesNotMatch(read('src/lib/proformaSheet.js'), /from ['"].*dealplan/);
});
test('Seller real and preview galleries include only explicitly shared walkthrough media', () => {
  assert.match(read('src/views/Seller.jsx'), /useDealGallery\(deal, 'seller', preview, \{ includeWalkthrough: true, includeVideos: true, externalRows: rows \}\)/);
  const rows = [{ id: 1, visibility: 'seller' }, { id: 2, visibility: 'team', audience: ['seller'] }, { id: 3, visibility: null }];
  assert.deepEqual(seenBy('seller', rows).map((r) => r.id), [1]);
  assert.match(read('src/components/Photos.jsx'), /if \(!deal\?\.id \|\| !includeWalkthrough\)/);
});
test('other gallery callers preserve default walkthrough access', () => {
  assert.match(read('src/components/Photos.jsx'), /includeWalkthrough = true/);
  for (const file of ['Owner', 'Reviewer', 'Lender', 'Realtor']) assert.doesNotMatch(read(`src/views/${file}.jsx`), /includeWalkthrough: false/);
});
test('Sheet is wired only into the three requested roles and seller bundle guard', () => {
  for (const file of ['Owner', 'Reviewer', 'Lender']) {
    const source = read(`src/views/${file}.jsx`);
    assert.match(source, /\['sheet', 'Sheet'\]/);
    assert.match(source, /<ProformaSheetView/);
  }
  for (const file of ['Seller', 'Realtor']) assert.doesNotMatch(read(`src/views/${file}.jsx`), /ProformaSheetView|1_hiNc_I6LOdqLjUpn5RK0DM8SGvU-AcZhaaN-PLJP_M|\['sheet', 'Sheet'\]/);
  assert.match(read('scripts/check-realtor-bundles.mjs'), /Seller proforma sheet leak/);
});
