import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLenderPackage } from '../src/acquisitions/lib/lenderModel.js';

test('bridge loan term can be longer than the refi month without adding interest', () => {
  const base = { purchasePrice: 275000, rehab: 145940, rent: 900, units: 10, holdMonths: 18, bridgeTermMonths: 18, bridgeRate: 10 };
  const short = buildLenderPackage({ base });
  const long = buildLenderPackage({ base: { ...base, bridgeLoanTermMonths: 24 } });
  assert.equal(long.termMonths, 18);
  assert.equal(long.loanTermMonths, 24);
  assert.equal(short.loanTermMonths, 18);
  assert.equal(long.totalInterest ?? long.paidInterest, short.totalInterest ?? short.paidInterest);
  const row = long.bridgeTermsRows.find((r) => r.key === 'termAndExtension');
  assert.match(row.overlay.join(' '), /24-month bridge term, refinance planned at month 18/);
});
