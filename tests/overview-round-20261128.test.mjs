import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GLOSSARY, abbrLines } from '../src/acquisitions/lib/glossary.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (rel) => readFileSync(join(root, rel), 'utf8');

test('Overview round: one-line header across PropertyHead, Shell, and OpenViewer without leaking owner-only info', () => {
  const shell = read('src/acquisitions/components/Shell.jsx');
  assert.match(shell, /PropertyHead[\s\S]*?flex min-w-0 flex-nowrap items-center/);
  assert.match(shell, /whitespace-nowrap[^>]*>\{deal\.title\}<\/a>\s*\{city && <span className="[^"]*truncate whitespace-nowrap/);

  const openViewer = read('src/views/OpenViewer.jsx');
  assert.match(openViewer, /flex min-w-0 flex-nowrap items-center/);
  assert.match(openViewer, /whitespace-nowrap[^>]*>\s*\{deal\.title \|\| deal\.address\}/);
  assert.doesNotMatch(openViewer, /PropertyHead|InfoTip|buyerTag|sellerTag|Buyer and seller/);
});

test('Overview round: final tab lists and Docs + tab replace OverviewActionButtons on every role', () => {
  const owner = read('src/acquisitions/views/Owner.jsx');
  assert.match(owner, /\['overview', 'Overview'\],\s*\['offers', 'Offers'\],\s*\['walkthrough', 'Walkthrough'\],\s*\['tenants', 'Tenants'\],\s*\['sheet', 'Sheet'\],\s*\['deal-room', 'Docs \+'\]/);

  const seller = read('src/acquisitions/views/Seller.jsx');
  assert.match(seller, /\['offer', 'The Offer'\],\s*\['loan', 'Your Loan'\],\s*\['deal-room', 'Docs \+'\]/);
  assert.doesNotMatch(seller, /c\.headline|CityRecords|city-records|Comps/);

  const lender = read('src/acquisitions/views/Lender.jsx');
  assert.match(lender, /\['overview', 'Overview'\],\s*\['terms', 'Your Terms'\],\s*\['plan', 'The Plan'\],\s*\['comps', 'Comps'\],\s*\['sheet', 'Sheet'\],\s*\['deal-room', 'Docs \+'\]/);
  assert.doesNotMatch(lender, /units · \{pkg\.lens\.title\}|pkg\.units/);

  const reviewer = read('src/acquisitions/views/Reviewer.jsx');
  assert.match(reviewer, /\[\s*\['overview', 'Overview'\],\s*\['offers', 'The Offer'\],\s*\['comps', 'Comps'\],\s*\['sheet', 'Sheet'\],\s*\['deal-room', 'Docs \+'\],?\s*\]/);
  assert.match(reviewer, /viewer\s*\?\s*\[\['overview', 'Overview'\]\]/);

  const realtor = read('src/acquisitions/views/Realtor.jsx');
  assert.match(realtor, /\['overview', 'Overview'\],\s*\['offers', 'The Offer'\],\s*\['walkthrough', 'Walkthrough'\],\s*\['deal-room', 'Docs \+'\]/);

  for (const f of ['src/acquisitions/views/Dashboard.jsx', 'src/acquisitions/views/Seller.jsx', 'src/acquisitions/views/Lender.jsx', 'src/acquisitions/views/Reviewer.jsx', 'src/acquisitions/views/Realtor.jsx']) {
    assert.doesNotMatch(read(f), /<OverviewActionButtons/, `${f} still renders OverviewActionButtons`);
  }
});

test('Overview round: Seller Docs + keeps strict isolation (Docs + Messages only, never Records or Comps)', () => {
  const seller = read('src/acquisitions/views/Seller.jsx');
  const dealRoomSlice = seller.slice(seller.indexOf('dealRoomTabs'));
  assert.match(dealRoomSlice, /key:\s*'documents',\s*label:\s*'Docs'/);
  assert.match(dealRoomSlice, /key:\s*'messages',\s*label:\s*'Messages'/);
  assert.doesNotMatch(dealRoomSlice, /city-records|Records|Comps/i);
});

