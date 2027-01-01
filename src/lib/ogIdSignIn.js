// OG-ID sign-in: "Continue With OG-ID" (Supabase provider custom:oilgate) and "Continue With
// Google", in the same window. Same method as oilgate-realty-os (src/app/AuthContext.tsx,
// src/lib/og-id-kit.ts):
// - Top level: Supabase leaves this page and comes back to it.
// - Inside a frame of this same site (the Oilgate Phone View): the TOP window goes to sign-in,
//   in the same browser tab (Google refuses to load inside a frame). The PKCE verifier is saved
//   in this origin's storage, which the top window shares.
// - The owner site inside its allowed parent frame keeps its existing popup (frameAuth.js); the
//   popup starts the chosen sign-in by itself (see SignIn.jsx) and hands the session back.
// OG-ID never grants access: the owner check and each role's own rules still decide.
import { POPUP_QUERY_PARAM } from './frameAuth.js';

// After a Sign Out, OG-ID asks which account to use. Supabase drops prompt=select on the way, so this page does the asking.
const CHOOSE_URL = 'https://oilgateai.com/sso/choose?next=';

export const OG_ID_PROVIDERS = ['oilgate', 'google'];

export const supabaseProvider = (kind) => (kind === 'oilgate' ? 'custom:oilgate' : 'google');

function framed(win) {
  try {
    return win.self !== win.top;
  } catch {
    return true;
  }
}

// The window a sign-in should navigate: this window at top level, the outer window when every
// frame above is this same site, null inside another site's frame.
export function signInWindow(win = window) {
  if (!framed(win)) return win;
  try {
    let outer = win;
    while (outer !== outer.parent) {
      outer = outer.parent;
      if (outer.location.origin !== win.location.origin) return null;
    }
    if (outer !== win) return outer;
  } catch {
    // The outer window is another site.
  }
  return null;
}

// A page that leaves before it has finished loading drops out of the browser's history, so Back from
// OG-ID would skip it. Wait for the page first, four seconds at most.
export function pageLoaded(win = window, limitMs = 4000) {
  if (!win.document || win.document.readyState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    win.addEventListener('load', () => setTimeout(resolve, 0), { once: true });
    const limit = setTimeout(resolve, limitMs);
    limit?.unref?.();
  });
}

// Starts a provider sign-in. Returns an error message, or '' when it started. `choose`: after a Sign Out.
export async function startProviderSignIn(client, kind, redirectTo, { choose = false } = {}) {
  const target = signInWindow();
  if (!target) return 'Open this page directly to sign in.';
  await pageLoaded();
  const inFrame = target !== window;
  const ask = choose && kind === 'oilgate';
  const { data, error } = await client.auth.signInWithOAuth({
    provider: supabaseProvider(kind),
    options: {
      redirectTo,
      ...(kind === 'google' ? { queryParams: { prompt: 'select_account' } } : {}),
      ...(inFrame || ask ? { skipBrowserRedirect: true } : {}),
    },
  });
  if (error) return kind === 'google' ? 'Google sign-in isn’t available yet. Please try again.' : 'OG-ID sign-in isn’t available yet. Please try again.';
  if (inFrame || ask) {
    if (!data?.url) return 'Sign-in could not start. Try again.';
    target.location.assign(ask ? CHOOSE_URL + encodeURIComponent(data.url) : data.url);
  }
  return '';
}

// The owner site inside its allowed parent frame: the popup address for one provider, carrying
// the one-time flow id the framed page waits for.
export function ownerPopupUrl(kind, flow, win = window) {
  const provider = OG_ID_PROVIDERS.includes(kind) ? kind : 'oilgate';
  return `${win.location.origin}${win.location.pathname}?${POPUP_QUERY_PARAM}=1&provider=${provider}&flow=${encodeURIComponent(flow)}`;
}

// True when the address is the provider's way back (code or token): never restart a sign-in then.
export function hasCallbackParams(win = window) {
  try {
    const params = new URLSearchParams(win.location.search || '');
    const hash = win.location.hash || '';
    return params.has('code') || params.has('error') || hash.includes('access_token=') || hash.includes('error=');
  } catch {
    return false;
  }
}

// The provider a popup was opened for, only when this site's own page opened it (another site can
// open the address too, but reading its opener's origin then throws).
export function popupProvider(win = window) {
  try {
    const raw = new URLSearchParams(win.location.search).get('provider');
    if (!OG_ID_PROVIDERS.includes(raw)) return '';
    if (!win.opener || win.opener.location.origin !== win.location.origin) return '';
    return raw;
  } catch {
    return '';
  }
}
