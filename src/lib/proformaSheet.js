import { buildDealSnapshot } from './dealSnapshot.js';
import { computeOpex, resolveCanonicalOpex, resolveCanonicalLaundry } from './opex.js';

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
  const { base = {}, plan = null, guide = null } = input;
  const snapshot = buildDealSnapshot({ ...input, contingencyUsed: 0 });
  const withContingency = buildDealSnapshot({ ...input, contingencyUsed: snapshot.ledger1A.contingencyTotal });
  const units = Math.max(1, Math.round(Number(base.units) || 10));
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
  if (plan?.costs?.length) {
    repairs.push(...plan.costs.map((c) => ({ label: c.group === 'laundry' || /laundry|speed queen|kiosoft/i.test(c.label) ? `Speed Queen laundry buildout · ${c.label}` : `Setup / building · ${c.label}`, amount: Number(c.cost) || 0 })));
  } else {
    repairs.push(...guideLines.filter((l) => l.key !== 'units' && l.key !== 'contingency').flatMap((l) => l.items?.length ? l.items.map((i) => ({ label: `${l.title || 'Setup / building'} · ${i.label}`, amount: Number(i.amount) })) : [{ label: /^laundry/.test(l.key) ? `Speed Queen laundry buildout · ${l.title}` : l.title || l.label, amount: Number(l.amount) }]));
  }
  const remainder = snapshot.ledger1A.plannedRepairs - repairs.reduce((sum, r) => sum + (r.amount || 0), 0);
  if (Math.abs(remainder) > 0.01) repairs.push({ label: 'Shared repair budget · not itemized', amount: remainder });
  const bridge = snapshot.bridgePkg;
  const bridgeFees = bridge.closing + bridge.processing + bridge.points + bridge.drawFeesTotal;
  return { snapshot, withContingency, units, rent, calc, egi, expenseRatio: egi > 0 && calc ? calc.totalExpensesAnnual / egi * 100 : null, expenses: calc ? expenseFields.map(([label, key]) => ({ label, annual: calc[key] })) : [], repairs, bridgeFees,
    cashAtClosing: { '1a': snapshot.ledger1A.buyerFundedRepairs + snapshot.ledger1A.buyerUpfrontClosing + Math.max(0, Number(input.offer?.inputs?.buyerCash) || 0) + snapshot.realtorFee.closing, '1b': bridge.downPayment + snapshot.realtorFee.closing },
  };
}
