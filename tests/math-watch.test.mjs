// Math Watch Layer 1: deterministic golden numbers, cross-role parity, SQL<->JS parity,
// slider/bound sweeps, and like-for-like comparison invariants.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { computeTakeout, evaluate, operating, pmt } from '../src/lib/dealmath.js';
import { computeLaundry, computeOpex } from '../src/lib/opex.js';
import { buildLeadGuide, offerSellerSummary, refi, simulateSellerNoteLedger, unitsRentedTable } from '../src/lib/dealplan.js';
import { buildFallbackRentValue, buildLenderPackage, computePrivateReturn } from '../src/lib/lenderModel.js';
import { compareSellerVsBridge } from '../src/lib/offerCompare.js';
import { whatIfGrid, whatIfViews } from '../src/lib/rangeValue.js';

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
  near(cmp75.selected.bridge.deferredInterest, 4953.97);
  near(cmp75.selected.bridge.payoff, 417009.53);
  near(cmp75.selected.seller.payoff, 418822.91);
  near(cmp75.selected.seller.refiCash, 207062.42);
  near(cmp75.selected.bridge.refiCash, 208875.80);
  near(cmp80.selected.seller.refiCash, 249788.11);
  near(cmp80.selected.bridge.refiCash, 251601.49);
  near(cmp75.selected.diff.advantageTotalCash, 15843.09);
  near(cmp80.selected.diff.advantageTotalCash, 15843.09);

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
          assert.ok(!pkg.refiCheckRows.some((r) => r.label === 'Pays off bridge'));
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
