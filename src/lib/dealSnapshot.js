import { BASE_DEFAULTS, breakEven, computeTakeout, money, pmt } from './dealmath.js';
import { LENDER_DEFAULTS, buildLenderPackage, moneyCents } from './lenderModel.js';
import { computeOpex, resolveCanonicalLaundry, resolveCanonicalOpex, resolveCapRate, resolveHoldMonths } from './opex.js';
import { resolveRealtorFee } from './realtorFee.js';

export { resolveHoldMonths };

const num = (v, d = 0) => (v !== undefined && v !== null && v !== '' && Number.isFinite(+v) ? +v : d);

export const DEAL_VERDICT_THRESHOLDS = Object.freeze({
  minDscrDeal: 1.25,
  minDscrNoDeal: 1.0,
  minEquityCreated: 0,
  minCashFlowMonthly: 0,
  minCashOnCashPct: 10,
});

function resolveUnitStartMonths(plan, base) {
  const units = Array.isArray(plan?.units) ? plan.units : [];
  if (!units.length) return [];
  const leaseUpWeeks = Math.max(0, num(plan?.leaseUpWeeks, 4));
  const weeksPerMonth = 52 / 12;
  return units.map((u) => {
    if (u.occupied) return 1;
    const ready = Math.max(0, num(u.ready, 0));
    return Math.floor((ready + leaseUpWeeks) / weeksPerMonth) + 2;
  });
}

function buildFallbackDrawsForMonths(rawDraws, termMonths, contingencyUsed = 0) {
  if (!Array.isArray(rawDraws) || rawDraws.length === 0) return null;
  const m = Math.max(1, Math.round(num(termMonths, 12)));
  const out = Array.from({ length: m }, (_, i) => Math.max(0, num(rawDraws[i], 0)));
  for (let i = m; i < rawDraws.length; i++) {
    out[m - 1] += Math.max(0, num(rawDraws[i], 0));
  }
  const workBudget = out.reduce((s, v) => s + v, 0);
  const cont = Math.max(0, num(contingencyUsed, 0));
  if (cont > 0) {
    if (workBudget > 0) {
      for (let i = 0; i < m; i++) out[i] += (cont * out[i]) / workBudget;
    } else {
      out[0] += cont;
    }
  }
  return out;
}

