import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase.js';
import { Button, Card, CardTitle, Empty, JumpNav, useSectionScroll } from '../components/Shell.jsx';
import Messages, { sendToOwner, useSellerMessagesTo } from '../components/Messages.jsx';
import { useUploads, Uploader, FileList } from '../components/Files.jsx';
import { Cover, useDealGallery } from '../components/Photos.jsx';
import { DealRoomPanel } from '../components/OverlaySheet.jsx';
import { useSheetBadges } from '../lib/sheetBadges.js';
import LoanPosition from '../components/LoanPosition.jsx';
import { ExecutionPlanCard, LeadOfferCard, SellerProtectionsCard } from '../components/LeadOfferCard.jsx';
import { coveredLabelOf } from '../components/SellerOffer.jsx';

// The seller shares documents only (no photo uploads).
const DOCS = 'application/pdf,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt';

const LEVELS = [
  ['interested', 'I’d like to talk'],
  ['questions', 'I have questions first'],
  ['not_now', 'Not right now'],
];

const SECTIONS = [
  ['offer', 'The offer'],
  ['loan', 'Your loan'],
  ['deal-room', 'Deal room'],
];

const SAFE_SELLER_SUMMARY_KEYS = new Set([
  'version', 'locked', 'title', 'intro', 'sellerTable', 'sellerCoveredAt',
  'refiLine', 'terms', 'steps', 'stepBudgets', 'laundryItems', 'paperworkItems',
  'billsFromRent', 'cleanBuyoutPrice',
]);

export function pickSafeSellerSummary(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  for (const key of Object.keys(raw)) {
    if (SAFE_SELLER_SUMMARY_KEYS.has(key) && raw[key] !== undefined) out[key] = raw[key];
  }
  return Object.keys(out).length ? out : null;
}


const fmtPrice = (v) => (Number.isFinite(+v) && +v > 0 ? '$' + Math.round(+v).toLocaleString('en-US') : '$275,000');

