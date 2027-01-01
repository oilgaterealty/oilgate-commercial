import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { transformSync } from 'esbuild';
import { buildPrivateFundingOptions, buildLenderPackage, computePrivateReturn, LENDER_LENSES, parseLenderProtections } from '../src/lib/lenderModel.js';
import { BASE_DEFAULTS, evaluate, money, moneyCents, valueSummary } from '../src/lib/dealmath.js';
import { buildLeadGuide } from '../src/lib/dealplan.js';
import { effectiveMarketRange } from '../src/lib/rangeValue.js';
import { TEAM_INPUT_MOCKS } from './team-input-mocks.mjs';

const require = createRequire(import.meta.url);
const jsxRuntime = require('react/jsx-runtime');
const root = fileURLToPath(new URL('../', import.meta.url));
const read = (rel) => readFileSync(join(root, rel), 'utf8');

function loadJsx(rel, mocks = {}, reactOverride = React) {
  mocks = { ...TEAM_INPUT_MOCKS, ...(mocks || {}) };
  const src = read(rel).replace(/import\.meta\.env\.VITE_SITE_KIND/g, '""');
  const { code } = transformSync(src, { loader: rel.endsWith('.jsx') ? 'jsx' : 'js', format: 'cjs', jsx: 'automatic' });
  const mod = { exports: {} };
  const localRequire = (spec) => {
    if (spec === 'react') return reactOverride;
    if (spec === 'react/jsx-runtime') return jsxRuntime;
    if (spec in mocks) return mocks[spec];
    return require(spec);
  };
  new Function('module', 'exports', 'require', code)(mod, mod.exports, localRequire);
  return mod.exports;
}

const SHELL_STUB = {
  Button: ({ children, ...p }) => React.createElement('button', p, children),
  Card: ({ children, className = '', ...p }) => React.createElement('section', { className, ...p }, children),
  CardTitle: ({ children, aside }) => React.createElement('div', null, React.createElement('h2', null, children), aside || null),
  Empty: ({ children }) => React.createElement('p', null, children),
  Field: ({ as: Tag = 'input', ...p }) => React.createElement(Tag, p),
  OverlayTrigger: ({ children }) => React.createElement('span', null, children),
};

test('Seller.jsx and Realtor.jsx remove 8-of-10 vacancy copy and use 9-or-10 vacant + Unit 3 & Unit 10 possible evictions', () => {
  const sellerSrc = read('src/views/Seller.jsx');
  const realtorSrc = read('src/views/Realtor.jsx');

  for (const src of [sellerSrc, realtorSrc]) {
    assert.doesNotMatch(src, /8\s*(vacant|of\s*10|empty|-unit|apartments)/i);
  }
  assert.doesNotMatch(sellerSrc, /Unit\s*3\s*&\s*Unit\s*9\s*transitions|Unit\s*3\s*&\s*Unit\s*9\s*turnover|Unit\s*9\s*moves\s*out/i);
  assert.match(sellerSrc, /9\s*or\s*10\s*vacant/i);
  assert.match(sellerSrc, /9\s*of\s*10\s*or\s*10\s*of\s*10/i);
  assert.match(sellerSrc, /possible\s+evictions\s+in\s+Unit\s*3\s+and\s+Unit\s*10/i);
  assert.match(sellerSrc, /Unit\s*9\s+is\s+the\s+only\s+unit\s+that\s+might\s+possibly\s+produce\s+any\s+rent,\s+which\s+is\s+unknown/i);
  assert.match(realtorSrc, /9–10\s+vacant\s+turned\s+rent-ready/);
});

