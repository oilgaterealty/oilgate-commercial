// OG-ID popup review fixes (aj-20261223-172947-b0e0bd): no handover before the owner check is true
// for that user, a one-time flow id per popup, BroadcastChannel when the opener link is cut,
// foreign links claim nothing, a clear message when the popup is blocked, capped polling, and
// account creation allowlisted to the public and seller builds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  POPUP_CHANNEL,
  POPUP_MAX_CHECKS,
  claimPopupFlow,
  deliverPopupSession,
  isPopupSignInFlow,
  openOwnerPopup,
} from '../src/lib/frameAuth.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');
const ORIGIN = 'https://owner.example.com';
const session = { access_token: 'at', refresh_token: 'rt' };

function storage(init = {}) {
  const m = new Map(Object.entries(init));
  return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
}

function nextBroadcast(ms = 500) {
  const ch = new BroadcastChannel(POPUP_CHANNEL);
  return new Promise((resolve) => {
    const t = setTimeout(() => { ch.close(); resolve(null); }, ms);
    ch.onmessage = (e) => { clearTimeout(t); ch.close(); resolve(e.data); };
  });
}

// A fake framed owner page with message listeners.
function framedPage(popup) {
  const listeners = new Set();
  return {
    location: { origin: ORIGIN, hostname: 'owner.example.com' },
    open: () => popup,
    addEventListener: (_t, fn) => listeners.add(fn),
    removeEventListener: (_t, fn) => listeners.delete(fn),
    dispatch: (event) => [...listeners].forEach((fn) => fn(event)),
    listeners,
  };
}

test('blocker 1: the popup hands over only after the owner check is true for that session\'s user', () => {
  const app = read('src/App.jsx');
  assert.match(app, /const isOwner = session && ownerCheck\?\.userId === session\.user\.id \? ownerCheck\.ok : undefined;/);
  assert.match(app, /if \(!session \|\| isOwner !== true\) return;\s*deliverPopupSession\(session, window\);/);
  assert.match(app, /setOwnerCheck\(\{ userId, ok: \(data \|\| \[\]\)\.length > 0 \}\)/);
  assert.doesNotMatch(app, /window\.opener/, 'not gated on window.opener');
  assert.doesNotMatch(app, /markPopupSignInFlow/, 'a foreign link no longer marks the tab');
});

test('blocker 2a: each popup has its own one-time flow; an earlier attempt\'s session is refused', () => {
  const popupA = { closed: false };
  const page = framedPage(popupA);
  const got = [];
  const flows = ['flow-A', 'flow-B'];
  const a = openOwnerPopup({ win: page, buildUrl: (f) => f, onSession: (s) => got.push(['A', s]), uuid: () => flows[0] });
  a.stop(); // the person clicks the other button: the app stops the first wait
  const b = openOwnerPopup({ win: page, buildUrl: (f) => f, onSession: (s) => got.push(['B', s]), uuid: () => flows[1] });
  const msg = (flow) => ({ origin: ORIGIN, data: { type: 'og-session', flow, access_token: 'x', refresh_token: 'y' } });
  page.dispatch(msg('flow-A'));
  assert.equal(got.length, 0, 'old flow refused');
  page.dispatch({ ...msg('flow-B'), origin: 'https://evil.example' });
  assert.equal(got.length, 0, 'foreign origin refused');
  page.dispatch(msg('flow-B'));
  assert.deepEqual(got, [['B', { access_token: 'x', refresh_token: 'y' }]]);
  page.dispatch(msg('flow-B'));
  assert.equal(got.length, 1, 'flow is one-time');
  assert.equal(page.listeners.size, 0, 'listener cleaned up');
  b.stop();
});

test('blocker 2b: opener cut by COOP -> the session still arrives by BroadcastChannel', async () => {
  const win = {
    location: { origin: ORIGIN, search: '?popup_signin=1' },
    opener: null,
    sessionStorage: storage({ og_popup_flow: 'flow-C' }),
    close: () => assert.fail('no opener: the tab is not closed'),
  };
  const got = nextBroadcast();
  assert.equal(deliverPopupSession(session, win), true);
  const msg = await got;
  assert.equal(msg?.flow, 'flow-C');
  assert.equal(msg?.access_token, 'at');
});

