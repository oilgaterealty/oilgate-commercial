import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadJsx } from './helpers/loadJsx.mjs';
import * as lenderLens from '../src/acquisitions/lib/lenderLens.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const has = (p) => existsSync(new URL(`../${p}`, import.meta.url));

// Note: Exact SHA-256 parity of src/components/og-id-install.tsx is enforced by scripts/checks/og-id-install.mjs.

test('signed-in Shell and Home render OgIdInstallButton directly before Sign out', () => {
  const InstallStub = () => React.createElement('button', { type: 'button', 'data-install-btn': 'true' }, 'Install App');

  const ShellMod = loadJsx('src/components/Shell.jsx', {
    './og-id-install.tsx': { OgIdInstallButton: InstallStub },
    '../acquisitions/lib/supabase.js': { supabase: { auth: { signOut: async () => {} } } },
    '../acquisitions/components/Shell.jsx': {
      __esModule: true,
      default: ({ children, topRight }) => React.createElement('div', null, topRight, children),
      Button: ({ children, ...p }) => React.createElement('button', p, children),
    },
  });
  const shellHtml = renderToStaticMarkup(
    React.createElement(ShellMod.default, { session: { user: { email: 'alex@example.com' } } }, 'Body'),
  );
  const sInstall = shellHtml.indexOf('data-install-btn="true"');
  const sSignOut = shellHtml.indexOf('Sign out');
  assert.ok(sInstall > 0 && sSignOut > sInstall, 'Shell renders OgIdInstallButton before Sign out');

  const HomeMod = loadJsx('src/views/Home.jsx', {
    '../components/og-id-install.tsx': { OgIdInstallButton: InstallStub },
    '../acquisitions/lib/supabase.js': { supabase: { auth: { signOut: async () => {} }, from: () => ({ select() { return this; }, order() { return Promise.resolve({ data: [], error: null }); } }) } },
    '../lib/dealsHome.js': { loadAccessibleDeals: async () => ({ deals: [], error: '' }), resolveDealsHomeDestination: () => ({ action: 'list' }), sortDealsForPicker: (x) => x || [], filterDeals: (x) => x || [] },
    '../lib/site.js': { SITE_BRAND: 'Oilgate Commercial Deals', SITE_KIND: 'owner', requestAccessAllowed: () => false },
    '../acquisitions/lib/lenderLens.js': lenderLens,
  });
  const homeHtml = renderToStaticMarkup(
    React.createElement(HomeMod.default, { session: { user: { email: 'alex@example.com' } } }),
  );
  const hInstall = homeHtml.indexOf('data-install-btn="true"');
  const hSignOut = homeHtml.indexOf('Sign out');
  assert.ok(hInstall > 0 && hSignOut > hInstall, 'Home renders OgIdInstallButton before Sign out');
});

test('SignIn renders OgIdLoginCard with crew/commercial/realty parents and absolute local icon', () => {
  let capturedProps = null;
  const CardSpy = (props) => {
    capturedProps = props;
    return React.createElement('div', { 'data-og-card': 'true' }, props.emailSlot);
  };
  const SignInMod = loadJsx('src/views/SignIn.jsx', {
    '../components/og-id-login-card.tsx': { OgIdLoginCard: CardSpy, OG_ID_LOGIN_THEMES: { realty: { ink: '#0B2239' } }, ogIdLoginTheme: (t) => t },
    '../acquisitions/lib/supabase.js': { supabase: { auth: { signInWithOAuth: async () => ({}), signInWithOtp: async () => ({}) } } },
    '../lib/site.js': { SITE_BRAND: 'Oilgate Commercial Deals', SITE_KIND: 'public' },
    '../lib/frameAuth.js': { POPUP_QUERY_PARAM: 'popup_signin', isPopupSignInFlow: () => false },
    '../lib/ogIdSignIn.js': { startOgIdSignIn: async () => ({}) },
    '../acquisitions/lib/lenderLens.js': lenderLens,
  }, {
    globals: { window: { location: { href: 'https://deals.example.com/', origin: 'https://deals.example.com', hash: '' } } },
  });
  renderToStaticMarkup(React.createElement(SignInMod.default, { canRequestAccess: false }));
  assert.ok(capturedProps, 'OgIdLoginCard was rendered');
  assert.deepEqual(capturedProps.parents, ['crew', 'commercial', 'realty']);
  assert.equal(capturedProps.theme?.logo?.src, 'https://deals.example.com/brand/oilgate-commercial-icon.png');
  assert.notEqual(capturedProps.brandOrigin, '');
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
