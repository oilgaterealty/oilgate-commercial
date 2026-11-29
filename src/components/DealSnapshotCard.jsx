import { useEffect, useState } from 'react';
import { Badge, Card, OverlayTrigger } from './Shell.jsx';
import { GlossaryText } from './GlossaryTerm.jsx';

const VERDICT_CLS = {
  pass: 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100',
  warn: 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100',
  fail: 'border-red-300 bg-red-50 text-red-800 hover:bg-red-100',
};

function SnapshotRow({ row }) {
  const toneCls = row.tone === 'pass'
    ? 'text-emerald-700'
    : row.tone === 'fail'
      ? 'text-red-700'
      : 'text-slate-900';

  return (
    <div className="flex items-baseline justify-between gap-2 py-1.5 text-sm border-t border-slate-100 first:border-t-0">
      <span className="text-slate-600">
        <GlossaryText text={row.label} />
      </span>
      <OverlayTrigger
        label={`${row.label}: ${row.value}`}
        lines={row.overlay || []}
        className={`font-semibold tabular-nums text-right ${toneCls}`}
      >
        {row.value}
      </OverlayTrigger>
    </div>
  );
}

function SnapshotPlanColumn({ plan, badgeText, borderCls }) {
  const v = plan.verdict;
  const chipCls = VERDICT_CLS[v.tone] || VERDICT_CLS.pass;
  return (
    <div data-snapshot-plan={plan.key}>
      <Card className={`p-3.5 sm:p-4 ${borderCls} bg-white`}>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold text-slate-900">
              <GlossaryText text={plan.title} />
            </h3>
            {badgeText && <Badge tone={plan.key === '1a' ? 'pass' : 'none'}>{badgeText}</Badge>}
          </div>
          <span className="inline-flex" data-snapshot-verdict={plan.key}>
            <OverlayTrigger
              label={`${plan.title} verdict: ${v.label}`}
              lines={v.overlay}
              className={`inline-flex min-h-[28px] items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold no-underline ${chipCls}`}
            >
              {v.label}
            </OverlayTrigger>
          </span>
        </div>
        <div>
          {plan.rows.map((row) => (
            <SnapshotRow key={row.key} row={row} />
          ))}
        </div>
      </Card>
    </div>
  );
}

