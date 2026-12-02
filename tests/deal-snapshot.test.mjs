// Deal Snapshot, Hold Months (6-18), Refinance Loan Line, Verdict Chip & Management % (0-15% entry field) tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { transformSync } from 'esbuild';

import {
  DEAL_VERDICT_THRESHOLDS,
  buildDealSnapshot,
  evaluateDealVerdict,
  resolveHoldMonths,
} from '../src/lib/dealSnapshot.js';
import { buildLeadGuide } from '../src/lib/dealplan.js';
import { compareSellerVsBridge } from '../src/lib/offerCompare.js';
import { buildSharedPlanCompare } from '../src/lib/sharedOfferCompare.js';
import { computeOpex, syncOpexOverride } from '../src/lib/opex.js';
import * as dealmathNs from '../src/lib/dealmath.js';
import * as lenderModelNs from '../src/lib/lenderModel.js';
import { GLOSSARY, abbrLines } from '../src/lib/glossary.js';
import { TEAM_INPUT_MOCKS } from './team-input-mocks.mjs';

const require = createRequire(import.meta.url);
const jsxRuntime = require('react/jsx-runtime');
const root = fileURLToPath(new URL('../', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');
const near = (a, b, tol = 1) => assert.ok(Math.abs(a - b) <= tol, `${a} not within ${tol} of ${b}`);

const walk = (dir) => readdirSync(join(root, dir)).flatMap((name) => {
  const rel = `${dir}/${name}`;
  return statSync(join(root, rel)).isDirectory() ? walk(rel) : [rel];
});

function loadJsx(file, mocks = {}) {
  mocks = { ...TEAM_INPUT_MOCKS, ...(mocks || {}) };
  const src = read(file).replace(/import\.meta\.env\.VITE_SITE_KIND/g, '""');
  const { code } = transformSync(src, { loader: 'jsx', format: 'cjs', jsx: 'automatic' });
  const mod = { exports: {} };
  const localRequire = (spec) => {
    if (spec === 'react') return React;
    if (spec === 'react/jsx-runtime') return jsxRuntime;
    if (spec in mocks) return mocks[spec];
    return require(spec);
  };
  new Function('module', 'exports', 'require', code)(mod, mod.exports, localRequire);
  return mod.exports;
}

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

test('Deal Snapshot golden values at Month 12 and Month 6, row arithmetic within $1, and exact cross-role parity', () => {
  const guide = buildLeadGuide(CHARLOTTE_BASE, CHARLOTTE_PLAN, CHARLOTTE_OFFER);

  // Month 12 golden values
  const owner12 = compareSellerVsBridge({ base: CHARLOTTE_BASE, plan: CHARLOTTE_PLAN, offer: CHARLOTTE_OFFER, contingencyUsed: 0 });
  const snap12 = owner12.snapshot;
  assert.equal(snap12.holdMonths, 12);
  near(snap12.arv, 854514, 1);
  near(snap12.refiLoan, 640885, 1);
  near(snap12.refiPaymentMo, 4481, 1);

  near(snap12.plan1A.metrics.totalCostIn, 476665, 1);
  near(snap12.plan1A.metrics.equityCreated, 377848, 1);
  near(snap12.plan1A.metrics.netCashOut, 198234, 1);
  near(snap12.plan1A.metrics.cashFlowMo, 1928, 1);
  near(snap12.plan1A.metrics.dscr, 1.43, 0.01);
  assert.equal(snap12.plan1A.verdict.label, 'Deal');

  near(snap12.plan1B.metrics.totalCostIn, 459773, 1);
  near(snap12.plan1B.metrics.equityCreated, 394741, 1);
  near(snap12.plan1B.metrics.netCashOut, 197062, 1);
  assert.equal(snap12.plan1B.metrics.cocInfinite, true);
  const cocRow1B = snap12.plan1B.rows.find((r) => r.key === 'cashOnCash');
  assert.equal(cocRow1B.value, 'No cash in');
  assert.doesNotMatch(cocRow1B.value, /infinite/i);
  assert.doesNotMatch((cocRow1B.overlay || []).join(' '), /infinite/i);
  assert.equal(snap12.bridgeInterestLine.label, 'Bridge interest, 12 months');
  assert.equal(snap12.bridgeInterestLine.value, '$39,610 total · $34,014 paid monthly · $5,596 added to payoff');
  assert.equal(snap12.refiLoanLine.label, 'Refinance loan');
  assert.equal(snap12.refiLoanLine.value, '$640,885 (75% of $854,514) at month 12, P&I $4,481/mo');

  // Month 6 golden values & hold-month responsiveness
  const base6 = { ...CHARLOTTE_BASE, holdMonths: 6, bridgeTermMonths: 6 };
  const plan6 = { ...CHARLOTTE_PLAN, refiMonth: 6 };
  const owner6 = compareSellerVsBridge({ base: base6, plan: plan6, offer: CHARLOTTE_OFFER, contingencyUsed: 0 });
  const snap6 = owner6.snapshot;
  assert.equal(snap6.holdMonths, 6);
  near(snap6.plan1A.metrics.totalCostIn, 456063, 1);
  near(snap6.plan1A.metrics.equityCreated, 398451, 1);
  near(snap6.plan1A.metrics.netCashOut, 198234, 1);
  near(snap6.plan1B.metrics.totalCostIn, 445633, 1);
  near(snap6.plan1B.metrics.equityCreated, 408881, 1);
  near(snap6.plan1B.metrics.netCashOut, 194804, 1);
  assert.equal(snap6.bridgeInterestLine.label, 'Bridge interest, 6 months');
  assert.equal(snap6.bridgeInterestLine.value, '$19,007 total · $13,411 paid monthly · $5,596 added to payoff');
  assert.equal(snap6.refiLoanLine.value, '$640,885 (75% of $854,514) at month 6, P&I $4,481/mo');

  // Row order and arithmetic consistency within $1
  const expectedOrder = [
    'totalCostIn', 'arv', 'equityCreated', 'refiLoan', 'cashResult',
    'cashFlowMo', 'cashOnCash', 'dscr', 'returnOnCost', 'breakevenOcc', 'holdMonths',
  ];
  for (const snap of [snap12, snap6]) {
    for (const p of [snap.plan1A, snap.plan1B]) {
      assert.deepEqual(p.rows.map((r) => r.key), expectedOrder);
      near(p.metrics.arv - p.metrics.totalCostIn, p.metrics.equityCreated, 1);
      near(snap.noiMonthly - snap.refiPaymentMo, p.metrics.cashFlowMo, 1);
      near((snap.noiAnnual / p.metrics.totalCostIn) * 100, p.metrics.returnOnCostPct, 0.05);
      near(snap.noiAnnual / (snap.refiPaymentMo * 12), p.metrics.dscr, 0.01);
    }
  }

  // Exact cross-role parity across Owner, Reviewer, Realtor, and Lender at Month 12 & Month 6
  for (const [ownerOut, bArg] of [[owner12, CHARLOTTE_BASE], [owner6, base6]]) {
    for (const role of ['reviewer', 'realtor', 'lender']) {
      const shared = buildSharedPlanCompare({ base: bArg, offer: CHARLOTTE_OFFER, guide, role });
      for (let i = 0; i < expectedOrder.length; i++) {
        const oA = ownerOut.snapshot.plan1A.rows[i];
        const sA = shared.snapshot.plan1A.rows[i];
        const oB = ownerOut.snapshot.plan1B.rows[i];
        const sB = shared.snapshot.plan1B.rows[i];
        assert.equal(oA.label, sA.label);
        assert.equal(oB.label, sB.label);
        if (Number.isFinite(oA.raw)) near(oA.raw, sA.raw, 1);
        if (Number.isFinite(oB.raw)) near(oB.raw, sB.raw, 1);
      }
      assert.equal(shared.snapshot.bridgeInterestLine.value, ownerOut.snapshot.bridgeInterestLine.value);
      assert.equal(shared.snapshot.refiLoanLine.value, ownerOut.snapshot.refiLoanLine.value);
    }
  }
});

test('Management % opens at owner saved flat help (~0.9%, live from opex), adjusts NOI/ARV/refi at 8%, supports explicit 0%, and matches across roles', () => {
  const guide = buildLeadGuide(CHARLOTTE_BASE, CHARLOTTE_PLAN, CHARLOTTE_OFFER);
  const opDefault = computeOpex({ opex: CHARLOTTE_BASE.opex, laundry: CHARLOTTE_LAUNDRY, units: 10, rentedUnits: 10, grossRentMonthly: 10300, capRate: 9 });
  const expectedDefaultPct = Math.round((opDefault.mgmtHelpAnnual / opDefault.effectiveRentAnnual) * 1000) / 10;
  assert.equal(opDefault.mgmtHelpAnnual, 1200);
  assert.equal(opDefault.mgmtFeePct, null);
  assert.equal(opDefault.displayMgmtFeePct, expectedDefaultPct);
  assert.ok(opDefault.displayMgmtFeePct > 0);

  // Changing owner flat mgmtHelpAnnual live-recomputes default % (never hard-coded)
  const doubledFlat = { ...CHARLOTTE_BASE, opex: { ...CHARLOTTE_BASE.opex, mgmtHelpAnnual: 2400 } };
  const opDoubled = computeOpex({ opex: doubledFlat.opex, laundry: CHARLOTTE_LAUNDRY, units: 10, rentedUnits: 10, grossRentMonthly: 10300, capRate: 9 });
  assert.equal(opDoubled.displayMgmtFeePct, Math.round((2400 / opDoubled.effectiveRentAnnual) * 1000) / 10);
  assert.ok(opDoubled.displayMgmtFeePct > opDefault.displayMgmtFeePct);

  // Owner saving an explicit % becomes everyone's saved default
  const ownerSaved6 = syncOpexOverride(CHARLOTTE_BASE, 'mgmtFeePct', 6);
  const ownerSaved6Snap = compareSellerVsBridge({ base: ownerSaved6, plan: { ...CHARLOTTE_PLAN, opex: ownerSaved6.opex }, offer: CHARLOTTE_OFFER });
  assert.equal(ownerSaved6Snap.snapshot.mgmtFeePct, 6);
  const sharedDefault6 = buildSharedPlanCompare({ base: ownerSaved6, offer: CHARLOTTE_OFFER, guide: buildLeadGuide(ownerSaved6, CHARLOTTE_PLAN, CHARLOTTE_OFFER), role: 'reviewer' });
  assert.equal(sharedDefault6.snapshot.mgmtFeePct, 6);

  const baseDefault = CHARLOTTE_BASE;
  const base8 = syncOpexOverride(CHARLOTTE_BASE, 'mgmtFeePct', 8);
  const baseZero = syncOpexOverride(CHARLOTTE_BASE, 'mgmtFeePct', 0);
  const baseReset = syncOpexOverride(base8, 'mgmtFeePct', null);

  const op0 = computeOpex({ opex: baseDefault.opex, laundry: CHARLOTTE_LAUNDRY, units: 10, rentedUnits: 10, grossRentMonthly: 10300, capRate: 9 });
  const op8 = computeOpex({ opex: base8.opex, laundry: CHARLOTTE_LAUNDRY, units: 10, rentedUnits: 10, grossRentMonthly: 10300, capRate: 9 });
  const opZero = computeOpex({ opex: baseZero.opex, laundry: CHARLOTTE_LAUNDRY, units: 10, rentedUnits: 10, grossRentMonthly: 10300, capRate: 9 });
  const opReset = computeOpex({ opex: baseReset.opex, laundry: CHARLOTTE_LAUNDRY, units: 10, rentedUnits: 10, grossRentMonthly: 10300, capRate: 9 });
  assert.equal(op0.mgmtHelpAnnual, 1200);
  near(op8.mgmtHelpAnnual, op8.effectiveRentAnnual * 0.08, 0.01);
  assert.ok(op8.noiAnnual < op0.noiAnnual);
  assert.equal(opZero.mgmtHelpAnnual, 0);
  assert.equal(opReset.mgmtHelpAnnual, 1200);
  assert.equal(opReset.displayMgmtFeePct, op0.displayMgmtFeePct);

  const owner0 = compareSellerVsBridge({ base: baseDefault, plan: CHARLOTTE_PLAN, offer: CHARLOTTE_OFFER });
  const owner8 = compareSellerVsBridge({ base: base8, plan: { ...CHARLOTTE_PLAN, opex: base8.opex }, offer: CHARLOTTE_OFFER });
  assert.equal(owner0.snapshot.mgmtFeePct, owner0.snapshot.impliedMgmtFeePct);
  assert.ok(owner0.snapshot.mgmtFeePct > 0);
  near(owner0.snapshot.arv, 854514, 1);
  assert.ok(owner8.snapshot.arv < owner0.snapshot.arv);
  assert.ok(owner8.snapshot.refiLoan < owner0.snapshot.refiLoan);
  assert.ok(owner8.snapshot.plan1A.metrics.cashFlowMo < owner0.snapshot.plan1A.metrics.cashFlowMo);

  // Clamped at 15% max
  const clamped = syncOpexOverride(CHARLOTTE_BASE, 'mgmtFeePct', 25);
  assert.equal(clamped.opex.mgmtFeePct, 15);

  for (const role of ['reviewer', 'realtor', 'lender']) {
    const sharedDefault = buildSharedPlanCompare({ base: baseDefault, offer: CHARLOTTE_OFFER, guide, role });
    assert.equal(sharedDefault.snapshot.mgmtFeePct, owner0.snapshot.mgmtFeePct);
    const shared8 = buildSharedPlanCompare({ base: base8, offer: CHARLOTTE_OFFER, guide, role });
    near(shared8.snapshot.arv, owner8.snapshot.arv, 1);
    near(shared8.snapshot.refiLoan, owner8.snapshot.refiLoan, 1);
    near(shared8.snapshot.plan1A.metrics.netCashOut, owner8.snapshot.plan1A.metrics.netCashOut, 1);
    near(shared8.snapshot.plan1B.metrics.netCashOut, owner8.snapshot.plan1B.metrics.netCashOut, 1);
  }
});

test('evaluateDealVerdict applies Deal / Thin / No deal rules and configurable thresholds without 4-check overlay strings', () => {
  const deal = evaluateDealVerdict({ dscr: 1.43, equityCreated: 400000, cashFlowMo: 1900, cashLeftIn: 0, cashOnCashPct: Infinity });
  assert.equal(deal.label, 'Deal');
  assert.equal(deal.overlay, undefined);
  assert.equal(deal.tests, undefined);
  assert.equal(evaluateDealVerdict({ dscr: 1.15, equityCreated: 100000, cashFlowMo: 500, cashLeftIn: 40000, cashOnCashPct: 15 }).label, 'Thin');
  assert.equal(evaluateDealVerdict({ dscr: 0.95, equityCreated: 100000, cashFlowMo: -200, cashLeftIn: 40000, cashOnCashPct: -6 }).label, 'No deal');
  assert.equal(evaluateDealVerdict({ dscr: 1.35, equityCreated: -1000, cashFlowMo: 1000, cashLeftIn: 0, cashOnCashPct: Infinity }).label, 'No deal');
  // Custom threshold override
  assert.equal(
    evaluateDealVerdict(
      { dscr: 1.43, equityCreated: 400000, cashFlowMo: 1900, cashLeftIn: 0, cashOnCashPct: Infinity },
      { ...DEAL_VERDICT_THRESHOLDS, minDscrDeal: 1.5 },
    ).label,
    'Thin',
  );
});

test('DealSnapshotCard is results-only (zero inputs), has clean header (0 header pills), static verdict chips (no 4-check overlay), grouped Plan 1B badges, and 11 rows', () => {
  const ShellMock = {
    Badge: ({ children }) => React.createElement('span', { 'data-badge': 'true' }, children),
    Card: ({ children, ...p }) => React.createElement('section', p, children),
    OverlayTrigger: ({ children, label, lines = [], ...p }) => React.createElement('button', { type: 'button', 'aria-label': label, 'data-overlay': lines.join(' | '), ...p }, children),
    GlossaryText: ({ text }) => React.createElement('span', null, text),
  };
  const CardMod = loadJsx('src/components/DealSnapshotCard.jsx', {
    './Shell.jsx': ShellMock,
    './GlossaryTerm.jsx': { GlossaryText: ({ text }) => React.createElement('span', null, text), GLOSSARY, abbrLines },
  });
  const cmp = compareSellerVsBridge({ base: CHARLOTTE_BASE, plan: CHARLOTTE_PLAN, offer: CHARLOTTE_OFFER });
  const html = renderToStaticMarkup(React.createElement(CardMod.default, {
    snapshot: cmp.snapshot,
  }));
  assert.doesNotMatch(html, /<input\b/i);
  assert.doesNotMatch(html, /type="range"/);
  // Clean header: only "Deal snapshot", 0 header pills (no 75% LTV, 12 mo, Mgmt 1%)
  const headerMatch = html.match(/data-snapshot-header="true"[^>]*>([\s\S]*?)<\/div>/);
  assert.ok(headerMatch, 'DealSnapshotCard renders data-snapshot-header');
  assert.equal(headerMatch[1].replace(/<[^>]+>/g, '').trim(), 'Deal snapshot');
  assert.doesNotMatch(headerMatch[1], /75%\s*LTV|12 mo|Mgmt 1%/i);
  assert.doesNotMatch(html, /data-snapshot-jump/);
  assert.doesNotMatch(html, /data-snapshot-label/);
  assert.doesNotMatch(html, />75%\s*LTV<|>12 mo<|>Mgmt 1%</i);
  // No 4-check verdict overlay anywhere
  assert.doesNotMatch(html, /checks pass|PASS\s*[—-]|FAIL\s*[—-]|Verdict:/i);
  // Static verdict badges (plain span, not button) and grouped Plan 1B badge row
  assert.match(html, /<span[^>]*data-snapshot-verdict="1a"[^>]*>Deal<\/span>/);
  assert.match(html, /<span[^>]*data-snapshot-verdict="1b"[^>]*>Deal<\/span>/);
  assert.match(html, /data-snapshot-plan-badges="1b"[^>]*class="[^"]*flex-nowrap[^"]*"[^>]*>[\s\S]*?>Alternative<\/span>[\s\S]*?data-snapshot-verdict="1b"[^>]*>Deal<\/span>/);
  assert.match(html, /Total cost in/);
  assert.match(html, /Value \(ARV\)/);
  assert.match(html, /Equity created/);
  assert.match(html, /Refinance loan @ month 12/);
  assert.match(html, /Cash left in \/ cash out/);
  assert.match(html, /Cash flow after all debt \/mo/);
  assert.match(html, /Cash-on-cash/);
  assert.match(html, /No cash in/);
  assert.doesNotMatch(html, /infinite/i);
  assert.match(html, /DSCR/);
  assert.match(html, /Return on cost/);
  assert.match(html, /Breakeven occupancy/);
  assert.match(html, /Hold months/);
  assert.doesNotMatch(html, /Refinance month/);
});

test('All role input panels hold Hold months and Management % at live saved defaults with no duplicate or snapshot inputs', () => {
  const cmp = compareSellerVsBridge({ base: CHARLOTTE_BASE, plan: CHARLOTTE_PLAN, offer: CHARLOTTE_OFFER });
  assert.equal(cmp.snapshot.mgmtFeePct, 1);
  assert.equal(Math.round(cmp.snapshot.noiAnnual), 76906);
  assert.equal(Math.round(cmp.snapshot.arv), 854514);

  const ShellMock = {
    Badge: ({ children }) => React.createElement('span', null, children),
    Button: ({ children, ...p }) => React.createElement('button', { type: 'button', ...p }, children),
    Card: ({ children, ...p }) => React.createElement('section', p, children),
    CardTitle: ({ children }) => React.createElement('h3', null, children),
    Empty: ({ children }) => React.createElement('div', null, children),
    OverlayTrigger: ({ children, ...p }) => React.createElement('span', p, children),
    GlossaryText: ({ text }) => React.createElement('span', null, text),
  };

  // OwnerNumbersPanel: single Management (%) opening at 1 and Hold months opening at 12, no duplicate dollar management row
  const OwnerPanelMod = loadJsx('src/components/OwnerNumbersPanel.jsx', {
    './Shell.jsx': ShellMock,
    '../lib/dealmath.js': dealmathNs,
    '../lib/useDealModel.js': {
      useDealModel: () => ({
        offers: [CHARLOTTE_OFFER],
        base: CHARLOTTE_BASE,
        setBase: () => {},
        plan: CHARLOTTE_PLAN,
        setPlan: () => {},
        patchOffer: () => {},
        saved: 'Saved',
        error: '',
        failedWrites: [],
      }),
    },
  });
  const ownerHtml = renderToStaticMarkup(React.createElement(OwnerPanelMod.default, { deal: { id: 'd1', slug: 'charlotte' } }));
  assert.match(ownerHtml, /Operating costs/);
  const ownerPanelSrc = read('src/components/OwnerNumbersPanel.jsx');
  assert.doesNotMatch(ownerPanelSrc, /Management \/ admin \/ yr/i);
  assert.match(ownerPanelSrc, /field="mgmtFeePct"/);
  assert.match(ownerPanelSrc, /field="holdMonths"/);

  // LenderTerms: Test the numbers exposes numeric Hold months & Management % opening at saved defaults
  const guide = buildLeadGuide(CHARLOTTE_BASE, CHARLOTTE_PLAN, CHARLOTTE_OFFER);
  const LenderTermsMod = loadJsx('src/views/LenderTerms.jsx', {
    '../components/Shell.jsx': ShellMock,
    '../components/Dictation.jsx': { DictatedField: (p) => React.createElement('textarea', p) },
    '../components/Messages.jsx': { sendToOwner: async () => null },
    '../lib/dealmath.js': dealmathNs,
    '../lib/lenderModel.js': lenderModelNs,
    '../lib/supabase.js': { supabase: { from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }), then: () => {} }) }) }) } },
    '../lib/format.js': { when: () => '' },
    '../lib/v63.js': { lenderBoard: (r) => r || [] },
  });
  const lenderTermsHtml = renderToStaticMarkup(React.createElement(LenderTermsMod.default, {
    deal: { id: 'd1', slug: 'charlotte' },
    me: { uid: 'l1' },
    preview: true,
    guide,
    base: CHARLOTTE_BASE,
    offer: CHARLOTTE_OFFER,
    lenderLens: 'bridge',
  }));
  assert.match(lenderTermsHtml, /12 mo · Mgmt 1%/);
  const lenderTermsSrc = read('src/views/LenderTerms.jsx');
  assert.match(lenderTermsSrc, /id="lender-test-holdMonths"/);
  assert.match(lenderTermsSrc, /id="lender-test-mgmtFeePct"/);

  // Snapshot callers pass only snapshot (no inline input handlers or jump pills); Realtor shares model with WhatIfNumbers
  const snapshotCalls = [
    ...read('src/views/Offers.jsx').matchAll(/<DealSnapshotCard[\s\S]*?\/>/g),
    ...read('src/views/Realtor.jsx').matchAll(/<DealSnapshotCard[\s\S]*?\/>/g),
    ...read('src/views/Lender.jsx').matchAll(/<DealSnapshotCard[\s\S]*?\/>/g),
  ];
  assert.equal(snapshotCalls.length, 4);
  for (const m of snapshotCalls) {
    assert.doesNotMatch(m[0], /onHoldMonthsChange|onMgmtFeePctChange|onJumpToInput/);
  }
  assert.match(read('src/views/Realtor.jsx'), /<WhatIfNumbers[\s\S]*?model=\{model\}/);

  // Sticky preview banner measures height into --preview-banner-h and JumpNav offsets by that var (never hardcoded top-8)
  const dealRoomSrc = read('src/views/DealRoom.jsx');
  const shellSrc = read('src/components/Shell.jsx');
  assert.match(dealRoomSrc, /data-preview-banner="true"/);
  assert.match(dealRoomSrc, /'--preview-banner-h'/);
  assert.match(shellSrc, /--preview-banner-h/);
  assert.doesNotMatch(shellSrc, /preview \? 'top-8'/);
});

test('Percent-type inputs are entry fields (not sliders) across src/ and Seller isolation stays intact', () => {
  for (const file of walk('src').filter((f) => /\.(jsx?|mjs)$/.test(f))) {
    const txt = read(file);
    for (const m of txt.matchAll(/<input[^>]*type=["']range["'][^>]*>/g)) {
      assert.doesNotMatch(m[0], /mgmt|percent|pct|vacancy|bill-?back/i, `${file} uses slider for percent input: ${m[0]}`);
    }
  }
  for (const sellerFile of ['src/views/Seller.jsx', 'src/components/SellerOffer.jsx', 'src/components/LeadOfferCard.jsx']) {
    const txt = read(sellerFile);
    assert.doesNotMatch(txt, /DealSnapshot|mgmtFeePct|holdMonths|dealplan|sharedOfferCompare|offerCompare/i, `${sellerFile} leaked snapshot/underwriting`);
  }
  assert.equal(resolveHoldMonths({ base: { holdMonths: 6 }, plan: { refiMonth: 12 } }), 6);
});
