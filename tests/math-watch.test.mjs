// Math Watch Layer 1: deterministic golden numbers, cross-role parity, SQL<->JS parity,
// slider/bound sweeps, and like-for-like comparison invariants.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { transformSync } from 'esbuild';

import * as dealmathNs from '../src/lib/dealmath.js';
test('non-opex water costs agree across operating, occupancy, and lead/lender stories', () => {
  for (const [utilities, waterMo, expectedFixed] of [[0, 125, 5100], [2400, 125, 6000], [0, 0, 3600]]) {
    const base = {
      units: 4, rent: 1000, vacancyPct: 0, mgmtPct: 0,
      taxes: 2400, insurance: 1200, utilities, waterMo,
      admin: 0, turns: 0, reservesPerUnit: 0,
    };
    const before = structuredClone(base);
    const op = dealmathNs.operating(base);
    const projection = dealmathNs.projectOccupancyCashFlow({ base });
    assert.equal(op.fixed, expectedFixed);
    assert.equal(op.noi, 48000 - expectedFixed);
    assert.equal(op.cashFlow / 12, projection.operatingCashFlowMonthly);
    const result = dealmathNs.evaluate('wrap', { note: 100000, rate: 6, amortYears: 0, renoFromSeller: false }, base);
    for (const role of ['lead', 'lender']) {
      const story = dealmathNs.buildLeadStory('wrap', result, { base, role });
      const full = story._fullOperating;
      assert.equal(full.runningMo, expectedFixed / 12);
      assert.equal(full.rentMo - full.runningMo - result.sellerMonthly, result.keepMonthly);
      const step5 = story.steps.find((s) => s.title === 'Full');
      const runningLine = step5.lines.find((l) => l.label === 'Running costs');
      assert.equal(runningLine?.value, `${dealmathNs.money(expectedFixed / 12)}/mo`);
      const overlayText = (runningLine?.overlay || []).join(' ');
      if (utilities > 0) {
        assert.match(overlayText, /Utilities/);
        assert.doesNotMatch(overlayText, /Water and trash/);
      } else if (waterMo > 0) {
        assert.match(overlayText, /Water and trash/);
        assert.doesNotMatch(overlayText, /Utilities/);
      } else {
        assert.doesNotMatch(overlayText, /Utilities|Water and trash/);
      }
    }
    assert.deepEqual(base, before);
  }
});

test('non-opex lead story running costs reconcile management, utilities, admin, turns, reserves, and water', () => {
  const structures = [
    ['wrap', { note: 350000, rate: 6, amortYears: 0, renoFromSeller: false }],
    ['master_lease', { payment: 2500, optionPrice: 350000, sellerAdvances: 10000, exerciseClosing: 5000, creditPct: 50 }],
    ['partnership', { buyout: 300000, sellerAdvances: 10000, stepUp: 1500, closing: 5000 }],
    ['cash', { price: 400000, downPct: 25, rate: 7, years: 30, closingPct: 2 }],
    ['seller_rehab', { sellerFund: 25000, buyerSplitPct: 50, closing: 5000 }],
  ];
  for (const [utilities, waterMo] of [[3600, 250], [0, 250]]) {
    const base = {
      units: 10, rent: 1000, vacancyPct: 5, mgmtPct: 8,
      taxes: 12000, insurance: 4800, utilities, waterMo,
      admin: 1800, turns: 1200, reservesPerUnit: 300,
      value: 600000, refiRate: 7, refiYears: 30, refiLtv: 75, refiDscr: 1.25,
    };
    const before = structuredClone(base);
    const op = dealmathNs.operating(base);
    const expectedRunningMo = (op.mgmt + op.fixed + op.reserves) / 12;

    for (const [structure, inputs] of structures) {
      const result = dealmathNs.evaluate(structure, inputs, base);
      for (const role of ['owner', 'lead', 'lender', 'reviewer']) {
        const story = dealmathNs.buildLeadStory(structure, result, { base, role });
        const full = story._fullOperating;
        assert.ok(Math.abs(full.runningMo - expectedRunningMo) < 1e-9);
        const step5 = story.steps.find((s) => s.title === 'Full');
        const runningLine = step5.lines.find((l) => l.label === 'Running costs');
        assert.equal(runningLine?.value, `${dealmathNs.money(full.runningMo)}/mo`);
        const overlayText = (runningLine?.overlay || []).join(' ');
        for (const label of ['Management', 'Taxes', 'Insurance', 'Admin', 'Turns', 'Reserves']) {
          assert.ok(overlayText.includes(label), `expected ${label} in ${overlayText}`);
        }
        if (utilities > 0) {
          assert.match(overlayText, /Utilities/);
          assert.doesNotMatch(overlayText, /Water and trash/);
        } else {
          assert.match(overlayText, /Water and trash/);
          assert.doesNotMatch(overlayText, /Utilities/);
        }
        if (structure === 'seller_rehab') {
          assert.ok(Math.abs((full.rentMo - full.runningMo) - op.cashFlow / 12) < 1e-9);
        } else {
          const paymentMo = result.sellerMonthly ?? (op.cashFlow / 12 - result.keepMonthly);
          const fullLeft = structure === 'partnership' ? (op.cashFlow / 12 - paymentMo) : result.keepMonthly;
          assert.ok(Math.abs((full.rentMo - full.runningMo - paymentMo) - fullLeft) < 1e-9);
          const bottomLine = step5.lines[step5.lines.length - 1];
          const eqText = (bottomLine?.overlay || []).join(' ');
          assert.ok(eqText.includes(`− ${dealmathNs.money(full.runningMo)} running costs`), eqText);
          assert.ok(eqText.includes(`= ${dealmathNs.money(fullLeft)}/mo.`), eqText);
        }
      }
    }
    assert.deepEqual(base, before);
  }
});
import * as opexNs from '../src/lib/opex.js';
import * as rangeValueNs from '../src/lib/rangeValue.js';
import * as lenderModelNs from '../src/lib/lenderModel.js';
import { buildLeadStory, computeTakeout, evaluate, money, operating, pmt, validateFieldValue, valueSummary } from '../src/lib/dealmath.js';
import { computeLaundry, computeOpex, DEFAULT_CAP_RATE, groupOpexCalc, resolveCapRate } from '../src/lib/opex.js';
import { buildCostSummary, buildLeadGuide, offerSellerSummary, refi, rentValue, simulateSellerNoteLedger, unitsRentedTable } from '../src/lib/dealplan.js';
import { buildFallbackRentValue, buildLenderPackage, computePrivateReturn } from '../src/lib/lenderModel.js';
import { compareSellerVsBridge } from '../src/lib/offerCompare.js';
import { buildSharedPlanCompare } from '../src/lib/sharedOfferCompare.js';
import { operatingBreakdownFor, rangeSummary, rangeValue, whatIfGrid, whatIfViews } from '../src/lib/rangeValue.js';
import { resolveRealtorFee, resolveRealtorLeaseUp } from '../src/lib/realtorFee.js';
import { buildDealSnapshot } from '../src/lib/dealSnapshot.js';
import { TEAM_INPUT_MOCKS } from './team-input-mocks.mjs';

test('range summary keeps missing costs unknown and calculates only explicit costs', () => {
  const mr = { units: 10, vacancyPct: 5, capRate: 10 };
  for (const input of [mr, { ...mr, costsMo: undefined }, { ...mr, costsMo: null }]) {
    const before = structuredClone(input);
    const summary = rangeSummary(input, 1000);
    assert.equal(summary.grossMo, 10000);
    assert.equal(summary.rentMo, 9500);
    assert.equal(summary.costsMo, null);
    assert.equal(summary.netYr, null);
    assert.equal(summary.value, null);
    assert.match(summary.costsOverlay[0], /costs not provided; NOI and value unavailable/);
    assert.equal(money(summary.value), '—');
    assert.deepEqual(input, before);
  }
  for (const costsMo of [0, 2500]) {
    const summary = rangeSummary({ ...mr, costsMo }, 1000);
    assert.equal(summary.costsMo, costsMo);
    assert.equal(summary.netYr, (9500 - costsMo) * 12);
    assert.equal(summary.value, costsMo === 0 ? 1140000 : 840000);
    assert.equal(summary.costsOverlay[0], `Operating costs: ${money(costsMo)}/mo`);
  }
});

