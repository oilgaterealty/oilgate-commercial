import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';
import * as JsxRuntime from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  BASE_DEFAULTS,
  KNOWN_BASE,
  STRUCTURES,
  applyGuideRefi,
  buildLeadStory,
  evaluate,
  operating,
  sharedRefiStory,
} from '../src/lib/dealmath.js';
import { buildLeadGuide, offerSellerSummary } from '../src/lib/dealplan.js';
import { GLOSSARY } from '../src/lib/glossary.js';
import { buildSharedPlanCompare } from '../src/lib/sharedOfferCompare.js';
import { seenBy } from '../src/lib/visibility.js';
import * as loanFieldsMod from '../src/lib/loanFields.js';
import { translateSellerCopy, voiceForRole } from '../src/lib/voice.js';
import { TEAM_INPUT_MOCKS } from './team-input-mocks.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function loadJsx(rel, mocks = {}) {
  mocks = { ...TEAM_INPUT_MOCKS, ...(mocks || {}) };
  const src = read(rel);
  const { code } = esbuild.transformSync(src, {
    loader: rel.endsWith('.jsx') ? 'jsx' : 'js',
    format: 'cjs',
    jsx: 'automatic',
    sourcefile: rel,
  });
  const mod = { exports: {} };
  const fn = new Function('require', 'module', 'exports', code);
  fn((id) => {
    if (id === 'react') return React;
    if (id === 'react/jsx-runtime') return JsxRuntime;
    if (Object.prototype.hasOwnProperty.call(mocks, id)) return mocks[id];
    throw new Error(`Unexpected import ${id} in ${rel}`);
  }, mod, mod.exports);
  return mod.exports;
}

function makeShellWithGlossary() {
  const OverlayTrigger = ({ children, label, lines = [], className = '' }) =>
    React.createElement('button', { type: 'button', 'aria-label': label || undefined, 'data-overlay': (lines || []).join(' | '), className }, children);
  const glossaryMod = loadJsx('src/components/Shell.jsx', {
    '../lib/people.js': { buyerName: () => 'Buyer', possessive: () => "Buyer's" },
    '../lib/supabase.js': { supabase: {} },
    './Dictation.jsx': { DictatedField: (p) => React.createElement('input', p) },
    './og-id-install.tsx': { OgIdInstallButton: () => React.createElement('button', { type: 'button' }, 'Install App') },
    './og-id-help.tsx': { OgIdHelpButton: () => React.createElement('button', { type: 'button' }, 'Get Help / Report Issue') },
    'react-dom': { createPortal: () => null },
    '../lib/voice.js': { voiceForRole, translateSellerCopy },
    '../lib/glossary.js': {
      GLOSSARY,
      abbrLines: (term, extra = []) => {
        const g = GLOSSARY[term];
        return g ? [`${g.full}: ${g.text}`, ...extra.filter(Boolean)] : extra.filter(Boolean);
      },
    },
  });
  return {
    ...glossaryMod,
    Badge: ({ children, tone = 'none' }) => React.createElement('span', { 'data-badge': tone }, children),
    Button: ({ children, ...p }) => React.createElement('button', p, children),
    Card: ({ children, className = '' }) => React.createElement('section', { className }, children),
    CardTitle: ({ children, aside }) => React.createElement('div', null, React.createElement('h2', null, children), aside || null),
    Empty: ({ children }) => React.createElement('p', null, children),
    Field: (p) => React.createElement('input', p),
    InfoTip: ({ label, lines = [] }) => React.createElement('button', { type: 'button', 'aria-label': label, 'data-overlay': lines.join(' | ') }, 'i'),
    OverlayTrigger,
    Abbr: (props) => React.createElement(glossaryMod.Abbr, { ...props, Trigger: OverlayTrigger }),
    GlossaryText: (props) => React.createElement(glossaryMod.GlossaryText, { ...props, Trigger: OverlayTrigger }),
    normalizeGlossaryKey: glossaryMod.normalizeGlossaryKey,
    voiceForRole,
    translateSellerCopy,
  };
}

