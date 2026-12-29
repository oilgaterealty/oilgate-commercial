import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { transformSync } from 'esbuild';

import * as legacyDeal from '../src/acquisitions/lib/legacyDeal.js';
import { isLegacyDeal, LEGACY_DEAL_SLUG, normalizeDealSlug } from '../src/acquisitions/lib/legacyDeal.js';
import { resolveRealtorLeaseUp } from '../src/acquisitions/lib/realtorFee.js';
import { sellerAsIsNow } from '../src/acquisitions/lib/dealplan.js';
import { buildDealInputsRows, buildProformaSheetData, rentCompBenchmarks } from '../src/acquisitions/lib/proformaSheet.js';
import { buildProformaTables } from '../src/acquisitions/lib/proformaTables.js';
import { money } from '../src/acquisitions/lib/dealmath.js';
import { TEAM_INPUT_MOCKS } from './team-input-mocks.mjs';

const require = createRequire(import.meta.url);
const jsxRuntime = require('react/jsx-runtime');
const root = fileURLToPath(new URL('../', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');

function loadModule(file, mocks = {}, loader = 'jsx') {
  const allMocks = { ...TEAM_INPUT_MOCKS, ...mocks };
  const src = read(file)
    .replace(/import\.meta\.env\.VITE_SITE_KIND/g, '""')
    .replace(/import\(['"]\.\/dealplan\.js['"]\)/g, "import('../src/acquisitions/lib/dealplan.js')");
  const code = transformSync(src, { loader, format: 'cjs', jsx: 'automatic' }).code;
  const mod = { exports: {} };
  const localRequire = (spec) => {
    if (spec in allMocks) return allMocks[spec];
    if (spec === 'react') return React;
    if (spec === 'react/jsx-runtime') return jsxRuntime;
    return require(spec);
  };
  new Function('module', 'exports', 'require', code)(mod, mod.exports, localRequire);
  return mod.exports;
}

const SHELL_STUB = {
  Card: ({ children, ...p }) => React.createElement('section', p, children),
  CardTitle: ({ children, aside }) => React.createElement('div', null, React.createElement('h2', null, children), aside || null),
  Button: ({ children, kind: _k, ...p }) => React.createElement('button', p, children),
  Empty: ({ children }) => React.createElement('p', null, children),
  OverlayTrigger: ({ children }) => React.createElement('span', null, children),
  GlossaryText: ({ text }) => text ?? null,
  Field: (p) => React.createElement('input', p),
  InfoTip: () => null,
  JumpNav: () => null,
  useSectionScroll: () => ({ activeSection: 'offer', jumpTo: () => {} }),
};

const SAMPLE_DEAL = {
  id: 'deal-sample-maple-6',
  slug: 'sample-maple-6',
  title: '100 Maple Ave',
  address: '100 Maple Ave, Sampletown',
  units: 6,
  lenderName: 'Sample Credit Union',
  purchasePrice: 410000,
};

const LEGACY_DEAL = {
  id: 'deal-legacy-guard',
  slug: LEGACY_DEAL_SLUG,
};

const SAMPLE_OPEX = {
  vacancyPct: 5,
  taxesAnnual: 9600,
  insuranceAnnual: 4200,
  waterSewerTrashAnnual: 4800,
  commonAreaUtilitiesAnnual: 1200,
  wifiAnnual: 0,
  camerasAnnual: 0,
  mgmtHelpAnnual: 0,
  repairsMaintPct: 8,
  reservesPerUnitAnnual: 400,
  snowLawnAnnual: 1800,
  rentalRegPerUnitAnnual: 25,
  pestControlAnnual: 600,
  turnoverAnnual: 900,
  legalAccountingAnnual: 600,
  wifiRentAddPerUnit: 0,
  waterBillBackPct: 0,
  capRate: 8.5,
};

const SAMPLE_BASE = {
  units: 6,
  strUnits: 1,
  rent: 1150,
  purchasePrice: 410000,
  ourOffer: 410000,
  valueCapRate: 8.5,
  refiRate: 7.25,
  refiYears: 30,
  refiLtv: 75,
  refiDscr: 1.25,
  refiFeesFlat: 10000,
  realtorFeeAmount: 10000,
  opex: SAMPLE_OPEX,
};

test('isLegacyDeal helper matches only the legacy deal slug', () => {
  assert.equal(normalizeDealSlug(SAMPLE_DEAL), 'sample-maple-6');
  assert.equal(isLegacyDeal(SAMPLE_DEAL), false);
  assert.equal(isLegacyDeal('sample-maple-6'), false);
  assert.equal(isLegacyDeal(null), false);
  assert.equal(isLegacyDeal(undefined), false);
  assert.equal(isLegacyDeal(''), false);
  assert.equal(isLegacyDeal({}), false);
  assert.equal(isLegacyDeal(LEGACY_DEAL), true);
  assert.equal(isLegacyDeal(LEGACY_DEAL_SLUG), true);
  assert.equal(isLegacyDeal(`  ${LEGACY_DEAL_SLUG.toUpperCase()}  `), true);
});

test('1. dealStore, useDealModel, and realtorFee preserve non-legacy unit counts without forcing 10', async () => {
  const fakeSupabase = {
    from: (table) => ({
      select: () => ({
        eq: () => ({
          order: async () => ({ data: [], error: null }),
          maybeSingle: async () => ({
            data: table === 'commercial_models' ? { base: { units: 6, strUnits: 1, rent: 1150, purchasePrice: 410000 } } : null,
            error: null,
          }),
          then: (cb) => Promise.resolve({ data: [], error: null }).then(cb),
        }),
      }),
      upsert: async () => ({ error: null }),
      update: () => ({ eq: async () => ({ error: null }) }),
    }),
    rpc: async () => ({ data: [], error: null }),
  };

  const dealStore = loadModule('src/acquisitions/lib/dealStore.js', {
    './supabase.js': { supabase: fakeSupabase },
    './legacyDeal.js': legacyDeal,
  }, 'js');
  dealStore.resetDealStore();

  const loaded = await dealStore.loadDealStore(SAMPLE_DEAL, { owner: true, client: fakeSupabase });
  assert.equal(loaded.base.units, 6);
  assert.equal(loaded.base.strUnits, 1);

  const updated = dealStore.updateDealBase(
    SAMPLE_DEAL,
    (prev) => ({ ...prev, rent: 1200 }),
    { owner: true, persist: false, client: fakeSupabase },
  );
  assert.equal(updated.base.units, 6);
  assert.equal(updated.base.strUnits, 1);
  assert.equal(updated.base.rent, 1200);

  // useDealModel local what-if preserves units: 6 on non-legacy deals
  let localState = null;
  const reactStub = {
    useState: (init) => {
      if (localState === null) localState = typeof init === 'function' ? init() : init;
      return [localState, (next) => { localState = typeof next === 'function' ? next(localState) : next; }];
    },
    useEffect: () => {},
    useSyncExternalStore: (_sub, getSnap) => getSnap(),
  };
  const useDealModelMod = loadModule('src/acquisitions/lib/useDealModel.js', {
    react: reactStub,
    './supabase.js': { supabase: fakeSupabase },
    './dealStore.js': dealStore,
    './legacyDeal.js': legacyDeal,
  }, 'js');
  const hook = useDealModelMod.useDealModel(SAMPLE_DEAL, { owner: false });
  assert.equal(hook.base.units, 6);
  hook.setBase({ ...hook.base, rent: 1250 });
  assert.equal(localState.base.units, 6);
  assert.equal(localState.base.strUnits, 1);

  // realtorFee lease-up uses deal unit count without clamping to 10
  const lease6 = resolveRealtorLeaseUp({ rent: 1150, units: 6 });
  assert.equal(lease6.units, 6);
  assert.equal(lease6.standardMax, lease6.standardPerUnit * 6);
  assert.equal(lease6.bonusMax, lease6.bonusPerUnit * 6);

  const lease16 = resolveRealtorLeaseUp({ rent: 1000, units: 16 });
  assert.equal(lease16.units, 16);
  assert.equal(lease16.standardMax, 8000);
  assert.equal(lease16.bonusMax, 9600);
});

test('2. OwnerRealtorPayCard renders neutral fallback when name and email are empty', async () => {
  const noop = () => null;
  const ownerMod = loadModule('src/acquisitions/views/Owner.jsx', {
    '../lib/people.js': { setDealNames: () => {} },
    './Walkthrough.jsx': { __esModule: true, default: noop },
    './Tenants.jsx': { __esModule: true, default: noop },
    './Comps.jsx': { __esModule: true, default: noop },
    '../components/UnitGallery.jsx': { __esModule: true, default: noop },
    './LenderTerms.jsx': { LenderBoard: noop },
    '../lib/supabase.js': { supabase: {} },
    '../lib/format.js': await import('../src/acquisitions/lib/format.js'),
    '../lib/signinActivity.js': await import('../src/acquisitions/lib/signinActivity.js'),
    '../lib/site.js': { SITE_KIND: 'owner', canAccessCityRecords: () => false, memberPageUrl: () => '', openViewerUrl: () => '', roleLinkUrl: () => '' },
    '../lib/lenderLens.js': { LENDER_LENS_LABELS: {}, LENDER_LENS_OPTIONS: [], normalizeLenderLens: () => '', appendLensToHash: () => '' },
    '../lib/openViewer.js': { summarizeOpenViews: () => ({}) },
    '../host.js': {
      useAcquisitionsHost: () => ({ siteKind: 'owner', canAccessCityRecords: () => false, memberPageUrl: () => '', openViewerUrl: () => '', roleLinkUrl: () => '', enableAccessRequests: () => false }),
      summarizeOpenViews: () => ({}),
    },
    '../components/Shell.jsx': SHELL_STUB,
    '../components/OverlaySheet.jsx': { DealRoomPanel: noop, InPagePanel: noop },
    '../lib/sheetBadges.js': { useSheetBadges: () => ({ docBadge: 0, msgBadge: 0, markDocsSeen: () => {}, markMsgsSeen: () => {} }) },
    '../components/Messages.jsx': { __esModule: true, default: noop },
    '../components/Files.jsx': { __esModule: true, default: noop, useUploads: () => [[], () => {}] },
    '../components/Photos.jsx': { __esModule: true, default: noop },
    './Offers.jsx': { __esModule: true, default: noop },
    '../components/Pulse.jsx': { AlertsCard: noop },
    './Dashboard.jsx': { __esModule: true, default: noop },
    '../components/LoanPosition.jsx': { __esModule: true, default: noop },
    '../components/OwnerRentValue.jsx': { __esModule: true, default: noop },
    '../components/AccessRequests.jsx': { __esModule: true, default: noop },
    '../components/Activity.jsx': { __esModule: true, default: noop },
    '../components/ProformaSheetView.jsx': { __esModule: true, default: noop },
    '../lib/realtorPaySelection.js': await import('../src/acquisitions/lib/realtorPaySelection.js'),
    '../lib/useRealtorPaySelection.js': { useRealtorPaySelection: () => ({}) },
  });

  const html = renderToStaticMarkup(React.createElement(ownerMod.OwnerRealtorPayCard, {
    selection: {
      lease_up_option: 'option_1_bonus',
      selected_at: '2026-12-01T15:00:00Z',
      selected_by_name: '',
      selected_by_email: '',
      locked: false,
    },
  }));
  assert.match(html, />Assigned realtor · <time/);
});

test('3. LeadOfferCard omits legacy parcels and lender defaults for non-legacy deals', () => {
  const leadMod = loadModule('src/acquisitions/components/LeadOfferCard.jsx', {
    './Shell.jsx': SHELL_STUB,
  });

  const html = renderToStaticMarkup(React.createElement(leadMod.LeadOfferCard, {
    deal: SAMPLE_DEAL,
    content: {},
    summary: null,
  }));
  assert.ok(!html.includes(leadMod.CHARLOTTE_PARCELS), 'non-legacy offer card must omit legacy parcel IDs');
  assert.doesNotMatch(html, /Parcels included/, 'parcels row should be omitted when deal provides no parcels');
  assert.ok(!html.includes(leadMod.DEFAULT_LEAD_OFFER.lender_condition), 'non-legacy offer card must not use legacy lender copy');
  assert.match(html, /If an existing loan or rent assignment stays in place/);

  const planHtml = renderToStaticMarkup(React.createElement(leadMod.ExecutionPlanCard, {
    deal: SAMPLE_DEAL,
    content: {},
    summary: null,
  }));
  assert.ok(!planHtml.includes(leadMod.CHARLOTTE_PARCELS), 'non-legacy execution plan must omit legacy parcel IDs');
  assert.match(planHtml, /close on the property/);
});

test('4. Seller view and sellerAsIsNow use deal lender and neutral wording without legacy defaults', async () => {
  const noop = () => null;
  const sellerMod = loadModule('src/acquisitions/views/Seller.jsx', {
    '../lib/supabase.js': { supabase: {} },
    '../components/Shell.jsx': SHELL_STUB,
    '../components/Messages.jsx': { __esModule: true, default: noop, sendToOwner: async () => null, useSellerMessagesTo: () => 'owner' },
    '../components/Files.jsx': { useUploads: () => [[], () => {}], Uploader: noop, FileList: noop },
    '../components/Photos.jsx': { Cover: noop, useDealGallery: () => ({ items: [] }) },
    '../components/OverlaySheet.jsx': { DealRoomPanel: noop },
    '../lib/sheetBadges.js': { useSheetBadges: () => ({ docBadge: 0, msgBadge: 0, markDocsSeen: () => {}, markMsgsSeen: () => {} }) },
    '../components/LoanPosition.jsx': { __esModule: true, default: noop },
    '../components/LeadOfferCard.jsx': { ExecutionPlanCard: noop, LeadOfferCard: noop, SellerProtectionsCard: noop },
    '../components/SellerOffer.jsx': { coveredLabelOf: () => 'Covered?' },
  });

  const asIsWithLender = sellerAsIsNow(
    SAMPLE_BASE,
    { sellerLoanBalance: 320000, sellerLoanRate: 7, sellerLoanYears: 25, sellerLoanLender: 'Sample Credit Union' },
    SAMPLE_DEAL,
  );
  assert.ok(asIsWithLender.lossLines[0].startsWith('Sample Credit Union loan payment:'));
  assert.equal(asIsWithLender.valueLines.length, 2, 'non-legacy asIsNow should omit legacy unit note');

  const asIsNoLender = sellerAsIsNow(
    SAMPLE_BASE,
    { sellerLoanBalance: 320000, sellerLoanRate: 7, sellerLoanYears: 25 },
    { id: 'deal-neutral', slug: 'sample-oak-4', title: '200 Oak St' },
  );
  assert.ok(asIsNoLender.lossLines[0].startsWith('Current lender loan payment:'));

  const cardWithDeal = renderToStaticMarkup(React.createElement(sellerMod.CleanBuyoutCard, {
    deal: SAMPLE_DEAL,
    price: SAMPLE_DEAL.purchasePrice,
    asIsNow: asIsWithLender,
  }));
  assert.match(cardWithDeal, /\$410,000/);
  assert.match(cardWithDeal, /Sample Credit Union/);
  assert.match(cardWithDeal, /6-unit property/);
  assert.doesNotMatch(cardWithDeal, /\$275,000|10-unit|Unit 9|Unit 3|Unit 10/);

  const cardNoPriceOrLender = renderToStaticMarkup(React.createElement(sellerMod.CleanBuyoutCard, {
    deal: { id: 'deal-neutral', slug: 'sample-oak-4', title: '200 Oak St' },
    price: null,
    asIsNow: asIsNoLender,
  }));
  assert.match(cardNoPriceOrLender, /To be agreed/);
  assert.match(cardNoPriceOrLender, /your current lender/);
  assert.match(cardNoPriceOrLender, /your property/);
  assert.doesNotMatch(cardNoPriceOrLender, /\$275,000|Unit 9|Unit 3|Unit 10/);

  const realityHtml = renderToStaticMarkup(React.createElement(sellerMod.AsIsRealityCard, {
    deal: SAMPLE_DEAL,
    onOpenAlternative: () => {},
  }));
  assert.match(realityHtml, /your property/);
  assert.doesNotMatch(realityHtml, /Unit 9|Unit 3|Unit 10|9 of 10/);
});

test('5. LenderTerms displays deal title in badge and hides legacy two-parcel collateral question', async () => {
  const DictationMod = loadModule('src/acquisitions/components/Dictation.jsx', {
    '../lib/dictation.js': { MAX_RECORDING_MS: 60000 },
    '../lib/mediaCoordinator.js': { mediaCoordinator: { acquire: () => ({ ok: true }), release: () => {} } },
  });
  const noopQuery = {
    select: () => ({
      eq: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: null }) }),
        maybeSingle: async () => ({ data: null }),
        then: () => {},
      }),
    }),
  };
  const ltMod = loadModule('src/acquisitions/views/LenderTerms.jsx', {
    '../components/Dictation.jsx': DictationMod,
    '../lib/supabase.js': { supabase: { from: () => noopQuery } },
    '../lib/format.js': await import('../src/acquisitions/lib/format.js'),
    '../lib/v63.js': await import('../src/acquisitions/lib/v63.js'),
    '../lib/dealmath.js': await import('../src/acquisitions/lib/dealmath.js'),
    '../lib/lenderModel.js': await import('../src/acquisitions/lib/lenderModel.js'),
    '../components/Shell.jsx': SHELL_STUB,
    '../components/Messages.jsx': { sendToOwner: async () => null },
  });

  const html = renderToStaticMarkup(React.createElement(ltMod.default, {
    deal: SAMPLE_DEAL,
    me: { id: 'lender-1', email: 'lender@example.com', name: 'Sample Lender' },
    base: SAMPLE_BASE,
    preview: false,
  }));
  assert.match(html, /100 Maple Ave · 6 units/);
  assert.ok(!html.includes(ltMod.COLLATERAL_QUESTION.prompt), 'non-legacy LenderTerms must hide legacy collateral prompt');
  assert.ok(!html.includes(ltMod.COLLATERAL_QUESTION.label), 'non-legacy LenderTerms must hide legacy collateral label');
  assert.match(html, /Optional terms/);
});

