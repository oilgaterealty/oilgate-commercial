import { Badge, Card, OverlayTrigger } from './Shell.jsx';
import { GlossaryText } from './GlossaryTerm.jsx';

const VERDICT_CLS = {
  pass: 'border-emerald-300 bg-emerald-50 text-emerald-800',
  warn: 'border-amber-300 bg-amber-50 text-amber-800',
  fail: 'border-red-300 bg-red-50 text-red-800',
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
        <div
          data-snapshot-plan-header={plan.key}
          className="mb-2.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5"
        >
          <h3 className="text-base font-semibold leading-snug text-slate-900">
            <GlossaryText text={plan.title} />
          </h3>
          <div
            data-snapshot-plan-badges={plan.key}
            className="flex shrink-0 flex-nowrap items-center gap-1.5"
          >
            {badgeText && <Badge tone={plan.key === '1a' ? 'pass' : 'none'}>{badgeText}</Badge>}
            <span
              data-snapshot-verdict={plan.key}
              className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold leading-4 ${chipCls}`}
            >
              {v.label}
            </span>
          </div>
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
// Results-only: inputs live in each role's numbers/terms panel.
// Never imported by Seller views. No visible subtext; formulas & abbreviations open in overlays.
export default function DealSnapshotCard({ snapshot, bridgeOnly = false }) {
  if (!snapshot?.plan1A || !snapshot?.plan1B) return null;
  if (bridgeOnly) {
    const bridgeAs1A = { ...snapshot.plan1B, key: '1a', title: String(snapshot.plan1B.title || 'Plan 1A: Bridge loan').replace(/Plan\s*1B/i, 'Plan 1A') };
    return (
      <section data-deal-snapshot data-deal-snapshot-mode="bridge-only" className="space-y-3 rounded-3xl border border-line bg-white p-3.5 sm:p-4">
        <div data-snapshot-header className="flex items-center justify-between gap-2"><h3 className="font-display text-lg font-semibold text-ink sm:text-xl">Deal snapshot</h3></div>
        <div className="grid items-start gap-4"><SnapshotPlanColumn plan={bridgeAs1A} badgeText="Lead" borderCls="border-emerald-300" /></div>
      </section>
    );
  }

  return (
    <section data-deal-snapshot className="space-y-3 rounded-3xl border border-line bg-white p-3.5 sm:p-4">
      <div data-snapshot-header className="flex items-center justify-between gap-2">
        <h3 className="font-display text-lg font-semibold text-ink sm:text-xl">Deal snapshot</h3>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <SnapshotPlanColumn plan={snapshot.plan1A} badgeText="Lead" borderCls="border-emerald-300" />
        <SnapshotPlanColumn plan={snapshot.plan1B} badgeText="Alternative" borderCls="border-slate-200" />
      </div>
    </section>
  );
}
