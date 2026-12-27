import { useState } from 'react';
import { Button, Card, CardTitle, OverlayTrigger, GlossaryText as _GlossaryText, translateSellerCopy as _translateSellerCopy, voiceForRole as _voiceForRole } from './Shell.jsx';
import { isLegacyDeal } from '../lib/legacyDeal.js';

const GlossaryText = (typeof _GlossaryText !== 'undefined' && _GlossaryText) || (({ text }) => text ?? null);
const voiceForRole = (typeof _voiceForRole !== 'undefined' && _voiceForRole) || ((role = 'seller') => ({
  sellerProtections: role === 'seller' ? 'Your protections' : 'Seller’s protections',
  whatSellerContributes: role === 'seller' ? 'What you contribute and receive' : 'What the seller contributes and receives',
  paidToSeller: role === 'seller' ? 'Paid to you' : 'Paid to the seller',
  addedToSellerPayoff: role === 'seller' ? 'added to your payoff' : 'added to the seller’s payoff',
  sellerLoanQuestionAria: role === 'seller' ? 'Your question about the offer' : 'Question about the offer',
  sellerCostsCovered: (s) => (role === 'seller' ? (s === 'wrap' ? 'Covered?' : 'Your costs covered') : (s === 'wrap' ? 'Covered?' : 'Seller’s costs covered')),
}));
const translateSellerCopy = (typeof _translateSellerCopy !== 'undefined' && _translateSellerCopy) || ((t) => String(t ?? ''));

export const CHARLOTTE_PARCELS = '6801234 and 6807893';

export const DEFAULT_LEAD_OFFER = {
  price: '',
  buyer_takes_on: 'Day-to-day property operations, rehab coordination, leasing, rent collection, and permanent financing in the buyer’s name.',
  seller_contributes_receives: 'Seller funds the agreed rehab scope and receives the purchase price agreed upfront for both parcels (6801234 and 6807893) at closing.',
  payment_source: 'Collected rents during operations are intended to cover the existing mortgage payment and operating expenses.',
  closing_timing: 'Purchase of both parcels (6801234 and 6807893) closes once documented rent collections support commercial financing in the buyer’s name.',
  timeline_slip: 'Written milestone dates and extension terms are agreed upfront before signing if lease-up or financing takes longer.',
  lender_condition: 'If the existing Fahey loan or rent assignment stays in place during operations, written lender clearance is required before proceeding. Financing is not implied or guaranteed.',
};

export const DEFAULT_EXECUTION_PLAN = [
  {
    key: 'ready',
    title: 'Getting the property ready',
    detail: 'Buyer coordinates the agreed unit-by-unit rehab scope and contractors so vacant units reach rent-ready condition.',
  },
  {
    key: 'leasing',
    title: 'Leasing and collecting rent',
    detail: 'Buyer markets vacant units, screens applicants, executes leases, and manages monthly rent collection.',
  },
  {
    key: 'updates',
    title: 'Keeping you updated',
    detail: 'Progress, leasing status, and collection updates are posted directly on this deal page and shared in Messages.',
  },
  {
    key: 'closing',
    title: 'Getting to closing',
    detail: 'Buyer compiles documented rent collections and operating records to support commercial financing and close on both parcels (6801234 and 6807893).',
  },
];

const NEUTRAL_LEAD_OFFER = {
  price: '',
  buyer_takes_on: 'Day-to-day property operations, rehab coordination, leasing, rent collection, and permanent financing in the buyer’s name.',
  seller_contributes_receives: 'Seller funds the agreed rehab scope and receives the purchase price agreed upfront at closing.',
  payment_source: 'Collected rents during operations are intended to cover the existing mortgage payment and operating expenses.',
  closing_timing: 'Purchase closes once documented rent collections support commercial financing in the buyer’s name.',
  timeline_slip: 'Written milestone dates and extension terms are agreed upfront before signing if lease-up or financing takes longer.',
  lender_condition: 'If an existing loan or rent assignment stays in place during operations, written lender clearance is required before proceeding. Financing is not implied or guaranteed.',
};

const NEUTRAL_EXECUTION_PLAN = [
  {
    key: 'ready',
    title: 'Getting the property ready',
    detail: 'Buyer coordinates the agreed unit-by-unit rehab scope and contractors so vacant units reach rent-ready condition.',
  },
  {
    key: 'leasing',
    title: 'Leasing and collecting rent',
    detail: 'Buyer markets vacant units, screens applicants, executes leases, and manages monthly rent collection.',
  },
  {
    key: 'updates',
    title: 'Keeping you updated',
    detail: 'Progress, leasing status, and collection updates are posted directly on this deal page and shared in Messages.',
  },
  {
    key: 'closing',
    title: 'Getting to closing',
    detail: 'Buyer compiles documented rent collections and operating records to support commercial financing and close on the property.',
  },
];

export function normalizeLeadOffer(content = {}, dealOrSlug = null) {
  const raw = content?.lead && typeof content.lead === 'object' ? content.lead : {};
  const defaults = isLegacyDeal(dealOrSlug) ? DEFAULT_LEAD_OFFER : NEUTRAL_LEAD_OFFER;
  return {
    parcels: String(raw.parcels || '').trim(),
    price: String(raw.price || '').trim(),
    buyer_takes_on: String(raw.buyer_takes_on || '').trim() || defaults.buyer_takes_on,
    seller_contributes_receives: String(raw.seller_contributes_receives || '').trim() || defaults.seller_contributes_receives,
    payment_source: String(raw.payment_source || '').trim() || defaults.payment_source,
    closing_timing: String(raw.closing_timing || '').trim() || defaults.closing_timing,
    timeline_slip: String(raw.timeline_slip || '').trim() || defaults.timeline_slip,
    lender_condition: String(raw.lender_condition || '').trim() || defaults.lender_condition,
  };
}

