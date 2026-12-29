// One table layout for the proforma, used by the in-app Sheet tab and by the Google Sheet feed,
// so both always show the same lines and the same numbers. Pure: no React, no network.
import { money } from './dealmath.js';
import { pct as formatPct } from './format.js';
import { rentCompBenchmarks } from './proformaSheet.js';
import { isLegacyDeal } from './legacyDeal.js';

export const pct = (n) => (Number.isFinite(n) ? formatPct(n / 100, 1) : '—');
export const cash = (n) => (Number.isFinite(n) ? money(n) : 'Not itemized');
const row = (label, value, total = false) => ({ label, values: [value], total });
const annualRow = (label, annual, total = false) => ({ label, values: [cash(annual / 12), cash(annual)], total });

// tab: '1a' (Plan 1A bridge), '1b' (Plan 1B seller financing) or 'comps'.
export function buildProformaTables(data, tab, base = {}, dealOrSlug = null) {
  if (tab === 'comps') {
    const legacy = dealOrSlug !== null && dealOrSlug !== undefined ? isLegacyDeal(dealOrSlug) : Boolean(data?.isLegacy);
    if (legacy) {
      return {
        title: 'Highland Square rent comps',
        intro: 'Comp survey from the linked workbook, retrieved November 30, 2026. These are survey benchmarks; the subject rent follows this deal’s live model.',
        tables: [
          { title: 'Comp summary', columns: ['Rent / mo', 'Rent / SF'], rows: rentCompBenchmarks.map((c) => ({ label: `${c.label} · ${c.count} comps`, values: [cash(c.rent), `$${c.perSf.toFixed(2)}`] })) },
          { title: 'Subject · 23–27 Charlotte', columns: ['Amount'], rows: [
            row('Base rent / unit / month', cash(data.rent)), row('Average unit size', '~675 SF listed · ~620 SF measured'), row('Subject base rent / SF', `$${(data.rent / 675).toFixed(2)} listed · $${(data.rent / 620).toFixed(2)} measured`),
          ] },
        ],
        note: `At ${cash(data.rent)}/month, the subject’s base rent is ${data.rent < rentCompBenchmarks[0].rent ? 'below' : 'at or above'} the surveyed 2BR average of ${cash(rentCompBenchmarks[0].rent)}/month. Wi-Fi and water bill-back are separate. Unit size: the seller's listings show ~675 SF; Unit 8 measured ~620 SF on the Nov 23 walkthrough, and the other units are still unmeasured. Rent/SF benchmarks use only comps with reported square footage.`,
      };
    }
    const subjectLabel = data?.dealTitle || String(dealOrSlug?.title || dealOrSlug?.address || base?.title || '').trim() || 'Subject property';
    const liveComps = Array.isArray(data?.comps) ? data.comps : [];
    const compRows = liveComps.length
      ? liveComps.map((c, idx) => {
          const label = String(c?.label || c?.address || c?.title || `Comp ${idx + 1}`).trim();
          const rentVal = Number(c?.rent ?? c?.monthly_rent);
          const saleVal = Number(c?.sale_price);
          const unitsVal = Number(c?.units);
          const col1 = Number.isFinite(rentVal) && rentVal > 0
            ? cash(rentVal)
            : (Number.isFinite(saleVal) && saleVal > 0 ? cash(saleVal) : '—');
          const col2 = Number.isFinite(Number(c?.perSf)) && Number(c.perSf) > 0
            ? `$${Number(c.perSf).toFixed(2)}`
            : (Number.isFinite(unitsVal) && unitsVal > 0 ? `${unitsVal} units` : '—');
          return { label, values: [col1, col2] };
        })
      : [{ label: 'No rent comps added yet', values: ['—', '—'] }];
    return {
      title: 'Rent comps',
      intro: 'Live comps and subject rent assumptions for this deal.',
      tables: [
        { title: 'Comp summary', columns: ['Rent / Price', 'Details'], rows: compRows },
        { title: `Subject · ${subjectLabel}`, columns: ['Amount'], rows: [
          row('Base rent / unit / month', cash(data.rent)),
          row('Residential units', `${data.units}`),
        ] },
      ],
      note: 'Subject rent follows this deal’s live model.',
    };
  }
  const { snapshot: s, withContingency, calc, repairs } = data;
  const p = tab === '1b' ? s.plan1B : s.plan1A;
  const m = p.metrics;
  const full = tab === '1b' ? withContingency.plan1B.metrics : withContingency.plan1A.metrics;
  const ledger = s.ledger1A;
  const bridge = s.bridgePkg;
  const payoff = tab === '1b' ? ledger.sellerPayoff + ledger.refiClosing : bridge.bridgePayoff;
  const tables = [
    { title: 'Key returns & refi summary', columns: ['Amount'], rows: [
      row('NOI / year', cash(s.noiAnnual), true),
      row(`Stabilized value @ ${s.capRate}% cap`, cash(s.arv)),
      row(`Max refi loan · ${s.refiLimitedBy} limited`, cash(s.refiLoan)),
      row('Cash at closing', cash(data.cashAtClosing[tab === '1b' ? '1b' : '1a'])),
      row('Net cash-out at refi · ex-contingency', cash(m.refiCash), true),
      row('Net cash-out at refi · incl. contingency', cash(full.refiCash)),
      row('Monthly cash flow · after refi', cash(m.cashFlowMo), true),
      row('DSCR', Number.isFinite(m.dscr) ? `${m.dscr.toFixed(2)}x` : '—'),
      row('Return on total cost', pct(m.returnOnCostPct)),
      row('Breakeven occupancy', pct(m.breakevenPct)),
    ] },
  ];
  if (calc) {
    tables.push(
      { title: 'Rent roll & income', columns: ['Monthly', 'Annual'], rows: [
        ...Array.from({ length: data.units }, (_, i) => annualRow(`Unit ${i + 1} · ${cash(data.rent)} + ${cash(calc.wifiRentAddPerUnit)} Wi-Fi`, (data.rent + calc.wifiRentAddPerUnit) * 12)),
        annualRow('Gross potential rent', calc.grossAnnual, true), annualRow(`Vacancy · ${calc.vacancyPct}%`, -calc.vacancyAnnual),
        annualRow(`Water bill-back · ${calc.waterBillBackPct}%`, calc.waterBillBackAnnual), annualRow('Laundry net income', calc.laundryNetAnnual), annualRow('Effective gross income', data.egi, true),
      ] },
      { title: 'Operating expenses · 14 lines', columns: ['Monthly', 'Annual'], rows: [
        ...data.expenses.map((e) => annualRow(e.label, e.annual)), annualRow('Total OpEx', calc.totalExpensesAnnual, true),
        { label: 'Expense ratio · % of EGI', values: [pct(data.expenseRatio), pct(data.expenseRatio)] }, annualRow('NOI', s.noiAnnual, true),
      ] },
    );
  }
  tables.push(
    { title: 'Stage 1 · acquisition & renovation', columns: ['Amount'], rows: [
      row('Purchase price', cash(ledger.purchaseOriginal)),
      ...(Number(base?.askPrice) > 0 ? [row('Seller’s ask · secondhand, not confirmed', cash(Number(base.askPrice)))] : []),
      ...(tab === '1b' ? [
        row('Purchase note payment / month', cash(ledger.notePay)),
        row('Renovation note principal', cash(ledger.renoPrincipal)),
        row('Renovation note payment / month', cash(ledger.renoPay)),
        row('Acquisition closing costs', cash(ledger.closingAll)),
        row('Deferred bills & interest', cash(ledger.deferredTotal)),
      ] : [
        row('Bridge commitment', cash(bridge.commitment)),
        row('Actual advanced principal', cash(bridge.actualAdvancedPrincipal)),
        row(`Bridge rate · ${bridge.ratePct}% IO`, `${s.holdMonths} months`),
        row('Closing, processing, points & draws', cash(data.bridgeFees)),
        row('Interest paid during hold', cash(bridge.paidInterest)),
        row('Deferred interest at refi', cash(bridge.deferredInterest)),
      ]),
      row(`Buyer realtor fee · paid at ${s.realtorFee.timing}`, cash(s.realtorFee.amount)),
      row('Total cost · ex-contingency', cash(m.totalCostIn), true),
      row('Total cost · incl. contingency', cash(full.totalCostIn)),
    ] },
    { title: 'Stage 2 · DSCR refinance', columns: ['Amount'], rows: [
      row('Maximum LTV', `${s.refiLtv}%`), row('Refinance loan', cash(s.refiLoan), true), row('Refi fees & lender reserves', cash(s.refiFeesAndReserve)),
      row('Stage 1 payoff · before realtor fee', cash(payoff)), row('Buyer realtor fee due at refi', cash(s.realtorFee.refi)), row('Total payoff incl. realtor fee', cash(payoff + s.realtorFee.refi), true),
      row('Net cash-out · ex-contingency', cash(m.refiCash), true), row('Net cash-out · incl. contingency', cash(full.refiCash)), row('Permanent debt service / month', cash(s.refiPaymentMo)),
    ] },
    { title: 'Itemized repairs & setup', columns: ['Amount'], rows: [
      ...repairs.map((r) => row(r.label, cash(r.amount))), row('Repairs & setup · ex-contingency', cash(ledger.plannedRepairs), true), row('Contingency · added only if used', cash(ledger.contingencyTotal)), row('Total repairs & setup budget', cash(ledger.plannedRepairs + ledger.contingencyTotal), true),
    ] },
  );
  return {
    title: p.title,
    intro: `Stabilized annual operations · refinance at month ${s.holdMonths}. Negative cash-out means cash required.`,
    tables,
    note: 'The contingency case uses the same live financing model with the full reserve drawn, including its interest and payoff effects.',
  };
}

// Flattens one tab into rows of plain cells for a spreadsheet: title, intro, then each table.
export function proformaTabGrid(view) {
  const width = 3;
  const pad = (cells) => [...cells, ...Array(Math.max(0, width - cells.length)).fill('')];
  const out = [pad([view.title]), pad([view.intro]), pad([])];
  for (const t of view.tables) {
    out.push(pad([t.title]), pad(['Line item', ...t.columns]));
    for (const r of t.rows) out.push(pad([r.label, ...r.values]));
    out.push(pad([]));
  }
  if (view.note) out.push(pad([view.note]));
  return out;
}
