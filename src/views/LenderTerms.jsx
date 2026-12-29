import { DictatedField } from '../components/Dictation.jsx';
import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase.js';
import { when } from '../lib/format.js';
import { lenderBoard } from '../lib/v63.js';
import { Card, CardTitle, Button, Empty, OverlayTrigger, GlossaryText as _GlossaryText } from '../components/Shell.jsx';

const GlossaryText = _GlossaryText || (({ text }) => text ?? null);
import { BASE_DEFAULTS, computeOpex, money, resolveCanonicalLaundry, resolveCanonicalOpex, resolveCapRate, resolveHoldMonths } from '../lib/dealmath.js';
import { buildLenderPackage, computeTermsOutcome, LENDER_LENSES, moneyCents } from '../lib/lenderModel.js';
import { buyerName, saveOrRenew } from '../lib/submissions.js';
import { isLegacyDeal } from '../lib/legacyDeal.js';


export const LENDER_PROGRAMS = {
  bridge: { label: 'Bridge' },
  private: { label: 'Private' },
  dscr: { label: 'DSCR' },
};

const LENDER_BOARD_LABELS = {
  ...LENDER_PROGRAMS,
  both: { label: 'Bridge & DSCR' },
  hard: { label: 'Hard Money' },
  traditional: { label: 'Traditional' },
};

export const LENDER_FIELDS = [
  { key: 'ltc', label: 'LTC (% of cost)', programs: ['bridge'], inputType: 'number', unit: '%', step: 5, min: 0, max: 100, placeholder: 'e.g. 90' },
  { key: 'ltv', label: 'Max LTV (% of value)', programs: ['dscr'], inputType: 'number', unit: '%', step: 5, min: 0, max: 100, presets: [75, 80], placeholder: 'e.g. 75' },
  { key: 'participation', label: 'Your participation', programs: ['private'], inputType: 'number', unit: '$', step: 5000, min: 0, placeholder: 'e.g. 50000' },
  { key: 'dscr', label: 'Minimum DSCR', programs: ['dscr'], inputType: 'choice', choices: ['1.00x', '1.10x', '1.15x', '1.20x', '1.25x'] },
  { key: 'rate', label: 'Interest rate', programs: ['bridge', 'private', 'dscr'], inputType: 'number', unit: '%', step: 0.25, min: 0, max: 30, placeholder: 'e.g. 10' },
  { key: 'points', label: 'Origination points', programs: ['bridge'], inputType: 'number', unit: 'pts', step: 0.25, min: 0, max: 10, placeholder: 'e.g. 1' },
  { key: 'processing', label: 'Processing fee', programs: ['bridge'], inputType: 'number', unit: '$', step: 100, min: 0, placeholder: 'e.g. 1295' },
  { key: 'amortization', label: 'Term & amortization', programs: ['dscr'], inputType: 'choice', choices: ['20 years', '25 years', '30 years'] },
  {
    key: 'term',
    label: 'Loan term',
    programs: ['bridge', 'private'],
    inputType: 'choice',
    choicesByProgram: {
      bridge: ['6 months', '12 months', '18 months', '24 months'],
      private: ['12 months, one 3-month extension', '6 months', '12 months', '18 months', '24 months'],
    },
  },
  {
    key: 'deferred_interest',
    label: 'Deferred interest',
    programs: ['bridge'],
    inputType: 'choice',
    choices: ['None', '1 month', '2 months', '3 months', '6 months'],
  },
  {
    key: 'rehab_draws',
    label: 'Rehab draws',
    programs: ['bridge'],
    inputType: 'choice',
    choices: ['In draws (non-Dutch)', 'In draws (Dutch)', 'At closing', 'No rehab funding'],
  },
  {
    key: 'draw_fee',
    label: 'Draw fee',
    programs: ['bridge'],
    inputType: 'number',
    unit: '$',
    unitSuffix: 'per draw',
    step: 50,
    min: 0,
    placeholder: 'e.g. 0',
  },
  {
    key: 'lien_position',
    label: 'Lien position',
    programs: ['private'],
    inputType: 'choice',
    choices: ['First-lien pooled', 'First-lien sole', 'Second-lien'],
  },
  {
    key: 'prepayment',
    label: 'Prepayment penalty',
    programs: ['bridge', 'dscr'],
    inputType: 'choice',
    choicesByProgram: {
      bridge: ['None', '1%', '2%', '3 months interest', '6 months interest'],
      dscr: ['None', '3-2-1', '5-4-3-2-1', 'Yield maintenance'],
    },
  },
  {
    key: 'refi_fees',
    label: 'Refi fees',
    programs: ['dscr'],
    inputType: 'text',
    placeholder: 'e.g. $15,000 flat',
  },
  {
    key: 'seasoning',
    label: 'Seasoning',
    programs: ['dscr'],
    inputType: 'choice',
    choices: ['None', '3 months', '6 months', '12 months'],
  },
];

export const EXTENSION_COUNTS = ['None', '1', '2', '3'];
export const EXTENSION_MONTHS = ['3 mo', '6 mo'];
export const EXTENSION_FEES = ['0%', '0.25%', '0.5%', '1%', '1.25%'];

export const COLLATERAL_QUESTION = {
  key: 'both_parcels',
  label: 'Both parcels (23 & 27 Charlotte)',
  prompt: 'Do you need both parcels, 23 and 27 Charlotte, as collateral?',
  choices: ['Yes', 'No'],
};

export const OPTIONAL_FIELDS = [
  { key: 'guarantee', label: 'Guarantee requirements', choices: ['Full recourse', 'Limited / carve-out', 'Non-recourse'] },
  { key: 'prepayment', label: 'Prepayment penalty', choices: ['None', '3-2-1', '5-4-3-2-1', 'Yield maintenance'] },
  { key: 'lockout', label: 'Lockout', choices: ['None', '3 months', '6 months', '12 months'] },
];

export const fieldsForProgram = (program) => LENDER_FIELDS.filter((f) => f.programs.includes(program));

export function fieldChoices(field, program) {
  if (!field) return [];
  return field.choicesByProgram?.[program] || field.choices || [];
}

export function formatExtensionSummary({ count, months, fee } = {}) {
  const c = String(count || '').trim();
  if (!c) return '';
  if (c === 'None') return 'None';
  const m = String(months || '').trim() || '3 mo';
  const f = String(fee || '').trim() || '0%';
  return `${c} × ${m} at ${f}`;
}

export function defaultBridgeExtensions(pkg) {
  const ext = pkg?.extension;
  if (!ext) return { count: 'None', months: '3 mo', fee: '0%' };
  return {
    count: ext.pillCount,
    months: ext.pillMonths,
    fee: ext.pillFee,
  };
}

export function parseExtensionSummary(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (/^none$/i.test(s)) return { count: 'None', months: '3 mo', fee: '0%' };
  const m = s.match(/^(\d+)\s*[×x]\s*(\d+)\s*(?:mo|months?)\s*at\s*([0-9.]+%)/i);
  if (!m) return null;
  return { count: m[1], months: `${m[2]} mo`, fee: m[3] };
}

function formatFieldOutput(field, raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (field?.inputType === 'number' && /^-?\d+(\.\d+)?$/.test(s)) {
    const n = Number(s);
    if (field.unit === '$') return field.unitSuffix ? `${money(n)} ${field.unitSuffix}` : money(n);
    if (field.unit === '%') return `${s}%`;
    if (field.unit === 'pts') return `${s} ${n === 1 ? 'point' : 'points'}`;
  }
  return s;
}

