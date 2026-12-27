// OG-ID login behavioral tests: shared card, three auth options, no password,
// Supabase provider custom:oilgate, owner site never creates accounts, public/seller sites do,
// and frame/popup helpers.
// Note: Exact SHA-256 parity of src/components/og-id-login-card.tsx is enforced by scripts/checks/og-id-login.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { OG_ID_PROVIDERS, ownerPopupUrl, popupProvider, signInWindow, supabaseProvider } from '../src/lib/ogIdSignIn.js';
import { parseHash } from '../src/lib/useHashRoute.js';
import { loadJsx } from './helpers/loadJsx.mjs';
import * as lenderLens from '../src/acquisitions/lib/lenderLens.js';

function loadSignIn(siteKind = 'public') {
  const CardMod = loadJsx('src/components/og-id-login-card.tsx', {
    './og-id-install': { OgIdInstallButton: () => null },
  });
  return loadJsx(
    'src/views/SignIn.jsx',
    {
      '../components/og-id-login-card.tsx': CardMod,
      '../acquisitions/lib/supabase.js': { supabase: { auth: { signInWithOAuth: async () => ({}), signInWithOtp: async () => ({}) } } },
      '../lib/site.js': { SITE_BRAND: 'Oilgate Commercial Deals', SITE_KIND: siteKind },
      '../lib/frameAuth.js': { POPUP_QUERY_PARAM: 'popup_signin', isPopupSignInFlow: () => false },
      '../lib/ogIdSignIn.js': { startOgIdSignIn: async () => ({}) },
      '../acquisitions/lib/lenderLens.js': lenderLens,
    },
    {
      siteKind,
      globals: { window: { location: { href: 'https://deals.example.com/', origin: 'https://deals.example.com', hash: '' } } },
    },
  );
}

test('SignIn renders OG-ID, Google, and email-link options with zero password or Apple inputs', () => {
  const SignInMod = loadSignIn('public');
  const html = renderToStaticMarkup(React.createElement(SignInMod.default, { canRequestAccess: false }));
  assert.match(html, /Continue With OG-ID/);
  assert.match(html, /Continue With Google/);
  assert.match(html, /Email Me a Sign-In Link/);
  assert.equal((html.match(/type="email"/g) || []).length, 1);
  const visible = html.replace(/<style[\s\S]*?<\/style>/g, '');
  assert.doesNotMatch(visible, /type="password"/);
  assert.doesNotMatch(visible, /apple/i);
  assert.doesNotMatch(visible, /Oilgate ID/);
});

test('emailCreatesAccount disables account creation on owner site and enables it on public/seller sites', () => {
  const SignInMod = loadSignIn('owner');
  assert.equal(SignInMod.emailCreatesAccount('owner'), false);
  assert.equal(SignInMod.emailCreatesAccount(''), false);
  assert.equal(SignInMod.emailCreatesAccount('public'), true);
  assert.equal(SignInMod.emailCreatesAccount('seller'), true);
  assert.equal(SignInMod.EMAIL_CREATES_ACCOUNT, false);
});

test('OG-ID is Supabase provider custom:oilgate; Google is google', () => {
  assert.deepEqual(OG_ID_PROVIDERS, ['oilgate', 'google']);
  assert.equal(supabaseProvider('oilgate'), 'custom:oilgate');
  assert.equal(supabaseProvider('google'), 'google');
});

test('same window: top level navigates itself, same-site frame navigates the top window', () => {
  const top = { location: { origin: 'https://a.test' } };
  top.self = top; top.top = top; top.parent = top;
  assert.equal(signInWindow(top), top);
  const inner = { location: { origin: 'https://a.test' }, parent: top, top };
  inner.self = inner;
  assert.equal(signInWindow(inner), top);
  const foreignTop = { location: { get origin() { throw new Error('cross-origin'); } } };
  foreignTop.self = foreignTop; foreignTop.top = foreignTop; foreignTop.parent = foreignTop;
  const framed = { location: { origin: 'https://a.test' }, parent: foreignTop, top: foreignTop };
  framed.self = framed;
  assert.equal(signInWindow(framed), null);
});

test('framed owner popup carries the chosen provider and only starts for this site', () => {
  const win = { location: { origin: 'https://o.test', pathname: '/' } };
  assert.equal(ownerPopupUrl('google', 'f1', win), 'https://o.test/?popup_signin=1&provider=google&flow=f1');
  assert.equal(ownerPopupUrl('bogus', 'f2', win), 'https://o.test/?popup_signin=1&provider=oilgate&flow=f2');
  const mine = { location: { origin: 'https://o.test', search: '?popup_signin=1&provider=oilgate' }, opener: { location: { origin: 'https://o.test' } } };
  assert.equal(popupProvider(mine), 'oilgate');
  const other = { location: { origin: 'https://o.test', search: '?popup_signin=1&provider=oilgate' }, opener: { location: { get origin() { throw new Error('x'); } } } };
  assert.equal(popupProvider(other), '');
  assert.equal(popupProvider({ location: { origin: 'https://o.test', search: '?provider=oilgate' }, opener: null }), '');
});

test('old login addresses land on the one login (hash routes fall back to it)', () => {
  for (const h of ['#/login', '#/signin', '#/signup', '#/forgot-password', '#/reset-password']) {
    assert.deepEqual(parseHash(h), { name: 'home' }, `${h} shows the login when signed out`);
  }
});