// Public-safe monthly seller-note hold simulation matching dealplan.simulateSellerNoteLedger
// without importing owner-only dealplan.js.
export function simulateSellerNoteHold({
  base = {},
  plan = null,
  offer = null,
  guide = null,
  holdMonths = null,
  contingencyUsed = 0,
} = {}) {
  const opex = resolveCanonicalOpex(base, plan, guide);
  const laundry = resolveCanonicalLaundry(base, plan, guide);
  const commonBase = {
    ...BASE_DEFAULTS,
    ...base,
    ...(opex ? { opex } : {}),
    ...(laundry ? { laundry } : {}),
  };
  const x = offer?.inputs && typeof offer.inputs === 'object' ? offer.inputs : {};
  const isWrap = !offer?.structure || offer.structure === 'wrap';
  const posVal = (...vals) => { for (const v of vals) { const n = num(v, 0); if (n > 0) return n; } return 0; };
  const purchaseOriginal = posVal(commonBase.purchasePrice, x.note, x.price, plan?.sellerLoanBalance);
  const purchaseRate = Math.max(0, num(x.rate, 0));
  const purchaseAmortYears = Math.max(0, num(x.amortYears, 0));
  const billsFromRent = Boolean(x.billsFromRent);
  const renoFromSeller = isWrap && Boolean(x.renoFromSeller);
  const renoRate = Math.max(0, num(x.renoRate, 8));

  const contingencyTotal = Math.max(0, num(plan?.contingency, num(guide?.costSummary?.contingency, num(commonBase.contingency, 0))));
  const usedCont = Math.max(0, Math.min(contingencyTotal, num(contingencyUsed, 0)));

  const planUnitsTotal = Array.isArray(plan?.units) ? plan.units.reduce((s, u) => s + Math.max(0, num(u.rehab, 0)), 0) : 0;
  const planCostsTotal = Array.isArray(plan?.costs) ? plan.costs.filter((c) => num(c.cost, 0) > 0).reduce((s, c) => s + num(c.cost, 0), 0) : 0;
  const hasPlanCosts = Boolean((Array.isArray(plan?.units) && plan.units.length > 0) || (Array.isArray(plan?.costs) && plan.costs.length > 0));
  const plannedRepairs = hasPlanCosts
    ? (planUnitsTotal + planCostsTotal)
    : (guide?.costSummary?.rehabTotal !== undefined
        ? Math.max(0, num(guide.costSummary.rehabTotal, 0))
        : (guide?.costSummary?.planned !== undefined
            ? Math.max(0, num(guide.costSummary.planned, 0))
            : (guide?.holdSchedule?.workBudget > 0
                ? Math.max(0, num(guide.holdSchedule.workBudget, 0))
                : (guide?.costSummary?.total > 0
                    ? Math.max(0, num(guide.costSummary.total, 0) - contingencyTotal)
                    : Math.max(0, num(commonBase.rehab, 0) - contingencyTotal)))));

  const closingFromOffer = Math.max(0, x.exerciseClosing !== undefined && x.exerciseClosing !== '' ? num(x.exerciseClosing) : num(x.closing, 0));
  const closingAll = closingFromOffer
    || Math.max(0, num(commonBase.bridgeClosing, 0))
    || Math.max(0, num(plan?.bridgeClosing, 0))
    || Math.max(0, num(guide?.refi?.closingInLoan, 0))
    || Math.max(0, num(guide?.refi?.closing, 0));
  const closingInLoan = isWrap ? closingAll : 0;
  const refiClosing = closingAll - closingInLoan;
  const renoPrincipal = renoFromSeller ? (plannedRepairs + closingInLoan + usedCont) : 0;
  const renoMo = renoFromSeller ? (renoPrincipal * (renoRate / 100)) / 12 : 0;

  const endMonth = resolveHoldMonths({ base: commonBase, plan, guide, holdMonths });
  const rent = Math.max(0, num(commonBase.rent, 0));
  const totalUnits = Math.max(1, Math.round(num(commonBase.units, 10)));
  const unitStarts = resolveUnitStartMonths(plan, commonBase);
  const guideRented = Array.isArray(guide?.holdSchedule?.rentedPerMonth) ? guide.holdSchedule.rentedPerMonth : null;

  const vacancyPct = opex ? num(opex.vacancyPct, BASE_DEFAULTS.vacancyPct) : num(commonBase.vacancyPct, BASE_DEFAULTS.vacancyPct);
  const wifiAdd = Math.max(0, num(opex?.wifiRentAddPerUnit, 0));
  const unitRent = rent > 0 ? (rent + wifiAdd) * (1 - vacancyPct / 100) : 0;
  const taxesMo = opex ? opex.taxesAnnual / 12 : Math.max(0, num(commonBase.taxes, 0)) / 12;
  const insuranceMo = opex ? opex.insuranceAnnual / 12 : Math.max(0, num(commonBase.insurance, 0)) / 12;
  const waterMo = opex ? opex.waterSewerTrashAnnual / 12 : Math.max(0, num(commonBase.waterMo, 0));
  const emptyUnitUtilMo = Math.max(0, num(commonBase.emptyUnitUtilMo, 0));

  let principalBalance = purchaseOriginal;
  let totalPrincipalPaid = 0;
  let totalInterestAccrued = 0;
  let totalInterestPaid = 0;
  let totalRenoInterestAccrued = 0;
  let totalRenoInterestPaid = 0;
  let totalOperatingReceipts = 0;
  let totalOperatingExpenses = 0;
  let totalNoi = 0;
  let netOwnerCash = 0;
  let bills = 0;
  let unpaidPurchaseInterest = 0;
  let renoNote = 0;

  for (let m = 1; m <= endMonth; m++) {
    let rented = totalUnits;
    if (guideRented && guideRented.length > 0) {
      const idx = Math.min(guideRented.length - 1, m - 1);
      rented = Math.max(0, Math.min(totalUnits, num(guideRented[idx], totalUnits)));
    } else if (unitStarts.length > 0) {
      rented = unitStarts.filter((s) => s <= m).length;
    }
    const empty = Math.max(0, totalUnits - rented);
    const rowOpex = opex
      ? computeOpex({ opex, laundry, units: totalUnits, rentedUnits: rented, grossRentMonthly: rented * rent, applyVacancy: true })
      : null;
    const rentIn = rowOpex
      ? Math.max(0, rowOpex.effectiveRentMonthly + rowOpex.waterBillBackMonthly + rowOpex.laundryNetMonthly)
      : (unitRent * rented);
    let rentLeft = rentIn;

    const baseBillsMo = rowOpex ? rowOpex.totalExpensesMonthly : (taxesMo + insuranceMo + waterMo);
    const totalBillsMo = baseBillsMo + empty * emptyUnitUtilMo;
    const billsMo = billsFromRent ? totalBillsMo : 0;
    const billsPaid = billsFromRent ? Math.min(rentLeft, billsMo) : 0;
    const billsShort = Math.max(0, billsMo - billsPaid);
    rentLeft -= billsPaid;
    bills += billsShort;

    const interestAccrued = principalBalance * (purchaseRate / 100 / 12);
    const scheduledPayment = purchaseAmortYears > 0
      ? Math.min(pmt(purchaseRate, purchaseAmortYears, purchaseOriginal), principalBalance + interestAccrued)
      : interestAccrued;
    const actualPayment = Math.min(rentLeft, scheduledPayment);
    rentLeft -= actualPayment;

    const interestPaid = Math.min(actualPayment, interestAccrued);
    const unpaidInterest = Math.max(0, interestAccrued - interestPaid);
    const principalPaid = purchaseAmortYears > 0
      ? Math.min(principalBalance, Math.max(0, actualPayment - interestPaid))
      : 0;
    principalBalance = Math.max(0, principalBalance - principalPaid);

    const renoPaid = Math.min(rentLeft, renoMo);
    const renoShort = Math.max(0, renoMo - renoPaid);
    rentLeft -= renoPaid;

    const ownerCash = billsFromRent ? rentLeft : (rentLeft - totalBillsMo);
    unpaidPurchaseInterest += unpaidInterest;
    renoNote += renoShort;
    totalPrincipalPaid += principalPaid;
    totalInterestAccrued += interestAccrued;
    totalInterestPaid += interestPaid;
    totalRenoInterestAccrued += renoMo;
    totalRenoInterestPaid += renoPaid;
    totalOperatingReceipts += rentIn;
    totalOperatingExpenses += totalBillsMo;
    totalNoi += rentIn - totalBillsMo;
    netOwnerCash += ownerCash;
  }

  if (billsFromRent && Number.isFinite(+x.carriedBills) && +x.carriedBills > 0) {
    bills = +x.carriedBills;
  }

  const deferredTotal = bills + unpaidPurchaseInterest + renoNote;
  const sellerPayoff = principalBalance + renoPrincipal + deferredTotal;
  const buyerFundedRepairs = renoFromSeller ? 0 : (plannedRepairs + usedCont);
  const buyerUpfrontClosing = renoFromSeller ? 0 : closingInLoan;
  const holdCash = netOwnerCash - buyerFundedRepairs - buyerUpfrontClosing;

  return {
    holdMonths: endMonth,
    purchaseOriginal,
    remainingPrincipal: principalBalance,
    totalPrincipalPaid,
    totalInterestAccrued,
    totalInterestPaid,
    renoPrincipal,
    totalRenoInterestAccrued,
    totalRenoInterestPaid,
    totalInterest: totalInterestAccrued + totalRenoInterestAccrued,
    plannedRepairs,
    contingencyTotal,
    contingencyUsed: usedCont,
    closingInLoan,
    refiClosing,
    closingAll,
    bills,
    purchaseNote: unpaidPurchaseInterest,
    renoNote,
    deferredTotal,
    sellerPayoff,
    totalNoi,
    totalOperatingReceipts,
    totalOperatingExpenses,
    netOwnerCash,
    holdCash,
    renoFromSeller,
    buyerFundedRepairs,
    buyerUpfrontClosing,
    notePay: purchaseAmortYears > 0 ? pmt(purchaseRate, purchaseAmortYears, purchaseOriginal) : (purchaseOriginal * purchaseRate) / 1200,
    renoPay: renoMo,
  };
}

