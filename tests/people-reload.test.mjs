import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadJsx, SHELL_STUB } from './helpers/loadJsx.mjs';

function makeQuery(result) {
  const q = {
    select() { return q; },
    eq() { return q; },
    order() { return q; },
    limit() { return q; },
    maybeSingle() { return Promise.resolve({ data: null, error: null }); },
    then(resolve) { return Promise.resolve(result).then(resolve); },
  };
  return q;
}

function loadPeopleHarness({ memberResults, authListeners = [] }) {
  let memberCalls = 0;
  let refreshCalls = 0;
  const effects = [];
  const stateValues = new Map();
  let stateIndex = 0;

  const supabase = {
    auth: {
      async refreshSession() {
        refreshCalls += 1;
        return { data: { session: { access_token: 'tok' } }, error: null };
      },
      onAuthStateChange(cb) {
        authListeners.push(cb);
        return { data: { subscription: { unsubscribe() {} } } };
      },
    },
    from(table) {
      if (table === 'commercial_members') {
        const res = memberResults[Math.min(memberCalls, memberResults.length - 1)];
        memberCalls += 1;
        return makeQuery(res);
      }
      return makeQuery({ data: [], error: null });
    },
    rpc() {
      return Promise.resolve({ data: [], error: null });
    },
  };

  const mockReact = {
    ...React,
    useState(init) {
      const idx = stateIndex++;
      if (!stateValues.has(idx)) {
        stateValues.set(idx, typeof init === 'function' ? init() : init);
      }
      const setter = (next) => {
        const cur = stateValues.get(idx);
        stateValues.set(idx, typeof next === 'function' ? next(cur) : next);
      };
      return [stateValues.get(idx), setter];
    },
    useEffect(fn) {
      effects.push(fn);
    },
    useRef(init) {
      return { current: init };
    },
    useCallback(fn) {
      return fn;
    },
    useMemo(fn) {
      return fn();
    },
  };

  const docListeners = new Map();
  const fakeDoc = {
    visibilityState: 'visible',
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = docListeners.get(type) || [];
      docListeners.set(type, list.filter((f) => f !== fn));
    },
  };

  const OwnerMod = loadJsx(
    'src/acquisitions/views/Owner.jsx',
    {
      '../lib/supabase.js': { supabase },
      '../components/Shell.jsx': SHELL_STUB,
      '../components/Files.jsx': { Uploader: () => null, FileList: () => null, useUploads: () => [[], () => {}], PhotoGrid: () => null },
      '../components/Photos.jsx': { Cover: () => null, AllPhotos: () => null, useDealGallery: () => ({ items: [] }) },
      '../components/Messages.jsx': { __esModule: true, default: () => null },
      '../components/Activity.jsx': { __esModule: true, default: () => null },
      '../components/Pulse.jsx': { SellerPulse: () => null, AlertsCard: () => null },
      '../components/SellerOffer.jsx': { __esModule: true, default: () => null },
      '../components/DealWorkspace.jsx': { WorkBoard: () => null, StrategyIdeas: () => null },
      '../components/Switches.jsx': { __esModule: true, default: () => null },
      '../components/OverlaySheet.jsx': { InPagePanel: () => null, DealRoomPanel: () => null, OverviewActionButtons: () => null },
      '../components/UnitGallery.jsx': { __esModule: true, default: () => null },
      '../components/UnitsRentedGuide.jsx': { __esModule: true, default: () => null, isUnitsGuide: () => false },
      '../components/RentValue.jsx': { OwnerRentValue: () => null },
      '../components/OverviewSummaryCards.jsx': { OverviewCompareCard: () => null, OverviewPlanStepsCard: () => null },
      '../components/DealSnapshotCard.jsx': { __esModule: true, default: () => null },
      '../components/OwnerNumbersPanel.jsx': { __esModule: true, default: () => null },
      './Dashboard.jsx': { __esModule: true, default: () => null },
      './Offers.jsx': { __esModule: true, default: () => null },
      './Comps.jsx': { __esModule: true, default: () => null },
      './Walkthrough.jsx': { __esModule: true, default: () => null },
      './Tenants.jsx': { __esModule: true, default: () => null },
      './CityRecords.jsx': { __esModule: true, default: () => null },
      '../lib/useDealModel.js': { useDealModel: () => ({ offers: [], base: {}, liveSummary: null }) },
      '../lib/sheetBadges.js': { useSheetBadges: () => ({ docBadge: 0, msgBadge: 0, markDocsSeen: () => {}, markMsgsSeen: () => {} }) },
      '../lib/useRealtorPaySelection.js': { useRealtorPaySelection: () => ({ selection: null }) },
    },
    { reactOverride: mockReact, globals: { document: fakeDoc } },
  );

  const render = () => {
    stateIndex = 0;
    return renderToStaticMarkup(
      React.createElement(OwnerMod.People, {
        deal: { id: 'deal-001', slug: 'sample-deal', title: '123 Oak Ave' },
      }),
    );
  };

  return {
    render,
    runEffects: async () => {
      const fns = effects.splice(0);
      for (const fn of fns) fn();
      await new Promise((r) => setTimeout(r, 10));
    },
    getMemberCalls: () => memberCalls,
    getRefreshCalls: () => refreshCalls,
    fireVisibility: async () => {
      for (const fn of docListeners.get('visibilitychange') || []) fn();
      await new Promise((r) => setTimeout(r, 10));
    },
  };
}

test('People retries an empty member list after refreshing the session', async () => {
  const h = loadPeopleHarness({
    memberResults: [
      { data: [], error: null },
      { data: [{ id: 'm1', email: 'alex@example.com', role: 'realtor', display_name: 'Alex Rivera', created_at: '2026-01-01T00:00:00Z' }], error: null },
    ],
  });
  h.render();
  await h.runEffects();
  assert.equal(h.getRefreshCalls(), 1, 'empty initial result triggers refreshSession()');
  assert.equal(h.getMemberCalls(), 2, 'retries commercial_members query after refresh');
  const html = h.render();
  assert.match(html, /Alex Rivera/);
});

test('People reloads on TOKEN_REFRESHED and visibilitychange', async () => {
  const authListeners = [];
  const h = loadPeopleHarness({
    memberResults: [
      { data: [{ id: 'm1', email: 'alex@example.com', role: 'realtor', name: 'Alex Rivera', created_at: '2026-01-01T00:00:00Z' }], error: null },
    ],
    authListeners,
  });
  h.render();
  await h.runEffects();
  const afterInitial = h.getMemberCalls();
  assert.ok(authListeners.length >= 1, 'registers onAuthStateChange listener');

  authListeners[0]('TOKEN_REFRESHED');
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(h.getMemberCalls() > afterInitial, 'TOKEN_REFRESHED triggers reload');

  const afterToken = h.getMemberCalls();
  await h.fireVisibility();
  assert.ok(h.getMemberCalls() > afterToken, 'visibilitychange triggers reload');
});

test('People shows an error message instead of "Only you so far" when loading fails', async () => {
  const h = loadPeopleHarness({
    memberResults: [{ data: null, error: { message: 'network error' } }],
  });
  h.render();
  await h.runEffects();
  const html = h.render();
  assert.match(html, /Couldn&#x27;t load people|Couldn't load people/);
  assert.doesNotMatch(html, /Only you so far/);
});