test('JumpNav renders Alt Offer as a normal pill with gold text that fills blue when picked', () => {
  const { JumpNav } = loadJsx('src/components/Shell.jsx', {
    '../lib/people.js': { buyerTag: () => 'Buyer', sellerTag: () => 'Seller', viewingRole: () => 'seller' },
    '../lib/supabase.js': { supabase: {} },
    '../lib/glossary.js': { GLOSSARY: {}, abbrLines: () => [] },
    './Dictation.jsx': { DictatedField: (p) => React.createElement('input', p) },
    './og-id-install.tsx': { OgIdInstallButton: () => React.createElement('button', { type: 'button' }, 'Install App') },
    './og-id-help.tsx': { OgIdHelpButton: () => React.createElement('button', { type: 'button' }, 'Get Help / Report Issue') },
    '../lib/voice.js': { voiceForRole: () => ({}), translateSellerCopy: (t) => t },
  });

  const html = renderToStaticMarkup(React.createElement(JumpNav, {
    sections: [
      ['offer', 'The Offer', 0],
      ['loan', 'Your Loan', 0],
      ['deal-room', 'Docs +', 2],
      ['seller-financing', 'Alt Offer', 0, 'gold-text'],
    ],
    active: 'offer',
    onJump: () => {},
    base: '#/d/charlotte',
    preview: false,
  }));

  assert.match(html, /data-nav-key="seller-financing"/);
  assert.match(html, /data-nav-variant="gold-text"/);
  assert.match(html, />Alt Offer</);
  assert.doesNotMatch(html, /Alternative:\s*Seller/);
  const goldTag = html.match(/<a[^>]*data-nav-key="seller-financing"[^>]*>/)?.[0] || '';
  const plainTag = html.match(/<a[^>]*data-nav-key="loan"[^>]*>/)?.[0] || '';
  // Same pill shape and border as the other tabs; only the text is gold. No gold ring or outline.
  assert.match(goldTag, /\brounded-full\b/);
  assert.match(goldTag, /\bborder-line\b/);
  assert.match(goldTag, /\btext-amber-600\b/);
  assert.doesNotMatch(goldTag, /border-amber|ring-amber|ring-2|bg-transparent/);
  assert.match(plainTag, /\bborder-line\b/);

  const picked = renderToStaticMarkup(React.createElement(JumpNav, {
    sections: [['offer', 'The Offer', 0], ['seller-financing', 'Alt offer', 0, 'gold-text']],
    active: 'seller-financing', onJump: () => {}, base: '#/d/charlotte', preview: false,
  }));
  const pickedTag = picked.match(/<a[^>]*data-nav-key="seller-financing"[^>]*>/)?.[0] || '';
  // Picked: same blue (ink) fill as every other tab, gold text kept.
  assert.match(pickedTag, /\bbg-ink\b/);
  assert.match(pickedTag, /\btext-amber-300\b/);
  // Tab pills title-case their labels (CSS capitalize) even if a source label is lowercase.
  assert.match(pickedTag, /\bcapitalize\b/);
});

