import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';
import React from 'react';
import * as JsxRuntime from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';

import * as opexLib from '../src/lib/opex.js';
import { computeOpex, DEFAULT_LAUNDRY } from '../src/lib/opex.js';
import { money } from '../src/lib/dealmath.js';
import { buildLeadGuide, refi } from '../src/lib/dealplan.js';
import { TEAM_INPUT_MOCKS } from './team-input-mocks.mjs';

const ROOT = process.cwd();
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function loadJsx(rel, mocks = {}) {
  mocks = { ...TEAM_INPUT_MOCKS, ...(mocks || {}) };
  const src = read(rel);
  const { code } = esbuild.transformSync(src, {
    loader: rel.endsWith('.jsx') ? 'jsx' : 'js',
    format: 'cjs',
    jsx: 'automatic',
    sourcefile: rel,
  });
  const mod = { exports: {} };
  const fn = new Function('require', 'module', 'exports', code);
  fn((id) => {
    if (id === 'react') return React;
    if (id === 'react/jsx-runtime') return JsxRuntime;
    if (Object.prototype.hasOwnProperty.call(mocks, id)) return mocks[id];
    throw new Error(`Unexpected import ${id} in ${rel}`);
  }, mod, mod.exports);
  return mod.exports;
}

const LIVE_OPEX_BEFORE = {
  taxesAnnual: 13544,
  insuranceAnnual: 6500,
  waterSewerTrashAnnual: 12000,
  waterBillBackPct: 75,
  commonAreaUtilitiesAnnual: 1800,
  reservesPerUnitAnnual: 450,
  vacancyPct: 5,
  repairsMaintPct: 8,
  mgmtHelpPct: 0,
  mgmtHelpAnnual: 1200,
  wifiAnnual: 1140,
  wifiRentAddPerUnit: 30,
  camerasAnnual: 200,
  rentalRegPerUnitAnnual: 15,
  snowLawnAnnual: 3000,
};

const LIVE_OPEX_AFTER = {
  ...LIVE_OPEX_BEFORE,
  turnoverAnnual: 1800,
  pestControlAnnual: 2400,
  legalAccountingAnnual: 1200,
  sources: {
    turnover: '~2-3 turns/yr make-ready & clean (owner approved Nov 29, 2026)',
    pestControl: 'Ohio ORC 921.06 licensed commercial IPM + bed-bug/roach buffer (owner approved Nov 29, 2026)',
    legalAccounting: 'Annual LLC tax prep/bookkeeping + legal/eviction reserve (owner approved Nov 29, 2026)',
  },
};

const LAUNDRY = { ...DEFAULT_LAUNDRY, enabled: true };

