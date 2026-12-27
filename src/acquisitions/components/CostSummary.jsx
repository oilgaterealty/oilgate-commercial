import { useState } from 'react';
import { OverlayTrigger } from './Shell.jsx';

const fmtAmt = (v) => (Number.isFinite(+v) ? `$${Math.round(+v).toLocaleString('en-US')}` : '');
const isLaundryLine = (line) => String(line?.key || '').startsWith('laundry-');

// Allocate whole display dollars without changing the underlying costs. Largest
// remainders keep each line within $1 of its raw amount and every level additive.
const displayAmounts = (amounts, total = Math.round(amounts.reduce((s, v) => s + v, 0))) => {
  const rounded = amounts.map(Math.floor);
  const order = amounts.map((v, i) => i).sort((a, b) =>
    (amounts[b] - rounded[b]) - (amounts[a] - rounded[a]) || a - b);
  const remainder = total - rounded.reduce((s, v) => s + v, 0);
  for (let i = 0; i < remainder; i++) rounded[order[i]] += 1;
  return rounded;
};

export default function CostSummary({ summary, Trigger = OverlayTrigger, className = '' }) {
  const [open, setOpen] = useState({});
  if (!summary) return null;

  const sourceLines = summary.lines || [];
  const sourceLaundry = sourceLines.filter(isLaundryLine);
  let includedLaundry = false;
  const groups = sourceLines.flatMap((line) => {
    if (isLaundryLine(line)) {
      if (includedLaundry) return [];
      includedLaundry = true;
      return [{ ...line, items: sourceLaundry }];
    }
    return [line];
  });
  const rawAmounts = groups.map((line) => Array.isArray(line.items) && line.items.length
    && line.items.every((sub) => Number.isFinite(+sub.amount))
    ? line.items.reduce((s, sub) => s + +sub.amount, 0)
    : Number.isFinite(+line.amount) ? +line.amount : 0);
  // Grouping can change floating-point addition at a half-dollar boundary.
  // Allocate the parent's displayed total before distributing to child items.
  const rounded = displayAmounts(rawAmounts, Number.isFinite(summary.total)
    ? Math.round(summary.total) : undefined);
  const allLines = groups.flatMap((line, i) => {
    const items = line.items;
    if (!Array.isArray(items) || !items.length || !items.every((sub) => Number.isFinite(+sub.amount))) {
      return [{ ...line, amount: Number.isFinite(+line.amount) ? rounded[i] : line.amount }];
    }
    const amounts = displayAmounts(items.map((sub) => +sub.amount), rounded[i]);
    const displayedItems = items.map((sub, j) => ({ ...sub, amount: amounts[j] }));
    return isLaundryLine(line) ? displayedItems : [{ ...line, amount: rounded[i], items: displayedItems }];
  });
  const laundryLines = allLines.filter(isLaundryLine);
  const laundryTotal = laundryLines.reduce((s, l) => s + (Number.isFinite(+l.amount) ? +l.amount : 0), 0);
  const toggleGroup = (key) => setOpen((prev) => ({ ...prev, [key]: !prev[key] }));
  let renderedLaundry = false;

  return (
    <div className={`rounded-2xl border border-line bg-paper p-3.5 text-sm ${className}`}>
      <div className="font-display text-lg font-semibold leading-snug text-ink">
        <Trigger lines={summary.headingOverlay}>{summary.heading}</Trigger>
      </div>
      <ul className="mt-2 space-y-1.5">
        {allLines.map((line) => {
          if (isLaundryLine(line)) {
            if (renderedLaundry) return null;
            renderedLaundry = true;
            const laundryOpen = Boolean(open.laundry);
            return (
              <li key="laundry-group" className="text-sm leading-snug">
                <button
                  type="button"
                  aria-expanded={laundryOpen}
                  data-cost-group="laundry"
                  onClick={() => toggleGroup('laundry')}
                  className="flex min-h-[40px] w-full items-center justify-between gap-x-3 rounded-lg px-1 -mx-1 text-left transition hover:bg-warm-soft/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink"
                >
                  <span className="flex min-w-0 items-center gap-1.5 font-medium text-ink">
                    <span aria-hidden="true" className="shrink-0 text-xs text-ink-soft">{laundryOpen ? '▴' : '▾'}</span>
                    <span>Laundry</span>
                  </span>
                  <span className="shrink-0 whitespace-nowrap font-semibold tabular-nums text-ink">{fmtAmt(laundryTotal)}</span>
                </button>
                {laundryOpen && (
                  <ul className="mt-1 space-y-1.5 border-t border-line/70 pt-1.5 pl-4">
                    {laundryLines.map((lItem) => {
                      const lines = [lItem.detail, ...(lItem.overlay || [])].filter(Boolean);
                      return (
                        <li key={lItem.key || lItem.label} className="flex items-baseline justify-between gap-x-3 gap-y-0.5 text-sm leading-snug">
                          <Trigger lines={lines} className="min-w-0 font-medium text-ink">
                            {lItem.title || lItem.label}
                          </Trigger>
                          <span className="shrink-0 whitespace-nowrap font-semibold tabular-nums text-ink">{fmtAmt(lItem.amount)}</span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </li>
            );
          }
          if (Array.isArray(line.items) && line.items.length > 0) {
            const gOpen = Boolean(open[line.key]);
            const groupAmount = line.items.every((sub) => Number.isFinite(+sub.amount))
              ? line.items.reduce((s, sub) => s + +sub.amount, 0)
              : line.amount;
            return (
              <li key={line.key || line.label} className="text-sm leading-snug">
                <button
                  type="button"
                  aria-expanded={gOpen}
                  data-cost-group={line.key}
                  onClick={() => toggleGroup(line.key)}
                  className="flex min-h-[40px] w-full items-center justify-between gap-x-3 rounded-lg px-1 -mx-1 text-left transition hover:bg-warm-soft/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink"
                >
                  <span className="flex min-w-0 items-center gap-1.5 font-medium text-ink">
                    <span aria-hidden="true" className="shrink-0 text-xs text-ink-soft">{gOpen ? '▴' : '▾'}</span>
                    <span>{line.title || line.label}</span>
                  </span>
                  <span className="shrink-0 whitespace-nowrap font-semibold tabular-nums text-ink">{fmtAmt(groupAmount)}</span>
                </button>
                {gOpen && (
                  <ul className="mt-1 space-y-1.5 border-t border-line/70 pt-1.5 pl-4">
                    {line.items.map((sub) => (
                      <li key={sub.key || sub.label} className="flex items-baseline justify-between gap-x-3 gap-y-0.5 text-sm leading-snug">
                        <Trigger lines={sub.overlay || []} className="min-w-0 font-medium text-ink">
                          {sub.label}
                        </Trigger>
                        <span className="shrink-0 whitespace-nowrap font-semibold tabular-nums text-ink">{fmtAmt(sub.amount)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          }
          const lines = [line.detail, ...(line.overlay || [])].filter(Boolean);
          if (line.title && line.amount !== undefined) {
            return (
              <li key={line.key || line.label} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-sm leading-snug">
                <Trigger lines={lines} className="min-w-0 font-medium text-ink">
                  {line.title}
                </Trigger>
                <span className="shrink-0 font-semibold tabular-nums text-ink">{fmtAmt(line.amount)}</span>
              </li>
            );
          }
          return (
            <li key={line.key || line.label} className="flex flex-wrap items-baseline gap-x-1.5 text-sm leading-snug">
              <Trigger lines={lines} className="font-medium text-ink">
                {line.label}
              </Trigger>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
