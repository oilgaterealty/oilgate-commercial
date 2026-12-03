import { useEffect, useId, useState } from 'react';
import { Card, CardTitle } from './Shell.jsx';
import { useDealModel } from '../lib/useDealModel.js';
import { supabase } from '../lib/supabase.js';
import { buildProformaSheetData, rentCompBenchmarks } from '../lib/proformaSheet.js';
import { money } from '../lib/dealmath.js';

const SHEET_BASE = 'https://docs.google.com/spreadsheets/d/1AGDbIhEwjoQREIPnnLJddh2MT0WwFikf-ZWwDi7DRiM';

const pct = (n) => Number.isFinite(n) ? `${n.toFixed(1)}%` : '—';
const cash = (n) => Number.isFinite(n) ? money(n) : 'Not itemized';
const row = (label, value, total = false) => ({ label, values: [value], total });
const annualRow = (label, annual, total = false) => ({ label, values: [cash(annual / 12), cash(annual)], total });

function SheetTable({ title, columns = ['Amount'], rows }) {
  return (
    <section className="min-w-0 overflow-hidden rounded-xl border border-line bg-white">
      <h3 className="bg-ink px-4 py-3 text-base font-semibold text-white">{title}</h3>
      <table className="w-full table-fixed text-sm">
        <caption className="sr-only">{title}</caption>
        <colgroup><col style={{ width: columns.length === 1 ? '62%' : '44%' }} />{columns.map((c) => <col key={c} />)}</colgroup>
        <thead className="bg-paper text-xs text-ink-soft"><tr><th scope="col" className="px-3 py-2 text-left font-medium">Line item</th>{columns.map((c) => <th key={c} scope="col" className="px-3 py-2 text-right font-medium">{c}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => (
          <tr key={`${r.label}-${i}`} className={`border-t border-line ${r.total ? 'bg-paper font-semibold' : i % 2 ? 'bg-paper/40' : ''}`}>
            <th scope="row" className="break-words px-3 py-3 text-left font-[inherit] leading-snug text-ink">{r.label}</th>
            {r.values.map((v, j) => <td key={j} className="break-words px-3 py-3 text-right align-top tabular-nums text-ink">{v}</td>)}
          </tr>
        ))}</tbody>
      </table>
    </section>
  );
}

