import { useState } from 'react';
import { Card, OverlayTrigger } from './Shell.jsx';
import { money } from '../lib/dealmath.js';

function formatCashOut(amount, compare) {
  if (amount >= 0) return money(amount);
  const absText = money(-amount);
  return typeof compare?.v?.bring === 'function' ? compare.v.bring(absText) : `−${absText}`;
}

export function OverviewCompareCard({ compare, offerHref = '#offers', offerLabel = 'Open the offer', onOpenOffers, bridgeOnly = false }) {
  const a = compare?.plan1A;
  const b = compare?.plan1B;
  if (!a || !b) return null;

  const cashOut1A = formatCashOut(a.cashOutAtRefi, compare);
  const cashOut1B = formatCashOut(b.cashOutAtRefi, compare);
  const payoffOverlayA = a.lines?.find((l) => /payoff/i.test(l.label))?.overlay || [];
  const cashOutOverlayA = a.lines?.find((l) => /cash out/i.test(l.label))?.overlay || [];
  const payoffOverlayB = b.lines?.find((l) => /payoff/i.test(l.label))?.overlay || [];
  const cashOutOverlayB = b.lines?.find((l) => /cash out/i.test(l.label))?.overlay || [];

  return (
    <Card data-overview-card="compare" className="!p-3 sm:!p-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="font-display text-base font-semibold text-ink sm:text-lg">{bridgeOnly ? 'Plan 1A · Bridge loan' : '1A Bridge · 1B Seller financing'}</h3>
        {offerHref && (
          <a
            href={offerHref}
            onClick={(e) => {
              if (onOpenOffers) {
                e.preventDefault();
                onOpenOffers();
              }
            }}
            className="inline-flex min-h-[36px] shrink-0 items-center whitespace-nowrap text-xs font-medium text-ink underline underline-offset-2 sm:text-sm"
          >
            {offerLabel}
          </a>
        )}
      </div>

      <div className={`grid gap-2 ${bridgeOnly ? '' : 'sm:grid-cols-2'}`}>
        <div className="rounded-xl border border-ink bg-paper p-2.5">
          <div className="flex items-baseline justify-between gap-2 border-b border-line pb-1.5">
            <span className="font-display text-sm font-semibold text-ink">{bridgeOnly ? 'Plan 1A · Bridge loan' : (a.badge || 'Plan 1A')}</span>
            <span className="text-[11px] font-medium text-ink-soft">{a.ratePct}% IO · {a.pointsPct} pts</span>
          </div>
          <dl className="mt-2 space-y-1 text-xs sm:text-sm tabular-nums">
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-ink-soft">Bridge fees</dt>
              <dd className="font-semibold text-ink">{money(a.bridgeFees)}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-ink-soft">Bridge payoff</dt>
              <dd className="font-semibold text-ink">
                <OverlayTrigger lines={payoffOverlayA}>{money(a.bridgePayoff)}</OverlayTrigger>
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-ink-soft">Cash out at refi</dt>
              <dd className={`font-semibold ${a.cashOutAtRefi >= 0 ? 'text-good' : 'text-red-700'}`}>
                <OverlayTrigger lines={cashOutOverlayA}>{cashOut1A}</OverlayTrigger>
              </dd>
            </div>
          </dl>
        </div>

        {!bridgeOnly && (
          <div className="rounded-xl border border-line bg-paper p-2.5">
            <div className="flex items-baseline justify-between gap-2 border-b border-line pb-1.5">
              <span className="font-display text-sm font-semibold text-ink">{b.badge || 'Plan 1B'}</span>
              <span className="text-[11px] font-medium text-ink-soft">{b.breakEvenText || 'Seller financing'}</span>
            </div>
            <dl className="mt-2 space-y-1 text-xs sm:text-sm tabular-nums">
              <div className="flex items-baseline justify-between gap-2">
                <dt className="text-ink-soft">{compare?.v?.cashIn || 'Cash in'}</dt>
                <dd className="font-semibold text-ink">{money(b.buyerCashIn)}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <dt className="text-ink-soft">Seller payoff</dt>
                <dd className="font-semibold text-ink">
                  <OverlayTrigger lines={payoffOverlayB}>{money(b.sellerPayoff)}</OverlayTrigger>
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <dt className="text-ink-soft">Cash out at refi</dt>
                <dd className={`font-semibold ${b.cashOutAtRefi >= 0 ? 'text-good' : 'text-red-700'}`}>
                  <OverlayTrigger lines={cashOutOverlayB}>{cashOut1B}</OverlayTrigger>
                </dd>
              </div>
            </dl>
          </div>
        )}
      </div>
    </Card>
  );
}