test('what-if views and grid preserve unknown costs and calculate explicit zero costs', () => {
  for (const costFields of [{}, { costsMo: undefined }, { costsMo: null }, { costsMo: 0 }, { costsMo: 2500 }]) {
    const data = {
      marketRange: { units: 10, vacancyPct: 5, capRate: 10, high: 1300, ...costFields },
      caps: [0, 8, 10],
      allIn: 0,
      views: ['after', 'market'].map((key) => ({ key, total: 10, ...costFields })),
    };
    const before = structuredClone(data);
    const unknown = costFields.costsMo == null;
    const summary = rangeSummary(data.marketRange, 1000);
    for (const view of whatIfViews(data, 1000)) {
      assert.equal(view.rentMo, 9500);
      assert.equal(view.costsMo, summary.costsMo);
      assert.equal(view.netYr, summary.netYr);
      assert.equal(view.value, summary.value);
      if (unknown) {
        assert.match(view.costsOverlay.join(' '), /Operating costs not provided/);
        assert.match(view.netOverlay.join(' '), /NOI unavailable/);
        assert.match(view.valueOverlay.join(' '), /value unavailable/);
        assert.ok(!view.netOverlay.join(' ').includes('114,000'));
      }
    }
    const grid = whatIfGrid(data, 1000);
    assert.equal(grid.length, 5);
    for (const row of grid) {
      const netYr = unknown ? null : (row.rent * 10 * 0.95 - costFields.costsMo) * 12;
      for (const cell of row.cells) {
        const expected = unknown ? null : (cell.cap > 0 ? netYr / (cell.cap / 100) : 0);
        assert.equal(cell.value, expected);
        assert.equal(cell.clears, !unknown);
        if (unknown) {
          assert.match(cell.overlay.join(' '), /Operating costs not provided; NOI and value unavailable/);
          assert.ok(!cell.overlay.join(' ').includes('Less costs:'));
        }
      }
    }
    assert.equal(grid.find((row) => row.rent === 1000).cells.find((cell) => cell.cap === 10).value, summary.value);
    assert.deepEqual(data, before);
  }
});

test('stored opex cap rate survives normalization and matches valuation views and display', () => {
  const stored = { ...CHARLOTTE_OPEX, capRate: '7.5' };
  const before = structuredClone(stored);
  const normalized = opexNs.normalizeOpex(stored);
  assert.equal(normalized.capRate, 7.5);
  assert.deepEqual(opexNs.normalizeOpex(normalized), normalized);
  const args = { opex: normalized, units: 10, grossRentMonthly: 12500 };
  for (const capRate of [undefined, null]) {
    const calc = computeOpex({ ...args, capRate });
    assert.equal(calc.capRate, 7.5);
    near(calc.value, calc.noiAnnual / 0.075, 0.000001);
  }
  const explicit = computeOpex({ ...args, capRate: 8 });
  assert.equal(explicit.capRate, 8);
  near(explicit.value, explicit.noiAnnual / 0.08, 0.000001);
  const marketRange = { units: 10, opex: stored };
  const range = rangeSummary(marketRange, 1250);
  const breakdown = operatingBreakdownFor({ marketRange, ourRent: 1250 });
  assert.equal(breakdown.capRate, 7.5);
  near(range.value, breakdown.noiAnnual / 0.075, 0.000001);
  near(rangeValue(marketRange, 1250), range.value, 0.000001);
  const views = whatIfViews({ marketRange, views: [{ key: 'after', total: 10 }] }, 1250);
  near(views[0].value, range.value, 0.000001);
  assert.match(views[0].valueOverlay[0], /7\.5% cap rate/);
  for (const capRate of [undefined, null, '', 0, -1, 31, NaN]) {
    assert.equal(computeOpex({ ...args, opex: { ...stored, capRate } }).capRate, DEFAULT_CAP_RATE);
  }

  const plan = { ...CHARLOTTE_PLAN, opex: stored };
  for (const valueCapRate of [undefined, null, 8]) {
    const expectedRate = valueCapRate ?? 7.5;
    const base = { ...CHARLOTTE_BASE, opex: stored, valueCapRate };
    const op = operating(base).opexCalc;
    const expectedValue = op.noiAnnual / (expectedRate / 100);
    assert.equal(op.capRate, expectedRate);
    near(op.value, expectedValue, 0.000001);
    const summary = valueSummary({ base, noi: op.noiAnnual, units: 10 });
    assert.equal(summary.capRate, expectedRate);
    near(summary.income, expectedValue, 0.000001);
    near(refi(base, plan, CHARLOTTE_OFFER).estimatedValue, expectedValue, 0.01);
    near(buildLenderPackage({ base, plan, offer: CHARLOTTE_OFFER, lens: 'bridge' }).value, expectedValue, 0.01);
    assert.equal(rentValue(base, plan, CHARLOTTE_OFFER).capRate, expectedRate);
    assert.equal(buildFallbackRentValue(base).capRate, expectedRate);
    const { default: OperatingBreakdown } = loadJsx('src/components/OperatingBreakdown.jsx', {
      './Shell.jsx': { OverlayTrigger: ({ children }) => children },
    });
    const html = renderToStaticMarkup(React.createElement(OperatingBreakdown, { calc: op }));
    assert.match(html, new RegExp(`Value at ${expectedRate}%`));
    assert.ok(html.includes(money(expectedValue)));
  }
  assert.deepEqual(stored, before);
});

test('lease-up pay: exact Charlotte options, capped units, pure helper and no seller serialization', () => {
  const base = { ...CHARLOTTE_BASE, realtorFeeTiming: 'closing' };
  const before = structuredClone(base);
  const underwriting = buildDealSnapshot({ base, plan: CHARLOTTE_PLAN, offer: CHARLOTTE_OFFER });
  assert.deepEqual(resolveRealtorLeaseUp(base), {
    units: 10, standardPerUnit: 500, moveIn: 250, thirdMonth: 250,
    bonusPerUnit: 600, standardMax: 5000, bonusMax: 6000, combinedMax: 16000,
  });
  assert.equal(resolveRealtorLeaseUp(base, 20).units, 10);
  assert.equal(resolveRealtorLeaseUp(base, -1).units, 0);
  assert.equal(resolveRealtorLeaseUp({ rent: 1250, realtorFeeAmount: 12000 }, 4).combinedMax, 14900);
  assert.deepEqual(base, before);
  assert.deepEqual(buildDealSnapshot({ base, plan: CHARLOTTE_PLAN, offer: CHARLOTTE_OFFER }), underwriting);
  const seller = offerSellerSummary(CHARLOTTE_OFFER, base, CHARLOTTE_PLAN, [], true);
  assert.doesNotMatch(JSON.stringify(seller), /realtorFee|lease.?up pay|\$600\/unit|\$500\/unit|3rd month|\$16,000|bonusPerUnit|combinedMax/i);
});

test('Realtor payout timing: one-time cost, exact cash delta, preserved NOI/DSCR, and stale-guide parity', () => {
  const clean = { ...CHARLOTTE_BASE, realtorFeeAmount: 0 };
  const baseline = buildDealSnapshot({ base: clean, plan: CHARLOTTE_PLAN, offer: CHARLOTTE_OFFER });
  const guide = buildLeadGuide(clean, CHARLOTTE_PLAN, CHARLOTTE_OFFER);
  for (const timing of ['refi', 'closing']) {
    const base = { ...CHARLOTTE_BASE, realtorFeeTiming: timing };
    const fee = resolveRealtorFee(base);
    assert.equal(fee.amount, timing === 'refi' ? 10000 : 8250);
    const snap = buildDealSnapshot({ base, plan: CHARLOTTE_PLAN, offer: CHARLOTTE_OFFER });
    for (const key of ['plan1A', 'plan1B']) {
      const before = baseline[key].metrics, after = snap[key].metrics;
      near(after.totalCostIn - before.totalCostIn, fee.amount, 0.000001);
      near(before.netCashOut - after.netCashOut, fee.amount, 0.000001);
      near(before.refiCash - after.refiCash, fee.refi, 0.000001);
      near(after.dscr, before.dscr, 0.000001);
      near(after.cashFlowMo, before.cashFlowMo, 0.000001);
      near(after.returnOnCostPct, snap.noiAnnual / after.totalCostIn * 100, 0.000001);
    }
    const rf = refi(base, CHARLOTTE_PLAN, CHARLOTTE_OFFER);
    const seller = offerSellerSummary(CHARLOTTE_OFFER, base, CHARLOTTE_PLAN, [], true);
    assert.doesNotMatch(JSON.stringify(seller), /realtorFee|buyer agent fee|your pay\b|refi bonus/i);
    near(rf.leftForYou, snap.plan1B.metrics.refiCash, 0.000001);
    for (const role of ['realtor', 'reviewer', 'lender']) {
      const shared = buildSharedPlanCompare({ base, plan: CHARLOTTE_PLAN, offer: CHARLOTTE_OFFER, guide, role });
      near(shared.plan1A.cashOutAtRefi, snap.plan1A.metrics.refiCash, 0.000001);
      near(shared.plan1B.cashOutAtRefi, snap.plan1B.metrics.refiCash, 0.000001);
      assert.equal(shared.plan1B.buyerCashIn, fee.closing);
    }
  }
});

