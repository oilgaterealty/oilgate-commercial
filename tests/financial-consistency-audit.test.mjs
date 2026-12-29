// Comprehensive regression & adversarial audit tests covering Codex review findings P1-1 through P2-9.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { transformSync } from 'esbuild';

import {
  BASE_DEFAULTS,
  BASE_FIELDS,
  computeTakeout,
  evaluate,
  operating,
  pmt,
  pv,
  validateFieldValue,
} from '../src/lib/dealmath.js';
import {
  resolveCanonicalLaundry,
  resolveCanonicalOpex,
  resolveCanonicalUpside,
} from '../src/lib/opex.js';
import {
  buildLeadGuide,
  monthlyPlan,
  offerSellerSummary,
  refi,
  simulateSellerNoteLedger,
  unitsRentedTable,
} from '../src/lib/dealplan.js';
import {
  buildLenderPackage,
  computeTermsOutcome,
} from '../src/lib/lenderModel.js';
import { TEAM_INPUT_MOCKS } from './team-input-mocks.mjs';

const require = createRequire(import.meta.url);
const jsxRuntime = require('react/jsx-runtime');
const root = fileURLToPath(new URL('../', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');
const near = (a, b, tol = 0.05) => assert.ok(Math.abs(a - b) <= tol, `${a} not within ${tol} of ${b}`);

async function loadDealStoreMod(fakeSupabase = null) {
  const storeSrc = read('src/lib/dealStore.js')
    .replace(/import\.meta\.env\.VITE_SITE_KIND/g, '""')
    .replace('./dealplan.js', '../src/lib/dealplan.js');
  const storeCode = transformSync(storeSrc, { loader: 'js', format: 'cjs' }).code;
  const dealplanMod = await import('../src/lib/dealplan.js');
  const v63Mod = await import('../src/lib/v63.js');
  const formatMod = await import('../src/lib/format.js');
  const legacyDealMod = await import('../src/lib/legacyDeal.js');
  const storeMod = { exports: {} };
  new Function('module', 'exports', 'require', storeCode)(storeMod, storeMod.exports, (spec) => {
    if (spec === './supabase.js') return { supabase: fakeSupabase };
    if (spec === './dealplan.js') return dealplanMod;
    if (spec === './v63.js') return v63Mod;
    if (spec === './format.js') return formatMod;
    if (spec === './legacyDeal.js') return legacyDealMod;
    return require(spec);
  });
  return storeMod.exports;
}

function loadJsx(file, mocks) {
  mocks = { ...TEAM_INPUT_MOCKS, ...(mocks || {}) };
  const src = read(file).replace(/import\.meta\.env\.VITE_SITE_KIND/g, '""');
  const code = transformSync(src, { loader: 'jsx', format: 'cjs', jsx: 'automatic' }).code;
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
  heatGasAnnual: 0,
  commonAreaUtilitiesAnnual: 0,
  reservesPerUnitAnnual: 450,
  vacancyPct: 5,
  repairsMaintPct: 8,
  mgmtHelpPct: 0.5,
  wifiAnnual: 840,
  wifiRentAddPerUnit: 30,
  camerasAnnual: 200,
  rentalRegPerUnitAnnual: 15,
  snowLawnAnnual: 3000,
  capRate: 9,
};

const CHARLOTTE_PLAN = {
  refiMonth: 12,
  sellerLoanBalance: 275000,
  sellerLoanRate: 6.5,
  sellerLoanYears: 25,
  lenderRate: 10,
  lenderPoints: 1,
  contingency: 20000,
  opex: CHARLOTTE_OPEX,
  costs: [{ label: 'Permits & roof', cost: 25940, start: 0, end: 3 }],
  units: Array.from({ length: 10 }, (_, i) => ({ id: String(i + 1), rehab: 10000, ready: 2 + i })),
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
  refiLtv: 75,
  refiRate: 7.5,
  refiYears: 30,
  refiDscr: 1.25,
  refiFeesFlat: 15000,
  refiFeesPct: 0,
  refiReserve: 0,
  opex: CHARLOTTE_OPEX,
};

const CHARLOTTE_AMORT_OFFER = {
  id: 'offer-lead',
  is_lead: true,
  name: 'A: Seller financing',
  structure: 'wrap',
  inputs: { note: 275000, rate: 6.5, amortYears: 25, closing: 5500, billsFromRent: true, renoFromSeller: true, renoRate: 8 },
};

test('P1-1: adverse DSCR stress (11% rate, 2.0x min DSCR, depressed rent) enforces min(LTV, DSCR) cap and shortfall honesty', () => {
  const adverseBase = { ...CHARLOTTE_BASE, rent: 700, refiRate: 11, refiDscr: 2.0 };
  const guide = buildLeadGuide(adverseBase, CHARLOTTE_PLAN, CHARLOTTE_AMORT_OFFER);
  const op = operating(adverseBase);
  const rf = refi(adverseBase, CHARLOTTE_PLAN, CHARLOTTE_AMORT_OFFER);
  const pkg = buildLenderPackage({ base: adverseBase, offer: CHARLOTTE_AMORT_OFFER, guide, lens: 'dscr' });

  // All engines must agree on the DSCR-capped loan and shortfall
  assert.equal(op.takeout.limitedBy, 'DSCR');
  assert.equal(rf.limitedBy, 'DSCR');
  assert.equal(pkg.refiCheck.limitedBy, 'DSCR');
  assert.ok(pkg.refiCheck.loanByDscr < pkg.refiCheck.loanByLtv);
  near(pkg.refiCheck.newLoan, pkg.refiCheck.loanByDscr, 1);
  near(rf.loan, pkg.refiCheck.newLoan, 1);
  assert.equal(pkg.refiCheck.coversPayoff, false);
  assert.ok(pkg.refiCheck.shortfall > 50000);

  // Refi check rows never falsely claim bridge paid off; Funding shortfall present without banned labels
  const labels = pkg.refiCheckRows.map((r) => r.label);
  assert.ok(!labels.includes('Pays off bridge'));
  assert.ok(labels.includes('Bridge payoff'));
  assert.ok(labels.includes('Funding shortfall'));
  const text = JSON.stringify(pkg.refiCheckRows);
  assert.doesNotMatch(text, /Surplus at refinance|Left over at refinance|Gap at refinance/i);
});

test('P1-2: evaluate(wrap), monthlyPlan, unitsRentedTable use canonical opex, both notes, real paydown, and exclude occupancy 0 as break-even', () => {
  const ev = evaluate('wrap', CHARLOTTE_AMORT_OFFER.inputs, { ...CHARLOTTE_BASE, rehab: 145940, contingency: 20000 });
  const planRes = monthlyPlan('wrap', CHARLOTTE_AMORT_OFFER.inputs, CHARLOTTE_BASE, CHARLOTTE_PLAN);
  const table = unitsRentedTable(CHARLOTTE_BASE, CHARLOTTE_PLAN, CHARLOTTE_AMORT_OFFER);

  // Both purchase & reno note payments modeled in evaluate('wrap')
  assert.ok(ev.purchaseNoteMonthly > 1800 && ev.renoNoteMonthly > 800);
  near(ev.sellerMonthly, ev.purchaseNoteMonthly + ev.renoNoteMonthly, 0.5);

  // 0 units rented has fixed bills > 0 so must not be marked as breakEvenUnits
  assert.notEqual(table.breakEvenUnits, 0);
  assert.ok(table.rows[0].rentIn === 0 && table.rows[0].billsTotal > 2500);
  assert.equal(table.rows[10].rentIn, 10300);

  // monthlyPlan & refi track principal reduction consistently
  assert.ok(planRes.exit.principalPaidDown > 0);
  near(planRes.exit.sellerNotePrincipal, table.refi.sellerNotePrincipal, 1);
});

test('P1-3: seller note ledger conserves principal + paidDown and seller summary separates original face from payoff without banned words', () => {
  // Amortizing 6.5% / 25 yr ($1,856.82/mo)
  const amortSummary = offerSellerSummary(CHARLOTTE_AMORT_OFFER, CHARLOTTE_BASE, CHARLOTTE_PLAN, [], false);
  const amortLedger = simulateSellerNoteLedger(CHARLOTTE_BASE, CHARLOTTE_PLAN, CHARLOTTE_AMORT_OFFER);
  near(amortLedger.remainingPrincipal + amortLedger.totalPrincipalPaid, 275000, 1e-4);
  assert.ok(amortLedger.totalPrincipalPaid > 1500);

  const visibleAmort = JSON.stringify({
    intro: amortSummary.intro,
    terms: amortSummary.terms,
    steps: amortSummary.steps,
    refiLine: amortSummary.refiLine,
    sellerTable: amortSummary.sellerTable,
  });
  assert.doesNotMatch(visibleAmort, /\binterest\b|\b(you carry|seller carries|carried|carry|carries)\b/i);
  assert.equal(amortSummary.terms.find((t) => t.label === 'Purchase note')?.value, '$275,000 · 6.5% · 25-year schedule');
  assert.match(amortSummary.steps[0].detail, /\$275,000/);
  assert.match(amortSummary.terms.find((t) => t.label === 'Paid back in full')?.overlay.join(' '), /paid down from rent/);

  // Interest-only 8.1% / 0 yr ($1,856.25/mo): 0 principal paid down, shows "principal paid at payoff"
  const ioOffer = {
    ...CHARLOTTE_AMORT_OFFER,
    inputs: { ...CHARLOTTE_AMORT_OFFER.inputs, rate: 8.1, amortYears: 0 },
  };
  const ioSummary = offerSellerSummary(ioOffer, CHARLOTTE_BASE, CHARLOTTE_PLAN, [], false);
  const ioLedger = simulateSellerNoteLedger(CHARLOTTE_BASE, CHARLOTTE_PLAN, ioOffer);
  assert.equal(ioLedger.totalPrincipalPaid, 0);
  assert.equal(ioLedger.remainingPrincipal, 275000);
  const purchaseTermOverlay = ioSummary.terms.find((t) => t.label === 'Purchase note')?.overlay.join(' ') || '';
  assert.match(purchaseTermOverlay, /8\.1% a year, principal paid at payoff/);
  assert.doesNotMatch(JSON.stringify(ioSummary.terms), /\binterest\b/i);
});

test('P1-4: Lender counterterms alter Bridge LTC/Dutch/no-rehab/draw-fee/prepay & flag unmodeled qualitative terms', () => {
  const guide = buildLeadGuide(CHARLOTTE_BASE, CHARLOTTE_PLAN, CHARLOTTE_AMORT_OFFER);
  const basePkg = buildLenderPackage({ base: CHARLOTTE_BASE, offer: CHARLOTTE_AMORT_OFFER, guide, lens: 'bridge' });

  const ltc85 = computeTermsOutcome({
    pkg: basePkg,
    base: CHARLOTTE_BASE,
    offer: CHARLOTTE_AMORT_OFFER,
    guide,
    lens: 'bridge',
    termValues: { 'LTC (% of cost)': '85%' },
  });
  assert.ok(ltc85.downPayment > 50000);
  assert.ok(ltc85.simPkg.totalLoan < basePkg.totalLoan);

  const dutch = computeTermsOutcome({
    pkg: basePkg,
    base: CHARLOTTE_BASE,
    offer: CHARLOTTE_AMORT_OFFER,
    guide,
    lens: 'bridge',
    termValues: { 'Rehab draws': 'Dutch (full commitment)' },
  });
  near(dutch.simPkg.initialMonthlyInterest, dutch.simPkg.fullMonthlyInterest, 1e-4);

  const noRehab = computeTermsOutcome({
    pkg: basePkg,
    base: CHARLOTTE_BASE,
    offer: CHARLOTTE_AMORT_OFFER,
    guide,
    lens: 'bridge',
    termValues: { 'Rehab draws': 'Not funded by lender' },
  });
  assert.ok(noRehab.downPayment >= basePkg.repairs - 1);

  const withFeesPrepay = computeTermsOutcome({
    pkg: basePkg,
    base: CHARLOTTE_BASE,
    offer: CHARLOTTE_AMORT_OFFER,
    guide,
    lens: 'bridge',
    termValues: {
      'Draw fee': '$250',
      'Prepayment penalty': '2%',
      'Lien position': '2nd lien',
      Extensions: '2 × 6 months at 2%',
    },
  });
  assert.equal(withFeesPrepay.simPkg.drawFeesTotal, 1000);
  assert.ok(withFeesPrepay.simPkg.bridgePayoff > basePkg.bridgePayoff + 9000);
  assert.ok(withFeesPrepay.unmodeledTerms.some((t) => t.label === 'Lien position'));
  assert.ok(withFeesPrepay.unmodeledTerms.some((t) => t.label === 'Extensions'));

  const dscrQual = computeTermsOutcome({
    base: CHARLOTTE_BASE,
    offer: CHARLOTTE_AMORT_OFFER,
    guide,
    lens: 'dscr',
    termValues: { Seasoning: '12 months', 'Prepayment penalty': '3-2-1 stepdown' },
  });
  assert.ok(dscrQual.unmodeledTerms.some((t) => t.label === 'Seasoning'));
  assert.ok(dscrQual.unmodeledTerms.some((t) => t.label === 'Prepayment penalty'));
});

test('P1-5 & P2-6: partial write failure never reports Saved, Retry succeeds, and loadDealStore refreshes remote changes', async () => {
  let failOffers = true;
  let remoteRent = 1000;
  const deal = { id: 'deal-audit-1', slug: 'charlotte', title: 'Charlotte' };
  const fakeSupabase = {
    from: (table) => ({
      select: () => ({
        eq: () => ({
          order: async () => ({ data: [CHARLOTTE_AMORT_OFFER], error: null }),
          maybeSingle: async () => ({
            data: table === 'commercial_models' ? { base: { ...CHARLOTTE_BASE, rent: remoteRent } } : { value: CHARLOTTE_PLAN },
            error: null,
          }),
          then: (cb) => Promise.resolve({ data: [], error: null }).then(cb),
        }),
      }),
      upsert: async () => ({ error: null }),
      update: () => ({
        eq: async () => (table === 'commercial_offers' && failOffers ? { error: { message: 'network timeout' } } : { error: null }),
      }),
    }),
    rpc: async () => ({ data: [CHARLOTTE_AMORT_OFFER], error: null }),
  };

  const store = await loadDealStoreMod(fakeSupabase);
  store.resetDealStore();
  await store.loadDealStore(deal, { owner: true, client: fakeSupabase });
  store.updateDealBase(deal, { ...CHARLOTTE_BASE, rent: 1125 }, { owner: true, persist: true, client: fakeSupabase, delayMs: 0 });
  await new Promise((r) => setTimeout(r, 40));

  const failedSnap = store.getDealSnapshot(deal.id);
  assert.notEqual(failedSnap.saved, 'Saved');
  assert.ok(failedSnap.failedWrites.length >= 1);

  // Recover on retry
  failOffers = false;
  const ok = await store.retryFailedSaves(deal.id);
  assert.equal(ok, true);
  assert.equal(store.getDealSnapshot(deal.id).saved, 'Saved');
  assert.equal(store.getDealSnapshot(deal.id).failedWrites.length, 0);

  // Stale cache removed for non-owner refresh
  store.resetDealStore();
  await store.loadDealStore(deal, { owner: false, client: fakeSupabase });
  assert.equal(store.getDealSnapshot(deal.id).base.rent, 1000);
  remoteRent = 1150;
  await store.loadDealStore(deal, { owner: false, client: fakeSupabase });
  assert.equal(store.getDealSnapshot(deal.id).base.rent, 1150);

  // Realtime channel uniqueness check in owner/lender hook & cross-tab sync without table leak in seller files
  const hookSrc = read('src/lib/useDealModel.js');
  assert.match(hookSrc, /\.channel\(`[^`]*\$\{Math\.random\(\)\}`\)/);
  assert.doesNotMatch(read('src/views/Seller.jsx'), /commercial_offers|commercial_models/);
  assert.doesNotMatch(read('src/components/SellerOffer.jsx'), /commercial_offers|commercial_models/);
});

test('P2-7 & P2-8 & P2-9: domain bounds block invalid inputs, canonical opex resolves base->plan->guide, and base vs $1,030 all-in rent is labeled', () => {
  assert.equal(validateFieldValue('refiDscr', 0).valid, false);
  assert.equal(validateFieldValue('refiYears', 0).valid, false);
  assert.equal(validateFieldValue('valueCapRate', 0).valid, false);
  assert.equal(validateFieldValue('vacancyPct', -5).valid, false);
  assert.equal(computeTakeout({ noiAnnual: 60000, value: 600000, refiDscr: 0, refiYears: 30, refiLtv: 75, refiRate: 7.5 }).valid, false);

  const bOpex = { taxesAnnual: 14000, capRate: 9 };
  const pOpex = { taxesAnnual: 13544, capRate: 9 };
  const gOpex = { taxesAnnual: 12000, capRate: 9 };
  assert.equal(resolveCanonicalOpex({ opex: bOpex }, { opex: pOpex }, { opex: gOpex })?.taxesAnnual, 14000);
  assert.equal(resolveCanonicalOpex({}, { opex: pOpex }, { opex: gOpex })?.taxesAnnual, 13544);
  assert.equal(resolveCanonicalOpex({}, {}, { opex: gOpex })?.taxesAnnual, 12000);
  assert.equal(resolveCanonicalLaundry({}, {}, { opex: { laundry: { enabled: true } } })?.enabled, true);
  assert.equal(resolveCanonicalUpside({}, { upside: { items: [{ label: 'Storage', annual: 1200 }] } }, {}), null);

  const rentField = BASE_FIELDS.find(([k]) => k === 'rent');
  assert.ok(rentField && /Rent per unit/.test(rentField[1]) && /base/i.test(rentField[1]));

  const ownerPanelSrc = read('src/components/OwnerNumbersPanel.jsx');
  const reviewerSrc = read('src/views/Reviewer.jsx');
  const rentValueSrc = read('src/components/RentValue.jsx');
  assert.match(ownerPanelSrc, /Base rent per unit/);
  assert.match(ownerPanelSrc, /Wi-Fi/);
  assert.match(reviewerSrc, /wifiRentAddPerUnit/);
  assert.match(rentValueSrc, /wifiAddPerUnit/);
});
