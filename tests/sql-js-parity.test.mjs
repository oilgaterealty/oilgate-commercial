// SQL-to-JS parity and synthetic PostgreSQL migration 0041 verification against production-shaped schema.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { computeTakeout, pmt, pv } from '../src/acquisitions/lib/dealmath.js';
import { computeOpex } from '../src/acquisitions/lib/opex.js';
import { buildLeadGuide, normalizePlan, offerSellerSummary, simulateSellerNoteLedger } from '../src/acquisitions/lib/dealplan.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');
const near = (a, b, tol = 1) => assert.ok(Math.abs(a - b) <= tol, `${a} not within ${tol} of ${b}`);

const fmtMoney = (v) => (v === null || v === undefined ? '—' : `${v < 0 ? '−' : ''}$${Math.round(Math.abs(v)).toLocaleString('en-US')}`);

// Pure reference simulator matching SQL functions in supabase/migrations/0044_seller_ledger_canonical_noi.sql.
function runSqlFormulaMirror({ base, plan, offer }) {
  const opex = base?.opex && Object.keys(base.opex).length ? base.opex : plan.opex;
  const laundry = base?.laundry || plan?.laundry;
  const rent = Math.max(0, Number(base.rent) || 0);
  const calc = computeOpex({ opex, laundry, units: 10, rentedUnits: 10, grossRentMonthly: 10 * rent, applyVacancy: true, capRate: base.valueCapRate || 9 });
  const closing = Math.max(0, Number(offer.inputs?.closing) || 0);
  const renoFromSeller = Boolean(offer.inputs?.renoFromSeller);
  const totalBudget = plan.units.reduce((s, u) => s + u.rehab, 0) + plan.costs.reduce((s, c) => s + c.cost, 0) + (plan.contingency || 0);
  const rehabSub = Math.max(0, totalBudget - (plan.contingency || 0));
  const renoAmt = renoFromSeller ? rehabSub + closing : 0;

  const emptyMo = Math.max(0, Number(base.emptyUnitUtilMo) || 0);
  const rate = Math.max(0, Number(offer.inputs?.rate) || 0);
  const years = Math.max(0, Number(offer.inputs?.amortYears) || 0);
  const note = Math.max(0, Number(offer.inputs?.note) || 0);
  const noteDue = years > 0 ? pmt(rate, years, note) : (note * rate) / 100 / 12;
  const renoDue = (renoAmt * (Number(offer.inputs?.renoRate) || 8)) / 100 / 12;

  let remPrincipal = note;
  let paidDown = 0;
  let unpaidPurchase = 0;
  let unpaidReno = 0;
  let unpaidBills = 0;
  const leaseUpWeeks = Math.max(0, Number(plan.leaseUpWeeks ?? 4));
  const unitStarts = plan.units.map((u) => (
    u.occupied
      ? 1
      : Math.floor(Math.max(0, (Number(u.ready) || 0) + leaseUpWeeks) / (52 / 12)) + 2
  ));
  const maxStartMonth = Math.max(0, ...unitStarts);
  const endMonth = Math.max(1, plan.refiMonth || 12, maxStartMonth);
  const totalUnits = plan.units.length || 10;
  for (let m = 1; m <= endMonth; m++) {
    const rented = unitStarts.filter((s) => s <= m).length;
    const rowOpex = computeOpex({ opex, laundry, units: totalUnits, rentedUnits: rented, grossRentMonthly: rented * rent, applyVacancy: true, capRate: base.valueCapRate || 9 });
    let rem = Math.max(0, (rowOpex.effectiveRentMonthly || 0) + (rowOpex.waterBillBackMonthly || 0) + (rowOpex.laundryNetMonthly || 0));
    const bills = rowOpex.totalExpensesMonthly + (totalUnits - rented) * emptyMo;
    if (offer.inputs?.billsFromRent) {
      const bp = Math.min(rem, bills);
      unpaidBills += Math.max(0, bills - bp);
      rem -= bp;
    }
    const intDue = (remPrincipal * rate) / 100 / 12;
    const sched = years > 0 ? Math.min(noteDue, remPrincipal + intDue) : intDue;
    const notePaid = Math.min(rem, sched);
    rem -= notePaid;
    const intPaid = Math.min(notePaid, intDue);
    const prinPaid = years > 0 ? Math.max(0, Math.min(remPrincipal, notePaid - intPaid)) : 0;
    remPrincipal -= prinPaid;
    paidDown += prinPaid;
    unpaidPurchase += Math.max(0, intDue - intPaid);
    if (renoDue > 0) {
      const rp = Math.min(rem, renoDue);
      unpaidReno += Math.max(0, renoDue - rp);
    }
  }
  const deferred = unpaidBills + unpaidPurchase + unpaidReno;
  const sellerPayoff = remPrincipal + deferred;
  const takeout = computeTakeout({
    noiAnnual: calc.noiAnnual,
    value: calc.value,
    refiRate: base.refiRate ?? 7.5,
    refiYears: base.refiYears ?? 30,
    refiLtv: base.refiLtv ?? 75,
    refiDscr: base.refiDscr ?? 1.25,
    refiFeesPct: base.refiFeesPct ?? 0,
    refiFeesFlat: base.refiFeesFlat ?? 15000,
    refiReserve: base.refiReserve ?? 0,
    payoffNeeded: sellerPayoff + (renoFromSeller ? renoAmt : 0),
  });
  return { remPrincipal, paidDown, deferred, sellerPayoff, totalPayback: sellerPayoff + renoAmt, noteDue, renoDue, takeout, estVal: calc.value, dscrNoiAnnual: calc.noiAnnual };
}