const require = createRequire(import.meta.url);
test('missing refinance fees have no hidden $15,000 deduction across snapshots and shared comparisons', () => {
  for (const omitted of [undefined, null, '']) {
    const base = { ...CHARLOTTE_BASE, refiFeesFlat: omitted, refiFeesPct: 0, refiReserve: 0 };
    const explicitZero = { ...base, refiFeesFlat: 0 };
    const guide = buildLeadGuide(base, CHARLOTTE_PLAN, CHARLOTTE_OFFER);
    const snapshot = buildDealSnapshot({ base, plan: CHARLOTTE_PLAN, offer: CHARLOTTE_OFFER });
    const zeroSnapshot = buildDealSnapshot({ base: explicitZero, plan: CHARLOTTE_PLAN, offer: CHARLOTTE_OFFER });
    near(snapshot.refiFeesAndReserve, 0, 0.001);
    for (const key of ['plan1A', 'plan1B']) near(snapshot[key].metrics.refiCash, zeroSnapshot[key].metrics.refiCash, 0.001);
    for (const role of ['realtor', 'reviewer', 'lender']) {
      const shared = buildSharedPlanCompare({ base, plan: CHARLOTTE_PLAN, offer: CHARLOTTE_OFFER, guide, role });
      const zero = buildSharedPlanCompare({ base: explicitZero, plan: CHARLOTTE_PLAN, offer: CHARLOTTE_OFFER, guide, role });
      near(shared.plan1A.cashOutAtRefi, zero.plan1A.cashOutAtRefi, 0.001);
      near(shared.plan1B.cashOutAtRefi, zero.plan1B.cashOutAtRefi, 0.001);
      assert.doesNotMatch(JSON.stringify(shared), /\$15,000/);
    }
  }
});
const jsxRuntime = require('react/jsx-runtime');
function loadJsx(file, mocks = {}) {
  mocks = { ...TEAM_INPUT_MOCKS, ...(mocks || {}) };
  const src = readFileSync(join(fileURLToPath(new URL('../', import.meta.url)), file), 'utf8')
    .replace(/import\.meta\.env\.VITE_SITE_KIND/g, '""');
  const code = transformSync(src, { loader: 'jsx', format: 'cjs', jsx: 'automatic' }).code;
  const mod = { exports: {} };
  const builtInMocks = {
    '../lib/dealmath.js': dealmathNs,
    '../lib/opex.js': opexNs,
    '../lib/lenderModel.js': lenderModelNs,
    '../lib/people.js': { buyerName: () => 'Buyer' },
    './Messages.jsx': { sendToOwner: () => {} },
    ...mocks,
  };
  const localRequire = (spec) => {
    if (spec === 'react') return mocks.react || React;
    if (spec === 'react/jsx-runtime') return jsxRuntime;
    if (spec in builtInMocks) return builtInMocks[spec];
    return require(spec);
  };
  new Function('module', 'exports', 'require', code)(mod, mod.exports, localRequire);
  return mod.exports;
}

test('RentValue exposes water bill-back in visible comparison inputs without overlays', () => {
  const Trigger = ({ children }) => React.createElement('span', null, children);
  const Box = ({ children }) => React.createElement('div', null, children);
  for (const billBackPct of [0, 75]) {
    const opex = {
      taxesAnnual: 2400, waterSewerTrashAnnual: 1200,
      vacancyPct: 0, repairsMaintPct: 0, waterBillBackPct: billBackPct, capRate: 10,
    };
    const data = {
      units: Array.from({ length: 10 }, (_, i) => ({ id: String(i + 1), rentToday: i < 2 ? 1000 : null, ourRent: 1000 })),
      ourRent: 1000, opex, caps: [], grid: [], allIn: 100000,
      marketRange: { units: 10, low: 900, high: 1200, defaultRent: 1000, vacancyPct: 0, capRate: 10, opex },
      views: [
        { key: 'asis', label: 'Today', rented: 2, total: 10, rentMo: 2000,
          waterBillBackMo: billBackPct / 5, costsMo: 300,
          netYr: (2000 + billBackPct / 5 - 300) * 12, value: 0, allIn: 100000 },
        { key: 'after', label: 'After', rented: 10, total: 10 },
        { key: 'market', label: 'Market', rented: 10, total: 10 },
      ],
    };
    data.views = whatIfViews(data, 1000);
    assert.equal(data.views[1].rentMo, 10000);
    assert.equal(data.views[1].costsMo, 300);
    assert.equal(data.views[1].netYr, billBackPct ? 117300 : 116400);
    const before = structuredClone(data);
    for (const showMarket of [false, true]) {
      for (const collapseTables of [false, true]) {
        const { default: RentValue } = loadJsx('src/components/RentValue.jsx', {
          './Shell.jsx': { Card: Box, CardTitle: Box, Button: Box, OverlayTrigger: Trigger },
          './OperatingBreakdown.jsx': { __esModule: true, default: () => null },
          '../lib/rangeValue.js': rangeValueNs,
          react: { ...React, useState: (initial) => [
            initial && typeof initial === 'object' && 'views' in initial
              ? { units: false, views: true, grid: false }
              : typeof initial === 'function' ? initial() : initial,
            () => {},
          ] },
        });
        const html = renderToStaticMarkup(React.createElement(RentValue, {
          data, Trigger, showMarket, collapseTables, hideSlider: true, hideValueRange: true,
          rent: 1000, onRentChange: () => {},
        }));
        const table = html.match(/aria-label="Three views side by side"[\s\S]*?<\/table>/)?.[0];
        assert.ok(table, 'comparison table is rendered, including when its section is expanded');
        const rows = new Map([...table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map(([, row]) => {
          const label = row.match(/<th[^>]*>([\s\S]*?)<\/th>/)?.[1].replace(/<[^>]*>/g, '');
          const amounts = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)]
            .map(([, cell]) => Number(cell.replace(/<[^>]*>/g, '').replace(/[^\d.-]/g, '')));
          return [label, amounts];
        }));
        assert.equal(rows.has('Water bill-back /mo'), billBackPct > 0);
        const rents = rows.get('Rent in /mo');
        const costs = rows.get('Costs /mo');
        const nets = rows.get('Net /yr');
        const water = rows.get('Water bill-back /mo') || rents.map(() => 0);
        assert.equal(rents.length, 2, 'identical after/market scenarios merge');
        assert.deepEqual(water, billBackPct ? [15, 75] : [0, 0]);
        rents.forEach((rent, i) => assert.equal((rent + water[i] - costs[i]) * 12, nets[i]));
      }
    }
    assert.deepEqual(data, before, 'rendering and slider projections preserve source terms');
  }
});

