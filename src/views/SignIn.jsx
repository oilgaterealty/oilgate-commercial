import { useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase.js';
import { OG_ID_LOGIN_THEMES, OgIdLoginCard, OgIdLoginNotice, ogIdLoginTheme } from '../components/og-id-login-card.tsx';
import RoleChoice from '../components/RoleChoice.jsx';
import { readRequestRole, saveRequestRole } from '../lib/requestRoles.js';
import { appendLensToHash, normalizeLenderLens, readLensFromLocation, readStoredLenderLens, saveStoredLenderLens } from '../lib/lenderLens.js';

import { SITE_KIND } from '../lib/site.js';
import { SITE_BRAND } from '../lib/dealsHome.js';
import { POPUP_QUERY_PARAM, isPopupSignInFlow } from '../lib/frameAuth.js';
import { ownerPopupUrl, popupProvider, startProviderSignIn } from '../lib/ogIdSignIn.js';

// The one OG-ID login card, in this site's colors with its own logo (served from this site).
export const COMMERCIAL_THEME = ogIdLoginTheme({
  ...OG_ID_LOGIN_THEMES.realty,
  key: 'commercial',
  appName: SITE_BRAND,
  logo: { kind: 'mark', src: './brand/oilgate-commercial-icon.png', alt: '' },
  name: { kind: 'text', family: '"Fraunces", ui-serif, Georgia, serif', weight: 600, size: 28 },
  pageBg: 'linear-gradient(155deg,#0f1a33 0%,#14213d 60%,#22355e 100%)',
  ink: '#14213d',
  primary: '#14213d',
});

// The owner's private site only signs in people who already have an account. The shared and
// seller sites let a visitor's first sign-in create one (then the role and name steps follow).
export const EMAIL_CREATES_ACCOUNT = SITE_KIND !== 'owner';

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

// The email box: always visible, never a password.
function EmailBox({ email, setEmail, onSubmit, disabled }) {
  return (
    <form className="ogl-form" onSubmit={onSubmit} noValidate>
      <label className="ogl-label" htmlFor="signin-email">
        <span className="ogl-sr">Email</span>
        <input
          id="signin-email"
          className="ogl-input"
          name="email"
          type="email"
          autoComplete="email"
          placeholder="Email address"
          value={email}
          disabled={disabled}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
      </label>
      <button type="submit" className="ogl-btn ogl-btn--second" disabled={disabled}>Email Me a Sign-In Link</button>
    </form>
  );
}

export default function SignIn({ canRequestAccess, requestingAccess, urlLens = '', framedOwnerPopup = null }) {
  const activeLens = normalizeLenderLens(urlLens)
    || (typeof window !== 'undefined' ? readLensFromLocation(window.location.hash, window.location.search) : '')
    || readStoredLenderLens();
  // Never prefilled: no email address is shown to a signed-out visitor.
  const [email, setEmail] = useState('');
  const [state, setState] = useState('');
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
    setError(''); setState('');
    // The owner site inside its allowed parent frame: the existing popup signs in, opened
    // straight from the click so the browser allows it.
    if (framedOwnerPopup) { framedOwnerPopup(ownerPopupUrl(kind)); return; }
    if (requestingAccess && role) saveRequestRole(role);
    remember(activeLens);
    setBusy(true);
    void startProviderSignIn(supabase, kind, redirect(activeLens)).then((message) => {
      if (message) { setError(message); setBusy(false); }
    });
  };

  // In the owner popup this site opened: start the chosen sign-in by itself.
  useEffect(() => {
    if (autoStarted.current || framedOwnerPopup || SITE_KIND !== 'owner' || !isPopupSignInFlow(window)) return;
    const kind = popupProvider(window);
    if (!kind) return;
    autoStarted.current = true;
    provider(kind);
  }, []);

  const link = async (e) => {
    e.preventDefault();
    if (blocked) return;
    const trimmed = email.trim();
    if (!trimmed) { setError('Enter your email address.'); return; }
    if (requestingAccess && role) saveRequestRole(role);
    remember(activeLens);
    setBusy(true); setError(''); setState('');
    const { error: otpError } = await supabase.auth.signInWithOtp({ email: trimmed, options: { emailRedirectTo: redirect(activeLens), shouldCreateUser: EMAIL_CREATES_ACCOUNT } });
    setBusy(false);
    // Same answer whether or not the account exists, so nobody can look up who has one.
    if (!otpError || (otpError.status && otpError.status < 500)) {
      setEmail('');
      setState(EMAIL_CREATES_ACCOUNT ? 'Check your email for the link.' : 'If that email has an account, a sign-in link is on its way.');
      return;
    }
    setError('That link couldn’t be sent. Try again in a minute.');
  };

  const statusNotices = (
    <>
      {state && <OgIdLoginNotice tone="info" role="status"><span>{state}</span></OgIdLoginNotice>}
      {error && <OgIdLoginNotice tone="error"><span>{error}</span></OgIdLoginNotice>}
    </>
  );

  if (requestingAccess) {
    return (
      <OgIdLoginCard
        theme={COMMERCIAL_THEME}
        brandOrigin=""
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
        emailSlot={<EmailBox email={email} setEmail={setEmail} onSubmit={link} disabled={busy || blocked} />}
      >
        <a className="ogl-textbtn" href={appendLensToHash('#/', activeLens)}>Back to Sign In</a>
      </OgIdLoginCard>
    );
  }

  return (
    <OgIdLoginCard
      theme={COMMERCIAL_THEME}
      brandOrigin=""
      busy={busy}
      onOgId={() => provider('oilgate')}
      onGoogle={() => provider('google')}
      notices={state || error ? statusNotices : null}
      emailSlot={<EmailBox email={email} setEmail={setEmail} onSubmit={link} disabled={busy} />}
    >
      {canRequestAccess && <a className="ogl-textbtn" href={appendLensToHash('#/request-access', activeLens)}>Request Access</a>}
    </OgIdLoginCard>
  );
}
