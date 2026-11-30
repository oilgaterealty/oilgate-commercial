import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { seenBy } from '../src/lib/visibility.js';
import { transformSync } from 'esbuild';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const read = (path) => readFileSync(path, 'utf8');
test('Sheet renders the exact view-only embed and safe external copy link', () => {
  const require = createRequire(import.meta.url);
  const code = transformSync(read('src/components/ProformaSheetView.jsx'), { loader: 'jsx', format: 'cjs', jsx: 'automatic' }).code;
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', code)(mod, mod.exports, (id) => {
    if (id === './Shell.jsx') return { Card: ({ children }) => React.createElement('div', null, children), CardTitle: ({ children }) => React.createElement('h2', null, children) };
    return require(id);
  });
  const html = renderToStaticMarkup(React.createElement(mod.exports.default));
  const base = 'https://docs.google.com/spreadsheets/d/1AGDbIhEwjoQREIPnnLJddh2MT0WwFikf-ZWwDi7DRiM';
  assert.ok(html.includes(`src="${base}/preview"`));
  assert.ok(html.includes(`href="${base}/edit?usp=sharing"`));
  assert.match(html, /target="_blank" rel="noopener noreferrer"/);
  assert.match(html, /loading="lazy" title="23-27 Charlotte St Proforma Google Sheet"/);
});
test('Seller real and preview galleries disable all walkthrough media at the call site', () => {
  assert.match(read('src/views/Seller.jsx'), /useDealGallery\(deal, 'seller', preview, \{ includeWalkthrough: false, includeVideos: false, externalRows: rows \}\)/);
  const rows = [{ id: 1, visibility: 'seller' }, { id: 2, visibility: 'team', audience: ['seller'] }, { id: 3, visibility: null }];
  assert.deepEqual(seenBy('seller', rows).map((r) => r.id), [1]);
  assert.match(read('src/components/Photos.jsx'), /if \(!deal\?\.id \|\| !includeWalkthrough\)/);
});
test('other gallery callers preserve default walkthrough access', () => {
  assert.match(read('src/components/Photos.jsx'), /includeWalkthrough = true/);
  for (const file of ['Owner', 'Reviewer', 'Lender', 'Realtor']) assert.doesNotMatch(read(`src/views/${file}.jsx`), /includeWalkthrough: false/);
});
test('Sheet is wired only into the three requested roles and seller bundle guard', () => {
  for (const file of ['Owner', 'Reviewer', 'Lender']) {
    const source = read(`src/views/${file}.jsx`);
    assert.match(source, /\['sheet', 'Sheet'\]/);
    assert.match(source, /<ProformaSheetView/);
  }
  for (const file of ['Seller', 'Realtor']) assert.doesNotMatch(read(`src/views/${file}.jsx`), /ProformaSheetView|1AGDbIhEwjoQREIPnnLJddh2MT0WwFikf-ZWwDi7DRiM|\['sheet', 'Sheet'\]/);
  assert.match(read('scripts/check-realtor-bundles.mjs'), /Seller proforma sheet leak/);
});