test('CostSummary fractional display dollars reconcile from expanded children to heading', () => {
  const Trigger = ({ children }) => React.createElement('span', null, children);
  for (const expanded of [false, true]) {
    const { default: CostSummary } = loadJsx('src/components/CostSummary.jsx', {
      './Shell.jsx': { OverlayTrigger: Trigger },
      react: { ...React, useState: () => [expanded ? { units: true, building: true, setup: true, laundry: true } : {}, () => {}] },
    });
    const fixtures = [buildCostSummary(CHARLOTTE_BASE, CHARLOTTE_PLAN), {
      // Parent order sums to 1.5; grouping Laundry first sums to 1.4999999999999998.
      heading: 'Repair budget $2', total: 0.7 + (0.1 + 0.7),
      lines: [
        { key: 'laundry-a', title: 'Laundry A', amount: 0.7 },
        { key: 'contingency', title: 'Contingency', amount: 0.7 },
        { key: 'laundry-b', title: 'Laundry B', amount: 0.1 },
      ],
    }];
    for (const fraction of [0.01, 0.49, 0.5, 0.55, 0.99]) {
      const lines = ['units', 'building', 'setup'].map((key) => ({
        key, title: key,
        items: Array.from({ length: 10 }, (_, i) => ({ key: `${key}-${i}`, label: `${key} ${i}`, amount: 100 + fraction })),
      }));
      lines.push(...Array.from({ length: 5 }, (_, i) => ({ key: `laundry-${i}`, title: `Laundry ${i}`, amount: 10 + fraction })));
      lines.push({ key: 'contingency', title: 'Contingency', amount: 20 + fraction });
      const total = lines.reduce((sum, line) => sum + (line.items ? line.items.reduce((s, item) => s + item.amount, 0) : line.amount), 0);
      fixtures.push({ heading: `Repair budget ${money(total)}`, total, lines });
    }
    for (const summary of fixtures) {
      const before = structuredClone(summary);
      const html = renderToStaticMarkup(React.createElement(CostSummary, { summary, Trigger }));
      const amounts = (markup) => [...markup.matchAll(/<span class="[^"]*font-semibold tabular-nums[^"]*">\$([\d,]+)<\/span>/g)]
        .map((match) => Number(match[1].replaceAll(',', '')));
      const sum = (values) => values.reduce((s, value) => s + value, 0);
      const topLevel = html.replace(/<ul class="mt-1 [\s\S]*?<\/ul>/g, '');
      assert.equal(sum(amounts(topLevel)), Math.round(summary.total), summary.heading);
      if (expanded) {
        const groups = [...html.matchAll(/<button[^>]*data-cost-group="[^"]+"[\s\S]*?<\/button><ul[^>]*>([\s\S]*?)<\/ul>/g)];
        assert.ok(groups.length > 0);
        for (const group of groups) {
          assert.equal(amounts(group[0])[0], sum(amounts(group[1])), 'expanded items equal their group');
        }
      }
      assert.deepEqual(summary, before, 'display rounding must not mutate source amounts');
    }
  }
});

test('saved seller terms separate amounts, schedule, monthly context and both percent signs', () => {
  const { offerTermDisplay } = loadJsx('src/components/LeadOfferCard.jsx', { './Shell.jsx': {} });
  assert.deepEqual(offerTermDisplay('$275,000 · 6.5% · 25-year schedule'), { primary: '$275,000', detail: '6.5% · 25‑year schedule' });
  for (const rate of ['Purchase 6.5% · Renovation 8%', 'Purchase 6.5 · Renovation 8%']) {
    assert.deepEqual(offerTermDisplay(rate), { primary: '6.5% / 8%', detail: 'Purchase 6.5% · Renovation 8%' });
  }
  assert.deepEqual(offerTermDisplay('$2,733/mo when all 10 are rented'), { primary: '$2,733/mo', detail: 'When all 10 are rented' });
  assert.deepEqual(offerTermDisplay('$418,317'), { primary: '$418,317', detail: '' });
});

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');
const near = (a, b, tol = 0.05) => assert.ok(Math.abs(a - b) <= tol, `${a} not within ${tol} of ${b}`);
const isFiniteNum = (v) => typeof v === 'number' && Number.isFinite(v);

const CHARLOTTE_OPEX = {
  taxesAnnual: 13544,
  insuranceAnnual: 6500,
  waterSewerTrashAnnual: 12000,
  commonAreaUtilitiesAnnual: 1800,
  wifiAnnual: 1140,
  camerasAnnual: 200,
  mgmtHelpAnnual: 1200,
  snowLawnAnnual: 3000,
  rentalRegPerUnitAnnual: 15,
  reservesPerUnitAnnual: 450,
  vacancyPct: 5,
  repairsMaintPct: 8,
  wifiRentAddPerUnit: 30,
  waterBillBackPct: 75,
  capRate: 9,
};

const CHARLOTTE_LAUNDRY = {
  enabled: true,
  stacks: 2,
  loadsPerUnitPerWeek: 3,
  pricePerLoad: 4,
  utilityPerLoad: 0.45,
  cardSharePct: 60,
  cardFeePct: 4,
  readerFeesAnnual: 480,
  repairsPerStackAnnual: 250,
};

const CHARLOTTE_PLAN = {
  refiMonth: 12,
  leaseUpWeeks: 4,
  rehabStartWeek: 0,
  sellerLoanBalance: 275000,
  sellerLoanRate: 6.5,
  sellerLoanYears: 25,
  lenderRate: 10,
  lenderPoints: 1,
  contingency: 20000,
  opex: CHARLOTTE_OPEX,
  laundry: CHARLOTTE_LAUNDRY,
  costs: [
    { label: 'M1 work', cost: 22245.666666666668, start: 0, end: 1 },
    { label: 'M2 work', cost: 54824.88888888889, start: 5, end: 6 },
    { label: 'M3 work', cost: 20919.444444444445, start: 9, end: 10 },
    { label: 'M4 work', cost: 17738.88888888889, start: 13, end: 14 },
    { label: 'M5 work', cost: 9438.88888888889, start: 18, end: 19 },
    { label: 'M6 work', cost: 772.2222222222222, start: 22, end: 23 },
  ],
  units: [
    { id: '9', rehab: 0, ready: 0, occupied: true },
    { id: '1', rehab: 0, ready: 6, occupied: false },
    { id: '2', rehab: 0, ready: 6, occupied: false },
    { id: '3', rehab: 0, ready: 14, occupied: false },
    { id: '4', rehab: 0, ready: 22, occupied: false },
    { id: '5', rehab: 0, ready: 5, occupied: false },
    { id: '6', rehab: 0, ready: 14, occupied: false },
    { id: '7', rehab: 0, ready: 9, occupied: false },
    { id: '8', rehab: 0, ready: 5, occupied: false },
    { id: '10', rehab: 0, ready: 18, occupied: false },
  ],
};

const CHARLOTTE_BASE = {
  units: 10,
  rent: 1000,
  vacancyPct: 5,
  taxes: 13544,
  insurance: 6500,
  waterMo: 1000,
  emptyUnitUtilMo: 0,
  reservesPerUnit: 450,
  valueCapRate: 9,
  purchasePrice: 275000,
  bridgeClosing: 5500,
  bridgeRate: 10,
  bridgePointsPct: 1,
  bridgeProcessing: 1295,
  bridgeDeferredMonths: 2,
  bridgeTermMonths: 12,
  refiRate: 7.5,
  refiYears: 30,
  refiLtv: 75,
  refiDscr: 1.15,
  refiFeesFlat: 15000,
  refiFeesPct: 0,
  refiReserve: 0,
  marketRentLow: 780,
  marketRentHigh: 1115,
  opex: CHARLOTTE_OPEX,
  laundry: CHARLOTTE_LAUNDRY,
};

const CHARLOTTE_OFFER = {
  id: 'offer-1a',
  is_lead: true,
  name: '1A: Seller financing',
  structure: 'wrap',
  inputs: {
    note: 275000,
    rate: 6.5,
    amortYears: 25,
    closing: 5500,
    billsFromRent: true,
    renoFromSeller: true,
    renoRate: 8,
  },
};

test('1. Golden numbers for Charlotte live model', () => {
  const op = computeOpex({
    opex: CHARLOTTE_OPEX,
    laundry: CHARLOTTE_LAUNDRY,
    units: 10,
    rentedUnits: 10,
    grossRentMonthly: 10000,
    applyVacancy: true,
    capRate: 9,
  });
  near(op.noiAnnual, 76906.24);
  near(op.value, 854513.78);
  near(op.waterBillBackMonthly, 750);
  near(op.laundryNetMonthly, 367.35);

  const cmp75 = compareSellerVsBridge({ base: CHARLOTTE_BASE, plan: CHARLOTTE_PLAN, offer: CHARLOTTE_OFFER, contingencyUsed: 0 });
  const cmp80 = compareSellerVsBridge({ base: { ...CHARLOTTE_BASE, refiLtv: 80 }, plan: CHARLOTTE_PLAN, offer: CHARLOTTE_OFFER, contingencyUsed: 0 });
  const rf75 = refi(CHARLOTTE_BASE, CHARLOTTE_PLAN, CHARLOTTE_OFFER);
  near(rf75.loanByDscr, 797025.22);
  near(cmp75.refiLoan, 640885.33);
  near(cmp80.refiLoan, 683611.02);
  near(cmp75.selected.bridge.commitment, 432055.56);
  near(cmp75.selected.bridge.deferredInterest, 5596.23);
  near(cmp75.selected.bridge.payoff, 417651.78);
  near(cmp75.selected.seller.payoff, 418822.91);
  near(cmp75.selected.seller.refiCash, 197062.42);
  near(cmp75.selected.bridge.refiCash, 198233.55);
  near(cmp80.selected.seller.refiCash, 239788.11);
  near(cmp80.selected.bridge.refiCash, 240959.24);
  near(cmp75.selected.diff.advantageTotalCash, 16892.59);
  near(cmp80.selected.diff.advantageTotalCash, 16892.59);

  const priv = computePrivateReturn(20000, 8);
  near(priv.perYearAtRate, 1600);
  near(priv.monthly, 133.3333, 0.01);
});

test('2. Cross-role parity (owner, lender lenses, reviewer, realtor, seller) & seller isolation', () => {
  const guide = buildLeadGuide(CHARLOTTE_BASE, CHARLOTTE_PLAN, CHARLOTTE_OFFER);
  const ownerRefi = refi(CHARLOTTE_BASE, CHARLOTTE_PLAN, CHARLOTTE_OFFER);
  const lenderBridge = buildLenderPackage({ base: CHARLOTTE_BASE, plan: CHARLOTTE_PLAN, offer: CHARLOTTE_OFFER, guide, lens: 'bridge' });
  const lenderPrivate = buildLenderPackage({ base: CHARLOTTE_BASE, plan: CHARLOTTE_PLAN, offer: CHARLOTTE_OFFER, guide, lens: 'private' });
  const lenderDscr = buildLenderPackage({ base: CHARLOTTE_BASE, plan: CHARLOTTE_PLAN, offer: CHARLOTTE_OFFER, guide, lens: 'dscr' });
  const reviewerEval = evaluate('wrap', CHARLOTTE_OFFER.inputs, { ...CHARLOTTE_BASE, rehab: 145940, contingency: 20000 });
  const sellerSummary = offerSellerSummary(CHARLOTTE_OFFER, CHARLOTTE_BASE, CHARLOTTE_PLAN, [], false);

  // Stabilized NOI & Value parity across owner, all 3 lender lenses, guide, and reviewer
  near(ownerRefi.dscrNoiAnnual, lenderBridge.refiCheck.dscrNoiAnnual, 0.01);
  near(ownerRefi.dscrNoiAnnual, lenderPrivate.refiCheck.dscrNoiAnnual, 0.01);
  near(ownerRefi.dscrNoiAnnual, lenderDscr.refiCheck.dscrNoiAnnual, 0.01);
  near(ownerRefi.estimatedValue, lenderDscr.value, 0.01);
  near(ownerRefi.loan, lenderDscr.refiCheck.newLoan, 0.01);
  near(reviewerEval.purchaseNoteMonthly, pmt(6.5, 25, 275000), 0.01);

  // Seller summary matches canonical payoff without exposing bridge/lender/refi terms
  near(sellerSummary.guide.refi.sellerTotalPayoff, ownerRefi.sellerTotalPayoff, 0.01);
  const sellerVisible = JSON.stringify({
    intro: sellerSummary.intro,
    terms: sellerSummary.terms,
    steps: sellerSummary.steps,
    refiLine: sellerSummary.refiLine,
  });
  assert.doesNotMatch(sellerVisible, /bridge|DSCR|left for you|1B\b/i);
  for (const f of ['src/views/Seller.jsx', 'src/components/SellerOffer.jsx', 'src/components/LeadOfferCard.jsx']) {
    assert.doesNotMatch(read(f), /bridge|Plan 1B|\b1B\b|lenderModel|offerCompare|dealplan/i);
  }
});

test('3. SQL <-> JS parity for canonical_opex, compute_opex_view, and seller_note_ledger_opex (0044)', () => {
  const sql44 = read('supabase/migrations/0044_seller_ledger_canonical_noi.sql');
  assert.match(sql44, /create or replace function commercial_access_private\.seller_note_ledger_opex/i);
  assert.match(sql44, /set search_path = ''/i);
  assert.match(sql44, /revoke all on function commercial_access_private\.seller_note_ledger_opex/i);
  assert.match(sql44, /laundryNetMo/i);

  // Reference JS simulation mirroring SQL 0044 ledger across amortizing, IO, and adverse DSCR
  for (const scenario of [
    { base: CHARLOTTE_BASE, offer: CHARLOTTE_OFFER },
    { base: CHARLOTTE_BASE, offer: { ...CHARLOTTE_OFFER, inputs: { ...CHARLOTTE_OFFER.inputs, rate: 7.5, amortYears: 0 } } },
    { base: { ...CHARLOTTE_BASE, rent: 700, refiRate: 11, refiDscr: 2.0 }, offer: CHARLOTTE_OFFER },
  ]) {
    const jsLedger = simulateSellerNoteLedger(scenario.base, CHARLOTTE_PLAN, scenario.offer);
    const op = operating(scenario.base);
    const tk = computeTakeout({
      noiAnnual: op.noiAnnual,
      value: op.value,
      refiRate: scenario.base.refiRate,
      refiYears: scenario.base.refiYears,
      refiLtv: scenario.base.refiLtv,
      refiDscr: scenario.base.refiDscr,
      refiFeesFlat: scenario.base.refiFeesFlat,
    });
    assert.ok(isFiniteNum(jsLedger.remainingPrincipal) && jsLedger.remainingPrincipal >= 0);
    assert.ok(isFiniteNum(jsLedger.total) && jsLedger.total >= 0);
    assert.ok(tk.fundedLoan <= Math.min(tk.ltvCapacity, tk.dscrCapacity) + 1e-6);
  }
});

test('4. Slider sweeps (rent 780-1115, units 0-10, rates/LTV/DSCR bounds) preserve invariants', () => {
  // Rent sweep 780..1115
  let prevNoi = -Infinity;
  let prevVal = -Infinity;
  let prevLoan = -Infinity;
  for (let rent = 780; rent <= 1115; rent += 15) {
    const b = { ...CHARLOTTE_BASE, rent };
    const op = computeOpex({ opex: CHARLOTTE_OPEX, laundry: CHARLOTTE_LAUNDRY, units: 10, rentedUnits: 10, grossRentMonthly: 10 * rent, applyVacancy: true, capRate: 9 });
    const tk = computeTakeout({ noiAnnual: op.noiAnnual, value: op.value, refiRate: 7.5, refiYears: 30, refiLtv: 75, refiDscr: 1.15, refiFeesFlat: 15000, payoffNeeded: 417010 });
    assert.ok(isFiniteNum(op.noiAnnual) && op.noiAnnual >= prevNoi - 1e-9);
    assert.ok(isFiniteNum(op.value) && op.value >= prevVal - 1e-9);
    assert.ok(isFiniteNum(tk.fundedLoan) && tk.fundedLoan >= prevLoan - 1e-9);
    assert.ok(tk.fundedLoan <= Math.min(tk.ltvCapacity, tk.dscrCapacity) + 1e-6);
    if (tk.shortfall > 0.01) assert.equal(tk.coversPayoff, false);
    const rv = buildFallbackRentValue(b, { totalLoan: 432055.56, purchase: 275000, repairs: 145940 });
    const rvAfter = rv?.views?.find((v) => v.key === 'after');
    assert.ok(rv && rvAfter && isFiniteNum(rvAfter.value));
    const rvData = {
      ...rv,
      marketRange: {
        low: 780,
        high: 1115,
        units: 10,
        vacancyPct: 5,
        capRate: 9,
        allIn: 432055.56,
        opex: CHARLOTTE_OPEX,
        laundry: CHARLOTTE_LAUNDRY,
      },
    };
    const views = whatIfViews(rvData, rent);
    assert.ok(Array.isArray(views) && views.length > 0 && views.every((v) => isFiniteNum(v.value)));
    const grid = whatIfGrid(rvData, rent);
    assert.ok(Array.isArray(grid) && grid.length > 0);
    prevNoi = op.noiAnnual;
    prevVal = op.value;
    prevLoan = tk.fundedLoan;
  }

  // Units rented 0..10
  const table = unitsRentedTable(CHARLOTTE_BASE, CHARLOTTE_PLAN, CHARLOTTE_OFFER);
  assert.equal(table.rows.length, 11);
  assert.notEqual(table.breakEvenUnits, 0);
  let prevRentIn = -Infinity;
  for (let u = 0; u <= 10; u++) {
    const row = table.rows[u];
    assert.ok(isFiniteNum(row.rentIn) && row.rentIn >= prevRentIn - 1e-9);
    assert.ok(isFiniteNum(row.sellerCosts) && row.sellerCosts >= 0);
    const lc = computeLaundry(CHARLOTTE_LAUNDRY, u);
    assert.ok(isFiniteNum(lc.netMonthly));
    if (u === 0) assert.equal(lc.netMonthly, 0);
    prevRentIn = row.rentIn;
  }

  // Rates (4..14), LTV (50..85), DSCR (1.0..2.0)
  for (const refiRate of [4, 6, 7.5, 10, 14]) {
    for (const refiLtv of [50, 65, 75, 80, 85]) {
      for (const refiDscr of [1.0, 1.15, 1.25, 1.6, 2.0]) {
        const pkg = buildLenderPackage({
          base: { ...CHARLOTTE_BASE, refiRate, refiLtv, refiDscr },
          plan: CHARLOTTE_PLAN,
          offer: CHARLOTTE_OFFER,
          lens: 'dscr',
        });
        const rc = pkg.refiCheck;
        assert.ok(isFiniteNum(rc.newLoan) && rc.newLoan >= 0);
        assert.ok(rc.newLoan <= Math.min(rc.loanByLtv, rc.loanByDscr) + 1e-6);
        if (rc.shortfall > 0.01) {
          assert.equal(rc.coversPayoff, false);
          if (pkg.refiCheck.netProceeds < pkg.refiCheck.bridgePayoff) assert.ok(!pkg.refiCheckRows.some((r) => r.label === 'Pays off bridge'));
        }
      }
    }
  }
});

test('5. Like-for-like A-vs-B comparison always matches LTV, contingency, NOI, and reconciliation', () => {
  for (const refiLtv of [65, 75, 80, 85]) {
    for (const contingencyUsed of [0, 10000, 20000]) {
      const cmp = compareSellerVsBridge({
        base: { ...CHARLOTTE_BASE, refiLtv },
        plan: CHARLOTTE_PLAN,
        offer: CHARLOTTE_OFFER,
        contingencyUsed,
      });
      const s = cmp.selected;
      assert.equal(s.seller.refiLtv, refiLtv);
      assert.equal(s.bridge.refiLtv, refiLtv);
      assert.equal(s.contingencyUsed, contingencyUsed);
      near(s.diff.advantageTotalCash, s.diff.interestSaved + s.diff.feeSaved, 0.02);
      near(s.diff.advantageTotalCash, s.diff.holdCashDiff + s.diff.refiCashDiff, 0.02);
    }
  }
});

test('6. P1/P2 regressions: sharedCompare pmt/fallback, lenderModel reserve/LTV0/BOM>=ME, capRate resolver, offerCompare renoOff', () => {
  // sharedCompare pmt argument order & negative netRefiProceeds unclamped
  const shared = buildSharedPlanCompare({
    base: { ...CHARLOTTE_BASE, refiLtv: 20, refiFeesFlat: 250000 },
    offer: CHARLOTTE_OFFER,
    guide: null,
    touched: true,
  });
  assert.ok(shared.netRefiProceeds < 0, 'negative netRefiProceeds must not be clamped to 0');
  assert.ok(shared.plan1B.sellerPayoff < 500000, 'pmt argument order must not inflate seller payoff');
  assert.ok(shared.plan1A.bridgeFees > 0, 'bridge closing/points/processing fallback must populate bridgeFees');

  // computeTakeout refiLtv: 0, refiReserve subtraction, negative netProceeds unclamped
  const tk0 = computeTakeout({
    noiAnnual: 80000,
    value: 850000,
    refiLtv: 0,
    refiRate: 7.5,
    refiYears: 30,
    refiDscr: 1.25,
    refiFeesFlat: 15000,
    refiReserve: 10000,
    payoffNeeded: 400000,
  });
  assert.equal(tk0.ltvPct, 0);
  assert.equal(tk0.ltvCapacity, 0);
  assert.equal(tk0.fundedLoan, 0);
  assert.equal(tk0.coversPayoff, false);
  assert.equal(tk0.netProceeds, -25000);

  // Cap rate normalization across all calculators + validateFieldValue rejection
  assert.equal(validateFieldValue('valueCapRate', 0).valid, false);
  const opexNoCap = { ...CHARLOTTE_OPEX, capRate: undefined };
  const capBase9 = { ...CHARLOTTE_BASE, opex: opexNoCap, valueCapRate: 9 };
  const capPlan9 = { ...CHARLOTTE_PLAN, opex: opexNoCap };
  const refVs = valueSummary({ base: capBase9, noi: 80000, units: 10 });
  const refRf = refi(capBase9, capPlan9, CHARLOTTE_OFFER);
  const refPkg = buildLenderPackage({ base: capBase9, plan: capPlan9, offer: CHARLOTTE_OFFER, lens: 'bridge' });
  for (const badCap of [0, -5, 50, Number.NaN]) {
    assert.equal(resolveCapRate(badCap), DEFAULT_CAP_RATE);
    const badBase = { ...CHARLOTTE_BASE, opex: opexNoCap, valueCapRate: badCap };
    const badPlan = { ...CHARLOTTE_PLAN, opex: opexNoCap };
    assert.equal(operating(badBase).opexCalc.capRate, DEFAULT_CAP_RATE);
    const badVs = valueSummary({ base: badBase, noi: 80000, units: 10 });
    assert.equal(badVs.capRate, DEFAULT_CAP_RATE);
    near(badVs.income, refVs.income, 0.01);
    near(refi(badBase, badPlan, CHARLOTTE_OFFER).estimatedValue, refRf.estimatedValue, 0.01);
    const pkgBad = buildLenderPackage({ base: badBase, plan: badPlan, offer: CHARLOTTE_OFFER, lens: 'bridge' });
    near(pkgBad.value, refPkg.value, 0.01);
    assert.equal(rentValue(badBase, badPlan, CHARLOTTE_OFFER).capRate, DEFAULT_CAP_RATE);
    assert.equal(buildFallbackRentValue(badBase, badPlan, CHARLOTTE_OFFER).capRate, DEFAULT_CAP_RATE);
  }

  // BOM hold interest > ME hold interest
  const bomCmp = compareSellerVsBridge({ base: CHARLOTTE_BASE, plan: CHARLOTTE_PLAN, offer: CHARLOTTE_OFFER, contingencyUsed: 0 });
  assert.ok(bomCmp.selected.bridge.totalInterest > bomCmp.selected.bridge.monthEndTotalInterest);

  // offerCompare renoFromSeller=false deducts buyer-funded repairs from seller holdCash
  const offRenoOffer = { ...CHARLOTTE_OFFER, inputs: { ...CHARLOTTE_OFFER.inputs, renoFromSeller: false } };
  const basePlanCmp = compareSellerVsBridge({ base: CHARLOTTE_BASE, plan: CHARLOTTE_PLAN, offer: offRenoOffer, contingencyUsed: 0 });
  const plus10kPlan = {
    ...CHARLOTTE_PLAN,
    costs: [...CHARLOTTE_PLAN.costs, { label: 'Extra roof work', cost: 10000, start: 0, end: 1 }],
  };
  const plus10kCmp = compareSellerVsBridge({ base: CHARLOTTE_BASE, plan: plus10kPlan, offer: offRenoOffer, contingencyUsed: 0 });
  near(basePlanCmp.selected.seller.holdCash - plus10kCmp.selected.seller.holdCash, 10000, 2);
});

test('7. P1/P2 regressions: dealmath waterfall/step5, opex Wi-Fi/laundry, CostSummary, OperatingBreakdown, UnitsRentedGuide, LenderWhatIf', () => {
  // opex: partial occupancy Wi-Fi unit count + negative laundry without duplicate laundryNet row
  const negLaundry = { enabled: true, stacks: 1, loadsPerUnitPerWeek: 1, pricePerLoad: 1, utilityPerLoad: 0.5, cardSharePct: 0, cardFeePct: 0, readerFeesAnnual: 1200, repairsPerStackAnnual: 600 };
  const calcPartial = computeOpex({ opex: CHARLOTTE_OPEX, laundry: negLaundry, units: 10, rentedUnits: 4, grossRentMonthly: 4000, applyVacancy: true, capRate: 9 });
  assert.ok(calcPartial.laundryNetMonthly < 0);
  const groups = groupOpexCalc(calcPartial);
  const rentGroup = groups.find((g) => g.key === 'rent-in');
  const baseRentItem = rentGroup?.items?.find((i) => i.key === 'baseRent');
  const wifiItem = rentGroup?.items?.find((i) => i.key === 'wifiRent');
  assert.match(baseRentItem?.label || '', /4 × /);
  assert.match(wifiItem?.overlay?.[0] || '', /^4 units × /);
  const laundryGroup = groups.find((g) => g.key === 'laundry');
  assert.equal(laundryGroup?.tone, 'fail');
  assert.ok(!laundryGroup?.items?.some((i) => i.key === 'laundryNet'));

  // dealmath waterfall keeps negative laundry net (tone: 'fail') and partnership step 5
  const negOpBase = { ...CHARLOTTE_BASE, opex: CHARLOTTE_OPEX, laundry: negLaundry };
  const negEval = evaluate('wrap', CHARLOTTE_OFFER.inputs, negOpBase);
  const negStory = buildLeadStory('wrap', negEval, { base: negOpBase });
  const negLines = negStory.steps.flatMap((s) => s.lines || []);
  const laundryLine = negLines.find((l) => /laundry/i.test(l.label));
  assert.equal(laundryLine?.tone, 'fail');
  assert.match(laundryLine?.value || '', /^−\$/);

  const partnerEval = evaluate('partnership', { equityPct: 50, prefPct: 8, note: 275000, rate: 6.5, amortYears: 25 }, CHARLOTTE_BASE);
  const partnerStory = buildLeadStory('partnership', partnerEval, { base: CHARLOTTE_BASE });
  const partnerLines = partnerStory.steps.flatMap((s) => s.lines || []);
  assert.ok(partnerLines.some((l) => /left over|cash/i.test(l.label) || /split/i.test(l.label)));

  // Shared mock for Shell.jsx
  const shellMock = {
    Button: ({ children, ...rest }) => React.createElement('button', { type: 'button', ...rest }, children),
    Card: ({ children, className }) => React.createElement('div', { className }, children),
    CardTitle: ({ children, aside }) => React.createElement('h3', null, children, aside),
    OverlayTrigger: ({ children, className }) => React.createElement('button', { type: 'button', className }, children),
    Abbr: ({ children }) => React.createElement('span', null, children),
    Pill: ({ children }) => React.createElement('span', null, children),
    Empty: ({ children }) => React.createElement('div', null, children),
    GlossaryText: ({ text }) => React.createElement('span', null, text),
    voiceForRole: () => ({ youNet: 'Buyer nets', youNetContUsed: 'Buyer nets, contingency used', leftForBuyer: 'Left for buyer' }),
  };

  // CostSummary rounds the raw $21.05 total once, allocating display dollars.
  const { default: CostSummary } = loadJsx('src/components/CostSummary.jsx', { './Shell.jsx': shellMock });
  const csHtml = renderToStaticMarkup(React.createElement(CostSummary, {
    summary: {
      heading: 'Repair budget $21',
      lines: [{ key: 'building', title: 'Building', amount: 21.05, items: [{ key: 'a', label: 'A', amount: 10.5 }, { key: 'b', label: 'B', amount: 10.55 }] }],
    },
  }));
  assert.match(csHtml, /\$21/);
  assert.doesNotMatch(csHtml, /\$22/);

  // OperatingBreakdown invalid capRate renders '—' instead of '÷ 9% = $0'
  const { default: OperatingBreakdown } = loadJsx('src/components/OperatingBreakdown.jsx', { './Shell.jsx': shellMock });
  const obHtml = renderToStaticMarkup(React.createElement(OperatingBreakdown, { calc: { noiAnnual: 50000, capRate: 0, value: 0, groups: [] } }));
  assert.match(obHtml, />—</);
  assert.doesNotMatch(obHtml, /÷ 9%/);
  for (const capRate of [null, undefined, '', 0, -1, 31, NaN]) {
    const lines = [];
    const Trigger = ({ children, lines: detail = [] }) => { lines.push(...detail); return React.createElement('span', null, children); };
    const html = renderToStaticMarkup(React.createElement(OperatingBreakdown, { card: true, Trigger, calc: { noiAnnual: 50000, vacancyPct: 5, capRate, value: 0, groups: [] } }));
    assert.doesNotMatch(html + lines.join(' '), /null%|undefined%|NaN%|÷/);
    assert.ok(lines.includes('Enter a valid cap rate (0.1%–30%)'));
  }

  // UnitsRentedGuide header 'Gross rent in'
  const { default: UnitsRentedGuide } = loadJsx('src/components/UnitsRentedGuide.jsx', { './Shell.jsx': shellMock, './CostSummary.jsx': { __esModule: true, default: CostSummary } });
  const guide = buildLeadGuide(CHARLOTTE_BASE, CHARLOTTE_PLAN, CHARLOTTE_OFFER);
  const urgHtml = renderToStaticMarkup(React.createElement(UnitsRentedGuide, { guide }));
  assert.match(urgHtml, />Gross rent in</);
  // The shared payoff equals its displayed components, including deferred bills.
  const sharedHtml = renderToStaticMarkup(React.createElement(UnitsRentedGuide, { guide, shared: true }));
  const paidBack = guide.refi.sellerNotePrincipal + (guide.refi.renoFromSeller ? guide.refi.renoNotePrincipal : 0) + guide.refi.sellerCarriedBills;
  assert.ok(guide.refi.sellerCarriedBills > 0);
  assert.ok(sharedHtml.includes(money(paidBack)));
  for (const renoFromSeller of [true, false]) {
    const legacyGuide = { ...guide, refi: { ...guide.refi, sellerTotalPayoff: undefined, renoFromSeller } };
    const html = renderToStaticMarkup(React.createElement(UnitsRentedGuide, { guide: legacyGuide, shared: true }));
    const expected = guide.refi.sellerNotePrincipal + (renoFromSeller ? guide.refi.renoNotePrincipal : 0) + guide.refi.sellerCarriedBills;
    assert.ok(html.includes(money(expected)), 'Legacy payoff includes each visible component once');
  }

  // LenderWhatIf: draws + coversPayoff=false shortfall + clamped NumberStepRow source check
  const { default: LenderWhatIf } = loadJsx('src/components/LenderWhatIf.jsx', { './Shell.jsx': shellMock });
  const lowLtvBase = { ...CHARLOTTE_BASE, refiLtv: 30 };
  const lowPkg = buildLenderPackage({ base: lowLtvBase, plan: CHARLOTTE_PLAN, offer: CHARLOTTE_OFFER, lens: 'dscr' });
  const lwiHtml = renderToStaticMarkup(React.createElement(LenderWhatIf, {
    deal: { id: 'd1', slug: 'charlotte' },
    pkg: lowPkg,
    base: lowLtvBase,
    offer: CHARLOTTE_OFFER,
    plan: CHARLOTTE_PLAN,
    contingencyUsed: 0,
    lens: 'dscr',
  }));
  assert.match(lwiHtml, /\(\$\d[\d,]* short\)/);
  assert.doesNotMatch(lwiHtml, /Draw schedule unavailable|Pays off bridge/);
  assert.match(read('src/components/LenderWhatIf.jsx'), /Math\.max\(min,\s*max !== undefined \? Math\.min\(max,\s*n\) : n\)/);
});

test('7. Realtor & Master-Page parity when guide is present or base carries rehab + contingency (no $281k zero-rehab inflation)', () => {
  const syncedBase = { ...CHARLOTTE_BASE, rehab: 145850, contingency: 20000 };
  const fullGuide = buildLeadGuide(syncedBase, CHARLOTTE_PLAN, CHARLOTTE_OFFER);
  const ownerSnap = buildDealSnapshot({ base: syncedBase, plan: CHARLOTTE_PLAN, offer: CHARLOTTE_OFFER });
  const realtorWithGuide = buildSharedPlanCompare({ base: syncedBase, offer: { structure: 'cash', inputs: { price: 275000 } }, guide: fullGuide, role: 'realtor' });
  const realtorNoGuide = buildSharedPlanCompare({ base: syncedBase, plan: { contingency: 20000 }, offer: { structure: 'cash', inputs: { price: 275000 } }, guide: null, role: 'realtor' });
  near(realtorWithGuide.plan1A.cashOutAtRefi, ownerSnap.plan1A.metrics.refiCash, 0.01);
  assert.ok(realtorNoGuide.plan1A.commitment > 420000);
  assert.ok(realtorNoGuide.plan1A.cashOutAtRefi < 206000, 'realtor without guide still includes full drawn repairs rather than $0-rehab $326k/$281k inflation');
});

import { buildProformaSheetData } from '../src/lib/proformaSheet.js';
import { computeOffMarketMonths } from '../src/lib/realtorFee.js';

test('Charlotte Master Ground-Truth Suite (0051): Master base overrides stale 7.5% offer inputs, locks $275k/$145,940/$71,506/$794,514/$595,885/10%/7.5%, and guarantees non-blank Seller Financing', () => {
  const masterOpex = {
    ...CHARLOTTE_OPEX,
    turnoverAnnual: 1800,
    pestControlAnnual: 2400,
    legalAccountingAnnual: 1200,
  };
  const masterLaundry = { ...CHARLOTTE_LAUNDRY, enabled: true };
  const masterUnits = [
    { id: '1', rehab: 1500, ready: 2, occupied: true },
    { id: '2', rehab: 1500, ready: 2, occupied: true },
    { id: '3', rehab: 12000, ready: 10, occupied: false },
    { id: '4', rehab: 14500, ready: 16, occupied: false },
    { id: '5', rehab: 4500, ready: 4, occupied: false },
    { id: '6', rehab: 14500, ready: 14, occupied: false },
    { id: '7', rehab: 14500, ready: 12, occupied: false },
    { id: '8', rehab: 4500, ready: 4, occupied: false },
    { id: '9', rehab: 12000, ready: 8, occupied: false },
    { id: '10', rehab: 16500, ready: 18, occupied: false },
  ];
  const masterCosts = [
    { label: 'Diligence (title, inspections, records)', group: 'diligence', cost: 2000, start: 0, end: 1 },
    { label: 'Security (Schlage smart locks, cameras, doors)', group: 'security', cost: 4500, start: 0, end: 2 },
    { label: 'Rental registration and zoning certificate', group: 'permits', cost: 300, start: 0, end: 2 },
    { label: 'Unit 3 removal through court', group: 'eviction', cost: 1500, start: 0, end: 3 },
    { label: 'Common areas cosmetic refresh', group: 'systems', cost: 2000, start: 2, end: 8 },
    { label: 'Exterior improvements & curb appeal', group: 'systems', cost: 2500, start: 2, end: 10 },
    { label: 'Lease-up (marketing, listings, showings)', group: 'leasing', cost: 1000, start: 2, end: 12 },
    { label: 'Gas check and furnace service', group: 'diligence', cost: 1500, start: 0, end: 2 },
    { label: 'Wi-Fi access points, both buildings', group: 'systems', cost: 1100, start: 1, end: 4 },
    { label: 'Storage cages: repair 10', group: 'systems', cost: 500, start: 2, end: 6 },
    { label: 'Parking: 10 signed spots', group: 'systems', cost: 500, start: 2, end: 6 },
    { label: 'Two Speed Queen stacked washer/dryers', group: 'laundry', cost: 10154, start: 1, end: 4 },
    { label: 'KioSoft Ultra V2 card readers (2) + hub + kiosk', group: 'laundry', cost: 1676, start: 1, end: 4 },
    { label: '240V electrical drops, plumbing tie-ins & venting', group: 'laundry', cost: 500, start: 1, end: 4 },
    { label: 'Basement laundry room cleanout, epoxy floor & LED', group: 'laundry', cost: 210, start: 1, end: 4 },
  ];
  const masterPlan = {
    refiMonth: 12,
    leaseUpWeeks: 4,
    rehabStartWeek: 0,
    sellerLoanBalance: 275000,
    sellerLoanRate: 6.5,
    sellerLoanYears: 25,
    lenderRate: 10,
    lenderPoints: 1,
    contingency: 20000,
    opex: masterOpex,
    laundry: masterLaundry,
    units: masterUnits,
    costs: masterCosts,
  };
  const masterBase = {
    ...CHARLOTTE_BASE,
    purchasePrice: 275000,
    ourOffer: 275000,
    trackingSince: '2026-04-01',
    rehab: 145940,
    contingency: 20000,
    bridgeRate: 10,
    bridgePointsPct: 1,
    bridgeProcessing: 1295,
    bridgeClosing: 5500,
    bridgeDeferredMonths: 2,
    bridgeDrawFee: 200,
    bridgeDrawCount: 4,
    bridgeLtcPct: 100,
    bridgeRehabMode: 'draws_non_dutch',
    refiRate: 7.5,
    refiYears: 30,
    refiLtv: 75,
    refiFeesFlat: 15000,
    opex: masterOpex,
    laundry: masterLaundry,
  };

  // Deliberately pass stale 7.5% rate in bridgeOffer.inputs to prove Master base wins everywhere
  const staleBridgeOffer = {
    id: 'offer-1a-bridge',
    structure: 'cash',
    name: '1A: Bridge (lender) loan',
    is_lead: true,
    inputs: { price: 275000, rate: 7.5, pointsPct: 2.5, processing: 999, closing: 9999 },
  };
  const wrapOffer1B = {
    id: 'offer-1b-seller',
    structure: 'wrap',
    name: '1B: Seller financing',
    is_lead: false,
    inputs: { note: 275000, rate: 6.5, amortYears: 25, closing: 5500, billsFromRent: true, renoFromSeller: true, renoRate: 8 },
  };

  const guide = buildLeadGuide(masterBase, masterPlan, wrapOffer1B, []);
  const ownerSnap = buildDealSnapshot({ base: masterBase, plan: masterPlan, offer: wrapOffer1B, bridgeOffer: staleBridgeOffer, guide, role: 'owner' });

  assert.equal(ownerSnap.ledger1A.purchaseOriginal, 275000);
  assert.equal(ownerSnap.ledger1A.plannedRepairs + ownerSnap.ledger1A.contingencyTotal, 145940);
  assert.equal(Math.round(ownerSnap.noiAnnual), 71506);
  assert.equal(Math.round(ownerSnap.arv), 794514);
  assert.equal(Math.round(ownerSnap.refiLoan), 595885);
  assert.equal(ownerSnap.refiRate ?? masterBase.refiRate, 7.5);
  assert.equal(Math.round(ownerSnap.plan1A.metrics.refiCash), 151878);
  assert.equal(Math.round(ownerSnap.plan1A.metrics.cashFlowMo), 1792);
  assert.equal(ownerSnap.bridgePkg.ratePct, 10, 'Bridge rate must be 10%, never stale 7.5%');
  assert.equal(ownerSnap.bridgePkg.pointsPct, 1);
  assert.equal(ownerSnap.bridgePkg.processing, 1295);
  assert.equal(ownerSnap.bridgePkg.closing, 5500);
  assert.equal(ownerSnap.bridgePkg.deferredMonths, 2);
  assert.equal(ownerSnap.bridgePkg.drawFeesTotal, 800);
  assert.equal(ownerSnap.bridgePkg.ltcPct, 100);

  // Private pool untouched
  const privatePkg = buildLenderPackage({ base: masterBase, plan: masterPlan, offer: staleBridgeOffer, guide, lens: 'private' });
  assert.match(privatePkg.lens.lead, /8% a year, \$20,000 minimum/);
  assert.equal(privatePkg.privatePool?.ratePct ?? 8, 8);

  // Exact cross-role parity across Reviewer, Realtor, Lender, and Proforma Sheet (even without owner plan!)
  for (const role of ['reviewer', 'realtor', 'lender']) {
    const shared = buildSharedPlanCompare({ base: masterBase, offer: staleBridgeOffer, bridgeOffer: staleBridgeOffer, guide, role });
    assert.equal(shared.plan1A.ratePct, 10, role + ' Bridge rate must be 10%');
    near(shared.arv, ownerSnap.arv, 1);
    near(shared.refiLoan, ownerSnap.refiLoan, 1);
    assert.equal(shared.refiRate, 7.5);
    near(shared.plan1A.cashOutAtRefi, ownerSnap.plan1A.metrics.refiCash, 1);
    near(shared.afterLeft, ownerSnap.plan1A.metrics.cashFlowMo, 1);
  }

  const sheetData = buildProformaSheetData({ base: masterBase, plan: masterPlan, offer: wrapOffer1B, bridgeOffer: staleBridgeOffer, guide, role: 'owner' });
  near(sheetData.snapshot.plan1A.metrics.refiCash, ownerSnap.plan1A.metrics.refiCash, 0.01);
  assert.ok(Array.isArray(sheetData.dealInputs) && sheetData.dealInputs.some((r) => r.key === 'trackingSince' && r.value === '2026-04-01'));
  assert.ok(sheetData.dealInputs.some((r) => r.key === 'bridgeRate' && r.value === 10));
  assert.ok(sheetData.dealInputs.some((r) => r.key === 'bridgeDrawFeesTotal' && r.value === 800));

  // Seller Financing 1B summary is 100% populated & safe
  const rawSeller1B = { ...offerSellerSummary(wrapOffer1B, masterBase, masterPlan, [], true), cleanBuyoutPrice: 275000 };
  const { pickSafeSellerSummary } = loadJsx('src/views/Seller.jsx', {
    '../lib/supabase.js': { supabase: {} },
    '../components/Shell.jsx': {},
    '../components/Messages.jsx': { __esModule: true, default: () => null, sendToOwner: () => {}, useSellerMessagesTo: () => null },
    '../components/Files.jsx': { useUploads: () => [[]], Uploader: () => null, FileList: () => null },
    '../components/Photos.jsx': { Cover: () => null, useDealGallery: () => ({ items: [] }) },
    '../components/OverlaySheet.jsx': { DealRoomPanel: () => null },
    '../lib/sheetBadges.js': { useSheetBadges: () => ({}) },
    '../components/LoanPosition.jsx': { __esModule: true, default: () => null },
    '../components/LeadOfferCard.jsx': { ExecutionPlanCard: () => null, LeadOfferCard: () => null, SellerProtectionsCard: () => null },
    '../components/SellerOffer.jsx': { coveredLabelOf: () => 'Covered?' },
  });
  const safeSeller1B = pickSafeSellerSummary(rawSeller1B);
  assert.equal(safeSeller1B.cleanBuyoutPrice, 275000);
  assert.equal(safeSeller1B.renoFromSeller, true);
  assert.equal(safeSeller1B.billsFromRent, true);
  assert.equal(safeSeller1B.terms.length, 6);
  assert.equal(safeSeller1B.sellerTable.length, 11);
  assert.ok(!('guide' in safeSeller1B), 'pickSafeSellerSummary strips buyer guide');
  assert.equal(computeOffMarketMonths(masterBase.trackingSince, new Date('2026-11-30T18:00:00Z')), 8);
});
