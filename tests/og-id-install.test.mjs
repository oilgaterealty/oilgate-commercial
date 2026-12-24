import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const has = (p) => existsSync(new URL(`../${p}`, import.meta.url));
const norm = (t) => t.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');

test('shared install component copy is untouched (hash matches)', () => {
  const src = read('src/components/og-id-install.tsx');
  const expected = read('src/components/og-id-install.sha256').trim();
  const actual = createHash('sha256').update(norm(src)).digest('hex');
  assert.equal(actual, expected);
});

test('main.jsx captures install prompt early and keeps family footer off sign-in', () => {
  const main = read('src/main.jsx');
  assert.match(main, /captureOgIdInstallPrompt\(\)/);
  assert.doesNotMatch(main, /OilgateFamilyFooter/);
  const app = read('src/App.jsx');
  assert.match(app, /OilgateFamilyFooter/);
});

test('SignIn configures crew + commercial + realty parents from oilgateai.com with absolute local icon', () => {
  const signIn = read('src/views/SignIn.jsx');
  assert.match(signIn, /\['crew',\s*'commercial',\s*'realty'\]/);
  assert.equal((signIn.match(/parents=\{COMMERCIAL_PARENTS\}/g) || []).length, 2);
  assert.doesNotMatch(signIn, /brandOrigin=""/);
  assert.match(signIn, /new URL\('\.\/brand\/oilgate-commercial-icon\.png',\s*window\.location\.href\)\.href/);
});

test('signed-in controls render OgIdInstallButton directly before Sign out', () => {
  for (const file of ['src/components/Shell.jsx', 'src/views/Home.jsx']) {
    const src = read(file);
    const installIdx = src.indexOf('<OgIdInstallButton');
    const signOutIdx = src.indexOf('Sign out');
    assert.ok(installIdx > 0, `${file} renders OgIdInstallButton`);
    assert.ok(signOutIdx > installIdx, `${file} places OgIdInstallButton before Sign out`);
  }
});

test('charlotte.webmanifest and deals.webmanifest stay valid and private', () => {
  for (const mPath of ['public/charlotte.webmanifest', 'public/deals.webmanifest']) {
    const raw = read(mPath);
    const m = JSON.parse(raw);
    assert.equal(m.id, './');
    assert.equal(m.name, 'Oilgate Commercial Deals');
    assert.equal(m.short_name, 'Oilgate Deals');
    assert.equal(m.start_url, './#/');
    assert.equal(m.scope, './');
    assert.equal(m.display, 'standalone');
    assert.doesNotMatch(raw, /charlotte|seller|lender|investor|offer|loan/i);
    assert.ok(Array.isArray(m.icons) && m.icons.length >= 2);
    for (const icon of m.icons) {
      const clean = icon.src.replace(/^\.\//, '').split('?')[0];
      assert.ok(has(`public/${clean}`), `missing icon public/${clean}`);
    }
  }
});

test('index.html has single apple-touch-icon, PWA meta tags, and CSP manifest-src', () => {
  const html = read('index.html');
  assert.equal((html.match(/rel="apple-touch-icon"/g) || []).length, 1);
  assert.equal((html.match(/rel="manifest"/g) || []).length, 0, 'manifest is injected per build by vite.config.js');
  assert.match(html, /manifest-src 'self'/);
  assert.match(html, /img-src[^;]*https:\/\/oilgateai\.com/);
  assert.match(html, /name="theme-color"/);
  assert.match(html, /name="apple-mobile-web-app-capable" content="yes"/);
  assert.match(html, /name="apple-mobile-web-app-title" content="Oilgate Commercial Deals"/);
});

test('vite.config.js picks deals.webmanifest for owner and charlotte.webmanifest otherwise', () => {
  const vite = read('vite.config.js');
  assert.match(vite, /VITE_SITE_KIND === 'owner'/);
  assert.match(vite, /\.\/deals\.webmanifest/);
  assert.match(vite, /\.\/charlotte\.webmanifest/);
});
