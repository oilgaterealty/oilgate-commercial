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
import { isLegacyDeal } from '../lib/legacyDeal.js';

// The seller shares documents only (no photo uploads).
const DOCS = 'application/pdf,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt';

const LEVELS = [
  ['interested', 'I’d like to talk'],
  ['questions', 'I have questions first'],
  ['not_now', 'Not right now'],
];

const SECTIONS = [
  ['offer', 'The Offer'],
  ['loan', 'Your Loan'],
  ['deal-room', 'Docs +'],
  ['seller-financing', 'Alt Offer', 0, 'gold-text'],
];

const SAFE_SELLER_SUMMARY_KEYS = new Set([
  'version', 'locked', 'title', 'intro', 'sellerTable', 'sellerCoveredAt',
  'refiLine', 'terms', 'steps', 'stepBudgets', 'laundryItems', 'paperworkItems',
  'billsFromRent', 'renoFromSeller', 'cleanBuyoutPrice', 'asIsNow',
]);

export function filterSellerDocuments(rows, email) {
  return (Array.isArray(rows) ? rows : []).filter(
    (r) => r && r.kind !== 'photo' && (r.visibility === 'seller' || (Boolean(email) && r.uploaded_by_email === email)),
  );
}

export function pickSafeSellerSummary(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  for (const key of Object.keys(raw)) {
    if (SAFE_SELLER_SUMMARY_KEYS.has(key) && raw[key] !== undefined) out[key] = raw[key];
  }
  return Object.keys(out).length ? out : null;
}


const signed = (v) => (v < 0 ? '−$' : '$') + Math.round(Math.abs(v)).toLocaleString('en-US');

// Only plain numbers and short text lines reach the seller page.
function safeAsIsNow(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const valueOneUnit = +raw.valueOneUnit;
  const monthlyLoss = +raw.monthlyLoss;
  if (!Number.isFinite(valueOneUnit) || !Number.isFinite(monthlyLoss)) return null;
  const lines = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === 'string').slice(0, 10) : []);
  const loanMo = Number.isFinite(+raw.loanMo) && +raw.loanMo >= 0 ? +raw.loanMo : null;
  return { valueOneUnit, monthlyLoss, valueLines: lines(raw.valueLines), lossLines: lines(raw.lossLines), loanMo };
}

// His own loan payment (from Your Loan) replaces our estimate in the monthly loss right away.
export function withRealLoanPayment(now, loan) {
  if (!now || !loan || typeof loan !== 'object') return now;
  const pay = typeof loan.payment === 'number' ? loan.payment : Number(String(loan.payment ?? '').replace(/[$,\s]/g, ''));
  if (!Number.isFinite(pay) || pay <= 0 || pay > 1000000 || now.loanMo === null || now.loanMo === undefined) return now;
  const lender = typeof loan.lender === 'string' && loan.lender.trim() ? loan.lender.trim().slice(0, 60) : 'Your';
  const lossLines = now.lossLines
    .filter((l) => !/^Loan estimated at |^Loan payment is from your own loan details/.test(l))
    .map((l) => (/ loan payment: /.test(l) ? `${lender} loan payment: ${signed(pay)}/mo` : l));
  if (!lossLines.some((l) => / loan payment: /.test(l))) lossLines.unshift(`${lender} loan payment: ${signed(pay)}/mo`);
  lossLines.push('Loan payment is from your own loan details.');
  return { ...now, monthlyLoss: Math.round(now.monthlyLoss - now.loanMo + pay), lossLines, loanMo: Math.round(pay) };
}

const fmtPrice = (v, legacy = false) => (Number.isFinite(+v) && +v > 0 ? '$' + Math.round(+v).toLocaleString('en-US') : (legacy ? '$275,000' : 'To be agreed'));