test('blocker 2b: the framed page accepts the BroadcastChannel delivery for its flow', async () => {
  const page = framedPage({ closed: false });
  const received = new Promise((resolve) => {
    const opened = openOwnerPopup({ win: page, buildUrl: (f) => f, onSession: resolve, uuid: () => 'flow-D' });
    setTimeout(() => { opened.stop(); resolve(null); }, 1000);
  });
  const ch = new BroadcastChannel(POPUP_CHANNEL);
  ch.postMessage({ type: 'og-session', flow: 'flow-D', access_token: 'a', refresh_token: 'r' });
  ch.close();
  assert.deepEqual(await received, { access_token: 'a', refresh_token: 'r' });
});

test('blocker 2c: a foreign link claims nothing, so no sign-in starts and no tab closes', () => {
  const sessionStorage = storage();
  const foreign = {
    location: { origin: ORIGIN, search: '?popup_signin=1&provider=google&flow=evil' },
    opener: { get location() { throw new Error('cross-origin'); } },
    sessionStorage,
    close: () => assert.fail('closed a tab'),
  };
  assert.equal(claimPopupFlow(foreign), false);
  assert.equal(isPopupSignInFlow(foreign), false);
  assert.equal(deliverPopupSession(session, foreign), false);
  assert.equal(sessionStorage.m.size, 0);
  const noOpener = { ...foreign, opener: null };
  assert.equal(claimPopupFlow(noOpener), false);
  // This site's own popup does claim.
  const mine = { ...foreign, location: { ...foreign.location, search: '?popup_signin=1&provider=google&flow=f-ok' }, opener: { location: { origin: ORIGIN } } };
  assert.equal(claimPopupFlow(mine), true);
  assert.equal(sessionStorage.m.get('og_popup_flow'), 'f-ok');
});

test('blocked popup gives a clear message; the sign-in card shows it', () => {
  const page = framedPage(null);
  const res = openOwnerPopup({ win: page, buildUrl: (f) => f, onSession: () => {} });
  assert.equal(res.ok, false);
  assert.match(res.error, /^Sign-in popup was blocked\. Allow popups for owner\.example\.com/);
  assert.equal(page.listeners.size, 0);
  assert.match(read('src/views/SignIn.jsx'), /const message = framedOwnerPopup\(kind\);\s*if \(message\) setError\(message\);/);
});

test('popup polling stops after the cap even if the popup never closes', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const page = framedPage({ closed: false });
  openOwnerPopup({ win: page, buildUrl: (f) => f, onSession: () => assert.fail('no session'), uuid: () => 'flow-E' });
  t.mock.timers.tick(500 * POPUP_MAX_CHECKS);
  assert.equal(page.listeners.size, 1, 'still waiting before the cap');
  t.mock.timers.tick(500);
  t.mock.timers.tick(2000);
  assert.equal(page.listeners.size, 0, 'gave up and cleaned up');
});

test('account creation is allowlisted to the public and seller builds', async () => {
  const signIn = read('src/views/SignIn.jsx');
  const src = signIn.match(/export const emailCreatesAccount = (\(kind\) => [^;]+);/);
  assert.ok(src);
  const fn = eval(src[1]);
  assert.equal(fn('public'), true);
  assert.equal(fn('seller'), true);
  assert.equal(fn('owner'), false);
  assert.equal(fn(''), false, 'unset build fails closed');
  assert.equal(fn(undefined), false);
});

test('an already signed-in popup still hands over: deliver claims the flow itself', () => {
  const posted = [];
  const win = {
    location: { origin: ORIGIN, search: '?popup_signin=1&provider=oilgate&flow=f-signed-in' },
    opener: { location: { origin: ORIGIN }, closed: false, postMessage: (m) => posted.push(m) },
    sessionStorage: storage(),
    close: () => {},
    setTimeout: () => 0,
  };
  assert.equal(deliverPopupSession(session, win), true);
  assert.equal(posted[0].flow, 'f-signed-in');
});
