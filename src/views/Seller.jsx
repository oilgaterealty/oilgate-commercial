import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase.js';
import { Card, CardTitle, Empty, JumpNav, useSectionScroll } from '../components/Shell.jsx';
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
  'billsFromRent',
]);

export function pickSafeSellerSummary(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  for (const key of Object.keys(raw)) {
    if (SAFE_SELLER_SUMMARY_KEYS.has(key) && raw[key] !== undefined) out[key] = raw[key];
  }
  return Object.keys(out).length ? out : null;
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
  const sellerTo = useSellerMessagesTo(deal);

  const gallery = useDealGallery(deal, 'seller', preview, { includeWalkthrough: false, includeVideos: false, externalRows: rows });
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

        <LeadOfferCard
          deal={deal}
          content={c}
          summary={summary}
          preview={preview}
          sellerOnly
          coveredLabel={coveredLabelOf(sellerOffer?.structure)}
          onAsk={(q) => sendToOwner(deal, me, 'seller', q, 'Offer question')}
        />

        <SellerProtectionsCard content={c} defaultOpen />

        <ExecutionPlanCard content={c} summary={summary} sellerOnly />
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
