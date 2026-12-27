import { buyerName } from '../lib/people.js';
import { DictatedField } from '../components/Dictation.jsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/supabase.js';
import { useDealModel } from '../lib/useDealModel.js';
import { SendWhatIf } from '../components/Switches.jsx';
import OperatingBreakdown from '../components/OperatingBreakdown.jsx';
import CostSummary from '../components/CostSummary.jsx';
import UnitsRentedGuide, { isUnitsGuide } from '../components/UnitsRentedGuide.jsx';
import { ExecutionPlanCard } from '../components/LeadOfferCard.jsx';
import OwnerNumbersPanel from '../components/OwnerNumbersPanel.jsx';
import { BASE_DEFAULTS, BASE_FIELDS, DEFAULT_LAUNDRY, KNOWN_BASE, STRUCTURES, buildLeadStory, applyGuideRefi, sharedRefiStory, evaluate, grade, money, normalizeLaundry, pct, resolveHoldMonths, syncOpexOverride, validateFieldValue, valueSummary } from '../lib/dealmath.js';
import { Card, Button, Badge, Empty, InfoTip, OverlayTrigger, GlossaryText as _GlossaryText } from '../components/Shell.jsx';
import SharedPlanCards from '../components/SharedPlanCards.jsx';
import DealSnapshotCard from '../components/DealSnapshotCard.jsx';
import { buildSharedPlanCompare } from '../lib/sharedOfferCompare.js';

const GlossaryText = _GlossaryText || (({ text }) => text ?? null);
import { plain } from '../lib/plain.js';
import { breakEvenCount } from '../lib/occupancy.js';
import { SITE_KIND, canAccessDealPlan } from '../lib/site.js';

// Value by comps uses the owner's picks (the deal's chosen comps); every comp counts until the owner picks.
function pickChosenComps(comps, picks) {
  const ids = new Set((Array.isArray(picks) ? picks : []).filter((x) => x?.picker_role === 'owner').map((x) => x.comp_id));
  return ids.size ? comps.filter((c) => ids.has(c.id)) : comps;
}


// Owner-only dynamic import so public and seller builds never bundle dealplan or deal_plan data.
const loadPlanLib =
  import.meta.env.VITE_SITE_KIND === 'public' || import.meta.env.VITE_SITE_KIND === 'seller'
    ? null
    : () => import('../lib/dealplan.js');
const loadLenderLib =
  import.meta.env.VITE_SITE_KIND === 'public' || import.meta.env.VITE_SITE_KIND === 'seller'
    ? null
    : () => import('../lib/lenderModel.js');
const loadCompareLib =
  import.meta.env.VITE_SITE_KIND === 'public' || import.meta.env.VITE_SITE_KIND === 'seller'
    ? null
    : () => import('../lib/offerCompare.js');

const stepFor = (unit, label) => (unit === '%' ? 0.25 : unit === 'x' ? 0.05 : unit === 'n' ? 1 : /\/ mo/.test(label) ? 25 : 1000);

function NumberRow({ field, label, unit, value, onChange, changed, locked, step: stepProp, inputId, min, max }) {
  const [err, setErr] = useState('');
  const v = value ?? '';
  const [draft, setDraft] = useState(() => (v === '' ? '' : String(v)));

  useEffect(() => {
    setDraft(v === '' ? '' : String(v));
  }, [v]);

  if (unit === 'bool') {
    const checked = Boolean(value);
    if (locked) {
      return (
        <div className="flex items-center justify-between gap-3 py-1.5">
          <span className="text-sm text-ink-soft">{label}</span>
          <span className="text-sm font-medium">{checked ? 'On' : 'Off'}</span>
        </div>
      );
    }
    return (
      <label className="flex min-h-[40px] cursor-pointer items-center justify-between gap-3 py-2">
        <span className={`text-sm ${changed ? 'font-medium text-ink' : 'text-ink-soft'}`}>{label}</span>
        <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-5 w-5 rounded border-line accent-ink" />
      </label>
    );
  }
  const step = stepProp ?? stepFor(unit, label);
  if (locked) {
    const shown = unit === '$' ? money(+v) : unit === '%' ? `${v}%` : unit === 'x' ? `${v}x` : v;
    return (
      <div className="flex items-center justify-between gap-3 py-1.5">
        <span className="text-sm text-ink-soft">{label}</span>
        <span className="flex items-center gap-2 text-sm font-medium" title={`From the property's records. Only ${buyerName()} can change it.`}>{shown}<span className="rounded-full bg-warm-soft px-2 py-0.5 text-[10px] uppercase tracking-wider text-ink-soft">Locked</span></span>
      </div>
    );
  }
  const applyVal = (next, rawStr = null) => {
    if (rawStr !== null) setDraft(rawStr);
    if (next === '') {
      setErr('');
      return;
    }
    const check = typeof validateFieldValue === 'function' ? validateFieldValue(field, next) : { valid: Number.isFinite(+next), value: +next, reason: 'Enter a valid number.' };
    if (!check.valid) {
      setErr(check.reason);
      return;
    }
    if (min !== undefined && check.value < min) {
      setErr(`${label} must be at least ${min}.`);
      return;
    }
    if (max !== undefined && check.value > max) {
      setErr(`${label} must be at most ${max}.`);
      return;
    }
    setErr('');
    if (rawStr === null) setDraft(String(check.value));
    onChange(check.value);
  };
  const bump = (d) => {
    const next = Math.round((+v + d * step) * 100) / 100;
    const clamped = min !== undefined ? Math.max(min, max !== undefined ? Math.min(max, next) : next) : (max !== undefined ? Math.min(max, next) : next);
    applyVal(clamped);
  };
  const handleBlur = () => {
    const n = +draft;
    const invalid = draft === '' || !Number.isFinite(n) || (min !== undefined && n < min) || (max !== undefined && n > max);
    if (invalid) {
      setDraft(v === '' ? '' : String(v));
      setErr('');
    }
  };
  return (
    <div className="py-1.5">
      <label className="flex min-h-[40px] items-center justify-between gap-2">
        <span className={`text-sm ${changed ? 'font-medium text-ink' : 'text-ink-soft'}`}>{label}</span>
        <span className="flex shrink-0 items-center gap-1">
          <button type="button" onClick={() => bump(-1)} className="h-10 w-10 rounded-lg border border-line text-ink-soft hover:bg-warm-soft">−</button>
          <span className="relative">
            {unit === '$' && <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-xs text-ink-soft">$</span>}
            <input id={inputId} type="number" inputMode={unit === 'n' ? 'numeric' : 'decimal'} min={min} max={max} value={draft} step={step}
              onChange={(e) => {
                const raw = e.target.value;
                applyVal(raw === '' ? '' : +raw, raw);
              }}
              onBlur={handleBlur}
              className={`h-10 w-24 rounded-lg border border-line bg-white text-right text-sm outline-none focus:border-ink sm:w-28 ${unit === '$' ? 'pl-5 pr-2' : 'px-2'}`} />
          </span>
          <span className="w-4 text-xs text-ink-soft">{unit === '%' ? '%' : unit === 'x' ? 'x' : ''}</span>
          <button type="button" onClick={() => bump(1)} className="h-10 w-10 rounded-lg border border-line text-ink-soft hover:bg-warm-soft">+</button>
        </span>
      </label>
      {err && <div role="alert" className="mt-1 text-right text-xs text-red-700">{err}</div>}
    </div>
  );
}

function Metric({ label, value, tone, overlay }) {
  return (
    <div className="rounded-2xl border border-line bg-white p-4">
      <p className="text-xs uppercase tracking-wider text-ink-soft"><GlossaryText text={label} /></p>
      <div className="mt-1 font-display text-2xl font-semibold">
        <OverlayTrigger lines={overlay}>{value}</OverlayTrigger>
      </div>
      {tone && tone !== 'none' && (
        <div className="mt-1"><Badge tone={tone}>{{ pass: 'Passes', close: 'Close', fail: 'Fails' }[tone]}</Badge></div>
      )}
    </div>
  );
}

export function Results({ r, role = 'owner' }) {
  const fmt = (v, u) => (u === '$' ? money(v) : u === '$/mo' ? (v === null ? 'Needs their loan payment' : money(v) + '/mo') : u === 'mo' ? (Number.isFinite(v) ? `${Math.ceil(v)} months` : 'Never at this credit') : v);
  const keepLabel = r.keepMonthly < 0 ? 'Short each month' : 'Left over each month after every bill';
  const keepValue = r.keepMonthly < 0 ? `${money(-r.keepMonthly)}/mo` : `${money(r.keepMonthly)}/mo`;
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Metric label={keepLabel} value={keepValue} tone={grade('keep', r.keepMonthly)}
          overlay={[r.operating.b.units ? `${money(r.keepMonthly / r.operating.b.units)} per unit/mo across ${r.operating.b.units} units.` : null]} />
        {role === 'owner' && (
          <Metric label="Seller gets / mo" value={r.sellerMonthly === null ? 'At closing' : money(r.sellerMonthly)}
            overlay={[r.sellerMonthly === null ? 'Paid in full at closing.' : r.sellerNet !== null ? `${money(r.sellerNet)} after their own loan payment.` : 'Before their own loan payment.']} />
        )}
        <Metric label="Rent covers the payment" value={Number.isFinite(r.dscr) ? r.dscr.toFixed(2) + 'x' : 'No payment'} tone={grade('dscr', r.dscr)}
          overlay={['Target 1.20x or more.']} />
        <Metric label="Yearly return on cash in" value={r.cashOnCash === null ? 'No cash in' : pct(r.cashOnCash, 1)} tone={r.cashOnCash === null ? 'none' : grade('cashOnCash', r.cashOnCash)}
          overlay={[r.cashIn > 0 ? `${money(r.cashIn)} cash in. Target 8–12%.` : 'No cash in upfront.']} />
        <Metric label="Total cost vs value" value={pct(r.allInPct)} tone={grade('allInPct', r.allInPct)}
          overlay={[`${money(r.allIn)} of ${money(r.operating.b.value)}. Target 75% or less.`]} />
        <Metric label="Rented units to break even" value={pct(r.breakEven)} tone={grade('breakEven', r.breakEven)}
          overlay={[`${breakEvenCount(r)}. Target 85% or less.`]} />
      </div>
      {r.extra.length > 0 && (
        <ul className="divide-y divide-line rounded-2xl border border-line bg-white px-4">
          {r.extra.map(([l, v, u]) => <li key={l} className="flex justify-between gap-3 py-2 text-sm"><span className="text-ink-soft">{l}</span><span className="font-medium">{fmt(v, u)}</span></li>)}
        </ul>
      )}
    </div>
  );
}

