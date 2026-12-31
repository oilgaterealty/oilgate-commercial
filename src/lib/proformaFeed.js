// Builds the Google Sheet tabs from the same live rows the owner's app reads.
// Bundled into supabase/functions/proforma-feed by scripts/build-proforma-feed.mjs.
import { buildProformaSheetData } from './proformaSheet.js';
import { buildProformaTables, proformaTabGrid, cash, pct } from './proformaTables.js';

export const PROFORMA_SHEET_TABS = ['Mobile Summary', 'Plan 1A — Bridge Loan', 'Plan 1B — Seller Financing', 'Rent Comp Analysis', 'Deal Inputs'];

// rows: { base, planValue (settings text or object), offers, comps }
export function buildProformaFeed({ base = {}, planValue = null, offers = [], comps = [], title = '', deal = null, slug = null } = {}, now = new Date()) {
  const dealRef = deal || slug || null;
  const effectiveTitle = String(title || deal?.title || deal?.address || base?.title || '').trim() || 'Deal';
  const plan = typeof planValue === 'string' ? JSON.parse(planValue) : planValue;
  const list = Array.isArray(offers) ? offers : [];
  const wrapOffer = list.find((o) => o.structure === 'wrap') || null;
  const bridgeOffer = list.find((o) => o.structure !== 'wrap') || null;
  const primaryOffer = wrapOffer || bridgeOffer || list[0] || null;
  const lead = list.find((o) => o.is_lead) || list[0] || null;
  const guide = lead?.seller_summary?.guide || list.find((o) => o.structure === 'wrap' && o.seller_summary?.guide)?.seller_summary?.guide || null;
  const data = buildProformaSheetData({ deal: dealRef, base, plan, offer: primaryOffer, bridgeOffer, guide, comps, role: 'owner' });
  const v1a = buildProformaTables(data, '1a', base, dealRef);
  const v1b = buildProformaTables(data, '1b', base, dealRef);
  const vComps = buildProformaTables(data, 'comps', base, dealRef);
  const s = data.snapshot;
  const m1a = s.plan1A.metrics;
  const m1b = s.plan1B.metrics;
  const both = (label, a, b) => [label, a, b];
  const stamp = now.toISOString();
  const summary = [
    [`${effectiveTitle} — Proforma Summary`, '', ''],
    [`Live from the deal app · updated ${stamp.replace('T', ' ').slice(0, 16)} UTC · edit numbers in the app, not here`, '', ''],
    ['Metric', s.plan1A.title, s.plan1B.title],
    both('Units', `${data.units}`, `${data.units}`),
    both('Base rent / unit / month', cash(data.rent), cash(data.rent)),
    both('Effective gross income / year', cash(data.egi), cash(data.egi)),
    both('Operating expenses / year', cash(data.calc?.totalExpensesAnnual), cash(data.calc?.totalExpensesAnnual)),
    both('Expense ratio', pct(data.expenseRatio), pct(data.expenseRatio)),
    both('NOI / year', cash(s.noiAnnual), cash(s.noiAnnual)),
    both(`Value @ ${s.capRate}% cap`, cash(s.arv), cash(s.arv)),
    both('Purchase price', cash(s.ledger1A.purchaseOriginal), cash(s.ledger1A.purchaseOriginal)),
    both('Repairs & setup · ex-contingency', cash(s.ledger1A.plannedRepairs), cash(s.ledger1A.plannedRepairs)),
    both('Contingency', cash(s.ledger1A.contingencyTotal), cash(s.ledger1A.contingencyTotal)),
    both('Cash at closing', cash(data.cashAtClosing['1a']), cash(data.cashAtClosing['1b'])),
    both(`Refinance loan @ ${s.refiLtv}% LTV`, cash(s.refiLoan), cash(s.refiLoan)),
    both('Net cash-out at refi · ex-contingency', cash(m1a.refiCash), cash(m1b.refiCash)),
    both('Net cash-out at refi · incl. contingency', cash(data.withContingency.plan1A.metrics.refiCash), cash(data.withContingency.plan1B.metrics.refiCash)),
    both('Monthly cash flow · after refi', cash(m1a.cashFlowMo), cash(m1b.cashFlowMo)),
    both('DSCR', Number.isFinite(m1a.dscr) ? `${m1a.dscr.toFixed(2)}x` : '—', Number.isFinite(m1b.dscr) ? `${m1b.dscr.toFixed(2)}x` : '—'),
    both('Return on total cost', pct(m1a.returnOnCostPct), pct(m1b.returnOnCostPct)),
    both('Breakeven occupancy', pct(m1a.breakevenPct), pct(m1b.breakevenPct)),
  ];
  const inputs = [
    ['Section', 'Field key', 'Input', 'Value', 'Unit'],
    ...data.dealInputs.map((r) => [r.section, r.key, r.label, r.value, r.unit]),
  ];
  return {
    syncedAt: stamp,
    tabs: {
      'Mobile Summary': summary,
      'Plan 1A — Bridge Loan': proformaTabGrid(v1a),
      'Plan 1B — Seller Financing': proformaTabGrid(v1b),
      'Rent Comp Analysis': proformaTabGrid(vComps),
      'Deal Inputs': inputs,
    },
  };
}
