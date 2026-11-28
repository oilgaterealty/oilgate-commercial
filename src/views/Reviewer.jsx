import { buyerName } from '../lib/people.js';
import Comps from './Comps.jsx';
import Offers from './Offers.jsx';
import { Suspense, lazy, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase.js';
import { evaluate, operating, money, pct, valueSummary } from '../lib/dealmath.js';
import { GLOSSARY, abbrLines } from '../lib/glossary.js';
import { useDealModel } from '../lib/useDealModel.js';
import { SITE_KIND, canAccessCityRecords } from '../lib/site.js';
import { Button, Card, CardTitle, Empty, Field, JumpNav, OverlayTrigger, useSectionScroll } from '../components/Shell.jsx';
import { DictatedField } from '../components/Dictation.jsx';
import Messages, { sendToOwner } from '../components/Messages.jsx';
import { useUploads, Uploader, FileList } from '../components/Files.jsx';
import { Cover, useDealGallery } from '../components/Photos.jsx';
import { DealRoomPanel, InPagePanel } from '../components/OverlaySheet.jsx';
import { useSheetBadges } from '../lib/sheetBadges.js';
import PropertyFacts from '../components/PropertyFacts.jsx';
import UnitGallery from '../components/UnitGallery.jsx';
import { seenBy } from '../lib/visibility.js';
import { isUnitsGuide } from '../components/UnitsRentedGuide.jsx';
import RentValue, { isRentValue } from '../components/RentValue.jsx';
import { VIEWER_REQUEST_ROLES } from '../lib/requestRoles.js';

const CityRecords = lazy(() => import('./CityRecords.jsx'));

const OPINIONS = ['Looks good', 'Needs changes', 'Pass'];
const VIEWER_REQUEST_LABEL = {
  idle: 'Request access',
  sending: 'Sending…',
  sent: 'Request sent',
  denied: 'Not approved',
  error: 'Try again',
};

function ViewerAccessRequest({ deal, me, member, preview }) {
  const initialName = preview ? '' : String(member?.display_name || me?.name || '').trim().slice(0, 120);
  const viewerEmail = preview || !me?.email || me.email === '__preview__' ? '' : String(me.email).trim().toLowerCase();
  const [open, setOpen] = useState(false);
  const [requestedRole, setRequestedRole] = useState('lender');
  const [name, setName] = useState(initialName);
  const [company, setCompany] = useState('');
  const [note, setNote] = useState('');
  const [submitState, setSubmitState] = useState('idle');

  const cleanName = name.trim().slice(0, 120);
  const locked = submitState === 'sending' || submitState === 'sent' || submitState === 'denied';

  const submit = async (e) => {
    e.preventDefault();
    if (preview || locked || !cleanName || !viewerEmail) return;
    if (!VIEWER_REQUEST_ROLES.some(([k]) => k === requestedRole)) return;
    setSubmitState('sending');
    try {
      const payload = {
        p_deal: deal.id,
        p_requested_role: requestedRole,
        p_name: cleanName,
        p_note: note.trim().slice(0, 1000),
        ...(requestedRole === 'lender' ? { p_company: company.trim().slice(0, 120) } : {}),
      };
      const { data, error } = await supabase.rpc('commercial_request_viewer_access', payload);
      if (error) {
        setSubmitState('error');
      } else if (data === 'pending') {
        setSubmitState('sent');
      } else if (data === 'denied') {
        setSubmitState('denied');
      } else {
        setSubmitState('error');
      }
    } catch {
      setSubmitState('error');
    }
  };

  return (
    <Card className="!p-3 sm:!p-4">
      <div className="flex flex-nowrap items-center justify-between gap-2">
        <h2 className="font-display text-lg font-semibold sm:text-xl">Request access</h2>
        <Button
          type="button"
          kind={open ? 'secondary' : 'primary'}
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? 'Close' : 'Request access'}
        </Button>
      </div>
      {open && (
        <form onSubmit={submit} className="mt-4 grid gap-3 sm:grid-cols-2">
          <div role="radiogroup" aria-label="Requested role" className="grid grid-cols-2 gap-2 sm:col-span-2">
            {VIEWER_REQUEST_ROLES.map(([k, label]) => {
              const on = requestedRole === k;
              return (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  disabled={locked}
                  onClick={() => {
                    setRequestedRole(k);
                    if (k !== 'lender') setCompany('');
                    if (submitState === 'error') setSubmitState('idle');
                  }}
                  className={`min-h-[44px] rounded-xl border px-3 py-2 text-sm font-medium transition ${on ? 'border-ink bg-ink text-white' : 'border-line bg-white text-ink hover:border-ink'}`}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <label className="grid gap-1 text-xs font-medium text-ink-soft">
            Name
            <Field
              required
              maxLength={120}
              aria-label="Name"
              placeholder="Name"
              disabled={locked}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (submitState === 'error') setSubmitState('idle');
              }}
            />
          </label>
          <label className="grid gap-1 text-xs font-medium text-ink-soft">
            Email
            <Field
              type="email"
              required
              readOnly
              aria-label="Email"
              placeholder="Email"
              value={viewerEmail}
              className="bg-warm-soft/40 text-ink-soft"
            />
          </label>
          {requestedRole === 'lender' && (
            <label className="grid gap-1 text-xs font-medium text-ink-soft">
              Company
              <Field
                maxLength={120}
                aria-label="Company"
                placeholder="Company"
                disabled={locked}
                value={company}
                onChange={(e) => {
                  setCompany(e.target.value);
                  if (submitState === 'error') setSubmitState('idle');
                }}
              />
            </label>
          )}
          <label className={`grid gap-1 text-xs font-medium text-ink-soft ${requestedRole === 'lender' ? '' : 'sm:col-span-2'}`}>
            Note
            <Field
              maxLength={1000}
              aria-label="Note"
              placeholder="Note"
              disabled={locked}
              value={note}
              onChange={(e) => {
                setNote(e.target.value);
                if (submitState === 'error') setSubmitState('idle');
              }}
            />
          </label>
          <div className="sm:col-span-2">
            <Button type="submit" disabled={preview || locked || !requestedRole || !cleanName}>
              {VIEWER_REQUEST_LABEL[submitState] || 'Request access'}
            </Button>
          </div>
        </form>
      )}
    </Card>
  );
}

function QuickOpinion({ deal, me, role, preview }) {
  const [pick, setPick] = useState('');
  const [note, setNote] = useState('');
  const [noteOpen, setNoteOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');

  const send = async (e) => {
    e.preventDefault();
    if (preview || busy || (!pick && !note.trim())) return;
    setBusy(true);
    setStatus('');
    const parts = [pick ? `Quick opinion: ${pick}` : null, note.trim() || null].filter(Boolean);
    try {
      const error = await sendToOwner(deal, me, role, parts.join('\n'), 'Quick opinion');
      setStatus(error ? 'Could not send. Try again.' : `Sent to ${buyerName()}.`);
      if (!error) { setPick(''); setNote(''); setNoteOpen(false); }
    } catch {
      setStatus('Could not send. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section data-quick-opinion className="rounded-2xl border border-line bg-white px-2.5 py-2 shadow-[0_1px_0_rgba(20,33,61,0.04)]">
      <form onSubmit={send} className="space-y-2">
        <div className="flex flex-nowrap items-center gap-1 text-[11px] sm:gap-1.5 sm:text-xs" role="group" aria-label="Quick opinion">
          {OPINIONS.map((label) => (
            <button
              key={label}
              type="button"
              aria-pressed={pick === label}
              onClick={() => setPick((cur) => (cur === label ? '' : label))}
              className={`min-h-[32px] shrink-0 whitespace-nowrap rounded-full border px-2 py-1 font-medium transition sm:px-3 ${
                pick === label ? 'border-ink bg-ink text-white' : 'border-line bg-white text-ink hover:border-ink'
              }`}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            data-quick-opinion-note-toggle
            aria-label="Add note"
            aria-expanded={noteOpen}
            title="Add note"
            onClick={() => setNoteOpen((v) => !v)}
            className={`inline-flex min-h-[32px] min-w-[32px] shrink-0 items-center justify-center rounded-full border transition ${
              noteOpen || note.trim() ? 'border-ink bg-warm-soft text-ink' : 'border-line bg-white text-ink-soft hover:border-ink hover:text-ink'
            }`}
          >
            <svg aria-hidden="true" viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <path d="M13.5 3.5a1.8 1.8 0 0 1 2.5 2.5L6.8 15.2l-3.3.8.8-3.3z" />
            </svg>
          </button>
          <button
            type="submit"
            disabled={preview || busy || (!pick && !note.trim())}
            className="ml-auto min-h-[32px] shrink-0 whitespace-nowrap rounded-full bg-ink px-2.5 py-1 font-medium text-white transition hover:bg-ink-soft disabled:opacity-40 sm:px-3"
          >
            {busy ? 'Sending…' : 'Send'}
          </button>
        </div>
        {noteOpen && (
          <DictatedField
            aria-label="Quick note"
            maxLength={1000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Optional note…"
          />
        )}
        {status && <p role="status" className="text-xs text-ink-soft">{status}</p>}
      </form>
    </section>
  );
}

const REVIEWER_PANELS = {
  photos: 'photos',
};
const DEAL_ROOM_ALIASES = {
  'deal-room': 'documents',
  documents: 'documents',
  files: 'documents',
  messages: 'messages',
  'city-records': 'city-records',
};
const PANEL_TITLES = {
  photos: 'Photos by unit',
};

// Reviewer (4 tabs: Overview, The offer, Comps, Deal room) and Viewer (1 tab: Overview).
export default function Reviewer({ deal, me, member, role, preview, tab }) {
  const [rows, load] = useUploads(deal);
  const [leadGuide, setLeadGuide] = useState(null);
  const viewer = role !== 'reviewer';
  const [panel, setPanel] = useState(() => (tab === 'photos' ? 'photos' : null));
  const [dealRoomTab, setDealRoomTab] = useState(() => (!viewer && DEAL_ROOM_ALIASES[tab]) || 'documents');
  const [rentValueOpen, setRentValueOpen] = useState(() => tab === 'rent-value');
  const model = useDealModel(deal, { owner: false, onlyShared: preview ? role : undefined });
  const { base } = model;
  const activeGuide = model.liveGuide || leadGuide;

  const gallery = useDealGallery(deal, viewer ? 'viewer' : role, preview, { externalRows: rows });

  useEffect(() => {
    if (viewer) return undefined;
    let alive = true;
    const fetchGuide = () => {
      supabase.rpc('commercial_get_lead_guide', { p_deal: deal.id }).then(({ data }) => {
        if (!alive) return;
        const raw = Array.isArray(data) ? data[0] : data;
        const g = raw?.guide || raw || null;
        setLeadGuide(isUnitsGuide(g) ? g : null);
      });
    };
    fetchGuide();
    const onVis = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') fetchGuide();
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', fetchGuide);
      window.addEventListener('online', fetchGuide);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVis);
    }
    return () => {
      alive = false;
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', fetchGuide);
        window.removeEventListener('online', fetchGuide);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVis);
      }
    };
  }, [deal.id, viewer, model.offers]);

  const shared = preview ? seenBy(role, rows) : rows || [];
  const docs = shared.filter((r) => r.kind === 'document' && r.uploaded_by_email !== me.email);
  const mine = (rows || []).filter((r) => r.uploaded_by_email === me.email);
  const { docBadge, msgBadge, markDocsSeen, markMsgsSeen } = useSheetBadges({
    deal,
    me,
    role,
    preview,
    docs: viewer ? [] : [...docs, ...mine],
  });

  useEffect(() => {
    if (tab === 'photos') setPanel('photos');
    else setPanel(null);
    if (!viewer && DEAL_ROOM_ALIASES[tab]) {
      const next = DEAL_ROOM_ALIASES[tab];
      setDealRoomTab(next);
      if (next === 'documents') markDocsSeen();
      if (next === 'messages') markMsgsSeen();
    }
    if (tab === 'rent-value') setRentValueOpen(true);
  }, [tab, viewer]);

  const sections = viewer
    ? [['overview', 'Overview']]
    : [
        ['overview', 'Overview'],
        ['offers', 'The offer'],
        ['comps', 'Comps'],
        ['deal-room', 'Deal room'],
      ];
  const basePath = preview ? `#/d/${deal.slug}/view/${role}` : `#/d/${deal.slug}`;
  const { activeSection, jumpTo: scrollJumpTo } = useSectionScroll(tab, sections, {
    'rent-value': 'offers',
    documents: 'deal-room',
    files: 'deal-room',
    messages: 'deal-room',
    'city-records': 'deal-room',
    photos: 'overview',
  });

  const selectDealRoom = (sub) => {
    setDealRoomTab(sub);
    if (sub === 'documents') markDocsSeen();
    if (sub === 'messages') markMsgsSeen();
  };

  const jumpTo = (k, root) => {
    setPanel(null);
    if (k === 'deal-room') {
      if (dealRoomTab === 'documents') markDocsSeen();
      if (dealRoomTab === 'messages') markMsgsSeen();
    }
    scrollJumpTo(k, root);
  };

  const openPanel = (kind) => {
    if (!viewer && DEAL_ROOM_ALIASES[kind]) {
      setPanel(null);
      selectDealRoom(DEAL_ROOM_ALIASES[kind]);
      scrollJumpTo('deal-room', basePath);
      return;
    }
    const clean = REVIEWER_PANELS[kind] || kind;
    setPanel(clean);
    const next = `${basePath}/${clean}`;
    if (typeof window !== 'undefined' && window.location.hash !== next) {
      window.location.hash = next;
    }
    try { window.scrollTo({ top: 0 }); } catch {}
  };

  const closePanel = () => {
    setPanel(null);
    if (typeof window !== 'undefined' && window.location.hash !== basePath) {
      window.location.hash = basePath;
    }
    try { window.scrollTo({ top: 0 }); } catch {}
  };

  const b = {
    ...base,
    units: 10,
    ...(activeGuide?.opex && !base?.opex ? { opex: activeGuide.opex } : {}),
    ...(activeGuide?.laundry && !base?.laundry ? { laundry: activeGuide.laundry } : {}),
    ...(activeGuide?.upside && !base?.upside ? { upside: activeGuide.upside } : {}),
  };
  const o = operating(b);
  const val = valueSummary({ base: b, noi: o.noi, units: 10 });
  const refiGuide = activeGuide?.refi || null;
  const shownValue = o.opexCalc ? (val.income || o.b.value) : (refiGuide?.estimatedValue || val.income || o.b.value);
  const shownRepair = activeGuide?.costSummary?.total ?? o.b.rehab;
  const reviewerRentValue = activeGuide?.rentValue
    ? {
        ...activeGuide.rentValue,
        ...(b.opex && !activeGuide.rentValue.opex ? { opex: b.opex } : {}),
        ...(b.laundry && !activeGuide.rentValue.laundry ? { laundry: b.laundry } : {}),
        ...(b.upside && !activeGuide.rentValue.upside ? { upside: b.upside } : {}),
      }
    : null;

  const navActive = panel ? 'overview' : activeSection;
  const navSections = viewer
    ? sections
    : sections.map(([k, label]) => (k === 'deal-room' ? [k, label, docBadge + msgBadge] : [k, label]));
  const showRecords = !viewer && canAccessCityRecords(SITE_KIND, 'reviewer', preview);
  const dealRoomTabs = [
    { key: 'documents', label: 'Docs', badge: docBadge },
    { key: 'messages', label: 'Messages', badge: msgBadge },
    ...(showRecords ? [{ key: 'city-records', label: 'Records' }] : []),
  ];

  return (
    <div className={viewer ? 'space-y-2.5 pb-6' : 'space-y-2.5 pb-6'}>
      <JumpNav sections={navSections} active={navActive} onJump={jumpTo} base={basePath} preview={preview} />

      <InPagePanel open={Boolean(panel)} kind={panel || 'panel'} title={PANEL_TITLES[panel] || ''} onClose={closePanel}>
        {panel === 'photos' && (
          <UnitGallery deal={deal} me={me} role={viewer ? 'viewer' : role} preview={preview} />
        )}
      </InPagePanel>

      {!panel && (
        <>
          <section id="sec-overview" data-section="overview" className={`scroll-mt-20 ${viewer ? 'space-y-2.5' : 'space-y-2.5'}`}>
            <Cover items={gallery.items} compact initialGrid={!viewer} onOpenUnitGallery={() => openPanel('photos')} />
            {viewer ? (
              <>
                <PropertyFacts slug={deal.slug} />
                <ViewerAccessRequest deal={deal} me={me} member={member} preview={preview} />
              </>
            ) : (
              <>
                <Card className="!p-3 sm:!p-4">
                  <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                    <div className="rounded-xl bg-ink p-2 text-white sm:p-2.5">
                      <dt className="truncate text-[11px] leading-tight text-warm">Seller’s latest offer</dt>
                      <dd className="mt-0.5 font-display text-sm font-semibold leading-tight tabular-nums sm:text-base">
                        {base.askPrice ? money(+base.askPrice) : '—'}
                      </dd>
                    </div>
                    <div className="rounded-xl bg-paper p-2 sm:p-2.5">
                      <dt className="truncate text-[11px] leading-tight text-ink-soft">Units</dt>
                      <dd className="mt-0.5 font-display text-sm font-semibold leading-tight tabular-nums sm:text-base">10</dd>
                    </div>
                    <div className="rounded-xl bg-paper p-2 sm:p-2.5">
                      <dt className="truncate text-[11px] leading-tight text-ink-soft">Rent</dt>
                      <dd className="mt-0.5 font-display text-sm font-semibold leading-tight tabular-nums sm:text-base">
                        {(o.opexCalc?.wifiRentAddPerUnit || 0) > 0 ? (
                          <OverlayTrigger lines={[`${money(o.b.rent)} base + ${money(o.opexCalc.wifiRentAddPerUnit)} Wi-Fi = ${money(o.b.rent + o.opexCalc.wifiRentAddPerUnit)}/unit/mo`]}>
                            {money(o.b.rent + o.opexCalc.wifiRentAddPerUnit)}/unit/mo
                          </OverlayTrigger>
                        ) : (
                          `${money(o.b.rent)}/unit/mo`
                        )}
                      </dd>
                    </div>
                    <div className="rounded-xl bg-paper p-2 sm:p-2.5">
                      <dt className="truncate text-[11px] leading-tight text-ink-soft">
                        <OverlayTrigger label={GLOSSARY.NOI.full} lines={abbrLines('NOI')} className="underline decoration-dotted underline-offset-2">NOI</OverlayTrigger>
                      </dt>
                      <dd className="mt-0.5 font-display text-sm font-semibold leading-tight tabular-nums sm:text-base">
                        <OverlayTrigger lines={abbrLines('NOI')}>{money(o.noi)}/yr</OverlayTrigger>
                      </dd>
                    </div>
                    <div className="rounded-xl bg-paper p-2 sm:p-2.5">
                      <dt className="truncate text-[11px] leading-tight text-ink-soft">
                        <OverlayTrigger label={GLOSSARY.ARV.full} lines={abbrLines('ARV')} className="underline decoration-dotted underline-offset-2">ARV</OverlayTrigger>
                      </dt>
                      <dd className="mt-0.5 font-display text-sm font-semibold leading-tight tabular-nums sm:text-base">
                        <OverlayTrigger lines={abbrLines('ARV', refiGuide?.estimatedValueOverlay || val.incomeOverlay)}>{money(shownValue)}</OverlayTrigger>
                      </dd>
                    </div>
                    <div className="rounded-xl bg-paper p-2 sm:p-2.5">
                      <dt className="truncate text-[11px] leading-tight text-ink-soft">
                        <OverlayTrigger label={GLOSSARY.Cap.full} lines={abbrLines('Cap')} className="underline decoration-dotted underline-offset-2">Cap rate</OverlayTrigger>
                      </dt>
                      <dd className="mt-0.5 font-display text-sm font-semibold leading-tight tabular-nums sm:text-base">
                        <OverlayTrigger lines={abbrLines('Cap')}>{pct(o.capRate, 1)}</OverlayTrigger>
                      </dd>
                    </div>
                    <div className="rounded-xl bg-paper p-2 sm:p-2.5">
                      <dt className="truncate text-[11px] leading-tight text-ink-soft">Repair budget</dt>
                      <dd className="mt-0.5 font-display text-sm font-semibold leading-tight tabular-nums sm:text-base">
                        <OverlayTrigger lines={activeGuide?.costHeadingOverlay || []}>{money(shownRepair)}</OverlayTrigger>
                      </dd>
                    </div>
                    <div className="rounded-xl bg-paper p-2 sm:p-2.5">
                      <dt className="truncate text-[11px] leading-tight text-ink-soft">Refinance</dt>
                      <dd className="mt-0.5 font-display text-sm font-semibold leading-tight tabular-nums sm:text-base">{o.b.refiRate}%, {o.b.refiYears} yrs</dd>
                    </div>
                  </dl>
                </Card>

                <QuickOpinion deal={deal} me={me} role={role} preview={preview} />
              </>
            )}
          </section>

          {!viewer && (
            <section id="sec-offers" data-section="offers" className="scroll-mt-20 space-y-5">
              <h2 className="font-display text-2xl font-semibold">The lead offer</h2>
              <Offers deal={deal} canSave={false} onlyShared={preview ? role : undefined} me={me} role={role} preview={preview} leadGuide={activeGuide} />
              {isRentValue(reviewerRentValue) && (
                <Card>
                  <button
                    type="button"
                    aria-expanded={rentValueOpen}
                    data-reviewer-rent-toggle
                    onClick={() => setRentValueOpen((v) => !v)}
                    className="flex min-h-[44px] w-full items-center justify-between gap-2 text-left"
                  >
                    <span className="font-display text-xl font-semibold text-ink">Rent &amp; value</span>
                    <span aria-hidden="true" className="text-sm text-ink-soft">{rentValueOpen ? '▴' : '▾'}</span>
                  </button>
                  {rentValueOpen && (
                    <div className="mt-4 border-t border-line pt-4">
                      <RentValue data={reviewerRentValue} collapseTables />
                    </div>
                  )}
                </Card>
              )}
            </section>
          )}

          {!viewer && (
            <section id="sec-comps" data-section="comps" className="scroll-mt-20">
              <Comps deal={deal} me={me} role={role} preview={preview} />
            </section>
          )}

          {!viewer && (
            <section id="sec-deal-room" data-section="deal-room" className="scroll-mt-20">
              <DealRoomPanel tabs={dealRoomTabs} active={dealRoomTab} onSelect={selectDealRoom}>
                {dealRoomTab === 'documents' && (
                  <div className="space-y-4">
                    <Card>
                      <CardTitle>Documents</CardTitle>
                      {docs.length ? <FileList rows={docs} canShare={false} owner={false} /> : <Empty>Nothing shared with you yet.</Empty>}
                    </Card>
                    <Card>
                      <CardTitle>Send us files</CardTitle>
                      <Uploader deal={deal} role={role} me={me} onDone={load} label="Upload files" preview={preview} />
                      <div className="mt-4">{mine.length ? <FileList rows={mine} /> : <Empty>Nothing sent yet.</Empty>}</div>
                    </Card>
                  </div>
                )}
                {dealRoomTab === 'messages' && (
                  <Messages deal={deal} me={me} role={role} preview={preview} />
                )}
                {dealRoomTab === 'city-records' && showRecords && (
                  <Suspense fallback={<Empty>Loading…</Empty>}>
                    <CityRecords deal={deal} role="reviewer" preview={preview} />
                  </Suspense>
                )}
              </DealRoomPanel>
            </section>
          )}
        </>
      )}
    </div>
  );
}