export function evaluateDealVerdict(metrics = {}, thresholds = DEAL_VERDICT_THRESHOLDS) {
  const t = { ...DEAL_VERDICT_THRESHOLDS, ...(thresholds || {}) };
  const dscr = metrics.dscr;
  const equityCreated = num(metrics.equityCreated, 0);
  const cashFlowMo = num(metrics.cashFlowMo, 0);
  const cashLeftIn = num(metrics.cashLeftIn, 0);
  const cashOnCashPct = metrics.cashOnCashPct;
  const cocInfinite = cashLeftIn <= 0 && cashFlowMo > t.minCashFlowMonthly;

  const dscrPass = Number.isFinite(dscr) && dscr >= t.minDscrDeal;
  const equityPass = equityCreated > t.minEquityCreated;
  const cashFlowPass = cashFlowMo > t.minCashFlowMonthly;
  const cocPass = cocInfinite || (Number.isFinite(cashOnCashPct) && cashOnCashPct >= t.minCashOnCashPct);

  const checks = [dscrPass, equityPass, cashFlowPass, cocPass];
  const failCount = checks.filter((passed) => !passed).length;
  const hardFail = !Number.isFinite(dscr) || dscr < t.minDscrNoDeal || equityCreated <= t.minEquityCreated;

  let label = 'Deal';
  let tone = 'pass';
  if (hardFail || failCount >= 2) {
    label = 'No deal';
    tone = 'fail';
  } else if (failCount === 1) {
    label = 'Thin';
    tone = 'warn';
  }

  return {
    label,
    tone,
    passCount: checks.length - failCount,
    failCount,
  };
}

