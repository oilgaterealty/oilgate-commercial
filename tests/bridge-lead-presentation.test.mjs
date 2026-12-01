import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('Seller.jsx presents Clean Buyout upfront, Buyer-paid 3% commission, collapsed Alternative: Seller Financing toggle, and zero forbidden leaks', () => {
  const src = readFileSync('src/views/Seller.jsx', 'utf8');
  assert.match(src, /The offer: Clean Buyout/);
  assert.match(src, /Buyer covers the 3% realtor commission — you pay \$0/);
  assert.match(src, /Alternative: Seller Financing/);
  assert.match(src, /data-alt-seller-financing-toggle/);
  assert.match(src, /\['seller-financing', 'Alternative: Seller Financing', 0, 'gold-ring'\]/);
  assert.doesNotMatch(src, /\bbridge\b|Plan 1B|\b1B\b|\byour pay\b|realtorFee|buyer agent fee/i);
});

test('Realtor, Reviewer, Offers (!owner), and Lender hide Seller Financing via bridgeOnly / Plan 1A, and RealtorPayCard shows Buyer-paid commission badge', () => {
  const realtor = readFileSync('src/views/Realtor.jsx', 'utf8');
  const reviewer = readFileSync('src/views/Reviewer.jsx', 'utf8');
  const offers = readFileSync('src/views/Offers.jsx', 'utf8');
  const lender = readFileSync('src/views/Lender.jsx', 'utf8');
  assert.match(realtor, /data-realtor-commission-callout/);
  assert.match(realtor, /Buyer covers your commission · Seller pays \$0/);
  assert.match(realtor, /<OverviewCompareCard[^>]*bridgeOnly/);
  assert.match(realtor, /<DealSnapshotCard[^>]*bridgeOnly/);
  assert.match(realtor, /<SharedPlanCards[^>]*bridgeOnly/);
  assert.match(realtor, /hideSellerFinancing/);
  assert.match(reviewer, /<OverviewCompareCard[^>]*bridgeOnly/);
  assert.match(offers, /<DealSnapshotCard snapshot=\{sharedCompare\.snapshot\} bridgeOnly \/>/);
  assert.match(offers, /<SharedPlanCards compare=\{sharedCompare\} bridgeOnly \/>/);
  assert.match(lender, /Plan 1A · \{pkg\.ltcPct\}% LTC/);
});