test('6. ProformaSheetView, proformaTables, and proformaSheet omit legacy sheet links, comps, and fallbacks for non-legacy deals', () => {
  const proformaViewMod = loadModule('src/acquisitions/components/ProformaSheetView.jsx', {
    './Shell.jsx': SHELL_STUB,
    '../lib/proformaSheet.js': { buildProformaSheetData, rentCompBenchmarks },
    '../lib/proformaTables.js': { buildProformaTables },
    '../lib/useDealModel.js': {},
    '../lib/supabase.js': {},
  });

  const samplePlan = {
    units: Array.from({ length: 6 }, (_, i) => ({ id: String(i + 1), rehab: 5000, ready: 0, occupied: false })),
    costs: [{ label: 'Common laundry room', group: 'laundry', cost: 6000 }],
    contingency: 10000,
    refiMonth: 12,
  };
  const sampleOffer = {
    structure: 'wrap',
    inputs: { note: 410000, rate: 6.5, amortYears: 25, renoFromSeller: true, renoRate: 8, closing: 4000, billsFromRent: true },
  };

  const sheetHtml = renderToStaticMarkup(React.createElement(proformaViewMod.NativeProformaSheet, {
    deal: SAMPLE_DEAL,
    base: SAMPLE_BASE,
    plan: samplePlan,
    offer: sampleOffer,
    comps: [],
    role: 'owner',
  }));
  assert.doesNotMatch(sheetHtml, /docs\.google\.com\/spreadsheets/, 'non-legacy proforma must not render legacy Google Sheet URL');
  assert.doesNotMatch(sheetHtml, /Open in Google Sheets|Make a copy/);
  assert.match(sheetHtml, /Laundry buildout/);
  assert.doesNotMatch(sheetHtml, /Speed Queen/);

  const data = buildProformaSheetData({
    deal: SAMPLE_DEAL,
    base: SAMPLE_BASE,
    plan: samplePlan,
    offer: sampleOffer,
    comps: [],
    role: 'owner',
  });
  assert.equal(data.units, 6);
  const compsView = buildProformaTables(data, 'comps', SAMPLE_BASE, SAMPLE_DEAL);
  assert.equal(compsView.title, 'Rent comps');
  assert.equal(compsView.tables[1].title, 'Subject · 100 Maple Ave');
  assert.equal(compsView.tables[0].rows[0].label, 'No rent comps added yet');

  const dataWithLiveComps = buildProformaSheetData({
    deal: SAMPLE_DEAL,
    base: SAMPLE_BASE,
    plan: samplePlan,
    offer: sampleOffer,
    comps: [{ id: 'c1', label: '120 Maple Ave', rent: 1225, perSf: 1.35 }],
    role: 'owner',
  });
  const liveCompsView = buildProformaTables(dataWithLiveComps, 'comps', SAMPLE_BASE, SAMPLE_DEAL);
  assert.equal(liveCompsView.tables[0].rows[0].label, '120 Maple Ave');
  assert.equal(liveCompsView.tables[0].rows[0].values[0], money(1225));

  // Deal inputs avoid legacy dollar fallbacks on non-legacy deals when omitted
  const minimalInputs = buildDealInputsRows({ deal: SAMPLE_DEAL, base: { units: 6 } });
  const byKey = Object.fromEntries(minimalInputs.map((r) => [r.key, r]));
  assert.equal(byKey.units.value, 6);
  assert.equal(byKey.purchasePrice.value, 0);
  assert.equal(byKey.plannedRepairs.value, 0);
  assert.equal(byKey.contingency.value, 0);
  assert.equal(byKey.bridgeClosing.value, 0);
  assert.equal(byKey.bridgeDrawFeesTotal.value, 0);
  assert.equal(byKey.laundryNetAnnual.label, 'Net annual laundry income');
});

