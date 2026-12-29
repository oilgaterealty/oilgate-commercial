import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { transformSync } from 'esbuild';
import * as formatMod from '../src/lib/format.js';
import * as legacyDealMod from '../src/lib/legacyDeal.js';

const require = createRequire(import.meta.url);
const jsxRuntime = require('react/jsx-runtime');
const root = fileURLToPath(new URL('../', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');

function loadSellerModule(overrides = {}) {
  const src = read('src/views/Seller.jsx');
  const code = transformSync(src, { loader: 'jsx', format: 'cjs', jsx: 'automatic' }).code;
  const mod = { exports: {} };
  const stubs = {
    react: React,
    'react/jsx-runtime': jsxRuntime,
    '../lib/supabase.js': {
      supabase: {
        from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }), eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) }) }),
        rpc: async () => ({ data: null }),
      },
    },
    '../components/Shell.jsx': {
      Button: ({ children, ...p }) => React.createElement('button', p, children),
      Card: ({ children }) => React.createElement('div', null, children),
      CardTitle: ({ children }) => React.createElement('h2', null, children),
      Empty: ({ children }) => React.createElement('p', { 'data-empty': 'true' }, children),
      JumpNav: () => null,
      useSectionScroll: () => ({ activeSection: 'offer', jumpTo: () => {} }),
    },
    '../components/Messages.jsx': {
      __esModule: true,
      default: () => null,
      sendToOwner: () => {},
      useSellerMessagesTo: () => null,
    },
    '../components/Files.jsx': {
      useUploads: () => [[], () => {}],
      Uploader: () => null,
      FileList: ({ rows }) => React.createElement('ul', { 'data-filelist': rows.map((r) => r.id).join(',') }),
    },
    '../components/Photos.jsx': {
      Cover: () => null,
      useDealGallery: () => ({ items: [] }),
    },
    '../components/OverlaySheet.jsx': {
      DealRoomPanel: ({ children }) => React.createElement('div', { 'data-deal-room': 'true' }, children),
    },
    '../lib/sheetBadges.js': {
      useSheetBadges: () => ({ docBadge: 0, msgBadge: 0, markDocsSeen: () => {}, markMsgsSeen: () => {} }),
    },
    '../components/LoanPosition.jsx': { __esModule: true, default: () => null },
    '../components/LeadOfferCard.jsx': {
      ExecutionPlanCard: () => null,
      LeadOfferCard: () => null,
      SellerProtectionsCard: () => null,
    },
    '../components/SellerOffer.jsx': { coveredLabelOf: () => 'Covered?' },
    '../lib/format.js': formatMod,
    '../lib/legacyDeal.js': legacyDealMod,
    ...overrides,
  };
  const localRequire = (spec) => (spec in stubs ? stubs[spec] : require(spec));
  new Function('module', 'exports', 'require', code)(mod, mod.exports, localRequire);
  return mod.exports;
}

const SAMPLE_ROWS = [
  {
    id: 'owner-shared-doc',
    kind: 'document',
    visibility: 'seller',
    uploaded_by_email: 'owner@example.com',
    uploaded_by_role: 'owner',
    file_name: 'sample-offer-summary.pdf',
  },
  {
    id: 'agent-shared-doc',
    kind: 'document',
    visibility: 'seller',
    uploaded_by_email: 'agent@example.com',
    uploaded_by_role: 'realtor',
    file_name: 'sample-disclosure.pdf',
  },
  {
    id: 'seller-own-doc',
    kind: 'document',
    visibility: 'team',
    uploaded_by_email: 'seller@example.com',
    uploaded_by_role: 'seller',
    file_name: 'sample-tax-bill.pdf',
  },
  {
    id: 'team-only-doc',
    kind: 'document',
    visibility: 'team',
    uploaded_by_email: 'agent@example.com',
    uploaded_by_role: 'realtor',
    file_name: 'internal-notes.pdf',
  },
  {
    id: 'shared-photo',
    kind: 'photo',
    visibility: 'seller',
    uploaded_by_email: 'owner@example.com',
    uploaded_by_role: 'owner',
    file_name: 'sample-exterior.jpg',
  },
  {
    id: 'seller-photo',
    kind: 'photo',
    visibility: 'team',
    uploaded_by_email: 'seller@example.com',
    uploaded_by_role: 'seller',
    file_name: 'sample-interior.jpg',
  },
];

test('filterSellerDocuments includes team-shared and seller-uploaded non-photo documents and excludes team-only docs and photos', () => {
  const { filterSellerDocuments } = loadSellerModule();
  assert.equal(typeof filterSellerDocuments, 'function', 'Seller.jsx must export filterSellerDocuments');

  const result = filterSellerDocuments(SAMPLE_ROWS, 'seller@example.com');
  assert.deepEqual(
    result.map((r) => r.id),
    ['owner-shared-doc', 'agent-shared-doc', 'seller-own-doc'],
  );
});

test('filterSellerDocuments handles missing email and nullish rows safely', () => {
  const { filterSellerDocuments } = loadSellerModule();
  assert.equal(typeof filterSellerDocuments, 'function', 'Seller.jsx must export filterSellerDocuments');

  assert.deepEqual(filterSellerDocuments(null, 'seller@example.com'), []);
  assert.deepEqual(filterSellerDocuments(undefined, undefined), []);

  const rowsWithMissingEmail = [
    ...SAMPLE_ROWS,
    null,
    {
      id: 'team-only-no-email',
      kind: 'document',
      visibility: 'team',
      uploaded_by_email: undefined,
      file_name: 'internal-draft.pdf',
    },
  ];

  assert.deepEqual(
    filterSellerDocuments(rowsWithMissingEmail, undefined).map((r) => r.id),
    ['owner-shared-doc', 'agent-shared-doc'],
  );
  assert.deepEqual(
    filterSellerDocuments(rowsWithMissingEmail, '').map((r) => r.id),
    ['owner-shared-doc', 'agent-shared-doc'],
  );
});

test('Seller view passes filtered shared and seller-uploaded documents to both useSheetBadges and FileList', () => {
  let badgeDocs = null;
  let renderedFileRows = null;

  const { default: Seller } = loadSellerModule({
    '../components/Files.jsx': {
      useUploads: () => [SAMPLE_ROWS, () => {}],
      Uploader: () => null,
      FileList: ({ rows }) => {
        renderedFileRows = rows;
        return React.createElement('ul', { 'data-filelist': rows.map((r) => r.id).join(',') });
      },
    },
    '../lib/sheetBadges.js': {
      useSheetBadges: ({ docs }) => {
        badgeDocs = docs;
        return { docBadge: docs.length, msgBadge: 0, markDocsSeen: () => {}, markMsgsSeen: () => {} };
      },
    },
  });

  const html = renderToStaticMarkup(
    React.createElement(Seller, {
      deal: { id: 'deal-1', slug: '123-main-st', seller_content: {} },
      me: { email: 'seller@example.com' },
      preview: false,
      tab: 'documents',
    }),
  );

  const expectedIds = ['owner-shared-doc', 'agent-shared-doc', 'seller-own-doc'];
  assert.deepEqual(badgeDocs.map((r) => r.id), expectedIds);
  assert.deepEqual(renderedFileRows.map((r) => r.id), expectedIds);
  assert.match(html, /data-filelist="owner-shared-doc,agent-shared-doc,seller-own-doc"/);
  assert.doesNotMatch(html, /No files shared yet\./);
});