test('ExecutionPlanCard sanitizes legacy Step 2 copy, keeps $2,750 eviction budget on Unit 3, and expands/collapses Step 2', () => {
  const legacyContent = {
    execution_steps: [
      {
        key: 'week1_secure_and_start',
        week: 'Week 1',
        title: 'Secure, start near-ready units & launch laundry',
        budgetKey: 'week1',
        items: [
          { text: 'Cost — Unit 3 cash for keys or court removal', budgetKey: 'eviction' },
          { text: 'Unit 10: confirm tenant status; start removal only if needed', showZero: true, zeroText: 'Cost: $0 unless needed' },
        ],
      },
      {
        key: 'weeks2_3_empty_and_first',
        week: 'Weeks 2-3',
        title: 'First tenant moves in; units 3 and 9 empty',
        detail: 'First tenant moves in Week 2 (Week 3 hard deadline). Unit 9 moves out; Unit 3 removal ($2,750 eviction budget in Week 1) wraps up by Week 3. Unit turnovers counted in the Week 1 ($7,000) & Weeks 2 onward ($67,000) repair budgets.',
      },
      {
        key: 'weeks2_onward_bigger_units',
        week: 'Weeks 2 onward',
        title: 'Bigger units & building systems',
        budgetKey: 'week2Onward',
        items: [{ text: 'Cost — Bigger units', budgetKey: 'biggerUnits' }],
      },
      {
        key: 'as_each_unit_finishes',
        week: 'As each unit finishes',
        title: 'Inspect, lease, collect & update here',
        detail: 'Lease-up cost: $1,000 across listings, showings & inspections per finished unit milestone.',
        budgetKey: 'leaseUp',
      },
    ],
  };

  const stepBudgets = {
    units: 74000,
    nearReadyUnits: 7000,
    biggerUnits: 67000,
    security: 4000,
    laundry: 16390,
    paperwork: 6800,
    eviction: 2750,
    building: 18500,
    leaseUp: 1000,
    contingency: 18500,
    week1: 36940,
    week2Onward: 85500,
    total: 145940,
  };

  const { ExecutionPlanCard } = loadJsx('src/components/LeadOfferCard.jsx', { './Shell.jsx': SHELL_STUB });
  const collapsedHtml = renderToStaticMarkup(React.createElement(ExecutionPlanCard, {
    content: legacyContent,
    stepBudgets: { stepBudgets },
    sellerOnly: true,
    cleanBuyout: true,
  }));

  // All 4 steps have the same accordion button control and start collapsed
  for (const stepKey of ['week1_secure_and_start', 'weeks2_3_empty_and_first', 'weeks2_onward_bigger_units', 'as_each_unit_finishes']) {
    assert.match(collapsedHtml, new RegExp(`aria-expanded="false"[^>]*data-plan-step="${stepKey}"`));
  }
  assert.doesNotMatch(collapsedHtml, /units\s*3\s*and\s*9\s*empty|Unit\s*9\s*moves\s*out/i);
  assert.match(collapsedHtml, /First tenant moves in; possible Unit 3 &amp; Unit 10 evictions/);
  assert.doesNotMatch(collapsedHtml, /9 of 10 or 10 of 10 units sit vacant/);

  // Simulate Step 2 open
  let callIdx = 0;
  const step2OpenReact = {
    ...React,
    useState(init) {
      callIdx += 1;
      if (callIdx === 1) return [{ weeks2_3_empty_and_first: true }, () => {}];
      return [init, () => {}];
    },
  };
  const { ExecutionPlanCard: OpenStep2Card } = loadJsx('src/components/LeadOfferCard.jsx', { './Shell.jsx': SHELL_STUB }, step2OpenReact);
  const openHtml = renderToStaticMarkup(React.createElement(OpenStep2Card, {
    content: legacyContent,
    stepBudgets: { stepBudgets },
    sellerOnly: true,
    cleanBuyout: true,
  }));

  assert.match(openHtml, /aria-expanded="true"[^>]*data-plan-step="weeks2_3_empty_and_first"/);
  assert.match(openHtml, /possible evictions in Unit 3 and Unit 10 after closing/);
  assert.match(openHtml, /\$2,750 Week 1 eviction budget stays on Unit 3/);
  assert.match(openHtml, /9 of 10 or 10 of 10 units sit vacant/);
  assert.doesNotMatch(openHtml, /Unit 9 moves out|units 3 and 9 empty/i);
});

