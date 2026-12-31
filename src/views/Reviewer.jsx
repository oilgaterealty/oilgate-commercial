import Comps from './Comps.jsx';
import ProformaSheetView from '../components/ProformaSheetView.jsx';
import Offers from './Offers.jsx';
import { Suspense, lazy, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase.js';
import { evaluate, operating, money, pct, valueSummary } from '../lib/dealmath.js';
import { GLOSSARY, abbrLines } from '../lib/glossary.js';
import { useDealModel } from '../lib/useDealModel.js';
import { SITE_KIND, canAccessCityRecords } from '../lib/site.js';
import { Button, Card, CardTitle, Empty, Field, JumpNav, OverlayTrigger, useSectionScroll } from '../components/Shell.jsx';
import CostSummary from '../components/CostSummary.jsx';
import Messages from '../components/Messages.jsx';
import { useUploads, Uploader, FileList } from '../components/Files.jsx';
import { Cover, useDealGallery } from '../components/Photos.jsx';
import { DealRoomPanel, InPagePanel } from '../components/OverlaySheet.jsx';
import { useSheetBadges } from '../lib/sheetBadges.js';
import PropertyFacts from '../components/PropertyFacts.jsx';
import UnitGallery from '../components/UnitGallery.jsx';
import { seenBy } from '../lib/visibility.js';
import { isUnitsGuide } from '../components/UnitsRentedGuide.jsx';
import RentValue, { isRentValue } from '../components/RentValue.jsx';
import OperatingBreakdown from '../components/OperatingBreakdown.jsx';
import { buildSharedPlanCompare } from '../lib/sharedOfferCompare.js';
import { OverviewCompareCard, OverviewCollapsibleCard, OverviewPlanStepsCard } from '../components/OverviewSummaryCards.jsx';
import { VIEWER_REQUEST_ROLES } from '../lib/requestRoles.js';
import { MyInput } from '../components/TeamInput.jsx';

const CityRecords = lazy(() => import('./CityRecords.jsx'));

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

const REVIEWER_PANELS = {
  photos: 'photos',
};
const DEAL_ROOM_ALIASES = {
  'deal-room': 'documents',
  documents: 'documents',
  files: 'documents',
  messages: 'messages',
  'city-records': 'city-records',
  input: 'input',
  'your-input': 'input',
};
const PANEL_TITLES = {
  photos: 'Photos by unit',
};

// Reviewer (4 tabs: Overview, The offer, Comps, Docs +) and Viewer (1 tab: Overview).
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
        ['offers', 'The Offer'],
        ['comps', 'Comps'],
        ['sheet', 'Sheet'],
        ['deal-room', 'Docs +'],
      ];
  const basePath = preview ? `#/d/${deal.slug}/view/${role}` : `#/d/${deal.slug}`;
  const { activeSection, jumpTo: scrollJumpTo } = useSectionScroll(tab, sections, {
    'rent-value': 'offers',
    documents: 'deal-room',
    files: 'deal-room',
    messages: 'deal-room',
    'city-records': 'deal-room',
    input: 'deal-room',
    'your-input': 'deal-room',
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
  const revOffers = Array.isArray(model.offers) ? model.offers : [];
  const leadOffer = revOffers.find((x) => x.structure === 'wrap' && x.is_lead)
    || revOffers.find((x) => x.is_lead)
    || revOffers.find((x) => x.structure === 'wrap')
    || revOffers[0]
    || null;
  const bridgeOffer = revOffers.find((x) => x.structure === 'cash' || /\b1B\b|bridge/i.test(String(x.name || ''))) || null;
  const revCompare = leadOffer
    ? buildSharedPlanCompare({
        deal,
        base: b,
        plan: model.plan,
        offer: leadOffer,
        bridgeOffer,
        guide: activeGuide,
        touched: model.touched,
        role: 'reviewer',
      })
    : null;
  const headlinePurchase = +(revCompare?.bridgePlan?.purchaseOriginal || base.purchasePrice || base.ourOffer || 0);
  const overviewSteps = activeGuide?.steps?.length ? activeGuide.steps : (leadOffer?.seller_summary?.steps || []);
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
    { key: 'input', label: 'Your Input' },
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
                <PropertyFacts slug={deal.slug} facts={deal?.facts || deal?.property_facts || null} />
                <ViewerAccessRequest deal={deal} me={me} member={member} preview={preview} />
              </>
            ) : (
              <>
                <Card className="!p-3 sm:!p-4">
                  <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                    <div className="rounded-xl bg-ink p-2 text-white sm:p-2.5">
                      <dt className="truncate text-[11px] leading-tight text-warm">Purchase price</dt>
                      <dd className="mt-0.5 font-display text-sm font-semibold leading-tight tabular-nums sm:text-base" data-headline-purchase>
                        {headlinePurchase > 0 ? money(headlinePurchase) : '—'}
                      </dd>
                      <dd className="mt-0.5 truncate text-[11px] leading-tight text-white/80">Plan 1A · Bridge loan</dd>
                    </div>
                    <div className="rounded-xl bg-paper p-2 sm:p-2.5">
                      <dt className="truncate text-[11px] leading-tight text-ink-soft">Units</dt>
                      <dd className="mt-0.5 font-display text-sm font-semibold leading-tight tabular-nums sm:text-base">10</dd>
                    </div>
                    <div className="rounded-xl bg-paper p-2 sm:p-2.5">
                      <dt className="truncate text-[11px] leading-tight text-ink-soft">Rent</dt>
                      <dd className="mt-0.5 font-display text-sm font-semibold leading-tight tabular-nums sm:text-base">
                        {(o.opexCalc?.wifiRentAddPerUnit || 0) > 0 || (o.opexCalc?.waterBillBackMonthly || 0) > 0 ? (
                          <OverlayTrigger lines={[
                            `${money(o.b.rent)} base${(o.opexCalc?.wifiRentAddPerUnit || 0) > 0 ? ` + ${money(o.opexCalc.wifiRentAddPerUnit)} Wi-Fi` : ''} = ${money(o.b.rent + (o.opexCalc?.wifiRentAddPerUnit || 0))}/unit/mo`,
                            (o.opexCalc?.waterBillBackMonthly || 0) > 0
                              ? `Tenant all-in cost: ~${money(o.b.rent + (o.opexCalc?.wifiRentAddPerUnit || 0) + ((o.opexCalc?.waterBillBackMonthly || 0) / Math.max(1, o.b.units || 10)))}/unit/mo (incl. ${money((o.opexCalc?.waterBillBackMonthly || 0) / Math.max(1, o.b.units || 10))} water bill-back).`
                              : null,
                          ].filter(Boolean)}>
                            {money(o.b.rent + (o.opexCalc?.wifiRentAddPerUnit || 0))}/unit/mo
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

                {revCompare && (
                  <OverviewCompareCard compare={revCompare} bridgeOnly offerHref={`${basePath}/offers`} offerLabel="Open the offer" onOpenOffers={() => jumpTo('offers', basePath)} />
                )}
                {activeGuide?.costSummary ? (
                  <CostSummary summary={activeGuide.costSummary} />
                ) : shownRepair > 0 && (
                  <OverviewCollapsibleCard title="Repair budget" summaryText={money(shownRepair)} dataAttr="repair-fallback">
                    <div className="text-sm text-ink-soft">Repair breakdown opens in The offer.</div>
                  </OverviewCollapsibleCard>
                )}
                {o?.opexCalc && (
                  <OverviewCollapsibleCard title="Operating numbers" summaryText={`${money(o.noi)}/yr`} dataAttr="operating">
                    <OperatingBreakdown calc={o.opexCalc} />
                  </OverviewCollapsibleCard>
                )}
                {overviewSteps.length > 0 && (
                  <OverviewPlanStepsCard steps={overviewSteps} planHref={`${basePath}/offers`} planLabel="Open the offer" onOpenPlan={() => jumpTo('offers', basePath)} />
                )}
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
            <section id="sec-sheet" data-section="sheet" className="min-w-0 scroll-mt-20">
              <ProformaSheetView deal={deal} role={role} preview={preview} base={base} guide={activeGuide} />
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
                {dealRoomTab === 'input' && (
                  <MyInput deal={deal} role={role} preview={preview} />
                )}
              </DealRoomPanel>
            </section>
          )}
        </>
      )}
    </div>
  );
}
