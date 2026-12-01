import { Badge, Card, OverlayTrigger } from './Shell.jsx';
import { GlossaryText } from './GlossaryTerm.jsx';
import { money } from '../lib/dealmath.js';

const ACRONYM_RE = /\b(NOI|ARV|LTV|LTC|DSCR|IO|Cap(?:\s+rate)?)\b|P&I/;

function PlanMetricRow({ line }) {
  const tone = line.tone === 'pass'
    ? 'text-emerald-700'
    : line.tone === 'fail'
      ? 'text-red-700'
      : 'text-slate-900';
  const hasAcronymInValue = ACRONYM_RE.test(String(line.value ?? ''));
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5 text-sm border-t border-slate-100 first:border-t-0">
      <span className="text-slate-600"><GlossaryText text={line.label} /></span>
      {line.overlay?.length ? (
        hasAcronymInValue ? (
          <span className={`inline-flex items-center gap-1.5 font-semibold tabular-nums text-right ${tone}`}>
            <GlossaryText text={line.value} />
            <OverlayTrigger
              label={`${line.label}: ${line.value}`}
              lines={line.overlay}
              className="inline-flex items-center justify-center rounded-full border border-slate-300 px-1.5 text-[11px] font-medium text-slate-600 no-underline hover:bg-slate-100"
            >
              details
            </OverlayTrigger>
          </span>
        ) : (
          <OverlayTrigger
            label={`${line.label}: ${line.value}`}
            lines={line.overlay}
            className={`font-semibold tabular-nums text-right ${tone}`}
          >
            {line.value}
          </OverlayTrigger>
        )
      ) : (
        <span className={`font-semibold tabular-nums text-right ${tone}`}>
          <GlossaryText text={line.value} />
        </span>
      )}
    </div>
  );
}

// Side-by-side on desktop / stacked on mobile comparison of 1A (Seller financing) and 1B (Bridge loan).
// Shared by Reviewer (The offer) and Realtor (Offer tab). Never imported by Seller views.
export default function SharedPlanCards({ compare, showRefiBlock = false, bridgeOnly = false }) {
  if (!compare?.plan1A || !compare?.plan1B) return null;
  const { plan1A, plan1B, noiMo, refiLoan, refiFees, refiLtv, refiPayment, afterLeft, refiRate, refiYears, v } = compare;

  const bridgeTitle = bridgeOnly ? String(plan1B.title || 'Plan 1A: Bridge (lender) loan').replace(/Plan\s*1B/i, 'Plan 1A') : plan1B.title;
  const bridgeBadge = bridgeOnly ? 'Plan 1A' : plan1B.badge;
  return (
    <div className="space-y-4" data-shared-compare={bridgeOnly ? 'bridge-only' : '1a-1b'}>
      <div className={`grid items-start gap-4 ${bridgeOnly ? '' : 'lg:grid-cols-2'}`}>
        {!bridgeOnly && (
          <Card className="p-4 border-emerald-300 bg-white">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h3 className="text-base font-semibold text-slate-900"><GlossaryText text={plan1A.title} /></h3>
              <Badge tone="pass">{plan1A.badge}</Badge>
            </div>
            <div>{plan1A.lines.map((line) => (<PlanMetricRow key={line.label} line={line} />))}</div>
          </Card>
        )}
        <Card className={`p-4 ${bridgeOnly ? 'border-emerald-300' : 'border-slate-200'} bg-white`}>
          <div className="flex items-center justify-between gap-2 mb-3">
            <h3 className="text-base font-semibold text-slate-900"><GlossaryText text={bridgeTitle} /></h3>
            <Badge tone={bridgeOnly ? 'pass' : 'none'}>{bridgeBadge}</Badge>
          </div>
          <div>{plan1B.lines.map((line) => (<PlanMetricRow key={line.label} line={line} />))}</div>
        </Card>
      </div>

      {showRefiBlock && (
        <Card className="p-4 border-slate-200 bg-slate-50/70" data-refi-section="3">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <h3 className="text-base font-semibold text-slate-900">
              3. Refinance (like-for-like <GlossaryText text={`${refiLtv}% LTV`} /> takeout)
            </h3>
            <Badge tone="none">{money(refiLoan)} loan</Badge>
          </div>
          <div>
            <PlanMetricRow line={{
              label: 'Refi fees',
              value: money(refiFees),
              overlay: [`Flat refinance closing fees: ${money(refiFees)}.`],
            }}
            />
            <PlanMetricRow line={{
              label: 'NOI at full rent',
              value: `${money(noiMo)}/mo`,
              overlay: [`${money(noiMo * 12)}/yr NOI ÷ 12 = ${money(noiMo)}/mo.`],
            }}
            />
            <PlanMetricRow line={{
              label: 'New refinance loan (P&I)',
              value: `−${money(refiPayment)}/mo`,
              overlay: [`${money(refiLoan)} at ${refiRate}% / ${refiYears} yrs = ${money(refiPayment)}/mo P&I.`],
            }}
            />
            <PlanMetricRow line={{
              label: afterLeft >= 0 ? 'Left over each month after every bill' : `Short ${money(-afterLeft)} a month`,
              value: `${money(afterLeft)}/mo`,
              tone: afterLeft >= 0 ? 'pass' : 'fail',
              overlay: [`${money(noiMo)}/mo NOI − ${money(refiPayment)}/mo refi P&I = ${money(afterLeft)}/mo.`],
            }}
            />
            {!bridgeOnly && (
              <PlanMetricRow line={{ label: '1A cash out at refinance', value: plan1A.cashOutAtRefi >= 0 ? money(plan1A.cashOutAtRefi) : v.bring(money(-plan1A.cashOutAtRefi)), tone: plan1A.cashOutAtRefi >= 0 ? 'pass' : 'fail', overlay: plan1A.lines.find((l) => l.label === 'Cash out at refinance')?.overlay || [] }} />
            )}
            <PlanMetricRow line={{ label: bridgeOnly ? 'Plan 1A cash out at refinance' : '1B cash out at refinance', value: plan1B.cashOutAtRefi >= 0 ? money(plan1B.cashOutAtRefi) : v.bring(money(-plan1B.cashOutAtRefi)), tone: plan1B.cashOutAtRefi >= 0 ? 'pass' : 'fail', overlay: plan1B.lines.find((l) => l.label === 'Cash out at refinance')?.overlay || [] }} />
          </div>
        </Card>
      )}
    </div>
  );
}
