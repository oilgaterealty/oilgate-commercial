import { Suspense, lazy, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { supabase } from '../lib/supabase.js';
import { roleLabel } from '../lib/format.js';
import { setDealNames, buyerName } from '../lib/people.js';
import { getLiveSellerSummary, subscribeDealStore } from '../lib/dealStore.js';
import Shell, { Card, Empty, PropertyHead, Skeleton } from '../components/Shell.jsx';
import { useAcquisitionsHost } from '../host.js';
import { appendLensToHash, normalizeLenderLens } from '../lib/lenderLens.js';

const Owner = import.meta.env.VITE_SITE_KIND === 'public' || import.meta.env.VITE_SITE_KIND === 'seller' ? null : lazy(() => import('./Owner.jsx'));
const Realtor = import.meta.env.VITE_SITE_KIND === 'seller' ? null : lazy(() => import('./Realtor.jsx'));
// The public build includes the seller page too, so the realtor can open the seller's view (read-only).
const Seller = lazy(() => import('./Seller.jsx'));
const Lender = import.meta.env.VITE_SITE_KIND === 'seller' ? null : lazy(() => import('./Lender.jsx'));
const Reviewer = import.meta.env.VITE_SITE_KIND === 'seller' ? null : lazy(() => import('./Reviewer.jsx'));

const PREVIEWABLE = ['seller', 'realtor', 'reviewer', 'lender', 'viewer'];

function Page({ role, ...p }) {
  if (role === 'owner' && Owner) return <Owner {...p} />;
  if (role === 'realtor' && Realtor) return <Realtor {...p} />;
  if (role === 'seller' && Seller) return <Seller {...p} />;
  if (role === 'lender' && Lender) return <Lender {...p} />;
  if (Reviewer) return <Reviewer {...p} role={role} />; // reviewer, viewer, guest
  return null;
}

function PreviewFrame({ slug, sub, children, others = PREVIEWABLE, exitLabel = 'Exit', backBar = false, backHref = '' }) {
  const bannerRef = useRef(null);
  const [bannerHeight, setBannerHeight] = useState(0);

  useEffect(() => {
    const el = bannerRef.current;
    if (!el) return undefined;
    const sync = () => {
      const next = Math.ceil(el.getBoundingClientRect().height);
      setBannerHeight((prev) => (prev === next ? prev : next));
    };
    sync();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(sync) : null;
    if (ro) ro.observe(el);
    window.addEventListener('resize', sync);
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      document.fonts.ready.then(sync).catch(() => {});
    }
    return () => {
      if (ro) ro.disconnect();
      window.removeEventListener('resize', sync);
    };
  }, [sub]);

  return (
    <div className="min-h-screen" style={{ '--preview-banner-h': `${bannerHeight}px` }}>
      <div
        ref={bannerRef}
        data-preview-banner="true"
        className={backBar
          ? 'sticky top-0 z-40 flex items-center gap-3 bg-ink px-3 py-2 text-white sm:px-4'
          : 'sticky top-0 z-40 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-ink px-3 py-1.5 text-center text-[11px] leading-snug text-white sm:px-4 sm:text-xs'}
      >
        {backBar ? (
          <>
            <a href={backHref || `#/d/${slug}`} data-back-to-my-page className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl bg-warm px-4 text-sm font-semibold text-ink shadow-sm transition hover:bg-warm-soft sm:text-base">
              <span aria-hidden="true">←</span> {exitLabel}
            </a>
            <span className="min-w-0 text-xs leading-snug text-white/85 sm:text-sm">You’re seeing the seller’s page, exactly as they see it. Nothing can be sent from here.</span>
          </>
        ) : (
        <>
        <span className="w-full sm:w-auto">Seeing it as the {roleLabel[sub].toLowerCase()}. Nothing can be sent from here.</span>
        <nav aria-label="Preview roles" className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
          {others.filter((r) => r !== sub).map((r) => <a key={r} href={`#/d/${slug}/view/${r}`} className="shrink-0 underline-offset-2 text-white/90 hover:underline">{roleLabel[r]}</a>)}
          <a href={`#/d/${slug}`} className="shrink-0 rounded-full bg-white px-3 py-0.5 font-medium text-ink">{exitLabel}</a>
        </nav>
        </>
        )}
      </div>
      {children}
    </div>
  );
}

