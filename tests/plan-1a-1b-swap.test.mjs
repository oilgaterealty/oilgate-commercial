import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { transformSync } from 'esbuild';
import { BASE_DEFAULTS, buildLeadStory, evaluate, money, valueSummary } from '../src/lib/dealmath.js';
import { listMigrationFiles, stripOuterTransaction } from '../scripts/apply-migrations.mjs';
import { TEAM_INPUT_MOCKS } from './team-input-mocks.mjs';

const require = createRequire(import.meta.url);
const jsxRuntime = require('react/jsx-runtime');
const root = fileURLToPath(new URL('../', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');

function loadJsx(file, mocks) {
  mocks = { ...TEAM_INPUT_MOCKS, ...(mocks || {}) };
  let src = read(file).replace(/import\.meta\.env\.VITE_SITE_KIND/g, '""');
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

const shellMock = {
  Card: ({ children }) => React.createElement('section', null, children),
  CardTitle: ({ children }) => React.createElement('h2', null, children),
  Button: ({ children, ...p }) => React.createElement('button', p, children),
  Badge: ({ children }) => React.createElement('span', null, children),
  Empty: ({ children }) => React.createElement('p', null, children),
  InfoTip: () => null,
  OverlayTrigger: ({ children, className }) => React.createElement('button', { type: 'button', className }, children),
};

test('Offers.jsx places 1A Bridge (lender) loan first (lead) and 1B Seller financing second', () => {
  const src = read('src/views/Offers.jsx');
  const idx1a = src.indexOf('data-owner-offer="1a"');
  const idx1b = src.indexOf('data-owner-offer="1b"');
  assert.ok(idx1a !== -1 && idx1b !== -1, 'both owner offer cards exist');
  assert.ok(idx1a < idx1b, '1A must render before 1B');

  const sec1a = src.slice(idx1a, src.lastIndexOf('</section>', idx1b));
  const sec1b = src.slice(idx1b, src.indexOf('const showEdit ='));

  assert.match(sec1a, />1A</);
  assert.match(sec1a, />Bridge \(lender\) loan</);
  assert.match(sec1a, />Lead offer</);
  assert.match(sec1a, /Edit Bridge \(1A\) numbers/);
  assert.doesNotMatch(sec1a, /Edit Seller financing/);

  assert.match(sec1b, />1B</);
  assert.match(sec1b, />Seller financing</);
  assert.match(sec1b, /Edit Seller financing \(1B\) numbers/);
  assert.doesNotMatch(sec1b, /Bridge \(lender\) loan|Edit Bridge/);
});

test('Offers letterOf/titleOf/OptionCard handle Plan 1A/1B and A:/E: prefixes cleanly', () => {
  const offersMod = loadJsx('src/views/Offers.jsx', {
    '../lib/people.js': { buyerName: () => 'Buyer', possessive: () => "Buyer's" },
    '../components/Dictation.jsx': { DictatedField: (p) => React.createElement(p.as || 'input', p) },
    '../lib/supabase.js': { supabase: {} },
    '../lib/useDealModel.js': { useDealModel: () => ({}) },
    '../components/Switches.jsx': { __esModule: true, default: () => null, SendWhatIf: () => null },
    '../components/OperatingBreakdown.jsx': { __esModule: true, default: () => null },
    '../components/CostSummary.jsx': { __esModule: true, default: () => null },
    '../components/LeadOfferCard.jsx': { ExecutionPlanCard: () => null },
    '../components/OwnerNumbersPanel.jsx': { __esModule: true, default: () => null },
    '../components/SharedPlanCards.jsx': { __esModule: true, default: () => null },
    '../components/DealSnapshotCard.jsx': { __esModule: true, default: () => null },
    '../components/UnitsRentedGuide.jsx': { __esModule: true, default: () => null, isUnitsGuide: () => false },
    '../lib/dealmath.js': { BASE_DEFAULTS, BASE_FIELDS: [], DEFAULT_LAUNDRY: {}, STRUCTURES: {}, buildLeadStory, applyGuideRefi: (s) => s, sharedRefiStory: (s) => s, evaluate, grade: () => 'none', money, normalizeLaundry: (x) => x, pct: (v) => `${v}%`, syncOpexOverride: (b) => b, validateFieldValue: () => ({ valid: true }), valueSummary },
    '../lib/sharedOfferCompare.js': { buildSharedPlanCompare: () => null },
    '../components/Shell.jsx': shellMock,
    '../lib/plain.js': { plain: () => ({ glance: '', lines: [], risk: '' }) },
    '../lib/occupancy.js': { breakEvenCount: () => '6 of 10' },
    '../lib/site.js': { SITE_KIND: '', canAccessDealPlan: () => true },
    '../lib/v63.js': { chosenComps: (c) => c || [] },
    '../lib/format.js': { stepFor: () => 25 },
  });

  assert.equal(offersMod.letterOf({ name: '1A: Seller financing' }, 0), '1A');
  assert.equal(offersMod.titleOf({ name: '1A: Seller financing' }), 'Seller financing');
  assert.equal(offersMod.letterOf({ name: 'Plan 1A: Seller financing' }, 0), '1A');
  assert.equal(offersMod.titleOf({ name: 'Plan 1A: Seller financing' }), 'Seller financing');
  assert.equal(offersMod.letterOf({ name: '1B: Bridge (lender) loan' }, 1), '1B');
  assert.equal(offersMod.titleOf({ name: '1B: Bridge (lender) loan' }), 'Bridge (lender) loan');
  assert.equal(offersMod.letterOf({ name: 'A: Lease option' }, 0), 'A');
  assert.equal(offersMod.titleOf({ name: 'A: Lease option' }), 'Lease option');
  assert.equal(offersMod.letterOf({ name: 'E: Seller funds part of the rehab, buyout at refi' }, 4), 'E');

  const leadOffer = { id: 'o1a', name: '1A: Seller financing', structure: 'wrap', is_lead: true, inputs: { note: 250000, rate: 6.5 } };
  const story = buildLeadStory(leadOffer.structure, evaluate(leadOffer.structure, leadOffer.inputs, BASE_DEFAULTS), { base: BASE_DEFAULTS });
  const cardHtml = renderToStaticMarkup(React.createElement(offersMod.OptionCard, { o: leadOffer, i: 0, story, shared: true }));
  assert.match(cardHtml, />1A</);
  assert.match(cardHtml, />Lead offer</);
  assert.match(cardHtml, />Seller financing</);
});

test('Dashboard Deal at a glance shows 1A Bridge before 1B Seller financing with Cash out at refi and no subtext', () => {
  const dash = read('src/views/Dashboard.jsx');
  const glance = dash.slice(dash.indexOf('Deal at a glance'));
  const idx1a = glance.indexOf('1A Bridge');
  const idx1b = glance.indexOf('1B Seller financing');
  assert.match(glance, /Cash out at refi/);
  assert.match(glance, /data-glance-plan-order/);
  assert.ok(idx1a !== -1 && idx1b !== -1 && idx1a < idx1b, '1A Bridge must precede 1B Seller financing in Deal at a glance');
  assert.doesNotMatch(dash, /<Tile\b[^>]*\bsub=/);
});

test('Lender.jsx and dealplan.js label the Bridge loan plan as Plan 1A (no stale 1B)', () => {
  const lender = read('src/views/Lender.jsx');
  assert.match(lender, /data-plan="1a"/);
  assert.match(lender, /Plan 1A ·/);
  assert.doesNotMatch(lender, /data-plan="1b"/);

  const dealplan = read('src/lib/dealplan.js');
  assert.doesNotMatch(dealplan, /Plan 1B/);
  assert.match(dealplan, /Plan 1A bridge rate/);
});

test('Realtor.jsx strips 1A/1B/Plan 1A prefixes and prefers is_lead offer', () => {
  const realtor = read('src/views/Realtor.jsx');
  assert.match(realtor, /1\[AB\]\|\[A-Z\]/);
  assert.match(realtor, /\(model\.offers \|\| \[\]\)\.find\(\(o\) => o\.is_lead\)/);
});

test('Seller view remains strictly isolated to seller financing only (no bridge, 1B, lender, or comparison)', () => {
  for (const f of ['src/views/Seller.jsx', 'src/components/SellerOffer.jsx', 'src/components/LeadOfferCard.jsx']) {
    const src = read(f);
    assert.doesNotMatch(src, /bridge|Plan 1B|\b1B\b|lenderModel|dealplan|commercial_offers|OptionTable|Compare/i, `${f} must stay isolated from bridge/comparison`);
  }
});

test('Migration 0043 updates stored Charlotte offer labels/order without modifying numbers or terms', () => {
  const sql = read('supabase/migrations/0043_plan_1a_seller_financing_1b_bridge.sql');
  assert.match(sql, /'1A: Seller financing'/);
  assert.match(sql, /'1B: Bridge \(lender\) loan'/);
  assert.match(sql, /sort\s*=\s*1/);
  assert.match(sql, /sort\s*=\s*2/);
  assert.match(sql, /is_lead\s*=\s*true/);
  assert.doesNotMatch(sql, /\bset\b[^;]*\b(inputs|seller_summary)\b/i);
  assert.doesNotMatch(sql, /update\s+public\.commercial_(models|settings)/i);

  const unwrapped = stripOuterTransaction(sql);
  assert.ok(!/^begin\s*;/i.test(unwrapped), 'outer begin stripped cleanly');
  const files = listMigrationFiles(join(root, 'supabase', 'migrations'));
  assert.ok(files.some((f) => f.filename === '0043_plan_1a_seller_financing_1b_bridge.sql'));
});

test('Migration 0050 promotes 1A Bridge as lead, hides 1B Seller financing from non-owners, and syncs Master Page price', () => {
  const sql = read('supabase/migrations/0050_charlotte_master_1a_bridge_1b_seller.sql');
  assert.match(sql, /'1A: Bridge \(lender\) loan'/);
  assert.match(sql, /'1B: Seller financing'/);
  assert.match(sql, /'cleanBuyoutPrice'/);
  assert.match(sql, /r not in \('owner','lender','reviewer','realtor'\)/);
  const unwrapped = stripOuterTransaction(sql);
  assert.ok(!/^begin\s*;/i.test(unwrapped), 'outer begin stripped cleanly');
  const files = listMigrationFiles(join(root, 'supabase', 'migrations'));
  assert.ok(files.some((f) => f.filename === '0050_charlotte_master_1a_bridge_1b_seller.sql'));
});
