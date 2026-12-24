// OG-ID login (owner, 2026-12-23): the shared card, exactly three options, no password,
// Supabase provider custom:oilgate, owner site never creates accounts, public sites do,
// frames handled like Realty, every access rule kept.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { OG_ID_PROVIDERS, ownerPopupUrl, popupProvider, signInWindow, supabaseProvider } from '../src/lib/ogIdSignIn.js';
import { parseHash } from '../src/lib/useHashRoute.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const signIn = read('src/views/SignIn.jsx');
const helper = read('src/lib/ogIdSignIn.js');
const card = read('src/components/og-id-login-card.tsx');

test('shared card copy is untouched (hash file matches)', () => {
  const hash = createHash('sha256').update(card.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')).digest('hex');
  assert.equal(hash, read('src/components/og-id-login-card.sha256').trim());
});

test('login uses the shared card with exactly three options', () => {
  assert.match(signIn, /from '\.\.\/components\/og-id-login-card\.tsx'/);
  assert.equal((signIn.match(/<OgIdLoginCard\b/g) || []).length, 2, 'sign-in and request-access both use the card');
  assert.equal((signIn.match(/onOgId=\{\(\) => provider\('oilgate'\)\}/g) || []).length, 2);
  assert.equal((signIn.match(/onGoogle=\{\(\) => provider\('google'\)\}/g) || []).length, 2);
  assert.equal((signIn.match(/emailSlot=\{<EmailBox /g) || []).length, 2);
  assert.match(signIn, /Email Me a Sign-In Link/);
  assert.match(card, /Continue With OG-ID/);
  assert.match(card, /Continue With Google/);
  assert.equal((signIn.match(/type="email"/g) || []).length, 1);
});

test('no password, no Apple, no toggle, no name on the card, name is OG-ID', () => {
  for (const text of [signIn, helper]) {
    assert.doesNotMatch(text, /type=["']password["']/);
    assert.doesNotMatch(text, /signInWithPassword|signUp\(/);
    assert.doesNotMatch(text, /apple/i);
    assert.doesNotMatch(text, /Oilgate ID/);
  }
  assert.doesNotMatch(signIn, /full_name/);
});

test('OG-ID is Supabase provider custom:oilgate; Google is google', () => {
  assert.deepEqual(OG_ID_PROVIDERS, ['oilgate', 'google']);
  assert.equal(supabaseProvider('oilgate'), 'custom:oilgate');
  assert.equal(supabaseProvider('google'), 'google');
});

test('owner site never creates accounts and answers the same; public sites create them', () => {
  assert.match(signIn, /export const emailCreatesAccount = \(kind\) => \/\^\(\?:public\|seller\)\$\/\.test\(kind \|\| ''\);/);
  assert.match(signIn, /export const EMAIL_CREATES_ACCOUNT = emailCreatesAccount\(SITE_KIND\);/);
  assert.match(signIn, /shouldCreateUser: EMAIL_CREATES_ACCOUNT/);
  assert.match(signIn, /!otpError \|\| \(otpError\.status && otpError\.status < 500\)/);
  assert.match(signIn, /If that email has an account, a sign-in link is on its way\./);
});

test('return path, lender lens and email-link landing are unchanged', () => {
  assert.match(signIn, /params\.set\('lens', cleanLens\)/);
  assert.match(signIn, /localStorage\.setItem\('returnTo', window\.location\.hash\)/);
  assert.match(signIn, /emailRedirectTo: redirect\(activeLens\)/);
  assert.match(signIn, /if \(SITE_KIND === 'owner' && isPopupSignInFlow\(window\)\) params\.set\(POPUP_QUERY_PARAM, '1'\)/);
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
  assert.match(helper, /skipBrowserRedirect: true/);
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
  const app = read('src/App.jsx');
  assert.match(app, /return <SignIn canRequestAccess=/);
});

test('owner check, wrong-address and name step stay exactly as they were', () => {
  const app = read('src/App.jsx');
  assert.match(app, /supabase\.from\('commercial_owners'\)\.select\('email'\)/);
  assert.match(app, /Wrong address/);
  assert.match(app, /!isOwner && !sessionName\(session\) && !namedNow\) return <NamePrompt/);
  assert.match(app, /deliverPopupSession\(session, window\)/);
});
