export const FRAME_SESSION_MSG_TYPE = 'og-session';
export const POPUP_QUERY_PARAM = 'popup_signin';
// The popup's one-time flow id, kept in the popup's own tab across the trip to the provider.
export const POPUP_FLOW_KEY = 'og_popup_flow';
// Fallback delivery when a provider's Cross-Origin-Opener-Policy cuts the popup's opener link.
export const POPUP_CHANNEL = 'og-commercial-auth';
// The framed page checks every 500 ms whether its popup closed, and gives up after 240 checks.
export const POPUP_POLL_MS = 500;
export const POPUP_MAX_CHECKS = 240;

export function parseAllowedOrigin(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    return u.origin;
  } catch {
    return null;
  }
}

export function isAllowedFrameParent({ siteKind, allowedParent, framed, ancestorOrigins, referrer }) {
  if (!framed) return true;
  if (siteKind !== 'owner') return false;
  const allowed = parseAllowedOrigin(allowedParent);
  if (!allowed) return false;
  if (ancestorOrigins && typeof ancestorOrigins.length === 'number' && ancestorOrigins.length > 0) {
    return Array.from(ancestorOrigins).every((origin) => origin === allowed);
  }
  if (typeof referrer === 'string' && referrer.trim()) {
    try {
      return new URL(referrer).origin === allowed;
    } catch {
      return false;
    }
  }
  return false;
}

// True only when every frame above this page is this same site (same origin). Only the site
// itself (or a browser extension acting inside it, such as the Oilgate phone view) can do that,
// so it is not a clickjacking risk. Any other parent, or an unreadable one, returns false.
export function isSelfFramed({ framed, ownOrigin, topOrigin, ancestorOrigins }) {
  if (!framed || typeof ownOrigin !== 'string' || !ownOrigin || ownOrigin === 'null') return false;
  if (topOrigin !== ownOrigin) return false;
  if (ancestorOrigins && typeof ancestorOrigins.length === 'number') {
    return Array.from(ancestorOrigins).every((origin) => origin === ownOrigin);
  }
  return true;
}

// A session message counts only when it comes from this site and answers the one popup sign-in
// this framed page started and is still waiting for (its one-time flow id).
export function isExpectedPopupMessage(data, pendingFlow) {
  if (!pendingFlow || !data || typeof data !== 'object') return false;
  if (data.type !== FRAME_SESSION_MSG_TYPE || data.flow !== pendingFlow) return false;
  return typeof data.access_token === 'string' && data.access_token.length > 0
    && typeof data.refresh_token === 'string' && data.refresh_token.length > 0;
}

export function isValidSessionMessage(event, expectedOrigin, pendingFlow) {
  if (!event || !expectedOrigin) return false;
  if (event.origin !== expectedOrigin) return false;
  return isExpectedPopupMessage(event.data, pendingFlow);
}

function hasPopupMarker(win) {
  try {
    return new URLSearchParams(win.location?.search || '').get(POPUP_QUERY_PARAM) === '1';
  } catch {
    return false;
  }
}

function storedFlow(win) {
  try {
    return win.sessionStorage?.getItem(POPUP_FLOW_KEY) || '';
  } catch {
    return '';
  }
}

// True only in a popup this site opened itself: the address has a flow id and the opener is
// this same site. Another website can open the popup address too, but reading its opener's origin
// then throws, so nothing is claimed (no sign-in starts, no tab closes).
export function claimPopupFlow(win = typeof window !== 'undefined' ? window : null) {
  if (!win) return false;
  try {
    const flow = new URLSearchParams(win.location?.search || '').get('flow');
    if (!flow || !win.opener || win.opener.location.origin !== win.location.origin) return false;
    win.sessionStorage.setItem(POPUP_FLOW_KEY, flow);
    return true;
  } catch {
    return false;
  }
}

