// Regression suite for like-for-like 1A Seller vs 1B Bridge comparison (Codex Charlotte audit fixes).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { compareSellerVsBridge } from '../src/acquisitions/lib/offerCompare.js';
import { planMonthlyWorkDraws, simulateSellerNoteLedger } from '../src/acquisitions/lib/dealplan.js';
import { buildLenderPackage } from '../src/acquisitions/lib/lenderModel.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');
const near = (a, b, tol = 0.02) => assert.ok(Math.abs(a - b) <= tol, `${a} not within ${tol} of ${b}`);

// Codex audit snapshot (2026-11-28 Charlotte Review - Seller vs Bridge Check.md)
const AUDIT_OPEX = {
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

const AUDIT_LAUNDRY = {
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

const AUDIT_PLAN = {
  refiMonth: 12,
  leaseUpWeeks: 4,
  rehabStartWeek: 0,
  sellerLoanBalance: 275000,
  sellerLoanRate: 6.5,
  sellerLoanYears: 25,
  lenderRate: 10,
  lenderPoints: 1,
  contingency: 20000,
  opex: AUDIT_OPEX,
  laundry: AUDIT_LAUNDRY,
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

const AUDIT_BASE = {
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
  opex: AUDIT_OPEX,
  laundry: AUDIT_LAUNDRY,
};

const AUDIT_OFFER = {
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

test('Reproduces Codex Charlotte equal-spend 12-mo comparison, canonical NOI ledger, and draw-based bridge interest', () => {
  const cmp = compareSellerVsBridge({
    base: AUDIT_BASE,
    plan: AUDIT_PLAN,
    offer: AUDIT_OFFER,
    contingencyUsed: 0,
  });

  const s = cmp.selected;
  // Shared canonical operating metrics
  near(s.expensesTotal, 49245.90);
  near(s.noiTotal, 38744.66);
  near(cmp.netRefiProceeds, 625885.33);

  // Seller 1A aligned canonical-NOI ledger
  near(s.seller.purchaseInterestAccrued, 17817.51);
  near(s.seller.renoInterestAccrued, 10515.20);
  near(s.seller.totalInterest, 28332.71);
  near(s.seller.remainingPurchasePrincipal, 271977.86);
  near(s.seller.renoPrincipal, 131440.00);
  near(s.seller.deferredBills, 7192.99);
  near(s.seller.deferredPurchaseInterest, 4468.75);
  near(s.seller.deferredRenoInterest, 3743.31);
  near(s.seller.deferredTotal, 15405.05);
  near(s.seller.payoff, 418822.91);
  near(s.seller.holdCash, 22794.86);
  near(s.seller.refiCash, 197062.42);
  near(s.seller.totalCash, 219857.28);

  // Bridge 1B draw-based, actual-advanced-principal equal-spend
  near(s.bridge.commitment, 432055.56);
  near(s.bridge.undrawnCommitment, 20000.00);
  near(s.bridge.actualAdvancedPrincipal, 412055.56);
  near(s.bridge.points, 4320.56);
  near(s.bridge.acquisitionFees, 11115.56);
  near(s.bridge.deferredInterest, 5596.23);
  near(s.bridge.paidInterest, 34013.52);
  near(s.bridge.totalInterest, 39609.75);
  near(s.bridge.monthEndDeferredInterest, 4953.97);
  near(s.bridge.monthEndTotalInterest, 38560.25);
  near(s.bridge.payoff, 417651.78);
  near(s.bridge.holdCash, 4731.14);
  near(s.bridge.refiCash, 198233.55);
  near(s.bridge.totalCash, 202964.69);

  // Equal-spend 12-mo gap (~$16.9k) and reconciliation identities
  near(s.diff.interestSaved, 11277.03);
  near(s.diff.feeSaved, 5615.56);
  near(s.diff.holdCashDiff, 18063.72);
  near(s.diff.refiCashDiff, -1171.13);
  near(s.diff.advantageTotalCash, 16892.59);
  near(s.diff.advantageTotalCash, s.diff.interestSaved + s.diff.feeSaved, 0.01);
  near(s.diff.advantageTotalCash, s.diff.holdCashDiff + s.diff.refiCashDiff, 0.01);
  near(s.diff.monthEndAdvantageTotalCash, 15843.09);

  // Commitment-basis refi cash gap (~$18.8k aligned)
  near(s.diff.commitmentRefiGap, 18828.87);
});

test('Like-for-like comparison enforces identical LTV across 75% and 80% and never compares different LTVs', () => {
  const c75 = compareSellerVsBridge({ base: { ...AUDIT_BASE, refiLtv: 75 }, plan: AUDIT_PLAN, offer: AUDIT_OFFER });
  const c80 = compareSellerVsBridge({ base: { ...AUDIT_BASE, refiLtv: 80 }, plan: AUDIT_PLAN, offer: AUDIT_OFFER });

  assert.equal(c75.refiLtv, 75);
  assert.equal(c75.selected.seller.refiLtv, c75.selected.bridge.refiLtv);
  assert.equal(c80.refiLtv, 80);
  assert.equal(c80.selected.seller.refiLtv, c80.selected.bridge.refiLtv);

  // Changing common LTV shifts both options by the exact same refi takeout amount, preserving the true advantage
  near(c75.selected.diff.advantageTotalCash, 16892.59);
  near(c80.selected.diff.advantageTotalCash, 16892.59);
  near(c80.selected.seller.refiCash, 239788.11);
  near(c80.selected.bridge.refiCash, 240959.24);
});

test('Contingency symmetry applies identical spend and resimulates interest on both 1A and 1B', () => {
  const unused = compareSellerVsBridge({ base: AUDIT_BASE, plan: AUDIT_PLAN, offer: AUDIT_OFFER, contingencyUsed: 0 });
  const allUsed = compareSellerVsBridge({ base: AUDIT_BASE, plan: AUDIT_PLAN, offer: AUDIT_OFFER, contingencyUsed: 20000 });

  assert.equal(unused.selected.contingencyUsed, 0);
  assert.equal(allUsed.selected.contingencyUsed, 20000);
  assert.equal(allUsed.selected.bridge.undrawnCommitment, 0);
  near(allUsed.selected.bridge.actualAdvancedPrincipal, allUsed.selected.bridge.commitment);
  near(allUsed.selected.seller.renoPrincipal, 151440);
  assert.ok(allUsed.selected.seller.totalInterest > unused.selected.seller.totalInterest + 1500);
  assert.ok(allUsed.selected.bridge.totalInterest > unused.selected.bridge.totalInterest + 1500);
  near(
    allUsed.selected.diff.advantageTotalCash,
    allUsed.selected.diff.interestSaved + allUsed.selected.diff.feeSaved,
    0.01
  );
});

test('planMonthlyWorkDraws sums exactly to repair work budget and scales bridge draws accurately', () => {
  const d = planMonthlyWorkDraws(AUDIT_BASE, AUDIT_PLAN, 12, { contingencyUsed: 0 });
  near(d.workBudget, 125940);
  near(d.totalDraws, 125940);
  const pkg = buildLenderPackage({ base: AUDIT_BASE, plan: AUDIT_PLAN, offer: AUDIT_OFFER, lens: 'bridge', contingencyUsed: 0 });
  near(pkg.deferredInterest, 5596.23);
  near(pkg.totalHoldInterest, 39609.75);
  near(pkg.bridgePayoff, 417651.78);
});

test('billsFromRent=false and custom refiMonth horizons preserve exact interest+fee reconciliation', () => {
  const noBillsOffer = {
    ...AUDIT_OFFER,
    inputs: { ...AUDIT_OFFER.inputs, billsFromRent: false },
  };
  const cmpNoBills = compareSellerVsBridge({ base: AUDIT_BASE, plan: AUDIT_PLAN, offer: noBillsOffer, contingencyUsed: 0 });
  near(
    cmpNoBills.selected.diff.advantageTotalCash,
    cmpNoBills.selected.diff.interestSaved + cmpNoBills.selected.diff.feeSaved,
    0.02
  );
  near(
    cmpNoBills.selected.diff.advantageTotalCash,
    cmpNoBills.selected.diff.holdCashDiff + cmpNoBills.selected.diff.refiCashDiff,
    0.02
  );

  const cmp18 = compareSellerVsBridge({ base: AUDIT_BASE, plan: { ...AUDIT_PLAN, refiMonth: 18 }, offer: AUDIT_OFFER, contingencyUsed: 0 });
  assert.equal(cmp18.horizonMonths, 18);
  near(
    cmp18.selected.diff.advantageTotalCash,
    cmp18.selected.diff.interestSaved + cmp18.selected.diff.feeSaved,
    0.02
  );
});

test('Offers.jsx renders data-owner-compare with OverlayTrigger, zero subtext, and Seller remains isolated', () => {
  const offersSrc = read('src/acquisitions/views/Offers.jsx');
  assert.match(offersSrc, /data-owner-compare="1a-vs-1b"/);
  assert.match(offersSrc, /OverlayTrigger lines=\{cmp\.overlays\.advantage\}/);
  assert.match(offersSrc, /Contingency unused/);
  assert.match(offersSrc, /Contingency used/);
  for (const f of ['src/acquisitions/views/Seller.jsx', 'src/acquisitions/components/SellerOffer.jsx', 'src/acquisitions/components/LeadOfferCard.jsx']) {
    const s = read(f);
    assert.doesNotMatch(s, /offerCompare|data-owner-compare|1a-vs-1b|Bridge \(lender\) loan/i);
  }
});
