import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SITE_BRAND,
  filterDeals,
  formatDealLocation,
  sortDealsForPicker,
  statusLabel,
} from '../src/lib/dealsHome.js';
import {
  PUBLIC_SITE,
  requestAccessAllowed,
  roleAllowedHere,
  siteRules,
} from '../src/lib/site.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (rel) => readFileSync(join(root, rel), 'utf8');

test('sortDealsForPicker puts active deals first and earliest created_at first without mutating input', () => {
  const input = [
    { id: '3', slug: 'archived-lot', title: 'Old Lot', status: 'archived', created_at: '2026-10-01T00:00:00Z' },
    { id: '2', slug: 'quayle', title: '2293 Quayle Dr', status: 'active', created_at: '2026-11-28T12:00:00Z' },
    { id: '1', slug: 'charlotte', title: '23-27 Charlotte St', status: 'active', created_at: '2026-11-18T12:00:00Z' },
    { id: '4', slug: 'closed-oak', title: 'Oak Ave', status: 'closed', created_at: '2026-11-01T00:00:00Z' },
  ];
  const snapshot = input.map((d) => d.id);
  const sorted = sortDealsForPicker(input);
  assert.deepEqual(input.map((d) => d.id), snapshot);
  assert.deepEqual(sorted.map((d) => d.slug), ['charlotte', 'quayle', 'closed-oak', 'archived-lot']);
});

test('formatDealLocation avoids duplicating the deal title when address starts with it', () => {
  assert.equal(
    formatDealLocation({ title: '23-27 Charlotte St', address: '23-27 Charlotte St, Akron, OH 44306' }),
    'Akron, OH 44306',
  );
  assert.equal(
    formatDealLocation({ title: 'Charlotte Deal', address: '23-27 Charlotte St, Akron, OH 44306' }),
    '23-27 Charlotte St, Akron, OH 44306',
  );
  assert.equal(formatDealLocation({ title: 'Any', address: '' }), '');
});

test('filterDeals matches title, address, slug, or status case-insensitively', () => {
  const deals = [
    { id: '1', slug: 'charlotte', title: '23-27 Charlotte St', address: '23-27 Charlotte St, Akron, OH', status: 'active' },
    { id: '2', slug: 'quayle', title: '2293 Quayle Dr', address: '2293 Quayle Dr, Akron, OH', status: 'closed' },
  ];
  assert.equal(filterDeals(deals, '').length, 2);
  assert.deepEqual(filterDeals(deals, 'charlotte').map((d) => d.id), ['1']);
  assert.deepEqual(filterDeals(deals, '44306').length, 0);
  assert.deepEqual(filterDeals(deals, 'closed').map((d) => d.id), ['2']);
  assert.equal(statusLabel('active'), 'Active');
  assert.equal(statusLabel('closed'), 'Closed');
});

test('site branding is Oilgate Commercial Deals across HTML, manifests, and Home', () => {
  assert.equal(SITE_BRAND, 'Oilgate Commercial Deals');
  const html = read('index.html');
  assert.match(html, /<title>Oilgate Commercial Deals<\/title>/);
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /name="robots" content="noindex, nofollow"/);

  for (const manifestPath of ['public/deals.webmanifest', 'public/charlotte.webmanifest']) {
    const manifest = JSON.parse(read(manifestPath));
    assert.equal(manifest.name, 'Oilgate Commercial Deals', manifestPath);
    assert.equal(manifest.start_url, './#/', manifestPath);
  }

  const vite = read('vite.config.js');
  assert.match(vite, /\.\/deals\.webmanifest/);
  assert.match(vite, /\.\/icons\/oilgate-deals-favicon-32\.png/);
});

test('Home, SignIn, RequestAccess, and DealRoom implement the general deal-picker flow cleanly', () => {
  const home = read('src/views/Home.jsx');
  assert.match(home, /SITE_BRAND/);
  assert.match(home, /sortDealsForPicker/);
  assert.match(home, /requestAccessAllowed\(SITE_KIND\)/);
  assert.match(home, /lg:hidden/);
  assert.match(home, /hidden lg:block/);
  assert.doesNotMatch(home, /charlotte/i);
  assert.doesNotMatch(home, /Your properties/);

  const signIn = read('src/views/SignIn.jsx');
  assert.match(signIn, /SITE_BRAND/);

  const req = read('src/views/RequestAccess.jsx');
  assert.doesNotMatch(req, /Open Charlotte|#\/d\/charlotte/);
  assert.match(req, /Open deals/);

  const dealRoom = read('src/acquisitions/views/DealRoom.jsx');
  assert.match(dealRoom, /state\.role !== 'seller' && host\.siteKind !== 'seller'/);
  assert.match(dealRoom, /appendLensToHash\('#\/', cleanUrlLens\)/);
});

test('existing role and site isolation rules remain intact', () => {
  assert.equal(PUBLIC_SITE, 'https://2327charlotte.oilgateai.com/');
  assert.deepEqual(siteRules('seller'), { ownerAllowed: false, guestsAllowed: true });
  assert.deepEqual(siteRules('public'), { ownerAllowed: false, guestsAllowed: true });
  assert.deepEqual(siteRules('owner'), { ownerAllowed: true, guestsAllowed: false });
  assert.equal(roleAllowedHere('seller', 'seller'), true);
  assert.equal(roleAllowedHere('seller', 'realtor'), false);
  assert.equal(roleAllowedHere('public', 'realtor'), true);
  assert.equal(roleAllowedHere('public', 'seller'), false);
  assert.equal(requestAccessAllowed('seller'), false);
  assert.equal(requestAccessAllowed('owner'), false);
  assert.equal(requestAccessAllowed('public'), true);
});