test('7. Legacy deal slug regression guard preserves existing legacy defaults', async () => {
  // Store defaults missing units to 10 for the legacy slug
  const fakeSupabase = {
    from: () => ({
      select: () => ({
        eq: () => ({
          order: async () => ({ data: [], error: null }),
          maybeSingle: async () => ({ data: { base: { rent: 1000 } }, error: null }),
          then: (cb) => Promise.resolve({ data: [], error: null }).then(cb),
        }),
      }),
    }),
    rpc: async () => ({ data: [], error: null }),
  };
  const dealStore = loadModule('src/acquisitions/lib/dealStore.js', {
    './supabase.js': { supabase: fakeSupabase },
    './legacyDeal.js': legacyDeal,
  }, 'js');
  dealStore.resetDealStore();
  const snap = await dealStore.loadDealStore(LEGACY_DEAL, { owner: false, client: fakeSupabase });
  assert.equal(snap.base.units, 10);
  assert.equal(snap.base.strUnits, 0);

  // LeadOfferCard keeps legacy parcels on the legacy slug
  const leadMod = loadModule('src/acquisitions/components/LeadOfferCard.jsx', { './Shell.jsx': SHELL_STUB });
  const leadHtml = renderToStaticMarkup(React.createElement(leadMod.LeadOfferCard, {
    deal: LEGACY_DEAL,
    content: {},
    summary: null,
  }));
  assert.ok(leadHtml.includes(leadMod.CHARLOTTE_PARCELS));
  assert.ok(leadHtml.includes(leadMod.DEFAULT_LEAD_OFFER.lender_condition));

  // ProformaSheetView & proformaTables keep Google Sheet links and benchmark comps on the legacy slug
  const proformaViewMod = loadModule('src/acquisitions/components/ProformaSheetView.jsx', {
    './Shell.jsx': SHELL_STUB,
    '../lib/proformaSheet.js': { buildProformaSheetData, rentCompBenchmarks },
    '../lib/proformaTables.js': { buildProformaTables },
    '../lib/useDealModel.js': {},
    '../lib/supabase.js': {},
  });
  const legacyOffer = { structure: 'wrap', inputs: { note: 275000, rate: 6.5, amortYears: 25 } };
  const legacySheetHtml = renderToStaticMarkup(React.createElement(proformaViewMod.NativeProformaSheet, {
    deal: LEGACY_DEAL,
    base: { units: 10, rent: 1000, opex: SAMPLE_OPEX },
    offer: legacyOffer,
    role: 'owner',
  }));
  assert.match(legacySheetHtml, /Open in Google Sheets/);
  assert.match(legacySheetHtml, /Make a copy/);

  const legacyData = buildProformaSheetData({
    deal: LEGACY_DEAL,
    base: { units: 10, rent: 1000, opex: SAMPLE_OPEX },
    offer: legacyOffer,
    role: 'owner',
  });
  const legacyComps = buildProformaTables(legacyData, 'comps', { units: 10 }, LEGACY_DEAL);
  assert.equal(legacyComps.tables[0].rows.length, rentCompBenchmarks.length);

  // LenderTerms keeps legacy collateral section on the legacy slug
  const DictationMod = loadModule('src/acquisitions/components/Dictation.jsx', {
    '../lib/dictation.js': { MAX_RECORDING_MS: 60000 },
    '../lib/mediaCoordinator.js': { mediaCoordinator: { acquire: () => ({ ok: true }), release: () => {} } },
  });
  const noopQuery = {
    select: () => ({
      eq: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: null }) }),
        maybeSingle: async () => ({ data: null }),
        then: () => {},
      }),
    }),
  };
  const ltMod = loadModule('src/acquisitions/views/LenderTerms.jsx', {
    '../components/Dictation.jsx': DictationMod,
    '../lib/supabase.js': { supabase: { from: () => noopQuery } },
    '../lib/format.js': await import('../src/acquisitions/lib/format.js'),
    '../lib/v63.js': await import('../src/acquisitions/lib/v63.js'),
    '../lib/dealmath.js': await import('../src/acquisitions/lib/dealmath.js'),
    '../lib/lenderModel.js': await import('../src/acquisitions/lib/lenderModel.js'),
    '../components/Shell.jsx': SHELL_STUB,
    '../components/Messages.jsx': { sendToOwner: async () => null },
  });
  const legacyLtHtml = renderToStaticMarkup(React.createElement(ltMod.default, {
    deal: LEGACY_DEAL,
    me: { id: 'lender-1', email: 'lender@example.com', name: 'Sample Lender' },
    base: { units: 10, rent: 1000, opex: SAMPLE_OPEX },
    preview: false,
  }));
  assert.match(legacyLtHtml, /Collateral &amp; optional terms/);
});
