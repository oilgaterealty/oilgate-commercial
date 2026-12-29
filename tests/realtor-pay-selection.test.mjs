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
import { computeOffMarketMonths, resolveRealtorFee, resolveRealtorLeaseUp } from '../src/acquisitions/lib/realtorFee.js';
import { createRequire } from 'node:module';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { transformSync } from 'esbuild';
import { TEAM_INPUT_MOCKS } from './team-input-mocks.mjs';

const require = createRequire(import.meta.url);
const jsxRuntime = require('react/jsx-runtime');

function loadView(file, mocks) {
  const allMocks = { ...TEAM_INPUT_MOCKS, ...mocks };
  const code = transformSync(read(file), { loader: 'jsx', format: 'cjs', jsx: 'automatic' }).code;
  const mod = { exports: {} };
  const localRequire = (spec) => {
    if (spec === 'react') return React;
    if (spec === 'react/jsx-runtime') return jsxRuntime;
    if (spec in allMocks) return allMocks[spec];
    return { __esModule: true, default: () => null };
  };
  new Function('module', 'exports', 'require', code)(mod, mod.exports, localRequire);
  return mod.exports;
}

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

test('OwnerRealtorPayCard Lock/Unlock button stays enabled when error is set', () => {
  const ownerMod = loadView('src/acquisitions/views/Owner.jsx', {
    '../components/Shell.jsx': {
      Card: ({ children }) => React.createElement('section', null, children),
      CardTitle: ({ children }) => React.createElement('h2', null, children),
      Button: ({ children, ...p }) => React.createElement('button', p, children),
      Field: () => null,
      Empty: () => null,
      InfoTip: () => null,
      JumpNav: () => null,
      OverlayTrigger: ({ children }) => React.createElement('span', null, children),
    },
    '../lib/realtorPaySelection.js': { REALTOR_ACQUISITION_OPTIONS, REALTOR_PAY_OPTIONS },
    '../lib/signinActivity.js': {
      annotateSignins: () => [],
      formatPhoenixDate: (s) => s || '',
      formatPhoenixDateTime: (s) => s || '',
      isTestAccount: () => false,
      resolveMemberSigninStatus: () => '',
      signinActionLabel: () => '',
      signinRoleLabel: () => '',
    },
  });

  const errHtml = renderToStaticMarkup(React.createElement(ownerMod.OwnerRealtorPayCard, {
    selection: { lease_up_option: 'option_1_bonus', locked: false },
    loading: false,
    busy: false,
    error: 'Could not save. Please try again.',
  }));
  const lockBtn = errHtml.match(/<button[^>]*data-owner-realtor-pay-lock[^>]*>/);
  assert.ok(lockBtn, 'expected Lock/Unlock button');
  assert.doesNotMatch(lockBtn[0], /\sdisabled(?:=|\s|>)/, 'Lock/Unlock button must stay enabled on save error');
  assert.match(errHtml, /role="alert"[^>]*>Could not save\. Please try again\.</);

  const busyHtml = renderToStaticMarkup(React.createElement(ownerMod.OwnerRealtorPayCard, {
    selection: { lease_up_option: 'option_1_bonus', locked: false },
    loading: false,
    busy: true,
    error: '',
  }));
  const busyBtn = busyHtml.match(/<button[^>]*data-owner-realtor-pay-lock[^>]*>/);
  assert.match(busyBtn[0], /\sdisabled(?:=|\s|>)/, 'Lock/Unlock button must stay disabled while busy');
});

test('RealtorPayCard acquisition and lease-up option buttons stay enabled when error is set', () => {
  const realtorMod = loadView('src/acquisitions/views/Realtor.jsx', {
    '../components/Shell.jsx': {
      Card: ({ children }) => React.createElement('section', null, children),
      Empty: () => null,
      JumpNav: () => null,
      OverlayTrigger: ({ children }) => React.createElement('span', null, children),
      useSectionScroll: () => ({ activeSection: 'overview', jumpTo: () => {} }),
    },
    '../lib/dealmath.js': { money: (n) => `$${Number(n || 0).toLocaleString('en-US')}` },
    '../lib/realtorFee.js': {
      DEFAULT_TRACKING_SINCE: '2026-04-01',
      computeOffMarketMonths,
      resolveRealtorFee,
      resolveRealtorLeaseUp,
    },
    '../lib/realtorPaySelection.js': {
      REALTOR_ACQUISITION_OPTIONS,
      REALTOR_PAY_OPTIONS,
      canSelectRealtorPay,
    },
    '../lib/signinActivity.js': { formatPhoenixDateTime: (s) => s || '' },
  });

  const html = renderToStaticMarkup(React.createElement(realtorMod.RealtorPayCard, {
    base: { purchasePrice: 275000 },
    dealId: 'deal-1',
    loading: false,
    busy: false,
    selection: { lease_up_option: 'option_1_bonus', acquisition_option: 'option_a_refi', locked: false },
    error: 'Could not save. Please try again.',
  }));

  const acqButtons = html.match(/<button[^>]*data-realtor-acq-option[^>]*>/g) || [];
  const payButtons = html.match(/<button[^>]*data-realtor-pay-option[^>]*>/g) || [];
  assert.equal(acqButtons.length, 2, 'expected 2 acquisition option buttons');
  assert.equal(payButtons.length, 2, 'expected 2 lease-up option buttons');
  for (const btn of [...acqButtons, ...payButtons]) {
    assert.doesNotMatch(btn, /\sdisabled(?:=|\s|>)/, 'pay option buttons must stay enabled when error is set');
  }
  assert.match(html, /role="alert"[^>]*>Could not save\. Please try again\.</);

  const lockedHtml = renderToStaticMarkup(React.createElement(realtorMod.RealtorPayCard, {
    base: { purchasePrice: 275000 },
    dealId: 'deal-1',
    loading: false,
    busy: false,
    selection: { lease_up_option: 'option_1_bonus', acquisition_option: 'option_a_refi', locked: true, locked_at: '2026-12-01T12:00:00Z' },
    error: 'Could not save. Please try again.',
  }));
  const lockedButtons = [
    ...(lockedHtml.match(/<button[^>]*data-realtor-acq-option[^>]*>/g) || []),
    ...(lockedHtml.match(/<button[^>]*data-realtor-pay-option[^>]*>/g) || []),
  ];
  assert.equal(lockedButtons.length, 4);
  for (const btn of lockedButtons) {
    assert.match(btn, /\sdisabled(?:=|\s|>)/, 'locked selection must keep pay option buttons disabled');
  }
});
