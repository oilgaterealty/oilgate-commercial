import test from 'node:test';
import assert from 'node:assert/strict';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadJsx, SHELL_STUB } from './helpers/loadJsx.mjs';
import * as dealmath from '../src/acquisitions/lib/dealmath.js';
import * as glossaryLib from '../src/acquisitions/lib/glossary.js';
import * as realtorFeeLib from '../src/acquisitions/lib/realtorFee.js';
import * as realtorPayLib from '../src/acquisitions/lib/realtorPaySelection.js';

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

test('Seller view renders Clean Buyout upfront, Buyer-paid 3% commission, collapsed Alt Offer toggle, and zero forbidden leaks', () => {
  const SellerMod = loadJsx('src/acquisitions/views/Seller.jsx', {
    '../lib/supabase.js': { supabase: { from: () => noopQuery, rpc: () => Promise.resolve({ data: null, error: null }) } },
    '../lib/people.js': { buyerName: () => 'Buyer', sellerName: () => 'Seller' },
    '../components/Shell.jsx': SHELL_STUB,
    '../components/Files.jsx': { Uploader: () => null, FileList: () => null, useUploads: () => [[], () => {}] },
    '../components/Photos.jsx': { Cover: () => null, SellerGallery: () => null, useDealGallery: () => ({ items: [] }) },
    '../components/Messages.jsx': { __esModule: true, default: () => null, sendToOwner: async () => null, useSellerMessagesTo: () => 'realtor' },
    '../components/LoanPosition.jsx': { __esModule: true, default: () => null },
    '../components/LeadOfferCard.jsx': { __esModule: true, LeadOfferCard: () => null, ExecutionPlanCard: () => null, SellerProtectionsCard: () => null },
    '../components/OverlaySheet.jsx': { InPagePanel: () => null, DealRoomPanel: () => null, OverviewActionButtons: () => null },
    '../components/UnitGallery.jsx': { __esModule: true, default: () => null },
    '../lib/sheetBadges.js': { useSheetBadges: () => ({ docBadge: 0, msgBadge: 0, markDocsSeen: () => {}, markMsgsSeen: () => {} }) },
    '../lib/visibility.js': { seenBy: (_r, rows) => rows || [] },
  });

  const html = renderToStaticMarkup(
    React.createElement(SellerMod.default, {
      deal: DEAL,
      me: ME,
      preview: false,
      liveSummary: { cleanBuyoutPrice: 320000 },
    }),
  );

  assert.match(html, /The offer: Clean Buyout/);
  assert.match(html, /Buyer covers the 3% realtor commission — you pay \$0/);
  assert.match(html, /Alt Offer: Seller Financing/);
  assert.match(html, /data-alt-seller-financing-toggle/);
  assert.match(html, /Alt Offer/);
  assert.doesNotMatch(html, /\bbridge\b|Plan 1B|\b1B\b|\byour pay\b|realtorFee|buyer agent fee/i);
});

test('RealtorPayCard renders Buyer-paid commission callout and Offers letterOf/titleOf handle Plan 1A/1B and letter prefixes', () => {
  const RealtorMod = loadJsx('src/acquisitions/views/Realtor.jsx', {
    '../lib/supabase.js': { supabase: { from: () => noopQuery, rpc: () => Promise.resolve({ data: null, error: null }) } },
    '../lib/dealmath.js': dealmath,
    '../lib/realtorFee.js': realtorFeeLib,
    '../lib/realtorPaySelection.js': realtorPayLib,
    '../components/Shell.jsx': SHELL_STUB,
    '../components/Files.jsx': { Uploader: () => null, FileList: () => null, useUploads: () => [[], () => {}] },
    '../components/Photos.jsx': { Cover: () => null, AllPhotos: () => null, useDealGallery: () => ({ items: [] }) },
    '../components/Messages.jsx': { __esModule: true, default: () => null },
    '../components/Activity.jsx': { __esModule: true, default: () => null },
    '../components/Pulse.jsx': { SellerPulse: () => null, AlertsCard: () => null },
    '../components/SellerOffer.jsx': { __esModule: true, default: () => null, useSellerOffer: () => ({ row: null, summary: null }) },
    '../components/DealWorkspace.jsx': { WorkBoard: () => null },
    '../components/Switches.jsx': { __esModule: true, default: () => null, WhatIfNumbers: () => null },
    '../components/OverlaySheet.jsx': { InPagePanel: () => null, DealRoomPanel: () => null, OverviewActionButtons: () => null },
    '../components/UnitGallery.jsx': { __esModule: true, default: () => null },
    '../components/UnitsRentedGuide.jsx': { __esModule: true, default: () => null, isUnitsGuide: () => false },
    '../components/OverviewSummaryCards.jsx': { OverviewCompareCard: () => null, OverviewPlanStepsCard: () => null },
    '../components/DealSnapshotCard.jsx': { __esModule: true, default: () => null },
    '../components/SharedPlanCards.jsx': { __esModule: true, default: () => null },
    './CityRecords.jsx': { __esModule: true, default: () => null },
    '../lib/useDealModel.js': { useDealModel: () => ({ offers: [], base: {}, liveSummary: null }) },
    '../lib/sheetBadges.js': { useSheetBadges: () => ({ docBadge: 0, msgBadge: 0, markDocsSeen: () => {}, markMsgsSeen: () => {} }) },
  });

  const payHtml = renderToStaticMarkup(React.createElement(RealtorMod.RealtorPayCard, { base: { purchasePrice: 320000 } }));
  assert.match(payHtml, /data-realtor-commission-callout/);
  assert.match(payHtml, /Buyer covers your commission · Seller pays \$0/);

  const OffersMod = loadJsx('src/acquisitions/views/Offers.jsx', {
    '../lib/supabase.js': { supabase: { from: () => noopQuery } },
    '../lib/dealmath.js': dealmath,
    '../lib/glossary.js': glossaryLib,
    '../components/Shell.jsx': SHELL_STUB,
    '../components/GlossaryTerm.jsx': { Abbr: ({ children, term }) => children || term, GlossaryText: ({ text }) => text ?? null },
    '../components/UnitsRentedGuide.jsx': { __esModule: true, default: () => null, isUnitsGuide: () => false },
    '../components/DealSnapshotCard.jsx': { __esModule: true, default: () => null },
    '../components/SharedPlanCards.jsx': { __esModule: true, default: () => null },
    '../lib/useDealModel.js': { useDealModel: () => ({ offers: [], base: {}, liveSummary: null }) },
  });

  assert.equal(OffersMod.letterOf({ name: 'Plan 1A: Bridge Loan' }, 0), '1A');
  assert.equal(OffersMod.letterOf({ name: 'Plan 1B: Seller Financing' }, 1), '1B');
  assert.equal(OffersMod.letterOf({ name: 'A: Master Lease' }, 0), 'A');
  assert.equal(OffersMod.letterOf({ name: 'E: Cash Buyout' }, 4), 'E');
  assert.equal(OffersMod.titleOf({ name: 'Plan 1A: Bridge Loan' }), 'Bridge Loan');
  assert.equal(OffersMod.titleOf({ name: 'A: Master Lease' }), 'Master Lease');
});
