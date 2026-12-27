import { buildDealSnapshot } from './dealSnapshot.js';
import { computeOpex, resolveCanonicalOpex, resolveCanonicalLaundry } from './opex.js';
import { isLegacyDeal } from './legacyDeal.js';

// Source: linked workbook, "Rent Comp Analysis", retrieved 2026-11-30.
// Survey rents include all comps; $/SF averages include only reported SF.
export const rentCompBenchmarks = Object.freeze([
  { label: '2BR', count: 8, rent: 1115.25, perSf: 1.111207763 },
  { label: '1BR', count: 5, rent: 899.6, perSf: 1.133858199 },
  { label: 'Studio', count: 2, rent: 681.5, perSf: 1.223076923 },
]);

const expenseFields = [
  ['Taxes', 'taxesAnnual'], ['Insurance', 'insuranceAnnual'],
  ['Water / sewer / trash', 'waterSewerTrashAnnual'], ['Common area utilities', 'commonAreaUtilitiesAnnual'],
  ['Wi-Fi', 'wifiAnnual'], ['Cameras', 'camerasAnnual'], ['Management help', 'mgmtHelpAnnual'],
  ['Repairs & maintenance', 'repairsMaintAnnual'], ['Reserves', 'reservesAnnual'],
  ['Snow / lawn', 'snowLawnAnnual'], ['Rental registration', 'rentalRegAnnual'],
  ['Pest control', 'pestControlAnnual'], ['Turnover', 'turnoverAnnual'], ['Legal / accounting', 'legalAccountingAnnual'],
];

export function buildProformaSheetData(input = {}) {
  const { deal = null, dealSlug = null, base = {}, plan = null, guide = null, comps = [] } = input;
  const dealRef = deal || dealSlug;
  const legacy = isLegacyDeal(dealRef);
  const snapshot = buildDealSnapshot({ ...input, contingencyUsed: 0 });
  const withContingency = buildDealSnapshot({ ...input, contingencyUsed: snapshot.ledger1A.contingencyTotal });
  const units = Math.max(1, Math.round(Number(base.units) || (legacy ? 10 : 1)));
  const rent = Math.max(0, Number(base.rent ?? guide?.rentValue?.ourRent ?? guide?.rent) || 0);
  const calc = computeOpex({ opex: resolveCanonicalOpex(base, plan, guide), laundry: resolveCanonicalLaundry(base, plan, guide), units, rentedUnits: units, grossRentMonthly: units * rent, applyVacancy: true, capRate: snapshot.capRate });
  const egi = calc ? calc.effectiveRentAnnual + calc.waterBillBackAnnual + calc.laundryNetAnnual : 0;
  const guideLines = guide?.costSummary?.lines || [];
  const guideUnits = guideLines.find((l) => l.key === 'units')?.items || [];
  const repairs = Array.from({ length: units }, (_, i) => {
    const unit = plan?.units?.find((u) => String(u.id) === String(i + 1));
    const item = guideUnits.find((u) => u.key === `unit-${i + 1}` || u.label === `Unit ${i + 1}`);
    return { label: `Unit ${i + 1}`, amount: unit ? Number(unit.rehab) : item ? Number(item.amount) : null };
  });
  const laundryPrefix = legacy ? 'Speed Queen laundry buildout' : 'Laundry buildout';
  if (plan?.costs?.length) {
    repairs.push(...plan.costs.map((c) => ({ label: c.group === 'laundry' || /laundry|speed queen|kiosoft/i.test(c.label) ? `${laundryPrefix} · ${c.label}` : `Setup / building · ${c.label}`, amount: Number(c.cost) || 0 })));
  } else {
    repairs.push(...guideLines.filter((l) => l.key !== 'units' && l.key !== 'contingency').flatMap((l) => l.items?.length ? l.items.map((i) => ({ label: `${l.title || 'Setup / building'} · ${i.label}`, amount: Number(i.amount) })) : [{ label: /^laundry/.test(l.key) ? `${laundryPrefix} · ${l.title}` : l.title || l.label, amount: Number(l.amount) }]));
  }
  const remainder = snapshot.ledger1A.plannedRepairs - repairs.reduce((sum, r) => sum + (r.amount || 0), 0);
  if (Math.abs(remainder) > 0.01) repairs.push({ label: 'Shared repair budget · not itemized', amount: remainder });
  const bridge = snapshot.bridgePkg;
  const bridgeFees = bridge.closing + bridge.processing + bridge.points + bridge.drawFeesTotal;
  const dealInputs = buildDealInputsRows({ deal: dealRef, base, plan, offer: input.offer, bridgePkg: bridge, snapshot, calc, expenses: calc ? expenseFields.map(([label, key]) => ({ label, annual: calc[key] })) : [], repairs });
  const dealTitle = String(deal?.title || deal?.address || base?.title || '').trim();
  return { snapshot, withContingency, units, rent, calc, egi, dealInputs, expenseRatio: egi > 0 && calc ? calc.totalExpensesAnnual / egi * 100 : null, expenses: calc ? expenseFields.map(([label, key]) => ({ label, annual: calc[key] })) : [], repairs, bridgeFees,
    isLegacy: legacy, dealTitle, comps: Array.isArray(comps) ? comps : [],
    cashAtClosing: { '1a': bridge.downPayment + snapshot.realtorFee.closing, '1b': snapshot.ledger1A.buyerFundedRepairs + snapshot.ledger1A.buyerUpfrontClosing + Math.max(0, Number(input.offer?.inputs?.buyerCash) || 0) + snapshot.realtorFee.closing },
  };
}