test('Overview round: standard abbreviations with tap overlays, compact tile grids, and half-height hero', () => {
  for (const key of ['NOI', 'ARV', 'LTV', 'LTC', 'DSCR', 'IO', 'Cap']) {
    assert.ok(GLOSSARY[key]?.text, `Missing glossary entry for ${key}`);
    assert.ok(abbrLines(key).length >= 1);
  }

  const dashboard = read('src/acquisitions/views/Dashboard.jsx');
  assert.match(dashboard, /abbrLines\('ARV'/);
  assert.match(dashboard, /abbrLines\('NOI'\)/);
  assert.match(dashboard, /flex-nowrap items-center gap-1 overflow-x-auto/);
  assert.doesNotMatch(dashboard, /Value after repairs|Status<\/Tile>/);

  const reviewer = read('src/acquisitions/views/Reviewer.jsx');
  const revOverview = reviewer.slice(reviewer.indexOf('id="sec-overview"'), reviewer.indexOf('id="sec-offers"'));
  assert.doesNotMatch(revOverview, /The property|>Address<|Yearly profit before payments|Value after repairs|Yearly return on value/);
  assert.match(revOverview, />Purchase price</);
  assert.doesNotMatch(revOverview, /Seller’s latest offer|base\.askPrice/);
  assert.match(revOverview, /abbrLines\('NOI'\)/);
  assert.match(revOverview, /abbrLines\('ARV'/);
  assert.match(revOverview, /abbrLines\('Cap'\)/);
  assert.doesNotMatch(reviewer, /QuickOpinion|data-quick-opinion/);
  assert.match(revOverview, /<CostSummary/);
  assert.match(revOverview, /Plan 1A · Bridge loan/);
  assert.match(revOverview, /Tenant all-in cost/);

  const realtor = read('src/acquisitions/views/Realtor.jsx');
  const realOverview = realtor.slice(realtor.indexOf('function RealtorOverview'), realtor.indexOf('export default function Realtor'));
  assert.doesNotMatch(realOverview, />Address</);
  assert.match(realOverview, /grid-cols-2 gap-2 text-sm sm:grid-cols-3/);

  const openViewer = read('src/views/OpenViewer.jsx');
  assert.match(openViewer, /h-20 w-full object-cover sm:h-24/);
  assert.match(read('src/acquisitions/views/Reviewer.jsx'), /<Cover items=\{gallery\.items\} compact initialGrid=\{!viewer\}/);
});

test('Overview round: Reviewer, Realtor, and Lender fill Overview cleanly with collapsed summary cards and no subtext', async () => {
  const cardsSrc = read('src/acquisitions/components/OverviewSummaryCards.jsx');
  assert.doesNotMatch(cardsSrc, /<p\b|<small\b|<caption\b|dealplan\.js|CityRecords|owner_notes|WorkBoard/);

  const reviewer = read('src/acquisitions/views/Reviewer.jsx');
  const revOverview = reviewer.slice(reviewer.indexOf('id="sec-overview"'), reviewer.indexOf('id="sec-offers"'));
  assert.match(revOverview, /<OverviewCompareCard/);
  assert.match(revOverview, /<OverviewCollapsibleCard/);
  assert.match(revOverview, /<OperatingBreakdown/);
  assert.match(revOverview, /<OverviewPlanStepsCard/);

  const realtor = read('src/acquisitions/views/Realtor.jsx');
  const realOverview = realtor.slice(realtor.indexOf('function RealtorOverview'), realtor.indexOf('export default function Realtor'));
  assert.match(realOverview, /<OverviewCompareCard/);
  assert.match(realOverview, /<OverviewCollapsibleCard/);
  assert.match(realOverview, /<OverviewPlanStepsCard/);

  const lender = read('src/acquisitions/views/Lender.jsx');
  const lenderOverview = lender.slice(lender.indexOf('id="sec-overview"'), lender.indexOf('id="sec-terms"'));
  assert.match(lenderOverview, /<OverviewCollapsibleCard/);
  assert.match(lenderOverview, /<OverviewPlanStepsCard/);
  assert.doesNotMatch(lenderOverview, /<p\b(?!.*role="alert")|<small\b|<caption\b/);

  const [{ transformSync }, { createRequire }, React, { renderToStaticMarkup }] = await Promise.all([
    import('esbuild'),
    import('node:module'),
    import('react'),
    import('react-dom/server'),
  ]);
  const req = createRequire(import.meta.url);
  const code = transformSync(cardsSrc, { loader: 'jsx', format: 'cjs', jsx: 'automatic' }).code;
  const mod = { exports: {} };
  const shellMock = {
    Card: ({ children, className, ...rest }) => React.createElement('div', { className, ...rest }, children),
    OverlayTrigger: ({ children }) => React.createElement('button', { type: 'button' }, children),
  };
  new Function('module', 'exports', 'require', code)(mod, mod.exports, (id) => (
    id === 'react' ? React : id === 'react/jsx-runtime' ? req('react/jsx-runtime') : id === './Shell.jsx' ? shellMock : { money: (n) => `$${Math.round(n).toLocaleString('en-US')}` }
  ));
  const { OverviewCompareCard, OverviewCollapsibleCard, OverviewPlanStepsCard } = mod.exports;
  const html = renderToStaticMarkup(React.createElement(React.Fragment, null,
    React.createElement(OverviewCompareCard, {
      compare: {
        v: { cashIn: 'Cash in', bring: (t) => `Bring ${t}` },
        plan1A: { badge: 'Plan 1A', ratePct: 10, pointsPct: 1, bridgeFees: 11116, bridgePayoff: 417652, cashOutAtRefi: 208234, lines: [] },
        plan1B: { badge: 'Plan 1B', buyerCashIn: 0, sellerPayoff: 418823, cashOutAtRefi: 207062, lines: [] },
      },
      offerHref: '#offers',
    }),
    React.createElement(OverviewCollapsibleCard, { title: 'Operating numbers', summaryText: '$76,906/yr', dataAttr: 'operating' }, React.createElement('div', null, 'Body')),
    React.createElement(OverviewPlanStepsCard, { steps: [{ title: 'Close & secure' }, { title: 'Renovate' }] }),
  ));
  assert.match(html, /1A Bridge · 1B Seller financing/);
  assert.match(html, /aria-expanded="false"/);
  assert.match(html, /Plan steps/);
  assert.doesNotMatch(html, /<p\b|<small\b|<caption\b/);
});