// Single-source asks derived per program tab. Each tab shows only its own lender's ask.
export function wantedTerms(program, guide, base, offer = null) {
  const pkg = buildLenderPackage({ base, offer, guide, lens: program });
  const pointsWord = pkg.pointsPct === 1 ? 'point' : 'points';
  const refiRate = base?.refiRate ?? BASE_DEFAULTS.refiRate;
  const refiYears = base?.refiYears ?? BASE_DEFAULTS.refiYears;
  const refiDscr = base?.refiDscr ?? BASE_DEFAULTS.refiDscr;
  const hasBridge = pkg.purchase > 0 || pkg.repairs > 0 || pkg.totalLoan > 0;

  let byKey = {};
  if (program === 'bridge') {
    byKey = {
      ...(hasBridge ? { ltc: `100% LTC · Loan ${money(pkg.totalLoan)} · $0 down` } : { ltc: '100% LTC · $0 down' }),
      rate: `${pkg.ratePct}% IO · non-Dutch · ${money(pkg.initialMonthlyInterest)}/mo at close`,
      points: `${pkg.pointsPct} ${pointsWord} · rolled into the loan · Fee ${money(pkg.points)}`,
      processing: `${money(pkg.processing)} · rolled into the loan`,
      term: `${pkg.loanTermMonths || pkg.termMonths} months`,
      deferred_interest: pkg.deferredMonths > 0 ? `${pkg.deferredMonths} months · rolled into the loan (due at payoff)` : 'None',
      rehab_draws: pkg.repairs > 0 ? `Repairs ${money(pkg.repairs)} in draws (non-Dutch)` : 'In draws (non-Dutch)',
      draw_fee: pkg.drawFeeDisplay,
      prepayment: pkg.prepayment,
    };
  } else if (program === 'private') {
    byKey = {
      participation: pkg.privatePool.totalFunds > 0
        ? `Min ${money(pkg.minParticipation)} · Pool ${money(pkg.privatePool.totalFunds)}`
        : `Min ${money(pkg.minParticipation)}`,
      rate: `${pkg.privatePool.ratePct}%`,
      term: pkg.privatePool.termSummary || '12 months, one 3-month extension. Paid off early at refinance, no prepayment penalty.',
      lien_position: 'First-lien pooled',
    };
  } else if (program === 'dscr') {
    const feesText = pkg.refiCheck.refiFeesPct > 0
      ? `${money(pkg.refiCheck.refiFeesFlat)} flat + ${pkg.refiCheck.refiFeesPct}%`
      : `${money(pkg.refiCheck.refiFeesFlat)} flat`;
    byKey = {
      ltv: pkg.value > 0 && pkg.refiCheck.newLoan > 0
        ? `${pkg.refiCheck.refiLtv}% LTV · Value ${money(pkg.value)} · Loan ${money(pkg.refiCheck.newLoan)}`
        : `${pkg.refiCheck.refiLtv}% LTV`,
      dscr: `${refiDscr}x`,
      rate: `${refiRate}%`,
      amortization: `${refiYears} years`,
      prepayment: 'None',
      refi_fees: pkg.refiCheck.newLoan > 0 && pkg.refiCheck.refiFeesPct > 0
        ? `${feesText} · Fee ${money(pkg.refiCheck.refiFeesTotal)}`
        : feesText,
      seasoning: `Once all ${pkg.units} units are rented`,
    };
  }

  const out = {};
  for (const f of fieldsForProgram(program)) {
    if (byKey[f.key]) out[f.label] = byKey[f.key];
  }
  return out;
}

const termTypes = (terms) => Object.entries(terms || {}).filter(([k]) => !k.startsWith('_'));

