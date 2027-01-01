// OG-ID login (owner, 2026-12-23): the shared card, exactly three options, no password,
// Supabase provider custom:oilgate, owner site never creates accounts, public sites do,
// frames handled like Realty, every access rule kept.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { OG_ID_PROVIDERS, ownerPopupUrl, popupProvider, signInWindow, startProviderSignIn, supabaseProvider } from '../src/lib/ogIdSignIn.js';
import { MANUAL_SIGNOUT_KEY, clearSignedOut, markSignedOut, signedOutByHand, withSignOutMark } from '../src/lib/signOut.js';
import { parseHash } from '../src/lib/useHashRoute.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const signIn = read('src/views/SignIn.jsx');
const helper = read('src/lib/ogIdSignIn.js');
const card = read('src/components/og-id-login-card.tsx');

test('shared card copy is untouched (hash file matches)', () => {
  const hash = createHash('sha256').update(card.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')).digest('hex');
  assert.equal(hash, read('src/components/og-id-login-card.sha256').trim());
});

test('login uses the shared card and has no form of its own', () => {
  assert.match(signIn, /from '\.\.\/components\/og-id-login-card\.tsx'/);
  assert.equal((signIn.match(/<OgIdLoginCard\b/g) || []).length, 2, 'sign-in and request-access both use the card');
  assert.equal((signIn.match(/onOgId=\{\(\) => provider\('oilgate'\)\}/g) || []).length, 2);
  assert.equal((signIn.match(/onGoogle=\{\(\) => provider\('google'\)\}/g) || []).length, 2);
  assert.doesNotMatch(signIn, /emailSlot|<form|<input/);
  // Asking for access needs its role first, so those pages wait for a press; every other build goes straight to OG-ID.
  assert.match(signIn, /handOff=\{false\}/);
  assert.match(signIn, /handOff=\{!canRequestAccess\}/);
  assert.match(card, /Continue With OG-ID/);
  assert.match(card, /Continue With Google/);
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

test('ships no sign-in of its own anywhere: no email link, password or account creation', () => {
  const src = new URL('../src/', import.meta.url);
  const own = readdirSync(src, { recursive: true })
    .filter((f) => /\.[jt]sx?$/.test(f) && !/\.test\./.test(f))
    .filter((f) =>
      /signInWithOtp|signInWithPassword|auth\.signUp|resetPasswordForEmail/.test(
        readFileSync(new URL(f.replaceAll('\\', '/'), src), 'utf8'),
      ),
    );
  assert.deepEqual(own, []);
});

test('return path, and lender lens are unchanged', () => {
  assert.match(signIn, /params\.set\('lens', cleanLens\)/);
  assert.match(signIn, /localStorage\.setItem\('returnTo', window\.location\.hash\)/);
  assert.match(signIn, /startProviderSignIn\(supabase, kind, redirect\(activeLens\), \{ choose: asksWhichAccount\(\) \}\)/);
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

test('Sign Out waits at the button and OG-ID asks which account, until someone is signed in', async () => {
  const kept = new Map();
  const store = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) };
  assert.match(MANUAL_SIGNOUT_KEY, /_manual_signout_prompt$/);
  markSignedOut(store);
  assert.equal(signedOutByHand(store), true);
  clearSignedOut(store);
  assert.equal(signedOutByHand(store), false);
  let scope;
  const wrapped = withSignOutMark({ auth: { signOut: async (options) => { scope = options; return { error: null }; } } });
  globalThis.window = { localStorage: store };
  try {
    assert.deepEqual(await wrapped.auth.signOut({ scope: 'global' }), { error: null });
  } finally {
    delete globalThis.window;
  }
  assert.deepEqual(scope, { scope: 'global' });
  assert.equal(signedOutByHand(store), true);
  assert.match(read('src/lib/supabase.js'), /withSignOutMark\(createClient\(/);
  assert.match(read('src/App.jsx'), /if \(s\) clearSignedOut\(\);/);

  const went = [];
  const win = { location: { assign: (u) => went.push(u) } };
  win.self = win.top = win.parent = win;
  globalThis.window = win;
  try {
    const client = { auth: { signInWithOAuth: async () => ({ data: { url: 'https://x.supabase.co/auth/v1/authorize?provider=custom%3Aoilgate' }, error: null }) } };
    assert.equal(await startProviderSignIn(client, 'oilgate', 'https://site.test/', { choose: true }), '');
    assert.deepEqual(went, ['https://oilgateai.com/sso/choose?next=' + encodeURIComponent('https://x.supabase.co/auth/v1/authorize?provider=custom%3Aoilgate')]);
    await startProviderSignIn(client, 'oilgate', 'https://site.test/');
    assert.equal(went.length, 1, 'an ordinary sign-in lets Supabase leave the page itself');
  } finally {
    delete globalThis.window;
  }
});

test('OG-ID waits for the page to finish loading, so Back comes back to it', async () => {
  const { pageLoaded } = await import('../src/lib/ogIdSignIn.js');
  let loaded;
  const win = { document: { readyState: 'interactive' }, addEventListener: (name, run) => { assert.equal(name, 'load'); loaded = run; } };
  let ready = false;
  const wait = pageLoaded(win, 60000).then(() => { ready = true; });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(ready, false);
  loaded();
  await wait;
  assert.equal(ready, true);
  await pageLoaded({ document: { readyState: 'complete' } });
});
