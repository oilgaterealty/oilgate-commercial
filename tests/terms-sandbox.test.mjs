import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runTermsSandbox, parseArvCapPct, signedMoney } from '../src/acquisitions/lib/termsSandbox.js';

const jake = {
  'Draw fee': '$225 per draw', 'Loan term': '12 months', 'Rehab draws': 'In draws (non-Dutch)', 'Interest rate': '10.5%',
  'Processing fee': '$1,299', 'LTC (% of cost)': '90%', 'Deferred interest': 'None', 'Origination points': '1.25 points', 'Prepayment penalty': 'None',
};
const base = { units: 10, rent: 1000, purchasePrice: 400000, rehab: 150000, bridgeClosing: 10000, taxes: 6000, insurance: 4000, value: 600000 };

test('reads an ARV limit from the lender note', () => {
  assert.equal(parseArvCapPct('Up to 75% of ARV. 10% down payment.'), 75);
  assert.equal(parseArvCapPct('70% after-repair value'), 70);
  assert.equal(parseArvCapPct('90% LTC'), null);
});

test('75% ARV cap shrinks the loan and shows the extra cash', () => {
  const r = runTermsSandbox({ base, fields: jake, notes: 'Up to 75% of ARV.' });
  assert.ok(r.cap.applied);
  const loan = r.rows.find((x) => x.key === 'loan');
  assert.ok(Math.abs(loan.theirs - r.cap.capLoan) < 1);
  assert.ok(r.cap.extraCash > 0);
  const cash = r.rows.find((x) => x.key === 'cash');
  assert.equal(cash.good, false);
  assert.deepEqual(r.defaults, []);
});

test('no cap when the limit is above the cost loan', () => {
  const r = runTermsSandbox({ base: { ...base, value: 2000000 }, fields: jake, notes: 'Up to 75% of ARV.' });
  assert.equal(r.cap.applied, false);
});

test('blank lender terms use the owner default and are listed', () => {
  const { 'Interest rate': _r, 'Processing fee': _p, ...rest } = jake;
  const r = runTermsSandbox({ base, fields: rest });
  const labels = r.defaults.map((d) => d.label);
  assert.ok(labels.includes('Interest rate'));
  assert.ok(labels.includes('Processing fee'));
  assert.equal(r.cap, null);
});

test('owner numbers against themselves show no variance', () => {
  const r = runTermsSandbox({ base, fields: {} });
  for (const row of r.rows) assert.equal(row.diff, 0, row.key);
});

test('signed money', () => {
  assert.equal(signedMoney(1200, '/mo'), '+$1,200/mo');
  assert.equal(signedMoney(-350), '−$350');
  assert.equal(signedMoney(0), '$0');
});

test('lender terms never count as waiting', () => {
  const src = readFileSync(new URL('../src/acquisitions/lib/submissions.js', import.meta.url), 'utf8');
  const body = src.match(/export const waitingCount = (.*);/)[1];
  const waitingCount = eval(body);
  assert.equal(waitingCount([{ kind: 'terms', status: 'sent' }, { kind: 'comp', status: 'sent' }]), 1);
});

test('terms card: no Accept or Pass, Ask a question, sandbox only for the owner', () => {
  const src = readFileSync(new URL('../src/acquisitions/components/TeamInput.jsx', import.meta.url), 'utf8');
  assert.match(src, /\{!isTerms && <div className="flex flex-wrap gap-2">/);
  assert.match(src, /Ask \$\{who\} a question/);
  assert.match(src, /\{owner && isTerms && <TermsSandbox/);
  assert.doesNotMatch(src, /supabase\.from\([^)]*\)\.(insert|update|upsert)/);
  const sb = readFileSync(new URL('../src/acquisitions/lib/termsSandbox.js', import.meta.url), 'utf8');
  assert.doesNotMatch(sb, /supabase|fetch\(|localStorage/);
});