function buildPlanSnapshotRows({
  totalCostIn,
  totalCostOverlay,
  arv,
  arvOverlay,
  refiLoan,
  refiLtvShown,
  refiPaymentMo,
  refiFeesAndReserve,
  payoff,
  upfrontCashIn,
  holdMonths,
  noiMonthly,
  noiAnnual,
  breakevenRatio,
  breakevenOverlay,
  realtorFee,
}) {
  const equityCreated = arv - totalCostIn;
  const refiCash = refiLoan - refiFeesAndReserve - payoff - realtorFee.refi;
  const netCashOut = refiCash - upfrontCashIn;
  const cashLeftIn = Math.max(0, -netCashOut);
  const cashFlowMo = noiMonthly - refiPaymentMo;
  const cashFlowAnnual = cashFlowMo * 12;
  const cocInfinite = cashLeftIn <= 0 && cashFlowMo > 0;
  const cashOnCashPct = cocInfinite
    ? Infinity
    : (cashLeftIn > 0 && cashFlowAnnual > 0 ? (cashFlowAnnual / cashLeftIn) * 100 : (cashLeftIn > 0 ? (cashFlowAnnual / cashLeftIn) * 100 : -Infinity));
  const annualDebtService = refiPaymentMo * 12;
  const dscr = annualDebtService > 0 ? noiAnnual / annualDebtService : null;
  const returnOnCostPct = totalCostIn > 0 ? (noiAnnual / totalCostIn) * 100 : 0;
  const breakevenPct = Number.isFinite(breakevenRatio) ? breakevenRatio * 100 : null;

  const cashOutText = netCashOut >= 0 ? `Cash out ${money(netCashOut)}` : `Cash left in ${money(-netCashOut)}`;
  const cashOutFormula = `${money(refiLoan)} refi loan${refiFeesAndReserve > 0 ? ` − ${money(refiFeesAndReserve)} refi fees` : ''} − ${money(payoff)} payoff${realtorFee.refi > 0 ? ` − ${money(realtorFee.refi)} buyer agent fee` : ''}${upfrontCashIn > 0 ? ` − ${money(upfrontCashIn)} cash down` : ''} = ${cashOutText}`;

  const cocDisplay = cocInfinite
    ? 'No cash in'
    : (cashLeftIn > 0 ? `${cashOnCashPct.toFixed(1)}%` : 'Negative');
  const cocOverlay = cocInfinite
    ? [`${money(cashFlowAnnual)}/yr cash flow with $0 cash left in after refinance (not a percentage).`]
    : (cashLeftIn > 0
        ? [`${money(cashFlowAnnual)}/yr cash flow ÷ ${money(cashLeftIn)} cash left in = ${cashOnCashPct.toFixed(1)}%.`]
        : [`Negative cash flow (${money(cashFlowMo)}/mo) after debt.`]);

  const rows = [
    {
      key: 'totalCostIn',
      label: 'Total cost in',
      value: money(totalCostIn),
      raw: totalCostIn,
      tone: 'default',
      overlay: totalCostOverlay,
    },
    {
      key: 'arv',
      label: 'Value (ARV)',
      value: money(arv),
      raw: arv,
      tone: 'default',
      overlay: arvOverlay,
    },
    {
      key: 'equityCreated',
      label: 'Equity created',
      value: money(equityCreated),
      raw: equityCreated,
      tone: equityCreated > 0 ? 'pass' : 'fail',
      overlay: [`${money(arv)} ARV − ${money(totalCostIn)} total cost in = ${money(equityCreated)}.`],
    },
    {
      key: 'refiLoan',
      label: `Refinance loan @ month ${holdMonths}`,
      value: money(refiLoan),
      raw: refiLoan,
      tone: 'default',
      overlay: [`Refinance loan: ${money(refiLoan)} (${refiLtvShown}% of ${money(arv)}) at month ${holdMonths}, P&I ${money(refiPaymentMo)}/mo.`],
    },
    {
      key: 'cashResult',
      label: 'Cash left in / cash out',
      value: cashOutText,
      raw: netCashOut,
      tone: netCashOut >= 0 ? 'pass' : 'fail',
      overlay: [cashOutFormula],
    },
    {
      key: 'cashFlowMo',
      label: 'Cash flow after all debt /mo',
      value: `${money(cashFlowMo)}/mo`,
      raw: cashFlowMo,
      tone: cashFlowMo > 0 ? 'pass' : 'fail',
      overlay: [`${money(noiMonthly)}/mo NOI − ${money(refiPaymentMo)}/mo refi P&I = ${money(cashFlowMo)}/mo (${money(cashFlowAnnual)}/yr).`],
    },
    {
      key: 'cashOnCash',
      label: 'Cash-on-cash',
      value: cocDisplay,
      raw: cashOnCashPct,
      tone: cocInfinite || (Number.isFinite(cashOnCashPct) && cashOnCashPct >= 10) ? 'pass' : (cashFlowMo > 0 ? 'default' : 'fail'),
      overlay: cocOverlay,
    },
    {
      key: 'dscr',
      label: 'DSCR',
      value: Number.isFinite(dscr) ? `${dscr.toFixed(2)}x` : '—',
      raw: dscr,
      tone: Number.isFinite(dscr) && dscr >= 1.25 ? 'pass' : (Number.isFinite(dscr) && dscr < 1.0 ? 'fail' : 'default'),
      overlay: [Number.isFinite(dscr) ? `${money(noiAnnual)}/yr NOI ÷ ${money(annualDebtService)}/yr debt service = ${dscr.toFixed(2)}x.` : 'No debt service.'],
    },
    {
      key: 'returnOnCost',
      label: 'Return on cost',
      value: `${returnOnCostPct.toFixed(1)}%`,
      raw: returnOnCostPct,
      tone: returnOnCostPct >= 10 ? 'pass' : 'default',
      overlay: [`${money(noiAnnual)}/yr NOI ÷ ${money(totalCostIn)} total cost in = ${returnOnCostPct.toFixed(1)}%.`],
    },
    {
      key: 'breakevenOcc',
      label: 'Breakeven occupancy',
      value: breakevenPct !== null ? `${breakevenPct.toFixed(1)}%` : '—',
      raw: breakevenPct,
      tone: breakevenPct !== null && breakevenPct <= 85 ? 'pass' : 'default',
      overlay: breakevenOverlay,
    },
    {
      key: 'holdMonths',
      label: 'Hold months',
      value: `${holdMonths} months`,
      raw: holdMonths,
      tone: 'default',
      overlay: [`${holdMonths} months from closing until permanent refinance (like-for-like across Plan 1A and Plan 1B).`],
    },
  ];

  return {
    rows,
    metrics: {
      totalCostIn,
      arv,
      equityCreated,
      refiLoan,
      refiPaymentMo,
      refiCash,
      netCashOut,
      cashLeftIn,
      cashFlowMo,
      cashFlowAnnual,
      cashOnCashPct,
      cocInfinite,
      dscr,
      returnOnCostPct,
      breakevenPct,
      holdMonths,
    },
  };
}

