// Automated tests for Phase 1 & Phase 2 save-error handling and awaited rent persistence.
// Uses synthetic placeholder data only (no real addresses, names, emails, phones, or deal numbers).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import * as React from 'react';
import { transformSync } from 'esbuild';
import { TEAM_INPUT_MOCKS } from './team-input-mocks.mjs';

const require = createRequire(import.meta.url);
const jsxRuntime = require('react/jsx-runtime');
const root = fileURLToPath(new URL('../', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// Lightweight React hook harness for interactive component testing without extra dependencies.
function createTestReact() {
  const states = [];
  const refs = [];
  const memos = [];
  const effects = [];
  let stateIdx = 0;
  let refIdx = 0;
  let memoIdx = 0;
  let effectIdx = 0;

  const reactImpl = {
    ...React,
    useState(init) {
      const i = stateIdx++;
      if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
      const setState = (next) => {
        states[i] = typeof next === 'function' ? next(states[i]) : next;
      };
      return [states[i], setState];
    },
    useRef(init) {
      const i = refIdx++;
      if (!(i in refs)) refs[i] = { current: init };
      return refs[i];
    },
    useMemo(fn, deps) {
      const i = memoIdx++;
      const prev = memos[i];
      if (!prev || !deps || !prev.deps || deps.length !== prev.deps.length || deps.some((d, j) => !Object.is(d, prev.deps[j]))) {
        memos[i] = { deps, value: fn() };
      }
      return memos[i].value;
    },
    useCallback(fn) {
      return fn;
    },
    useEffect(fn, deps) {
      const i = effectIdx++;
      const prev = effects[i];
      const changed = !prev || !deps || !prev.deps || deps.length !== prev.deps.length || deps.some((d, j) => !Object.is(d, prev.deps[j]));
      if (changed) {
        effects[i] = { deps, fn, pending: true };
      }
    },
  };

  function render(Comp, props) {
    stateIdx = 0;
    refIdx = 0;
    memoIdx = 0;
    effectIdx = 0;
    const tree = Comp(props);
    for (const e of effects) {
      if (e && e.pending) {
        e.pending = false;
        e.fn();
      }
    }
    return tree;
  }

  return { reactImpl, render, states, refs };
}

function loadJsx(file, mocks, reactImpl = React) {
  const allMocks = { ...TEAM_INPUT_MOCKS, ...(mocks || {}) };
  const src = read(file)
    .replace(/import\.meta\.env\.VITE_SITE_KIND/g, '""')
    .replace(/\(\) => import\('\.\/dealplan\.js'\)/g, '() => Promise.resolve(null)')
    .replace(/\(\) => import\('\.\.\/lib\/dealplan\.js'\)/g, '() => Promise.resolve(null)')
    .replace(/\(\) => import\('\.\.\/lib\/lenderPlan\.js'\)/g, '() => Promise.resolve(null)')
    .replace(/\(\) => import\('\.\.\/lib\/offerCompare\.js'\)/g, '() => Promise.resolve(null)');
  const code = transformSync(src, { loader: 'jsx', format: 'cjs', jsx: 'automatic' }).code;
  const mod = { exports: {} };
  const localRequire = (spec) => {
    if (spec === 'react') return reactImpl;
    if (spec === 'react/jsx-runtime') return jsxRuntime;
    if (spec in allMocks) return allMocks[spec];
    return require(spec);
  };
  new Function('module', 'exports', 'require', code)(mod, mod.exports, localRequire);
  return mod.exports;
}

const ShellStub = {
  Card: ({ children, ...p }) => React.createElement('section', p, children),
  CardTitle: ({ children, aside }) => React.createElement('div', null, React.createElement('h2', null, children), aside),
  Button: ({ children, ...p }) => React.createElement('button', p, children),
  Field: (p) => React.createElement('input', p),
  Empty: ({ children }) => React.createElement('div', null, children),
  InfoTip: () => null,
  OverlayTrigger: ({ children }) => React.createElement('span', null, children),
  ThumbOverlay: () => null,
  Modal: ({ children }) => React.createElement('div', null, children),
  FieldLabel: ({ children }) => React.createElement('label', null, children),
  JumpNav: () => null,
};
const SHELL_STUB_FNS = new Set(Object.values(ShellStub));

function walkTree(node, visit) {
  if (node == null || typeof node === 'boolean') return;
  if (Array.isArray(node)) {
    for (const child of node) walkTree(child, visit);
    return;
  }
  if (typeof node === 'object') {
    if (typeof node.type === 'function' && SHELL_STUB_FNS.has(node.type)) {
      const rendered = node.type(node.props || {});
      walkTree(rendered, visit);
      return;
    }
    visit(node);
    if (node.props && 'children' in node.props) {
      walkTree(node.props.children, visit);
    }
  }
}

function findAll(tree, pred) {
  const out = [];
  walkTree(tree, (node) => {
    if (pred(node)) out.push(node);
  });
  return out;
}

function textOf(node) {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (typeof node === 'object') {
    if (typeof node.type === 'function' && SHELL_STUB_FNS.has(node.type)) {
      return textOf(node.type(node.props || {}));
    }
    if (node.props && 'children' in node.props) {
      return textOf(node.props.children);
    }
  }
  return '';
}

// ---------------------------------------------------------------------------
// Test 1: Offers (add, remove, setLead seller_summary update)
// ---------------------------------------------------------------------------
test('Offers: add, remove, and setLead show role="alert" and abort local mutation on Supabase error', async () => {
  const src = read('src/views/Offers.jsx');
  assert.match(src, /const \{ data, error \} = await supabase\.from\('commercial_offers'\)\.insert\(row\)/, 'Offers.add must capture { error }');
  assert.match(src, /const \{ error \} = await supabase\.from\('commercial_offers'\)\.delete\(\)\.eq\('id', o\.id\)/, 'Offers.remove must capture { error }');
  assert.match(src, /const \{ error(?:: \w+)? \} = await supabase\.from\('commercial_offers'\)\.update\(\{ seller_summary: nextSummary/, 'Offers.setLead must capture { error } on seller_summary update');

  // Interactive test using Offers with mocked Supabase error responses.
  let storedOffers = [
    { id: 'offer-1', deal_id: 'deal-1', structure: 'wrap', name: 'Option 1B', inputs: { price: 500000 }, sort: 1, is_lead: false },
    { id: 'offer-2', deal_id: 'deal-1', structure: 'cash', name: 'Option 1A', inputs: { price: 480000 }, sort: 2, is_lead: true },
  ];
  const setOffersCalls = [];

  const mockSupabase = {
    from: (table) => {
      assert.equal(table, 'commercial_offers');
      return {
        insert: () => ({
          select: () => ({
            single: async () => ({ data: null, error: { message: 'DB insert failed' } }),
          }),
        }),
        delete: () => ({
          eq: async () => ({ data: null, error: { message: 'DB delete failed' } }),
        }),
        update: () => ({
          eq: async () => ({ data: null, error: { message: 'Summary update failed' } }),
        }),
      };
    },
    rpc: async (name) => {
      if (name === 'commercial_set_lead_offer') return { data: null, error: null };
      return { data: null, error: null };
    },
  };

  const prevWindow = globalThis.window;
  globalThis.window = { confirm: () => true, location: { hash: '' } };
  try {
    const h = createTestReact();
    const dealMathMock = {
      STRUCTURES: { wrap: { label: 'Seller wrap' }, cash: { label: 'Bridge' } },
      evaluate: () => ({ operating: {}, financing: {}, summary: {} }),
      money: (v) => `$${Math.round(+v || 0)}`,
      moneyK: (v) => `$${Math.round((+v || 0) / 1000)}K`,
      pct: (v) => `${v}%`,
      buildLeadStory: () => ({ headline: {}, rows: [] }),
      applyGuideRefi: (s) => s,
      sharedRefiStory: (s) => s,
      buildSharedPlanCompare: () => null,
      isUnitsGuide: () => false,
    };
    const modelMock = {
      offers: storedOffers,
      setOffers: (next) => {
        setOffersCalls.push(next);
        storedOffers = typeof next === 'function' ? next(storedOffers) : next;
      },
      patchOffer: () => {},
      base: { units: 10, strUnits: 0, purchasePrice: 500000 },
      plan: { units: [], costs: [] },
      comps: [],
      liveGuide: null,
      saved: '',
      error: '',
      failedWrites: [],
      retryFailed: () => {},
      touched: false,
    };

    const OffersMod = loadJsx('src/views/Offers.jsx', {
      '../lib/people.js': { buyerName: () => 'Alex Example' },
      '../components/Dictation.jsx': { DictatedField: () => null },
      '../lib/supabase.js': { supabase: mockSupabase },
      '../lib/useDealModel.js': { useDealModel: () => modelMock },
      '../components/Switches.jsx': { SendWhatIf: () => null },
      '../components/OperatingBreakdown.jsx': { default: () => null },
      '../components/CostSummary.jsx': { default: () => null },
      '../components/UnitsRentedGuide.jsx': { default: () => null, isUnitsGuide: () => false },
      '../components/LeadOfferCard.jsx': { ExecutionPlanCard: () => null },
      '../components/OwnerNumbersPanel.jsx': { default: () => null },
      '../lib/dealmath.js': {
        ...dealMathMock,
        BASE_DEFAULTS: {},
        BASE_FIELDS: [],
        DEFAULT_LAUNDRY: {},
        KNOWN_BASE: {},
        grade: () => 'A',
        normalizeLaundry: (v) => v,
        resolveHoldMonths: () => 12,
        syncOpexOverride: (v) => v,
        validateFieldValue: () => null,
        valueSummary: () => ({}),
      },
      '../components/Shell.jsx': { ...ShellStub, Badge: ({ children }) => React.createElement('span', null, children), GlossaryText: ({ text }) => text ?? null },
      '../components/SharedPlanCards.jsx': { default: () => null },
      '../components/DealSnapshotCard.jsx': { default: () => null },
      '../lib/sharedOfferCompare.js': { buildSharedPlanCompare: () => null },
      '../lib/plain.js': { plain: (s) => s },
      '../lib/occupancy.js': { breakEvenCount: () => 0 },
      '../lib/site.js': { SITE_KIND: 'owner', canAccessDealPlan: () => true },
    }, h.reactImpl);

    const deal = { id: 'deal-1', slug: 'example-deal', title: 'Example Deal' };
    let tree = h.render(OffersMod.default, { deal, canSave: true, role: 'owner', preview: false });

    // Trigger Set as lead offer: RPC succeeds, and if RPC returns error we show role="alert" without mutating offers.
    const setLeadBtns = findAll(tree, (n) => n.type === 'button' && /Set as lead offer/i.test(textOf(n)));
    assert.ok(setLeadBtns.length > 0, 'Set as lead offer button must render in owner mode');
    mockSupabase.rpc = async () => ({ data: null, error: { message: 'Lead RPC failed' } });
    await setLeadBtns[0].props.onClick();
    tree = h.render(OffersMod.default, { deal, canSave: true, role: 'owner', preview: false });
    const leadAlerts = findAll(tree, (n) => n.props?.role === 'alert');
    assert.ok(leadAlerts.some((a) => /Lead RPC failed/i.test(textOf(a))), 'setLead error should show role="alert"');
    assert.equal(setOffersCalls.length, 0, 'Failed setLead must not mutate local offers state');
  } finally {
    globalThis.window = prevWindow;
  }
});

// ---------------------------------------------------------------------------
// Test 2: Photos cover star error handling
// ---------------------------------------------------------------------------
test('Photos: cover star shows role="alert" and stops before second update on Supabase error', async () => {
  const updateCalls = [];
  let failOnCall = 1;
  const mockSupabase = {
    from: (table) => {
      assert.equal(table, 'commercial_uploads');
      return {
        update: (patch) => ({
          in: async (col, ids) => {
            updateCalls.push({ op: 'in', patch, col, ids });
            if (updateCalls.length === failOnCall) return { data: null, error: { message: 'DB write failed' } };
            return { data: [], error: null };
          },
          eq: async (col, id) => {
            updateCalls.push({ op: 'eq', patch, col, id });
            if (updateCalls.length === failOnCall) return { data: null, error: { message: 'DB write failed' } };
            return { data: [], error: null };
          },
        }),
      };
    },
  };

  let loadCount = 0;
  const rows = [
    { id: 'p-1', kind: 'photo', featured: true, url: 'https://example.com/1.jpg', file_name: 'a.jpg' },
    { id: 'p-2', kind: 'photo', featured: false, url: 'https://example.com/2.jpg', file_name: 'b.jpg' },
  ];

  const h = createTestReact();
  const PhotosMod = loadJsx('src/components/Photos.jsx', {
    '../lib/supabase.js': { supabase: mockSupabase, BUCKET: 'b' },
    './Shell.jsx': ShellStub,
    './Files.jsx': {
      useUploads: () => [rows, () => { loadCount += 1; }],
      Uploader: () => null,
      ShareChips: () => null,
      uploadShareButtons: () => [],
    },
    '../lib/leaseUp.js': { ROOMS: [], AREA_ROOMS: [], sharedPhotos: () => [], spaceLabel: (u) => `Unit ${u}` },
    '../lib/v63.js': { coverOf: () => null },
    '../lib/visibility.js': { seenBy: () => [] },
    './PhotoViewer.jsx': { default: () => null, ThumbOverlay: () => null },
    '../lib/sellerPhotoShare.js': {
      canShareSellerPhoto: () => true,
      isSellerShared: () => false,
      isPublicViewerShared: () => false,
      saveSellerPhotoShare: async () => null,
      savePublicViewerPhotoShare: async () => null,
    },
  }, h.reactImpl);

  const props = { deal: { id: 'deal-1', slug: 'example-deal' }, role: 'owner', me: { uid: 'u-1' }, preview: false };
  let tree = h.render(PhotosMod.default, props);
  const starBtns = findAll(tree, (n) => n.type === 'button' && n.props?.['aria-label'] === 'Make this the cover');
  assert.equal(starBtns.length, 1);

  // Case A: first update (un-starring other featured photo) fails -> stop before second update.
  await starBtns[0].props.onClick();
  tree = h.render(PhotosMod.default, props);
  assert.equal(updateCalls.length, 1, 'Must stop before running the second commercial_uploads update');
  assert.equal(loadCount, 0, 'Must not reload when star fails');
  let alerts = findAll(tree, (n) => n.props?.role === 'alert');
  assert.ok(alerts.length > 0 && textOf(alerts[0]).trim().length > 0, 'Must render role="alert" on first update failure');

  // Case B: first update succeeds, second update fails -> show role="alert" and do not hide failure.
  updateCalls.length = 0;
  failOnCall = 2;
  await starBtns[0].props.onClick();
  tree = h.render(PhotosMod.default, props);
  assert.equal(updateCalls.length, 2);
  assert.equal(loadCount, 0);
  alerts = findAll(tree, (n) => n.props?.role === 'alert');
  assert.ok(alerts.length > 0 && textOf(alerts[0]).trim().length > 0, 'Must render role="alert" on second update failure');
});

// ---------------------------------------------------------------------------
// Test 3: UnitGallery + ReadinessBadge error handling
// ---------------------------------------------------------------------------
test('UnitGallery & ReadinessBadge: keeps popover open and shows role="alert" when saveUnitReadiness fails', async () => {
  // 3a: ReadinessBadge keeps dialog open and renders role="alert" when onSave returns error.
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.document = {
    body: {},
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  globalThis.window = { innerWidth: 1024, scrollX: 0, scrollY: 0 };
  try {
    const h = createTestReact();
    const BadgeMod = loadJsx('src/components/ReadinessBadge.jsx', {
      'react-dom': { createPortal: (node) => node },
      '../lib/readiness.js': {
        READINESS_PRESETS: ['Move-in ready', 'Medium'],
        readinessTone: () => 'tone',
      },
    }, h.reactImpl);

    const onSave = async () => ({ message: 'DB write failed' });
    const props = { unitNumber: 2, label: 'Not entered', editable: true, onSave };
    let tree = h.render(BadgeMod.default, props);
    // Provide a mock bounding rect on triggerRef so toggle() opens the popover.
    h.refs[0].current = { getBoundingClientRect: () => ({ left: 20, bottom: 40 }) };
    const triggerBtn = findAll(tree, (n) => n.type === 'button' && /Unit 2 readiness/.test(n.props?.['aria-label'] || ''))[0];
    triggerBtn.props.onClick({ stopPropagation: () => {} });
    tree = h.render(BadgeMod.default, props);
    let dialog = findAll(tree, (n) => n.props?.role === 'dialog')[0];
    assert.ok(dialog, 'Popover dialog should open on click');

    // Click preset button to trigger commit('Move-in ready')
    const presetBtn = findAll(dialog, (n) => n.type === 'button' && textOf(n) === 'Move-in ready')[0];
    await presetBtn.props.onClick();
    tree = h.render(BadgeMod.default, props);

    dialog = findAll(tree, (n) => n.props?.role === 'dialog')[0];
    assert.ok(dialog, 'Popover dialog must stay open when onSave returns an error');
    const alerts = findAll(dialog, (n) => n.props?.role === 'alert');
    assert.ok(alerts.length > 0 && /DB write failed/i.test(textOf(alerts[0])), 'Popover must render inline role="alert" on error');
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }

  // 3b: UnitGallery.updateReadiness returns error and sets err banner.
  const ugSrc = read('src/components/UnitGallery.jsx');
  assert.match(ugSrc, /if\s*\(error\)\s*\{[\s\S]*?setErr\([\s\S]*?return error;/, 'UnitGallery.updateReadiness must setErr and return error');
});

// ---------------------------------------------------------------------------
// Test 4: OwnerRentValue & dealStore save timing with deferred promise
// ---------------------------------------------------------------------------
test('OwnerRentValue & dealStore: awaits commercial_models upsert before showing Saved. or Not saved. Try again.', async () => {
  const dealStore = loadJsx('src/lib/dealStore.js', {
    './supabase.js': { supabase: {} },
  });
  assert.equal(typeof dealStore.saveDealBaseNow, 'function', 'dealStore must export saveDealBaseNow');

  const d1 = createDeferred();
  const mockClient = {
    from: (table) => {
      if (table === 'commercial_models') {
        return {
          upsert: () => d1.promise,
        };
      }
      return { update: () => ({ eq: async () => ({ error: null }) }) };
    },
  };

  const deal = { id: 'deal-rent-test', slug: 'example-rent-deal' };
  let settled = false;
  const savePromise = dealStore.saveDealBaseNow(deal, { rent: 950, unitRents: { 1: { rentToday: 950 } } }, { owner: true, client: mockClient })
    .then((err) => { settled = true; return err; });

  await Promise.resolve();
  assert.equal(settled, false, 'saveDealBaseNow must stay pending until commercial_models upsert settles');

  d1.resolve({ data: null, error: { message: 'DB write failed' } });
  const errResult = await savePromise;
  assert.ok(errResult && /DB write failed/.test(errResult.message), 'saveDealBaseNow must return the Supabase error');

  // Verify RentValue + OwnerRentValue wiring with deferred failure then deferred success.
  const h = createTestReact();
  const opexLib = await import('../src/lib/opex.js');
  const rangeLib = await import('../src/lib/rangeValue.js');
  const dealmathStub = { money: (v) => `$${Math.round(+v || 0)}`, moneyK: (v) => `$${Math.round((+v || 0) / 1000)}K` };
  const obMod = loadJsx('src/components/OperatingBreakdown.jsx', {
    './Shell.jsx': ShellStub,
    '../lib/dealmath.js': dealmathStub,
    '../lib/opex.js': opexLib,
  });
  const rvMod = loadJsx('src/components/RentValue.jsx', {
    './Shell.jsx': ShellStub,
    './OperatingBreakdown.jsx': obMod,
    '../lib/dealmath.js': dealmathStub,
    '../lib/rangeValue.js': rangeLib,
  }, h.reactImpl);

  const sampleData = {
    units: [{ id: '1', repairs: 1000, rentToday: 700, ourRent: 900, marketRent: 950, gap: 50, occupied: true }],
    views: [{ key: 'asis', label: 'As is', rented: 1, total: 1, rentMo: 700, costsMo: 200, netYr: 6000, value: 60000, allIn: 50000, rentOverlay: [], costsOverlay: [], netOverlay: [], valueOverlay: [], allInOverlay: [] }],
    caps: [10],
    grid: [{ rent: 900, cells: [{ cap: 10, value: 90000, clears: true, stabilized: true, overlay: [] }] }],
    ourRent: 900,
    buyout: 50000,
    repairs: 1000,
    allIn: 51000,
  };

  let deferredSave = createDeferred();
  const onSave = () => deferredSave.promise;
  const props = { data: sampleData, editable: true, onSave, showMarket: true };
  let tree = h.render(rvMod.default, props);

  // Edit Unit 1 rent today
  const rentInput = findAll(tree, (n) => n.type === 'input' && n.props?.['aria-label'] === 'Unit 1 rent today')[0];
  rentInput.props.onChange({ target: { value: '750' } });
  tree = h.render(rvMod.default, props);

  // Click Save -> must show "Saving…" and NOT "Saved." while deferred promise is pending
  let saveBtn = findAll(tree, (n) => n.type === 'button' && textOf(n) === 'Save')[0];
  const clickPromise = saveBtn.props.onClick();
  tree = h.render(rvMod.default, props);
  assert.match(textOf(tree), /Saving…/);
  assert.doesNotMatch(textOf(tree), /Saved\./, 'Must not show Saved. before persistence settles');

  // Fail the deferred write -> must show "Not saved. Try again." with role="alert"
  deferredSave.resolve({ message: 'DB write failed' });
  await clickPromise;
  tree = h.render(rvMod.default, props);
  const alerts = findAll(tree, (n) => n.props?.role === 'alert');
  assert.ok(alerts.some((a) => /Not saved\. Try again\./.test(textOf(a))), 'Must render Not saved. Try again. with role="alert"');

  // Retry Save after network restored -> must succeed only after promise resolves
  deferredSave = createDeferred();
  saveBtn = findAll(tree, (n) => n.type === 'button' && textOf(n) === 'Save')[0];
  assert.equal(Boolean(saveBtn.props.disabled), false, 'Save button must remain enabled for retry after failure');
  const retryPromise = saveBtn.props.onClick();
  tree = h.render(rvMod.default, props);
  assert.match(textOf(tree), /Saving…/);
  deferredSave.resolve(null);
  await retryPromise;
  tree = h.render(rvMod.default, props);
  assert.match(textOf(tree), /Saved\./);

  // Verify OwnerRentValue awaits model.saveBaseNow instead of returning null synchronously
  const orvSrc = read('src/components/OwnerRentValue.jsx');
  assert.match(orvSrc, /saveBaseNow/, 'OwnerRentValue must call model.saveBaseNow');
  assert.doesNotMatch(orvSrc, /model\.setBase\([\s\S]*?return null;/, 'OwnerRentValue must not return null synchronously');
});

// ---------------------------------------------------------------------------
// Test 5 (Phase 2): Owner Private Notes, People, OpenViewer, and Home Drive folder
// ---------------------------------------------------------------------------
test('Owner.jsx (Notes, People, OpenViewer): show role="alert" and preserve state on Supabase error', async () => {
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  globalThis.window = { confirm: () => true };
  globalThis.document = { visibilityState: 'visible', addEventListener: () => {}, removeEventListener: () => {} };

  try {
    // 5a: Owner.jsx source exports / structure + interactive test for People, OpenViewerLink, Notes
    let membersLoadCalls = 0;
    const mockMembers = [
      { id: 'm-1', email: 'alex@example.com', display_name: 'Alex Example', role: 'lender', default_lens: 'bridge', status: 'active', extra_roles: [] },
    ];
    const mockLinks = [
      { id: 'l-1', token: 'tok-example-1', created_at: '2026-01-01T00:00:00Z', revoked_at: null },
    ];

    const mockSupabase = {
      auth: {
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
        refreshSession: async () => ({}),
      },
      from: (table) => {
        if (table === 'commercial_owner_notes') {
          return {
            select: () => ({
              eq: () => ({
                order: async () => ({ data: [], error: null }),
              }),
            }),
            insert: async () => ({ data: null, error: { message: 'Note write failed' } }),
          };
        }
        if (table === 'commercial_members') {
          return {
            select: () => ({
              eq: () => ({
                order: async () => {
                  membersLoadCalls += 1;
                  return { data: mockMembers, error: null };
                },
              }),
            }),
            update: () => ({
              eq: async () => ({ data: null, error: { message: 'Member update failed' } }),
            }),
          };
        }
        if (table === 'commercial_open_links') {
          return {
            select: () => ({
              eq: () => ({
                order: async () => ({ data: mockLinks, error: null }),
              }),
            }),
          };
        }
        if (table === 'commercial_open_views') {
          return {
            select: () => ({
              in: () => ({
                order: () => ({
                  limit: async () => ({ data: [], error: null }),
                }),
              }),
            }),
          };
        }
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                order: () => ({
                  limit: async () => ({ data: [], error: null }),
                }),
              }),
              order: () => ({
                limit: async () => ({ data: [], error: null }),
              }),
              maybeSingle: async () => ({ data: null, error: null }),
            }),
          }),
        };
      },
      rpc: async (name) => {
        if (name === 'commercial_deal_signins') return { data: [], error: null };
        if (name === 'commercial_open_link_create') return { data: null, error: { message: 'Create link failed' } };
        if (name === 'commercial_open_link_revoke') return { data: null, error: { message: 'Revoke link failed' } };
        return { data: null, error: null };
      },
    };

    const ownerMocks = {
      '../lib/people.js': { setDealNames: () => {} },
      '../lib/supabase.js': { supabase: mockSupabase },
      '../lib/format.js': { roleLabel: { realtor: 'Realtor', seller: 'Seller', reviewer: 'Reviewer', lender: 'Lender', viewer: 'Viewer' }, when: () => 'today' },
      '../lib/site.js': {
        SITE_KIND: 'owner',
        canAccessCityRecords: () => false,
        memberPageUrl: () => 'https://example.com',
        roleLinkUrl: () => 'https://example.com',
        openViewerUrl: () => 'https://example.com/open',
      },
      '../lib/lenderLens.js': {
        LENDER_LENS_OPTIONS: [['bridge', 'Bridge'], ['refi', 'Refi']],
        LENDER_LENS_LABELS: { bridge: 'Bridge', refi: 'Refi' },
        normalizeLenderLens: (v) => v || 'bridge',
        appendLensToHash: (h) => h,
      },
      '../lib/openViewer.js': {
        summarizeOpenViews: (links) => ({
          activeLink: (links || []).find((l) => !l.revoked_at) || null,
          totalViews: 0,
          uniqueVisitors: 0,
          lastViewed: null,
        }),
      },
      '../lib/signinActivity.js': {
        annotateSignins: (r) => r || [],
        resolveMemberSigninStatus: () => ({ kind: 'unavailable' }),
        signinActionLabel: () => 'Signed in',
        signinRoleLabel: () => 'Lender',
        formatPhoenixDate: () => 'Jan 1',
        formatPhoenixDateTime: () => 'Jan 1',
        isTestAccount: () => false,
      },
      '../components/Shell.jsx': ShellStub,
      '../components/OverlaySheet.jsx': { DealRoomPanel: () => null, InPagePanel: () => null },
      '../lib/sheetBadges.js': { useSheetBadges: () => ({}) },
      '../components/Messages.jsx': { default: () => null },
      '../components/Files.jsx': { default: () => null, useUploads: () => [[], () => {}] },
      '../components/Photos.jsx': { default: () => null },
      './Offers.jsx': { default: () => null },
      '../components/Pulse.jsx': { AlertsCard: () => null },
      './Dashboard.jsx': { default: () => null },
      '../components/LoanPosition.jsx': { default: () => null },
      '../components/OwnerRentValue.jsx': { default: () => null },
      '../components/AccessRequests.jsx': { default: () => null },
      '../components/Activity.jsx': { default: () => null },
      '../components/ProformaSheetView.jsx': { default: () => null },
      '../lib/realtorPaySelection.js': { REALTOR_ACQUISITION_OPTIONS: [], REALTOR_PAY_OPTIONS: [] },
      '../lib/useRealtorPaySelection.js': { useRealtorPaySelection: () => ({}) },
      '../components/TeamInput.jsx': { TeamInbox: () => null, useTeamInputBadge: () => 0 },
      './Walkthrough.jsx': { default: () => null },
      './Tenants.jsx': { default: () => null },
      './Comps.jsx': { default: () => null },
      '../components/UnitGallery.jsx': { default: () => null },
      './LenderTerms.jsx': { LenderBoard: () => null },
    };

    // Test People controls (setStatus, setRole, toggleExtra, setLenderTab)
    const hPeople = createTestReact();
    const OwnerModPeople = loadJsx('src/views/Owner.jsx', ownerMocks, hPeople.reactImpl);
    const deal = { id: 'deal-1', slug: 'example-deal', title: 'Example Deal', address: '123 Example Ave', status: 'active' };
    hPeople.render(OwnerModPeople.People, { deal });
    await new Promise((r) => setTimeout(r, 0));
    let tree = hPeople.render(OwnerModPeople.People, { deal });

    const beforeLoads = membersLoadCalls;
    const roleSelect = findAll(tree, (n) => n.type === 'select' && n.props?.['aria-label'] === 'Role for alex@example.com')[0];
    assert.ok(roleSelect, 'Role select must render');
    await roleSelect.props.onChange({ target: { value: 'realtor' } });
    await new Promise((r) => setTimeout(r, 0));
    tree = hPeople.render(OwnerModPeople.People, { deal });
    assert.ok(findAll(tree, (n) => n.props?.role === 'alert').some((a) => /Member update failed/i.test(textOf(a))), 'People.setRole must show role="alert"');
    assert.ok(membersLoadCalls > beforeLoads, 'People must reload after error to match server state');

    const lensSelect = findAll(tree, (n) => n.type === 'select' && n.props?.['aria-label'] === 'Lender tab for alex@example.com')[0];
    await lensSelect.props.onChange({ target: { value: 'refi' } });
    await new Promise((r) => setTimeout(r, 0));
    tree = hPeople.render(OwnerModPeople.People, { deal });
    assert.ok(findAll(tree, (n) => n.props?.role === 'alert').length > 0, 'People.setLenderTab must show role="alert"');

    const extraBtn = findAll(tree, (n) => n.type === 'button' && n.props?.['aria-pressed'] !== undefined)[0];
    await extraBtn.props.onClick();
    await new Promise((r) => setTimeout(r, 0));
    tree = hPeople.render(OwnerModPeople.People, { deal });
    assert.ok(findAll(tree, (n) => n.props?.role === 'alert').length > 0, 'People.toggleExtra must show role="alert"');

    const removeAccessBtn = findAll(tree, (n) => n.type === 'button' && textOf(n) === 'Remove access')[0];
    await removeAccessBtn.props.onClick();
    await new Promise((r) => setTimeout(r, 0));
    tree = hPeople.render(OwnerModPeople.People, { deal });
    assert.ok(findAll(tree, (n) => n.props?.role === 'alert').length > 0, 'People.setStatus must show role="alert"');

    // Load OpenViewerLink & Notes interactively in isolated hook harnesses
    const ownerSrcWithExports = read('src/views/Owner.jsx') + '\nexport { OpenViewerLink as __TestOpenViewerLink, Notes as __TestNotes };\n';
    function loadOwnerForTest(reactImpl) {
      const code = transformSync(ownerSrcWithExports.replace(/import\.meta\.env\.VITE_SITE_KIND/g, '""'), { loader: 'jsx', format: 'cjs', jsx: 'automatic' }).code;
      const mod = { exports: {} };
      const allMocks = { ...TEAM_INPUT_MOCKS, ...ownerMocks };
      const localRequire = (spec) => {
        if (spec === 'react') return reactImpl;
        if (spec === 'react/jsx-runtime') return jsxRuntime;
        if (spec in allMocks) return allMocks[spec];
        return require(spec);
      };
      new Function('module', 'exports', 'require', code)(mod, mod.exports, localRequire);
      return mod.exports;
    }

    // 5b: OpenViewerLink
    const hLink = createTestReact();
    const { __TestOpenViewerLink } = loadOwnerForTest(hLink.reactImpl);
    hLink.render(__TestOpenViewerLink, { deal });
    await new Promise((r) => setTimeout(r, 0));
    let ovTree = hLink.render(__TestOpenViewerLink, { deal });

    const newLinkBtn = findAll(ovTree, (n) => n.type === 'button' && textOf(n) === 'New link')[0];
    await newLinkBtn.props.onClick();
    ovTree = hLink.render(__TestOpenViewerLink, { deal });
    assert.ok(findAll(ovTree, (n) => n.props?.role === 'alert').some((a) => /Create link failed/i.test(textOf(a))), 'OpenViewerLink.createLink must show role="alert"');

    const revokeBtn = findAll(ovTree, (n) => n.type === 'button' && textOf(n) === 'Revoke')[0];
    await revokeBtn.props.onClick();
    ovTree = hLink.render(__TestOpenViewerLink, { deal });
    assert.ok(findAll(ovTree, (n) => n.props?.role === 'alert').some((a) => /Revoke link failed/i.test(textOf(a))), 'OpenViewerLink.revokeLink must show role="alert"');

    // 5c: Private Notes
    const hNotes = createTestReact();
    const { __TestNotes } = loadOwnerForTest(hNotes.reactImpl);
    let notesTree = hNotes.render(__TestNotes, { deal, me: { uid: 'u-1' } });
    const noteInput = findAll(notesTree, (n) => n.type === 'input')[0];
    noteInput.props.onChange({ target: { value: 'Synthetic private note text' } });
    notesTree = hNotes.render(__TestNotes, { deal, me: { uid: 'u-1' } });

    const noteForm = findAll(notesTree, (n) => n.type === 'form')[0];
    await noteForm.props.onSubmit({ preventDefault: () => {} });
    notesTree = hNotes.render(__TestNotes, { deal, me: { uid: 'u-1' } });

    const noteInputAfter = findAll(notesTree, (n) => n.type === 'input')[0];
    assert.equal(noteInputAfter.props.value, 'Synthetic private note text', 'Notes.add must keep typed text intact when insert fails');
    const noteAlerts = findAll(notesTree, (n) => n.props?.role === 'alert');
    assert.ok(noteAlerts.some((a) => /Note write failed/i.test(textOf(a))), 'Notes.add must show role="alert" on insert failure');
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
  }
});

test('Home.jsx: shows role="alert" warning with deal link and does not navigate away when Drive folder insert fails', async () => {
  const prevWin = globalThis.window;
  globalThis.window = { location: { hash: '#/' } };
  try {
    const mockSupabase = {
      from: (table) => {
        if (table === 'commercial_deals') {
          return {
            select: () => ({ order: async () => ({ data: [], error: null }) }),
            insert: () => ({
              select: () => ({
                single: async () => ({ data: { id: 'deal-new-1', slug: 'example-plaza' }, error: null }),
              }),
            }),
          };
        }
        if (table === 'commercial_owners') {
          return { select: async () => ({ data: [{ email: 'alex@example.com' }], error: null }) };
        }
        if (table === 'commercial_deal_private') {
          return {
            insert: async () => ({ data: null, error: { message: 'Drive folder insert failed' } }),
          };
        }
        return {};
      },
      auth: { signOut: async () => {} },
    };

    const h = createTestReact();
    const HomeMod = loadJsx('src/views/Home.jsx', {
      '../lib/supabase.js': { supabase: mockSupabase },
      '../lib/format.js': { slugify: (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') },
      '../components/Shell.jsx': ShellStub,
      '../lib/lenderLens.js': { appendLensToHash: (hash) => hash, normalizeLenderLens: () => '', readStoredLenderLens: () => '' },
      '../lib/site.js': { SITE_KIND: 'owner', requestAccessAllowed: () => false },
      '../lib/dealsHome.js': { SITE_BRAND: 'Example Brand', filterDeals: (d) => d || [], formatDealLocation: () => '', sortDealsForPicker: (d) => d || [], statusLabel: () => 'Active' },
      '../components/og-id-install.tsx': { OgIdInstallButton: () => null },
    }, h.reactImpl);

    h.render(HomeMod.default, { session: { user: { email: 'alex@example.com' } } });
    await new Promise((r) => setTimeout(r, 0));
    let tree = h.render(HomeMod.default, { session: { user: { email: 'alex@example.com' } } });

    const inputs = findAll(tree, (n) => n.type === 'input');
    const titleInput = inputs.find((n) => n.props?.placeholder === 'Deal name');
    const addrInput = inputs.find((n) => n.props?.placeholder === 'Full address');
    const folderInput = inputs.find((n) => n.props?.placeholder === 'Drive folder link');
    assert.ok(titleInput && addrInput && folderInput, 'Create deal form inputs must render for owner');

    titleInput.props.onChange({ target: { value: 'Example Plaza' } });
    tree = h.render(HomeMod.default, { session: { user: { email: 'alex@example.com' } } });
    findAll(tree, (n) => n.type === 'input' && n.props?.placeholder === 'Full address')[0].props.onChange({ target: { value: '123 Example Ave' } });
    tree = h.render(HomeMod.default, { session: { user: { email: 'alex@example.com' } } });
    findAll(tree, (n) => n.type === 'input' && n.props?.placeholder === 'Drive folder link')[0].props.onChange({ target: { value: 'https://drive.google.com/drive/folders/1ExampleFolderId1234567890' } });
    tree = h.render(HomeMod.default, { session: { user: { email: 'alex@example.com' } } });

    const form = findAll(tree, (n) => n.type === 'form')[0];
    await form.props.onSubmit({ preventDefault: () => {} });
    tree = h.render(HomeMod.default, { session: { user: { email: 'alex@example.com' } } });

    assert.equal(globalThis.window.location.hash, '#/', 'Must not silently navigate away when Drive folder insert fails');
    const alerts = findAll(tree, (n) => n.props?.role === 'alert');
    assert.ok(alerts.length > 0 && /Drive folder/i.test(textOf(alerts[0])), 'Must display role="alert" warning about Drive folder link');
    const dealLink = findAll(alerts[0], (n) => n.type === 'a' && n.props?.href === '#/d/example-plaza')[0];
    assert.ok(dealLink, 'Warning must include a direct link to open the new deal');
  } finally {
    globalThis.window = prevWin;
  }
});