export default function DealRoom({ slug, tab, sub, session, urlLens = '' }) {
  const host = useAcquisitionsHost();
  const effectiveSlug = slug || host.dealSlug;
  const [state, setState] = useState({ loading: true });
  const viewing = tab === 'view';

  useEffect(() => {
    let alive = true;
    (async () => {
      const [{ data: role }, { data: deal }] = await Promise.all([
        supabase.rpc('commercial_my_role', { p_slug: effectiveSlug }),
        supabase.from('commercial_deals').select('*').eq('slug', effectiveSlug).maybeSingle(),
      ]);
      if (!alive) return;
      const { data: member } = await supabase.from('commercial_members').select('display_name,company,default_lens,ntfy_topic,role,extra_roles').eq('deal_id', deal?.id ?? '00000000-0000-0000-0000-000000000000').eq('email', session.user.email.toLowerCase()).maybeSingle();
      if (!alive) return;
      setState({ loading: false, role, deal, member });
      if (deal && role && role !== 'owner' && host.roleAllowedHere(host.siteKind, role)) {
        try {
          await supabase.rpc('commercial_log_view', { p_slug: effectiveSlug });
        } catch {
          // view logging is best-effort
        }
      }
    })();
    return () => { alive = false; };
  }, [effectiveSlug, session.user.email, viewing]);

  // Owner previewing the realtor page who taps "See the seller's view": show exactly what the realtor gets
  // (the gold Back bar), and remember it while moving between seller tabs.
  const fromRealtorRef = useRef(false);
  if (!viewing || sub !== 'seller') fromRealtorRef.current = false;
  else if (/[?&]from=realtor\b/.test(window.location.hash)) fromRealtorRef.current = true;

  const dealId = state.deal?.id;
  const liveSellerSummary = useSyncExternalStore(
    (cb) => (dealId ? subscribeDealStore(dealId, cb) : () => {}),
    () => (dealId ? getLiveSellerSummary(dealId) : null),
    () => (dealId ? getLiveSellerSummary(dealId) : null),
  );

  // Names follow who is looking: the seller (and "See as seller") never gets the buyer's name.
  setDealNames(state.deal, viewing && ((state.role === 'owner' && PREVIEWABLE.includes(sub)) || (state.role === 'realtor' && sub === 'seller')) ? sub : state.role);
  const me = {
    uid: session.user.id,
    email: session.user.email.toLowerCase(),
    name: state.member?.display_name || (state.role === 'owner' && state.deal ? buyerName(state.deal) : ''),
    company: state.member?.company || '',
  };
  const cleanUrlLens = normalizeLenderLens(urlLens);
  const initialLens = cleanUrlLens || normalizeLenderLens(state.member?.default_lens) || 'bridge';

  if (state.loading) return <Shell session={session}><Card><Skeleton label="Loading deal" /></Card></Shell>;
  if (!state.deal || !state.role) {
    return (
      <Shell session={session} head={<h1 className="font-display text-3xl font-semibold">No access yet</h1>}>
        <Card><Empty>This email ({session.user.email}) hasn’t been added to this property. Ask the person who invited you to add it, then refresh.</Empty></Card>
      </Shell>
    );
  }

  if (!host.roleAllowedHere(host.siteKind, state.role)) {
    const publicSite = host.publicSiteUrl || '';
    return (
      <Shell session={session} head={<h1 className="font-display text-3xl font-semibold">Not here</h1>}>
        {state.role === 'seller' && publicSite
          ? <Card><Empty>Your page is at <a className="underline" href={publicSite}>{publicSite.replace(/^https:\/\/|\/$/g, '')}</a>.</Empty></Card>
          : state.role === 'owner' ? <Card><Empty>You’re signed in as the buyer. Your page opens only at your private address.</Empty></Card>
          : host.renderNoAccessFallback
            ? host.renderNoAccessFallback({ session, fallback: 'Open the private link you were sent.' })
            : <Card><Empty>Open the private link you were sent.</Empty></Card>}
      </Shell>
    );
  }

  // Full-screen "see as" for the owner: the exact page that role gets, with nothing sendable.
  // The realtor can also open the seller's view the same read-only way.
  const realtorSeesSeller = viewing && state.role === 'realtor' && sub === 'seller';
  const ownerAsRealtorSeesSeller = viewing && state.role === 'owner' && sub === 'seller' && fromRealtorRef.current;
  const realtorBar = realtorSeesSeller || ownerAsRealtorSeesSeller;
  if (viewing && ((state.role === 'owner' && PREVIEWABLE.includes(sub)) || realtorSeesSeller)) {
    const innerTab = (window.location.hash.split('/')[5] || '').split('?')[0];
    return (
      <PreviewFrame slug={effectiveSlug} sub={sub} others={realtorBar ? [] : PREVIEWABLE} exitLabel={realtorBar ? 'Back to my page' : 'Exit'} backBar={realtorBar} backHref={ownerAsRealtorSeesSeller ? `#/d/${effectiveSlug}/view/realtor` : `#/d/${effectiveSlug}`}>
        <Shell head={<PropertyHead deal={state.deal} role={sub} />} wide={sub === 'seller'}>
          <Suspense fallback={<Card><Skeleton label="Loading preview" /></Card>}>
            <Page role={sub} deal={state.deal} me={{ email: '__preview__', name: 'Preview', company: '' }} preview tab={innerTab} initialLens={cleanUrlLens || 'bridge'} urlLens={cleanUrlLens} liveSummary={sub === 'seller' ? liveSellerSummary : null} />
          </Suspense>
        </Shell>
      </PreviewFrame>
    );
  }

  const settingsActive = tab === 'settings' || tab === 'people';
  const dealsAction = state.role !== 'seller' && host.siteKind !== 'seller' ? (
    <a
      href={appendLensToHash('#/', cleanUrlLens)}
      className="inline-flex min-h-[36px] shrink-0 items-center whitespace-nowrap rounded-full border border-line bg-white px-2.5 text-[11px] font-medium text-ink transition hover:border-ink sm:px-3 sm:text-xs"
    >
      Deals
    </a>
  ) : null;
  const settingsGear = state.role === 'owner' ? (
    <a
      href={settingsActive ? `#/d/${state.deal.slug}` : `#/d/${state.deal.slug}/settings`}
      aria-label="Settings"
      aria-pressed={settingsActive}
      data-settings-gear="true"
      title="Settings"
      className={`inline-flex h-9 min-h-[36px] w-9 min-w-[36px] shrink-0 items-center justify-center rounded-full border transition ${
        settingsActive
          ? 'border-ink bg-ink text-white'
          : 'border-line bg-white text-ink hover:border-ink'
      }`}
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4.5 w-4.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z" />
        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
      </svg>
    </a>
  ) : null;
  const extraRoles = state.role !== 'owner' && state.role !== 'seller' && !viewing
    ? (state.member?.extra_roles || []).filter((r) => roleLabel[r] && r !== state.role)
    : [];
  const roleSwitch = extraRoles.length ? (
    <RoleSwitch dealId={state.deal.id} current={state.role} others={extraRoles} />
  ) : null;
  const ownerHeaderAction = (dealsAction || settingsGear || roleSwitch) ? (
    <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
      {roleSwitch}
      {dealsAction}
      {settingsGear}
    </div>
  ) : null;

  return (
    <Shell session={session} role={state.role === 'owner' ? null : roleLabel[state.role]} head={<PropertyHead deal={state.deal} role={state.role} />} headerAction={ownerHeaderAction} wide={state.role === 'seller' || state.role === 'owner'}>
      <Suspense fallback={<Empty>Loading…</Empty>}>
        <Page role={state.role} deal={state.deal} me={me} member={state.member} session={session} tab={tab} initialLens={initialLens} urlLens={cleanUrlLens} />
      </Suspense>
    </Shell>
  );
}

// "View as" switch for someone the owner gave more than one view. Same link, same sign-in.
function RoleSwitch({ dealId, current, others }) {
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const pick = async (r) => {
    if (r === current || busy) return;
    setBusy(r); setErr('');
    const { error } = await supabase.rpc('commercial_switch_role', { p_deal: dealId, p_role: r });
    if (error) { setBusy(''); setErr('Could not switch. Try again.'); return; }
    window.location.hash = window.location.hash.split('/').slice(0, 3).join('/');
    window.location.reload();
  };
  return (
    <div role="radiogroup" aria-label="View as" data-role-switch className="flex shrink-0 items-center gap-0.5 rounded-full border border-line bg-white p-0.5" title={err || 'Switch your view'}>
      {[current, ...others].map((r) => (
        <button key={r} type="button" role="radio" aria-checked={r === current} onClick={() => pick(r)} disabled={Boolean(busy)}
          className={`min-h-[32px] rounded-full px-2.5 text-[11px] font-medium sm:text-xs ${r === current ? 'bg-ink text-white' : 'text-ink hover:bg-warm-soft'}`}>
          {busy === r ? '…' : roleLabel[r]}
        </button>
      ))}
    </div>
  );
}