export function buildDealInputsRows({ deal = null, dealSlug = null, base = {}, plan = null, offer = null, bridgePkg = {}, snapshot = {}, calc = null, expenses = [], repairs = [] } = {}) {
  const legacy = isLegacyDeal(deal || dealSlug);
  const wrapInputs = offer?.inputs || {};
  const trackingSince = typeof base.trackingSince === 'string' && base.trackingSince.trim() ? base.trackingSince.trim() : '2026-04-01';
  const purchasePrice = snapshot?.ledger1A?.purchaseOriginal ?? Number(base.purchasePrice || base.ourOffer || (legacy ? 275000 : 0));
  const plannedRepairs = snapshot?.ledger1A?.plannedRepairs ?? (legacy ? 125940 : 0);
  const contingency = snapshot?.ledger1A?.contingencyTotal ?? Number(plan?.contingency ?? base.contingency ?? (legacy ? 20000 : 0));
  const rows = [
    { section: 'Deal & Tracking', key: 'trackingSince', label: 'Off-market tracking start date', value: trackingSince, unit: 'YYYY-MM-DD' },
    { section: 'Deal & Tracking', key: 'askPrice', label: 'Seller ask price', value: Number(base.askPrice || 0), unit: 'USD' },
    { section: 'Deal & Tracking', key: 'purchasePrice', label: 'Master purchase price / Clean Buyout offer', value: purchasePrice, unit: 'USD' },
    { section: 'Deal & Tracking', key: 'units', label: 'Residential units', value: Math.max(1, Math.round(Number(base.units) || (legacy ? 10 : 1))), unit: 'units' },
    { section: 'Deal & Tracking', key: 'holdMonths', label: 'Hold period to refinance', value: snapshot?.holdMonths ?? 12, unit: 'months' },
    { section: 'Plan 1A — Bridge Loan', key: 'bridgeRate', label: 'Bridge interest rate (IO non-Dutch)', value: Number(bridgePkg.ratePct ?? base.bridgeRate ?? 10), unit: '%' },
    { section: 'Plan 1A — Bridge Loan', key: 'bridgePointsPct', label: 'Bridge origination points', value: Number(bridgePkg.pointsPct ?? base.bridgePointsPct ?? 1), unit: '%' },
    { section: 'Plan 1A — Bridge Loan', key: 'bridgeProcessing', label: 'Bridge processing fee', value: Number(bridgePkg.processing ?? base.bridgeProcessing ?? (legacy ? 1295 : 0)), unit: 'USD' },
    { section: 'Plan 1A — Bridge Loan', key: 'bridgeClosing', label: 'Bridge closing costs', value: Number(bridgePkg.closing ?? base.bridgeClosing ?? (legacy ? 5500 : 0)), unit: 'USD' },
    { section: 'Plan 1A — Bridge Loan', key: 'bridgeDeferredMonths', label: 'Bridge deferred interest months', value: Number(bridgePkg.deferredMonths ?? base.bridgeDeferredMonths ?? 2), unit: 'months' },
    { section: 'Plan 1A — Bridge Loan', key: 'bridgeDrawFeesTotal', label: 'Bridge draw inspection fees', value: Number(bridgePkg.drawFeesTotal ?? (legacy ? 800 : 0)), unit: 'USD' },
    { section: 'Plan 1A — Bridge Loan', key: 'bridgeLtcPct', label: 'Bridge LTC cap', value: Number(bridgePkg.ltcPct ?? base.bridgeLtcPct ?? 100), unit: '%' },
    { section: 'Plan 1B — Seller Financing', key: 'sellerNote', label: 'Seller purchase note', value: purchasePrice, unit: 'USD' },
    { section: 'Plan 1B — Seller Financing', key: 'sellerRate', label: 'Seller purchase note rate', value: Number(wrapInputs.rate ?? 6.5), unit: '%' },
    { section: 'Plan 1B — Seller Financing', key: 'sellerAmortYears', label: 'Seller purchase note amortization', value: Number(wrapInputs.amortYears ?? 25), unit: 'years' },
    { section: 'Plan 1B — Seller Financing', key: 'sellerRenoRate', label: 'Seller renovation note rate (IO)', value: Number(wrapInputs.renoRate ?? 8), unit: '%' },
    { section: 'Permanent DSCR Refi', key: 'valueCapRate', label: 'Market cap rate', value: Number(snapshot?.capRate ?? base.valueCapRate ?? 9), unit: '%' },
    { section: 'Permanent DSCR Refi', key: 'refiLtv', label: 'Max refinance LTV', value: Number(base.refiLtv ?? 75), unit: '%' },
    { section: 'Permanent DSCR Refi', key: 'refiRate', label: 'Permanent DSCR rate', value: Number(base.refiRate ?? 7.5), unit: '%' },
    { section: 'Permanent DSCR Refi', key: 'refiYears', label: 'Permanent DSCR amortization', value: Number(base.refiYears ?? 30), unit: 'years' },
    { section: 'Permanent DSCR Refi', key: 'refiFeesFlat', label: 'Permanent refinance flat fees', value: Number(base.refiFeesFlat ?? (legacy ? 15000 : 0)), unit: 'USD' },
    { section: 'Realtor Pay', key: 'option_a_refi', label: 'Option A — Acquisition pay at refi', value: 10000, unit: 'USD' },
    { section: 'Realtor Pay', key: 'option_b_closing', label: 'Option B — Acquisition 3% at closing', value: Math.round(purchasePrice * 0.03), unit: 'USD' },
    { section: 'Realtor Pay', key: 'option_1_bonus', label: 'Option 1 — Lease-up 3-mo bonus (/unit)', value: 600, unit: 'USD/unit' },
    { section: 'Realtor Pay', key: 'option_2_split', label: 'Option 2 — Lease-up 50/50 split (/unit)', value: 500, unit: 'USD/unit' },
    { section: 'Rent & Income', key: 'rent', label: 'Base rent per unit / mo', value: Number(base.rent ?? (legacy ? 1000 : 0)), unit: 'USD/mo' },
    { section: 'Rent & Income', key: 'wifiRentAddPerUnit', label: 'Wi-Fi rent add-on / unit / mo', value: Number(calc?.wifiRentAddPerUnit ?? (legacy ? 30 : 0)), unit: 'USD/mo' },
    { section: 'Rent & Income', key: 'vacancyPct', label: 'Stabilized vacancy rate', value: Number(calc?.vacancyPct ?? 5), unit: '%' },
    { section: 'Rent & Income', key: 'waterBillBackPct', label: 'Water bill-back %', value: Number(calc?.waterBillBackPct ?? (legacy ? 75 : 0)), unit: '%' },
    { section: 'Rent & Income', key: 'laundryNetAnnual', label: legacy ? 'Net annual Speed Queen laundry income' : 'Net annual laundry income', value: Math.round(Number(calc?.laundryNetAnnual ?? 0)), unit: 'USD/yr' },
    ...expenses.map((e) => ({ section: 'Operating Expenses (14 Lines)', key: e.label, label: e.label, value: Math.round(Number(e.annual || 0)), unit: 'USD/yr' })),
    ...repairs.map((r) => ({ section: 'Itemized Repairs', key: r.label, label: r.label, value: Math.round(Number(r.amount || 0)), unit: 'USD' })),
    { section: 'Itemized Repairs', key: 'plannedRepairs', label: 'Rehab subtotal (ex-contingency)', value: Math.round(plannedRepairs), unit: 'USD' },
    { section: 'Itemized Repairs', key: 'contingency', label: 'Renovation contingency', value: Math.round(contingency), unit: 'USD' },
    { section: 'Itemized Repairs', key: 'repairsTotal', label: 'Total repairs & setup budget', value: Math.round(plannedRepairs + contingency), unit: 'USD' },
  ];
  return rows;
}