function CleanBuyoutCard({ price, preview, onAsk }) {
  const [asking, setAsking] = useState(false);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState('');
  const sendQuestion = async (e) => {
    e.preventDefault();
    if (!onAsk || !question.trim() || preview || busy) return;
    setBusy(true);
    try {
      const err = await onAsk(question.trim());
      setSent(err ? 'Could not send. Please try again.' : "Sent. You'll see our answer in Messages below.");
      if (!err) { setQuestion(''); setAsking(false); }
    } finally { setBusy(false); }
  };
  const terms = [
    { label: 'Purchase price', primary: fmtPrice(price), detail: 'Paid in full at closing — clean walk-away' },
    { label: 'Existing Fahey loan', primary: 'Paid off 1st', detail: 'Satisfied directly through title at closing' },
    { label: 'Seller note held by you', primary: '$0 seller note', detail: 'No seller financing and no 2nd-position exposure' },
    { label: 'Realtor commission', primary: 'Buyer pays 3%', detail: 'You pay $0 out of pocket at closing' },
    { label: 'Repairs & code items', primary: '$0 from you', detail: 'Strict as-is sale — no repair credits or holdbacks' },
    { label: 'Parcels & tenants', primary: '10 units as-is', detail: 'Both parcels (6801234 & 6807893) + current occupants' },
  ];
  const reasons = [
    ['Fahey Bank paid off first at closing', 'Your existing first mortgage is wired off directly through title on closing day — zero second-position risk behind a buyer’s lender.'],
    ['True net walk-away ($0 commission, $0 repairs)', 'Buyer covers the 3% realtor commission and takes both parcels strictly as-is, with no pre-closing work, inspection re-trades, or escrow holdbacks.'],
    ['Built to close on a mostly vacant 10-unit building', 'Conventional bank buyers at higher paper prices stall when banks require stabilized occupancy, seller financing in second position, or pre-closing repairs. Our commercial acquisition financing is structured specifically for vacant value-add buildings as-is.'],
    ['Immediate relief from monthly holding costs & tenant turnover', 'At closing, buyer assumes 100% of taxes, insurance, utilities, city registrations, Unit 3 & Unit 9 transitions, and all renovation work across the 8 vacant units.'],
  ];
  return (
    <div className="space-y-3">
      <Card data-clean-buyout className="border-2 border-ink !p-3 sm:!p-4">
        <CardTitle center>The offer: Clean Buyout</CardTitle>
        <div className="space-y-3">
          <dl data-offer-terms className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3">
            {terms.map((t) => (
              <div key={t.label} className="rounded-xl border border-line bg-paper/80 p-3.5 text-left sm:p-4">
                <dt className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft">{t.label}</dt>
                <dd className="mt-1.5 text-ink">
                  <span className="block font-display text-lg font-bold leading-tight tabular-nums sm:text-xl">{t.primary}</span>
                  <span className="mt-0.5 block text-xs leading-snug text-ink-soft">{t.detail}</span>
                </dd>
              </div>
            ))}
          </dl>
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3 text-center text-sm font-medium text-emerald-950" data-seller-commission-callout>
            Buyer covers the 3% realtor commission — you pay $0. No seller financing, no carrying a note, and no out-of-pocket repairs.
          </div>
        </div>
        {onAsk && (
          <div className="mt-5 space-y-3 border-t border-line pt-4">
            <div className="flex flex-wrap gap-2">
              <Button type="button" kind="secondary" disabled={preview} onClick={() => setAsking((o) => !o)}>
                {asking ? 'Close question' : 'Ask a question about this offer'}
              </Button>
            </div>
            {asking && (
              <form onSubmit={sendQuestion} className="space-y-2">
                <textarea rows={3} maxLength={4000} aria-label="Your question about the offer" placeholder="Ask anything about how this clean buyout works..." value={question} onChange={(e) => setQuestion(e.target.value)} className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm outline-none focus:border-ink" />
                <Button type="submit" disabled={busy || !question.trim()}>{busy ? 'Sending...' : 'Send question'}</Button>
              </form>
            )}
            {sent && <p role="status" className="text-sm text-ink">{sent}</p>}
          </div>
        )}
      </Card>

      <Card data-seller-why-clean className="!p-3.5 sm:!p-4">
        <CardTitle>Why a clean as-is close works</CardTitle>
        <ul className="mt-2 space-y-2.5 text-sm leading-relaxed text-ink">
          {reasons.map(([heading, body]) => (
            <li key={heading} className="rounded-xl border border-line bg-paper/70 p-3">
              <span className="block font-semibold text-ink">{heading}</span>
              <span className="mt-0.5 block text-ink-soft">{body}</span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

export default function Seller({ deal, me, preview, tab, liveSummary = null }) {
  const c = deal.seller_content || {};
  const root = preview ? `#/d/${deal.slug}/view/seller` : `#/d/${deal.slug}`;
  const [rows, load] = useUploads(deal);
  const [level, setLevel] = useState(null);
  const [saveError, setSaveError] = useState('');
  const [sellerOffer, setSellerOffer] = useState(null);
  const [photoViewerOpen, setPhotoViewerOpen] = useState(null);
  const [dealRoomTab, setDealRoomTab] = useState(tab === 'messages' ? 'messages' : 'documents');
  const [altSellerFinancingOpen, setAltSellerFinancingOpen] = useState(false);
  const sellerTo = useSellerMessagesTo(deal);

  const gallery = useDealGallery(deal, 'seller', preview, { includeWalkthrough: true, includeVideos: true, externalRows: rows });
  const mine = (rows || []).filter((r) => r.uploaded_by_email === me.email && r.kind !== 'photo');
  const { docBadge, msgBadge, markDocsSeen, markMsgsSeen } = useSheetBadges({
    deal,
    me,
    role: 'seller',
    preview,
    docs: mine,
  });

  const { activeSection, jumpTo: scrollJumpTo } = useSectionScroll(tab, SECTIONS, {
    'deal-room': 'deal-room',
    documents: 'deal-room',
    files: 'deal-room',
    messages: 'deal-room',
  });

  useEffect(() => {
    if (tab === 'photos' && gallery.items.length > 0) setPhotoViewerOpen(0);
    else if (tab === 'documents' || tab === 'files' || tab === 'deal-room') {
      setDealRoomTab('documents');
      markDocsSeen();
    } else if (tab === 'messages') {
      setDealRoomTab('messages');
      markMsgsSeen();
    }
  }, [tab, gallery.items.length]);

  useEffect(() => {
    let live = true;
    const loadSellerOffer = () => {
      supabase.rpc('commercial_get_seller_offer', { p_deal: deal.id })
        .then(({ data }) => {
          if (!live) return;
          const row = Array.isArray(data) ? data[0] : data;
          setSellerOffer(row || null);
        });
    };
    loadSellerOffer();
    const onVis = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') loadSellerOffer();
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', loadSellerOffer);
      window.addEventListener('online', loadSellerOffer);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVis);
    }
    const bc = typeof BroadcastChannel === 'function' ? new BroadcastChannel(`oilgate-deal-sync-${deal.id}`) : null;
    if (bc) bc.onmessage = loadSellerOffer;
    return () => {
      live = false;
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', loadSellerOffer);
        window.removeEventListener('online', loadSellerOffer);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVis);
      }
      if (bc) bc.close();
    };
  }, [deal.id]);

  useEffect(() => {
    if (preview) return;
    supabase.from('commercial_interest').select('level').eq('deal_id', deal.id).eq('email', me.email).maybeSingle()
      .then(({ data }) => { setLevel(data?.level || null); });
  }, [deal.id]);

  const save = async (l) => {
    if (preview) return;
    const { error } = await supabase.from('commercial_interest').upsert({ deal_id: deal.id, email: me.email, level: l, updated_at: new Date().toISOString() });
    setSaveError(error ? 'Your interest did not save. Please try again.' : '');
    if (!error) setLevel(l);
  };

  const selectDealRoom = (sub) => {
    setDealRoomTab(sub);
    if (sub === 'documents') markDocsSeen();
    if (sub === 'messages') markMsgsSeen();
  };

  const jumpTo = (k, base) => {
    if (k === 'deal-room') {
      if (dealRoomTab === 'documents') markDocsSeen();
      if (dealRoomTab === 'messages') markMsgsSeen();
    }
    scrollJumpTo(k, base);
  };

  const rawSummary = (preview ? pickSafeSellerSummary(liveSummary) : null) || pickSafeSellerSummary(sellerOffer?.seller_summary);
  const summary = rawSummary && ((Array.isArray(rawSummary.sellerTable) && rawSummary.sellerTable.length > 0) || (Array.isArray(rawSummary.terms) && rawSummary.terms.length > 0))
    ? rawSummary
    : null;
  const cleanBuyoutPrice = Number.isFinite(+rawSummary?.cleanBuyoutPrice) && +rawSummary.cleanBuyoutPrice > 0
    ? +rawSummary.cleanBuyoutPrice
    : 275000;

  const sellerSections = SECTIONS.map(([k, label]) => (
    k === 'deal-room' ? [k, label, docBadge + msgBadge] : [k, label]
  ));
  const dealRoomTabs = [
    { key: 'documents', label: 'Docs', badge: docBadge },
    { key: 'messages', label: 'Messages', badge: msgBadge },
  ];

  return (
    <div className="readable space-y-2.5 pb-6">
      <JumpNav sections={sellerSections} active={activeSection} onJump={jumpTo} base={root} preview={preview} />

      <section id="sec-offer" data-section="offer" className="scroll-mt-20 space-y-3">
        <Cover items={gallery.items} compact flatGrid open={photoViewerOpen} onOpenChange={setPhotoViewerOpen} />

        <CleanBuyoutCard price={cleanBuyoutPrice} preview={preview} onAsk={(q) => sendToOwner(deal, me, 'seller', q, 'Offer question')} />

        <SellerProtectionsCard content={c} defaultOpen />

        <ExecutionPlanCard content={c} summary={summary || rawSummary} sellerOnly cleanBuyout />

        <Card className="!p-3 sm:!p-4">
          <button
            type="button"
            aria-expanded={altSellerFinancingOpen}
            data-alt-seller-financing-toggle
            onClick={() => setAltSellerFinancingOpen((o) => !o)}
            className="flex min-h-[44px] w-full items-center justify-between gap-3 text-left"
          >
            <div>
              <span className="block font-display text-base font-semibold text-ink sm:text-lg">Alternative: Seller Financing</span>
              <span className="block text-xs text-ink-soft">Optional seller-financed structure — tap to {altSellerFinancingOpen ? 'hide' : 'view'}</span>
            </div>
            <span aria-hidden="true" className="shrink-0 text-sm font-semibold text-ink-soft">{altSellerFinancingOpen ? 'Hide' : 'Show'}</span>
          </button>
          {altSellerFinancingOpen && (
            <div className="mt-4 space-y-3 border-t border-line pt-4" data-alt-seller-financing-body>
              <LeadOfferCard deal={deal} content={c} summary={summary} preview={preview} sellerOnly coveredLabel={coveredLabelOf(sellerOffer?.structure)} onAsk={(q) => sendToOwner(deal, me, 'seller', q, 'Offer question')} />
            </div>
          )}
        </Card>
      </section>

      <section id="sec-loan" data-section="loan" className="scroll-mt-20 space-y-4">
        <LoanPosition deal={deal} role="seller" preview={preview} me={me} sendTo={sellerTo} collapsedByDefault={false} />

        <Card>
          <CardTitle>How do you feel about it?</CardTitle>
          {saveError && <p role="alert" className="mb-3 text-sm text-red-700">{saveError}</p>}
          <div className="flex flex-wrap gap-2">
            {LEVELS.map(([k, label]) => (
              <button key={k} type="button" onClick={() => save(k)} disabled={preview}
                className={`min-h-[44px] rounded-full border px-4 py-2 text-sm transition ${level === k ? 'border-ink bg-ink text-white' : 'border-line bg-white hover:border-ink'}`}>
                {label}
              </button>
            ))}
          </div>
          {level && <p role="status" className="mt-3 text-sm text-ink">Saved. We’ll follow your pace.</p>}
        </Card>
      </section>

      <section id="sec-deal-room" data-section="deal-room" className="scroll-mt-20">
        <DealRoomPanel tabs={dealRoomTabs} active={dealRoomTab} onSelect={selectDealRoom}>
          {dealRoomTab === 'documents' && (
            <Card>
              <CardTitle>Share documents</CardTitle>
              <Uploader deal={deal} role="seller" me={me} onDone={load} label="Choose files" accept={DOCS} preview={preview} />
              <div className="mt-4">{mine.length ? <FileList rows={mine} /> : <Empty>No files shared yet.</Empty>}</div>
            </Card>
          )}
          {dealRoomTab === 'messages' && (
            <Messages deal={deal} me={me} role="seller" preview={preview} sellerTo={sellerTo} />
          )}
        </DealRoomPanel>
      </section>
    </div>
  );
}