const CHARLOTTE_BASE = {
  ...BASE_DEFAULTS,
  units: 10,
  rent: 1000,
  vacancyPct: 5,
  taxes: 10000,
  insurance: 7500,
  waterMo: 1000,
  emptyUnitUtilMo: 120,
  reservesPerUnit: 0,
  rehab: 100000,
  contingency: 20000,
  purchasePrice: 275000,
  valueCapRate: 9,
  refiRate: 7.5,
  refiYears: 30,
  refiLtv: 75,
  refiDscr: 1.25,
  refiFeesFlat: 15000,
  refiFeesPct: 0,
  opex: {
    waterBillBackPct: 75,
    wifiRentAddPerUnit: 30,
    wifiExpenseMo: 95,
    insuranceAnnual: 7500,
    taxesAnnual: 10000,
    mgmtFlatAnnual: 1200,
    adminAnnual: 0,
    turnsAnnual: 0,
    waterSewerTrashAnnual: 12000,
  },
  laundry: {
    enabled: true,
    stacks: 2,
    pricePerLoad: 3,
    loadsPerUnitPerWeek: 4,
    utilityPerLoad: 0.75,
    cardSharePct: 100,
    cardFeePct: 3.95,
    readerFeesAnnual: 216,
    repairsPerStackAnnual: 0,
  },
};

const CHARLOTTE_PLAN = {
  months: 18,
  refiMonth: 12,
  contingency: 20000,
  lenderRate: 11,
  lenderPointsPct: 2,
  units: Array.from({ length: 10 }, (_, i) => ({ id: String(i + 1), ready: i < 2 ? 0 : Math.min(8, i - 1), occupied: i < 2, rehab: i < 2 ? 0 : 10000 })),
  costs: [
    { start: 1, end: 1, cost: 80000, label: 'Units & building repairs', group: 'units' },
  ],
};

const CHARLOTTE_LEAD_WRAP = {
  id: 'wrap-1a',
  name: '1A: Seller financing',
  structure: 'wrap',
  is_lead: true,
  inputs: {
    note: 275000,
    rate: 6.5,
    amortYears: 25,
    closing: 5000,
    billsFromRent: true,
    renoFromSeller: true,
    renoRate: 8,
  },
};

test('1. Hotfix: Owner Docs shows every non-photo upload while non-owners keep seenBy permissions + 0045 renames income statement', () => {
  const ShellStub = makeShellWithGlossary();
  const FilesMod = loadJsx('src/components/Files.jsx', {
    './Dictation.jsx': { DictatedField: (p) => React.createElement('input', p) },
    './og-id-install.tsx': { OgIdInstallButton: () => React.createElement('button', { type: 'button' }, 'Install App') },
    './og-id-help.tsx': { OgIdHelpButton: () => React.createElement('button', { type: 'button' }, 'Get Help / Report Issue') },
    './PhotoViewer.jsx': { __esModule: true, default: () => null },
    '../lib/format.js': { roleLabel: (r) => r, when: () => '' },
    '../lib/v63.js': { seenByLabel: () => '' },
    '../lib/supabase.js': { supabase: {} },
    '../lib/visibility.js': { ROLES: [], seenBy },
    './Shell.jsx': ShellStub,
  });

  const rows = [
    { id: 'c4b1123b-938a-4771-b7ca-a85602b88739', kind: 'document', file_name: 'Owner doc.pdf', visibility: 'team', audience: [] },
    { id: '29789a52-4f0c-400b-a21f-074c52d9f653', kind: 'document', file_name: 'Income statement - Jul-Sep 2026 (seller)', visibility: 'seller', audience: ['reviewer', 'viewer', 'realtor'] },
    { id: 'weird-other-kind', kind: 'spreadsheet', file_name: 'Rent roll.xlsx', visibility: 'team', audience: [] },
    { id: 'ab8154d4-306b-44ef-bcb8-0f951fd58dc1', kind: 'photo', file_name: 'unit1.jpg', visibility: 'seller', audience: ['viewer'] },
  ];

  // Owner Docs lists EVERY non-photo upload regardless of visibility/audience
  const ownerDocs = FilesMod.filterUploadsForFiles(rows, 'document');
  assert.deepEqual(ownerDocs.map((r) => r.id), [
    'c4b1123b-938a-4771-b7ca-a85602b88739',
    '29789a52-4f0c-400b-a21f-074c52d9f653',
    'weird-other-kind',
  ]);
  assert.equal(FilesMod.filterUploadsForFiles(rows, 'photo').length, 1);

  // Non-owner visibility rules remain unchanged
  assert.equal(seenBy('seller', rows).some((r) => r.id === 'c4b1123b-938a-4771-b7ca-a85602b88739'), false);
  assert.equal(seenBy('seller', rows).some((r) => r.id === '29789a52-4f0c-400b-a21f-074c52d9f653'), true);
  assert.equal(seenBy('lender', rows).some((r) => r.id === '29789a52-4f0c-400b-a21f-074c52d9f653'), false);

  // Owner.jsx wires only="document" and r.kind !== 'photo'
  const ownerSrc = read('src/views/Owner.jsx');
  assert.match(ownerSrc, /only="document"/);
  assert.match(ownerSrc, /r\.kind !== 'photo'/);

  // Migration 0045 renames id 29789a52... and preserves non-owner RLS while adding commercial_is_owner()
  const sql = read('supabase/migrations/0045_charlotte_next_round.sql');
  assert.match(sql, /29789a52-4f0c-400b-a21f-074c52d9f653/);
  assert.match(sql, /Income statement - Jul-Sep 2026 \(seller\)/);
  assert.match(sql, /public\.commercial_is_owner\(\)/);
});