const LAUNDRY_FIELDS = [
  ['enabled', 'Laundry income enabled', 'bool'],
  ['stacks', 'Speed Queen stacks', 'n'],
  ['pricePerLoad', 'Price per load ($)', '$'],
  ['loadsPerUnitPerWeek', 'Loads / unit / week', 'n'],
  ['utilityPerLoad', 'Utility / load ($)', '$'],
  ['cardSharePct', 'Tap/card share (%)', '%'],
  ['cardFeePct', 'Card processing fee (%)', '%'],
  ['readerFeesAnnual', 'Reader fees / yr ($)', '$'],
  ['repairsPerStackAnnual', 'Repairs per stack / yr ($)', '$'],
];

function BuildingNumbers({ base, setBase, o, owner = false, comps, onOpenNumbers = null }) {
  const [open, setOpen] = useState(false);
  const val = valueSummary({ base: { ...o.b, ...base }, noi: o.noi, units: o.b.units, comps });
  const buildingOverlay = [
    ...val.incomeOverlay,
    `Yearly NOI: ${money(o.noi)} · Cap rate: ${pct(o.capRate, 1)} · Refinance loan: ${money(o.refiLoan)} (${o.refiLimitedBy === 'DSCR' ? 'rent-limited' : 'value-limited'}), nets ${money(o.refiNet)}.`,
    ...(val.compsLine ? [val.compsLine, ...(val.compsOverlay || [])] : []),
  ];
  const activeRefiLtv = +(base.refiLtv ?? BASE_DEFAULTS.refiLtv);
  const laundryState = normalizeLaundry ? (normalizeLaundry(base.laundry || base.opex?.laundry) || DEFAULT_LAUNDRY) : DEFAULT_LAUNDRY;
  const setLaundryField = (k, v) => {
    const nextLaundry = { ...laundryState, [k]: v };
    setBase({ ...base, laundry: nextLaundry });
  };
  const waterBBPct = +(base.opex?.waterBillBackPct ?? 75);
  const visibleBaseFields = (BASE_FIELDS || [])
    .filter(([k]) => k !== 'refiFeesPct')
    .map(([k, l, u]) => (k === 'refiFeesFlat' ? [k, 'Refi fees', u] : [k, l, u]));
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-xl font-semibold">Building numbers</h2>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {owner && onOpenNumbers ? (
            <Button type="button" kind="secondary" onClick={onOpenNumbers}>
              Change in Numbers
            </Button>
          ) : owner ? (
            <div className="inline-flex rounded-full border border-line bg-paper p-0.5" role="group" aria-label="Refinance LTV">
              {[75, 80].map((ltv) => {
                const active = activeRefiLtv === ltv;
                return (
                  <button
                    key={ltv}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setBase({ ...base, refiLtv: ltv })}
                    className={`min-h-[34px] rounded-full px-3 py-1 text-xs font-semibold transition ${
                      active ? 'bg-ink text-white' : 'text-ink-soft hover:text-ink'
                    }`}
                  >
                    {ltv}% LTV
                  </button>
                );
              })}
            </div>
          ) : null}
          <OverlayTrigger lines={buildingOverlay} className="font-semibold text-ink">{val.incomeLine}</OverlayTrigger>
          <InfoTip label="How value is figured" lines={buildingOverlay} />
        </div>
      </div>
      {o.opexCalc && <OperatingBreakdown calc={o.opexCalc} Trigger={OverlayTrigger} />}
      {!(owner && onOpenNumbers) && (
        <div className="mt-3 border-t border-line pt-2.5">
          <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="flex min-h-[40px] w-full items-center justify-between rounded-xl px-1 py-1 text-left text-sm font-medium text-ink hover:bg-warm-soft/60">
            <span>Assumptions</span>
            <span aria-hidden="true" className="text-ink-soft">{open ? '▴' : '▾'}</span>
          </button>
          {open && (
            <div className="mt-3 space-y-4">
              <div className="grid gap-x-8 md:grid-cols-2">
                {visibleBaseFields.map(([k, l, u]) => {
                  const isKnownLocked = !owner && Array.isArray(KNOWN_BASE) && KNOWN_BASE.includes(k);
                  return (
                    <NumberRow key={k} field={k} label={l} unit={u} value={base[k] ?? BASE_DEFAULTS[k]} changed={!isKnownLocked && base[k] !== undefined && base[k] !== BASE_DEFAULTS[k]} locked={isKnownLocked}
                      onChange={(v) => {
                        const next = syncOpexOverride ? syncOpexOverride(base, k, v) : { ...base, [k]: v };
                        setBase(k === 'value' ? { ...next, _valueOverride: true } : next);
                      }} />
                  );
                })}
                {!owner && (
                  <NumberRow field="waterBillBackPct" label="Water bill-back (%)" unit="%" value={waterBBPct} changed={waterBBPct !== 75}
                    onChange={(v) => setBase({ ...base, opex: { ...(base.opex || {}), waterBillBackPct: v } })} />
                )}
              </div>
              <div className="border-t border-line pt-3">
                <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-ink-soft">Laundry assumptions</div>
                <div className="grid gap-x-8 md:grid-cols-2">
                  {LAUNDRY_FIELDS.map(([k, l, u]) => (
                    <NumberRow
                      key={k}
                      field={k}
                      label={l}
                      unit={u}
                      value={laundryState[k]}
                      changed={laundryState[k] !== DEFAULT_LAUNDRY[k]}
                      onChange={(v) => setLaundryField(k, v)}
                    />
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

// Pills and figures never show a month guess: "1st Unit 9 · month 1" reads "1st Unit 9",
// "$5,000 (month 12 refi)" reads "$5,000". The refinance happens when all 10 units are rented.
const noMonth = (s) => (typeof s === 'string' ? s.replace(/\s*·\s*months?\s+\d+(\s*[–-]\s*\d+)?/gi, '').replace(/\s*\(month \d+ refi\)/gi, '') : s);

export const letterOf = (o, i) => (/^(?:(?:Plan|Option)\s+)?(1[AB]|[A-Z])\s*[:—–-]/i.exec(o?.name || '')?.[1]?.toUpperCase()) || String.fromCharCode(65 + i);
export const titleOf = (o) => String(o?.name || '').replace(/^(?:(?:Plan|Option)\s+)?(?:1[AB]|[A-Z])\s*[:—–-]\s*/i, '');

function StoryLines({ lines }) {
  return (
    <div className="space-y-1 text-sm">
      {lines.map((line, idx) => {
        const toneCls = line.tone === 'pass' ? 'text-good font-semibold' : line.tone === 'fail' ? 'text-red-700 font-semibold' : '';
        if (line.big) {
          return (
            <div key={idx} className={`pt-1 font-display text-2xl font-semibold leading-tight ${toneCls}`}>
              <OverlayTrigger lines={line.overlay}>{line.label}</OverlayTrigger>
            </div>
          );
        }
        if (line.value) {
          return (
            <div key={idx} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
              <span className="text-ink-soft"><GlossaryText text={line.label} /></span>
              <OverlayTrigger lines={line.overlay} className={`font-semibold text-right ${toneCls || 'text-ink'}`}>{line.value}</OverlayTrigger>
            </div>
          );
        }
        return (
          <div key={idx} className={toneCls || 'text-ink'}>
            {line.overlay?.length ? <OverlayTrigger lines={line.overlay}>{line.label}</OverlayTrigger> : <GlossaryText text={line.label} />}
          </div>
        );
      })}
    </div>
  );
}

// Each offer reads as its units-rented table and refinance plan. All math and estimates live in tap/hover overlays.
export function OptionCard({ o, i, story, planHref, hideUnitsTable = false, shared = false, role = 'owner', refiDivider = false }) {
  const hasUnitsGuide = !hideUnitsTable && isUnitsGuide(story?.unitsGuide);
  const code = letterOf(o, i);
  const h = story?.headline;
  const primaryHeadlines = h ? [h.moneyIn, h.cashOut].filter(Boolean) : [];
  const secondaryHeadlines = h ? [h.sellerTotal, h.maxSellerAtRefi].filter(Boolean) : [];
  return (
    <div className="rounded-3xl border-2 border-ink bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-ink font-display text-white ${code.length > 1 ? 'text-sm font-semibold' : 'text-lg'}`}>{code}</span>
          {o.is_lead && <span className="rounded-full bg-good/10 px-2.5 py-0.5 text-xs font-semibold text-good">Lead offer</span>}
        </div>
        {planHref && <a href={planHref} className="inline-flex min-h-[40px] items-center text-sm font-medium underline">Plans</a>}
      </div>
      <h3 className="mt-3 font-display text-2xl font-semibold leading-tight">{titleOf(o)}</h3>

      {hasUnitsGuide ? (
        <UnitsRentedGuide guide={story.unitsGuide} className="mt-4" shared={shared} role={role} />
      ) : (
        <>
          {story.costSummary && <CostSummary summary={story.costSummary} className="mt-4" />}

          <div className="mt-4 grid grid-cols-2 gap-2.5">
            {primaryHeadlines.map((item) => (
              <div key={item.label} className="rounded-2xl bg-paper p-3.5">
                <div className="text-xs text-ink-soft"><GlossaryText text={item.label} /></div>
                <div className={`mt-1 font-display text-2xl font-semibold leading-tight ${item.positive === true ? 'text-good' : item.positive === false ? 'text-red-700' : 'text-ink'}`}>
                  <OverlayTrigger lines={item.overlay}>{noMonth(item.value)}</OverlayTrigger>
                </div>
              </div>
            ))}
            {secondaryHeadlines.map((item) => (
              <div key={item.label} className="rounded-2xl bg-paper p-3">
                <div className="text-xs text-ink-soft"><GlossaryText text={item.label} /></div>
                <div className="mt-1 font-display text-xl font-semibold leading-tight text-ink">
                  <OverlayTrigger lines={item.overlay}>{noMonth(item.value)}</OverlayTrigger>
                </div>
              </div>
            ))}
          </div>

          <ol className="mt-4 space-y-3 border-t border-line pt-4">
            {story.steps.map((step) => {
              const isRefiStart = refiDivider && (step.title === 'Refinance' || step.title === 'Seller paid back');
              return (
                <li key={step.num} className={isRefiStart ? 'border-t-2 border-ink/20 pt-3' : undefined}>
                  {isRefiStart && (
                    <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-ink-soft" data-section-divider="refinance">
                      3. Refinance
                    </div>
                  )}
                  <div className="flex gap-3">
                    <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-ink text-xs font-semibold text-white">{step.num}</span>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="text-sm font-semibold text-ink"><GlossaryText text={step.title} /></span>
                      </div>
                      {step.pills && (
                        <div className="flex flex-wrap gap-1.5 pt-0.5">
                          {step.pills.map((pill, idx) => (
                            <OverlayTrigger key={idx} lines={pill.overlay} className="rounded-full border border-line bg-paper px-2.5 py-1 text-xs font-medium text-ink">
                              {noMonth(pill.label)}
                            </OverlayTrigger>
                          ))}
                        </div>
                      )}
                      {step.lines && <StoryLines lines={step.lines} />}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        </>
      )}
    </div>
  );
}

export function OptionTable({ offers, stories, planHrefOf }) {
  const hasUnitsGuide = offers.some((o) => isUnitsGuide(stories[o.id]?.unitsGuide));
  if (hasUnitsGuide) {
    const g = (o) => stories[o.id]?.unitsGuide;
    const rows = [
      ['Cost summary', (o) => g(o)?.costSummary ? <CostSummary summary={g(o).costSummary} /> : '—'],
      ['Seller covered at', (o) => {
        const ug = g(o);
        return ug ? (ug.sellerCoveredAt !== null ? `${ug.sellerCoveredAt} units` : 'Not covered') : '—';
      }],
      ['You break even at', (o) => {
        const ug = g(o);
        return ug ? (ug.breakEvenUnits !== null ? `${ug.breakEvenUnits} units` : 'Above 10') : '—';
      }],
      ['Value', (o) => {
        const r = g(o)?.refi;
        return r ? <OverlayTrigger lines={r.estimatedValueOverlay} className="font-semibold">{money(r.estimatedValue)}</OverlayTrigger> : '—';
      }],
      ['Loan at refi', (o) => {
        const r = g(o)?.refi;
        return r ? <OverlayTrigger lines={r.loanOverlay} className="font-semibold">{money(r.loan)} ({r.ltvShownPct}%)</OverlayTrigger> : '—';
      }],
      ['In hand after fees', (o) => {
        const r = g(o)?.refi;
        return r ? <OverlayTrigger lines={r.inHandOverlay} className="font-semibold">{money(r.inHand)}</OverlayTrigger> : '—';
      }],
      ['Seller paid off', (o) => {
        const r = g(o)?.refi;
        return r ? <OverlayTrigger lines={r.sellerPayoffOverlay} className="font-semibold">{r.sellerPayoffText}</OverlayTrigger> : '—';
      }],
      ['Repair loan paid off', (o) => {
        const r = g(o)?.refi;
        if (r?.renoFromSeller) return <OverlayTrigger lines={r.repairLoanOverlay} className="font-semibold">{money(r.renoNotePrincipal)} seller note</OverlayTrigger>;
        return r ? <OverlayTrigger lines={r.repairLoanOverlay} className="font-semibold">{money(r.repairLoanPayoff)} unused · {money(r.repairLoanPayoffContUsed)} all used</OverlayTrigger> : '—';
      }],
      ['Left for you', (o) => {
        const r = g(o)?.refi;
        if (!r) return '—';
        if (r.renoFromSeller) return <div className="font-display text-lg font-semibold"><OverlayTrigger lines={r.leftForYouOverlay} className={r.leftForYou >= 0 ? 'text-good' : 'text-red-700'}>{money(r.leftForYou)}</OverlayTrigger></div>;
        return (
          <div className="space-y-1 font-display text-lg font-semibold">
            <div><OverlayTrigger lines={r.leftForYouOverlay} className={r.leftForYou >= 0 ? 'text-good' : 'text-red-700'}>{money(r.leftForYou)} unused</OverlayTrigger></div>
            <div><OverlayTrigger lines={r.leftForYouContUsedOverlay} className={r.leftForYouContUsed >= 0 ? 'text-good' : 'text-red-700'}>{money(r.leftForYouContUsed)} all used</OverlayTrigger></div>
          </div>
        );
      }],
    ];
    return (
      <div className="comparison-scroll" tabIndex={0} aria-label="Options side by side; scroll sideways">
        <table className="comparison-table">
          <thead>
            <tr>
              <th>Compare</th>
              {offers.map((o, i) => (
                <th key={o.id}>
                  <div>Option {letterOf(o, i)}{o.is_lead ? ' ★' : ''}</div>
                  <div>{titleOf(o)}</div>
                  {planHrefOf?.(o) && <a href={planHrefOf(o)} className="mt-1 inline-block text-xs font-normal underline">Plans</a>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>{rows.map(([label, f]) => <tr key={label}><th>{label}</th>{offers.map((o) => <td key={o.id}>{f(o)}</td>)}</tr>)}</tbody>
        </table>
      </div>
    );
  }

  const stepNums = [1, 2, 3, 4, 5, 6, 7];
  const stepLabels = {
    1: '1. Take over',
    2: '2. Rehab',
    3: '3. Holding cost / mo',
    4: '4. Lease-up',
    5: '5. Full',
    6: '6. Refinance',
    7: '7. After',
  };
  const renderStep = (story, num) => {
    const step = story.steps.find((s) => s.num === num);
    if (!step) return '—';
    return (
      <div className="space-y-1.5">
        {step.pills && (
          <div className="flex flex-wrap gap-1">
            {step.pills.map((pill, idx) => (
              <OverlayTrigger key={idx} lines={pill.overlay} className="rounded-full border border-line bg-paper px-2 py-0.5 text-xs">
                {noMonth(pill.label)}
              </OverlayTrigger>
            ))}
          </div>
        )}
        {step.lines && <StoryLines lines={step.lines} />}
      </div>
    );
  };
  const hasCostSummary = offers.some((o) => Boolean(stories[o.id]?.costSummary));
  const rows = [
    ...(hasCostSummary ? [['Cost summary', (o) => <CostSummary summary={stories[o.id].costSummary} />]] : []),
    ['Your money in', (o) => <OverlayTrigger lines={stories[o.id].headline.moneyIn.overlay} className="font-display text-lg font-semibold">{stories[o.id].headline.moneyIn.value}</OverlayTrigger>],
    ['Cash out at refinance', (o) => {
      const c = stories[o.id].headline.cashOut;
      return <OverlayTrigger lines={c.overlay} className={`font-display text-lg font-semibold ${c.positive === true ? 'text-good' : c.positive === false ? 'text-red-700' : ''}`}>{c.value}</OverlayTrigger>;
    }],
    ['Seller gets in total', (o) => <OverlayTrigger lines={stories[o.id].headline.sellerTotal.overlay} className="font-display text-lg font-semibold">{stories[o.id].headline.sellerTotal.value}</OverlayTrigger>],
    ['Most the seller can get at refi with $0 from you', (o) => <OverlayTrigger lines={stories[o.id].headline.maxSellerAtRefi.overlay} className="font-display text-lg font-semibold">{stories[o.id].headline.maxSellerAtRefi.value}</OverlayTrigger>],
    ...stepNums.map((num) => [stepLabels[num], (o) => renderStep(stories[o.id], num)]),
  ];
  return (
    <div className="comparison-scroll" tabIndex={0} aria-label="Options side by side; scroll sideways">
      <table className="comparison-table">
        <thead>
          <tr>
            <th>Compare</th>
            {offers.map((o, i) => (
              <th key={o.id}>
                <div>Option {letterOf(o, i)}{o.is_lead ? ' ★' : ''}</div>
                <div>{titleOf(o)}</div>
                {planHrefOf?.(o) && <a href={planHrefOf(o)} className="mt-1 inline-block text-xs font-normal underline">Plans</a>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{rows.map(([label, f]) => <tr key={label}><th>{label}</th>{offers.map((o) => <td key={o.id}>{f(o)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

// Owner: saves. Everyone else (realtor, reviewer, lender): terms and switches are a what-if they can send to the buyer.
export default function Offers({ deal, canSave, onlyShared, me, role, preview, leadGuide: leadGuideProp, onOpenNumbers = null }) {
  const owner = !!canSave;
  const model = useDealModel(deal, { owner, onlyShared });
  const { offers, setOffers, base, setBase, plan: sharedPlan, patchOffer, comps: storeComps, liveGuide, saved } = model;
  const [active, setActive] = useState(null);
  // Owner opens on the short comparison table; everyone else opens on the lead offer.
  const [view, setView] = useState(owner ? 'table' : 'cards');
  const [leadErr, setLeadErr] = useState('');
  const [planLib, setPlanLib] = useState(null);
  const [lenderLib, setLenderLib] = useState(null);
  const [compareLib, setCompareLib] = useState(null);
  const [compareContUsed, setCompareContUsed] = useState(false);
  const [ownerFocus, setOwnerFocus] = useState(null);
  const [sharedFocus, setSharedFocus] = useState(null);
  const [fetchedComps, setFetchedComps] = useState([]);
  const [fetchedLeadGuide, setFetchedLeadGuide] = useState(null);
  const canPlan = Boolean(owner && !onlyShared && canAccessDealPlan(SITE_KIND, role, preview) && loadPlanLib);
  const canComps = Boolean(owner || role === 'realtor' || role === 'reviewer');
  const comps = owner && storeComps?.length ? storeComps : fetchedComps;

  useEffect(() => {
    if (view !== 'edit' || !sharedFocus?.field || typeof document === 'undefined' || typeof requestAnimationFrame === 'undefined') return;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const el = document.getElementById(`whatif-${sharedFocus.field}`);
        if (el) {
          el.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
          el.focus?.();
        }
      });
    });
  }, [sharedFocus?.seq, sharedFocus?.field, view]);

  useEffect(() => {
    let alive = true;
    if (!owner || !loadLenderLib) {
      setLenderLib(null);
      setCompareLib(null);
      return () => { alive = false; };
    }
    loadLenderLib().then((lib) => { if (alive) setLenderLib(lib); }).catch(() => { if (alive) setLenderLib(null); });
    if (loadCompareLib) {
      loadCompareLib().then((lib) => { if (alive) setCompareLib(lib); }).catch(() => { if (alive) setCompareLib(null); });
    }
    return () => { alive = false; };
  }, [owner]);

  useEffect(() => {
    if (owner || leadGuideProp !== undefined || liveGuide) return () => {};
    let alive = true;
    supabase.rpc('commercial_get_lead_guide', { p_deal: deal.id }).then(({ data }) => {
      if (!alive) return;
      const raw = Array.isArray(data) ? data[0] : data;
      const g = raw?.guide || raw || null;
      setFetchedLeadGuide(isUnitsGuide(g) ? g : null);
    });
    return () => { alive = false; };
  }, [deal.id, owner, leadGuideProp, liveGuide]);

  useEffect(() => {
    let alive = true;
    if (!loadPlanLib || !canPlan) {
      setPlanLib(null);
      return () => { alive = false; };
    }
    loadPlanLib().then((lib) => { if (alive) setPlanLib(lib); }).catch(() => { if (alive) setPlanLib(null); });
    return () => { alive = false; };
  }, [canPlan]);

  useEffect(() => {
    let alive = true;
    if (!canComps || owner) return () => { alive = false; };
    Promise.all([
      supabase.from('commercial_comps').select('id,units,sale_price').eq('deal_id', deal.id),
      supabase.from('commercial_comp_picks').select('comp_id,picker_role').eq('deal_id', deal.id),
    ]).then(([{ data }, picksRes]) => {
      if (alive && data) setFetchedComps(pickChosenComps(data, picksRes?.data));
    });
    return () => { alive = false; };
  }, [deal.id, canComps, owner]);

  const computeSellerSummary = (offer, nextInputs, nextBase, force = false) => {
    if (!owner || !canPlan || !planLib || !sharedPlan) return undefined;
    return planLib.offerSellerSummary({ ...offer, inputs: nextInputs }, nextBase, sharedPlan, comps, force);
  };

  const patch = (id, p) => {
    patchOffer(id, p);
  };

  const add = async (structure, from) => {
    const row = { deal_id: deal.id, structure, name: from ? from.name + ' (copy)' : STRUCTURES[structure].label, inputs: from ? from.inputs : {}, sort: (offers?.length || 0) + 1 };
    if (!owner) { const local = { ...row, id: crypto.randomUUID() }; setOffers([...offers, local]); return setActive(local.id); }
    setLeadErr('');
    const { data, error } = await supabase.from('commercial_offers').insert(row).select().single();
    if (error) {
      setLeadErr(error.message || 'Could not add offer. Try again.');
      return;
    }
    if (data) { setOffers([...offers, data]); setActive(data.id); }
  };
  const remove = async (o) => {
    if (!window.confirm(`Delete “${o.name}”?`)) return;
    if (owner) {
      setLeadErr('');
      const { error } = await supabase.from('commercial_offers').delete().eq('id', o.id);
      if (error) {
        setLeadErr(error.message || 'Could not delete offer. Try again.');
        return;
      }
    }
    const rest = offers.filter((x) => x.id !== o.id);
    setOffers(rest);
    setActive(rest[0]?.id || null);
  };
  const setLead = async (o) => {
    if (!owner || !o?.id) return;
    const { error } = await supabase.rpc('commercial_set_lead_offer', { p_deal: deal.id, p_offer: o.id });
    if (error) {
      setLeadErr(error.message || 'Could not set lead offer. Try again.');
      return;
    }
    setLeadErr('');
    const nextSummary = computeSellerSummary(o, o.inputs, base, false);
    if (nextSummary) {
      const { error: sumErr } = await supabase.from('commercial_offers').update({ seller_summary: nextSummary, updated_at: new Date().toISOString() }).eq('id', o.id);
      if (sumErr) {
        setLeadErr(sumErr.message || 'Could not save seller summary. Try again.');
        return;
      }
    }
    setOffers((list) => list.map((x) => (x.id === o.id ? { ...x, is_lead: true, ...(nextSummary ? { seller_summary: nextSummary } : {}) } : { ...x, is_lead: false })));
  };

  const sortedOffers = useMemo(() => [...(offers || [])].sort((a, b) => (b.is_lead ? 1 : 0) - (a.is_lead ? 1 : 0) || ((a.sort ?? 0) - (b.sort ?? 0))), [offers]);
  const planRehab = loadPlanLib && canPlan && planLib && sharedPlan ? planLib.overallRepairBudget(sharedPlan) : 0;
  const planOpex = loadPlanLib && canPlan && sharedPlan?.opex ? sharedPlan.opex : null;
  const planLaundry = loadPlanLib && canPlan && sharedPlan?.laundry ? sharedPlan.laundry : null;
  const effectiveLeadGuide = liveGuide && isUnitsGuide(liveGuide) ? liveGuide : leadGuideProp;
  const guideOpex = (effectiveLeadGuide?.opex || fetchedLeadGuide?.opex || null);
  const guideLaundry = (effectiveLeadGuide?.laundry || fetchedLeadGuide?.laundry || null);
  const resolvedOpex = base?.opex || planOpex || guideOpex || null;
  const resolvedLaundry = base?.laundry || planLaundry || guideLaundry || resolvedOpex?.laundry || null;
  const effectiveBase = {
    ...base,
    ...(planRehab > 0 ? { rehab: planRehab } : {}),
    ...(base?.contingency === undefined && sharedPlan?.contingency !== undefined ? { contingency: sharedPlan.contingency } : {}),
    ...(resolvedOpex ? { opex: resolvedOpex } : {}),
    ...(resolvedLaundry ? { laundry: resolvedLaundry } : {}),
  };
  const evals = useMemo(() => Object.fromEntries((sortedOffers || []).map((o) => [o.id, evaluate(o.structure, o.inputs, effectiveBase)])), [sortedOffers, effectiveBase]);
  const useStaticGuide = owner || !model.touched;
  const stories = useMemo(() => Object.fromEntries((sortedOffers || []).map((o) => {
    if (loadPlanLib && canPlan && planLib && sharedPlan) {
      return [o.id, planLib.offerPlanStory(o, effectiveBase, sharedPlan, comps)];
    }
    const g = useStaticGuide
      ? ((effectiveLeadGuide && isUnitsGuide(effectiveLeadGuide) ? effectiveLeadGuide : null)
        || (fetchedLeadGuide && isUnitsGuide(fetchedLeadGuide) ? fetchedLeadGuide : null)
        || (isUnitsGuide(o.seller_summary?.guide) ? o.seller_summary.guide : null))
      : null;
    const baseStory = buildLeadStory(o.structure, evals[o.id], {
      base: effectiveBase,
      comps,
      role,
      repairBudget: g?.costSummary?.total ?? effectiveBase.rehab,
      renoNotePrincipal: g?.refi?.renoNotePrincipal ?? null,
    });
    if (g) {
      if (g.refi) {
        const snapshot = buildSharedPlanCompare({ deal, base: effectiveBase, offer: o, guide: g, role })?.snapshot;
        const planSnap = o.structure === 'wrap' ? snapshot?.plan1B : snapshot?.plan1A;
        const fee = snapshot?.realtorFee;
        const rf = snapshot && planSnap ? { ...g.refi, realtorFee: fee, leftForYou: planSnap.metrics.refiCash, leftForYouOverlay: planSnap.rows.find((r) => r.key === 'cashResult')?.overlay } : g.refi;
        Object.assign(baseStory, applyGuideRefi(baseStory, rf, g, { role }));
        baseStory.unitsGuide = { ...g, refi: rf };
        if (fee?.closing > 0 && planSnap) baseStory.headline.moneyIn = { ...baseStory.headline.moneyIn, value: money(planSnap.metrics.refiCash - planSnap.metrics.netCashOut), overlay: [`${money(fee.closing)} buyer agent fee included in initial closing cash.`] };
      }
      baseStory.unitsGuide ||= g;
      if (g.costSummary) baseStory.costSummary = g.costSummary;
      else if (g.cost?.length) baseStory.costSummary = { heading: g.costHeading, headingOverlay: g.costHeadingOverlay || [], lines: g.cost };
    } else if (useStaticGuide && o.seller_summary?.guide?.cost?.length) {
      const guide = o.seller_summary.guide;
      baseStory.costSummary = { heading: guide.costHeading, headingOverlay: guide.costHeadingOverlay || [], lines: guide.cost };
    }
    if (!owner) Object.assign(baseStory, sharedRefiStory(baseStory, { loanOption: role === 'reviewer', keepRefi: role === 'reviewer' || role === 'realtor', role }));
    return [o.id, baseStory];
  })), [sortedOffers, evals, base, comps, canPlan, planLib, sharedPlan, effectiveLeadGuide, fetchedLeadGuide, useStaticGuide, role]);

  const sharedCompare = useMemo(() => {
    if (owner) return null;
    const leadWrap = sortedOffers.find((x) => x.structure === 'wrap' && x.is_lead)
      || sortedOffers.find((x) => x.structure === 'wrap')
      || sortedOffers[0]
      || null;
    if (!leadWrap) return null;
    const g = (effectiveLeadGuide && isUnitsGuide(effectiveLeadGuide) ? effectiveLeadGuide : null)
      || (fetchedLeadGuide && isUnitsGuide(fetchedLeadGuide) ? fetchedLeadGuide : null)
      || (isUnitsGuide(leadWrap.seller_summary?.guide) ? leadWrap.seller_summary.guide : null);
    const bridgeOpt = sortedOffers.find((x) => x.structure !== 'wrap' && (/bridge|1B/i.test(x.name || '') || x.structure === 'cash')) || null;
    return buildSharedPlanCompare({
      deal,
      base: effectiveBase,
      plan: sharedPlan,
      offer: leadWrap,
      bridgeOffer: bridgeOpt,
      guide: g,
      comps,
      touched: model.touched,
      role,
    });
  }, [owner, sortedOffers, deal, effectiveBase, sharedPlan, effectiveLeadGuide, fetchedLeadGuide, comps, model.touched, role]);

  if (offers === null) return <Empty>Loading…</Empty>;
  const cur = sortedOffers.find((o) => o.id === active) || sortedOffers[0];
  const r = cur && evals[cur.id];
  const o = evaluate('cash', {}, effectiveBase).operating;

  if (owner) {
    const bridgeOffer = sortedOffers.find((x) => x.structure !== 'wrap' && x.is_lead)
      || sortedOffers.find((x) => x.structure !== 'wrap')
      || null;
    const sellerOffer = sortedOffers.find((x) => x.structure === 'wrap')
      || sortedOffers[0]
      || null;
    const sellerStory = sellerOffer ? stories[sellerOffer.id] : null;
    const contingencyTotal = Math.max(0, Number(sharedPlan?.contingency ?? effectiveBase?.contingency ?? 0) || 0);
    const activeContUsed = compareContUsed ? contingencyTotal : 0;
    const cmp = compareLib?.compareSellerVsBridge && sellerOffer
      ? compareLib.compareSellerVsBridge({
          deal,
          base: effectiveBase,
          plan: sharedPlan || {},
          offer: sellerOffer,
          guide: sellerStory?.unitsGuide || effectiveLeadGuide || null,
          comps,
          contingencyUsed: activeContUsed,
        })
      : null;
    const bridgePkg = lenderLib?.buildLenderPackage
      ? lenderLib.buildLenderPackage({
          deal,
          plan: sharedPlan || {},
          base: {
            ...effectiveBase,
            bridgeTermMonths: cmp?.horizonMonths ?? effectiveBase?.holdMonths ?? sharedPlan?.refiMonth ?? 12,
          },
          offer: sellerOffer,
          guide: sellerStory?.unitsGuide || effectiveLeadGuide || null,
          comps,
          lens: 'bridge',
          contingencyUsed: activeContUsed,
        })
      : null;
    const bridgeCashLeft = cmp?.snapshot?.plan1A?.metrics?.refiCash ?? (bridgePkg?.refiCheck
      ? (bridgePkg.refiCheck.coversPayoff ? (bridgePkg.refiCheck.surplus || 0) : -(bridgePkg.refiCheck.shortfall || 0))
      : 0);
    const isBridgeLead = Boolean(bridgeOffer?.is_lead || !sellerOffer?.is_lead);

    return (
      <div className="space-y-4">
        {model.error && <p role="alert" className="text-sm text-red-700">{model.error}</p>}
        {leadErr && <p role="alert" className="text-sm text-red-700">{leadErr}</p>}
        {saved && saved !== 'Saved' && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-paper px-3 py-1.5 text-xs text-ink">
            <span role="status">{saved}</span>
            {model.failedWrites?.length > 0 && (
              <button type="button" onClick={() => model.retryFailed?.()} className="rounded-lg border border-ink px-2.5 py-1 font-medium text-ink hover:bg-warm-soft">
                Retry
              </button>
            )}
          </div>
        )}

        {cmp?.snapshot && (
          <DealSnapshotCard snapshot={cmp.snapshot} />
        )}

        {cmp && (
          <section data-owner-compare="1a-vs-1b" className="space-y-3 rounded-3xl border border-line bg-white p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-display text-lg font-semibold text-ink sm:text-xl">1A vs 1B</h3>
                <span className="rounded-full bg-warm-soft px-2.5 py-0.5 text-xs font-semibold text-ink">
                  {cmp.refiLtv}% LTV
                </span>
              </div>
              {cmp.contingencyTotal > 0 && (
                <div className="inline-flex rounded-full border border-line bg-paper p-0.5 text-xs" role="group" aria-label="Contingency treatment">
                  <button
                    type="button"
                    onClick={() => setCompareContUsed(false)}
                    aria-pressed={!compareContUsed}
                    className={`rounded-full px-3 py-1 font-medium transition ${!compareContUsed ? 'bg-ink text-white' : 'text-ink-soft hover:text-ink'}`}
                  >
                    Contingency unused
                  </button>
                  <button
                    type="button"
                    onClick={() => setCompareContUsed(true)}
                    aria-pressed={compareContUsed}
                    className={`rounded-full px-3 py-1 font-medium transition ${compareContUsed ? 'bg-ink text-white' : 'text-ink-soft hover:text-ink'}`}
                  >
                    Contingency used
                  </button>
                </div>
              )}
            </div>

            <dl className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="rounded-2xl bg-paper p-3 text-center">
                <dt className="text-xs text-ink-soft">1B vs 1A ({cmp.horizonMonths} mo)</dt>
                <dd className={`mt-1 font-display text-xl font-semibold ${cmp.selected.diff.advantageTotalCash >= 0 ? 'text-good' : 'text-red-700'}`}>
                  <OverlayTrigger lines={cmp.overlays.advantage}>
                    {cmp.signed(cmp.selected.diff.advantageTotalCash)}
                  </OverlayTrigger>
                </dd>
              </div>
              <div className="rounded-2xl bg-paper p-3 text-center">
                <dt className="text-xs text-ink-soft">1B Seller ({cmp.horizonMonths} mo)</dt>
                <dd className="mt-1 font-display text-xl font-semibold text-ink">
                  <OverlayTrigger lines={cmp.overlays.seller}>
                    {money(cmp.selected.seller.totalCash)}
                  </OverlayTrigger>
                </dd>
              </div>
              <div className="rounded-2xl bg-paper p-3 text-center">
                <dt className="text-xs text-ink-soft">1A Bridge ({cmp.horizonMonths} mo)</dt>
                <dd className="mt-1 font-display text-xl font-semibold text-ink">
                  <OverlayTrigger lines={cmp.overlays.bridge}>
                    {money(cmp.selected.bridge.totalCash)}
                  </OverlayTrigger>
                </dd>
              </div>
              <div className="rounded-2xl bg-paper p-3 text-center">
                <dt className="text-xs text-ink-soft">Refi cash gap (full ask)</dt>
                <dd className={`mt-1 font-display text-xl font-semibold ${cmp.selected.diff.commitmentRefiGap >= 0 ? 'text-ink' : 'text-red-700'}`}>
                  <OverlayTrigger lines={cmp.overlays.refiGap}>
                    {cmp.signed(cmp.selected.diff.commitmentRefiGap)}
                  </OverlayTrigger>
                </dd>
              </div>
            </dl>
          </section>
        )}

        <div className="grid items-start gap-4 lg:grid-cols-2">
          {/* Plan 1A: Bridge (lender) loan + merged plan + inline editable numbers */}
          <section data-owner-offer="1a" className="space-y-3 rounded-3xl border-2 border-ink bg-white p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-ink font-display text-sm font-semibold text-white">1A</span>
                <h3 className="font-display text-xl font-semibold leading-tight text-ink sm:text-2xl">Bridge (lender) loan</h3>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {isBridgeLead && (
                  <span className="rounded-full bg-good/10 px-2.5 py-0.5 text-xs font-semibold text-good">Lead offer</span>
                )}
                {bridgePkg && (
                  <span className="rounded-full bg-warm-soft px-2.5 py-0.5 text-xs font-medium text-ink">
                    {bridgePkg.ltcPct}% LTC · {bridgePkg.ratePct}% IO
                  </span>
                )}
              </div>
            </div>

            {bridgePkg ? (
              <dl className="grid grid-cols-2 gap-2.5">
                <div className="rounded-2xl bg-paper p-3 text-center">
                  <dt className="text-xs text-ink-soft">Bridge loan ask</dt>
                  <dd className="mt-1 font-display text-xl font-semibold text-ink">
                    <OverlayTrigger lines={[
                      `Total commitment: ${money(bridgePkg.commitment)}.`,
                      `Actual advanced principal: ${money(bridgePkg.actualAdvancedPrincipal)} (${money(bridgePkg.undrawnCommitment)} undrawn contingency excluded from payoff).`,
                      `Origination (${bridgePkg.pointsPct}% on full commitment): ${money(bridgePkg.points)}.`,
                    ]}>
                      {money(bridgePkg.totalLoan)}
                    </OverlayTrigger>
                  </dd>
                </div>
                <div className="rounded-2xl bg-paper p-3 text-center">
                  <dt className="text-xs text-ink-soft">Refinance takeout</dt>
                  <dd className={`mt-1 font-display text-xl font-semibold ${bridgeCashLeft >= 0 ? 'text-good' : 'text-ink'}`}>
                    <OverlayTrigger lines={[
                      `${bridgePkg.refiCheck?.refiLtv}% LTV · Value ${money(bridgePkg.value)} · Loan ${money(bridgePkg.refiCheck?.newLoan ?? 0)}.`,
                      `Net proceeds after ${money(bridgePkg.refiCheck?.refiFeesTotal ?? 0)} refi fees${(bridgePkg.refiCheck?.refiReserve ?? 0) > 0 ? ` + ${money(bridgePkg.refiCheck.refiReserve)} reserve holdback` : ''}: ${money(bridgePkg.refiCheck?.netProceeds ?? 0)}.`,
                    ]}>
                      {money(bridgePkg.refiCheck?.newLoan ?? bridgePkg.refiCheck?.loan ?? 0)}
                    </OverlayTrigger>
                  </dd>
                </div>
                <div className="rounded-2xl bg-paper p-3 text-center">
                  <dt className="text-xs text-ink-soft">Cash down at close</dt>
                  <dd className="mt-1 font-display text-lg font-semibold text-ink">{money(bridgePkg.downPayment)}</dd>
                </div>
                <div className="rounded-2xl bg-paper p-3 text-center">
                  <dt className="text-xs text-ink-soft">{bridgeCashLeft >= 0 ? 'Cash out at refi' : 'Cash needed at refi'}</dt>
                  <dd className={`mt-1 font-display text-lg font-semibold ${bridgeCashLeft >= 0 ? 'text-good' : 'text-red-700'}`}>
                    <OverlayTrigger lines={[
                      `Net refi proceeds${(bridgePkg.refiCheck?.refiReserve ?? 0) > 0 ? ` (after ${money(bridgePkg.refiCheck.refiReserve)} reserve holdback)` : ''}: ${money(bridgePkg.refiCheck?.netProceeds ?? 0)}.`,
                      `Actual-draws payoff: ${money(bridgePkg.bridgePayoff)} (${money(bridgePkg.actualAdvancedPrincipal)} advanced + ${money(bridgePkg.deferredInterest)} draw-based deferred interest).`,
                      `${bridgePkg.termMonths}-month total interest (${bridgePkg.timingBasis === 'beginning_of_month' ? 'beginning-of-month draws' : 'initial balance'}): ${money(bridgePkg.totalHoldInterest)} (${money(bridgePkg.paidInterest)} paid during hold).`,
                    ]}>
                      {money(Math.abs(bridgeCashLeft))}
                    </OverlayTrigger>
                  </dd>
                </div>
              </dl>
            ) : (
              <Empty>Loading bridge numbers…</Empty>
            )}

            {cmp?.snapshot && bridgePkg && (
              <div className="rounded-2xl bg-paper p-3 text-sm divide-y divide-line/60" data-owner-refi="1a">
                <div className="flex items-baseline justify-between gap-2 py-1">
                  <span className="text-ink-soft">{cmp.snapshot.bridgeInterestLine.label}</span>
                  <OverlayTrigger lines={cmp.snapshot.bridgeInterestLine.overlay} className="font-semibold tabular-nums text-right text-ink">
                    {cmp.snapshot.bridgeInterestLine.value}
                  </OverlayTrigger>
                </div>
                <div className="flex items-baseline justify-between gap-2 py-1">
                  <span className="text-ink-soft">{cmp.snapshot.refiLoanLine.label}</span>
                  <OverlayTrigger lines={cmp.snapshot.refiLoanLine.overlay} className="font-semibold tabular-nums text-right text-ink">
                    {cmp.snapshot.refiLoanLine.value}
                  </OverlayTrigger>
                </div>
                <div className="flex items-baseline justify-between gap-2 py-1">
                  <span className="text-ink-soft">Bridge payoff at refinance</span>
                  <OverlayTrigger lines={cmp.overlays.bridge} className="font-semibold tabular-nums text-right text-ink">
                    {money(bridgePkg.bridgePayoff)}
                  </OverlayTrigger>
                </div>
                <div className="flex items-baseline justify-between gap-2 py-1">
                  <span className="text-ink-soft">Cash out at refinance</span>
                  <OverlayTrigger lines={cmp.overlays.bridge} className={`font-semibold tabular-nums text-right ${bridgeCashLeft >= 0 ? 'text-good' : 'text-red-700'}`}>
                    {bridgeCashLeft >= 0 ? money(bridgeCashLeft) : `Bring ${money(-bridgeCashLeft)}`}
                  </OverlayTrigger>
                </div>
              </div>
            )}

            {o.opexCalc && <OperatingBreakdown calc={o.opexCalc} Trigger={OverlayTrigger} card />}
            <ExecutionPlanCard content={deal.seller_content} summary={sellerStory} plan={sharedPlan} lenderMode />

            <div className="space-y-2 border-t border-line pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-display text-base font-semibold text-ink">Edit Bridge (1A) numbers</h4>
                {bridgeOffer && !bridgeOffer.is_lead && (
                  <Button kind="secondary" onClick={() => void setLead(bridgeOffer)}>Set as lead offer</Button>
                )}
              </div>
              <OwnerNumbersPanel
                deal={deal}
                hideSummary
                allowedGroups={['lender-refi', 'rent-units', 'operating-costs', 'laundry-extras', 'repair-plan']}
                focusRequest={ownerFocus?.target === '1a' ? ownerFocus : null}
              />
            </div>
          </section>

          {/* Plan 1B: Seller financing + merged plan + inline editable numbers */}
          <section data-owner-offer="1b" className="space-y-3 rounded-3xl border border-line bg-white p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-ink font-display text-sm font-semibold text-white">1B</span>
                <h3 className="font-display text-xl font-semibold leading-tight text-ink sm:text-2xl">Seller financing</h3>
              </div>
              {sellerOffer?.is_lead && (
                <span className="rounded-full bg-good/10 px-2.5 py-0.5 text-xs font-semibold text-good">Lead offer</span>
              )}
            </div>

            {sellerOffer && sellerStory ? (
              <>
                {isUnitsGuide(sellerStory?.unitsGuide) && (
                  <UnitsRentedGuide guide={sellerStory.unitsGuide} shared={false} />
                )}
                {cmp?.snapshot && (
                  <div className="rounded-2xl bg-paper p-3 text-sm divide-y divide-line/60" data-owner-refi="1b">
                    <div className="flex items-baseline justify-between gap-2 py-1">
                      <span className="text-ink-soft">{cmp.snapshot.refiLoanLine.label}</span>
                      <OverlayTrigger lines={cmp.snapshot.refiLoanLine.overlay} className="font-semibold tabular-nums text-right text-ink">
                        {cmp.snapshot.refiLoanLine.value}
                      </OverlayTrigger>
                    </div>
                    <div className="flex items-baseline justify-between gap-2 py-1">
                      <span className="text-ink-soft">Seller payoff at refinance</span>
                      <OverlayTrigger lines={cmp.overlays.seller} className="font-semibold tabular-nums text-right text-ink">
                        {money(cmp.selected.seller.payoff)}
                      </OverlayTrigger>
                    </div>
                    <div className="flex items-baseline justify-between gap-2 py-1">
                      <span className="text-ink-soft">Cash out at refinance</span>
                      <OverlayTrigger lines={cmp.overlays.seller} className={`font-semibold tabular-nums text-right ${cmp.selected.seller.refiCash >= 0 ? 'text-good' : 'text-red-700'}`}>
                        {cmp.selected.seller.refiCash >= 0 ? money(cmp.selected.seller.refiCash) : `Bring ${money(-cmp.selected.seller.refiCash)}`}
                      </OverlayTrigger>
                    </div>
                  </div>
                )}
                <ExecutionPlanCard content={deal.seller_content} summary={sellerStory} plan={sharedPlan} />
                <div className="space-y-2 border-t border-line pt-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="font-display text-base font-semibold text-ink">Edit Seller financing (1B) numbers</h4>
                    {!sellerOffer.is_lead && (
                      <Button kind="secondary" onClick={() => void setLead(sellerOffer)}>Set as lead offer</Button>
                    )}
                  </div>
                  <OwnerNumbersPanel
                    deal={deal}
                    hideSummary
                    lockedOfferId={sellerOffer.id}
                    allowedGroups={['seller-note', 'rent-units', 'operating-costs', 'laundry-extras', 'repair-plan']}
                    focusRequest={ownerFocus?.target === '1b' ? ownerFocus : null}
                  />
                  <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-sm">
                    {'share_realtor' in sellerOffer && (
                      <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5">
                        <input type="checkbox" className="h-4 w-4 rounded border-line accent-ink" checked={sellerOffer.share_realtor} onChange={(e) => patch(sellerOffer.id, { share_realtor: e.target.checked })} />
                        Realtor sees offer
                      </label>
                    )}
                    <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5">
                      <input type="checkbox" className="h-4 w-4 rounded border-line accent-ink" checked={sellerOffer.share_reviewer} onChange={(e) => patch(sellerOffer.id, { share_reviewer: e.target.checked })} />
                      Reviewer sees offer
                    </label>
                    <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5">
                      <input type="checkbox" className="h-4 w-4 rounded border-line accent-ink" checked={sellerOffer.share_lender} onChange={(e) => patch(sellerOffer.id, { share_lender: e.target.checked })} />
                      Lender sees offer
                    </label>
                  </div>
                </div>
              </>
            ) : (
              <Empty>No seller financing offer found.</Empty>
            )}
          </section>
        </div>
      </div>
    );
  }

  const showEdit = view === 'edit';
  const planHrefOf = (x) => (role === 'owner' && !onlyShared && canAccessDealPlan(SITE_KIND, role, preview) ? `#/d/${deal.slug}/plans/${x.structure}` : null);

  return (
    <div className="space-y-5">
      {model.error && <p role="alert" className="text-sm text-red-700">{model.error}</p>}
      {!owner && <SendWhatIf deal={deal} me={me} role={role} preview={preview} model={model} />}
      <div className="flex flex-wrap items-center gap-2" aria-label="Offer layout">
        {owner && <Button kind={view === 'table' ? 'primary' : 'secondary'} onClick={() => setView('table')} aria-pressed={view === 'table'}>Table View</Button>}
        <Button kind={view === 'cards' ? 'primary' : 'secondary'} onClick={() => setView('cards')} aria-pressed={view === 'cards'}>{owner ? 'Card View' : 'Lead Offer'}</Button>
        <Button kind={showEdit ? 'primary' : 'secondary'} onClick={() => setView('edit')} aria-pressed={showEdit}>{owner ? 'Edit Terms' : 'Try Different Terms'}</Button>
        {owner && sortedOffers.length > 0 && (
          <label className="flex min-h-[40px] items-center gap-2 rounded-full border border-ink bg-white py-1 pl-4 pr-1 text-sm font-semibold">
            Lead offer
            <select aria-label="Lead offer" value={sortedOffers.find((x) => x.is_lead)?.id || ''}
              onChange={(e) => { const x = sortedOffers.find((y) => y.id === e.target.value); if (x) void setLead(x); }}
              className="min-h-[36px] rounded-full border border-line bg-white px-3 py-1 text-sm font-normal">
              <option value="" disabled>Pick one</option>
              {sortedOffers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
        )}
        {owner && saved && saved !== 'Saved' && (
          <span role="status" className="ml-auto flex items-center gap-2 text-sm text-ink">
            <span>{saved}</span>
            {model.failedWrites?.length > 0 && (
              <button type="button" onClick={() => model.retryFailed?.()} className="rounded-lg border border-ink px-2.5 py-1 text-xs font-medium text-ink hover:bg-warm-soft">
                Retry
              </button>
            )}
          </span>
        )}
      </div>
      {leadErr && <p role="alert" className="text-sm text-red-700">{leadErr}</p>}
      {!sortedOffers.length && <Card><Empty>{owner ? 'Add an offer to start.' : 'No lead offer has been shared with you yet.'}</Empty></Card>}
      {owner && offers.length > 0 && view === 'table' && <OptionTable offers={sortedOffers} stories={stories} planHrefOf={planHrefOf} />}
      {owner && offers.length > 0 && view === 'cards' && (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          {sortedOffers.map((x, i) => (
            <OptionCard key={x.id} o={x} i={i} story={stories[x.id]} planHref={planHrefOf(x)} hideUnitsTable={role === 'reviewer'} shared={!owner} role={role} />
          ))}
        </div>
      )}
      {!owner && offers.length > 0 && (view === 'cards' || view === 'table') && (
        <div className="space-y-5">
          {sharedCompare?.snapshot && (
            <DealSnapshotCard snapshot={sharedCompare.snapshot} bridgeOnly />
          )}
          {sharedCompare && (
            <section className="space-y-3" data-offer-section="purchase-financing-terms">
              <h3 className="font-display text-lg font-semibold text-ink">1. Purchase &amp; financing terms</h3>
              <SharedPlanCards compare={sharedCompare} bridgeOnly />
            </section>
          )}
          <section className="space-y-3 max-w-2xl" data-offer-section="the-plan">
            <h3 className="font-display text-lg font-semibold text-ink">2. The plan</h3>
            <ExecutionPlanCard
              content={deal.seller_content}
              summary={effectiveLeadGuide || fetchedLeadGuide || sortedOffers[0]?.seller_summary}
              stepBudgets={(effectiveLeadGuide || fetchedLeadGuide)?.costSummary?.stepBudgets || sortedOffers[0]?.seller_summary?.stepBudgets}
              lenderMode
              role={role}
            />
          </section>
        </div>
      )}

      {showEdit && (
        <>
          {owner && (
            <div className="flex flex-wrap items-center gap-2">
              {sortedOffers.map((x) => (
                <button key={x.id} onClick={() => setActive(x.id)} aria-pressed={cur?.id === x.id}
                  className={`min-h-[40px] rounded-full border px-4 py-1.5 text-sm ${cur?.id === x.id ? 'border-ink bg-ink text-white' : 'border-line bg-white hover:border-ink'}`}>
                  {x.is_lead ? '★ ' : ''}{x.name} <span className={cur?.id === x.id ? 'text-white/70' : 'text-ink-soft'}>· {stories[x.id]?.headline?.cashOut?.value || money(evals[x.id].keepMonthly)}</span>
                </button>
              ))}
              <select aria-label="Add an option" value="" onChange={(e) => e.target.value && add(e.target.value)} className="min-h-[40px] rounded-full border border-dashed border-line bg-white px-3 py-1.5 text-sm">
                <option value="">+ Add an offer</option>
                {Object.entries(STRUCTURES).map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}
              </select>
            </div>
          )}
          {cur && (
            <div className="grid gap-5 lg:grid-cols-[400px_1fr]">
              <Card>
                {owner
                  ? <DictatedField aria-label="Offer name" value={cur.name} onChange={(e) => patch(cur.id, { name: e.target.value.slice(0, 80) || cur.name })}
                      className="mb-1 w-full rounded-lg border border-transparent px-1 font-display text-xl font-semibold outline-none hover:border-line focus:border-ink" />
                  : <h3 className="mb-1 px-1 font-display text-xl font-semibold">{cur.name}</h3>}
                <div className="mb-3 px-1">
                  <InfoTip label="How this offer works" lines={[...plain(cur.structure, r).lines, `Worth knowing: ${plain(cur.structure, r).risk}.`]} />
                </div>
                {STRUCTURES[cur.structure].fields.map(([k, l, u]) => {
                  const d = STRUCTURES[cur.structure].defaults[k];
                  const v = cur.inputs?.[k];
                  return <NumberRow key={k} field={k} label={l} unit={u} value={v ?? d} changed={v !== undefined && v !== d}
                    onChange={(nv) => patch(cur.id, { inputs: { ...cur.inputs, [k]: nv } })} />;
                })}
                {owner && cur.structure !== 'cash' && !STRUCTURES[cur.structure].fields.some(([k]) => k === 'shortCarry') && (
                  <NumberRow field="shortCarry" label="Short months paid by the repair loan ($)" unit="$"
                    value={cur.inputs?.shortCarry ?? 0} changed={Boolean(cur.inputs?.shortCarry)}
                    onChange={(nv) => patch(cur.id, { inputs: { ...cur.inputs, shortCarry: nv } })} />
                )}
                {owner && (
                  <>
                    <DictatedField as="textarea" aria-label="Notes on this offer" value={cur.note || ''} onChange={(e) => patch(cur.id, { note: e.target.value.slice(0, 2000) })} placeholder="Notes on this offer"
                      className="mt-3 min-h-20 w-full rounded-xl border border-line px-3 py-2 text-sm outline-none focus:border-ink" />
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button kind="secondary" onClick={() => add(cur.structure, cur)}>Duplicate</Button>
                      <Button kind="secondary" onClick={() => remove(cur)}>Delete</Button>
                      {cur.is_lead
                        ? <span className="self-center rounded-full bg-good/10 px-3 py-1 text-xs font-semibold text-good">Lead offer</span>
                        : <Button kind="secondary" onClick={() => void setLead(cur)}>Set as lead offer</Button>}
                      {base.planOffer === cur.id
                        ? <span className="self-center text-sm font-medium text-good">Lenders see this as the plan</span>
                        : <Button kind="secondary" onClick={() => setBase({ ...base, planOffer: cur.id })}>Show lenders this as the plan</Button>}
                    </div>
                    <div className="mt-4 space-y-1 border-t border-line pt-3 text-sm">
                      <p className="font-medium">Who can see the lead offer</p>
                      {'share_realtor' in cur && <label className="flex min-h-[40px] cursor-pointer items-center gap-2"><input type="checkbox" className="h-5 w-5 rounded border-line accent-ink" checked={cur.share_realtor} onChange={(e) => patch(cur.id, { share_realtor: e.target.checked })} /> Realtor</label>}
                      <label className="flex min-h-[40px] cursor-pointer items-center gap-2"><input type="checkbox" className="h-5 w-5 rounded border-line accent-ink" checked={cur.share_reviewer} onChange={(e) => patch(cur.id, { share_reviewer: e.target.checked })} /> Reviewer</label>
                      <label className="flex min-h-[40px] cursor-pointer items-center gap-2"><input type="checkbox" className="h-5 w-5 rounded border-line accent-ink" checked={cur.share_lender} onChange={(e) => patch(cur.id, { share_lender: e.target.checked })} /> Lender</label>
                    </div>
                  </>
                )}
                {!owner && cur && (() => {
                  const origBase = model.original?.base || {};
                  const savedHoldMonths = resolveHoldMonths({ base: origBase, guide: effectiveLeadGuide });
                  const activeHoldMonths = resolveHoldMonths({ base: effectiveBase, guide: effectiveLeadGuide });
                  const savedMgmtFeePct = origBase.opex?.mgmtFeePct ?? effectiveLeadGuide?.opex?.mgmtFeePct ?? null;
                  const savedWaterBB = +(origBase.opex?.waterBillBackPct ?? effectiveLeadGuide?.opex?.waterBillBackPct ?? 75);
                  return (
                    <div className="mt-4 space-y-1 border-t border-line pt-3">
                      <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-ink-soft">What-if rent &amp; refi</div>
                      <NumberRow field="rent" label="Rent per unit ($)" unit="$" value={effectiveBase.rent ?? BASE_DEFAULTS.rent}
                        changed={(effectiveBase.rent ?? BASE_DEFAULTS.rent) !== (origBase.rent ?? BASE_DEFAULTS.rent)}
                        onChange={(nv) => setBase(syncOpexOverride ? syncOpexOverride(effectiveBase, 'rent', nv) : { ...effectiveBase, rent: nv })} />
                      <NumberRow field="units" label="Units rented" unit="n" value={effectiveBase.units ?? BASE_DEFAULTS.units}
                        changed={(effectiveBase.units ?? BASE_DEFAULTS.units) !== (origBase.units ?? BASE_DEFAULTS.units)}
                        onChange={(nv) => setBase({ ...effectiveBase, units: Math.max(0, Math.min(10, Math.round(+nv || 0))) })} />
                      <NumberRow field="waterBillBackPct" label="Water bill-back (%)" unit="%" value={+(effectiveBase.opex?.waterBillBackPct ?? 75)}
                        changed={+(effectiveBase.opex?.waterBillBackPct ?? 75) !== savedWaterBB}
                        onChange={(nv) => setBase({ ...effectiveBase, opex: { ...(effectiveBase.opex || {}), waterBillBackPct: nv } })} />
                      <NumberRow inputId="whatif-mgmtFeePct" field="mgmtFeePct" label="Management (%)" unit="%" step={0.1} min={0} max={15} value={sharedCompare?.snapshot?.mgmtFeePct ?? o.opexCalc?.displayMgmtFeePct ?? 0}
                        changed={(effectiveBase.opex?.mgmtFeePct ?? null) !== savedMgmtFeePct}
                        onChange={(nv) => setBase(syncOpexOverride ? syncOpexOverride(effectiveBase, 'mgmtFeePct', nv) : { ...effectiveBase, mgmtFeePct: nv })} />
                      <NumberRow inputId="whatif-holdMonths" field="holdMonths" label="Hold months" unit="n" step={1} min={6} max={18} value={activeHoldMonths}
                        changed={activeHoldMonths !== savedHoldMonths}
                        onChange={(nv) => {
                          const hm = nv === '' ? savedHoldMonths : Math.max(6, Math.min(18, Math.round(+nv)));
                          setBase({ ...effectiveBase, holdMonths: hm, bridgeTermMonths: hm });
                        }} />
                      <NumberRow field="refiRate" label="Refinance rate (%)" unit="%" value={effectiveBase.refiRate ?? BASE_DEFAULTS.refiRate}
                        changed={(effectiveBase.refiRate ?? BASE_DEFAULTS.refiRate) !== (origBase.refiRate ?? BASE_DEFAULTS.refiRate)}
                        onChange={(nv) => setBase({ ...effectiveBase, refiRate: nv })} />
                      <NumberRow field="refiLtv" label="Refinance LTV (%)" unit="%" value={effectiveBase.refiLtv ?? BASE_DEFAULTS.refiLtv}
                        changed={(effectiveBase.refiLtv ?? BASE_DEFAULTS.refiLtv) !== (origBase.refiLtv ?? BASE_DEFAULTS.refiLtv)}
                        onChange={(nv) => setBase({ ...effectiveBase, refiLtv: nv })} />
                      <NumberRow field="refiDscr" label="Refinance DSCR" unit="x" value={effectiveBase.refiDscr ?? BASE_DEFAULTS.refiDscr}
                        changed={(effectiveBase.refiDscr ?? BASE_DEFAULTS.refiDscr) !== (origBase.refiDscr ?? BASE_DEFAULTS.refiDscr)}
                        onChange={(nv) => setBase({ ...effectiveBase, refiDscr: nv })} />
                    </div>
                  );
                })()}
              </Card>
              <div className="space-y-5">
                <Results r={r} role={role} />
                <div className="flex justify-end">
                  <InfoTip label="Underwriting benchmarks" lines={['Targets: 1.20x+ DSCR, 85% or fewer units to break even, 8–12% cash-on-cash, 75% or less total cost vs value after repairs.']} />
                </div>
              </div>
            </div>
          )}
        </>
      )}
      <BuildingNumbers base={effectiveBase} setBase={setBase} o={o} owner={owner} comps={comps} onOpenNumbers={onOpenNumbers} />
    </div>
  );
}