const fmtDollars = (v) => (Number.isFinite(+v) ? (+v < 0 ? '−$' : '$') + Math.round(Math.abs(+v)).toLocaleString('en-US') : '—');

const DOLLAR_TOKEN = '\\$\\s?\\d[\\d,]*(?:\\.\\d+)?(?:\\s*[kKmM])?(?:\\s*\\/\\s*(?:mo|yr|unit))?';
const DOLLAR_RANGE = `${DOLLAR_TOKEN}(?:\\s*(?:to|–|—|-)\\s*${DOLLAR_TOKEN})?`;
const DOLLAR_QUALIFIER = '(?:(?:likely|about|around|roughly|approx\\.?|approximately|up\\s+to|budget|cost)\\s*:?\\s*|~\\s*)?';
const DOLLAR_PARENS_RE = new RegExp(`\\(\\s*${DOLLAR_QUALIFIER}${DOLLAR_RANGE}\\s*\\)`, 'gi');
const DOLLAR_PHRASE_RE = new RegExp(`${DOLLAR_QUALIFIER}${DOLLAR_RANGE}`, 'gi');

export function stripHardcodedDollars(text) {
  const raw = String(text || '').trim();
  if (!raw || !raw.includes('$')) return raw;
  let cleaned = raw
    .replace(DOLLAR_PARENS_RE, '')
    .replace(DOLLAR_PHRASE_RE, '')
    .replace(/\(\s*[,;:\-–—\s]*\)/g, '')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/([,;:])\s*(?=[,.;:])/g, '')
    .replace(/^\s*[,;:\-–—]+\s*/, '')
    .replace(/\s*[,;:\-–—]+\s*$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!cleaned) return '';
  if (/^[a-z]/.test(cleaned) && !/^[a-z]/.test(raw)) {
    cleaned = cleaned[0].toUpperCase() + cleaned.slice(1);
  }
  return cleaned;
}

const NEAR_READY_UNIT_IDS = new Set(['5', '8', '1', '2']);

function classifyCostBucket(c = {}) {
  const g = String(c?.group || '').toLowerCase();
  const label = String(c?.label || '');
  if (g === 'security' || /(secur|lock|camera)/i.test(label)) return 'security';
  if (g === 'laundry' || /(laundry|washer|dryer)/i.test(label)) return 'laundry';
  if (g === 'eviction' || /(evict|writ|court)/i.test(label)) return 'eviction';
  if (['lease-up', 'leaseup', 'leasing'].includes(g) || /(lease[- ]?up|leasing|tenant placement|screening)/i.test(label)) return 'leaseUp';
  if (['diligence', 'permits', 'gas', 'safety'].includes(g) || /(gas|furnace|diligence|permit|zoning|registrat|title|code|violation)/i.test(label)) return 'paperwork';
  return 'building';
}

export function resolveStepBudgets(source, dealOrSlug = undefined) {
  if (!source || typeof source !== 'object') return null;
  const direct = source.stepBudgets || source.guide?.costSummary?.stepBudgets || source.costSummary?.stepBudgets;
  if (direct && typeof direct === 'object' && typeof direct.units === 'number') {
    const pos = (v) => Math.max(0, +v || 0);
    const units = pos(direct.units);
    const nearReadyUnits = pos(direct.nearReadyUnits);
    const biggerUnits = 'biggerUnits' in direct ? pos(direct.biggerUnits) : Math.max(0, units - nearReadyUnits);
    const security = pos(direct.security);
    const laundry = pos(direct.laundry);
    const paperwork = pos(direct.paperwork ?? direct.safetyRecords);
    const eviction = pos(direct.eviction);
    const building = pos(direct.building);
    const leaseUp = pos(direct.leaseUp);
    const contingency = pos(direct.contingency);
    const week1 = 'week1' in direct ? pos(direct.week1) : (security + nearReadyUnits + laundry + paperwork + eviction);
    const week2Onward = 'week2Onward' in direct ? pos(direct.week2Onward) : (biggerUnits + building);
    return {
      units,
      nearReadyUnits,
      biggerUnits,
      security,
      laundry,
      paperwork,
      safetyRecords: paperwork,
      eviction,
      building,
      leaseUp,
      week1,
      week2Onward,
      contingency,
      total: pos(direct.total),
    };
  }
  if (Array.isArray(source.units) || Array.isArray(source.costs)) {
    const unitRows = Array.isArray(source.units) ? source.units : [];
    const units = unitRows.reduce((s, u) => s + Math.max(0, +u?.rehab || 0), 0);
    const useLegacyNearReady = dealOrSlug === undefined ? true : isLegacyDeal(dealOrSlug);
    const nearReadyUnits = useLegacyNearReady
      ? unitRows
          .filter((u) => NEAR_READY_UNIT_IDS.has(String(u?.id || '').trim()))
          .reduce((s, u) => s + Math.max(0, +u?.rehab || 0), 0)
      : 0;
    const biggerUnits = Math.max(0, units - nearReadyUnits);
    const costs = Array.isArray(source.costs) ? source.costs : [];
    const buckets = { security: 0, laundry: 0, paperwork: 0, eviction: 0, building: 0, leaseUp: 0 };
    for (const c of costs) {
      const cost = Math.max(0, +c?.cost || 0);
      if (cost <= 0) continue;
      buckets[classifyCostBucket(c)] += cost;
    }
    const allCosts = costs.reduce((s, c) => s + Math.max(0, +c?.cost || 0), 0);
    const contingency = Math.max(0, +source.contingency || 0);
    const week1 = buckets.security + nearReadyUnits + buckets.laundry + buckets.paperwork + buckets.eviction;
    const week2Onward = biggerUnits + buckets.building;
    return {
      units,
      nearReadyUnits,
      biggerUnits,
      security: buckets.security,
      laundry: buckets.laundry,
      paperwork: buckets.paperwork,
      safetyRecords: buckets.paperwork,
      eviction: buckets.eviction,
      building: buckets.building,
      leaseUp: buckets.leaseUp,
      week1,
      week2Onward,
      contingency,
      total: units + allCosts + contingency,
    };
  }
  return null;
}