test('2. Shared Glossary: Abbr & GlossaryText make all 8 standard acronyms tappable without nested buttons', () => {
  const ShellStub = makeShellWithGlossary();
  const sample = 'NOI ARV LTV LTC DSCR IO Cap rate P&I';
  const html = renderToStaticMarkup(React.createElement(ShellStub.GlossaryText, { text: sample })).replace(/&amp;/g, '&');
  for (const key of ['NOI', 'ARV', 'LTV', 'LTC', 'DSCR', 'IO', 'Cap', 'P&I']) {
    assert.match(html, new RegExp(GLOSSARY[key].full.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `Missing overlay for ${key}`);
  }
  const btnMatches = html.match(/<button/g) || [];
  assert.equal(btnMatches.length, 8);
});

test('3. Role Voice ("tense"): Seller, Owner, Reviewer, and Realtor stay strictly in their own POV', () => {
  const ShellStub = makeShellWithGlossary();
  const LeadOfferCardMod = loadJsx('src/components/LeadOfferCard.jsx', { './Shell.jsx': ShellStub });
  const UnitsGuideMod = loadJsx('src/components/UnitsRentedGuide.jsx', {
    './CostSummary.jsx': { __esModule: true, default: () => null },
    './Shell.jsx': ShellStub,
    '../lib/dealmath.js': { money: (n) => `$${Math.round(n || 0).toLocaleString('en-US')}` },
  });
  const LoanPosMod = loadJsx('src/components/LoanPosition.jsx', {
    '../lib/people.js': { buyerName: () => 'Buyer' },
    '../lib/supabase.js': { supabase: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) }) } },
    './Shell.jsx': ShellStub,
    './Messages.jsx': { sendToOwner: async () => null },
    '../lib/loanFields.js': loanFieldsMod,
  });

  const summary = offerSellerSummary(CHARLOTTE_LEAD_WRAP, CHARLOTTE_BASE, CHARLOTTE_PLAN, [], false);
  const guide = buildLeadGuide(CHARLOTTE_BASE, CHARLOTTE_PLAN, CHARLOTTE_LEAD_WRAP);

  // Seller: first-person for seller, never buyer labels
  const sellerOfferHtml = renderToStaticMarkup(React.createElement(LeadOfferCardMod.LeadOfferCard, {
    deal: { id: 'd1', slug: 'charlotte', seller_content: {} },
    content: {},
    summary,
    sellerOnly: true,
    role: 'seller',
  }));
  const sellerProtHtml = renderToStaticMarkup(React.createElement(LeadOfferCardMod.SellerProtectionsCard, {
    content: { protections: ['Paid off at closing'] },
    role: 'seller',
  }));
  const sellerLoanHtml = renderToStaticMarkup(React.createElement(LoanPosMod.default, {
    deal: { id: 'd1' },
    role: 'seller',
  }));
  assert.match(sellerOfferHtml, /Paid to you/);
  assert.match(sellerOfferHtml, /added to your payoff/);
  assert.match(sellerProtHtml, /Your protections/);
  assert.match(sellerLoanHtml, /Your current loan/);
  assert.doesNotMatch(sellerOfferHtml, /Buyer’s cash in|Bridge|1B/);

  // Realtor: never seller first-person ("Paid to you", "Your protections", "Your monthly payment", "added to your payoff")
  const realtorOfferHtml = renderToStaticMarkup(React.createElement(LeadOfferCardMod.LeadOfferCard, {
    deal: { id: 'd1', slug: 'charlotte', seller_content: {} },
    content: {},
    summary,
    sellerOnly: false,
    role: 'realtor',
  }));
  const realtorProtHtml = renderToStaticMarkup(React.createElement(LeadOfferCardMod.SellerProtectionsCard, {
    content: { protections: ['Paid off at closing'] },
    role: 'realtor',
  }));
  const realtorPlanHtml = renderToStaticMarkup(React.createElement(LeadOfferCardMod.ExecutionPlanCard, {
    content: {},
    summary,
    sellerOnly: false,
    role: 'realtor',
  }));
  assert.match(realtorOfferHtml, /Paid to the seller/);
  assert.match(realtorOfferHtml, /Seller’s monthly payment/);
  assert.match(realtorProtHtml, /Seller’s protections/);
  assert.doesNotMatch(realtorOfferHtml + realtorProtHtml + realtorPlanHtml, /\b(Paid to you|Your protections|Your monthly payment|Your purchase note|added to your payoff|You put in nothing|You fund)\b/i);

  // Non-owner UnitsRentedGuide never gets buyer "you"
  const reviewerGuideHtml = renderToStaticMarkup(React.createElement(UnitsGuideMod.default, { guide, role: 'reviewer', shared: false }));
  const ownerGuideHtml = renderToStaticMarkup(React.createElement(UnitsGuideMod.default, { guide, role: 'owner', shared: false }));
  assert.match(reviewerGuideHtml, /Buyer nets/);
  assert.match(reviewerGuideHtml, /Left for buyer/);
  assert.doesNotMatch(reviewerGuideHtml, /\bYou net\b|\bLeft for you\b/);
  assert.match(ownerGuideHtml, /You net/);
  assert.match(ownerGuideHtml, /Left for you/);
});

