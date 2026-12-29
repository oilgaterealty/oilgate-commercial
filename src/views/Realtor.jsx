import { Suspense, lazy, useEffect, useState } from 'react';
import Walkthrough from './Walkthrough.jsx';
import Tenants from './Tenants.jsx';
import Comps from './Comps.jsx';
import { Card, Empty, JumpNav, OverlayTrigger, useSectionScroll } from '../components/Shell.jsx';
import { DealRoomPanel, InPagePanel } from '../components/OverlaySheet.jsx';
import { useSheetBadges } from '../lib/sheetBadges.js';
import Messages, { sendToOwner } from '../components/Messages.jsx';
import Files, { useUploads } from '../components/Files.jsx';
import Photos, { Cover, useDealGallery } from '../components/Photos.jsx';
import UnitGallery from '../components/UnitGallery.jsx';
import Activity from '../components/Activity.jsx';
import { SellerPulse, AlertsCard } from '../components/Pulse.jsx';
import SellerOffer, { useSellerOffer } from '../components/SellerOffer.jsx';
import SharedPlanCards from '../components/SharedPlanCards.jsx';
import DealSnapshotCard from '../components/DealSnapshotCard.jsx';
import { isUnitsGuide } from '../components/UnitsRentedGuide.jsx';
import CostSummary from '../components/CostSummary.jsx';
import { OverviewCompareCard, OverviewCollapsibleCard, OverviewPlanStepsCard } from '../components/OverviewSummaryCards.jsx';
import { buildSharedPlanCompare } from '../lib/sharedOfferCompare.js';
import { WorkBoard } from '../components/DealWorkspace.jsx';
import { SendWhatIf, WhatIfNumbers } from '../components/Switches.jsx';
import { useDealModel } from '../lib/useDealModel.js';
import { supabase } from '../lib/supabase.js';
import { money } from '../lib/dealmath.js';
import { SITE_KIND, canAccessCityRecords } from '../lib/site.js';
import { DEFAULT_TRACKING_SINCE, computeOffMarketMonths, resolveRealtorFee, resolveRealtorLeaseUp } from '../lib/realtorFee.js';
import { REALTOR_ACQUISITION_OPTIONS, REALTOR_PAY_OPTIONS, canSelectRealtorPay } from '../lib/realtorPaySelection.js';
import { useRealtorPaySelection } from '../lib/useRealtorPaySelection.js';
import { formatPhoenixDateTime } from '../lib/signinActivity.js';
import { MyInput } from '../components/TeamInput.jsx';

export { SellerPulse, AlertsCard };
const CityRecords = lazy(() => import('./CityRecords.jsx'));

