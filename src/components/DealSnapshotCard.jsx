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
// Results-only: inputs live in each role's numbers/terms panel; header chips jump there when wired.
// Never imported by Seller views. No visible subtext; formulas & abbreviations open in overlays.
export default function DealSnapshotCard({ snapshot, onJumpToInput = null }) {
  if (!snapshot?.plan1A || !snapshot?.plan1B) return null;

  const canJump = typeof onJumpToInput === 'function';
  const jumpPillCls = 'inline-flex min-h-[28px] items-center rounded-full border border-line bg-warm-soft px-2.5 py-0.5 text-xs font-semibold text-ink underline decoration-dotted underline-offset-2 hover:border-ink transition';
  const staticPillCls = 'inline-flex min-h-[28px] items-center rounded-full bg-warm-soft px-2.5 py-0.5 text-xs font-semibold text-ink';

  return (
    <section data-deal-snapshot className="space-y-3 rounded-3xl border border-line bg-white p-3.5 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-display text-lg font-semibold text-ink sm:text-xl">Deal snapshot</h3>
          <span className={staticPillCls}>
            {snapshot.refiLtv}% <GlossaryText text="LTV" />
          </span>
          {canJump ? (
            <>
              <button
                type="button"
                data-snapshot-jump="holdMonths"
                onClick={() => onJumpToInput('holdMonths')}
                className={jumpPillCls}
              >
                {snapshot.holdMonths} mo
              </button>
              <button
                type="button"
                data-snapshot-jump="mgmtFeePct"
                onClick={() => onJumpToInput('mgmtFeePct')}
                className={jumpPillCls}
              >
                Mgmt {snapshot.mgmtFeePct}%
              </button>
            </>
          ) : (
            <>
              <span data-snapshot-label="holdMonths" className={staticPillCls}>{snapshot.holdMonths} mo</span>
              <span data-snapshot-label="mgmtFeePct" className={staticPillCls}>Mgmt {snapshot.mgmtFeePct}%</span>
            </>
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
