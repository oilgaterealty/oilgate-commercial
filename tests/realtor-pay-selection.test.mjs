import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { REALTOR_PAY_OPTIONS, REALTOR_PAY_TABLE, canSelectRealtorPay, saveRealtorPay, setRealtorPayLock } from '../src/acquisitions/lib/realtorPaySelection.js';
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('lease-up choices have fixed Charlotte terms and combined totals', () => {
  assert.deepEqual(REALTOR_PAY_OPTIONS.map((o) => [o.id, o.perUnit, o.total, o.combined]), [['option_1_bonus', 600, 6000, 16000], ['option_2_split', 500, 5000, 15000]]);
  assert.match(REALTOR_PAY_OPTIONS[0].terms, /all 10 units.*within 3 months/);
  assert.match(REALTOR_PAY_OPTIONS[1].terms, /90-day free re-lease/);
});
test('selection requires a writable loaded unlocked deal', () => {
  const state = { dealId: 'deal' };
  assert.equal(canSelectRealtorPay(state), true);
  for (const guard of [{ preview: true }, { loading: true }, { busy: true }, { selection: { locked: true } }, { dealId: null }]) assert.equal(canSelectRealtorPay({ ...state, ...guard }), false);
});
test('save stamps selector identity and lock updates preserve selection columns', async () => {
  let payload;
  const client = { from(table) { assert.equal(table, REALTOR_PAY_TABLE); return { upsert(row, opts) { payload = row; assert.equal(opts.onConflict, 'deal_id'); return { select: () => ({ single: async () => ({ data: row }) }) }; } }; } };
  await saveRealtorPay(client, 'deal', 'option_1_bonus', { email: 'realtor@fixture.invalid', name: 'Alexis' });
  assert.equal(payload.selected_by_name, 'Alexis');
  assert.equal(payload.lease_up_option, 'option_1_bonus');
  assert.ok(Date.parse(payload.selected_at));
  await assert.rejects(saveRealtorPay(client, 'deal', 'option_2_split', {}, { locked: true }));
  await assert.rejects(saveRealtorPay(client, 'deal', 'invalid', {}));
  await setRealtorPayLock(client, 'deal', true, { email: 'owner@fixture.invalid' });
  assert.equal(payload.locked, true);
  assert.equal(payload.locked_by_email, 'owner@fixture.invalid');
  assert.ok(!('lease_up_option' in payload));
  await setRealtorPayLock(client, 'deal', false, {});
  assert.equal(payload.locked_at, null);
  assert.equal(payload.locked_by_email, null);
});
test('0049 RLS filters old locked rows and forbids Realtors setting lock metadata', () => {
  const sql = read('supabase/migrations/0049_charlotte_realtor_pay_selection.sql');
  assert.match(sql, /enable row level security/);
  const update = sql.split('create policy realtor_pay_realtor_update')[1].split('create policy realtor_pay_owner_all')[0];
  assert.match(update, /using \(public.commercial_member_role\(deal_id\) = 'realtor' and locked = false\)/);
  assert.match(update, /with check .*locked = false and locked_by_email is null and locked_at is null/);
  assert.match(sql, /realtor_pay_owner_all[\s\S]*commercial_is_owner\(\)/);
  assert.doesNotMatch(sql, /'seller'|grant.*to anon/i);
  assert.match(sql, /grant select, insert, update .* to authenticated/);
});
test('Seller never imports private pay modules and bundle guard covers all identifiers', () => {
  assert.doesNotMatch(read('src/acquisitions/views/Seller.jsx'), /realtorPaySelection|RealtorPayCard|lease_up_option/);
  for (const word of ['commercial_realtor_pay_selections', 'realtorPaySelection', 'lease_up_option', 'option_1_bonus', 'option_2_split']) assert.ok(read('scripts/check-realtor-bundles.mjs').includes(word));
  assert.match(read('src/acquisitions/views/Owner.jsx'), /data-owner-realtor-pay-lock/);
  assert.match(read('src/acquisitions/views/Owner.jsx'), /formatPhoenixDateTime\(selection.selected_at\)/);
});

import { REALTOR_ACQUISITION_OPTIONS, saveRealtorAcquisitionPay } from '../src/acquisitions/lib/realtorPaySelection.js';
import { computeOffMarketMonths } from '../src/acquisitions/lib/realtorFee.js';

test('acquisition Option A ($10,000 refi) and Option B ($8,250 closing) persist under Owner lock and auto-increment off-market months from 2026-04-01', async () => {
  assert.deepEqual(REALTOR_ACQUISITION_OPTIONS.map((o) => [o.id, o.timing, o.amount]), [
    ['option_a_refi', 'refi', 10000],
    ['option_b_closing', 'closing', 8250],
  ]);
  let payload;
  const client = { from(table) { assert.equal(table, REALTOR_PAY_TABLE); return { upsert(row, opts) { payload = row; assert.equal(opts.onConflict, 'deal_id'); return { select: () => ({ single: async () => ({ data: row }) }) }; } }; } };
  await saveRealtorAcquisitionPay(client, 'deal', 'option_b_closing', { email: 'realtor@fixture.invalid', name: 'Alexis' });
  assert.equal(payload.acquisition_option, 'option_b_closing');
  assert.equal(payload.selected_by_name, 'Alexis');
  await assert.rejects(saveRealtorAcquisitionPay(client, 'deal', 'option_a_refi', {}, { locked: true }));
  await assert.rejects(saveRealtorAcquisitionPay(client, 'deal', 'invalid', {}));

  assert.equal(computeOffMarketMonths('2026-04-01', new Date('2026-11-30T20:00:00Z')), 8);
  assert.equal(computeOffMarketMonths('2026-04-01', new Date('2026-12-01T15:00:00Z')), 9);
  assert.equal(computeOffMarketMonths('2026-04-01', new Date('2027-04-01T15:00:00Z')), 13);

  const sql0051 = read('supabase/migrations/0051_charlotte_master_bridge_realtor_seller_sync.sql');
  assert.match(sql0051, /add column if not exists acquisition_option/);
  assert.match(sql0051, /build_wrap_seller_summary/);
  assert.doesNotMatch(sql0051, /'seller'\s*\)\s*;\s*grant|\bto anon\b/i);
  for (const word of ['REALTOR_ACQUISITION_OPTIONS', 'acquisition_option', 'option_a_refi', 'option_b_closing']) {
    assert.ok(read('scripts/check-realtor-bundles.mjs').includes(word), 'bundle check includes ' + word);
  }
});