export function CleanBuyoutCard({ deal, price, asIsNow, sellerLoan = null, preview, onAsk }) {
  const legacy = isLegacyDeal(deal);
  const lenderLabel = (typeof sellerLoan?.lender === 'string' && sellerLoan.lender.trim())
    || (typeof deal?.lenderName === 'string' && deal.lenderName.trim())
    || '';
  const unitCount = Number.isFinite(+deal?.units) && +deal.units > 0 ? Math.round(+deal.units) : null;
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
  const now = withRealLoanPayment(safeAsIsNow(asIsNow), sellerLoan);
  const priceDetail = lenderLabel
    ? `Pays off your ${lenderLabel} note in full at closing — clean walk-away`
    : 'Pays off your current lender in full at closing — clean walk-away';
  const worthWhy = legacy
    ? ['Rent from 1 unit can’t cover the building’s costs, so the value goes below $0.', 'We don’t know if Unit 9 is paying rent.']
    : ['Rent from 1 unit can’t cover the building’s costs, so the value goes below $0.'];
  const lossWhy = legacy
    ? ['If Unit 9 isn’t paying, every bill below comes out of your pocket.']
    : ['When units sit vacant, every bill below comes out of your pocket.'];
  const terms = [
    { key: 'price', label: 'Purchase price', primary: fmtPrice(price, legacy), tone: 'good', aside: '(or whatever you owe)', detail: priceDetail },
    now && { key: 'worth', label: 'What it’s worth today', primary: `$0 to ${signed(now.valueOneUnit)}`, tone: 'bad', nowrap: true, detail: 'Empty, to 1 unit rented.', why: worthWhy, lines: now.valueLines },
    now && { key: 'loss', label: 'You’re losing each month', primary: `−${signed(now.monthlyLoss)}/mo`, nowrap: true, detail: 'Loan, taxes, insurance and bills.', why: lossWhy, lines: now.lossLines, bleed: true },
    { key: 'commission', label: 'Realtor commission', primary: <>Buyer pays <span className="text-emerald-700">3%</span></>, detail: <>You pay <span className="font-semibold text-emerald-700">$0</span> out of pocket at closing</> },
    { key: 'repairs', label: 'Repairs & code items', primary: <><span className="text-emerald-700">$0</span> from you</>, detail: 'Strict as-is sale — no repair credits or holdbacks' },
  ].filter(Boolean);
  const reasons = legacy
    ? [
        [lenderLabel ? `Whatever is left on your ${lenderLabel} note is paid off in full at closing` : 'Whatever is left with your current lender is paid off in full at closing', 'Your remaining first-mortgage balance is satisfied directly through the title company on closing day so you walk away completely clean with zero mortgage debt and zero second-position risk.'],
        ['True net walk-away ($0 commission, $0 repairs, $0 note held)', 'Buyer covers the 3% realtor commission and takes both parcels strictly as-is, with no pre-closing work, inspection re-trades, or escrow holdbacks.'],
        ['Structured to close on a mostly vacant 10-unit building', 'Conventional bank buyers at higher paper prices stall when banks demand stabilized occupancy, seller financing in second position, or pre-closing repairs. Our commercial acquisition funds are built specifically for vacant value-add buildings as-is.'],
        ['Immediate relief from monthly holding costs & possible evictions', 'At closing, buyer assumes 100% of taxes, insurance, utilities, city registrations, possible evictions in Unit 3 and Unit 10, and all renovation work across the vacant building (9 of 10 or 10 of 10 units vacant — unknown whether Unit 9 brings in any income).'],
      ]
    : [
        [lenderLabel ? `Whatever is left on your ${lenderLabel} note is paid off in full at closing` : 'Whatever is left with your current lender is paid off in full at closing', 'Your remaining first-mortgage balance is satisfied directly through the title company on closing day so you walk away completely clean with zero mortgage debt and zero second-position risk.'],
        ['True net walk-away ($0 commission, $0 repairs, $0 note held)', 'Buyer covers the 3% realtor commission and takes your property strictly as-is, with no pre-closing work, inspection re-trades, or escrow holdbacks.'],
        [unitCount ? `Structured to close on a ${unitCount}-unit property as-is` : 'Structured to close on your property as-is', 'Conventional bank buyers at higher paper prices stall when banks demand stabilized occupancy, seller financing in second position, or pre-closing repairs. Our commercial acquisition funds are built specifically for value-add buildings as-is.'],
        ['Immediate relief from monthly holding costs & turnover', 'At closing, buyer assumes 100% of taxes, insurance, utilities, local registrations, leasing, and all renovation work across your property.'],
      ];
  return (
    <div className="space-y-3">
      <Card data-clean-buyout className="border-2 border-ink !p-3 sm:!p-4">
        <CardTitle center>The offer: Clean Buyout</CardTitle>
        <div className="space-y-3">
          <dl data-offer-terms className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3">
            {terms.map((t, i) => (
              <div
                key={t.key}
                data-offer-term={t.key}
                className={`rounded-xl border p-3.5 text-left sm:p-4 ${t.bleed ? 'border-red-300 bg-red-50' : 'border-line bg-paper/80'} ${terms.length % 2 === 1 && i === terms.length - 1 ? 'col-span-2 sm:col-span-1' : ''}`}
              >
                <dt className={`text-[11px] font-semibold uppercase tracking-wider ${t.bleed ? 'text-red-700' : 'text-ink-soft'}`}>{t.label}</dt>
                <dd className={`mt-1.5 ${t.bleed ? 'text-red-700' : 'text-ink'}`}>
                  <span className={`block font-display font-bold leading-tight tabular-nums ${t.nowrap ? 'whitespace-nowrap text-base sm:text-xl' : 'text-lg sm:text-xl'} ${t.tone === 'good' ? 'text-emerald-700' : t.tone === 'bad' ? 'text-red-700' : ''}`}>
                    {t.primary}
                    {t.aside && <span className="ml-1 align-middle font-sans text-xs font-semibold text-ink-soft sm:text-sm">{t.aside}</span>}
                  </span>
                  <span className={`mt-0.5 block text-xs leading-snug ${t.bleed ? 'text-red-800' : 'text-ink-soft'}`}>{t.detail}</span>
                  {(t.lines?.length > 0 || t.why?.length > 0) && (
                    <details className="mt-1 text-xs">
                      <summary className={`cursor-pointer font-semibold ${t.bleed ? 'text-red-800' : 'text-ink'}`}>See the math</summary>
                      <ul className={`mt-1 space-y-0.5 leading-snug ${t.bleed ? 'text-red-800' : 'text-ink-soft'}`}>
                        {(t.why || []).map((l) => <li key={l} className="font-medium">{l}</li>)}
                        {(t.lines || []).map((l) => <li key={l}>{l}</li>)}
                      </ul>
                    </details>
                  )}
                </dd>
              </div>
            ))}
          </dl>
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3 text-center text-sm font-medium text-emerald-950" data-seller-commission-callout>
            Buyer covers the 3% realtor commission — you pay $0. Whatever is left {lenderLabel ? `on your ${lenderLabel} loan` : 'with your current lender'} is paid off at closing so you walk away clean with $0 repairs and $0 note held.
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

export function AsIsRealityCard({ deal, onOpenAlternative }) {
  const legacy = isLegacyDeal(deal);
  const realities = legacy
    ? [
        ['9 or 10 vacant units continue draining monthly expenses', 'With 9 of 10 or 10 of 10 apartments sitting unrented (and no way to assume income is coming in — Unit 9 is the only unit that might possibly produce any rent, which is unknown), property taxes, commercial multi-peril insurance, common and vacant-unit utilities, snow and lawn care, and City of Akron rental registrations continue coming out of pocket every month.'],
        ['Possible Unit 3 & Unit 10 evictions plus renovations remain ahead', 'Handling possible evictions in Unit 3 and Unit 10, contractor schedules, code items, and funding make-ready work across 9 or 10 empty units stays on your shoulders before regular market rent can start coming in — without assuming Unit 9 is occupied or must be vacated.'],
        ['Conventional bank contracts keep stalling on occupancy', 'Traditional commercial banks require stabilized 80–90% occupancy before funding — or ask you to hold a risky second-position note behind their bank — leaving the building tied up for months without a close.'],
      ]
    : [
        ['Vacant units continue draining monthly expenses', 'While units sit unrented, property taxes, commercial insurance, utilities, maintenance, and local rental registrations continue coming out of pocket every month for your property.'],
        ['Make-ready work and leasing remain ahead', 'Coordinating contractors, code items, and funding make-ready work across vacant units stays on your shoulders before regular market rent can start coming in.'],
        ['Conventional bank contracts keep stalling on occupancy', 'Traditional commercial banks require stabilized 80–90% occupancy before funding — or ask you to hold a risky second-position note behind their bank — leaving your property tied up for months without a close.'],
      ];
  return (
    <Card data-seller-hold-reality className="!p-3.5 sm:!p-5">
      <CardTitle>What continues if kept as-is</CardTitle>
      <ul className="mt-2 space-y-2.5 text-sm leading-relaxed text-ink">
        {realities.map(([heading, body]) => (
          <li key={heading} className="rounded-xl border border-line bg-paper/70 p-3">
            <span className="block font-semibold text-ink">{heading}</span>
            <span className="mt-0.5 block text-ink-soft">{body}</span>
          </li>
        ))}
      </ul>
      <div className="mt-4 rounded-2xl border border-line bg-paper/60 p-3.5 sm:p-4">
        <p className="text-sm leading-relaxed text-ink">
          If instead of breaking even on your mortgage payoff at closing, you want to start earning monthly income on it over the next 8–12 months before full payoff, view the seller-financed structure:
        </p>
        <div className="mt-3">
          <button
            type="button"
            data-alt-seller-financing-toggle
            data-alt-seller-financing-cta
            onClick={onOpenAlternative}
            className="inline-flex min-h-[40px] items-center justify-center rounded-xl border border-line bg-white px-4 py-2 text-sm font-semibold text-amber-600 transition hover:border-ink hover:text-amber-700 active:border-ink active:bg-ink active:text-amber-300"
          >
            Alt Offer: Seller Financing →
          </button>
        </div>
      </div>
    </Card>
  );
}

export default function Seller({ deal, me, preview, tab, liveSummary = null }) {
  const c = deal.seller_content || {};
  const root = preview ? `#/d/${deal.slug}/view/seller` : `#/d/${deal.slug}`;
  const [rows, load] = useUploads(deal);
  const [level, setLevel] = useState(null);
  const [saveError, setSaveError] = useState('');
  const [sellerOffer, setSellerOffer] = useState(undefined);
  const [photoViewerOpen, setPhotoViewerOpen] = useState(null);
  const [dealRoomTab, setDealRoomTab] = useState(tab === 'messages' ? 'messages' : 'documents');
  const sellerTo = useSellerMessagesTo(deal);

  const gallery = useDealGallery(deal, 'seller', preview, { includeWalkthrough: true, includeVideos: true, externalRows: rows });
  const sellerDocs = filterSellerDocuments(rows, me?.email);
  const { docBadge, msgBadge, markDocsSeen, markMsgsSeen } = useSheetBadges({
    deal,
    me,
    role: 'seller',
    preview,
    docs: sellerDocs,
  });

  const { activeSection, jumpTo: scrollJumpTo } = useSectionScroll(tab, SECTIONS, {
    'deal-room': 'deal-room',
    documents: 'deal-room',
    files: 'deal-room',
    messages: 'deal-room',
    'seller-financing': 'seller-financing',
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

  const [sellerLoan, setSellerLoan] = useState(null);
  useEffect(() => {
    // Only the seller (and the owner) can read this; anyone else simply gets nothing.
    supabase.from('commercial_seller_loans').select('details').eq('deal_id', deal.id).maybeSingle()
      .then(({ data }) => setSellerLoan(data?.details || null), () => setSellerLoan(null));
  }, [deal.id, tab]);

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

  const liveSafe = preview ? pickSafeSellerSummary(liveSummary) : null;
  const dbSafe = pickSafeSellerSummary(sellerOffer?.seller_summary);
  const hasRichSummary = (s) => Boolean(s && ((Array.isArray(s.sellerTable) && s.sellerTable.length > 0) || (Array.isArray(s.terms) && s.terms.length > 0)));
  const summary = hasRichSummary(liveSafe) ? liveSafe : (hasRichSummary(dbSafe) ? dbSafe : null);
  const rawSummary = liveSafe || dbSafe;
  const cleanBuyoutPrice = Number.isFinite(+rawSummary?.cleanBuyoutPrice) && +rawSummary.cleanBuyoutPrice > 0
    ? +rawSummary.cleanBuyoutPrice
    : (isLegacyDeal(deal) ? 275000 : null);

  const sellerSections = SECTIONS.map(([k, label, _b, variant]) => (
    k === 'deal-room' ? [k, label, docBadge + msgBadge, variant] : [k, label, 0, variant]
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

        <CleanBuyoutCard deal={deal} price={cleanBuyoutPrice} asIsNow={rawSummary?.asIsNow} sellerLoan={sellerLoan} preview={preview} onAsk={(q) => sendToOwner(deal, me, 'seller', q, 'Offer question')} />

        <ExecutionPlanCard deal={deal} content={c} summary={summary || rawSummary} sellerOnly cleanBuyout />

        <AsIsRealityCard deal={deal} onOpenAlternative={() => jumpTo('seller-financing', root)} />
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
              <div className="mt-4">{sellerDocs.length ? <FileList rows={sellerDocs} /> : <Empty>No files shared yet.</Empty>}</div>
            </Card>
          )}
          {dealRoomTab === 'messages' && (
            <Messages deal={deal} me={me} role="seller" preview={preview} sellerTo={sellerTo} />
          )}
        </DealRoomPanel>
      </section>

      <section id="sec-seller-financing" data-section="seller-financing" className="scroll-mt-20 space-y-3">
        {sellerOffer === undefined && !summary ? (
          <Card><Empty>Loading…</Empty></Card>
        ) : summary ? (
          <LeadOfferCard
            deal={deal}
            content={c}
            summary={summary}
            preview={preview}
            sellerOnly
            coveredLabel={coveredLabelOf(sellerOffer?.structure || 'wrap')}
            onAsk={(q) => sendToOwner(deal, me, 'seller', q, 'Offer question')}
          />
        ) : (
          <Card><CardTitle>Alt Offer: Seller Financing</CardTitle><Empty>Seller financing terms are being updated.</Empty></Card>
        )}

        <SellerProtectionsCard content={c} defaultOpen />

        <ExecutionPlanCard deal={deal} content={c} summary={summary || rawSummary} sellerOnly />
      </section>
    </div>
  );
}