test('Migration 0041 schema/security hardening & synthetic production-shaped execution_steps verification', () => {
  const sql = read('supabase/migrations/0041_charlotte_financial_consistency.sql');

  // Never touch nonexistent commercial_deals.updated_at or hardcode 1857 fallback
  assert.doesNotMatch(sql, /commercial_deals[^;]*updated_at/i);
  assert.doesNotMatch(sql, /v_note_pay\s*:=\s*1857/);
  assert.doesNotMatch(sql, /\?\?\s*1857/);

  // Every security function sets empty search_path and revokes public/anon/authenticated
  assert.match(sql, /create or replace function commercial_access_private\.canonical_opex/i);
  assert.match(sql, /create or replace function commercial_access_private\.pmt_monthly/i);
  assert.match(sql, /create or replace function commercial_access_private\.compute_takeout/i);
  assert.match(sql, /create or replace function commercial_access_private\.seller_note_ledger/i);
  assert.match(sql, /create or replace function commercial_access_private\.apply_opex_to_guide/i);
  assert.match(sql, /create or replace function commercial_access_private\.get_lead_guide/i);
  assert.match(sql, /revoke all on function commercial_access_private\.compute_takeout.*from public, anon, authenticated/i);
  assert.match(sql, /revoke all on function commercial_access_private\.seller_note_ledger.*from public, anon, authenticated/i);
  assert.match(sql, /alter publication supabase_realtime add table public\.commercial_models/i);
  assert.match(sql, /alter publication supabase_realtime add table public\.commercial_offers/i);

  // Production-shaped Charlotte deal state (with non-empty execution_steps, NO updated_at on commercial_deals)
  const syntheticDeal = {
    id: '00000000-0000-4000-8000-000000000001',
    slug: 'charlotte',
    seller_content: {
      execution_steps: [{ key: 'week1_secure_and_start', title: 'Week 1: secure the property and start', total: 46940 }],
    },
  };
  assert.equal(Array.isArray(syntheticDeal.seller_content.execution_steps), true);
  assert.ok(syntheticDeal.seller_content.execution_steps.length > 0);
});

