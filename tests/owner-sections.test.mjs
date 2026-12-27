// Owner page: one section per tab so Overview is short; sticky jump bar reaches everything.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadJsx, SHELL_STUB } from './helpers/loadJsx.mjs';
import { sharedRefiStory } from '../src/acquisitions/lib/dealmath.js';

const DEAL = { id: 'deal-001', slug: 'oak-ave', title: '123 Oak Ave', address: '123 Oak Ave, Springfield, OH' };
const ME = { uid: 'u-1', email: 'alex@example.com', name: 'Alex Rivera' };

const noopQuery = {
  select() { return noopQuery; },
  eq() { return noopQuery; },
  order() { return noopQuery; },
  limit() { return noopQuery; },
  maybeSingle() { return Promise.resolve({ data: null, error: null }); },
  then(resolve) { return Promise.resolve({ data: [], error: null }).then(resolve); },
};

test('JumpNav renders one-section-at-a-time CSS rule and marks active section with aria-current="location"', () => {
  const ShellMod = loadJsx('src/acquisitions/components/Shell.jsx', {
    'react-dom': { createPortal: () => null },
    '../lib/supabase.js': { supabase: {} },
    './Dictation.jsx': { DictatedField: (p) => React.createElement('input', p) },
    './GlossaryTerm.jsx': { Abbr: ({ children, term }) => children || term, GlossaryText: ({ text }) => text ?? null, normalizeGlossaryKey: (t) => t },
  });

  const html = renderToStaticMarkup(
    React.createElement(ShellMod.JumpNav, {
      sections: [
        ['overview', 'Overview'],
        ['offers', 'Offers'],
        ['deal-room', 'Docs +'],
      ],
      active: 'offers',
      onJump: () => {},
      base: '#/d/oak-ave',
    }),
  );

  assert.match(html, /\[data-section\]:not\(\[data-section="offers"\]\)\{display:none!important\}/);
  assert.match(html, /data-nav-key="offers"[^>]*aria-current="location"/);
  assert.doesNotMatch(html, /data-nav-key="overview"[^>]*aria-current="location"/);
});

test('Owner renders consolidated tabs with Overview active by default', () => {
  const OwnerMod = loadJsx('src/acquisitions/views/Owner.jsx', {
    '../lib/supabase.js': { supabase: { from: () => noopQuery, rpc: () => Promise.resolve({ data: [], error: null }), auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } } },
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
  });

  const html = renderToStaticMarkup(
    React.createElement(OwnerMod.default, { deal: DEAL, me: ME, tab: '' }),
  );

  for (const label of ['Overview', 'Offers', 'Walkthrough', 'Tenants', 'Docs +']) {
    assert.ok(html.includes(label), `Owner JumpNav must include ${label}`);
  }
  assert.match(html, /aria-current="location"[^>]*>Overview/);
});

test('sharedRefiStory hides buyer refi cash-out and shows seller paid back in full', () => {
  const story = {
    headline: { moneyIn: { label: 'a' }, cashOut: { label: 'b' }, sellerTotal: { label: 'c' }, maxSellerAtRefi: { label: 'd' } },
    steps: [{ num: 6, title: 'Refinance', lines: [{ label: 'Loan', value: '$1' }, { label: 'Pays seller', value: '$320,000' }, { label: 'You bring $5,000', big: true }] }],
  };
  const s = sharedRefiStory(story);
  assert.equal(s.headline.cashOut, null);
  assert.equal(s.headline.maxSellerAtRefi, null);
  assert.deepEqual(s.steps[0].lines.map((l) => l.label), ['Paid back in full']);
  assert.equal(s.steps[0].title, 'Seller paid back');
});