// In a popup sign-in this site claimed: the popup marker is in the address and the flow id was
// remembered. Never set by a foreign link.
export function isPopupSignInFlow(win = typeof window !== 'undefined' ? window : null) {
  if (!win) return false;
  return hasPopupMarker(win) && Boolean(storedFlow(win));
}

export function clearPopupSignInFlow(win = typeof window !== 'undefined' ? window : null) {
  if (!win) return;
  try {
    win.sessionStorage?.removeItem(POPUP_FLOW_KEY);
  } catch {
    // Ignore storage failures.
  }
}

// In the popup, once the owner check has passed for THIS session's user: hand the session to the
// page that opened it (same origin only) with the one-time flow id, then close. Gated on the popup
// marker and the remembered flow id, not on window.opener: when COOP cut the opener link the
// BroadcastChannel still delivers. Returns true when it handed over.
export function deliverPopupSession(session, win = typeof window !== 'undefined' ? window : null) {
  if (!win || !session?.access_token || !session?.refresh_token) return false;
  if (!hasPopupMarker(win)) return false;
  // Already signed in here: the sign-in page never mounted, so remember the flow now.
  claimPopupFlow(win);
  const flow = storedFlow(win);
  if (!flow) return false;
  clearPopupSignInFlow(win);
  const payload = {
    type: FRAME_SESSION_MSG_TYPE,
    flow,
    access_token: session.access_token,
    refresh_token: session.refresh_token,
  };
  try {
    if (win.opener && !win.opener.closed) win.opener.postMessage(payload, win.location.origin);
  } catch {
    // Ignore a cut or foreign opener.
  }
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(POPUP_CHANNEL);
      ch.postMessage(payload);
      ch.close();
    }
  } catch {
    // Ignore.
  }
  if (win.opener && typeof win.close === 'function') {
    const later = typeof win.setTimeout === 'function' ? win.setTimeout.bind(win) : setTimeout;
    later(() => win.close(), 150);
  }
  return true;
}

// In the framed owner page: open the sign-in popup for one provider with a fresh one-time flow id,
// straight from the click. Accepts only the session answering that flow (postMessage from this
// origin, or the BroadcastChannel), stops watching after POPUP_MAX_CHECKS, and returns
// { ok, error, stop } where stop() is the cleanup.
export function openOwnerPopup({ win = window, buildUrl, onSession, uuid = () => crypto.randomUUID() }) {
  const flow = uuid();
  const popup = win.open(buildUrl(flow), 'og-owner-signin', 'popup=yes,width=500,height=640');
  if (!popup) {
    return {
      ok: false,
      error: `Sign-in popup was blocked. Allow popups for ${win.location.hostname} or open this page in a new tab.`,
      stop: () => {},
    };
  }
  let pending = flow;
  let timer = null;
  let ch = null;
  const accept = (data) => {
    if (!isExpectedPopupMessage(data, pending)) return;
    pending = null;
    stop();
    onSession({ access_token: data.access_token, refresh_token: data.refresh_token });
  };
  const onMessage = (event) => {
    if (event.origin !== win.location.origin) return;
    accept(event.data);
  };
  function stop() {
    if (timer !== null) clearInterval(timer);
    timer = null;
    win.removeEventListener('message', onMessage);
    try { ch?.close(); } catch { /* ignore */ }
    ch = null;
  }
  win.addEventListener('message', onMessage);
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      ch = new BroadcastChannel(POPUP_CHANNEL);
      ch.onmessage = (e) => accept(e.data);
    }
  } catch {
    ch = null;
  }
  let checks = 0;
  timer = setInterval(() => {
    checks += 1;
    if (!popup.closed && checks <= POPUP_MAX_CHECKS) return;
    clearInterval(timer);
    timer = null;
    // The handoff can land just after the popup closes, so stop listening a moment later.
    setTimeout(() => { if (pending === flow) { pending = null; stop(); } }, 2000);
  }, POPUP_POLL_MS);
  return { ok: true, error: '', stop: () => { pending = null; stop(); } };
}