// Owner reads every lender by company; each lender reads only their own submission.
export function LenderBoard({ deal, me, refresh = 0, role = 'lender', embedded = false }) {
  const [rows, setRows] = useState(null);
  useEffect(() => {
    let live = true;
    supabase.from('commercial_lender_terms').select('*').eq('deal_id', deal.id).then(({ data, error }) => {
      if (!live) return;
      const list = error ? [] : lenderBoard(data);
      setRows(role === 'owner' ? list : list.filter((r) => r.lender_uid === me?.uid));
    });
    return () => { live = false; };
  }, [deal.id, refresh, role, me?.uid]);

  const content = rows === null ? <Empty>Loading…</Empty> : !rows.length ? <Empty>No terms submitted yet.</Empty> : (
    <ul className="grid gap-4 md:grid-cols-2">
      {rows.map((r) => (
        <li key={r.id} className="rounded-2xl border border-line bg-paper p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-lg font-semibold">
              {r.company_name}
              {r.terms?._contact && r.terms._contact !== r.company_name ? `, ${r.terms._contact}` : ''}
              {r.lender_uid === me?.uid ? ' (you)' : ''}
            </h3>
            <span className="text-sm text-ink" title={when(r.updated_at || r.created_at)}>{LENDER_BOARD_LABELS[r.lender_type]?.label || ''}</span>
          </div>
          {termTypes(r.terms).map(([type, fields]) => (
            <div key={type} className="mt-3">
              {termTypes(r.terms).length > 1 && <p className="text-sm font-semibold">{LENDER_BOARD_LABELS[type]?.label || type}</p>}
              <dl className="mt-1 space-y-1">
                {Object.entries(fields || {}).filter(([, v]) => String(v || '').trim()).map(([k, v]) => (
                  <div key={k} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] gap-3 text-base">
                    <dt className="text-ink-soft">{k}</dt>
                    <dd className="font-medium break-words">{v}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </li>
      ))}
    </ul>
  );

  if (embedded) return content;

  return (
    <Card>
      <CardTitle>{role === 'owner' ? 'Terms from every lender' : 'Your submitted terms'}</CardTitle>
      {content}
    </Card>
  );
}

export function resolveLenderIdentity(me, member = null, preview = false) {
  if (preview || me?.email === '__preview__') {
    return { name: '', company: '', hasRecordCompany: false };
  }
  const name = String(member?.display_name || me?.name || me?.email || '').trim();
  const company = String(member?.company || me?.company || '').trim();
  return { name, company, hasRecordCompany: company.length > 0 };
}

export function initialLenderName(me, preview, member = null) {
  return resolveLenderIdentity(me, member, preview).name;
}

export function isShortAsk(label, ask) {
  const l = String(label || '').trim();
  const a = String(ask || '').trim();
  return a.length > 0 && a.length <= 18 && (l.length + a.length) <= 34;
}

// Saved terms are stored formatted ("10.5%", "$1,299", "$225 per draw"). Number inputs need the bare number back,
// or a reloaded form shows those fields empty.
export function storedTermsToDrafts(terms) {
  const out = { ...(terms || {}) };
  for (const program of Object.keys(LENDER_PROGRAMS)) {
    const saved = out[program];
    if (!saved || typeof saved !== 'object') continue;
    const next = { ...saved };
    for (const f of fieldsForProgram(program)) {
      if (f.inputType !== 'number') continue;
      const raw = next[f.label];
      if (typeof raw !== 'string') continue;
      const m = raw.replace(/,/g, '').match(/-?\d+(\.\d+)?/);
      if (m) next[f.label] = m[0];
    }
    out[program] = next;
  }
  return out;
}

export function resolveTermValues(asks, progDraft) {
  return { ...(asks || {}), ...(progDraft || {}) };
}

export function isTermCountering(field, ask, progDraft, progEditing) {
  if (!ask) return false;
  if (progEditing?.[field.key]) return true;
  return Boolean(
    progDraft &&
    Object.prototype.hasOwnProperty.call(progDraft, field.label) &&
    progDraft[field.label] !== ask,
  );
}

export function openTermCounter(drafts, editing, program, field) {
  return {
    drafts: {
      ...(drafts || {}),
      [program]: { ...(drafts?.[program] || {}), [field.label]: '' },
    },
    editing: {
      ...(editing || {}),
      [program]: { ...(editing?.[program] || {}), [field.key]: true },
    },
  };
}

export function restoreTermAsk(drafts, editing, program, field) {
  const nextProgDraft = { ...(drafts?.[program] || {}) };
  delete nextProgDraft[field.label];
  const nextProgEditing = { ...(editing?.[program] || {}) };
  delete nextProgEditing[field.key];
  return {
    drafts: { ...(drafts || {}), [program]: nextProgDraft },
    editing: { ...(editing || {}), [program]: nextProgEditing },
  };
}

export function setTermAnswer(drafts, editing, program, label, value, fieldKey) {
  const nextDrafts = {
    ...(drafts || {}),
    [program]: { ...(drafts?.[program] || {}), [label]: value },
  };
  const nextEditing = fieldKey
    ? { ...(editing || {}), [program]: { ...(editing?.[program] || {}), [fieldKey]: true } }
    : editing;
  return { drafts: nextDrafts, editing: nextEditing };
}

export function isTermsFormComplete({ fields, values }) {
  return fields.every((f) => String(values?.[f.label] || '').trim().length > 0);
}

export function buildTermsSubmission({
  dealId,
  lenderUid,
  company,
  name,
  program,
  fields,
  values,
  extensions,
  existingTerms,
  nowIso = new Date().toISOString(),
}) {
  const cleanCompany = String(company || '').trim();
  const cleanName = String(name || '').trim();
  const storedCompany = cleanCompany || cleanName || 'Lender';
  const answered = {};
  for (const f of fields) {
    const formatted = formatFieldOutput(f, values?.[f.label]);
    if (formatted) answered[f.label] = formatted;
  }
  const extSummary = program === 'bridge' ? formatExtensionSummary(extensions) : '';
  if (extSummary) answered.Extensions = extSummary;
  const bothParcels = String(values?.[COLLATERAL_QUESTION.label] || '').trim();
  if (bothParcels) answered[COLLATERAL_QUESTION.label] = bothParcels;
  for (const opt of OPTIONAL_FIELDS) {
    if ((program === 'bridge' || program === 'private' || program === 'dscr') && opt.key === 'prepayment') continue;
    const val = String(values?.[opt.label] || '').trim();
    if (val) answered[opt.label] = val;
  }
  const extraNotes = String(values?.Questions || '').trim();
  const terms = {
    ...(existingTerms || {}),
    [program]: answered,
    ...(cleanName ? { _contact: cleanName } : {}),
  };
  const upsertRow = {
    deal_id: dealId,
    lender_uid: lenderUid,
    company_name: storedCompany,
    lender_type: program,
    terms,
    updated_at: nowIso,
  };
  const bodyLines = [...Object.entries(answered), ...(extraNotes ? [['Questions', extraNotes]] : [])]
    .map(([k, v]) => `${k}: ${v}`);
  const progLabel = LENDER_PROGRAMS[program]?.label || program;
  const who = cleanCompany && cleanName && cleanCompany !== cleanName
    ? `${cleanCompany}, ${cleanName}`
    : cleanCompany || cleanName || 'Lender';
  const body = `${who} · ${progLabel}\n${bodyLines.join('\n')}`;
  return { answered, terms, upsertRow, body };
}

function ChoicePills({ label, choices, value, preview, onSelect }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label={label}>
      {choices.map((choice) => {
        const active = value === choice;
        return (
          <button
            key={choice}
            type="button"
            aria-pressed={active}
            disabled={preview}
            onClick={() => onSelect(active ? '' : choice)}
            className={`min-h-[40px] rounded-full border px-3 py-1.5 text-sm font-medium transition ${
              active
                ? 'border-ink bg-ink text-white'
                : 'border-line bg-white text-ink hover:border-ink'
            } disabled:opacity-60`}
          >
            {choice}
          </button>
        );
      })}
    </div>
  );
}

export function LenderTermField({ field, program, ask, value, countering, preview, onOpenCounter, onRestoreAsk, onChange }) {
  if (ask && !countering) {
    if (isShortAsk(field.label, ask)) {
      return (
        <div
          data-ask-card={field.key}
          data-ask-layout="inline"
          className="flex items-center justify-between gap-2 rounded-xl border border-line bg-paper px-3 py-2"
        >
          <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="text-sm font-medium text-ink">
              {field.label} <span aria-hidden="true" className="text-red-700">*</span>
            </span>
            <span className="text-sm font-semibold text-ink tabular-nums">{ask}</span>
          </div>
          <button
            type="button"
            aria-label={`Change ${field.label}`}
            onClick={() => onOpenCounter(field)}
            className="min-h-[34px] shrink-0 rounded-full border border-line bg-white px-2.5 py-1 text-xs font-medium text-ink hover:border-ink"
          >
            Change
          </button>
        </div>
      );
    }
    return (
      <div
        data-ask-card={field.key}
        data-ask-layout="stacked"
        className="flex items-center justify-between gap-2.5 rounded-xl border border-line bg-paper px-3 py-2"
      >
        <div className="min-w-0 flex-1 space-y-0.5">
          <span className="block text-sm font-medium text-ink">
            {field.label} <span aria-hidden="true" className="text-red-700">*</span>
          </span>
          <div className="text-sm font-semibold leading-snug text-ink break-words whitespace-normal">{ask}</div>
        </div>
        <button
          type="button"
          aria-label={`Change ${field.label}`}
          onClick={() => onOpenCounter(field)}
          className="min-h-[34px] shrink-0 rounded-full border border-line bg-white px-2.5 py-1 text-xs font-medium text-ink hover:border-ink"
        >
          Change
        </button>
      </div>
    );
  }

  const val = value || '';
  const choices = fieldChoices(field, program);
  return (
    <div className="rounded-xl border border-ink/30 bg-white px-3 py-2.5 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={`lt-${field.key}`} className="min-w-[140px] flex-1 text-sm font-medium text-ink">
          {field.label} <span aria-hidden="true" className="text-red-700">*</span>
        </label>
        {ask && (
          <button
            type="button"
            onClick={() => onRestoreAsk(field)}
            className="min-h-[36px] shrink-0 px-1 text-xs font-medium text-ink underline underline-offset-4 hover:text-ink-soft"
          >
            Use ours
          </button>
        )}
      </div>
      {field.inputType === 'choice' && choices.length > 0 ? (
        <div id={`lt-${field.key}`}>
          <ChoicePills
            label={field.label}
            choices={choices}
            value={val}
            preview={preview}
            onSelect={(next) => onChange(field.label, next, ask ? field.key : undefined)}
          />
        </div>
      ) : field.inputType === 'text' ? (
        <input
          id={`lt-${field.key}`}
          type="text"
          required
          aria-label={field.label}
          disabled={preview}
          placeholder={field.placeholder || ''}
          value={val}
          onChange={(e) => onChange(field.label, e.target.value, ask ? field.key : undefined)}
          className="min-h-[42px] w-full rounded-xl border border-line bg-white px-3 text-sm outline-none focus:border-ink"
        />
      ) : (
        <div className="space-y-2">
          {Array.isArray(field.presets) && field.presets.length > 0 && (
            <div className="flex flex-wrap gap-1.5" role="group" aria-label={`${field.label} quick options`}>
              {field.presets.map((preset) => {
                const presetStr = String(preset);
                const active = String(val).trim() === presetStr;
                return (
                  <button
                    key={preset}
                    type="button"
                    disabled={preview}
                    onClick={() => onChange(field.label, presetStr, ask ? field.key : undefined)}
                    className={`min-h-[36px] rounded-full border px-3 py-1 text-xs font-medium transition ${
                      active
                        ? 'border-ink bg-ink text-white'
                        : 'border-line bg-white text-ink hover:border-ink'
                    } disabled:opacity-60`}
                  >
                    {preset}{field.unit || ''}
                  </button>
                );
              })}
            </div>
          )}
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              {field.unit === '$' && (
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-ink-soft">$</span>
              )}
              <input
                id={`lt-${field.key}`}
                type="number"
                inputMode="decimal"
                required
                min={field.min ?? 0}
                max={field.max}
                step={field.step ?? 'any'}
                aria-label={field.label}
                disabled={preview}
                placeholder={field.placeholder || ''}
                value={val}
                onChange={(e) => onChange(field.label, e.target.value, ask ? field.key : undefined)}
                className={`min-h-[42px] w-full rounded-xl border border-line bg-white text-sm outline-none focus:border-ink ${
                  field.unit === '$' ? 'pl-7 pr-3' : 'px-3'
                }`}
              />
            </div>
            {((field.unit && field.unit !== '$') || field.unitSuffix) && (
              <span className="shrink-0 text-sm font-medium text-ink-soft">{field.unitSuffix || field.unit}</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default function LenderTerms({
  deal,
  me,
  member = null,
  preview,
  guide = null,
  base = null,
  offer = null,
  lenderLens = null,
  onLensChange = null,
  hideProgramTabs = false,
  rent: controlledRent = null,
  onRentChange = null,
  unitsRented: controlledUnits = null,
  onUnitsRentedChange = null,
  defaultRent = null,
  holdMonths: controlledHoldMonths = null,
  defaultHoldMonths = null,
  onHoldMonthsChange = null,
  mgmtFeePct: controlledMgmtFeePct = null,
  defaultMgmtFeePct = null,
  onMgmtFeePctChange = null,
  focusRequest = null,
}) {
  const identity = resolveLenderIdentity(me, member, preview);
  const controlledProgram = lenderLens && LENDER_PROGRAMS[LENDER_LENSES[lenderLens]?.program]
    ? LENDER_LENSES[lenderLens].program
    : null;
  const [internalProgram, setInternalProgram] = useState(() => controlledProgram || 'bridge');
  const [savedType, setSavedType] = useState(null);
  const [drafts, setDrafts] = useState({});
  const [editing, setEditing] = useState({});
  const [extDraft, setExtDraft] = useState(null);
  const [company, setCompany] = useState(() => identity.company);
  const [name, setName] = useState(() => identity.name);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [termsInputId, setTermsInputId] = useState({});
  const [mine, setMine] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const [extrasOpen, setExtrasOpen] = useState({ ext: false, collateral: false, outcome: false, test: false, notes: false, board: false });
  const mr = guide?.rentValue?.marketRange || null;
  const minRent = Math.round(mr?.low ?? base?.marketRentLow ?? 780);
  const maxRent = Math.round(mr?.high ?? base?.marketRentHigh ?? 1115);
  const resolvedDefaultRent = Math.round(defaultRent ?? mr?.defaultRent ?? base?.rent ?? 1000);
  const [internalRent, setInternalRent] = useState(resolvedDefaultRent);
  const [internalUnits, setInternalUnits] = useState(10);
  const [testParticipation, setTestParticipation] = useState(null);
  const opexSrc = typeof resolveCanonicalOpex === 'function'
    ? resolveCanonicalOpex(base, null, guide)
    : (base?.opex || guide?.opex || null);
  const laundrySrc = typeof resolveCanonicalLaundry === 'function'
    ? resolveCanonicalLaundry(base, null, guide)
    : (base?.laundry || guide?.laundry || opexSrc?.laundry || null);
  const resolvedDefaultHold = defaultHoldMonths !== null && defaultHoldMonths !== undefined && Number.isFinite(+defaultHoldMonths)
    ? Math.max(6, Math.min(18, Math.round(+defaultHoldMonths)))
    : (typeof resolveHoldMonths === 'function'
        ? resolveHoldMonths({ base, guide })
        : (base?.holdMonths ?? guide?.refi?.month ?? 12));
  const fallbackOpexCalc = opexSrc && typeof computeOpex === 'function'
    ? computeOpex({
        opex: opexSrc,
        laundry: laundrySrc,
        units: 10,
        rentedUnits: 10,
        grossRentMonthly: 10 * resolvedDefaultRent,
        applyVacancy: true,
        capRate: typeof resolveCapRate === 'function' ? resolveCapRate(base?.valueCapRate ?? opexSrc?.capRate) : 9,
      })
    : null;
  const resolvedDefaultMgmt = defaultMgmtFeePct !== null && defaultMgmtFeePct !== undefined && Number.isFinite(+defaultMgmtFeePct)
    ? +defaultMgmtFeePct
    : (fallbackOpexCalc?.displayMgmtFeePct ?? opexSrc?.mgmtFeePct ?? 0);
  const [internalHold, setInternalHold] = useState(resolvedDefaultHold);
  const [internalMgmt, setInternalMgmt] = useState(null);
  const activeRent = controlledRent !== null && controlledRent !== undefined && Number.isFinite(+controlledRent)
    ? +controlledRent
    : internalRent;
  const setActiveRent = typeof onRentChange === 'function' ? onRentChange : setInternalRent;
  const activeUnits = controlledUnits !== null && controlledUnits !== undefined && Number.isFinite(+controlledUnits)
    ? +controlledUnits
    : internalUnits;
  const setActiveUnits = typeof onUnitsRentedChange === 'function' ? onUnitsRentedChange : setInternalUnits;
  const activeHold = controlledHoldMonths !== null && controlledHoldMonths !== undefined && Number.isFinite(+controlledHoldMonths)
    ? Math.max(6, Math.min(18, Math.round(+controlledHoldMonths)))
    : internalHold;
  const setActiveHold = typeof onHoldMonthsChange === 'function' ? onHoldMonthsChange : setInternalHold;
  const activeMgmt = controlledMgmtFeePct !== null && controlledMgmtFeePct !== undefined && Number.isFinite(+controlledMgmtFeePct)
    ? +controlledMgmtFeePct
    : (internalMgmt !== null ? internalMgmt : resolvedDefaultMgmt);
  const setActiveMgmt = typeof onMgmtFeePctChange === 'function' ? onMgmtFeePctChange : setInternalMgmt;
  const [draftHold, setDraftHold] = useState(() => String(activeHold));
  const [draftMgmt, setDraftMgmt] = useState(() => String(activeMgmt));

  useEffect(() => {
    setDraftHold(String(activeHold));
  }, [activeHold]);

  useEffect(() => {
    setDraftMgmt(String(activeMgmt));
  }, [activeMgmt]);

  useEffect(() => {
    if (!focusRequest?.seq) return;
    setExtrasOpen((p) => ({ ...p, test: true }));
    if (focusRequest.field && typeof document !== 'undefined' && typeof requestAnimationFrame !== 'undefined') {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          const el = document.getElementById(`lender-test-${focusRequest.field}`);
          if (el) {
            el.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
            el.focus?.();
          }
        });
      });
    }
  }, [focusRequest?.seq, focusRequest?.field]);

  useEffect(() => {
    if (identity.name) setName((cur) => cur || identity.name);
    if (identity.hasRecordCompany) setCompany(identity.company);
  }, [identity.name, identity.company, identity.hasRecordCompany]);

  const isControlled = typeof onLensChange === 'function' && Boolean(controlledProgram);
  const program = isControlled ? controlledProgram : internalProgram;

  const selectProgram = (nextProg) => {
    setStatus('');
    if (isControlled) onLensChange(nextProg);
    else setInternalProgram(nextProg);
  };

  useEffect(() => {
    if (!isControlled && !savedType && controlledProgram) {
      setInternalProgram(controlledProgram);
    }
  }, [isControlled, controlledProgram, savedType]);

  const pkg = buildLenderPackage({ base, offer, guide, lens: program });
  const defaultExt = defaultBridgeExtensions(pkg);
  const ext = extDraft || defaultExt;
  const fields = fieldsForProgram(program);
  const asks = wantedTerms(program, guide, base, offer);
  const progDraft = drafts[program] || {};
  const progEditing = editing[program] || {};
  const values = resolveTermValues(asks, progDraft);

  useEffect(() => {
    if (preview || !me?.uid) return;
    supabase.from('commercial_lender_terms').select('*').eq('deal_id', deal.id).eq('lender_uid', me.uid).maybeSingle().then(({ data }) => {
      if (!data) return;
      setMine(data);
      const recordName = identity.name || data.terms?._contact || '';
      if (data.company_name && !identity.hasRecordCompany && data.company_name !== recordName) {
        setCompany(data.company_name);
      }
      if (data.terms?._contact) setName(data.terms._contact);
      if (LENDER_PROGRAMS[data.lender_type]) {
        setSavedType(data.lender_type);
        if (!isControlled) setInternalProgram(data.lender_type);
      }
      setDrafts(storedTermsToDrafts(data.terms));
      const parsedExt = parseExtensionSummary(data.terms?.bridge?.Extensions);
      if (parsedExt) setExtDraft(parsedExt);
    });
  }, [deal.id, me?.uid, preview, isControlled, identity.hasRecordCompany, identity.name]);

  const setAnswer = (label, value, fieldKey) => {
    setDrafts((prev) => setTermAnswer(prev, null, program, label, value).drafts);
    if (fieldKey) {
      setEditing((prev) => ({
        ...prev,
        [program]: { ...(prev[program] || {}), [fieldKey]: true },
      }));
    }
  };

  const openCounter = (field) => {
    const next = openTermCounter(drafts, editing, program, field);
    setDrafts(next.drafts);
    setEditing(next.editing);
    if (!preview && typeof document !== 'undefined') {
      requestAnimationFrame(() => document.getElementById(`lt-${field.key}`)?.focus());
    }
  };

  const restoreAsk = (field) => {
    const next = restoreTermAsk(drafts, editing, program, field);
    setDrafts(next.drafts);
    setEditing(next.editing);
  };

  const allAnswered = isTermsFormComplete({ fields, values });

  const send = async (e) => {
    e.preventDefault();
    if (preview || busy || !allAnswered) return;
    setBusy(true);
    try {
      const { upsertRow, body } = buildTermsSubmission({
        dealId: deal.id,
        lenderUid: me.uid,
        company,
        name,
        program,
        fields,
        values,
        extensions: ext,
        existingTerms: mine?.terms,
      });
      const saved = await supabase.from('commercial_lender_terms').upsert(
        upsertRow,
        { onConflict: 'deal_id,lender_uid' },
      ).select().maybeSingle();
      if (saved.data) setMine(saved.data);
      // Saving is sending: the buyer sees these terms in Team Input right away.
      const { row: inputRow, error } = await saveOrRenew(deal, {
        id: termsInputId[program] || null,
        kind: 'terms',
        title: [company, name].map((x) => String(x || '').trim()).filter(Boolean).join(', '),
        body: String(values?.Questions || '').trim().slice(0, 4000),
        data: { program, program_label: LENDER_PROGRAMS[program].label, fields: upsertRow.terms?.[program] || {}, summary: body },
      });
      if (inputRow?.id) setTermsInputId((prev) => ({ ...prev, [program]: inputRow.id }));
      setStatus(saved.error && error ? 'Did not save. Try again.'
        : saved.error ? `${buyerName()} has your terms, but your copy did not save. Try again.`
        : error ? `Terms saved, but did not reach ${buyerName()}: ${error}`
        : `Saved. ${buyerName()} sees your terms now.`);
      setRefresh((n) => n + 1);
    } catch {
      setStatus('Not sent. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const legacy = isLegacyDeal(deal);
  const badgeTitle = legacy ? '23 & 27 Charlotte' : (String(deal?.title || deal?.address || '').trim() || 'Subject property');

  const summaryBadge = program === 'private'
    ? `${money(pkg.privatePool.totalFunds)} pool · ${money(pkg.minParticipation)} min`
    : program === 'dscr'
      ? `${pkg.refiCheck.refiLtv}% LTV · Value ${money(pkg.value)} · Loan ${money(pkg.refiCheck.newLoan)}`
      : `${money(pkg.totalLoan)} · 100% LTC`;

  const visibleOptionalFields = OPTIONAL_FIELDS.filter(
    (opt) => !((program === 'bridge' || program === 'private' || program === 'dscr') && opt.key === 'prepayment'),
  );

  return (
    <div className="space-y-5">
      <Card>
        <CardTitle>{LENDER_PROGRAMS[program].label} terms</CardTitle>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          {!hideProgramTabs && (
            <div role="tablist" aria-label="Loan program" className="inline-flex rounded-xl border border-line bg-paper p-1">
              {Object.entries(LENDER_PROGRAMS).map(([k, x]) => {
                const active = k === program;
                return (
                  <button
                    key={k}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => selectProgram(k)}
                    className={`min-h-[40px] rounded-lg px-4 py-1.5 text-sm font-medium transition ${
                      active ? 'bg-ink text-white' : 'text-ink-soft hover:text-ink'
                    }`}
                  >
                    <span className="capitalize">{x.label}</span>
                  </button>
                );
              })}
            </div>
          )}
          <span className="rounded-full bg-paper px-3 py-1 text-xs font-medium text-ink">
            {badgeTitle} · {pkg.units} units · {summaryBadge}
          </span>
        </div>

        <div role="tabpanel">
          <form onSubmit={send} className="space-y-4">
            {/* Group 1: Optional company only when member record has no company */}
            {!identity.hasRecordCompany && (
              <label className="block text-sm font-medium text-ink">
                Company (optional)
                <input
                  autoComplete="organization"
                  disabled={preview}
                  maxLength={160}
                  value={company}
                  onChange={(e) => setCompany(e.target.value)}
                  placeholder="Company or lender name"
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-line bg-white px-3 py-2 text-sm font-normal outline-none focus:border-ink"
                />
              </label>
            )}

            {/* Group 2: Loan terms (program-specific asks, 1-tap Change) */}
            <div className="space-y-2">
              <div className="text-xs font-semibold uppercase tracking-wider text-ink-soft">Loan terms</div>
              <div className="grid gap-2 sm:grid-cols-2">
                {fields.map((f) => {
                  const ask = asks[f.label] || '';
                  const countering = isTermCountering(f, ask, progDraft, progEditing);
                  return (
                    <LenderTermField
                      key={`${program}:${f.key}`}
                      field={f}
                      program={program}
                      ask={ask}
                      value={values[f.label] || ''}
                      countering={countering}
                      preview={preview}
                      onOpenCounter={openCounter}
                      onRestoreAsk={restoreAsk}
                      onChange={setAnswer}
                    />
                  );
                })}
              </div>
            </div>

            {/* Group 3: Extensions (Bridge only) */}
            {program === 'bridge' && (
              <div className="rounded-xl border border-line bg-paper p-3">
                <button
                  type="button"
                  aria-expanded={extrasOpen.ext}
                  data-terms-group="extension"
                  onClick={() => setExtrasOpen((p) => ({ ...p, ext: !p.ext }))}
                  className="flex min-h-[36px] w-full items-center justify-between gap-2 text-left text-xs font-semibold uppercase tracking-wider text-ink-soft"
                >
                  <span className="flex items-center gap-1.5">
                    <span aria-hidden="true">{extrasOpen.ext ? '▴' : '▾'}</span>
                    <span>Extension options</span>
                  </span>
                  <span className="font-medium normal-case text-ink">
                    {ext.count === 'None' ? 'None' : `${ext.count} × ${ext.months} (${ext.fee})`}
                  </span>
                </button>
                {extrasOpen.ext && (
                  <div className="mt-2.5 grid gap-3 border-t border-line pt-2.5 sm:grid-cols-3">
                    <div className="space-y-1.5">
                      <div className="text-sm font-medium text-ink">Number of extensions</div>
                      <ChoicePills
                        label="Number of extensions"
                        choices={EXTENSION_COUNTS}
                        value={ext.count}
                        preview={preview}
                        onSelect={(next) => setExtDraft((prev) => ({ ...(prev || defaultExt), count: next }))}
                      />
                    </div>
                    {ext.count && ext.count !== 'None' && (
                      <>
                        <div className="space-y-1.5">
                          <div className="text-sm font-medium text-ink">Months each</div>
                          <ChoicePills
                            label="Months each"
                            choices={EXTENSION_MONTHS}
                            value={ext.months}
                            preview={preview}
                            onSelect={(next) => setExtDraft((prev) => ({ ...(prev || defaultExt), months: next || defaultExt.months }))}
                          />
                        </div>
                        <div className="space-y-1.5">
                          <div className="text-sm font-medium text-ink">Fee per extension</div>
                          <ChoicePills
                            label="Fee per extension"
                            choices={EXTENSION_FEES}
                            value={ext.fee}
                            preview={preview}
                            onSelect={(next) => setExtDraft((prev) => ({ ...(prev || defaultExt), fee: next || defaultExt.fee }))}
                          />
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Group 4: Collateral & Optional terms */}
            <div className="rounded-xl border border-line bg-paper p-3">
              <button
                type="button"
                aria-expanded={extrasOpen.collateral}
                data-terms-group="collateral"
                onClick={() => setExtrasOpen((p) => ({ ...p, collateral: !p.collateral }))}
                className="flex min-h-[36px] w-full items-center justify-between gap-2 text-left text-xs font-semibold uppercase tracking-wider text-ink-soft"
              >
                <span className="flex items-center gap-1.5">
                  <span aria-hidden="true">{extrasOpen.collateral ? '▴' : '▾'}</span>
                  <span>{legacy ? 'Collateral & optional terms' : 'Optional terms'}</span>
                </span>
                <span className="font-medium normal-case text-ink">
                  {(legacy && values[COLLATERAL_QUESTION.label]) || 'Optional'}
                </span>
              </button>
              {extrasOpen.collateral && (
                <div className="mt-2.5 space-y-3 border-t border-line pt-2.5">
                  {legacy && (
                    <div className="space-y-1.5">
                      <div className="text-sm font-medium text-ink">{COLLATERAL_QUESTION.prompt}</div>
                      <ChoicePills
                        label={COLLATERAL_QUESTION.prompt}
                        choices={COLLATERAL_QUESTION.choices}
                        value={values[COLLATERAL_QUESTION.label] || ''}
                        preview={preview}
                        onSelect={(next) => setAnswer(COLLATERAL_QUESTION.label, next)}
                      />
                    </div>
                  )}
                  <div className={`grid gap-3 ${visibleOptionalFields.length === 2 ? 'sm:grid-cols-2' : 'sm:grid-cols-3'}`}>
                    {visibleOptionalFields.map((opt) => (
                      <div key={opt.key} className="space-y-1.5">
                        <div className="text-sm font-medium text-ink">{opt.label}</div>
                        <ChoicePills
                          label={opt.label}
                          choices={opt.choices}
                          value={values[opt.label] || ''}
                          preview={preview}
                          onSelect={(next) => setAnswer(opt.label, next)}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <label className="block text-sm font-medium text-ink">
              Questions or document requests (optional)
              <DictatedField
                as="textarea"
                aria-label="Questions or document requests"
                disabled={preview}
                value={values.Questions || ''}
                maxLength={1000}
                onChange={(e) => setAnswer('Questions', e.target.value)}
                className="mt-1 w-full rounded-xl border border-line bg-white p-3 font-normal"
              />
            </label>

            {/* How it works out: collapsed by default, recalculates instantaneously when any term or slider changes */}
            {(() => {
              const privateMax = Math.max(pkg.minParticipation || 20000, Math.round(pkg.privatePool.totalFunds || pkg.minParticipation || 20000));
              const activeShare = testParticipation !== null ? testParticipation : pkg.minParticipation;
              const outcomeBase = {
                ...(base || {}),
                ...(onHoldMonthsChange ? {} : { holdMonths: activeHold, bridgeTermMonths: activeHold }),
                ...(!onMgmtFeePctChange && internalMgmt !== null ? { opex: { ...(opexSrc || {}), mgmtFeePct: internalMgmt } } : {}),
              };
              const outcome = computeTermsOutcome({
                pkg,
                base: outcomeBase,
                offer,
                guide,
                lens: program,
                termValues: values,
                rent: activeRent,
                unitsRented: activeUnits,
                participation: program === 'private' ? activeShare : null,
              });
              const mgmtChanged = Math.abs(activeMgmt - resolvedDefaultMgmt) > 1e-6;
              const holdChanged = activeHold !== resolvedDefaultHold;
              const slidersTouched = Math.round(activeRent) !== Math.round(resolvedDefaultRent)
                || activeUnits !== pkg.units
                || holdChanged
                || mgmtChanged
                || (program === 'private' && testParticipation !== null && testParticipation !== pkg.minParticipation);
              const stepHold = (dir) => {
                const next = Math.max(6, Math.min(18, Math.round(activeHold + dir)));
                setActiveHold(next);
              };
              const stepMgmt = (dir) => {
                const next = Math.max(0, Math.min(15, Math.round((activeMgmt + dir * 0.1) * 10) / 10));
                setActiveMgmt(next);
              };
              return (
                <>
                  <div className="rounded-xl border border-line bg-paper p-3">
                    <button
                      type="button"
                      aria-expanded={Boolean(extrasOpen.outcome)}
                      data-terms-group="how-it-works"
                      onClick={() => setExtrasOpen((p) => ({ ...p, outcome: !p.outcome }))}
                      className="flex min-h-[40px] w-full items-center justify-between gap-2 text-left"
                    >
                      <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-ink-soft">
                        <span aria-hidden="true">{extrasOpen.outcome ? '▴' : '▾'}</span>
                        <span>How it works out</span>
                      </span>
                      <span className="text-sm font-semibold tabular-nums text-ink">
                        {outcome.paymentLabel} · {outcome.dscrLabel}
                      </span>
                    </button>
                    {extrasOpen.outcome && (
                      <div className="mt-3 space-y-2.5 border-t border-line pt-3">
                        <dl data-terms-outcome className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                          <div className="rounded-xl bg-white p-2.5">
                            <dt className="text-xs text-ink-soft">Payment</dt>
                            <dd className="mt-1 font-display text-lg font-semibold tabular-nums text-ink">
                              <OverlayTrigger lines={outcome.paymentOverlay}>{outcome.paymentLabel}</OverlayTrigger>
                            </dd>
                          </div>
                          <div className="rounded-xl bg-white p-2.5">
                            <dt className="text-xs text-ink-soft"><GlossaryText text="DSCR" /></dt>
                            <dd className="mt-1 font-display text-lg font-semibold tabular-nums text-ink">
                              <OverlayTrigger lines={outcome.dscrOverlay}>{outcome.dscrLabel}</OverlayTrigger>
                            </dd>
                          </div>
                          <div className="rounded-xl bg-white p-2.5">
                            <dt className="text-xs text-ink-soft">Cash flow</dt>
                            <dd className={`mt-1 font-display text-lg font-semibold tabular-nums ${outcome.cashFlowMonthly >= 0 ? 'text-good' : 'text-amber-800'}`}>
                              <OverlayTrigger lines={outcome.cashFlowOverlay} className={outcome.cashFlowMonthly >= 0 ? 'text-good' : 'text-amber-800'}>
                                {outcome.cashFlowLabel}
                              </OverlayTrigger>
                            </dd>
                          </div>
                          <div className="rounded-xl bg-white p-2.5">
                            <dt className="text-xs text-ink-soft">Payoff</dt>
                            <dd className="mt-1 font-display text-lg font-semibold tabular-nums text-ink">
                              <OverlayTrigger lines={outcome.payoffOverlay}>{outcome.payoffLabel}</OverlayTrigger>
                            </dd>
                          </div>
                          {program === 'bridge' && outcome.downPayment > 0 && (
                            <div className="rounded-xl bg-white p-2.5">
                              <dt className="text-xs text-ink-soft">Cash down</dt>
                              <dd className="mt-1 font-display text-lg font-semibold tabular-nums text-amber-800">
                                {money(outcome.downPayment)}
                              </dd>
                            </div>
                          )}
                          {program === 'dscr' && outcome.shortfall > 0 && (
                            <div className="rounded-xl bg-white p-2.5">
                              <dt className="text-xs text-ink-soft">Funding shortfall</dt>
                              <dd className="mt-1 font-display text-lg font-semibold tabular-nums text-amber-800">
                                {money(outcome.shortfall)}
                              </dd>
                            </div>
                          )}
                        </dl>
                        {outcome.unmodeledTerms?.length > 0 && (
                          <div className="flex items-center justify-end">
                            <OverlayTrigger
                              lines={outcome.unmodeledTerms.map((t) => `${t.label}: ${t.reason}`)}
                              className="rounded-full border border-line bg-white px-2.5 py-1 text-xs font-medium text-ink-soft"
                            >
                              Not modeled ({outcome.unmodeledTerms.length})
                            </OverlayTrigger>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Test the numbers: collapsed by default, shared rent + units-rented sliders */}
                  <div className="rounded-xl border border-line bg-paper p-3">
                    <button
                      type="button"
                      aria-expanded={Boolean(extrasOpen.test)}
                      data-terms-group="test-numbers"
                      onClick={() => setExtrasOpen((p) => ({ ...p, test: !p.test }))}
                      className="flex min-h-[40px] w-full items-center justify-between gap-2 text-left"
                    >
                      <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-ink-soft">
                        <span aria-hidden="true">{extrasOpen.test ? '▴' : '▾'}</span>
                        <span>Test the numbers</span>
                      </span>
                      <span className="text-sm font-medium tabular-nums text-ink">
                        {money(activeRent)}/mo · {activeUnits}/{pkg.units} units · {activeHold} mo · Mgmt {activeMgmt}%
                      </span>
                    </button>
                    {extrasOpen.test && (
                      <div data-terms-test-sliders className="mt-3 space-y-4 border-t border-line pt-3">
                        <div className="grid gap-3 sm:grid-cols-2">
                          <label className="flex min-h-[44px] items-center justify-between gap-2 rounded-xl bg-white px-3 py-2">
                            <span className={`text-sm ${holdChanged ? 'font-medium text-ink' : 'text-ink-soft'}`}>Hold months</span>
                            <span className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                aria-label="Decrease Hold months"
                                onClick={() => stepHold(-1)}
                                className="h-9 w-9 rounded-lg border border-line bg-white text-sm text-ink-soft hover:bg-warm-soft"
                              >
                                −
                              </button>
                              <input
                                id="lender-test-holdMonths"
                                data-lender-input="holdMonths"
                                type="number"
                                inputMode="numeric"
                                aria-label="Hold months"
                                min={6}
                                max={18}
                                step={1}
                                value={draftHold}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  setDraftHold(raw);
                                  if (raw === '') return;
                                  const n = +raw;
                                  if (!Number.isFinite(n)) return;
                                  setActiveHold(Math.max(6, Math.min(18, Math.round(n))));
                                }}
                                onBlur={() => {
                                  const n = +draftHold;
                                  if (draftHold === '' || !Number.isFinite(n) || n < 6 || n > 18) {
                                    setDraftHold(String(activeHold));
                                  }
                                }}
                                className="h-9 w-16 rounded-lg border border-line bg-white px-2 text-right text-sm font-semibold tabular-nums text-ink outline-none focus:border-ink"
                              />
                              <span className="w-5 text-xs text-ink-soft">mo</span>
                              <button
                                type="button"
                                aria-label="Increase Hold months"
                                onClick={() => stepHold(1)}
                                className="h-9 w-9 rounded-lg border border-line bg-white text-sm text-ink-soft hover:bg-warm-soft"
                              >
                                +
                              </button>
                            </span>
                          </label>

                          <label className="flex min-h-[44px] items-center justify-between gap-2 rounded-xl bg-white px-3 py-2">
                            <span className={`text-sm ${mgmtChanged ? 'font-medium text-ink' : 'text-ink-soft'}`}>Management %</span>
                            <span className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                aria-label="Decrease Management %"
                                onClick={() => stepMgmt(-1)}
                                className="h-9 w-9 rounded-lg border border-line bg-white text-sm text-ink-soft hover:bg-warm-soft"
                              >
                                −
                              </button>
                              <input
                                id="lender-test-mgmtFeePct"
                                data-lender-input="mgmtFeePct"
                                type="number"
                                inputMode="decimal"
                                aria-label="Management %"
                                min={0}
                                max={15}
                                step={0.1}
                                value={draftMgmt}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  setDraftMgmt(raw);
                                  if (raw === '') return;
                                  const n = +raw;
                                  if (!Number.isFinite(n)) return;
                                  setActiveMgmt(Math.max(0, Math.min(15, n)));
                                }}
                                onBlur={() => {
                                  const n = +draftMgmt;
                                  if (draftMgmt === '' || !Number.isFinite(n) || n < 0 || n > 15) {
                                    setDraftMgmt(String(activeMgmt));
                                  }
                                }}
                                className="h-9 w-16 rounded-lg border border-line bg-white px-2 text-right text-sm font-semibold tabular-nums text-ink outline-none focus:border-ink"
                              />
                              <span className="w-5 text-xs text-ink-soft">%</span>
                              <button
                                type="button"
                                aria-label="Increase Management %"
                                onClick={() => stepMgmt(1)}
                                className="h-9 w-9 rounded-lg border border-line bg-white text-sm text-ink-soft hover:bg-warm-soft"
                              >
                                +
                              </button>
                            </span>
                          </label>
                        </div>

                        <div>
                          <label htmlFor="market-rent-what-if" className="flex items-center justify-between text-sm font-medium text-ink">
                            <span>What if rent is</span>
                            <span className="font-semibold tabular-nums">{money(activeRent)}/mo</span>
                          </label>
                          <input
                            id="market-rent-what-if"
                            type="range"
                            min={minRent}
                            max={Math.max(minRent, maxRent)}
                            step={1}
                            value={Math.min(Math.max(minRent, activeRent), Math.max(minRent, maxRent))}
                            onChange={(e) => setActiveRent(+e.target.value)}
                            className="mt-2 w-full accent-ink"
                          />
                          <div className="mt-1 flex items-center justify-between text-xs tabular-nums text-ink-soft">
                            <span>{money(minRent)}</span>
                            <button type="button" onClick={() => setActiveRent(resolvedDefaultRent)} className="underline decoration-dotted underline-offset-4 hover:text-ink">
                              {money(resolvedDefaultRent)}
                            </button>
                            <span>{money(Math.max(minRent, maxRent))}</span>
                          </div>
                        </div>

                        <div>
                          <label htmlFor="units-rented-what-if" className="flex items-center justify-between text-sm font-medium text-ink">
                            <span>Units rented</span>
                            <span className="font-semibold tabular-nums">{activeUnits} of {pkg.units}</span>
                          </label>
                          <input
                            id="units-rented-what-if"
                            type="range"
                            min={0}
                            max={pkg.units}
                            step={1}
                            value={activeUnits}
                            onChange={(e) => setActiveUnits(+e.target.value)}
                            className="mt-2 w-full accent-ink"
                          />
                          <div className="mt-1 flex items-center justify-between text-xs tabular-nums text-ink-soft">
                            <span>0</span>
                            <span>{Math.round(pkg.units / 2)}</span>
                            <span>{pkg.units}</span>
                          </div>
                        </div>

                        {program === 'private' && (
                          <div>
                            <label htmlFor="private-share-what-if" className="flex items-center justify-between text-sm font-medium text-ink">
                              <span>Your share</span>
                              <span className="font-semibold tabular-nums">{money(activeShare)} · {moneyCents(outcome.payment)}/mo</span>
                            </label>
                            <input
                              id="private-share-what-if"
                              type="range"
                              min={pkg.minParticipation}
                              max={privateMax}
                              step={5000}
                              value={Math.min(privateMax, Math.max(pkg.minParticipation, activeShare))}
                              onChange={(e) => setTestParticipation(+e.target.value)}
                              className="mt-2 w-full accent-ink"
                            />
                            <div className="mt-1 flex items-center justify-between text-xs tabular-nums text-ink-soft">
                              <span>{money(pkg.minParticipation)}</span>
                              <span>{money(privateMax)}</span>
                            </div>
                          </div>
                        )}

                        <dl className="grid grid-cols-2 gap-2 text-sm tabular-nums sm:grid-cols-4">
                          <div className="rounded-xl bg-white p-2.5">
                            <dt className="text-xs text-ink-soft">Rent in /mo</dt>
                            <dd className="font-semibold text-ink">{money(outcome.rentMo)}</dd>
                          </div>
                          <div className="rounded-xl bg-white p-2.5">
                            <dt className="text-xs text-ink-soft">Cash flow</dt>
                            <dd className={`font-semibold ${outcome.cashFlowMonthly >= 0 ? 'text-good' : 'text-amber-800'}`}>{outcome.cashFlowLabel}</dd>
                          </div>
                          <div className="rounded-xl bg-white p-2.5">
                            <dt className="text-xs text-ink-soft"><GlossaryText text="DSCR" /></dt>
                            <dd className="font-semibold text-ink">{outcome.dscrLabel}</dd>
                          </div>
                          <div className="rounded-xl bg-white p-2.5">
                            <dt className="text-xs text-ink-soft">Value</dt>
                            <dd className="font-semibold text-ink">{money(outcome.value)}</dd>
                          </div>
                        </dl>

                        {slidersTouched && (
                          <div className="flex justify-end">
                            <button
                              type="button"
                              onClick={() => {
                                setActiveRent(resolvedDefaultRent);
                                setActiveUnits(pkg.units);
                                setTestParticipation(null);
                                if (typeof onHoldMonthsChange === 'function') onHoldMonthsChange(null);
                                else setInternalHold(resolvedDefaultHold);
                                if (typeof onMgmtFeePctChange === 'function') onMgmtFeePctChange(null);
                                else setInternalMgmt(null);
                              }}
                              className="text-xs font-medium text-ink underline underline-offset-4"
                            >
                              Reset sliders
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </>
              );
            })()}

            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" disabled={preview || busy || !allAnswered}>
                {`Save terms for ${buyerName()}`}
              </Button>
              <span role="status" className="text-sm text-ink">{status}</span>
            </div>
          </form>
        </div>
      </Card>
      <Card>
        <button
          type="button"
          aria-expanded={Boolean(extrasOpen.board)}
          onClick={() => setExtrasOpen((p) => ({ ...p, board: !p.board }))}
          className="flex min-h-[40px] w-full items-center justify-between gap-2 text-left"
        >
          <span className="font-display text-lg font-semibold text-ink">Your submitted terms</span>
          <span aria-hidden="true" className="text-sm text-ink-soft">{extrasOpen.board ? '▴' : '▾'}</span>
        </button>
        {extrasOpen.board && (
          <div className="mt-3 border-t border-line pt-3">
            <LenderBoard deal={deal} me={me} refresh={refresh} role="lender" embedded />
          </div>
        )}
      </Card>
    </div>
  );
}