export function classifyExecutionStep(step = {}) {
  const title = String(step?.title || '');
  const body = `${String(step?.detail || '')} ${(Array.isArray(step?.items) ? step.items : []).join(' ')}`;
  const match = (text) => {
    if (/\b(secur\w*|cameras?|locks?|lighting|access control)\b/i.test(text)) return 'security';
    if (/\b(safety|records?|diligence|permits?|check the building|inspect\w*|zoning|registration)\b/i.test(text)) return 'safety_records';
    if (/\b(fix|rehab|repair|renovat\w*)\b.*\bunits?\b|\bunits?\b.*\b(fix|rehab|repair|renovat\w*)\b|\bfix[- ]?up\b|\brenovation\b|\brehab\b|\brepairs?\b|\bgetting the property ready\b/i.test(text)) return 'fix_units';
    return null;
  };
  return match(title) || match(body);
}

export function sanitizeLegacyPlanStep(step = {}, budgets = null, dealOrSlug = undefined) {
  if (dealOrSlug !== undefined && !isLegacyDeal(dealOrSlug)) return step;
  const key = String(step?.key || '').trim();
  const title = String(step?.title || '').trim();
  const detail = String(step?.detail || '').trim();
  const isLegacyStep2 = key === 'weeks2_3_empty_and_first'
    || /units?\s*3\s*(and|&)\s*9\s*empty/i.test(title)
    || /Unit\s*9\s*moves\s*out/i.test(detail);
  if (!isLegacyStep2) return step;
  const evictionAmt = Number.isFinite(+budgets?.eviction) && +budgets.eviction > 0 ? +budgets.eviction : 0;
  const nextDetail = evictionAmt > 0
    ? `First tenant moves in Week 2 (Week 3 hard deadline). Buyer handles possible evictions in Unit 3 and Unit 10 after closing — the existing ${fmtDollars(evictionAmt)} Week 1 eviction budget stays on Unit 3 as entered (not retargeted to Unit 10, and no second eviction budget is added; Unit 10 status is confirmed on site first). Unit 9 is not assumed occupied or required to move out — 9 of 10 or 10 of 10 units sit vacant, with Unit 9 only possibly rented (unknown).`
    : 'First tenant moves in Week 2 (Week 3 hard deadline). Buyer handles possible evictions in Unit 3 and Unit 10 after closing (Unit 10 status is confirmed on site first). Unit 9 is not assumed occupied or required to move out — 9 of 10 or 10 of 10 units sit vacant, with Unit 9 only possibly rented (unknown).';
  return {
    ...step,
    title: 'First tenant moves in; possible Unit 3 & Unit 10 evictions',
    detail: nextDetail,
  };
}

export function normalizeExecutionSteps(content = {}, planOrBudgets = null, dealOrSlug = undefined) {
  const budgets = resolveStepBudgets(planOrBudgets, dealOrSlug);
  if (Array.isArray(content?.execution_steps)) {
    const steps = content.execution_steps
      .map((step, i) => {
        const title = String(step?.title || '').trim();
        const week = String(step?.week || '').trim();
        const budgetKey = String(step?.budgetKey || '').trim();
        const rawDetail = String(step?.detail || '').trim();
        const rawItems = Array.isArray(step?.items) ? step.items : [];
        const isStructured = Boolean(week || budgetKey || rawItems.some((x) => x && typeof x === 'object'));

        if (isStructured) {
          const items = rawItems
            .map((item) => {
              if (item && typeof item === 'object') {
                const text = String(item.text || item.label || '').trim();
                const itemKey = String(item.budgetKey || '').trim();
                const rawAmt = itemKey && budgets ? budgets[itemKey] : null;
                const amount = Number.isFinite(rawAmt) && rawAmt > 0 ? rawAmt : null;
                const overlay = (Array.isArray(item.overlay) ? item.overlay : item.overlay ? String(item.overlay).split('\n') : [])
                  .map((line) => String(line || '').trim())
                  .filter(Boolean);
                const showZero = Boolean(item.showZero);
                const zeroText = String(item.zeroText || '').trim();
                return text
                  ? {
                      text,
                      budgetKey: itemKey || null,
                      amount,
                      overlay,
                      showZero,
                      zeroText,
                    }
                  : null;
              }
              const text = String(item || '').trim();
              return text ? { text, budgetKey: null, amount: null, overlay: [], showZero: false, zeroText: '' } : null;
            })
            .filter(Boolean);
          const rawAmount = budgetKey && budgets ? budgets[budgetKey] : null;
          const amount = Number.isFinite(rawAmount) && rawAmount > 0 ? rawAmount : null;
          const sanitized = sanitizeLegacyPlanStep({
            key: String(step?.key || `step-${i}`),
            week,
            title,
            detail: rawDetail,
            budgetKey: budgetKey || null,
            amount,
            items,
            structured: true,
          }, budgets, dealOrSlug);
          const hadContent = Boolean(sanitized.detail || items.length || week || amount);
          return {
            ...sanitized,
            _hadContent: hadContent,
          };
        }

        const stringItems = rawItems.map((x) => String(x || '').trim()).filter(Boolean);
        const cleanDetail = stripHardcodedDollars(rawDetail);
        const items = stringItems.map(stripHardcodedDollars).filter(Boolean);
        const category = classifyExecutionStep({ title, detail: rawDetail, items: stringItems });
        const planAmount = category === 'fix_units'
          ? budgets?.units
          : category === 'security'
            ? budgets?.security
            : category === 'safety_records'
              ? (budgets?.paperwork ?? budgets?.safetyRecords)
              : null;
        const detail = Number.isFinite(planAmount) && planAmount > 0
          ? (cleanDetail ? `${fmtDollars(planAmount)}. ${cleanDetail}` : fmtDollars(planAmount))
          : cleanDetail;
        const hadContent = Boolean(rawDetail || stringItems.length);
        return {
          key: `step-${i}`,
          week: '',
          title,
          detail,
          budgetKey: null,
          amount: null,
          items,
          structured: false,
          _hadContent: hadContent,
        };
      })
      .filter((step) => step.title && (step.detail || step.items.length || step._hadContent))
      .map(({ _hadContent, ...step }) => step);
    if (steps.length) return steps;
  }
  const raw = content?.execution && typeof content.execution === 'object' ? content.execution : {};
  const defaultSteps = isLegacyDeal(dealOrSlug) ? DEFAULT_EXECUTION_PLAN : NEUTRAL_EXECUTION_PLAN;
  return defaultSteps.map((step) => ({
    ...step,
    week: '',
    budgetKey: null,
    amount: null,
    structured: false,
    detail: stripHardcodedDollars(String(raw[step.key] || '').trim()) || step.detail,
    items: [],
  }));
}