// One-glance Deal Snapshot (1A vs 1B) for Owner, Reviewer, Realtor, and Lender.
// Never imported by Seller views. No visible subtext; formulas & abbreviations open in overlays.
export default function DealSnapshotCard({
  snapshot,
  holdMonths,
  onHoldMonthsChange,
  mgmtFeePct,
  onMgmtFeePctChange,
  contingencyTotal = 0,
  contingencyUsed = false,
  onContingencyToggle = null,
}) {
  if (!snapshot?.plan1A || !snapshot?.plan1B) return null;

  const activeHold = holdMonths ?? snapshot.holdMonths ?? 12;
  const activeMgmt = mgmtFeePct ?? snapshot.mgmtFeePct ?? 0;
  const [draftMgmt, setDraftMgmt] = useState(() => String(activeMgmt));

  useEffect(() => {
    setDraftMgmt(String(activeMgmt));
  }, [activeMgmt]);

  const stepHold = (dir) => {
    if (!onHoldMonthsChange) return;
    const base = Number.isFinite(+activeHold) ? +activeHold : 12;
    const next = Math.max(6, Math.min(18, Math.round(base + dir)));
    onHoldMonthsChange(next);
  };

  const handleHoldInput = (raw) => {
    if (!onHoldMonthsChange) return;
    if (raw === '') return;
    const n = +raw;
    if (!Number.isFinite(n)) return;
    onHoldMonthsChange(Math.max(6, Math.min(18, Math.round(n))));
  };

  const handleMgmtInput = (raw) => {
    setDraftMgmt(raw);
    if (!onMgmtFeePctChange) return;
    if (raw === '') return;
    const n = +raw;
    if (!Number.isFinite(n)) return;
    onMgmtFeePctChange(Math.max(0, Math.min(15, n)));
  };

  const handleMgmtBlur = () => {
    if (draftMgmt === '') {
      setDraftMgmt(String(activeMgmt));
    }
  };

  return (
    <section data-deal-snapshot className="space-y-3 rounded-3xl border border-line bg-white p-3.5 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-display text-lg font-semibold text-ink sm:text-xl">Deal snapshot</h3>
          <span className="rounded-full bg-warm-soft px-2.5 py-0.5 text-xs font-semibold text-ink">
            {snapshot.refiLtv}% <GlossaryText text="LTV" /> · {snapshot.holdMonths} mo
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {onHoldMonthsChange && (
            <label className="inline-flex items-center gap-1.5 text-xs font-medium text-ink">
              <span className="text-ink-soft">Hold months</span>
              <span className="inline-flex items-center gap-1">
                <button
                  type="button"
                  aria-label="Decrease Hold months"
                  onClick={() => stepHold(-1)}
                  className="h-8 w-8 rounded-lg border border-line bg-white text-sm text-ink-soft hover:bg-warm-soft"
                >
                  −
                </button>
                <input
                  type="number"
                  inputMode="numeric"
                  aria-label="Hold months"
                  data-snapshot-input="holdMonths"
                  min={6}
                  max={18}
                  step={1}
                  value={activeHold}
                  onChange={(e) => handleHoldInput(e.target.value)}
                  className="h-8 w-14 rounded-lg border border-line bg-white px-2 text-right text-sm font-semibold tabular-nums text-ink outline-none focus:border-ink"
                />
                <button
                  type="button"
                  aria-label="Increase Hold months"
                  onClick={() => stepHold(1)}
                  className="h-8 w-8 rounded-lg border border-line bg-white text-sm text-ink-soft hover:bg-warm-soft"
                >
                  +
                </button>
              </span>
            </label>
          )}

          {onMgmtFeePctChange && (
            <label className="inline-flex items-center gap-1.5 text-xs font-medium text-ink">
              <span className="text-ink-soft">Management %</span>
              <span className="inline-flex items-center gap-1">
                <input
                  type="number"
                  inputMode="decimal"
                  aria-label="Management %"
                  data-snapshot-input="mgmtFeePct"
                  min={0}
                  max={15}
                  step={0.1}
                  value={draftMgmt}
                  onChange={(e) => handleMgmtInput(e.target.value)}
                  onBlur={handleMgmtBlur}
                  className="h-8 w-16 rounded-lg border border-line bg-white px-2 text-right text-sm font-semibold tabular-nums text-ink outline-none focus:border-ink"
                />
                <span className="text-xs text-ink-soft">%</span>
              </span>
            </label>
          )}

          {onContingencyToggle && contingencyTotal > 0 && (
            <div className="inline-flex rounded-full border border-line bg-paper p-0.5 text-xs" role="group" aria-label="Snapshot contingency treatment">
              <button
                type="button"
                onClick={() => onContingencyToggle(false)}
                aria-pressed={!contingencyUsed}
                className={`rounded-full px-2.5 py-1 font-medium transition ${!contingencyUsed ? 'bg-ink text-white' : 'text-ink-soft hover:text-ink'}`}
              >
                Contingency unused
              </button>
              <button
                type="button"
                onClick={() => onContingencyToggle(true)}
                aria-pressed={contingencyUsed}
                className={`rounded-full px-2.5 py-1 font-medium transition ${contingencyUsed ? 'bg-ink text-white' : 'text-ink-soft hover:text-ink'}`}
              >
                Contingency used
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <SnapshotPlanColumn plan={snapshot.plan1A} badgeText="Lead" borderCls="border-emerald-300" />
        <SnapshotPlanColumn plan={snapshot.plan1B} badgeText="Alternative" borderCls="border-slate-200" />
      </div>
    </section>
  );
}