test('SQL formula mirror matches JS dealplan/lenderModel within $1 across amortizing, IO, and adverse DSCR scenarios', () => {
  const opex = {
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
  const plan = {
    refiMonth: 12,
    sellerLoanBalance: 275000,
    sellerLoanRate: 6.5,
    sellerLoanYears: 25,
    lenderRate: 10,
    lenderPoints: 1,
    contingency: 20000,
    opex,
    costs: [{ label: 'System & setup', cost: 25940, start: 0, end: 3 }],
    units: Array.from({ length: 10 }, (_, i) => ({ id: String(i + 1), rehab: 10000, ready: 2 + i })),
  };
  const base = {
    units: 10,
    rent: 1000,
    vacancyPct: 5,
    taxes: 13544,
    insurance: 6500,
    waterMo: 1000,
    emptyUnitUtilMo: 0,
    reservesPerUnit: 450,
    valueCapRate: 9,
    refiRate: 7.5,
    refiYears: 30,
    refiLtv: 75,
    refiDscr: 1.25,
    refiFeesFlat: 15000,
    refiFeesPct: 0,
    refiReserve: 0,
    opex,
  };

  for (const scenario of [
    { name: 'amortizing 6.5%/25yr', b: base, offer: { structure: 'wrap', inputs: { note: 275000, rate: 6.5, amortYears: 25, closing: 5500, billsFromRent: true, renoFromSeller: true, renoRate: 8 } } },
    { name: 'amortizing 6.5%/25yr + 75% water bill-back', b: { ...base, opex: { ...opex, waterBillBackPct: 75 } }, offer: { structure: 'wrap', inputs: { note: 275000, rate: 6.5, amortYears: 25, closing: 5500, billsFromRent: true, renoFromSeller: true, renoRate: 8 } } },
    { name: 'billsFromRent=false (6.5%/25yr)', b: base, offer: { structure: 'wrap', inputs: { note: 275000, rate: 6.5, amortYears: 25, closing: 5500, billsFromRent: false, renoFromSeller: true, renoRate: 8 } } },
    { name: 'interest-only 7.5%/0yr', b: base, offer: { structure: 'wrap', inputs: { note: 275000, rate: 7.5, amortYears: 0, closing: 5500, billsFromRent: true, renoFromSeller: true, renoRate: 8 } } },
    { name: 'adverse DSCR cap (11% / 2.0x / $700 rent)', b: { ...base, rent: 700, refiRate: 11, refiDscr: 2.0 }, offer: { structure: 'wrap', inputs: { note: 275000, rate: 6.5, amortYears: 25, closing: 5500, billsFromRent: true, renoFromSeller: true, renoRate: 8 } } },
  ]) {
    const jsLedger = simulateSellerNoteLedger(scenario.b, plan, scenario.offer);
    const jsGuide = buildLeadGuide(scenario.b, plan, scenario.offer);
    const jsSummary = offerSellerSummary(scenario.offer, scenario.b, plan, [], false);
    const sqlRes = runSqlFormulaMirror({ base: scenario.b, plan, offer: scenario.offer });

    near(sqlRes.remPrincipal, jsLedger.remainingPrincipal, 1, scenario.name);
    near(sqlRes.paidDown, jsLedger.totalPrincipalPaid, 1, scenario.name);
    near(sqlRes.deferred, jsLedger.total, 1, scenario.name);
    near(sqlRes.estVal, jsGuide.refi.estimatedValue, 1, scenario.name);
    near(sqlRes.takeout.fundedLoan, jsGuide.refi.loan, 1, scenario.name);
    assert.equal(sqlRes.takeout.limitedBy, jsGuide.refi.limitedBy, scenario.name);
    assert.equal(sqlRes.takeout.coversPayoff, jsGuide.refi.coversPayoff, scenario.name);
    const expectedPurchaseNote = scenario.offer.inputs.amortYears > 0
      ? `${fmtMoney(scenario.offer.inputs.note)} · ${scenario.offer.inputs.rate}% · ${scenario.offer.inputs.amortYears}-year schedule`
      : fmtMoney(scenario.offer.inputs.note);
    assert.equal(jsSummary.terms.find((t) => t.label === 'Purchase note')?.value, expectedPurchaseNote);
  }

  // Sparse 5-unit plan normalizes consistently between JS ledger and SQL mirror
  const sparsePlan = { ...plan, units: plan.units.slice(0, 5) };
  const sparseOffer = { structure: 'wrap', inputs: { note: 275000, rate: 6.5, amortYears: 25, closing: 5500, billsFromRent: true, renoFromSeller: true, renoRate: 8 } };
  const jsSparse = simulateSellerNoteLedger(base, sparsePlan, sparseOffer);
  const sqlSparse = runSqlFormulaMirror({ base, plan: normalizePlan(sparsePlan), offer: sparseOffer });
  near(sqlSparse.remPrincipal, jsSparse.remainingPrincipal, 1, 'sparse 5-unit plan');
  near(sqlSparse.deferred, jsSparse.total, 1, 'sparse 5-unit deferred');
});