test('buildPrivateFundingOptions produces exactly 3 options and Lender.jsx renders them only on Private lens', async () => {
  const opts = buildPrivateFundingOptions({
    purchase: 275000,
    repairs: 145940,
    closing: 5500,
    privateRate: 8,
    privatePointsPct: 0,
    minParticipation: 20000,
  });
  assert.deepEqual(opts.map((o) => o.key), ['purchase_and_rehab', 'purchase_only', 'rehab_only']);
  assert.equal(opts[0].totalFunds, 275000 + 145940 + 5500);
  assert.equal(opts[1].totalFunds, 275000 + 5500);
  assert.equal(opts[2].totalFunds, 145940);
  assert.equal(opts[0].bridgeNote, '');
  assert.equal(opts[1].bridgeNote, '');
  assert.equal(opts[2].bridgeNote, 'The purchase would be the bridge.');

  const base = { ...BASE_DEFAULTS, units: 10, rent: 1000, purchasePrice: 275000, bridgeClosing: 5500, rehab: 145940, value: 794514 };
  const offer = { id: 'o1', structure: 'wrap', is_lead: true, inputs: { note: 275000, closing: 5500 } };
  const guide = buildLeadGuide(base, { sellerLoanBalance: 275000, units: [], costs: [], contingency: 0 }, offer);

  const noopQuery = {
    select: () => ({
      eq: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: null }) }),
        maybeSingle: async () => ({ data: null }),
        then: () => {},
      }),
    }),
  };
  const LenderMod = loadJsx('src/views/Lender.jsx', {
    '../lib/people.js': { buyerName: () => 'Buyer' },
    '../lib/glossary.js': { GLOSSARY: { IO: { full: 'Interest only' }, ARV: { full: 'ARV' }, DSCR: { full: 'DSCR' }, LTC: { full: 'LTC' } }, abbrLines: () => [] },
    '../lib/supabase.js': { supabase: { from: () => noopQuery, rpc: () => ({ then: () => {} }) } },
    '../lib/dealmath.js': { computeOpex: () => null, evaluate, money, moneyCents, resolveCapRate: () => 9, resolveHoldMonths: () => 12, valueSummary },
    '../lib/lenderModel.js': { buildFallbackRentValue: () => null, buildLenderPackage, computePrivateReturn, LENDER_LENSES, parseLenderProtections },
    '../lib/sharedOfferCompare.js': { buildSharedPlanCompare: () => null },
    '../components/DealSnapshotCard.jsx': { __esModule: true, default: () => null },
    '../lib/rangeValue.js': { effectiveMarketRange },
    '../lib/site.js': { SITE_KIND: '', canAccessCityRecords: () => false },
    '../lib/useDealModel.js': { useDealModel: () => ({ offers: [offer], base, error: '', liveGuide: guide }) },
    '../components/Files.jsx': { useUploads: () => [[], () => {}], FileList: () => null },
    '../components/Photos.jsx': { Cover: () => null, useDealGallery: () => ({ items: [] }) },
    '../components/OverlaySheet.jsx': {
      InPagePanel: () => null,
      DealRoomPanel: ({ children }) => React.createElement('div', null, children),
    },
    '../lib/sheetBadges.js': { useSheetBadges: () => ({ docBadge: 0, msgBadge: 0, markDocsSeen: () => {}, markMsgsSeen: () => {} }) },
    '../components/UnitGallery.jsx': { __esModule: true, default: () => null },
    '../components/CostSummary.jsx': { __esModule: true, default: () => null },
    '../components/OverviewSummaryCards.jsx': { OverviewCollapsibleCard: () => null, OverviewPlanStepsCard: () => null },
    '../components/LeadOfferCard.jsx': { ExecutionPlanCard: () => null },
    '../components/UnitsRentedGuide.jsx': { isUnitsGuide: () => false },
    '../components/RentValue.jsx': { __esModule: true, default: () => null, isRentValue: () => false },
    '../components/Shell.jsx': { ...SHELL_STUB, JumpNav: () => null, useSectionScroll: () => ({ activeSection: 'overview', jumpTo: () => {} }), GlossaryText: ({ text }) => text ?? null },
    '../components/Messages.jsx': { __esModule: true, default: () => null },
    '../lib/visibility.js': { seenBy: () => [] },
    './LenderTerms.jsx': { __esModule: true, default: () => null },
    '../components/ProformaSheetView.jsx': { __esModule: true, default: () => null },
    './CityRecords.jsx': { __esModule: true, default: () => null },
  });

  const privHtml = renderToStaticMarkup(React.createElement(LenderMod.default, {
    deal: { id: 'd1', slug: 'charlotte' },
    me: { uid: 'l1', email: 'lender@example.com' },
    preview: false,
    initialLens: 'private',
    privateProtections: [],
  }));
  assert.equal((privHtml.match(/data-private-option=/g) || []).length, 3);
  assert.match(privHtml, /Purchase \+ rehab/);
  assert.match(privHtml, /Purchase only/);
  assert.match(privHtml, /Rehab only/);
  assert.doesNotMatch(privHtml, /data-private-rehab-bridge-note/);

  const bridgeHtml = renderToStaticMarkup(React.createElement(LenderMod.default, {
    deal: { id: 'd1', slug: 'charlotte' },
    me: { uid: 'l1', email: 'lender@example.com' },
    preview: false,
    initialLens: 'bridge',
    privateProtections: [],
  }));
  assert.doesNotMatch(bridgeHtml, /data-private-option=|data-wb="private-options"/);

  const dscrHtml = renderToStaticMarkup(React.createElement(LenderMod.default, {
    deal: { id: 'd1', slug: 'charlotte' },
    me: { uid: 'l1', email: 'lender@example.com' },
    preview: false,
    initialLens: 'dscr',
    privateProtections: [],
  }));
  assert.doesNotMatch(dscrHtml, /data-private-option=|data-wb="private-options"/);

  // When Rehab only is selected, the short bridge line renders
  const rehabSelectedReact = {
    ...React,
    useState(init) {
      if (init === 'purchase_and_rehab') return ['rehab_only', () => {}];
      return [typeof init === 'function' ? init() : init, () => {}];
    },
  };
  const LenderRehabMod = loadJsx('src/views/Lender.jsx', {
    '../lib/people.js': { buyerName: () => 'Buyer' },
    '../lib/glossary.js': { GLOSSARY: { IO: { full: 'Interest only' }, ARV: { full: 'ARV' }, DSCR: { full: 'DSCR' }, LTC: { full: 'LTC' } }, abbrLines: () => [] },
    '../lib/supabase.js': { supabase: { from: () => noopQuery, rpc: () => ({ then: () => {} }) } },
    '../lib/dealmath.js': { computeOpex: () => null, evaluate, money, moneyCents, resolveCapRate: () => 9, resolveHoldMonths: () => 12, valueSummary },
    '../lib/lenderModel.js': { buildFallbackRentValue: () => null, buildLenderPackage, computePrivateReturn, LENDER_LENSES, parseLenderProtections },
    '../lib/sharedOfferCompare.js': { buildSharedPlanCompare: () => null },
    '../components/DealSnapshotCard.jsx': { __esModule: true, default: () => null },
    '../lib/rangeValue.js': { effectiveMarketRange },
    '../lib/site.js': { SITE_KIND: '', canAccessCityRecords: () => false },
    '../lib/useDealModel.js': { useDealModel: () => ({ offers: [offer], base, error: '', liveGuide: guide }) },
    '../components/Files.jsx': { useUploads: () => [[], () => {}], FileList: () => null },
    '../components/Photos.jsx': { Cover: () => null, useDealGallery: () => ({ items: [] }) },
    '../components/OverlaySheet.jsx': {
      InPagePanel: () => null,
      DealRoomPanel: ({ children }) => React.createElement('div', null, children),
    },
    '../lib/sheetBadges.js': { useSheetBadges: () => ({ docBadge: 0, msgBadge: 0, markDocsSeen: () => {}, markMsgsSeen: () => {} }) },
    '../components/UnitGallery.jsx': { __esModule: true, default: () => null },
    '../components/CostSummary.jsx': { __esModule: true, default: () => null },
    '../components/OverviewSummaryCards.jsx': { OverviewCollapsibleCard: () => null, OverviewPlanStepsCard: () => null },
    '../components/LeadOfferCard.jsx': { ExecutionPlanCard: () => null },
    '../components/UnitsRentedGuide.jsx': { isUnitsGuide: () => false },
    '../components/RentValue.jsx': { __esModule: true, default: () => null, isRentValue: () => false },
    '../components/Shell.jsx': { ...SHELL_STUB, JumpNav: () => null, useSectionScroll: () => ({ activeSection: 'overview', jumpTo: () => {} }), GlossaryText: ({ text }) => text ?? null },
    '../components/Messages.jsx': { __esModule: true, default: () => null },
    '../lib/visibility.js': { seenBy: () => [] },
    './LenderTerms.jsx': { __esModule: true, default: () => null },
    '../components/ProformaSheetView.jsx': { __esModule: true, default: () => null },
    './CityRecords.jsx': { __esModule: true, default: () => null },
  }, rehabSelectedReact);

  const rehabHtml = renderToStaticMarkup(React.createElement(LenderRehabMod.default, {
    deal: { id: 'd1', slug: 'charlotte' },
    me: { uid: 'l1', email: 'lender@example.com' },
    preview: false,
    initialLens: 'private',
    privateProtections: [],
  }));
  assert.match(rehabHtml, /data-private-rehab-bridge-note/);
  assert.match(rehabHtml, /The purchase would be the bridge\./);
  assert.match(rehabHtml, /\$145,940/);
});
