// Design-rule behavioral checks:
// 1. No visible subtext / disclaimers / helper captions / footnotes on live views
// 2. No colored left borders (border-l-2 border-good) on SignInsCard
// 3. Shared Skeleton component renders in loading states
// 4. Confirmed Oilgate Realty brand ink token (#0b2239) in src/index.css
// 5. No month-guess wording anywhere in src/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadJsx, SHELL_STUB } from './helpers/loadJsx.mjs';
import { buildProformaSheetData } from '../src/acquisitions/lib/proformaSheet.js';
import { buildProformaTables } from '../src/acquisitions/lib/proformaTables.js';
import { buildLeadGuide } from '../src/acquisitions/lib/dealplan.js';
import { money } from '../src/acquisitions/lib/dealmath.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');
const walk = (dir) => readdirSync(join(root, dir)).flatMap((name) => {
  const rel = `${dir}/${name}`;
  return statSync(join(root, rel)).isDirectory() ? walk(rel) : [rel];
});

const SAMPLE_BASE = {
  units: 12,
  rent: 1100,
  valueCapRate: 8.5,
  refiRate: 7.25,
  refiYears: 30,
  refiLtv: 75,
  refiDscr: 1.25,
  refiFeesFlat: 12000,
  realtorFeeAmount: 9000,
  opex: {
    taxesAnnual: 14000, insuranceAnnual: 7000, waterSewerTrashAnnual: 10000,
    commonAreaUtilitiesAnnual: 1500, wifiAnnual: 1000, camerasAnnual: 200,
    mgmtHelpAnnual: 1200, repairsMaintPct: 8, reservesPerUnitAnnual: 400,
    snowLawnAnnual: 2400, rentalRegPerUnitAnnual: 15, pestControlAnnual: 0,
    turnoverAnnual: 0, legalAccountingAnnual: 0, vacancyPct: 5,
    wifiRentAddPerUnit: 25, waterBillBackPct: 75, capRate: 8.5,
  },
};
const SAMPLE_PLAN = {
  units: Array.from({ length: 12 }, (_, i) => ({ id: String(i + 1), rehab: 5000, ready: 0, occupied: i === 0 })),
  costs: [{ label: 'Common setup', group: 'systems', cost: 18000 }],
  contingency: 15000,
  refiMonth: 12,
};
const SAMPLE_OFFER = {
  structure: 'wrap',
  inputs: { note: 320000, rate: 6.5, amortYears: 25, renoFromSeller: true, renoRate: 8, closing: 5000, billsFromRent: true },
};

test('ProformaSheetView renders native tables with zero visible helper subtext or footnotes', () => {
  const mod = loadJsx('src/acquisitions/components/ProformaSheetView.jsx', {
    './Shell.jsx': SHELL_STUB,
    '../lib/proformaSheet.js': { buildProformaSheetData, rentCompBenchmarks: [] },
    '../lib/proformaTables.js': { buildProformaTables },
    '../lib/dealmath.js': { money },
    '../lib/useDealModel.js': { useDealModel: () => ({ base: null, plan: null, offers: null }) },
    '../lib/supabase.js': { supabase: {} },
  });

  const html = renderToStaticMarkup(
    React.createElement(mod.NativeProformaSheet, {
      base: SAMPLE_BASE,
      plan: SAMPLE_PLAN,
      offer: SAMPLE_OFFER,
      guide: buildLeadGuide(SAMPLE_BASE, SAMPLE_PLAN, SAMPLE_OFFER),
      role: 'owner',
    }),
  );

  for (const banned of [
    'Live numbers from this deal',
    'Open in Google Sheets to edit',
    'Changes here update automatically',
  ]) {
    assert.ok(!html.includes(banned), `ProformaSheetView leaked subtext: ${banned}`);
  }

  // Loading state renders shared Skeleton
  const loadingHtml = renderToStaticMarkup(
    React.createElement(mod.default, { deal: { id: 'deal-001', slug: 'oak-ave' }, role: 'owner' }),
  );
  assert.match(loadingHtml, /data-skeleton=/);
  assert.doesNotMatch(loadingHtml, /Loading…/);
});

test('SignInsCard renders with neutral highlight and zero colored left borders (border-l-2)', () => {
  const noopQ = {
    select() { return noopQ; }, eq() { return noopQ; }, order() { return noopQ; },
    limit() { return noopQ; }, maybeSingle() { return Promise.resolve({ data: null, error: null }); },
    then(r) { return Promise.resolve({ data: [], error: null }).then(r); },
  };
  const OwnerMod = loadJsx('src/acquisitions/views/Owner.jsx', {
    '../lib/supabase.js': { supabase: { from: () => noopQ, rpc: () => Promise.resolve({ data: [], error: null }), auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } } },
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
    React.createElement(OwnerMod.SignInsCard, {
      rows: [
        { email: 'alex@example.com', display_name: 'Alex Rivera', role: 'realtor', event: 'sign_in', at: '2026-06-01T15:00:00Z' },
        { email: 'sam@example.com', display_name: 'Sam Lee', role: 'lender', event: 'sign_up', at: '2026-06-01T14:00:00Z' },
      ],
    }),
  );

  assert.match(html, /Alex Rivera/);
  assert.doesNotMatch(html, /border-l-2/);
  assert.doesNotMatch(html, /border-l-4/);
});

test('Shared Skeleton component renders accessible status placeholder across variants', () => {
  const SkelMod = loadJsx('src/acquisitions/components/Skeleton.jsx', {});
  for (const variant of ['lines', 'media', 'bar']) {
    const html = renderToStaticMarkup(React.createElement(SkelMod.default, { variant, label: 'Loading deal' }));
    assert.match(html, /role="status"/);
    assert.match(html, /aria-label="Loading deal"/);
    assert.match(html, new RegExp(`data-skeleton="${variant}"`));
  }
});

test('Brand ink token uses confirmed Oilgate Realty ink #0b2239 (never placeholder #14213d)', () => {
  const css = read('src/index.css');
  assert.match(css, /--color-ink:\s*#0b2239/i);
  assert.doesNotMatch(css, /#14213d/i);
});

test('no month-guess wording anywhere in src', () => {
  const banned = ['example pace', 'Months until we can buy', 'Refinance month', 'Expected refinance (Month'];
  for (const file of walk('src').filter((f) => /\.(jsx?|mjs|css|html)$/.test(f))) {
    const text = read(file);
    for (const phrase of banned) assert.ok(!text.includes(phrase), `${file} contains "${phrase}"`);
  }
});
