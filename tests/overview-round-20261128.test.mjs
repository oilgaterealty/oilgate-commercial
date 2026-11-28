import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GLOSSARY, abbrLines } from '../src/lib/glossary.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (rel) => readFileSync(join(root, rel), 'utf8');

test('Overview round: one-line header across PropertyHead, Shell, and OpenViewer without leaking owner-only info', () => {
  const shell = read('src/components/Shell.jsx');
  assert.match(shell, /PropertyHead[\s\S]*?flex min-w-0 flex-nowrap items-center/);
  assert.match(shell, /whitespace-nowrap[^>]*>\{deal\.title\}<\/a>\s*\{city && <span className="[^"]*truncate whitespace-nowrap/);

  const openViewer = read('src/views/OpenViewer.jsx');
  assert.match(openViewer, /flex min-w-0 flex-nowrap items-center/);
  assert.match(openViewer, /whitespace-nowrap[^>]*>\s*\{deal\.title \|\| deal\.address\}/);
  assert.doesNotMatch(openViewer, /PropertyHead|InfoTip|buyerTag|sellerTag|Buyer and seller/);
});

test('Overview round: final tab lists and Deal room tab replace OverviewActionButtons on every role', () => {
  const owner = read('src/views/Owner.jsx');
  assert.match(owner, /\['overview', 'Overview'\],\s*\['offers', 'Offers'\],\s*\['walkthrough', 'Walkthrough'\],\s*\['tenants', 'Tenants'\],\s*\['deal-room', 'Deal room'\]/);

  const seller = read('src/views/Seller.jsx');
  assert.match(seller, /\['offer', 'The offer'\],\s*\['loan', 'Your loan'\],\s*\['deal-room', 'Deal room'\]/);
  assert.doesNotMatch(seller, /c\.headline|CityRecords|city-records|Comps/);

  const lender = read('src/views/Lender.jsx');
  assert.match(lender, /\['overview', 'Overview'\],\s*\['terms', 'Your terms'\],\s*\['plan', 'The plan'\],\s*\['deal-room', 'Deal room'\]/);
  assert.doesNotMatch(lender, /units · \{pkg\.lens\.title\}|pkg\.units/);

  const reviewer = read('src/views/Reviewer.jsx');
  assert.match(reviewer, /\[\s*\['overview', 'Overview'\],\s*\['offers', 'The offer'\],\s*\['comps', 'Comps'\],\s*\['deal-room', 'Deal room'\],?\s*\]/);
  assert.match(reviewer, /viewer\s*\?\s*\[\['overview', 'Overview'\]\]/);

  const realtor = read('src/views/Realtor.jsx');
  assert.match(realtor, /\['overview', 'Overview'\],\s*\['offers', 'The offer'\],\s*\['walkthrough', 'Walkthrough'\],\s*\['deal-room', 'Deal room'\]/);

  for (const f of ['src/views/Dashboard.jsx', 'src/views/Seller.jsx', 'src/views/Lender.jsx', 'src/views/Reviewer.jsx', 'src/views/Realtor.jsx']) {
    assert.doesNotMatch(read(f), /<OverviewActionButtons/, `${f} still renders OverviewActionButtons`);
  }
});

test('Overview round: Seller Deal room keeps strict isolation (Docs + Messages only, never Records or Comps)', () => {
  const seller = read('src/views/Seller.jsx');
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

  const dashboard = read('src/views/Dashboard.jsx');
  assert.match(dashboard, /abbrLines\('ARV'/);
  assert.match(dashboard, /abbrLines\('NOI'\)/);
  assert.match(dashboard, /flex-nowrap items-center gap-1 overflow-x-auto/);
  assert.doesNotMatch(dashboard, /Value after repairs|Status<\/Tile>/);

  const reviewer = read('src/views/Reviewer.jsx');
  const revOverview = reviewer.slice(reviewer.indexOf('id="sec-overview"'), reviewer.indexOf('id="sec-offers"'));
  assert.doesNotMatch(revOverview, /The property|>Address<|Yearly profit before payments|Value after repairs|Yearly return on value/);
  assert.match(revOverview, /Seller’s latest offer/);
  assert.match(revOverview, /abbrLines\('NOI'\)/);
  assert.match(revOverview, /abbrLines\('ARV'/);
  assert.match(revOverview, /abbrLines\('Cap'\)/);
  assert.doesNotMatch(reviewer, /QuickOpinion|data-quick-opinion/);
  assert.match(revOverview, /<CostSummary/);
  assert.match(revOverview, /1A Seller financing · 1B Bridge/);
  assert.match(revOverview, /Tenant all-in cost/);

  const realtor = read('src/views/Realtor.jsx');
  const realOverview = realtor.slice(realtor.indexOf('function RealtorOverview'), realtor.indexOf('export default function Realtor'));
  assert.doesNotMatch(realOverview, />Address</);
  assert.match(realOverview, /grid-cols-2 gap-2 text-sm sm:grid-cols-3/);

  const openViewer = read('src/views/OpenViewer.jsx');
  assert.match(openViewer, /h-20 w-full object-cover sm:h-24/);
  assert.match(read('src/views/Reviewer.jsx'), /<Cover items=\{gallery\.items\} compact initialGrid=\{!viewer\}/);
});
