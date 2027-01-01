import { useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase.js';
import { OG_ID_LOGIN_THEMES, OgIdLoginCard, OgIdLoginNotice, ogIdLoginTheme } from '../components/og-id-login-card.tsx';
import RoleChoice from '../components/RoleChoice.jsx';
import { readRequestRole, saveRequestRole } from '../lib/requestRoles.js';
import { appendLensToHash, normalizeLenderLens, readLensFromLocation, readStoredLenderLens, saveStoredLenderLens } from '../lib/lenderLens.js';

import { SITE_KIND } from '../lib/site.js';
import { SITE_BRAND } from '../lib/dealsHome.js';
import { POPUP_QUERY_PARAM, claimPopupFlow, isPopupSignInFlow } from '../lib/frameAuth.js';
import { hasCallbackParams, popupProvider, startProviderSignIn } from '../lib/ogIdSignIn.js';
import { asksWhichAccount } from '../lib/signOut.js';

const COMMERCIAL_ICON_SRC =
  typeof window !== 'undefined'
    ? new URL('./brand/oilgate-commercial-icon.png', window.location.href).href
    : './brand/oilgate-commercial-icon.png';

// The one OG-ID login card, in this site's colors with its own logo (served from this site).
export const COMMERCIAL_THEME = ogIdLoginTheme({
  ...OG_ID_LOGIN_THEMES.realty,
  key: 'commercial',
  appName: SITE_BRAND,
  logo: { kind: 'mark', src: COMMERCIAL_ICON_SRC, alt: '' },
  name: { kind: 'text', family: '"Fraunces", ui-serif, Georgia, serif', weight: 600, size: 28 },
  pageBg: 'linear-gradient(155deg,#0f1a33 0%,#14213d 60%,#22355e 100%)',
  ink: '#14213d',
  primary: '#14213d',
});

const COMMERCIAL_PARENTS = ['crew', 'commercial', 'realty'];

const redirect = (lens = '') => {
  const base = window.location.origin + window.location.pathname;
  const params = new URLSearchParams();
  if (SITE_KIND === 'owner' && isPopupSignInFlow(window)) params.set(POPUP_QUERY_PARAM, '1');
  const cleanLens = normalizeLenderLens(lens);
  if (cleanLens) params.set('lens', cleanLens);
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
};
const remember = (lens = '') => {
  if (window.location.hash.length > 2) localStorage.setItem('returnTo', window.location.hash);
  if (lens) saveStoredLenderLens(lens);
};

export default function SignIn({ canRequestAccess, requestingAccess, urlLens = '', framedOwnerPopup = null }) {
  const activeLens = normalizeLenderLens(urlLens)
    || (typeof window !== 'undefined' ? readLensFromLocation(window.location.hash, window.location.search) : '')
    || readStoredLenderLens();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const autoStarted = useRef(false);
  const [role, setRole] = useState(() => {
    if (!requestingAccess) return '';
    const stored = readRequestRole();
    if (stored) return stored;
    return activeLens ? 'lender' : '';
  });
  const blocked = requestingAccess && !role;

  useEffect(() => {
    if (requestingAccess && activeLens && !readRequestRole()) {
      setRole((cur) => cur || 'lender');
      saveRequestRole('lender');
    }
  }, [requestingAccess, activeLens]);

  const pick = (r) => { setRole(r); saveRequestRole(r); };

  const provider = (kind) => {
    if (blocked) return;
    setError('');
    // The owner site inside its allowed parent frame: the existing popup signs in, opened
    // straight from the click so the browser allows it.
    if (framedOwnerPopup) {
      const message = framedOwnerPopup(kind);
      if (message) setError(message);
      return;
    }
    if (requestingAccess && role) saveRequestRole(role);
    remember(activeLens);
    setBusy(true);
    void startProviderSignIn(supabase, kind, redirect(activeLens), { choose: asksWhichAccount() }).then((message) => {
      if (message) { setError(message); setBusy(false); }
    });
  };

  // In the owner popup this site opened (its opener is this same site): claim the one-time flow id,
  // then start the chosen sign-in by itself. A foreign link claims nothing and starts nothing.
  useEffect(() => {
    if (autoStarted.current || framedOwnerPopup || SITE_KIND !== 'owner' || hasCallbackParams(window)) return;
    const kind = popupProvider(window);
    if (!kind || !claimPopupFlow(window)) return;
    autoStarted.current = true;
    provider(kind);
  }, []);

  const statusNotices = error ? <OgIdLoginNotice tone="error"><span>{error}</span></OgIdLoginNotice> : null;

  if (requestingAccess) {
    return (
      <OgIdLoginCard
        theme={COMMERCIAL_THEME}
        parents={COMMERCIAL_PARENTS}
        handOff={false}
        busy={busy || blocked}
        onOgId={() => provider('oilgate')}
        onGoogle={() => provider('google')}
        notices={
          <>
            <section className="space-y-2" aria-labelledby="request-role">
              <h2 id="request-role" className="text-sm font-semibold text-ink">1. Your Role</h2>
              <RoleChoice value={role} onChange={pick} />
            </section>
            <h2 className={`text-sm font-semibold text-ink ${blocked ? 'opacity-50' : ''}`}>2. Verify Your Email and Send</h2>
            {statusNotices}
          </>
        }
      >
        <a className="ogl-textbtn" href={appendLensToHash('#/', activeLens)}>Back to Sign In</a>
      </OgIdLoginCard>
    );
  }

  return (
    <OgIdLoginCard
      theme={COMMERCIAL_THEME}
      parents={COMMERCIAL_PARENTS}
      handOff={!canRequestAccess}
      busy={busy}
      onOgId={() => provider('oilgate')}
      onGoogle={() => provider('google')}
      notices={statusNotices}
    >
      {canRequestAccess && <a className="ogl-textbtn" href={appendLensToHash('#/request-access', activeLens)}>Request Access</a>}
    </OgIdLoginCard>
  );
}
