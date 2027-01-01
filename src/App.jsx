import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { supabase, configured } from './lib/supabase.js';
import { useHashRoute } from './lib/useHashRoute.js';
import { SITE_KIND, siteRules, requestAccessAllowed, openViewerAllowed } from './lib/site.js';
import { readLensFromLocation, saveStoredLenderLens } from './lib/lenderLens.js';
import { deliverPopupSession, openOwnerPopup } from './lib/frameAuth.js';
import { ownerPopupUrl } from './lib/ogIdSignIn.js';
import { clearSignedOut } from './lib/signOut.js';
import SignIn from './views/SignIn.jsx';
import Home from './views/Home.jsx';
import DealRoom from './views/DealRoom.jsx';
import Join from './views/Join.jsx';
import RequestAccess from './views/RequestAccess.jsx';
import Shell, { Card, Empty } from './components/Shell.jsx';
import MyPageLink from './components/MyPageLink.jsx';
import NamePrompt, { sessionName } from './components/NamePrompt.jsx';
import OilgateFamilyFooter from './components/OilgateFamilyFooter.jsx';

const OpenViewer =
  import.meta.env.VITE_SITE_KIND === 'owner'
    ? null
    : lazy(() => import('./views/OpenViewer.jsx'));

const rules = siteRules(SITE_KIND);

export default function App({ framedOwner = false }) {
  const route = useHashRoute();
  const [session, setSession] = useState(undefined);
  // The owner answer, tied to the user id it was checked for: a new session never borrows the
  // previous user's answer (undefined until its own check is back).
  const [ownerCheck, setOwnerCheck] = useState(null);
  const isOwner = session && ownerCheck?.userId === session.user.id ? ownerCheck.ok : undefined;
  const [namedNow, setNamedNow] = useState('');
  const popupRef = useRef(null);
  const urlLens = typeof window !== 'undefined' ? readLensFromLocation(window.location.hash, window.location.search) : '';

  useEffect(() => {
    if (urlLens) saveStoredLenderLens(urlLens);
  }, [urlLens]);

  useEffect(() => {
    if (!configured) return;
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => {
      setSession(s);
      if (s) clearSignedOut();
      const back = localStorage.getItem('returnTo');
      if (s && back) { localStorage.removeItem('returnTo'); window.location.hash = back; }
    });
    return () => data.subscription.unsubscribe();
  }, [framedOwner]);

  // The framed owner page: stop watching its sign-in popup when it goes away.
  useEffect(() => () => popupRef.current?.stop(), []);

  // In the owner popup this site opened: hand the session back only once the owner check has
  // passed for THIS session's user (a turned-away account stays here to switch accounts).
  useEffect(() => {
    if (!configured || framedOwner || SITE_KIND !== 'owner') return;
    if (!session || isOwner !== true) return;
    deliverPopupSession(session, window);
  }, [framedOwner, session, isOwner]);

  // Owner or not decides which site may show anything. Checked before any page loads its data.
  const userId = session?.user?.id;
  useEffect(() => {
    if (!userId) { setOwnerCheck(null); return; }
    let cancelled = false;
    supabase.from('commercial_owners').select('email').then(({ data }) => {
      if (!cancelled) setOwnerCheck({ userId, ok: (data || []).length > 0 });
    });
    return () => { cancelled = true; };
  }, [userId]);

  const showingSignIn = configured && route.name !== 'open-viewer' && session === null;
  const content = (() => {
    if (!configured) return <Shell><p className="text-ink-soft">This site isn't connected to its database yet.</p></Shell>;
    if (route.name === 'open-viewer') {
      if (!openViewerAllowed(SITE_KIND) || !OpenViewer) return <Closed text="Open the link you were sent." />;
      return (
        <Suspense fallback={<Shell><p className="text-ink-soft">Loading…</p></Shell>}>
          <OpenViewer slug={route.slug} token={route.token} tab={route.tab} />
        </Suspense>
      );
    }
    if (session === undefined) return <Shell><p className="text-ink-soft">Loading…</p></Shell>;
    if (!session) {
      if (framedOwner) {
        // Inside the allowed parent frame: the same OG-ID card; its buttons open the sign-in popup
        // (popup_signin=1, the chosen provider and a one-time flow id). Only the session answering
        // that flow is accepted. Returns an error message when the popup was blocked.
        const openPopup = (kind) => {
          popupRef.current?.stop();
          const opened = openOwnerPopup({
            buildUrl: (flow) => ownerPopupUrl(kind, flow),
            onSession: (tokens) => { supabase.auth.setSession(tokens); },
          });
          popupRef.current = opened.ok ? opened : null;
          return opened.error;
        };
        return <SignIn canRequestAccess={false} requestingAccess={false} urlLens={urlLens} framedOwnerPopup={openPopup} />;
      }
      return <SignIn canRequestAccess={rules.guestsAllowed && requestAccessAllowed(SITE_KIND) && route.name !== 'join'} requestingAccess={route.name === 'request-access' && rules.guestsAllowed && requestAccessAllowed(SITE_KIND)} urlLens={urlLens} />;
    }
    if (isOwner === undefined) return <Shell session={session}><p className="text-ink-soft">Loading…</p></Shell>;
    if (isOwner && !rules.ownerAllowed) return <Closed session={session} text="You’re signed in as the buyer. Your page opens only at your private address." />;
    if (!isOwner && !rules.guestsAllowed) {
      return (
        <Shell session={session} head={<h1 className="font-display text-3xl font-semibold">Wrong address</h1>}>
          <MyPageLink session={session} fallback="This email hasn’t been given access yet. If you were just approved, use the link in your approval email." />
        </Shell>
      );
    }
    if (!isOwner && !sessionName(session) && !namedNow) return <NamePrompt session={session} onDone={setNamedNow} />;
    if (!isOwner && rules.guestsAllowed && requestAccessAllowed(SITE_KIND) && route.name === 'request-access') return <RequestAccess key={session.user.id} session={session} urlLens={urlLens} />;
    if (route.name === 'join') return <Join token={route.token} session={session} urlLens={urlLens} />;
    return route.name === 'deal'
      ? <DealRoom key={`${session.user.id}:${route.slug}`} slug={route.slug} tab={route.tab} sub={route.sub} session={session} urlLens={urlLens} />
      : <Home session={session} urlLens={urlLens} />;
  })();
  return SITE_KIND === 'owner' || showingSignIn ? content : <>{content}<OilgateFamilyFooter /></>;
}

function Closed({ session, text }) {
  return (
    <Shell session={session} head={<h1 className="font-display text-3xl font-semibold">Not here</h1>}>
      <Card><Empty>{text}</Empty></Card>
    </Shell>
  );
}