export function RealtorPayCard({
  base = {}, purchasePrice = 0, selection = null, loading = false, busy = false, error = '',
  preview = false, dealId = null, onSelect = () => {}, onSelectAcquisition = () => {},
  activeAcqChoice = null, onAcqChoiceChange = null,
}) {
  const [previewChoice, setPreviewChoice] = useState(null);
  const [internalAcq, setInternalAcq] = useState(null);
  const resolvedPrice = +(purchasePrice || base?.purchasePrice || base?.ourOffer || 275000);
  const refiAmount = resolveRealtorFee({ ...base, realtorFeeTiming: 'refi' }, resolvedPrice).amount;
  const stdFee = resolveRealtorFee({ ...base, realtorFeeTiming: 'closing' }, resolvedPrice);
  const stdAmount = stdFee.standard || 8250;

  const activeAcq = activeAcqChoice || (!selection?.locked && internalAcq ? internalAcq : null) || selection?.acquisition_option || 'option_a_refi';
  const activeOption = preview && !selection?.locked && previewChoice ? previewChoice : selection?.lease_up_option;
  const canTap = preview ? Boolean(dealId && !selection?.locked) : canSelectRealtorPay({ preview, loading: loading || Boolean(error), busy, selection, dealId });

  const chosenAcq = activeAcq === 'option_b_closing' ? stdAmount : refiAmount;
  const leaseUp = resolveRealtorLeaseUp({ ...base, purchasePrice: resolvedPrice, realtorFeeTiming: activeAcq === 'option_b_closing' ? 'closing' : 'refi' });
  const shownTopTotal = activeOption === 'option_2_split' ? chosenAcq + leaseUp.standardMax : chosenAcq + leaseUp.bonusMax;

  const selectAcq = (id) => {
    setInternalAcq(id);
    if (onAcqChoiceChange) onAcqChoiceChange(id);
    if (!preview) onSelectAcquisition(id);
  };

  const previewOpt = preview && previewChoice ? REALTOR_PAY_OPTIONS.find((o) => o.id === previewChoice) : null;
  const previewAcqOpt = preview && (activeAcqChoice || internalAcq) ? REALTOR_ACQUISITION_OPTIONS.find((o) => o.id === (activeAcqChoice || internalAcq)) : null;
  const acqCards = [
    { id: 'option_a_refi', heading: 'Option A · Refi bonus — featured', amount: refiAmount, detail: `Paid at refinance · ${refiAmount >= stdAmount ? '+' : '−'}${money(Math.abs(refiAmount - stdAmount))} bonus (keeps closing $0 down)` },
    { id: 'option_b_closing', heading: 'Option B · Standard 3%', amount: stdAmount, detail: `3% of ${money(stdFee.purchasePrice || resolvedPrice)} purchase price · Paid at initial closing` },
  ];

  return (
    <section aria-label="Your pay" data-realtor-pay className="rounded-2xl border border-line bg-paper p-4 text-ink sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="font-display text-2xl font-bold tracking-tight">Your pay</h2>
        <p data-realtor-pay-total className="font-display text-2xl font-bold tracking-tight text-good sm:text-3xl">Up to {money(dealId ? shownTopTotal : leaseUp.combinedMax)} total</p>
      </div>
      <div data-realtor-commission-callout className="mt-2.5 inline-flex items-center rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-900">Buyer covers your commission · Seller pays $0</div>
      <h3 className="mt-3 text-base font-bold">Acquisition pay <span className="font-normal">(choose one)</span></h3>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {!dealId ? acqCards.map((c) => (
          <div key={c.id} className="rounded-xl border border-good/40 bg-white p-4">
            <h4 className="text-sm font-semibold">{c.heading}</h4>
            <p className="mt-1 font-display text-4xl font-bold tracking-tight text-green-800">{money(c.amount)}</p>
            <p className="mt-1 text-sm leading-snug">{c.detail}</p>
          </div>
        )) : acqCards.map((c) => {
          const picked = activeAcq === c.id;
          const isPrev = preview && (activeAcqChoice === c.id || internalAcq === c.id);
          return (
            <button type="button" key={c.id} data-realtor-acq-option={c.id} aria-pressed={picked} disabled={!canTap} onClick={() => selectAcq(c.id)}
              className={`min-h-[44px] cursor-pointer rounded-xl border p-4 text-left transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-75 ${picked ? 'border-green-800 bg-green-50/70 ring-2 ring-green-800' : 'border-good/40 bg-white hover:border-green-700 hover:bg-green-50/30'}`}>
              <span className="block text-sm font-semibold">{c.heading}</span>
              <span className="mt-1 block font-display text-4xl font-bold tracking-tight text-green-800">{money(c.amount)}</span>
              <span className="mt-1 block text-sm leading-snug">{c.detail}</span>
              {picked && <span className="mt-2 inline-block rounded-full bg-green-800 px-2.5 py-0.5 text-xs font-bold text-white">{isPrev ? 'Preview selected (not saved)' : 'Selected'}</span>}
            </button>
          );
        })}
      </div>
      <div className="mt-5 border-t border-line pt-4">
        <h3 className="text-base font-bold">Lease-up pay</h3>
        <p className="text-sm">Choose one · stacks on top · up to {leaseUp.units} units</p>
        <div role="status" className="mt-2 text-sm" data-realtor-pay-status>
          {loading ? 'Loading selection…' : selection?.locked ? `Locked · ${formatPhoenixDateTime(selection.locked_at)}` : preview ? ((previewOpt || previewAcqOpt) ? `Preview test · tapped ${[previewAcqOpt?.shortLabel, previewOpt?.label.split(':')[0]].filter(Boolean).join(' + ')} (not saved — live record unchanged)` : 'Preview · tap an option to test (not saved)') : 'You can switch anytime until Owner locks it.'}
          {selection?.selected_at && <p>Selected {formatPhoenixDateTime(selection.selected_at)}</p>}
          {busy && <p>Saving…</p>}
        </div>
        {error && <p role="alert">{error}</p>}
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {!dealId ? <>
            <div className="rounded-xl border border-good/40 bg-white p-4"><h4>Option 1 · 3-Month Bonus</h4><p>{money(leaseUp.bonusPerUnit)}<span>/unit</span></p><p>Up to {money(leaseUp.bonusMax)}</p></div>
            <div className="rounded-xl border border-line bg-white p-4"><h4>Option 2 · Standard 50% Split</h4><p>{money(leaseUp.standardPerUnit)}<span>/unit</span></p><p>Up to {money(leaseUp.standardMax)}</p><p>{money(leaseUp.moveIn)} at move-in + {money(leaseUp.thirdMonth)} after tenant's 3rd month's rent clears · 90-day free re-lease</p></div>
          </> : REALTOR_PAY_OPTIONS.map((option) => {
            const picked = activeOption === option.id;
            const comb = chosenAcq + option.total;
            const dynLabel = option.id === 'option_1_bonus' ? `Option 1: $600/unit ($6,000) — up to ${money(comb)} total` : `Option 2: $500/unit ($5,000, 50/50 split) — up to ${money(comb)} total`;
            return (
              <button type="button" key={option.id} data-realtor-pay-option={option.id} aria-pressed={picked} disabled={!canTap}
                onClick={() => (preview ? setPreviewChoice(option.id) : onSelect(option.id))}
                className={`min-h-[44px] cursor-pointer rounded-xl border p-4 text-left transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-75 ${picked ? 'border-green-800 bg-green-50/70 ring-2 ring-green-800' : 'border-good/40 bg-white hover:border-green-700 hover:bg-green-50/30'}`}>
                <span className="text-sm font-semibold">{dynLabel}</span>
                <span className="mt-1 block font-display text-4xl font-bold tracking-tight text-green-800">{money(option.perUnit)}<span className="text-lg">/unit</span></span>
                <span className="mt-1 block text-sm leading-snug">{option.terms} Includes {money(chosenAcq)} realtor fee in the combined total.</span>
                {picked && <span className="mt-2 inline-block rounded-full bg-green-800 px-2.5 py-0.5 text-xs font-bold text-white">{preview && previewChoice === option.id ? 'Preview selected (not saved)' : 'Selected'}</span>}
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}

const INTEREST = { interested: 'Seller wants to talk', questions: 'Seller has questions', not_now: 'Seller: not right now' };
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : '');

const SECTIONS = [
  ['overview', 'Overview'],
  ['offers', 'The Offer'],
  ['walkthrough', 'Walkthrough'],
  ['deal-room', 'Docs +'],
];

const PANEL_ALIASES = {
  photos: 'photos',
  activity: 'activity',
  seller: 'activity',
  tenants: 'tenants',
};
const PANEL_TITLES = {
  photos: 'Photos by unit',
  activity: 'Recent activity',
  tenants: 'Tenants',
};
const DEAL_ROOM_ALIASES = {
  'deal-room': 'documents',
  files: 'documents',
  documents: 'documents',
  messages: 'messages',
  'city-records': 'city-records',
  comps: 'comps',
  input: 'input',
  'your-input': 'input',
};

function RealtorOverview({ deal, me, preview, root, onJump, onOpenPanel, offerState, effectiveBase = {}, sharedCompare = null, activeCombinedMax = 16000 }) {
  const [rows] = useUploads(deal);
  const gallery = useDealGallery(deal, 'realtor', preview, { externalRows: rows });
  const { row, summary } = offerState;
  const cleanName = row?.name ? row.name.replace(/^(?:(?:Plan|Option)\s+)?(?:1[AB]|[A-Z])\s*[:·—–-]\s*/i, '') : '';
  const cleanPrice = +(effectiveBase?.purchasePrice || effectiveBase?.ourOffer || row?.inputs?.price || 275000);
  const leadHeadline = `Clean Buyout · ${money(cleanPrice)}`;
  const leadSub = cleanName && !/seller financing/i.test(cleanName) ? `Plan 1A · ${cleanName}` : 'Plan 1A · Bridge loan (clean buyout)';
  const offMarketMonths = computeOffMarketMonths(effectiveBase?.trackingSince || DEFAULT_TRACKING_SINCE);
  const planTotal = +(summary?.stepBudgets?.total || summary?.guide?.costSummary?.total || 0);
  const shownRehab = planTotal > 0 ? money(planTotal) : money(+(effectiveBase?.rehab || 145940));

  return (
    <div className="space-y-2.5">
      <Cover items={gallery.items} compact onOpenUnitGallery={() => onOpenPanel('photos')} />
      <Card className="!p-3 sm:!p-4">
        <div className="mb-2 flex flex-nowrap items-center justify-between gap-2">
          <h2 className="font-display text-lg font-semibold sm:text-xl">Overview</h2>
          <div className="flex shrink-0 items-center gap-3">
            <a href={preview ? `#/d/${deal.slug}/view/seller?from=realtor` : `#/d/${deal.slug}/view/seller`} data-realtor-seller-view className="inline-flex min-h-[32px] shrink-0 items-center whitespace-nowrap rounded-full border border-line bg-white px-3 text-xs font-medium text-ink transition hover:border-ink sm:text-sm">See the seller’s view</a>
            <a href={`${root}/offers`} onClick={(e) => { e.preventDefault(); onJump('offers', root); }} className="inline-flex min-h-[32px] shrink-0 items-center whitespace-nowrap text-xs font-medium underline underline-offset-2 sm:text-sm">Open the offer</a>
          </div>
        </div>
        <dl data-realtor-kpis className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
          <div data-realtor-kpi="buyers-plan" className="rounded-xl bg-ink p-2 text-white sm:p-2.5">
            <dt className="truncate text-[11px] leading-tight text-warm">Buyer’s plans</dt>
            <dd className="mt-0.5 truncate font-display text-sm font-semibold leading-tight tabular-nums sm:text-base">{leadHeadline}</dd>
            <dd className="mt-0.5 truncate text-[11px] leading-tight text-white/80">{leadSub}</dd>
          </div>
          <div data-realtor-kpi="off-market-months" className="rounded-xl bg-paper p-2 sm:p-2.5">
            <dt className="truncate text-[11px] leading-tight text-ink-soft">Off-market tracked</dt>
            <dd className="mt-0.5 font-display text-sm font-semibold leading-tight tabular-nums sm:text-base">{offMarketMonths} {offMarketMonths === 1 ? 'month' : 'months'}</dd>
            <dd className="mt-0.5 truncate text-[11px] leading-tight text-ink-soft">Since Apr 2026 · Ready to close</dd>
          </div>
          <div data-realtor-kpi="total-pay" className="rounded-xl bg-paper p-2 sm:p-2.5">
            <dt className="truncate text-[11px] leading-tight text-ink-soft">Your total pay</dt>
            <dd className="mt-0.5 font-display text-sm font-semibold leading-tight tabular-nums text-good sm:text-base">Up to {money(activeCombinedMax)}</dd>
            <dd className="mt-0.5 truncate text-[11px] leading-tight text-ink-soft">$0 from seller · Buyer-paid</dd>
          </div>
          <div data-realtor-kpi="units-to-lease" className="rounded-xl bg-paper p-2 sm:p-2.5">
            <dt className="truncate text-[11px] leading-tight text-ink-soft">Post-rehab leasing</dt>
            <dd className="mt-0.5 font-display text-sm font-semibold leading-tight tabular-nums sm:text-base">10 units</dd>
            <dd className="mt-0.5 truncate text-[11px] leading-tight text-ink-soft">9–10 vacant turned rent-ready</dd>
          </div>
          <div data-realtor-kpi="repair-budget" className="rounded-xl bg-paper p-2 sm:p-2.5">
            <dt className="truncate text-[11px] leading-tight text-ink-soft">Repair budget</dt>
            <dd className="mt-0.5 font-display text-sm font-semibold leading-tight tabular-nums sm:text-base">{shownRehab}</dd>
            <dd className="mt-0.5 truncate text-[11px] leading-tight text-ink-soft">Buyer-funded · $0 seller repairs</dd>
          </div>
          <div data-realtor-kpi="why-closes" className="rounded-xl bg-paper p-2 sm:p-2.5">
            <dt className="truncate text-[11px] leading-tight text-ink-soft">Why this closes</dt>
            <dd className="mt-0.5 truncate font-display text-sm font-semibold leading-tight sm:text-base">$0 seller note</dd>
            <dd className="mt-0.5 truncate text-[11px] leading-tight text-ink-soft">No $700K bank or 2nd-lien stalls</dd>
          </div>
        </dl>
      </Card>
      {sharedCompare && <OverviewCompareCard compare={sharedCompare} bridgeOnly offerHref={`${root}/offers`} offerLabel="Open the offer" onOpenOffers={() => onJump('offers', root)} />}
      {summary?.guide?.costSummary ? (
        <OverviewCollapsibleCard title="Repair budget" summaryText={shownRehab} dataAttr="repair"><CostSummary summary={summary.guide.costSummary} /></OverviewCollapsibleCard>
      ) : planTotal > 0 && (
        <OverviewCollapsibleCard title="Repair budget" summaryText={shownRehab} dataAttr="repair"><div className="text-sm text-ink-soft">Full repair schedule is in The offer.</div></OverviewCollapsibleCard>
      )}
      {Array.isArray(summary?.steps) && summary.steps.length > 0 && <OverviewPlanStepsCard steps={summary.steps} planHref={`${root}/offers`} planLabel="Open the offer" onOpenPlan={() => onJump('offers', root)} />}
      <WorkBoard deal={deal} me={me} role="realtor" preview={preview} compactLimit={3} />
      <Activity deal={deal} mode="realtor-seller" preview={preview} title="Latest" empty="The seller hasn’t signed in or done anything yet." compactLimit={3} onSeeAll={() => onOpenPanel('activity')} />
    </div>
  );
}

// Consolidated 4-tab realtor workspace: Overview, The offer, Walkthrough, Docs +.
// "readable" lifts small text to phone-friendly sizes (see index.css).
export default function Realtor({ deal, me, member, preview = false, tab }) {
  const paySelection = useRealtorPaySelection(deal.id, me);
  const [acqChoiceOverride, setAcqChoiceOverride] = useState(null);
  const root = preview ? `#/d/${deal.slug}/view/realtor` : `#/d/${deal.slug}`;
  const [panel, setPanel] = useState(() => PANEL_ALIASES[tab] || null);
  const [dealRoomTab, setDealRoomTab] = useState(() => DEAL_ROOM_ALIASES[tab] || 'documents');
  const [whatIfOpen, setWhatIfOpen] = useState(() => tab === 'what-if');
  const [whatIfFocus, setWhatIfFocus] = useState(null);
  const [rows] = useUploads(deal);
  const docs = (rows || []).filter((r) => r.kind === 'document');
  const { docBadge, msgBadge, markDocsSeen, markMsgsSeen } = useSheetBadges({ deal, me, role: 'realtor', preview, docs });
  const { activeSection, jumpTo: scrollJumpTo } = useSectionScroll(tab, SECTIONS, {
    tasks: 'overview',
    'what-if': 'offers',
    documents: 'deal-room',
    files: 'deal-room',
    messages: 'deal-room',
    'city-records': 'deal-room',
    comps: 'deal-room',
    input: 'deal-room',
    'your-input': 'deal-room',
    photos: 'overview',
    activity: 'overview',
    seller: 'overview',
    tenants: 'overview',
  });
  const fetchedOfferState = useSellerOffer(deal);
  const [leadGuide, setLeadGuide] = useState(null);
  const model = useDealModel(deal, { owner: false, onlyShared: preview ? 'realtor' : undefined });
  useEffect(() => {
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
  }, [deal.id, model.offers]);
  const leadWrapOffer = (model.offers || []).find((o) => o.is_lead) || model.offers?.[0] || fetchedOfferState.row || null;
  const compareGuide = model.liveGuide || leadGuide || fetchedOfferState?.summary?.guide || null;
  const rawOfferState = model.liveSummary
    ? { loaded: true, row: leadWrapOffer, summary: model.liveSummary }
    : (leadWrapOffer ? { loaded: true, row: leadWrapOffer, summary: fetchedOfferState.summary || leadWrapOffer.seller_summary || null } : fetchedOfferState);
  const offerState = compareGuide && (!rawOfferState?.summary || !rawOfferState.summary.guide)
    ? { ...rawOfferState, loaded: true, summary: { ...(rawOfferState?.summary || {}), guide: compareGuide } }
    : rawOfferState;

  const activeAcqOption = (!paySelection.selection?.locked && acqChoiceOverride) ? acqChoiceOverride : (paySelection.selection?.acquisition_option || 'option_a_refi');
  const activeFeeTiming = activeAcqOption === 'option_b_closing' ? 'closing' : (model.base?.realtorFeeTiming || 'refi');
  const planRepairBudget = +(compareGuide?.costSummary?.total || offerState.summary?.stepBudgets?.total || offerState.summary?.guide?.costSummary?.total || 0);
  const rehabEdited = Boolean(model.original && model.base?.rehab !== model.original.base?.rehab);
  const effectiveBase = {
    ...model.base,
    realtorFeeTiming: activeFeeTiming,
    ...(planRepairBudget > 0 && !rehabEdited ? { rehab: planRepairBudget } : {}),
    ...(compareGuide?.opex && !model.base?.opex ? { opex: compareGuide.opex } : {}),
    ...(compareGuide?.laundry && !model.base?.laundry ? { laundry: compareGuide.laundry } : {}),
  };
  const resolvedPurchasePrice = +(effectiveBase.purchasePrice || effectiveBase.ourOffer || leadWrapOffer?.inputs?.price || leadWrapOffer?.inputs?.note || 275000);
  const activeAcqFee = resolveRealtorFee(effectiveBase, resolvedPurchasePrice).amount;
  const leaseUpCalc = resolveRealtorLeaseUp({ ...effectiveBase, purchasePrice: resolvedPurchasePrice });
  const activeCombinedMax = paySelection.selection?.lease_up_option === 'option_2_split' ? activeAcqFee + leaseUpCalc.standardMax : activeAcqFee + leaseUpCalc.bonusMax;
  const hasModelData = Boolean(offerState.summary || model.offers?.length || compareGuide || effectiveBase?.opex || effectiveBase?.purchasePrice);
  const sharedCompare = hasModelData
    ? buildSharedPlanCompare({
        deal, base: effectiveBase,
        offer: leadWrapOffer || { structure: 'cash', inputs: { price: resolvedPurchasePrice }, is_lead: true },
        guide: compareGuide,
        touched: model.touched || activeFeeTiming !== (model.base?.realtorFeeTiming || 'refi'),
        role: 'realtor',
      })
    : null;

  useEffect(() => {
    setPanel(PANEL_ALIASES[tab] || null);
    if (DEAL_ROOM_ALIASES[tab]) {
      const sub = DEAL_ROOM_ALIASES[tab];
      setDealRoomTab(sub);
      if (sub === 'documents') markDocsSeen();
      if (sub === 'messages') markMsgsSeen();
    }
    if (tab === 'what-if') setWhatIfOpen(true);
  }, [tab]);

  const selectDealRoom = (sub) => {
    setDealRoomTab(sub);
    if (sub === 'documents') markDocsSeen();
    if (sub === 'messages') markMsgsSeen();
  };

  const jumpTo = (k, base) => {
    setPanel(null);
    if (k === 'deal-room') {
      if (dealRoomTab === 'documents') markDocsSeen();
      if (dealRoomTab === 'messages') markMsgsSeen();
    }
    scrollJumpTo(k, base);
  };

  const openPanel = (kind) => {
    if (DEAL_ROOM_ALIASES[kind]) {
      setPanel(null);
      selectDealRoom(DEAL_ROOM_ALIASES[kind]);
      scrollJumpTo('deal-room', root);
      return;
    }
    const clean = PANEL_ALIASES[kind] || kind;
    setPanel(clean);
    const next = `${root}/${clean}`;
    if (typeof window !== 'undefined' && window.location.hash !== next) {
      window.location.hash = next;
    }
    try { window.scrollTo({ top: 0 }); } catch {}
  };

  const closePanel = () => {
    setPanel(null);
    if (typeof window !== 'undefined' && window.location.hash !== root) {
      window.location.hash = root;
    }
    try { window.scrollTo({ top: 0 }); } catch {}
  };

  const navActive = panel ? 'overview' : activeSection;
  const realtorSections = SECTIONS.map(([k, label]) => (
    k === 'deal-room' ? [k, label, docBadge + msgBadge] : [k, label]
  ));
  const showRecords = canAccessCityRecords(SITE_KIND, 'realtor', preview);
  const dealRoomTabs = [
    { key: 'documents', label: 'Docs', badge: docBadge },
    { key: 'messages', label: 'Messages', badge: msgBadge },
    ...(showRecords ? [{ key: 'city-records', label: 'Records' }] : []),
    { key: 'comps', label: 'Comps' },
    { key: 'input', label: 'Your Input' },
  ];

  return (
    <div className="readable">
      <div className="space-y-2.5 pb-6">
        <RealtorPayCard base={effectiveBase} purchasePrice={resolvedPurchasePrice} {...paySelection} dealId={deal.id} preview={preview} activeAcqChoice={acqChoiceOverride} onAcqChoiceChange={setAcqChoiceOverride} />
        <JumpNav sections={realtorSections} active={navActive} onJump={jumpTo} base={root} preview={preview} />

        <InPagePanel open={Boolean(panel)} kind={panel || 'panel'} title={PANEL_TITLES[panel] || ''} onClose={closePanel}>
          {panel === 'photos' && (
            <div className="space-y-5">
              <UnitGallery deal={deal} me={me} role="realtor" preview={preview} />
              <Photos deal={deal} role="realtor" me={me} preview={preview} />
            </div>
          )}
          {panel === 'activity' && (
            <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
              <Activity deal={deal} mode="realtor-seller" preview={preview} title="Recent activity" empty="The seller hasn’t signed in or done anything yet." />
              <div className="space-y-6">
                <SellerPulse deal={deal} />
                {!preview && <AlertsCard topic={member?.ntfy_topic} who="You get a push when someone messages you or the seller does something here." />}
              </div>
            </div>
          )}
          {panel === 'tenants' && <Tenants deal={deal} me={me} role="realtor" preview={preview} />}
        </InPagePanel>

        {!panel && (
          <>
            <section id="sec-overview" data-section="overview" className="scroll-mt-20">
              <RealtorOverview deal={deal} me={me} preview={preview} root={root} onJump={jumpTo} onOpenPanel={openPanel} offerState={offerState} effectiveBase={effectiveBase} sharedCompare={sharedCompare} activeCombinedMax={activeCombinedMax} />
            </section>

            <section id="sec-offers" data-section="offers" className="scroll-mt-20 space-y-5">
              {!whatIfOpen && (
                <SendWhatIf deal={deal} me={me} role="realtor" preview={preview} model={{ ...model, base: effectiveBase }} />
              )}
              {sharedCompare?.snapshot && (
                <DealSnapshotCard snapshot={sharedCompare.snapshot} bridgeOnly />
              )}
              {sharedCompare && (
                <div className="space-y-3" data-realtor-plans="1a-1b">
                  <h2 className="font-display text-xl font-semibold text-ink">Buyer’s plan: Plan 1A (Bridge loan)</h2>
                  <SharedPlanCards compare={sharedCompare} showRefiBlock bridgeOnly />
                </div>
              )}
              <SellerOffer deal={deal} preview={preview} canInvite role="realtor" sellerOnly={false} hideSellerFinancing offerState={offerState} onAsk={(q) => sendToOwner(deal, me, 'realtor', q, 'Offer question')} />
              <Card>
                <button
                  type="button"
                  aria-expanded={whatIfOpen}
                  data-realtor-whatif-toggle
                  onClick={() => setWhatIfOpen((v) => !v)}
                  className="flex min-h-[44px] w-full items-center justify-between gap-2 text-left"
                >
                  <span className="font-display text-xl font-semibold text-ink">What-if numbers</span>
                  <span aria-hidden="true" className="text-sm text-ink-soft">{whatIfOpen ? '▴' : '▾'}</span>
                </button>
                {whatIfOpen && (
                  <div className="mt-4 border-t border-line pt-4">
                    <WhatIfNumbers
                      deal={deal}
                      me={me}
                      role="realtor"
                      preview={preview}
                      planRepairBudget={planRepairBudget}
                      model={model}
                      guide={compareGuide}
                      focusRequest={whatIfFocus}
                    />
                  </div>
                )}
              </Card>
            </section>

            <section id="sec-walkthrough" data-section="walkthrough" className="scroll-mt-20">
              <Walkthrough deal={deal} me={me} role="realtor" preview={preview} />
            </section>

            <section id="sec-deal-room" data-section="deal-room" className="scroll-mt-20">
              <DealRoomPanel tabs={dealRoomTabs} active={dealRoomTab} onSelect={selectDealRoom}>
                {dealRoomTab === 'documents' && (
                  <Files deal={deal} role="realtor" me={me} title="Documents and files" canShare allowShare preview={preview} />
                )}
                {dealRoomTab === 'messages' && (
                  <Messages deal={deal} me={me} role="realtor" preview={preview} />
                )}
                {dealRoomTab === 'city-records' && showRecords && (
                  <Suspense fallback={<Empty>Loading…</Empty>}>
                    <CityRecords deal={deal} role="realtor" preview={preview} />
                  </Suspense>
                )}
                {dealRoomTab === 'comps' && (
                  <Comps deal={deal} me={me} role="realtor" preview={preview} />
                )}
                {dealRoomTab === 'input' && (
                  <MyInput deal={deal} role="realtor" preview={preview} />
                )}
              </DealRoomPanel>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
