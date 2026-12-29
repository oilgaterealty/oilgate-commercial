import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateLoanForm, cleanMoneyInput, cleanPercentInput, shownLoanValue, LOAN_FIELDS } from '../src/acquisitions/lib/loanFields.js';
import { applySellerLoan, sellerAsIsNow, normalizePlan } from '../src/acquisitions/lib/dealplan.js';
import { blockedNumberKey } from '../src/acquisitions/lib/numberInputGuard.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('loan boxes: dollars, a name, a percent from 0 to 20, and a real date', () => {
  assert.deepEqual(LOAN_FIELDS.map((f) => f.kind), ['money', 'text', 'money', 'percent', 'date']);
  assert.equal(cleanMoneyInput('$248,5a00.999'), '248,500.99');
  assert.equal(cleanMoneyInput('abc'), '');
  assert.equal(cleanPercentInput('7.25%x'), '7.25');
  assert.equal(cleanPercentInput('123'), '12');
  const ok = validateLoanForm({ balance: '248,500', lender: 'Fahey Bank', payment: '1,950.50', rate: '7.25', maturity: '2031-06-01' });
  assert.deepEqual(ok.errors, {});
  assert.deepEqual(ok.values, { balance: 248500, lender: 'Fahey Bank', payment: 1950.5, rate: 7.25, maturity: '2031-06-01' });
  const bad = validateLoanForm({ balance: 'lots', lender: '12345', payment: '-5', rate: '25', maturity: 'next year' });
  assert.deepEqual(Object.keys(bad.errors).sort(), ['balance', 'lender', 'maturity', 'payment', 'rate']);
  assert.equal(shownLoanValue('rate', 7.25), '7.25%');
  assert.equal(shownLoanValue('maturity', '2031-06-01'), 'June 1, 2031');
});

test('the seller loan overrides the plan estimate; price sync leaves it alone', () => {
  const plan = normalizePlan({ sellerLoanBalance: 275000, sellerLoanRate: 8, sellerLoanYears: 25 });
  const next = normalizePlan(applySellerLoan(plan, { balance: 248500, payment: 1950.5, rate: 7.25, lender: 'Fahey Bank', maturity: '2031-06-01', source: 'seller' }));
  assert.equal(next.sellerLoanBalance, 248500);
  assert.equal(next.sellerLoanPaymentMo, 1950.5);
  assert.equal(next.sellerLoanRate, 7.25);
  assert.equal(next.sellerLoanLender, 'Fahey Bank');
  assert.equal(next.sellerLoanDue, '2031-06-01');
  assert.equal(next.sellerLoanSource, 'seller');
  assert.equal(applySellerLoan(plan, { rate: 'x' }), plan);
  assert.equal(applySellerLoan(plan, { rate: 35 }), plan);
  const store = read('src/acquisitions/lib/dealStore.js');
  assert.match(store, /from\('commercial_seller_loans'\)\.select\('details'\)/);
  assert.match(store, /lib\.applySellerLoan\(rawPlan, loanDetails\)/);
  assert.match(store, /entry\.plan\.sellerLoanSource !== 'seller'/);
});

test('monthly loss uses his real payment and says so', () => {
  const base = { units: 10, rent: 1000, valueCapRate: 9, opex: { taxesAnnual: 13544, insuranceAnnual: 6500, commonAreaUtilitiesAnnual: 1800, snowLawnAnnual: 3000, rentalRegPerUnitAnnual: 15, waterSewerTrashAnnual: 12000, vacancyPct: 5, repairsMaintPct: 8, reservesPerUnitAnnual: 450 } };
  const r = sellerAsIsNow(base, { sellerLoanBalance: 248500, sellerLoanRate: 7.25, sellerLoanYears: 25, sellerLoanPaymentMo: 1950, sellerLoanLender: 'Fahey Bank', sellerLoanSource: 'seller' });
  assert.equal(r.loanMo, 1950);
  assert.equal(r.lossLines[0], 'Fahey Bank loan payment: $1,950/mo');
  assert.ok(r.lossLines.includes('Loan payment is from your own loan details.'));
  assert.equal(r.monthlyLoss, Math.round(1950 + (24994 + 12000) / 12));
});

test('seller page applies his saved payment at once; RPC validates server-side', () => {
  const seller = read('src/acquisitions/views/Seller.jsx');
  assert.match(seller, /export function withRealLoanPayment\(now, loan\)/);
  assert.match(seller, /withRealLoanPayment\(safeAsIsNow\(asIsNow\), sellerLoan\)/);
  const sql = read('supabase/migrations/0056_seller_loan_truth.sql');
  assert.match(sql, /r not in \('seller', 'owner'\)/);
  assert.match(sql, /p_rate < 0 or p_rate > 20/);
  assert.match(sql, /p_due date/);
  assert.match(sql, /'loanMo', case when jsonb_typeof\(v_summary->'asIsNow'->'loanMo'\) = 'number'/);
  const lp = read('src/acquisitions/components/LoanPosition.jsx');
  assert.match(lp, /rpc\('commercial_seller_save_loan'/);
  assert.match(lp, /type="date"/);
  assert.match(lp, /inputMode="decimal"/);
});

test('number boxes everywhere refuse letters and stray signs', () => {
  assert.equal(blockedNumberKey('e', 0), true);
  assert.equal(blockedNumberKey('E', NaN), true);
  assert.equal(blockedNumberKey('+', 0), true);
  assert.equal(blockedNumberKey('-', 0), true);
  assert.equal(blockedNumberKey('-', -10), false);
  assert.equal(blockedNumberKey('5', 0), false);
  assert.match(read('src/main.jsx'), /installNumberInputGuard\(\);/);
});