test('Pest ($2,400), Turnover ($1,800), Legal & accounting ($1,200) reduce NOI by $5,400, value by $60,000, refi by $45,000, and group cleanly', () => {
  const before = computeOpex({ opex: LIVE_OPEX_BEFORE, laundry: LAUNDRY, units: 10, rentedUnits: 10, grossRentMonthly: 10000, applyVacancy: true, capRate: 9 });
  const after = computeOpex({ opex: LIVE_OPEX_AFTER, laundry: LAUNDRY, units: 10, rentedUnits: 10, grossRentMonthly: 10000, applyVacancy: true, capRate: 9 });

  assert.equal(Math.round(before.noiAnnual), 76906);
  assert.equal(Math.round(before.value), 854514);

  assert.equal(after.totalExpensesAnnual - before.totalExpensesAnnual, 5400);
  assert.equal(Math.round(after.noiAnnual), 71506);
  assert.equal(Math.round(after.value), 794514);
  assert.equal(Math.round(before.value - after.value), 60000);

  const upkeep = after.groups.find((g) => g.key === 'upkeep');
  const ops = after.groups.find((g) => g.key === 'operations');
  assert.ok(upkeep && ops);

  assert.ok(upkeep.items.some((i) => i.key === 'turnover' && i.label === 'Turnover & make-ready' && i.valueText.includes('$1,800/yr')));
  assert.equal(Math.round(Math.abs(upkeep.subtotalAnnual)), 16188);

  assert.ok(ops.items.some((i) => i.key === 'pestControl' && i.label === 'Pest control' && i.valueText.includes('$2,400/yr')));
  assert.ok(ops.items.some((i) => i.key === 'legalAccounting' && i.label === 'Legal & accounting reserve' && i.valueText.includes('$1,200/yr')));
  assert.ok(ops.items.some((i) => i.key === 'snowLawn' && i.label === 'Snow and lawn' && i.valueText.includes('$3,000/yr')));
  assert.equal(Math.round(Math.abs(ops.subtotalAnnual)), 9290);

  const baseAfter = { units: 10, rent: 1000, rehab: 145940, valueCapRate: 9, refiRate: 7.5, refiYears: 30, refiLtv: 75, refiDscr: 1.15, refiFeesPct: 0, refiFeesFlat: 15000, refiReserve: 0, opex: LIVE_OPEX_AFTER, laundry: LAUNDRY };
  const planAfter = { contingency: 20000, sellerLoanBalance: 275000, sellerLoanRate: 6.5, sellerLoanYears: 25, opex: LIVE_OPEX_AFTER, laundry: LAUNDRY, units: [], costs: [] };
  const offer = { structure: 'wrap', inputs: { note: 275000, rate: 6.5, closing: 5500, renoRate: 8, amortYears: 25, billsFromRent: true, renoFromSeller: true } };
  const r = refi(baseAfter, planAfter, offer);
  assert.equal(Math.round(r.estimatedValue), 794514);
  assert.equal(Math.round(r.loan), 595885);

  const guide = buildLeadGuide(baseAfter, planAfter, offer);
  assert.equal(Math.round(guide.refi.loan), 595885);
});

test('OperatingBreakdown renders updated Upkeep (-$16,188/yr) and Operations (-$9,290/yr) with zero visible source subtext, and OwnerNumbersPanel exposes controls', () => {
  const SHELL_STUB = {
    OverlayTrigger: ({ children, lines }) => React.createElement('span', { 'data-overlay': JSON.stringify(lines || []) }, children),
  };
  const OperatingBreakdownMod = loadJsx('src/components/OperatingBreakdown.jsx', {
    './Shell.jsx': SHELL_STUB,
    '../lib/dealmath.js': { money },
    '../lib/opex.js': opexLib,
  });
  const calc = computeOpex({ opex: LIVE_OPEX_AFTER, laundry: LAUNDRY, units: 10, rentedUnits: 10, grossRentMonthly: 10000, applyVacancy: true, capRate: 9 });
  const html = renderToStaticMarkup(React.createElement(OperatingBreakdownMod.default, { calc }));
  assert.match(html, /\$16,188\/yr/);
  assert.match(html, /\$9,290\/yr/);
  assert.match(html, /\$71,506\/yr/);
  assert.match(html, /\$794,514/);
  assert.doesNotMatch(html, /ORC 921\.06|owner approved/i);

  const panelSrc = read('src/components/OwnerNumbersPanel.jsx');
  assert.match(panelSrc, /Pest control \/ yr/);
  assert.match(panelSrc, /Turnover & make-ready \/ yr/);
  assert.match(panelSrc, /Legal & accounting reserve \/ yr/);
});

test('Migration 0047_charlotte_pest_turnover_legal.sql has required fields, zero anon grants, and zero owner-site leaks', () => {
  const sql = read('supabase/migrations/0047_charlotte_pest_turnover_legal.sql');
  for (const token of [
    'turnoverAnnual',
    'pestControlAnnual',
    'legalAccountingAnnual',
    '1800',
    '2400',
    '1200',
    'compute_opex_view',
    'apply_opex_to_guide',
  ]) {
    assert.ok(sql.includes(token), `Migration 0047 missing ${token}`);
  }
  assert.doesNotMatch(sql, /\bto anon\b/i);
  assert.doesNotMatch(sql, /pg-j6kkmlhqpl|im1iad33ebun/i);
  assert.doesNotMatch(sql, /commercial_settings[^;]*updated_at/i);
});