export function validProofItems(content = {}) {
  if (!Array.isArray(content?.execution_proof)) return [];
  return content.execution_proof
    .map((item) => ({
      title: String(item?.title || '').trim(),
      detail: String(item?.detail || '').trim(),
    }))
    .filter((item) => item.title || item.detail);
}

export function normalizeProtections(content = {}) {
  if (!Array.isArray(content?.protections)) return [];
  return content.protections.map((item) => String(item ?? '').trim()).filter(Boolean);
}

export function SellerProtectionsCard({ content, defaultOpen = false, role = 'seller' }) {
  const [open, setOpen] = useState(Boolean(defaultOpen));
  const v = voiceForRole(role);
  const items = normalizeProtections(content);
  if (items.length === 0) return null;
  return (
    <Card>
      <button
        type="button"
        aria-expanded={open}
        data-protections-group="seller"
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-[44px] w-full items-center justify-between gap-3 text-left"
      >
        <span className="flex items-center gap-2 font-display text-lg font-semibold text-ink">
          <span aria-hidden="true" className="text-xs text-ink-soft">{open ? '▴' : '▾'}</span>
          <span>{v.sellerProtections}</span>
        </span>
        <span className="text-xs font-medium text-ink-soft">{items.length} items</span>
      </button>
      {open && (
        <ul aria-label={v.sellerProtections} className="mt-3 space-y-2.5 border-t border-line pt-3 text-sm leading-relaxed text-ink">
          {items.map((item, idx) => (
            <li key={idx} className="flex items-start gap-2.5">
              <span aria-hidden="true" className="mt-[0.65em] h-1.5 w-1.5 shrink-0 rounded-full bg-ink" />
              <span><GlossaryText text={translateSellerCopy(item, role)} /></span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export const coveredWord = (c) => (c === 'yes' ? 'Yes' : c === 'partly' ? 'Partly' : c === 'no' ? 'No' : c);

// Single plain-English offer card shown to the seller. Never renders multiple options.
// Saved seller summaries retain their original value strings. Format those here
// so existing offers gain the hierarchy without rewriting shared deal records.
export function offerTermDisplay(value) {
  const text = String(value || '').trim();
  const rate = text.match(/^Purchase (\d+(?:\.\d+)?)%? · Renovation (\d+(?:\.\d+)?)%$/);
  if (rate) return { primary: `${rate[1]}% / ${rate[2]}%`, detail: `Purchase ${rate[1]}% · Renovation ${rate[2]}%` };
  const amount = text.match(/^(\$[\d,.]+(?:\/mo)?)(?: · | (when ))(.+)$/i);
  if (amount) return { primary: amount[1], detail: `${amount[2] ? 'When ' : ''}${amount[3]}`.replace(/(\d+)-year/g, '$1‑year') };
  return { primary: text, detail: '' };
}

export function LeadOfferCard({ deal, content, summary, preview, onAsk, sellerOnly = false, coveredLabel, role }) {
  const activeRole = role || (sellerOnly ? 'seller' : 'realtor');
  const v = voiceForRole(activeRole);
  const effectiveCoveredLabel = coveredLabel || v.sellerCostsCovered('wrap');
  const legacy = isLegacyDeal(deal);
  const lead = normalizeLeadOffer(content, deal);
  const parcelsValue = lead.parcels || String(deal?.parcels || '').trim() || (legacy ? `Both parcels: ${CHARLOTTE_PARCELS}` : '');
  const [asking, setAsking] = useState(false);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState('');

  const hasSellerTable = Boolean(summary && Array.isArray(summary.sellerTable) && summary.sellerTable.length > 0);
  const hasSummary = Boolean(summary && Array.isArray(summary.terms) && summary.terms.length > 0);
  const firstCoveredUnits = hasSellerTable ? (summary.sellerTable.find((r) => r.covered === 'yes')?.units ?? null) : null;
  // Seller financing rows also show the note payment and the building bills.
  const hasCosts = hasSellerTable && summary.sellerTable.some((r) => Number.isFinite(+r.note) && r.note !== null && r.note !== undefined);
  const billsFromRent = Boolean(summary?.billsFromRent);
  const rows = hasSummary
    ? summary.terms.map((t) => ({
        label: translateSellerCopy(String(t?.label || '').trim(), activeRole),
        value: translateSellerCopy(String(t?.value || '').trim(), activeRole),
        ...offerTermDisplay(translateSellerCopy(String(t?.value || '').trim(), activeRole)),
        overlay: t?.overlay
          ? (Array.isArray(t.overlay) ? t.overlay : String(t.overlay).split('\n').filter(Boolean)).map((line) => translateSellerCopy(line, activeRole))
          : [],
      })).filter((t) => t.label || t.value)
    : [
        ...(parcelsValue ? [{ label: 'Parcels included', value: parcelsValue, overlay: [] }] : []),
        { label: 'Purchase price', value: lead.price || 'To be agreed upfront in writing', overlay: [] },
        { label: 'What the buyer takes on', value: lead.buyer_takes_on, overlay: [] },
        { label: v.whatSellerContributes, value: lead.seller_contributes_receives, overlay: [] },
        { label: 'Where payments come from', value: lead.payment_source, overlay: [] },
        { label: 'When the purchase happens', value: lead.closing_timing, overlay: [] },
        { label: 'If the timeline slips', value: lead.timeline_slip, overlay: [] },
        { label: 'Lender clearance condition', value: lead.lender_condition, overlay: [] },
      ];
  const gridCols = rows.length === 6 || (rows.length % 3 === 0 && rows.length % 4 !== 0) ? 'sm:grid-cols-3' : 'sm:grid-cols-4';

  const cleanTitle = (hasSummary || hasSellerTable) && summary?.title
    ? String(summary.title).replace(/^(Option\s+)?[A-Z]\s*:\s*/i, '').trim()
    : '';

  const sendQuestion = async (e) => {
    e.preventDefault();
    if (!onAsk || !question.trim() || preview || busy) return;
    setBusy(true);
    try {
      const err = await onAsk(question.trim());
      setSent(err ? 'Could not send. Please try again.' : 'Sent. You’ll see our answer in Messages below.');
      if (!err) {
        setQuestion('');
        setAsking(false);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="border-2 border-ink !p-3 sm:!p-4">
      <CardTitle center={sellerOnly}>{cleanTitle ? `The offer: ${cleanTitle}` : 'The offer'}</CardTitle>
      {hasSellerTable ? (
        <div className="space-y-3">
          {hasSummary && rows.length > 0 && (
            <dl data-offer-terms className={`grid grid-cols-2 gap-2 sm:gap-3 ${gridCols}`}>
              {rows.map((row) => (
                <div key={row.label} className="rounded-xl border border-line bg-paper/80 p-3.5 text-left sm:p-4">
                  <dt className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft"><GlossaryText text={row.label} /></dt>
                  <dd className="mt-1.5 text-ink">
                    {row.overlay.length > 0 && OverlayTrigger
                      ? <OverlayTrigger className="block w-full text-left" lines={row.overlay}>
                          <span className="block font-display text-lg font-bold leading-tight tabular-nums sm:text-xl">{row.primary}</span>
                          {row.detail && <span className="mt-0.5 block text-xs leading-snug text-ink-soft [text-wrap:pretty]">{row.detail.replace(/(\d+)-year/g, '$1‑year')}</span>}
                        </OverlayTrigger>
                      : <><span className="block font-display text-lg font-bold leading-tight tabular-nums sm:text-xl"><GlossaryText text={row.primary} /></span>{row.detail && <span className="mt-0.5 block text-xs leading-snug text-ink-soft">{row.detail}</span>}</>}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          <div className="overflow-x-auto rounded-2xl border border-line bg-white" tabIndex={0} role="region" aria-label="Units rented">
            <table className="w-full border-collapse text-center text-xs tabular-nums sm:text-sm">
              <thead className="bg-ink text-[11px] text-white sm:text-xs">
                <tr>
                  <th scope="col" className="pl-3.5 pr-2 py-2 text-left sm:py-2.5" aria-label="Units rented">Units</th>
                  <th scope="col" className="px-1.5 py-2 text-center sm:px-3 sm:py-2.5">Rent in</th>
                  {hasCosts && <th scope="col" className="px-1.5 py-2 text-center sm:px-3 sm:py-2.5">{v.paidToSeller}</th>}
                  {hasCosts && (
                    <th scope="col" className="px-1.5 py-2 text-center sm:px-3 sm:py-2.5">
                      {billsFromRent
                        ? (OverlayTrigger
                            ? <OverlayTrigger className="text-white" lines={[translateSellerCopy('Any unpaid property tax, insurance, water, trash, or monthly note payments while units fill are added to your final payoff — you never pay out of pocket.', activeRole)]}>Added to payoff</OverlayTrigger>
                            : 'Added to payoff')
                        : 'Buyer pays bills'}
                    </th>
                  )}
                  <th scope="col" className="pl-2 pr-3.5 py-2 text-center sm:py-2.5">{effectiveCoveredLabel}</th>
                </tr>
              </thead>
              <tbody>
                {summary.sellerTable.map((row) => {
                  const isFirstYes = firstCoveredUnits !== null && row.units === firstCoveredUnits;
                  return (
                    <tr key={row.units} className={`border-t border-line ${isFirstYes ? 'bg-emerald-50 font-semibold' : 'odd:bg-paper/80 even:bg-white'}`}>
                      <th scope="row" className="pl-3.5 pr-2 py-2 text-left">{row.units}</th>
                      <td className="px-1.5 py-2 text-center sm:px-3">{fmtDollars(row.rentIn)}</td>
                      {hasCosts && <td className="px-1.5 py-2 text-center sm:px-3">{row.noteWaits > 0 && OverlayTrigger ? <OverlayTrigger lines={[`Paid from rent: ${fmtDollars(row.note)}/mo`, `${fmtDollars(row.noteWaits)}/mo ${v.addedToSellerPayoff}`]}>{fmtDollars(row.note)}</OverlayTrigger> : fmtDollars(row.note)}</td>}
                      {hasCosts && (
                        <td className="px-1.5 py-2 text-center sm:px-3">
                          {Array.isArray(row.billsLines) && row.billsLines.length > 0 && OverlayTrigger
                            ? <OverlayTrigger lines={row.billsLines.map((line) => translateSellerCopy(line, activeRole))}>{fmtDollars(row.bills)}</OverlayTrigger>
                            : fmtDollars(row.bills)}
                        </td>
                      )}
                      <td className={`pl-2 pr-3.5 py-2 text-center ${row.covered === 'yes' ? 'text-good font-semibold' : row.covered === 'partly' ? 'text-amber-800' : 'text-ink-soft'}`}>
                        {coveredWord(row.covered)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {summary.refiLine && (
            <div className="rounded-2xl bg-paper p-3 text-center text-sm font-medium text-ink">
              <GlossaryText text={translateSellerCopy(summary.refiLine, activeRole)} />
            </div>
          )}
        </div>
      ) : sellerOnly && !hasSummary ? null : (
        <dl className="divide-y divide-line">
          {rows.map((row) => (
            <div key={row.label} className="grid gap-1 py-3 first:pt-0 last:pb-0 sm:grid-cols-[220px_1fr] sm:gap-4">
              <dt className="text-sm font-semibold text-ink"><GlossaryText text={row.label} /></dt>
              <dd className="text-sm leading-relaxed text-ink">
                {row.overlay.length > 0 && OverlayTrigger
                  ? <OverlayTrigger lines={row.overlay}>{row.value}</OverlayTrigger>
                  : <GlossaryText text={row.value} />}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {onAsk && (
        <div className="mt-5 space-y-3 border-t border-line pt-4">
          <div className="flex flex-wrap gap-2">
            <Button type="button" kind="secondary" disabled={preview} onClick={() => setAsking((o) => !o)}>
              {asking ? 'Close question' : 'Ask a question about this offer'}
            </Button>
          </div>
          {asking && (
            <form onSubmit={sendQuestion} className="space-y-2">
              <textarea
                rows={3}
                maxLength={4000}
                aria-label={v.sellerLoanQuestionAria}
                placeholder="Ask anything about how this offer works…"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm outline-none focus:border-ink"
              />
              <Button type="submit" disabled={busy || !question.trim()}>
                {busy ? 'Sending…' : 'Send question'}
              </Button>
            </form>
          )}
          {sent && <p role="status" className="text-sm text-ink">{sent}</p>}
        </div>
      )}
    </Card>
  );
}

export function resolveLaundryItems(source) {
  if (!source || typeof source !== 'object') return [];
  const raw = source.laundryItems
    || source.costSummary?.laundryItems
    || source.guide?.costSummary?.laundryItems
    || source.stepBudgets?.laundryItems;
  if (Array.isArray(raw) && raw.length > 0) {
    return raw
      .map((item) => ({
        label: String(item?.label || item?.title || '').trim(),
        cost: Math.max(0, +(item?.cost ?? item?.amount ?? 0) || 0),
        source: String(item?.source || '').trim(),
      }))
      .filter((item) => item.label && item.cost > 0);
  }
  if (Array.isArray(source.costs)) {
    return source.costs
      .filter((c) => classifyCostBucket(c) === 'laundry' && +c?.cost > 0)
      .map((c) => ({
        label: String(c?.label || '').trim(),
        cost: Math.max(0, +c?.cost || 0),
        source: String(c?.source || '').trim(),
      }))
      .filter((item) => item.label && item.cost > 0);
  }
  return [];
}

export function resolvePaperworkItems(source) {
  if (!source || typeof source !== 'object') return [];
  const raw = source.paperworkItems
    || source.costSummary?.paperworkItems
    || source.guide?.costSummary?.paperworkItems
    || source.stepBudgets?.paperworkItems;
  if (Array.isArray(raw) && raw.length > 0) {
    return raw
      .map((item) => ({
        label: String(item?.label || item?.title || '').trim(),
        cost: Math.max(0, +(item?.cost ?? item?.amount ?? 0) || 0),
        source: String(item?.source || '').trim(),
      }))
      .filter((item) => item.label && item.cost > 0);
  }
  if (Array.isArray(source.costs)) {
    return source.costs
      .filter((c) => classifyCostBucket(c) === 'paperwork' && +c?.cost > 0)
      .map((c) => ({
        label: String(c?.label || '').trim(),
        cost: Math.max(0, +c?.cost || 0),
        source: String(c?.source || '').trim(),
      }))
      .filter((item) => item.label && item.cost > 0);
  }
  return [];
}

// "The plan" right below the offer; verified proof renders ONLY when owner-approved entries exist.
export function ExecutionPlanCard({ deal, content, summary, sellerOnly = false, lenderMode = false, cleanBuyout = false, plan = null, stepBudgets = null, role }) {
  const activeRole = role || (sellerOnly ? 'seller' : 'realtor');
  const [openSteps, setOpenSteps] = useState({});
  const [openLaundry, setOpenLaundry] = useState({});
  const [openPaperwork, setOpenPaperwork] = useState({});
  const hasContentSteps = Array.isArray(content?.execution_steps) && content.execution_steps.length > 0;
  const hasSummarySteps = Boolean(summary && Array.isArray(summary.steps) && summary.steps.length > 0);
  if (sellerOnly && !hasContentSteps && !hasSummarySteps) return null;
  const budgetSource = stepBudgets || plan || summary;
  const budgets = resolveStepBudgets(budgetSource, deal);
  const laundryItems = resolveLaundryItems(summary).length
    ? resolveLaundryItems(summary)
    : resolveLaundryItems(plan).length
      ? resolveLaundryItems(plan)
      : resolveLaundryItems(stepBudgets);
  const paperworkItems = resolvePaperworkItems(summary).length
    ? resolvePaperworkItems(summary)
    : resolvePaperworkItems(plan).length
      ? resolvePaperworkItems(plan)
      : resolvePaperworkItems(stepBudgets);
  const toLines = (v) => (Array.isArray(v) ? v : v ? String(v).split('\n') : []).map((x) => String(x || '').trim()).filter(Boolean);
  const rawSteps = hasContentSteps
    ? normalizeExecutionSteps(content, budgetSource, deal).map((s) => ({
        ...s,
        title: translateSellerCopy(s.title, activeRole),
        detail: translateSellerCopy(s.detail, activeRole),
        overlay: [],
      }))
    : hasSummarySteps
      ? summary.steps.map((s, i) => {
          const sanitized = sanitizeLegacyPlanStep({
            key: String(s?.key || `sum-${i}`),
            week: String(s?.week || '').trim(),
            title: String(s?.title || '').trim(),
            detail: String(s?.detail || '').trim(),
          }, budgets, deal);
          return {
            key: sanitized.key,
            week: sanitized.week,
            title: translateSellerCopy(sanitized.title, activeRole),
            detail: translateSellerCopy(sanitized.detail, activeRole),
            amount: Number.isFinite(+s?.amount) && +s.amount > 0 ? +s.amount : null,
            overlay: toLines(s?.overlay).map((line) => translateSellerCopy(line, activeRole)),
            items: [],
            structured: false,
          };
        }).filter((s) => s.title)
      : normalizeExecutionSteps(content, budgetSource, deal).map((s) => ({
          ...s,
          title: translateSellerCopy(s.title, activeRole),
          detail: translateSellerCopy(s.detail, activeRole),
          overlay: [],
        }));
  const steps = cleanBuyout
    ? rawSteps.filter((s) => s.key !== 'within_1_year_payoff' && !/paid back in full|seller note|second seller note/i.test(`${s.title} ${s.detail}`))
    : lenderMode
      ? rawSteps.map((s) => (s.key === 'within_1_year_payoff'
          ? { ...s, week: 'Within the 1-year term', title: 'Paid off in full by refinance.' }
          : s))
      : rawSteps;
  const proof = validProofItems(content);
  const showPlanTotals = Boolean(hasContentSteps && budgets && budgets.total > 0);
  const toggleStep = (k) => setOpenSteps((prev) => ({ ...prev, [k]: !prev[k] }));
  const toggleLaundry = (k) => setOpenLaundry((prev) => ({ ...prev, [k]: !prev[k] }));
  const togglePaperwork = (k) => setOpenPaperwork((prev) => ({ ...prev, [k]: !prev[k] }));
  return (
    <Card>
      <CardTitle center={sellerOnly}>The plan</CardTitle>
      <ol className="space-y-3.5">
        {steps.map((s, i) => {
          const hasItems = s.items.length > 0;
          const isStepOpen = Boolean(openSteps[s.key]);
          const isLaundryOpen = Boolean(openLaundry[s.key]);
          const isPaperworkOpen = Boolean(openPaperwork[s.key]);
          const renoWeek2Note = (/week\s*2/i.test(s.week) || /renovat/i.test(s.title)) && !(s.amount > 0) && budgets && (budgets.eviction + budgets.units) > 0
            ? `Uses the ${fmtDollars(budgets.eviction + budgets.units)} eviction (${fmtDollars(budgets.eviction)}) & unit renovation (${fmtDollars(budgets.units)}) budget.`
            : '';
          const hasDetail = Boolean(s.detail || renoWeek2Note);
          const canExpand = hasItems || (s.structured && hasDetail);
          const costBadge = s.amount > 0 ? `Cost: ${fmtDollars(s.amount)}` : '';
          return (
            <li key={s.key} className="flex gap-3">
              <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-ink text-xs font-semibold text-white">
                {i + 1}
              </span>
              <div className="min-w-0 flex-1">
                {canExpand ? (
                  <button
                    type="button"
                    aria-expanded={isStepOpen}
                    data-plan-step={s.key}
                    onClick={() => toggleStep(s.key)}
                    className="-mx-1.5 w-[calc(100%+0.75rem)] min-h-[44px] rounded-xl px-1.5 py-0.5 text-left transition hover:bg-paper/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink"
                  >
                    {(s.week || s.amount > 0) && (
                      <div className="mb-0.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                        {s.week ? <span className="text-xs font-semibold uppercase tracking-wide text-ink-soft">{s.week}</span> : <span />}
                        {costBadge && <span className="text-sm font-semibold tabular-nums text-ink">{costBadge}</span>}
                      </div>
                    )}
                    <div className="flex items-baseline justify-between gap-2">
                      <h3 className="text-base font-semibold leading-snug text-ink">{s.title}</h3>
                      <span aria-hidden="true" className="shrink-0 text-xs text-ink-soft">{isStepOpen ? '▴' : '▾'}</span>
                    </div>
                  </button>
                ) : (
                  <>
                    {(s.week || s.amount > 0) && (
                      <div className="mb-0.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                        {s.week ? <span className="text-xs font-semibold uppercase tracking-wide text-ink-soft">{s.week}</span> : <span />}
                        {costBadge && <span className="text-sm font-semibold tabular-nums text-ink">{costBadge}</span>}
                      </div>
                    )}
                    <h3 className="text-base font-semibold leading-snug text-ink">{s.title}</h3>
                  </>
                )}
                {hasDetail && (!s.structured || isStepOpen) && (
                  <div className={s.structured ? 'mt-1.5 rounded-xl bg-paper px-3 py-2 text-sm leading-relaxed text-ink' : 'mt-0.5 text-sm leading-relaxed text-ink'}>
                    {s.overlay.length > 0 && OverlayTrigger
                      ? <OverlayTrigger lines={s.overlay}>{s.detail}</OverlayTrigger>
                      : s.detail}
                    {renoWeek2Note ? `${s.detail ? ' ' : ''}${renoWeek2Note}` : ''}
                  </div>
                )}
                {hasItems && isStepOpen && (
                  s.structured || s.items.some((item) => item && typeof item === 'object') ? (
                    <ul className="mt-2 space-y-1.5 text-sm leading-relaxed text-ink">
                      {s.items.map((item, j) => {
                        const text = typeof item === 'object' ? item.text : item;
                        const itemKey = typeof item === 'object' ? item.budgetKey : null;
                        const amt = typeof item === 'object' && Number.isFinite(item.amount) && item.amount > 0 ? item.amount : null;
                        const itemCostLabel = amt !== null
                          ? (itemKey === 'leaseUp' ? `Lease-up cost: ${fmtDollars(amt)}` : fmtDollars(amt))
                          : '';
                        const itemOverlay = typeof item === 'object' && Array.isArray(item.overlay) ? item.overlay : [];
                        const zeroText = typeof item === 'object' && item.zeroText ? item.zeroText : '';
                        const showLaundryLines = itemKey === 'laundry' && laundryItems.length > 0;
                        const showPaperworkLines = itemKey === 'paperwork' && paperworkItems.length > 0;
                        const isExpandable = showLaundryLines || showPaperworkLines;
                        const isExpanded = showLaundryLines ? isLaundryOpen : isPaperworkOpen;
                        const nestedItems = showLaundryLines ? laundryItems : paperworkItems;
                        const toggleNested = () => (showLaundryLines ? toggleLaundry(s.key) : togglePaperwork(s.key));
                        return (
                          <li key={j} className="rounded-xl bg-paper px-3 py-2">
                            {isExpandable ? (
                              <button
                                type="button"
                                aria-expanded={isExpanded}
                                {...(showLaundryLines ? { 'data-plan-laundry': s.key } : {})}
                                {...(showPaperworkLines ? { 'data-plan-paperwork': s.key } : {})}
                                onClick={toggleNested}
                                className="flex min-h-[40px] w-full items-baseline justify-between gap-x-3 gap-y-0.5 text-left"
                              >
                                <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
                                  <span aria-hidden="true" className="shrink-0 text-xs text-ink-soft">{isExpanded ? '▴' : '▾'}</span>
                                  <span className="min-w-0 flex-1">{text}</span>
                                </span>
                                {amt !== null && <span className="shrink-0 font-semibold tabular-nums text-ink">{itemCostLabel}</span>}
                              </button>
                            ) : (
                              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                                <span className="min-w-0 flex-1">
                                  {itemOverlay.length > 0 && OverlayTrigger
                                    ? <OverlayTrigger lines={itemOverlay}>{text}</OverlayTrigger>
                                    : text}
                                </span>
                                {amt !== null ? (
                                  <span className="shrink-0 font-semibold tabular-nums text-ink">{itemCostLabel}</span>
                                ) : zeroText ? (
                                  itemOverlay.length > 0 && OverlayTrigger
                                    ? <OverlayTrigger lines={itemOverlay} className="shrink-0 font-semibold tabular-nums text-ink">{zeroText}</OverlayTrigger>
                                    : <span className="shrink-0 font-semibold tabular-nums text-ink">{zeroText}</span>
                                ) : null}
                              </div>
                            )}
                            {isExpandable && isExpanded && (
                              <ul className="mt-2 space-y-1 border-t border-line/70 pt-2 text-xs leading-snug text-ink-soft">
                                {nestedItems.map((li, k) => (
                                  <li key={k} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                                    <span className="min-w-0 flex-1">
                                      {li.source && OverlayTrigger
                                        ? <OverlayTrigger lines={[li.source]} className="text-ink-soft">{li.label}</OverlayTrigger>
                                        : li.label}
                                    </span>
                                    <span className="shrink-0 font-semibold tabular-nums text-ink">{fmtDollars(li.cost)}</span>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <ul className="mt-1 list-disc space-y-1 pl-5 text-sm leading-relaxed text-ink">
                      {s.items.map((item, j) => (
                        <li key={j}>{item}</li>
                      ))}
                    </ul>
                  )
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {showPlanTotals && (
        <dl className="mt-5 space-y-2 border-t border-line pt-4 text-sm tabular-nums">
          {budgets.contingency > 0 && (
            <div className="flex items-baseline justify-between gap-4">
              <dt className="text-ink-soft">Contingency (only if used)</dt>
              <dd className="font-semibold text-ink">{fmtDollars(budgets.contingency)}</dd>
            </div>
          )}
          <div className="flex items-baseline justify-between gap-4 border-t border-line pt-2.5">
            <dt className="font-display text-base font-semibold text-ink">Total</dt>
            <dd className="font-display text-xl font-semibold text-ink">{fmtDollars(budgets.total)}</dd>
          </div>
        </dl>
      )}
      {proof.length > 0 && (
        <div className="mt-5 border-t border-line pt-4">
          <h3 className="mb-3 font-display text-lg font-semibold">Verified track record</h3>
          <ul className="grid gap-3 sm:grid-cols-2">
            {proof.map((item, idx) => (
              <li key={idx} className="rounded-2xl border border-line bg-white p-3.5">
                {item.title
                  ? <div className="text-sm font-semibold text-ink"><OverlayTrigger lines={[item.detail]}>{item.title}</OverlayTrigger></div>
                  : item.detail && <div className="text-sm text-ink">{item.detail}</div>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}