export function OverviewCollapsibleCard({ title, summaryText, dataAttr = 'details', defaultOpen = false, children }) {
  const [open, setOpen] = useState(Boolean(defaultOpen));
  if (!children && !summaryText) return null;

  return (
    <Card data-overview-card={dataAttr} className="!p-3 sm:!p-4">
      <button
        type="button"
        aria-expanded={open}
        data-overview-toggle={dataAttr}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-[44px] w-full items-center justify-between gap-3 text-left"
      >
        <span className="flex min-w-0 items-center gap-2 font-display text-base font-semibold text-ink sm:text-lg">
          <span aria-hidden="true" className="shrink-0 text-xs text-ink-soft">{open ? '▴' : '▾'}</span>
          <span className="truncate">{title}</span>
        </span>
        {summaryText && (
          <span className="shrink-0 whitespace-nowrap text-xs font-semibold tabular-nums text-ink-soft sm:text-sm">
            {summaryText}
          </span>
        )}
      </button>
      {open && (
        <div className="mt-2.5 border-t border-line pt-2.5">
          {children}
        </div>
      )}
    </Card>
  );
}

export function OverviewPlanStepsCard({ steps = [], planHref, planLabel = 'Open the plan', onOpenPlan }) {
  const [open, setOpen] = useState(false);
  const items = Array.isArray(steps) ? steps.filter((s) => s && (s.title || s.label)) : [];
  if (!items.length) return null;

  return (
    <Card data-overview-card="plan-steps" className="!p-3 sm:!p-4">
      <button
        type="button"
        aria-expanded={open}
        data-overview-toggle="plan-steps"
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-[44px] w-full items-center justify-between gap-3 text-left"
      >
        <span className="flex min-w-0 items-center gap-2 font-display text-base font-semibold text-ink sm:text-lg">
          <span aria-hidden="true" className="shrink-0 text-xs text-ink-soft">{open ? '▴' : '▾'}</span>
          <span>Plan steps</span>
        </span>
        <span className="shrink-0 whitespace-nowrap text-xs font-medium text-ink-soft sm:text-sm">
          {items.length} {items.length === 1 ? 'step' : 'steps'}
        </span>
      </button>
      {open && (
        <div className="mt-2.5 space-y-2 border-t border-line pt-2.5">
          <ol className="space-y-1.5 text-sm">
            {items.map((step, i) => {
              const title = step.title || step.label;
              const budget = Number.isFinite(+step.budget) && +step.budget > 0
                ? money(+step.budget)
                : Number.isFinite(+step.total) && +step.total > 0
                  ? money(+step.total)
                  : null;
              return (
                <li key={step.key || title || i} className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0 font-medium text-ink">
                    <span className="mr-1.5 font-semibold text-ink-soft">{i + 1}.</span>
                    <span>{title}</span>
                  </span>
                  {budget && (
                    <span className="shrink-0 whitespace-nowrap text-xs font-semibold tabular-nums text-ink-soft">
                      {budget}
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
          {planHref && (
            <div className="pt-1">
              <a
                href={planHref}
                onClick={(e) => {
                  if (onOpenPlan) {
                    e.preventDefault();
                    onOpenPlan();
                  }
                }}
                className="inline-flex min-h-[36px] items-center text-xs font-medium text-ink underline underline-offset-2 sm:text-sm"
              >
                {planLabel}
              </a>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