// Single-source Deal Snapshot (Plan 1A vs Plan 1B) shared across Owner, Reviewer, Realtor, and Lender.
// Never imports owner-only dealplan.js.
export function buildDealSnapshot({
  deal = null,
  base = {},
  plan = null,
  offer = null,
  bridgeOffer = null,
  guide = null,
  comps = [],
  contingencyUsed = 0,
  holdMonths = null,
  role = 'owner',
  thresholds = DEAL_VERDICT_THRESHOLDS,
} = {}) {
  const opex = resolveCanonicalOpex(base, plan, guide);
  const laundry = resolveCanonicalLaundry(base, plan, guide);
  const commonBase = {
    ...BASE_DEFAULTS,
    ...base,
    refiFeesFlat: Math.max(0, num(base.refiFeesFlat, 0)),
    ...(opex ? { opex } : {}),
    ...(laundry ? { laundry } : {}),
  };

  const resolvedHoldMonths = resolveHoldMonths({ base: commonBase, plan, guide, holdMonths });
  const unitsCount = Math.max(1, Math.round(num(commonBase.units, 10)));
  const rentPerUnit = Math.max(0, num(commonBase.rent, num(guide?.rentValue?.ourRent, num(guide?.rent, 0))));
  const capRate = resolveCapRate(commonBase.valueCapRate ?? opex?.capRate);

  const opexCalc = opex
    ? computeOpex({
        opex,
        laundry,
        units: unitsCount,
        rentedUnits: unitsCount,
        grossRentMonthly: unitsCount * rentPerUnit,
        applyVacancy: true,
        capRate,
      })
    : null;

  const noiAnnual = opexCalc ? opexCalc.noiAnnual : Math.max(0, num(guide?.refi?.dscrNoiAnnual, 0));
  const noiMonthly = noiAnnual / 12;
  const arv = opexCalc && !commonBase._valueOverride && opexCalc.value > 0
    ? opexCalc.value
    : Math.max(0, num(commonBase.value, num(guide?.refi?.estimatedValue, 0)));

  const ledger1A = simulateSellerNoteHold({
    base: commonBase,
    plan,
    offer,
    guide,
    holdMonths: resolvedHoldMonths,
    contingencyUsed,
  });

  const bridgeInputs = bridgeOffer?.inputs || (offer && offer.structure && offer.structure !== 'wrap' ? offer.inputs : null) || {};
  const contingencyTotal = ledger1A.contingencyTotal;
  const usedCont = ledger1A.contingencyUsed;
  const rawDraws = guide?.holdSchedule?.monthlyWorkDraws;
  const fallbackDraws = !plan?.units?.length && !plan?.costs?.length
    ? buildFallbackDrawsForMonths(rawDraws, resolvedHoldMonths, usedCont)
    : null;
  const fallbackWorkBudget = num(guide?.holdSchedule?.workBudget, ledger1A.plannedRepairs);

  const pickFinite = (...vals) => { for (const v of vals) { if (v !== undefined && v !== null && v !== '' && Number.isFinite(+v)) return +v; } return undefined; };
  const pickPos = (...vals) => { for (const v of vals) { if (v !== undefined && v !== null && v !== '' && Number.isFinite(+v) && +v > 0) return +v; } return undefined; };
  const gb = guide?.bridge || {};
  const bridgePkg = buildLenderPackage({
    deal,
    plan: plan ? { ...plan, refiMonth: resolvedHoldMonths, bridgeTermMonths: resolvedHoldMonths } : { contingency: contingencyTotal },
    base: {
      ...commonBase,
      purchasePrice: ledger1A.purchaseOriginal,
      rehab: ledger1A.plannedRepairs + contingencyTotal,
      contingency: contingencyTotal,
      bridgeRate: pickFinite(base.bridgeRate, gb.ratePct, bridgeInputs.rate, commonBase.bridgeRate, LENDER_DEFAULTS.bridgeRate),
      bridgePointsPct: pickFinite(base.bridgePointsPct, gb.pointsPct, bridgeInputs.pointsPct, commonBase.bridgePointsPct, LENDER_DEFAULTS.bridgePointsPct),
      bridgeProcessing: pickFinite(base.bridgeProcessing, gb.processing, bridgeInputs.processing, commonBase.bridgeProcessing, LENDER_DEFAULTS.bridgeProcessing),
      bridgeClosing: pickPos(base.bridgeClosing, gb.closing, bridgeInputs.closing, commonBase.bridgeClosing, ledger1A.closingAll) ?? 0,
      bridgeDeferredMonths: pickFinite(base.bridgeDeferredMonths, gb.deferredMonths, bridgeInputs.deferredMonths, commonBase.bridgeDeferredMonths, LENDER_DEFAULTS.bridgeDeferredMonths),
      bridgeDrawFee: pickFinite(base.bridgeDrawFee, gb.drawFee, bridgeInputs.drawFee, commonBase.bridgeDrawFee, LENDER_DEFAULTS.bridgeDrawFee),
      bridgeDrawCount: pickFinite(base.bridgeDrawCount, gb.drawCount, bridgeInputs.drawCount, commonBase.bridgeDrawCount),
      bridgeLtcPct: pickFinite(base.bridgeLtcPct, gb.ltcPct, bridgeInputs.ltcPct, commonBase.bridgeLtcPct, 100),
      bridgeRehabMode: base.bridgeRehabMode || gb.rehabMode || bridgeInputs.rehabMode || commonBase.bridgeRehabMode || 'draws_non_dutch',
      bridgeTermMonths: resolvedHoldMonths,
    },
    offer,
    guide,
    comps,
    lens: 'bridge',
    contingencyUsed: usedCont,
    fallbackDrawSchedule: fallbackDraws,
    fallbackDrawRepairs: fallbackWorkBudget + contingencyTotal,
  });

  const takeout = computeTakeout({
    noiAnnual,
    value: arv,
    refiRate: commonBase.refiRate ?? LENDER_DEFAULTS.refiRate,
    refiYears: commonBase.refiYears ?? 30,
    refiLtv: commonBase.refiLtv ?? LENDER_DEFAULTS.refiLtv,
    refiDscr: commonBase.refiDscr ?? LENDER_DEFAULTS.refiDscr,
    refiFeesPct: commonBase.refiFeesPct ?? 0,
    refiFeesFlat: commonBase.refiFeesFlat ?? LENDER_DEFAULTS.refiFeesFlat,
    refiReserve: commonBase.refiReserve ?? 0,
    payoffNeeded: ledger1A.sellerPayoff + ledger1A.refiClosing + resolveRealtorFee(commonBase, ledger1A.purchaseOriginal).refi,
  });

  const refiLoan = takeout.fundedLoan;
  const refiPaymentMo = takeout.paymentMonthly;
  const refiFeesAndReserve = takeout.feesTotal + takeout.reserve;
  const netRefiProceeds = takeout.netProceeds;
  const refiLtvShown = arv > 0 ? Math.round((refiLoan / arv) * 100) : Math.round(takeout.ltvPct);
  const annualDebtService = refiPaymentMo * 12;

  const operatingShim = opexCalc
    ? {
        gpr: opexCalc.grossAnnual,
        reserves: opexCalc.reservesAnnual,
        opexCalc,
      }
    : {
        gpr: unitsCount * rentPerUnit * 12,
        fixed: Math.max(0, num(commonBase.taxes, 0) + num(commonBase.insurance, 0) + num(commonBase.waterMo, 0) * 12),
        reserves: unitsCount * num(commonBase.reservesPerUnit, BASE_DEFAULTS.reservesPerUnit),
        b: { mgmtPct: num(commonBase.mgmtPct, 0) },
      };
  const breakevenRatio = breakEven(operatingShim, annualDebtService);
  const breakevenOverlay = opexCalc && Number.isFinite(breakevenRatio)
    ? [`(${money(opexCalc.fixedAnnual + (opexCalc.laundry?.enabled ? (opexCalc.laundry.config.readerFeesAnnual + opexCalc.laundry.config.stacks * opexCalc.laundry.config.repairsPerStackAnnual) : 0) + opexCalc.reservesAnnual)} fixed & reserves + ${money(annualDebtService)} refi debt) ÷ contribution at 100% = ${(breakevenRatio * 100).toFixed(1)}%.`]
    : ['Occupancy needed to cover operating expenses and permanent refinance debt service.'];

  const arvOverlay = [
    `${money(noiAnnual)}/yr NOI ÷ ${capRate}% cap rate = ${money(arv)}.`,
  ];

  // Plan 1A Snapshot (Total cost in follows Jev choice all_in_with_hold_interest)
  const repairsIn1A = ledger1A.plannedRepairs + usedCont;
  const realtorFee = resolveRealtorFee(commonBase, ledger1A.purchaseOriginal);
  const totalCost1A = ledger1A.purchaseOriginal + repairsIn1A + ledger1A.closingAll + refiFeesAndReserve + ledger1A.totalInterest + realtorFee.amount;
  const totalCost1AOverlay = [
    `${money(ledger1A.purchaseOriginal)} purchase + ${money(repairsIn1A)} repairs + ${money(ledger1A.closingAll)} closing + ${money(refiFeesAndReserve)} refi fees + ${money(ledger1A.totalInterest)} hold interest (${resolvedHoldMonths} mo) + ${money(realtorFee.amount)} buyer agent fee = ${money(totalCost1A)}.`,
  ];
  totalCost1AOverlay.push(`${money(realtorFee.amount)} buyer agent fee included, paid at ${realtorFee.timing === 'closing' ? 'initial closing' : 'refinance'}.`);
  const upfrontCash1A = ledger1A.buyerFundedRepairs + ledger1A.buyerUpfrontClosing + Math.max(0, num(offer?.inputs?.buyerCash, 0)) + realtorFee.closing;

  const built1A = buildPlanSnapshotRows({
    totalCostIn: totalCost1A,
    realtorFee,
    totalCostOverlay: totalCost1AOverlay,
    arv,
    arvOverlay,
    refiLoan,
    refiLtvShown,
    refiPaymentMo,
    refiFeesAndReserve,
    payoff: ledger1A.sellerPayoff + ledger1A.refiClosing,
    upfrontCashIn: upfrontCash1A,
    holdMonths: resolvedHoldMonths,
    noiMonthly,
    noiAnnual,
    breakevenRatio,
    breakevenOverlay,
  });
  const verdict1A = evaluateDealVerdict(built1A.metrics, thresholds);

  // Plan 1B Snapshot (Bridge loan, Total cost in follows Jev choice all_in_with_hold_interest)
  const bridgeFees = num(bridgePkg.closing, 0) + num(bridgePkg.processing, 0) + num(bridgePkg.points, 0) + num(bridgePkg.drawFeesTotal, 0);
  const repairsIn1B = num(bridgePkg.drawnRepairAmount, repairsIn1A);
  const totalCost1B = ledger1A.purchaseOriginal + repairsIn1B + bridgeFees + refiFeesAndReserve + num(bridgePkg.totalHoldInterest, 0) + realtorFee.amount;
  const totalCost1BOverlay = [
    `${money(ledger1A.purchaseOriginal)} purchase + ${money(repairsIn1B)} repairs + ${money(bridgeFees)} bridge fees + ${money(refiFeesAndReserve)} refi fees + ${money(bridgePkg.totalHoldInterest)} bridge interest (${resolvedHoldMonths} mo) + ${money(realtorFee.amount)} buyer agent fee = ${money(totalCost1B)}.`,
  ];

  const built1B = buildPlanSnapshotRows({
    realtorFee,
    totalCostIn: totalCost1B,
    totalCostOverlay: totalCost1BOverlay,
    arv,
    arvOverlay,
    refiLoan,
    refiLtvShown,
    refiPaymentMo,
    refiFeesAndReserve,
    payoff: num(bridgePkg.bridgePayoff, 0),
    upfrontCashIn: num(bridgePkg.downPayment, 0) + realtorFee.closing,
    holdMonths: resolvedHoldMonths,
    noiMonthly,
    noiAnnual,
    breakevenRatio,
    breakevenOverlay,
  });
  const verdict1B = evaluateDealVerdict(built1B.metrics, thresholds);

  const bridgeInterestLine = {
    label: `Bridge interest, ${resolvedHoldMonths} months`,
    value: `${money(bridgePkg.totalHoldInterest)} total · ${money(bridgePkg.paidInterest)} paid monthly · ${money(bridgePkg.deferredInterest)} added to payoff`,
    overlay: [
      `Hold ${resolvedHoldMonths} months: ${moneyCents(bridgePkg.paidInterest)} paid monthly during hold + ${moneyCents(bridgePkg.deferredInterest)} deferred (${bridgePkg.deferredMonths} mo) added to payoff = ${moneyCents(bridgePkg.totalHoldInterest)} total.`,
    ],
  };

  const refiLoanLine = {
    label: 'Refinance loan',
    value: `${money(refiLoan)} (${refiLtvShown}% of ${money(arv)}) at month ${resolvedHoldMonths}, P&I ${money(refiPaymentMo)}/mo`,
    overlay: [
      `Refinance loan: ${money(refiLoan)} (${refiLtvShown}% of ${money(arv)} ARV, capped by ${takeout.limitedBy}) at month ${resolvedHoldMonths}, P&I ${money(refiPaymentMo)}/mo at ${takeout.rate}% / ${takeout.years} yrs.`,
    ],
  };

  return {
    role,
    realtorFee,
    holdMonths: resolvedHoldMonths,
    mgmtFeePct: opexCalc?.displayMgmtFeePct ?? (opex?.mgmtFeePct ?? 0),
    explicitMgmtFeePct: opexCalc?.mgmtFeePct ?? null,
    impliedMgmtFeePct: opexCalc?.impliedMgmtFeePct ?? 0,
    noiAnnual,
    noiMonthly,
    arv,
    capRate,
    refiLoan,
    refiLtv: takeout.ltvPct,
    refiLtvShown,
    refiPaymentMo,
    refiFeesAndReserve,
    netRefiProceeds,
    refiLimitedBy: takeout.limitedBy,
    bridgeInterestLine,
    refiLoanLine,
    ledger1A,
    bridgePkg,
    thresholds,
    plan1A: {
      key: '1a',
      kind: 'bridge',
      title: 'Plan 1A: Bridge (lender) loan',
      verdict: verdict1B,
      rows: built1B.rows,
      metrics: built1B.metrics,
    },
    plan1B: {
      key: '1b',
      kind: 'seller',
      title: 'Plan 1B: Seller financing',
      verdict: verdict1A,
      rows: built1A.rows,
      metrics: built1A.metrics,
    },
    bridgePlan: {
      key: '1a',
      kind: 'bridge',
      title: 'Plan 1A: Bridge (lender) loan',
      verdict: verdict1B,
      rows: built1B.rows,
      metrics: built1B.metrics,
    },
    sellerPlan: {
      key: '1b',
      kind: 'seller',
      title: 'Plan 1B: Seller financing',
      verdict: verdict1A,
      rows: built1A.rows,
      metrics: built1A.metrics,
    },
  };
}
