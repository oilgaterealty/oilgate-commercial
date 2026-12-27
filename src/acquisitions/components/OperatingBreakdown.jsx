import { useState } from 'react';
import { Card, CardTitle, OverlayTrigger, Abbr as _Abbr } from './Shell.jsx';
import { money } from '../lib/dealmath.js';
import { groupOpexCalc, reconcileOpexGroups, resolveCapRate, roundDisplayDollars } from '../lib/opex.js';

const Abbr = _Abbr || (({ term, children }) => children || term);

function formatScaledDollars(v, decimals) {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const fixed = Math.abs(v).toFixed(decimals);
  if (Number(fixed) === 0) return '$0';
  const sign = v < 0 ? '−$' : '$';
  const [wholeStr, fracStr = ''] = fixed.split('.');
  const wholeFormatted = Number(wholeStr).toLocaleString('en-US');
  if (decimals === 0) return sign + wholeFormatted;
  const trimmed = decimals === 2
    ? (fracStr === '00' ? '' : `.${fracStr}`)
    : (`.${fracStr}`).replace(/\.?0+$/, '');
  return sign + wholeFormatted + trimmed;
}

function formatEquationNoi(rawNoi, displayNoi, capRate, displayValue) {
  const target = roundDisplayDollars(displayValue);
  if (target === null || !Number.isFinite(rawNoi) || !Number.isFinite(capRate) || capRate <= 0) {
    return money(displayNoi);
  }
  const rate = capRate / 100;
  for (const decimals of [0, 2, 3, 4, 6]) {
    const roundedNoi = decimals === 0
      ? displayNoi
      : (rawNoi < 0 ? -1 : 1) * Number(Math.abs(rawNoi).toFixed(decimals));
    if (roundDisplayDollars(Math.max(0, roundedNoi / rate)) === target) {
      return decimals === 0 ? money(displayNoi) : formatScaledDollars(rawNoi, decimals);
    }
  }
  return formatScaledDollars(rawNoi, 6);
}

// Shared grouped, collapsed-by-default "Operating costs & laundry" component across all roles.
export default function OperatingBreakdown({ calc, Trigger = OverlayTrigger, card = false, className = '' }) {
  const [open, setOpen] = useState({});
  if (!calc) return null;

  const rawGroups = Array.isArray(calc.groups) && calc.groups.length ? calc.groups : groupOpexCalc(calc);
  const groups = reconcileOpexGroups(rawGroups, calc.noiAnnual);
  const displayNoi = roundDisplayDollars(calc.noiAnnual) ?? calc.noiAnnual;
  const toggle = (key) => setOpen((prev) => ({ ...prev, [key]: !prev[key] }));
  const hasCapRate = Number.isFinite(+calc.capRate) && +calc.capRate >= 0.1 && +calc.capRate <= 30;
  const capRate = hasCapRate ? resolveCapRate(calc.capRate) : null;
  const rawNoi = Number.isFinite(+calc.noiAnnual) ? +calc.noiAnnual : displayNoi;
  const displayValue = hasCapRate && Number.isFinite(rawNoi)
    ? Math.max(0, rawNoi / (capRate / 100))
    : calc.value;
  const equationNoiText = hasCapRate
    ? formatEquationNoi(rawNoi, displayNoi, capRate, displayValue)
    : money(displayNoi);

  const body = (
    <div data-wb="opex-breakdown" className={card ? 'divide-y divide-line text-sm tabular-nums' : `mt-3 divide-y divide-line border-t border-line pt-2 text-sm tabular-nums ${className}`}>
      {groups.map((g) => {
        const isOpen = Boolean(open[g.key]);
        return (
          <div
            key={g.key}
            data-opex-group={g.key}
            {...(g.key === 'laundry' ? { 'data-wb': 'laundry-income' } : {})}
            className="py-1 first:pt-0"
          >
            <button
              type="button"
              aria-expanded={isOpen}
              onClick={() => toggle(g.key)}
              className="flex min-h-[44px] w-full items-center justify-between gap-x-3 rounded-lg px-1.5 py-1.5 text-left text-sm transition hover:bg-warm-soft/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink"
            >
              <span className="flex min-w-0 flex-1 items-center gap-1.5 font-medium text-ink">
                <span aria-hidden="true" className="shrink-0 text-xs text-ink-soft">{isOpen ? '▴' : '▾'}</span>
                <span className="min-w-0 break-words">{g.label}</span>
              </span>
              <span className={`shrink-0 whitespace-nowrap font-semibold ${g.tone === 'good' ? 'text-good' : 'text-ink'}`}>
                {g.subtotalText}
              </span>
            </button>
            {isOpen && (
              <dl className="mb-1.5 mt-0.5 space-y-1 rounded-xl bg-paper px-3 py-2 text-sm tabular-nums">
                {g.items.map((item) => (
                  <div key={item.key} className="flex items-baseline justify-between gap-x-3 gap-y-0.5 py-0.5">
                    <dt className="min-w-0 flex-1 text-ink-soft">
                      {item.overlay?.length ? <Trigger lines={item.overlay}>{item.label}</Trigger> : item.label}
                    </dt>
                    <dd className={`shrink-0 whitespace-nowrap font-medium ${item.tone === 'good' ? 'text-good' : 'text-ink'}`}>
                      {item.overlay?.length
                        ? <Trigger lines={item.overlay} className={item.tone === 'good' ? 'text-good' : ''}>{item.valueText}</Trigger>
                        : item.valueText}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
        );
      })}

      <div data-opex-summary="noi" className="flex items-baseline justify-between gap-x-3 border-t-2 border-ink/20 pt-3 pb-1.5 font-semibold">
        <span className="min-w-0 text-ink"><Abbr term="NOI" Trigger={Trigger} /></span>
        <span className="shrink-0 whitespace-nowrap font-display text-lg text-ink">{money(displayNoi)}/yr</span>
      </div>

      <div data-opex-summary="value" className="flex items-baseline justify-between gap-x-3 pt-2 font-semibold">
        <span className="min-w-0 text-ink">
          {hasCapRate ? <>Value at {capRate}% <Abbr term="Cap" Trigger={Trigger}>cap</Abbr></> : <>Value</>}
        </span>
        <span className="shrink-0 whitespace-nowrap font-display text-xl text-ink">
          <Trigger lines={hasCapRate ? [`${equationNoiText}/yr ÷ ${capRate}% cap rate = ${money(displayValue)}`] : ['Enter a valid cap rate (0.1%–30%)']}>
            {hasCapRate ? money(displayValue) : '—'}
          </Trigger>
        </span>
      </div>
    </div>
  );

  if (!card) return body;

  return (
    <Card>
      <CardTitle
        aside={
          <Trigger
            lines={hasCapRate ? [`NOI ${equationNoiText}/yr ÷ ${capRate}% cap rate = ${money(displayValue)}`] : ['Enter a valid cap rate (0.1%–30%)']}
            className="text-sm font-medium text-ink-soft"
          >
            NOI {money(displayNoi)}/yr
          </Trigger>
        }
      >
        Operating costs &amp; laundry
      </CardTitle>
      {body}
    </Card>
  );
}