export function NativeProformaSheet({ base, plan, offer, bridgeOffer, guide, comps, role = 'owner' }) {
  const showSellerTab = role === 'owner';
  const tabs = showSellerTab ? [['1a', 'Plan 1A'], ['1b', 'Plan 1B'], ['comps', 'Rent Comps']] : [['1a', 'Plan 1A'], ['comps', 'Rent Comps']];
  const [rawTab, setTab] = useState('1a');
  const tab = !showSellerTab && rawTab === '1b' ? '1a' : rawTab;
  const id = useId();
  const data = buildProformaSheetData({ base, plan, offer, bridgeOffer, guide, comps, role });
  const { snapshot: s, withContingency, calc, repairs } = data;
  const p = tab === '1b' ? s.plan1B : s.plan1A;
  const m = p.metrics;
  const full = tab === '1b' ? withContingency.plan1B.metrics : withContingency.plan1A.metrics;
  const ledger = s.ledger1A;
  const bridge = s.bridgePkg;
  const payoff = tab === '1b' ? ledger.sellerPayoff + ledger.refiClosing : bridge.bridgePayoff;
  const summary = [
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
  ];
  const financing = [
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
  ];
  return (
    <div className="min-w-0 space-y-4" data-native-proforma>
      <Card>
        <CardTitle>Proforma sheet</CardTitle>
        <p className="mt-2 max-w-prose text-sm leading-relaxed text-ink-soft">Live numbers from this deal — view-only. Open in Google Sheets to make your own editable copy.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <a href={`${SHEET_BASE}/edit?usp=sharing`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-ink px-4 py-2 text-sm font-medium text-white hover:bg-ink-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink">Open in Google Sheets</a>
          <a href={`${SHEET_BASE}/copy`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-ink px-4 py-2 text-sm font-medium text-ink hover:bg-paper focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink">Make a copy</a>
        </div>
      </Card>
      <div role="tablist" aria-label="Proforma worksheets" className={`grid ${tabs.length === 3 ? 'grid-cols-3' : 'grid-cols-2'} gap-2`}>
        {tabs.map(([key, label]) => (
          <button key={key} id={`${id}-${key}`} type="button" role="tab" aria-selected={tab === key} aria-controls={`${id}-panel`} tabIndex={tab === key ? 0 : -1}
            onClick={() => setTab(key)} onKeyDown={(e) => {
              const keys = tabs.map(([k]) => k);
              const next = e.key === 'Home' ? 0 : e.key === 'End' ? keys.length - 1 : e.key === 'ArrowRight' ? (keys.indexOf(tab) + 1) % keys.length : e.key === 'ArrowLeft' ? (keys.indexOf(tab) + keys.length - 1) % keys.length : null;
              if (next !== null) { e.preventDefault(); setTab(keys[next]); document.getElementById(`${id}-${keys[next]}`)?.focus(); }
            }} className={`min-h-[44px] rounded-full border px-2 py-2 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink ${tab === key ? 'border-ink bg-ink text-white' : 'border-line bg-white text-ink hover:bg-paper'}`}><span className="capitalize">{label}</span></button>
        ))}
      </div>
      <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-${tab}`} tabIndex={0} className="min-w-0 space-y-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink">
        {tab === 'comps' ? <>
          <h2 className="font-display text-xl font-semibold text-ink">Highland Square rent comps</h2>
          <p className="text-sm leading-relaxed text-ink-soft">Comp survey from the linked workbook, retrieved November 30, 2026. These are survey benchmarks; the subject rent follows this deal’s live model.</p>
          <SheetTable title="Comp summary" columns={['Rent / mo', 'Rent / SF']} rows={rentCompBenchmarks.map((c) => ({ label: `${c.label} · ${c.count} comps`, values: [cash(c.rent), `$${c.perSf.toFixed(2)}`] }))} />
          <SheetTable title="Subject · 23–27 Charlotte" rows={[
            row('Base rent / unit / month', cash(data.rent)), row('Modeled average unit size', '810 SF'), row('Subject base rent / SF', `$${(data.rent / 810).toFixed(2)}`),
          ]} />
          <p className="text-sm leading-relaxed text-ink-soft">At {cash(data.rent)}/month, the subject’s base rent is {data.rent < rentCompBenchmarks[0].rent ? 'below' : 'at or above'} the surveyed 2BR average of {cash(rentCompBenchmarks[0].rent)}/month. Wi-Fi and water bill-back are separate. The ~810 SF average comes from the Summit County commercial card (~8,100 SF residential across 10 units); individual units remain unmeasured. Rent/SF benchmarks use only comps with reported square footage.</p>
        </> : <>
          <div><h2 className="font-display text-xl font-semibold text-ink">{p.title}</h2><p className="mt-1 text-sm text-ink-soft">Stabilized annual operations · refinance at month {s.holdMonths}. Negative cash-out means cash required.</p></div>
          <SheetTable title="Key returns & refi summary" rows={summary} />
          {calc ? <>
            <SheetTable title="Rent roll & income" columns={['Monthly', 'Annual']} rows={[
              ...Array.from({ length: data.units }, (_, i) => annualRow(`Unit ${i + 1} · ${cash(data.rent)} + ${cash(calc.wifiRentAddPerUnit)} Wi-Fi`, (data.rent + calc.wifiRentAddPerUnit) * 12)),
              annualRow('Gross potential rent', calc.grossAnnual, true), annualRow(`Vacancy · ${calc.vacancyPct}%`, -calc.vacancyAnnual),
              annualRow(`Water bill-back · ${calc.waterBillBackPct}%`, calc.waterBillBackAnnual), annualRow('Laundry net income', calc.laundryNetAnnual), annualRow('Effective gross income', data.egi, true),
            ]} />
            <SheetTable title="Operating expenses · 14 lines" columns={['Monthly', 'Annual']} rows={[
              ...data.expenses.map((e) => annualRow(e.label, e.annual)), annualRow('Total OpEx', calc.totalExpensesAnnual, true),
              { label: 'Expense ratio · % of EGI', values: [pct(data.expenseRatio), pct(data.expenseRatio)] }, annualRow('NOI', s.noiAnnual, true),
            ]} />
          </> : <p role="status" className="rounded-xl border border-line bg-white p-4 text-sm">The itemized operating model has not been shared. Open the deal’s operating numbers to review the available assumptions.</p>}
          <SheetTable title="Stage 1 · acquisition & renovation" rows={financing} />
          <SheetTable title="Stage 2 · DSCR refinance" rows={[
            row('Maximum LTV', `${s.refiLtv}%`), row('Refinance loan', cash(s.refiLoan), true), row('Refi fees & lender reserves', cash(s.refiFeesAndReserve)),
            row('Stage 1 payoff · before realtor fee', cash(payoff)), row('Buyer realtor fee due at refi', cash(s.realtorFee.refi)), row('Total payoff incl. realtor fee', cash(payoff + s.realtorFee.refi), true),
            row('Net cash-out · ex-contingency', cash(m.refiCash), true), row('Net cash-out · incl. contingency', cash(full.refiCash)), row('Permanent debt service / month', cash(s.refiPaymentMo)),
          ]} />
          <SheetTable title="Itemized repairs & setup" rows={[
            ...repairs.map((r) => row(r.label, cash(r.amount))), row('Repairs & setup · ex-contingency', cash(ledger.plannedRepairs), true), row('Contingency · added only if used', cash(ledger.contingencyTotal)), row('Total repairs & setup budget', cash(ledger.plannedRepairs + ledger.contingencyTotal), true),
          ]} />
          <p className="text-sm leading-relaxed text-ink-soft">The contingency case uses the same live financing model with the full reserve drawn, including its interest and payoff effects. Google Sheets is a separate editable copy and may use different assumptions.</p>
        </>}
      </div>
    </div>
  );
}

export default function ProformaSheetView({ deal, role, preview = false, base: activeBase, guide: activeGuide }) {
  const model = useDealModel(deal, { owner: role === 'owner', onlyShared: preview ? role : undefined });
  const [sharedGuide, setSharedGuide] = useState(null);
  useEffect(() => {
    if (!deal?.id || role === 'owner' || activeGuide) return undefined;
    let live = true;
    const load = () => supabase.rpc('commercial_get_lead_guide', { p_deal: deal.id }).then(({ data }) => {
      const raw = Array.isArray(data) ? data[0] : data;
      if (live) setSharedGuide(raw?.guide || raw || null);
    });
    load(); window.addEventListener('focus', load);
    return () => { live = false; window.removeEventListener('focus', load); };
  }, [deal?.id, role, activeGuide, model.offers]);
  if (!['owner', 'reviewer', 'lender'].includes(role)) return null;
  if (!Array.isArray(model.offers)) return <Card><p role="status">Loading proforma…</p></Card>;
  const wrapOffer = model.offers.find((o) => o.structure === 'wrap') || null;
  const bridgeOffer = model.offers.find((o) => o.structure !== 'wrap') || null;
  const primaryOffer = wrapOffer || bridgeOffer || model.offers[0] || null;
  const guide = activeGuide || model.liveGuide || sharedGuide || primaryOffer?.seller_summary?.guide || wrapOffer?.seller_summary?.guide;
  if (!primaryOffer) return <Card><CardTitle>Proforma sheet</CardTitle><p role="status">Plan 1A has not been shared with this role.</p></Card>;
  return <NativeProformaSheet base={activeBase || model.base} plan={model.plan} offer={wrapOffer || primaryOffer} bridgeOffer={bridgeOffer} guide={guide} comps={model.comps} role={role} />;
}