test('4. Plan steps add up on screen: Step 1 $275k original, Step 5 remaining balance, Step 3 plain sentences, Step 4 & Step 6 math', () => {
  const guide = buildLeadGuide(CHARLOTTE_BASE, CHARLOTTE_PLAN, CHARLOTTE_LEAD_WRAP);
  const ev = evaluate('wrap', CHARLOTTE_LEAD_WRAP.inputs, CHARLOTTE_BASE);
  const rawStory = buildLeadStory('wrap', ev, { base: CHARLOTTE_BASE, role: 'reviewer' });
  const story = applyGuideRefi(rawStory, guide.refi, guide, { role: 'reviewer' });

  const numOf = (s) => +String(s || '').replace(/[^0-9.-]/g, '');
  const s1 = story.steps.find((s) => s.title === 'Take over');
  const s3 = story.steps.find((s) => s.title === 'Lease-up');
  const s4 = story.steps.find((s) => s.title === 'Full');
  const s5 = story.steps.find((s) => s.title === 'Refinance');
  const s6 = story.steps.find((s) => s.title === 'After');

  // Step 1 shows original $275,000 purchase note, Step 5 shows remaining balance (< $275,000)
  assert.equal(numOf(s1.lines.find((l) => l.label === 'Seller financing: purchase note')?.value), 275000);
  const payoffBal = numOf(s5.lines.find((l) => l.label === 'Purchase note')?.value);
  assert.ok(payoffBal > 270000 && payoffBal < 275000, `Expected amortized balance < 275000, got ${payoffBal}`);
  assert.ok(s5.lines.some((l) => l.label === 'Refi fees' && l.value === '$15,000'));

  // Step 3 Lease-up uses plain sentences
  assert.ok(s3.lines.some((l) => /Rent pays building bills first, then both seller notes\./.test(l.label)));

  // Step 4 Full lists every income & expense line and adds up to Left over
  const rentIn = numOf(s4.lines.find((l) => l.label === 'Rent in')?.value);
  const wbb = numOf(s4.lines.find((l) => l.label === 'Water bill-back')?.value);
  const laundry = numOf(s4.lines.find((l) => l.label === 'Laundry')?.value);
  const running = numOf(s4.lines.find((l) => l.label === 'Running costs')?.value);
  const bothNotes = numOf(s4.lines.find((l) => l.label === 'Both note payments')?.value);
  const leftLine = s4.lines.find((l) => l.tone);
  const fullLeft = numOf(leftLine?.value) * (/Short/.test(leftLine?.label || '') ? -1 : 1);
  assert.ok(wbb > 0 && laundry > 0);
  assert.ok(Math.abs((rentIn + wbb + laundry - running - bothNotes) - fullLeft) <= 2);

  // Step 6 After shows NOI, New refinance loan (P&I), Left over, and Cash out at refinance
  const noiMo = numOf(s6.lines.find((l) => l.label === 'NOI')?.value);
  const refiPI = Math.abs(numOf(s6.lines.find((l) => l.label === 'New refinance loan (P&I)')?.value));
  const afterLeftLine = s6.lines.find((l) => /Left over|Short/.test(l.label));
  const afterLeft = numOf(afterLeftLine?.value);
  assert.ok(Math.abs((noiMo - refiPI) - afterLeft) <= 2);
  assert.ok(s6.lines.some((l) => l.label === 'Cash out at refinance'));
});

test('5. Seller (1:48 PM): shows 25-year schedule and remains 100% isolated from 1B/Bridge/lender/refi', () => {
  const summary = offerSellerSummary(CHARLOTTE_LEAD_WRAP, CHARLOTTE_BASE, CHARLOTTE_PLAN, [], false);
  const purchaseTerm = summary.terms.find((t) => t.label === 'Purchase note');
  assert.equal(purchaseTerm?.value, '$275,000 · 6.5% · 25-year schedule');

  const migSql = read('supabase/migrations/0045_charlotte_next_round.sql');
  assert.match(migSql, /\$275,000 · 6\.5% · 25-year schedule/);
  const offerUpdateSql = migSql.slice(migSql.indexOf('update public.commercial_offers'));
  assert.doesNotMatch(offerUpdateSql, /Bridge|1B|lender/i);

  for (const f of ['src/views/Seller.jsx', 'src/components/SellerOffer.jsx', 'src/components/LeadOfferCard.jsx']) {
    assert.doesNotMatch(read(f), /bridge|Plan 1B|\b1B\b|lenderModel|dealplan|offerCompare|sharedOfferCompare|SharedPlanCards/i, f);
  }
});

test('6 & 7. Reviewer & Realtor: like-for-like 1A + 1B stacked cards, no QuickOpinion, CostSummary, tenant all-in cost, locked known facts, single Refi fees', () => {
  const revSrc = read('src/views/Reviewer.jsx');
  assert.doesNotMatch(revSrc, /QuickOpinion|data-quick-opinion/);
  assert.match(revSrc, /<CostSummary/);
  assert.match(revSrc, /Plan 1A · Bridge loan/);
  assert.match(revSrc, /Tenant all-in cost/);

  const offersSrc = read('src/views/Offers.jsx');
  assert.match(offersSrc, /1\. Purchase &amp; financing terms/);
  assert.match(offersSrc, /2\. The plan/);
  assert.match(offersSrc, /3\. Refinance/);
  assert.match(offersSrc, /data-offer-section="purchase-financing-terms"/);
  assert.match(offersSrc, /data-offer-section="the-plan"/);
  assert.doesNotMatch(offersSrc, /data-section="/);
  assert.match(offersSrc, /role === 'owner'[\s\S]*Seller gets \/ mo/);
  assert.match(offersSrc, /KNOWN_BASE\.includes\(k\)/);
  assert.match(offersSrc, /k !== 'refiFeesPct'/);

  // Like-for-like 1A vs 1B comparison via sharedOfferCompare produces valid 1A and 1B cards at same LTV
  const guide = buildLeadGuide(CHARLOTTE_BASE, CHARLOTTE_PLAN, CHARLOTTE_LEAD_WRAP);
  const cmp = buildSharedPlanCompare({
    base: CHARLOTTE_BASE,
    plan: CHARLOTTE_PLAN,
    offer: CHARLOTTE_LEAD_WRAP,
    guide,
    role: 'reviewer',
  });
  assert.equal(cmp.refiLtv, 75);
  assert.equal(cmp.refiFees, 15000);
  assert.equal(cmp.plan1A.purchaseOriginal, 275000);
  assert.equal(cmp.plan1B.purchaseOriginal, 275000);
  assert.ok(cmp.plan1A.commitment > 400000);
  assert.ok(cmp.plan1B.cashOutAtRefi > cmp.plan1A.cashOutAtRefi);

  const ShellStub = makeShellWithGlossary();
  const CardsMod = loadJsx('src/components/SharedPlanCards.jsx', {
    './Shell.jsx': ShellStub,
    './GlossaryTerm.jsx': { GlossaryText: ShellStub.GlossaryText },
    '../lib/dealmath.js': { money: (n) => `$${Math.round(n || 0).toLocaleString('en-US')}` },
  });
  const html = renderToStaticMarkup(React.createElement(CardsMod.default, { compare: cmp, showRefiBlock: true }));
  assert.match(html, /Plan 1A: Bridge \(lender\) loan/);
  assert.match(html, /Plan 1B: Seller financing/);
  assert.match(html, /Buyer’s cash in/);
  assert.match(html, /Refi fees/);
  assert.match(html, /\$15,000/);
  assert.doesNotMatch(html, /% of loan|Paid to you|Your money in|You take home/);

  // Realtor overview & offer view include both 1A and 1B and respect third-person voice
  const realSrc = read('src/views/Realtor.jsx');
  assert.match(realSrc, /Plan 1A · Bridge loan \(clean buyout\)/);
  assert.match(realSrc, /<SharedPlanCards compare=\{sharedCompare\} showRefiBlock bridgeOnly \/>/);
  assert.match(realSrc, /role="realtor" sellerOnly=\{false\}/);
});
