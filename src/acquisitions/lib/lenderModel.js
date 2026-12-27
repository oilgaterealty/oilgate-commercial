import {
  BASE_DEFAULTS,
  computeTakeout,
  money,
  pmt,
  pv,
} from './dealmath.js';
import {
  computeOpex,
  hasOpex,
  moneyCents,
  normalizeUpside,
  resolveCanonicalLaundry,
  resolveCanonicalOpex,
  resolveCanonicalUpside,
  resolveCapRate,
} from './opex.js';
import { overallRepairBudget, planMonthlyWorkDraws } from './dealplan.js';
import { resolveRealtorFee } from './realtorFee.js';
export { moneyCents };

// Pure lender package derivation for three separate tabs: Bridge, Private, DSCR.
// Imported only by Lender views and tests; never by Seller or Realtor.
export const LENDER_DEFAULTS = {
  bridgeRate: 10,
  bridgePointsPct: 1,
  bridgeProcessing: 1295,
  bridgeDeferredMonths: 2,
  bridgeTermMonths: 12,
  bridgePrepayment: 'None',
  bridgeExtensionCount: 1,
  bridgeExtensionMonths: 3,
  bridgeExtensionFeePct: 1.25,
  bridgeDrawFee: 0,
  privateRate: 8,
  privatePointsPct: 0,
  privateMinParticipation: 20000,
  privateTermMonths: 12,
  privateExtensionCount: 1,
  privateExtensionMonths: 3,
  privatePrepayment: 'None',
  refiLtv: 75,
  refiRate: 7.5,
  refiYears: 30,
  refiDscr: 1.25,
  refiFeesPct: 0,
  refiFeesFlat: 15000,
};

export const LENDER_LENSES = {
  bridge: {
    key: 'bridge',
    label: 'Bridge',
    program: 'bridge',
    title: 'Bridge loan',
    lead: 'Purchase + repairs + fees rolled in, $0 down · 10% non-Dutch',
    heroLabel: 'Total bridge loan',
    ctaLabel: 'Send bridge terms',
  },
  private: {
    key: 'private',
    label: 'Private',
    program: 'private',
    title: 'Private pooled loan',
    lead: 'First-lien pool at 8% a year, $20,000 minimum · First payment after month 1',
    heroLabel: 'Total funds needed',
    ctaLabel: 'Send private terms',
  },
  dscr: {
    key: 'dscr',
    label: 'DSCR',
    program: 'dscr',
    title: 'Commercial DSCR refinance',
    lead: 'Permanent takeout after lease-up pays off the bridge',
    heroLabel: 'Takeout loan',
    ctaLabel: 'Send DSCR terms',
  },
};

const num = (v, d = 0) => (v !== undefined && v !== null && v !== '' && Number.isFinite(+v) ? +v : d);

export function parseLenderProtections(rawValue) {
  let list = rawValue;
  if (typeof rawValue === 'string') {
    const trimmed = rawValue.trim();
    if (!trimmed) return [];
    try {
      list = JSON.parse(trimmed);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  return list.map((item) => String(item ?? '').trim()).filter(Boolean);
}
const pos = (...vals) => {
  for (const v of vals) {
    const n = num(v, 0);
    if (n > 0) return n;
  }
  return 0;
};
const firstSet = (...vals) => {
  for (const v of vals) {
    if (v !== undefined && v !== null && v !== '' && Number.isFinite(+v)) return Math.max(0, +v);
  }
  return null;
};
export function computePrivateReturn(amount, ratePct) {
  const amt = Math.max(0, num(amount, 0));
  const rate = Math.max(0, num(ratePct, 0));
  const perYearAtRate = (amt * rate) / 100;
  return {
    amount: amt,
    ratePct: rate,
    monthly: perYearAtRate / 12,
    perYearAtRate,
    principalBack: amt,
  };
}

export const PRIVATE_FUNDING_OPTIONS = [
  'purchase_and_rehab',
  'purchase_only',
  'rehab_only',
];

export function buildPrivateFundingOptions({
  purchase = 0,
  repairs = 0,
  closing = 0,
  privateRate = LENDER_DEFAULTS.privateRate,
  privatePointsPct = LENDER_DEFAULTS.privatePointsPct,
  minParticipation = LENDER_DEFAULTS.privateMinParticipation,
  guide = null,
} = {}) {
  const p = Math.max(0, num(purchase, 0));
  const r = Math.max(0, num(repairs, 0));
  const c = Math.max(0, num(closing, 0));
  const rate = Math.max(0, num(privateRate, LENDER_DEFAULTS.privateRate));
  const ptsRate = Math.max(0, num(privatePointsPct, 0)) / 100;
  const minShare = Math.max(0, num(minParticipation, LENDER_DEFAULTS.privateMinParticipation));
  const calcTotal = (baseFunds) => (ptsRate > 0 && ptsRate < 1 ? baseFunds / (1 - ptsRate) : baseFunds);
  const repairLines = guide?.costSummary?.lines?.length
    ? guide.costSummary.lines.map((l) => l.label).filter(Boolean)
    : ['Unit-by-unit rehab budget.'];

  const makeInterestRow = (totalFunds, monthlyInterest) => {
    const minMonthly = (minShare * rate) / 100 / 12;
    return {
      key: 'interest',
      label: `Interest (${rate}% a year)`,
      value: monthlyInterest,
      display: `${moneyCents(monthlyInterest)}/mo`,
      emphasis: 'accent',
      overlay: [
        `${money(totalFunds)} × ${rate}% ÷ 12 = ${moneyCents(monthlyInterest)}/mo across the pool (${moneyCents(minMonthly)}/mo per ${money(minShare)} share).`,
        'First payment after month 1. Paid monthly, interest-only.',
      ],
    };
  };

  const fullBase = p + r + c;
  const fullTotal = calcTotal(fullBase);
  const fullMonthly = (fullTotal * rate) / 100 / 12;

  const purchaseBase = p + c;
  const purchaseTotal = calcTotal(purchaseBase);
  const purchaseMonthly = (purchaseTotal * rate) / 100 / 12;

  const rehabBase = r;
  const rehabTotal = calcTotal(rehabBase);
  const rehabMonthly = (rehabTotal * rate) / 100 / 12;

  return [
    {
      key: 'purchase_and_rehab',
      label: 'Purchase + rehab',
      summary: 'The whole thing',
      // The card leads with the deal's own numbers; title/closing is a separate expense, never part of the price.
      headline: p + r,
      closingExtra: c,
      baseFunds: fullBase,
      totalFunds: fullTotal,
      monthlyInterest: fullMonthly,
      bridgeNote: '',
      fundsRows: [
        {
          key: 'purchase',
          label: 'Purchase',
          value: p,
          display: money(p),
          overlay: ['Seller payoff at closing.'],
        },
        {
          key: 'repairsClosing',
          label: 'Repairs & closing',
          value: r + c,
          display: money(r + c),
          overlay: [`${money(r)} repairs + ${money(c)} title/closing = ${money(r + c)}.`],
          items: [
            {
              key: 'repairs',
              label: 'Repairs',
              value: r,
              display: money(r),
              overlay: repairLines,
            },
            {
              key: 'closing',
              label: 'Title / closing',
              value: c,
              display: money(c),
              overlay: ['Title, recording, and closing costs.'],
            },
          ],
        },
        {
          key: 'total',
          label: 'Total funds needed',
          value: fullTotal,
          display: money(fullTotal),
          emphasis: 'total',
          overlay: [
            `${money(p)} purchase + ${money(r)} repairs + ${money(c)} title/closing = ${money(fullTotal)}.`,
            'No extra upfront fees.',
          ],
        },
        makeInterestRow(fullTotal, fullMonthly),
      ],
    },
    {
      key: 'purchase_only',
      label: 'Purchase only',
      summary: 'Just the purchase',
      headline: p,
      closingExtra: c,
      baseFunds: purchaseBase,
      totalFunds: purchaseTotal,
      monthlyInterest: purchaseMonthly,
      bridgeNote: '',
      fundsRows: [
        {
          key: 'purchase',
          label: 'Purchase',
          value: p,
          display: money(p),
          overlay: ['Seller payoff at closing.'],
        },
        {
          key: 'closing',
          label: 'Title / closing',
          value: c,
          display: money(c),
          overlay: ['Title, recording, and closing costs.'],
        },
        {
          key: 'total',
          label: 'Total funds needed',
          value: purchaseTotal,
          display: money(purchaseTotal),
          emphasis: 'total',
          overlay: [
            `${money(p)} purchase + ${money(c)} title/closing = ${money(purchaseTotal)}.`,
            'Purchase only.',
          ],
        },
        makeInterestRow(purchaseTotal, purchaseMonthly),
      ],
    },
    {
      key: 'rehab_only',
      label: 'Rehab only',
      summary: 'Just the rehab',
      headline: r,
      closingExtra: 0,
      baseFunds: rehabBase,
      totalFunds: rehabTotal,
      monthlyInterest: rehabMonthly,
      bridgeNote: 'The purchase would be the bridge.',
      fundsRows: [
        {
          key: 'repairs',
          label: 'Repairs',
          value: r,
          display: money(r),
          overlay: repairLines,
        },
        {
          key: 'total',
          label: 'Total funds needed',
          value: rehabTotal,
          display: money(rehabTotal),
          emphasis: 'total',
          overlay: [
            `${money(r)} repairs = ${money(rehabTotal)}.`,
            'The purchase would be the bridge.',
          ],
        },
        makeInterestRow(rehabTotal, rehabMonthly),
      ],
    },
  ];
}

const firstText = (...vals) => {
  for (const v of vals) {
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return '';
};

export function buildLenderPackage({ deal = null, plan = null, base = {}, offer = null, guide = null, valSummary = null, lens = 'bridge', contingencyUsed = null, fallbackDrawSchedule = null, fallbackDrawRepairs = 0 } = {}) {
  const baseLens = LENDER_LENSES[lens] || LENDER_LENSES.bridge;
  const x = offer?.inputs && typeof offer.inputs === 'object' ? offer.inputs : {};
  const rf = guide?.refi || {};
  const gb = guide?.bridge || {};
  const units = Math.max(1, num(base?.units, 10) || 10);

  const purchase = pos(
    base?.purchasePrice,
    gb.purchase,
    x.note,
    x.optionPrice,
    x.buyout,
    x.price,
    rf.sellerNotePrincipal,
    rf.sellerPayoff,
  );
  const hasPlanSchedule = Boolean(plan && ((Array.isArray(plan.units) && plan.units.length > 0) || (Array.isArray(plan.costs) && plan.costs.length > 0)));
  const planRepairsTotal = hasPlanSchedule ? overallRepairBudget(plan) : 0;
  const repairs = pos(
    guide?.costSummary?.total,
    gb.repairs,
    planRepairsTotal,
    base?.rehab,
    base?.bridgeRepairs,
  );
  const closing = pos(
    base?.bridgeClosing,
    gb.closing,
    x.exerciseClosing,
    x.closing,
    rf.closingInLoan,
    rf.closing,
  );

  // 1. Bridge (hard money: non-Dutch draws by default, deferred interest due at payoff, configurable LTC & draw mode)
  const processing = firstSet(base?.bridgeProcessing, gb.processing) ?? LENDER_DEFAULTS.bridgeProcessing;
  const pointsPct = firstSet(base?.bridgePointsPct, gb.pointsPct) ?? LENDER_DEFAULTS.bridgePointsPct;
  const ratePct = firstSet(base?.bridgeRate, gb.ratePct) ?? LENDER_DEFAULTS.bridgeRate;
  const deferredMonths = firstSet(base?.bridgeDeferredMonths, gb.deferredMonths) ?? LENDER_DEFAULTS.bridgeDeferredMonths;
  const termMonths = pos(base?.bridgeTermMonths, gb.termMonths, LENDER_DEFAULTS.bridgeTermMonths);
  // Loan maturity can be longer than the planned refi month (owner, Dec 9 2026: 24-month term, refi aimed at 18).
  // Interest still runs only to the refi month (termMonths), since there is no prepayment penalty.
  const loanTermMonths = Math.max(termMonths, Math.round(num(base?.bridgeLoanTermMonths, 0)));
  const termWords = loanTermMonths > termMonths
    ? `${loanTermMonths}-month bridge term, refinance planned at month ${termMonths}. Interest is counted only until the refinance.`
    : `${termMonths}-month bridge term.`;
  const prepayment = firstText(base?.bridgePrepayment, gb.prepayment, x.bridgePrepayment, LENDER_DEFAULTS.bridgePrepayment);
  const extensionCount = firstSet(base?.bridgeExtensionCount, gb.extensionCount, x.bridgeExtensionCount) ?? LENDER_DEFAULTS.bridgeExtensionCount;
  const extensionMonths = pos(base?.bridgeExtensionMonths, gb.extensionMonths, x.bridgeExtensionMonths, LENDER_DEFAULTS.bridgeExtensionMonths);
  const extensionFeePct = firstSet(base?.bridgeExtensionFeePct, gb.extensionFeePct, x.bridgeExtensionFeePct) ?? LENDER_DEFAULTS.bridgeExtensionFeePct;
  const drawFee = firstSet(base?.bridgeDrawFee, gb.drawFee, x.bridgeDrawFee) ?? LENDER_DEFAULTS.bridgeDrawFee;
  const ltcPct = Math.max(0, Math.min(100, firstSet(base?.bridgeLtcPct) ?? 100));
  const rehabMode = firstText(base?.bridgeRehabMode, 'draws_non_dutch');
  const extensionDisplay = extensionCount > 0
    ? `${extensionCount} × ${extensionMonths} ${extensionMonths === 1 ? 'month' : 'months'} at ${extensionFeePct}%`
    : 'None';
  const drawFeeDisplay = `${money(drawFee)} per draw`;

  const fundedRepairs = rehabMode === 'no_rehab' ? 0 : repairs;
  const subtotal = purchase + fundedRepairs + closing + processing;
  const pointsRate = pointsPct / 100;
  const cappedSubtotal = subtotal * (ltcPct / 100);
  const totalLoan = pointsRate < 1 ? cappedSubtotal / (1 - pointsRate) : cappedSubtotal;
  const points = totalLoan * pointsRate;
  const rawDown = Math.max(0, subtotal + points - totalLoan) + (rehabMode === 'no_rehab' ? repairs : 0);
  const downPayment = rawDown < 0.01 ? 0 : rawDown;
  const initialDrawn = (rehabMode === 'draws_dutch' || rehabMode === 'at_closing')
    ? totalLoan
    : Math.max(0, totalLoan - fundedRepairs);
  const initialMonthlyInterest = (initialDrawn * ratePct) / 100 / 12;
  const fullMonthlyInterest = (totalLoan * ratePct) / 100 / 12;
  const monthlyInterest = initialMonthlyInterest;

  const contingency = Math.max(0, num(plan?.contingency, num(guide?.contingency, num(base?.contingency, 0))));
  const effectiveContingencyUsed = contingencyUsed !== null && contingencyUsed !== undefined
    ? Math.max(0, Math.min(contingency, num(contingencyUsed, 0)))
    : contingency;
  const drawInfo = hasPlanSchedule
    ? planMonthlyWorkDraws(base, plan, termMonths, { contingencyUsed: effectiveContingencyUsed })
    : null;
  const fallbackDraws = !drawInfo && Array.isArray(fallbackDrawSchedule) && fallbackDrawSchedule.length > 0
    ? fallbackDrawSchedule
    : null;
  const fallbackTotalDraws = fallbackDraws ? fallbackDraws.reduce((s, d) => s + Math.max(0, num(d, 0)), 0) : 0;
  const drawScale = fundedRepairs > 0 && rehabMode !== 'no_rehab'
    ? (drawInfo && drawInfo.workBudget + contingency > 0
        ? Math.min(1, fundedRepairs / (drawInfo.workBudget + contingency))
        : (fallbackDraws && fallbackDrawRepairs > 0 ? fundedRepairs / fallbackDrawRepairs : 1))
    : 0;
  const scaledDraws = drawInfo
    ? drawInfo.draws.map((d) => d * drawScale)
    : (fallbackDraws ? Array.from({ length: termMonths }, (_, i) => Math.max(0, num(fallbackDraws[i], 0)) * drawScale) : []);
  const hasDrawSchedule = Boolean((drawInfo && drawInfo.totalDraws > 0) || (fallbackDraws && fallbackTotalDraws > 0));
  const drawScheduleUnavailable = rehabMode === 'draws_non_dutch' && fundedRepairs > 0 && !hasDrawSchedule;
  const drawnRepairAmount = hasDrawSchedule
    ? Math.min(fundedRepairs, scaledDraws.reduce((s, v) => s + v, 0))
    : (contingencyUsed !== null && contingencyUsed !== undefined && fundedRepairs >= contingency
      ? Math.max(0, fundedRepairs - (contingency - effectiveContingencyUsed))
      : fundedRepairs);
  const undrawnCommitment = contingencyUsed !== null && contingencyUsed !== undefined
    ? Math.max(0, fundedRepairs - drawnRepairAmount)
    : 0;
  const actualAdvancedPrincipal = Math.max(0, totalLoan - undrawnCommitment);

  const computeHoldInterestSchedule = (basis) => {
    const monthlyRate = ratePct / 100 / 12;
    let deferred = 0;
    let paid = 0;
    let total = 0;
    if (rehabMode === 'draws_dutch' || rehabMode === 'at_closing') {
      const mInt = totalLoan * monthlyRate;
      const defM = Math.min(termMonths, Math.max(0, deferredMonths));
      deferred = mInt * defM;
      paid = mInt * Math.max(0, termMonths - defM);
      total = deferred + paid;
      return { deferred, paid, total };
    }
    if (rehabMode === 'no_rehab' || !hasDrawSchedule) {
      const mInt = initialDrawn * monthlyRate;
      const defM = Math.min(termMonths, Math.max(0, deferredMonths));
      deferred = mInt * defM;
      paid = mInt * Math.max(0, termMonths - defM);
      total = deferred + paid;
      return { deferred, paid, total };
    }
    let bal = initialDrawn;
    for (let m = 1; m <= termMonths; m++) {
      const monthDraw = scaledDraws[m - 1] || 0;
      if (basis !== 'month_end') bal = Math.min(actualAdvancedPrincipal, bal + monthDraw);
      const intM = bal * monthlyRate;
      total += intM;
      if (m <= deferredMonths) deferred += intM;
      else paid += intM;
      if (basis === 'month_end') bal = Math.min(actualAdvancedPrincipal, bal + monthDraw);
    }
    return { deferred, paid, total };
  };

  const bomInterest = computeHoldInterestSchedule('beginning_of_month');
  const meInterest = computeHoldInterestSchedule('month_end');
  const deferredInterest = bomInterest.deferred;
  const paidInterest = bomInterest.paid;
  const totalHoldInterest = bomInterest.total;
  const monthEndDeferredInterest = meInterest.deferred;
  const monthEndTotalInterest = meInterest.total;

  const isDrawsMode = rehabMode === 'draws_non_dutch' || rehabMode === 'draws_dutch';
  const drawCount = fundedRepairs > 0 && isDrawsMode ? (firstSet(base?.bridgeDrawCount) ?? 4) : 0;
  const drawFeesTotal = drawFee * drawCount;
  const bridgePrepayInfo = parsePrepayPenalty(prepayment, totalLoan);
  const prepayAmt = bridgePrepayInfo.modeled ? bridgePrepayInfo.amount : 0;
  const bridgePayoff = actualAdvancedPrincipal + deferredInterest + drawFeesTotal + prepayAmt;
  const fullCommitmentPayoff = totalLoan + deferredInterest + drawFeesTotal + prepayAmt;
  const feesTotal = closing + processing + points + deferredInterest + drawFeesTotal;

  // 2. Private (individuals pooling: 8%, no processing, $20,000 minimum)
  const privateRate = firstSet(base?.privateRate, gb.privateRate) ?? LENDER_DEFAULTS.privateRate;
  const privatePointsPct = firstSet(base?.privatePointsPct, gb.privatePointsPct) ?? LENDER_DEFAULTS.privatePointsPct;
  const privateTermMonths = pos(base?.privateTermMonths, gb.privateTermMonths, LENDER_DEFAULTS.privateTermMonths);
  const privateExtensionCount = firstSet(base?.privateExtensionCount, gb.privateExtensionCount) ?? LENDER_DEFAULTS.privateExtensionCount;
  const privateExtensionMonths = pos(base?.privateExtensionMonths, gb.privateExtensionMonths, LENDER_DEFAULTS.privateExtensionMonths);
  const privatePrepayment = firstText(base?.privatePrepayment, gb.privatePrepayment, LENDER_DEFAULTS.privatePrepayment);
  const privateExtText = privateExtensionCount > 0 && privateExtensionMonths > 0
    ? `, ${privateExtensionCount === 1 ? 'one' : privateExtensionCount} ${privateExtensionMonths}-month ${privateExtensionCount === 1 ? 'extension' : 'extensions'}`
    : '';
  const privatePrepayText = privatePrepayment === 'None'
    ? 'Paid off early at refinance, no prepayment penalty.'
    : `Paid off early at refinance (${privatePrepayment}).`;
  const privateTermSummary = `${privateTermMonths} months${privateExtText}. ${privatePrepayText}`;
  const minParticipation = pos(base?.privateMinParticipation, gb.minParticipation, LENDER_DEFAULTS.privateMinParticipation);
  const privateBaseFunds = purchase + repairs + closing;
  const privatePointsRate = privatePointsPct / 100;
  const privateTotalFunds = privatePointsRate > 0 && privatePointsRate < 1 ? privateBaseFunds / (1 - privatePointsRate) : privateBaseFunds;
  const privatePrepayInfo = parsePrepayPenalty(privatePrepayment, privateTotalFunds);
  const privateMonthlyInterest = (privateTotalFunds * privateRate) / 100 / 12;
  const privateMinMonthlyReturn = (minParticipation * privateRate) / 100 / 12;
  const privateMinAnnualReturn = (minParticipation * privateRate) / 100;

  // 3. DSCR (permanent refinance takeout, sized from canonical opex + laundry/upside NOI when present)
  const opexSrc = resolveCanonicalOpex(base, null, guide);
  const laundrySrc = resolveCanonicalLaundry(base, null, guide);
  const rentPerUnit = firstSet(base?.rent) ?? pos(guide?.rentValue?.ourRent, guide?.rent);
  const capRate = resolveCapRate(base?.valueCapRate ?? opexSrc?.capRate);
  const opexCalc = opexSrc
    ? computeOpex({ opex: opexSrc, laundry: laundrySrc, units, rentedUnits: units, grossRentMonthly: units * rentPerUnit, applyVacancy: rentPerUnit > 0, capRate })
    : null;
  const hasRealNoi = Boolean(opexCalc) || num(rf.dscrNoiAnnual, 0) > 0;
  const dscrNoiAnnual = opexCalc ? opexCalc.noiAnnual : num(rf.dscrNoiAnnual, 0);
  const value = opexCalc && !base?._valueOverride
    ? pos(opexCalc.value, valSummary?.income, rf.estimatedValue, base?.value)
    : pos(rf.estimatedValue, base?.value, valSummary?.income);
  const rawRefiLtv = firstSet(base?.refiLtv, rf.ltvPct);
  const refiLtv = rawRefiLtv === null ? LENDER_DEFAULTS.refiLtv : Math.max(0, Math.min(100, rawRefiLtv));
  const refiRate = firstSet(base?.refiRate) ?? LENDER_DEFAULTS.refiRate;
  const refiYears = pos(base?.refiYears, LENDER_DEFAULTS.refiYears);
  const refiDscr = pos(base?.refiDscr, LENDER_DEFAULTS.refiDscr);
  const refiFeesFlat = firstSet(base?.refiFeesFlat, rf.feesFlat) ?? LENDER_DEFAULTS.refiFeesFlat;
  const refiFeesPct = firstSet(base?.refiFeesPct, rf.feesPct) ?? LENDER_DEFAULTS.refiFeesPct;
  const refiReserve = Math.max(0, firstSet(base?.refiReserve, rf.reserve) ?? 0);
  const refiFeesSource = firstText(base?.refiFeesSource, opexSrc?.sources?.refiFees, '');

  const realtorFee = resolveRealtorFee(base, purchase);
  const takeout = computeTakeout({
    value,
    noiAnnual: dscrNoiAnnual,
    refiLtv,
    refiDscr,
    refiRate,
    refiYears,
    refiFeesFlat,
    refiFeesPct,
    refiReserve,
    payoffNeeded: bridgePayoff + realtorFee.refi,
  });
  const newLoan = hasRealNoi
    ? (value > 0 ? takeout.fundedLoan : takeout.dscrCapacity)
    : (value > 0 ? takeout.ltvCapacity : num(rf.loan, 0));
  const loanByDscr = hasRealNoi ? takeout.dscrCapacity : num(rf.loanByDscr, 0);
  const refiPayment = pmt(refiRate, refiYears, newLoan);
  const actualDscr = refiPayment > 0 && dscrNoiAnnual > 0 ? dscrNoiAnnual / (refiPayment * 12) : (dscrNoiAnnual <= 0 && newLoan <= 0 && hasRealNoi ? 0 : null);
  const limitedBy = hasRealNoi ? takeout.limitedBy : 'LTV';
  const refiFeesPctAmt = (newLoan * refiFeesPct) / 100;
  const refiFeesTotal = refiFeesFlat + refiFeesPctAmt;
  const netProceeds = hasRealNoi && value > 0 ? takeout.netProceeds : (newLoan - refiFeesTotal - refiReserve);
  const shortfall = Math.max(0, bridgePayoff + realtorFee.refi - netProceeds);
  const surplus = Math.max(0, netProceeds - bridgePayoff - realtorFee.refi);
  const coversPayoff = shortfall < 0.01;

  const activeLens = baseLens.key === 'private'
    ? { ...baseLens, lead: `First-lien pool at ${privateRate}% a year, ${money(minParticipation)} minimum · First payment after month 1` }
    : baseLens.key === 'bridge'
      ? { ...baseLens, lead: `Purchase + repairs + fees rolled in, ${downPayment > 0 ? `${money(downPayment)} down` : '$0 down'} · ${ratePct}% ${rehabMode === 'draws_dutch' ? 'Dutch' : rehabMode === 'at_closing' ? 'at closing' : 'non-Dutch'}` }
      : {
          ...baseLens,
          heroLabel: limitedBy === 'DSCR' ? `Takeout loan (DSCR cap, ${refiDscr}x)` : `Takeout loan (${refiLtv}% LTV)`,
          lead: coversPayoff
            ? baseLens.lead
            : `Takeout sized at ${money(newLoan)} leaves ${money(shortfall)} funding shortfall at bridge payoff`,
        };

  const firstLeaseStage = Math.min(6, units);
  const pointsWord = pointsPct === 1 ? 'point' : 'points';

  const bridgeSteps = [
    {
      num: '01',
      title: 'Close',
      figure: money(initialDrawn),
      overlay: [
        `Funds ${money(purchase)} purchase, ${money(closing)} closing, ${money(processing)} processing, and ${money(points)} origination (${money(initialDrawn)} funded at close).`,
        '$0 cash down.',
      ],
    },
    {
      num: '02',
      title: 'Repairs',
      figure: money(repairs),
      overlay: [
        `${money(repairs)} repair budget, released as the work is done. Interest only on repair money once it's released (non-Dutch).`,
      ],
    },
    {
      num: '03',
      title: 'Lease-up',
      figure: deferredMonths > 0 ? `${deferredMonths} mo deferred` : `${units} units`,
      overlay: [
        deferredMonths > 0 ? `${deferredMonths}-month deferred interest (${money(deferredInterest)}) due at payoff.` : null,
        `Lease ${firstLeaseStage} units first, then all ${units} units.`,
      ].filter(Boolean),
    },
    {
      num: '04',
      title: 'Exit',
      figure: 'Refinance payoff',
      overlay: ['Paid off by refinance after lease-up.'],
    },
  ];

  const privateSteps = [
    {
      num: '01',
      title: 'Pool closes',
      figure: money(privateTotalFunds),
      overlay: [
        `First-lien pooled note covers ${money(purchase)} purchase, ${money(repairs)} repairs, and ${money(closing)} title/closing.`,
      ],
    },
    {
      num: '02',
      title: 'First payment',
      figure: 'After month 1',
      overlay: [
        `First interest payment is one month after funding, then monthly at ${privateRate}% a year (${moneyCents(privateMinMonthlyReturn)}/mo per ${money(minParticipation)} share).`,
      ],
    },
    {
      num: '03',
      title: 'Lease-up',
      figure: `${firstLeaseStage} units → ${units}`,
      overlay: [`Repairs complete and units lease up to all ${units} units.`],
    },
    {
      num: '04',
      title: 'Payoff',
      figure: 'Principal back',
      overlay: ['Principal paid back in full at payoff. No prepayment penalty; loan can be paid off early.'],
    },
  ];

  const dscrSteps = [
    {
      num: '01',
      title: 'Stabilized value',
      figure: money(value),
      overlay: [`Income-based value at stabilization: ${money(value)}.`],
    },
    {
      num: '02',
      title: limitedBy === 'DSCR' ? 'Takeout loan (DSCR cap)' : `Takeout loan (${refiLtv}% LTV)`,
      figure: money(newLoan),
      overlay: [
        limitedBy === 'DSCR'
          ? `Capped by ${refiDscr}x DSCR at ${money(newLoan)} (${refiLtv}% LTV cap is ${money(takeout.ltvCapacity)}).`
          : `${refiLtv}% LTV · Value ${money(value)} · Loan ${money(newLoan)}.`,
      ],
    },
    {
      num: '03',
      title: coversPayoff ? 'Pays off bridge' : 'Short of bridge payoff',
      figure: coversPayoff ? money(bridgePayoff) : money(shortfall),
      overlay: [
        coversPayoff
          ? `Takeout loan pays off the ${money(bridgePayoff)} bridge balance and ${money(refiFeesTotal)} refi fees.`
          : `Takeout proceeds (${money(netProceeds)} after ${money(refiFeesTotal)} fees) leave a ${money(shortfall)} funding shortfall against the ${money(bridgePayoff)} bridge balance.`,
      ],
    },
    {
      num: '04',
      title: 'Permanent term',
      figure: `${refiYears}-yr · ${refiRate}%`,
      overlay: [`${refiYears}-year amortization at ${refiRate}% (${money(refiPayment)}/mo P&I), ${refiDscr}x minimum DSCR.`],
    },
  ];

  const steps = activeLens.key === 'private'
    ? privateSteps
    : activeLens.key === 'dscr'
      ? dscrSteps
      : bridgeSteps;

  const feesRolledIn = closing + processing + points;
  const loanAskRows = [
    {
      key: 'purchase',
      label: 'Purchase',
      value: purchase,
      display: money(purchase),
      overlay: ['Seller payoff baseline for closing.'],
    },
    {
      key: 'repairs',
      label: 'Repairs',
      value: repairs,
      display: money(repairs),
      overlay: guide?.costSummary?.lines?.length
        ? guide.costSummary.lines.map((l) => l.label).filter(Boolean)
        : ['Unit-by-unit rehab scope released in inspection draws.'],
    },
    {
      key: 'feesRolledIn',
      label: 'Fees rolled into loan',
      value: feesRolledIn,
      display: money(feesRolledIn),
      overlay: [
        `${money(closing)} title/closing + ${money(processing)} processing + ${money(points)} points = ${money(feesRolledIn)} rolled into the loan.`,
      ],
      items: [
        {
          key: 'closing',
          label: 'Title / closing',
          value: closing,
          display: money(closing),
          overlay: ['Title, lender policy, recording, and closing costs rolled into the loan.'],
        },
        {
          key: 'processing',
          label: 'Processing',
          value: processing,
          display: money(processing),
          overlay: ['Underwriting / processing fee rolled into the loan.'],
        },
        {
          key: 'points',
          label: `${pointsPct} ${pointsWord}`,
          value: points,
          display: money(points),
          overlay: [
            `${pointsPct}% origination rolled into the ${money(totalLoan)} loan (${money(subtotal)} net before points).`,
            'Counter points in Your terms.',
          ],
        },
      ],
    },
    {
      key: 'total',
      label: `Total bridge loan (${ltcPct}% LTC · $0 down)`,
      value: totalLoan,
      display: money(totalLoan),
      emphasis: 'total',
      overlay: [
        [
          `${money(purchase)} purchase`,
          `${money(fundedRepairs)} repairs`,
          `${money(closing)} closing`,
          `${money(processing)} processing`,
          `${money(points)} points`,
        ].join(' + ') + ` = ${money(totalLoan)}.`,
        `${ltcPct}% of cost · ${downPayment > 0 ? `${money(downPayment)} cash down` : '$0 cash down'}.`,
      ],
    },
    {
      key: 'interest',
      label: `Interest (${ratePct}% IO · ${rehabMode === 'draws_dutch' ? 'Dutch' : rehabMode === 'at_closing' ? 'at closing' : 'non-Dutch'})`,
      value: initialMonthlyInterest,
      display: `${money(initialMonthlyInterest)}/mo at close`,
      emphasis: 'accent',
      overlay: [
        `${money(initialDrawn)} drawn at close × ${ratePct}% ÷ 12 = ${money(initialMonthlyInterest)}/mo.`,
        rehabMode === 'draws_dutch'
          ? `Dutch interest: charged on full ${money(totalLoan)} committed from day 1.`
          : `Interest charged only on repair money once drawn (${money(fullMonthlyInterest)}/mo once all ${money(fundedRepairs)} in repairs are drawn).`,
        ...(deferredMonths > 0
          ? [`${deferredMonths} months deferred interest (${money(deferredInterest)}) rolled into payoff.`]
          : []),
      ],
      ...(deferredMonths > 0
        ? {
            items: [
              {
                key: 'deferredInterest',
                label: `Deferred interest (${deferredMonths} mo)`,
                value: deferredInterest,
                display: money(deferredInterest),
                overlay: [
                  `${deferredMonths} months × ${money(initialMonthlyInterest)}/mo = ${money(deferredInterest)} rolled into payoff.`,
                ],
              },
            ],
          }
        : {}),
    },
  ];

  const bridgeTermsRows = [
    {
      key: 'rateAndDraws',
      label: 'Rate',
      value: ratePct,
      display: `${ratePct}% IO · ${rehabMode === 'draws_dutch' ? 'Dutch' : 'non-Dutch'}`,
      overlay: [
        `${ltcPct}% LTC (${money(totalLoan)}), ${ratePct}% ${rehabMode === 'draws_dutch' ? 'Dutch' : 'non-Dutch'} interest, ${money(fundedRepairs)} repairs.`,
      ],
      items: [
        {
          key: 'ltc',
          label: 'Loan-to-cost',
          value: ltcPct,
          display: `${ltcPct}% LTC`,
          overlay: [`${ltcPct}% of cost (${money(totalLoan)}) with ${downPayment > 0 ? `${money(downPayment)} down` : '$0 down'}.`],
        },
        {
          key: 'rate',
          label: 'Interest rate',
          value: ratePct,
          display: `${ratePct}% IO · ${rehabMode === 'draws_dutch' ? 'Dutch' : 'non-Dutch'}`,
          overlay: [rehabMode === 'draws_dutch'
            ? 'Interest charged on the full committed balance from day 1.'
            : 'Interest charged only on money released, including repair money as the work is done.'],
        },
        ...(drawFee > 0 ? [{
          key: 'drawFee',
          label: 'Draw fee',
          value: drawFee,
          display: drawFeeDisplay,
          overlay: [`${drawFeeDisplay} (${drawCount} draws = ${money(drawFeesTotal)} at payoff).`],
        }] : []),
      ],
    },
    {
      key: 'deferred',
      label: 'Deferred interest',
      value: deferredMonths,
      display: deferredMonths > 0 ? `${deferredMonths} months · due at payoff` : 'None',
      overlay: [
        deferredMonths > 0
          ? `${deferredMonths} months deferred interest (${money(deferredInterest)}) rolled into payoff.`
          : 'No deferred interest.',
      ],
    },
    {
      key: 'termAndExtension',
      label: 'Term & extension',
      value: loanTermMonths,
      display: extensionCount > 0 ? `${loanTermMonths} mo + ${extensionDisplay}` : `${loanTermMonths} months`,
      overlay: [
        extensionCount > 0
          ? `${termWords} ${extensionCount} ${extensionCount === 1 ? 'extension' : 'extensions'} of ${extensionMonths} months at ${extensionFeePct}%.`
          : termWords,
      ],
      items: [
        {
          key: 'term',
          label: 'Loan term',
          value: loanTermMonths,
          display: `${loanTermMonths} months`,
          overlay: [termWords],
        },
        {
          key: 'extension',
          label: 'Extension',
          value: extensionCount,
          display: extensionDisplay,
          overlay: [
            extensionCount > 0
              ? `${extensionCount} ${extensionCount === 1 ? 'extension' : 'extensions'} of ${extensionMonths} ${extensionMonths === 1 ? 'month' : 'months'} at ${extensionFeePct}% of principal.`
              : 'No extension option requested.',
          ],
        },
      ],
    },
    {
      key: 'prepayment',
      label: 'Prepayment penalty',
      value: prepayment,
      display: prepayment,
      overlay: [prepayment === 'None' ? 'No prepayment penalty.' : `Prepayment penalty: ${prepayment}.`],
    },
    {
      key: 'exit',
      label: 'Exit',
      value: 0,
      display: 'Paid off by refinance after lease-up',
      tone: 'good',
      overlay: ['Paid off by refinance after lease-up.'],
    },
  ];

  const privateOptions = buildPrivateFundingOptions({
    purchase,
    repairs,
    closing,
    privateRate,
    privatePointsPct,
    minParticipation,
    guide,
  });
  const privateFundsRows = privateOptions[0].fundsRows;

  const participantCap = minParticipation > 0 && privateTotalFunds > 0 ? Math.max(1, Math.floor(privateTotalFunds / minParticipation)) : 1;
  const privatePoolRows = [
    {
      key: 'rateAndMin',
      label: 'Rate & minimum',
      value: privateRate,
      display: `${privateRate}% · ${money(minParticipation)} min`,
      overlay: [
        `${privateRate}% a year, interest-only, paid monthly. Minimum ${money(minParticipation)} (${moneyCents(privateMinMonthlyReturn)}/mo).`,
      ],
      items: [
        {
          key: 'rate',
          label: 'Interest rate',
          value: privateRate,
          display: `${privateRate}%`,
          overlay: [`${privateRate}% a year, interest-only, paid monthly. No upfront fees.`],
        },
        {
          key: 'minParticipation',
          label: 'Minimum participation',
          value: minParticipation,
          display: money(minParticipation),
          overlay: [
            `Pooled private money: minimum ${money(minParticipation)} earns ${moneyCents(privateMinMonthlyReturn)} a month (${moneyCents(privateMinAnnualReturn)} per year at ${privateRate}%).`,
          ],
        },
      ],
    },
    {
      key: 'poolSchedule',
      label: 'Pool & first payment',
      value: participantCap,
      display: 'First-lien pooled · After month 1',
      overlay: [
        `First-lien pool up to ${participantCap} lenders. First interest payment one month after funding, then monthly.`,
      ],
      items: [
        {
          key: 'poolStructure',
          label: 'Pool structure',
          value: participantCap,
          display: 'First-lien pooled',
          overlay: [
            `First-lien pool up to ${participantCap} lenders at ${money(minParticipation)} minimum, or fewer with larger shares.`,
          ],
        },
        {
          key: 'firstPayment',
          label: 'First payment',
          value: 1,
          display: 'After month 1',
          overlay: ['First interest payment is one month after funding, then monthly.'],
        },
      ],
    },
    {
      key: 'term',
      label: 'Term',
      value: privateTermMonths,
      display: privateTermSummary,
      overlay: [privateTermSummary],
    },
    {
      key: 'payoff',
      label: 'Payoff',
      value: 0,
      display: 'Principal back at payoff',
      tone: 'good',
      overlay: ['Principal paid back in full at payoff. Paid off early at refinance, no prepayment penalty.'],
    },
  ];

  const dscrLoanRows = [
    {
      key: 'loan',
      label: limitedBy === 'DSCR' ? `Takeout loan (DSCR cap, ${refiDscr}x)` : `Takeout loan (${refiLtv}% LTV)`,
      value: newLoan,
      display: money(newLoan),
      emphasis: 'total',
      overlay: [
        limitedBy === 'DSCR'
          ? `Sized at ${refiDscr}x DSCR = ${money(newLoan)} (${refiLtv}% LTV cap is ${money(takeout.ltvCapacity)}).`
          : `${refiLtv}% LTV · Value ${money(value)} · Loan ${money(newLoan)}.`,
      ],
      items: [
        {
          key: 'value',
          label: 'Stabilized value',
          value: value,
          display: money(value),
          overlay: [`Stabilized income valuation: ${money(value)}.`],
        },
        {
          key: 'loanCap',
          label: `Loan (${refiLtv}% LTV)`,
          value: takeout.ltvCapacity,
          display: money(takeout.ltvCapacity),
          overlay: [`${refiLtv}% of ${money(value)} = ${money(takeout.ltvCapacity)}.`],
        },
        ...(loanByDscr > 0 || limitedBy === 'DSCR'
          ? [{
              key: 'dscrCap',
              label: `DSCR cap (${refiDscr}x)`,
              value: loanByDscr,
              display: money(loanByDscr),
              overlay: [`Max loan supported by ${money(dscrNoiAnnual)}/yr NOI at ${refiDscr}x DSCR: ${money(loanByDscr)}.`],
            }]
          : []),
      ],
    },
    {
      key: 'rateAmort',
      label: 'Rate & amortization',
      value: refiRate,
      display: `${refiRate}% · ${refiYears} yrs`,
      overlay: [`${refiRate}% permanent rate, ${refiYears}-year amortization schedule.`],
      items: [
        {
          key: 'rate',
          label: 'Interest rate',
          value: refiRate,
          display: `${refiRate}%`,
          overlay: [`Permanent DSCR rate: ${refiRate}%.`],
        },
        {
          key: 'amortization',
          label: 'Amortization',
          value: refiYears,
          display: `${refiYears} years`,
          overlay: [`${refiYears}-year amortization schedule.`],
        },
      ],
    },
    {
      key: 'payment',
      label: 'Monthly payment (P&I)',
      value: refiPayment,
      display: `${money(refiPayment)}/mo`,
      emphasis: 'accent',
      overlay: [`${money(newLoan)} over ${refiYears} years at ${refiRate}% = ${money(refiPayment)}/mo P&I.`],
    },
    {
      key: 'dscr',
      label: 'Minimum DSCR',
      value: refiDscr,
      display: `${refiDscr}x`,
      overlay: [
        `Minimum debt-service coverage ratio: ${refiDscr}x.`,
        actualDscr !== null ? `Current coverage from operating NOI (${money(dscrNoiAnnual)}/yr): ${actualDscr.toFixed(2)}x.` : null,
      ].filter(Boolean),
    },
  ];

  const refiFeesLabel = refiFeesPct > 0
    ? `Refi fees (${money(refiFeesFlat)} flat + ${refiFeesPct}%)`
    : `Refi fees (${money(refiFeesFlat)} flat)`;
  const refiFeesOverlay = [
    refiFeesPct > 0
      ? `${money(refiFeesFlat)} flat + ${refiFeesPct}% (${money(refiFeesPctAmt)}) = ${money(refiFeesTotal)}.`
      : `${money(refiFeesFlat)} flat closing costs at refinance.`,
    refiFeesSource ? `Source: ${refiFeesSource}` : null,
  ].filter(Boolean);

  const refiCheckRows = [
    ...(realtorFee.refi > 0 ? [{ key: 'buyerAgentFee', label: 'Buyer agent fee at refinance', value: -realtorFee.refi, display: `−${money(realtorFee.refi)}`, overlay: ['One-time buyer transaction cost deducted from refinance proceeds.'] }] : []),
    {
      key: 'newLoan',
      label: limitedBy === 'DSCR'
        ? `New loan (DSCR cap, ${refiDscr}x)`
        : value > 0
          ? `New loan (${refiLtv}% LTV · Value ${money(value)})`
          : `New loan (${refiLtv}% LTV)`,
      value: newLoan,
      display: money(newLoan),
      overlay: [
        limitedBy === 'DSCR'
          ? `Sized at ${refiDscr}x DSCR (${money(newLoan)}); ${refiLtv}% LTV max is ${money(takeout.ltvCapacity)}.`
          : value > 0
            ? `${refiLtv}% LTV · Value ${money(value)} · Loan ${money(newLoan)}.`
            : 'Permanent takeout loan sized at stabilized refinance.',
        loanByDscr > 0 ? `DSCR sizing capacity: ${money(loanByDscr)}.` : null,
      ].filter(Boolean),
    },
    {
      key: 'payoff',
      label: netProceeds >= bridgePayoff ? 'Pays off bridge' : 'Bridge payoff',
      value: -bridgePayoff,
      display: bridgePayoff > 0 ? `−${money(bridgePayoff)}` : '$0',
      overlay: [
        coversPayoff
          ? `Pays off the ${money(bridgePayoff)} bridge payoff in full.`
          : `Net takeout proceeds (${money(netProceeds)}) cover only part of the ${money(bridgePayoff)} bridge payoff.`,
      ],
    },
    {
      key: 'refiFees',
      label: refiFeesLabel,
      value: -refiFeesTotal,
      display: refiFeesTotal > 0 ? `−${money(refiFeesTotal)}` : '$0',
      overlay: refiFeesOverlay,
    },
    ...(!coversPayoff
      ? [{
          key: 'shortfall',
          label: 'Funding shortfall',
          value: -shortfall,
          display: money(shortfall),
          tone: 'warn',
          emphasis: 'accent',
          overlay: [`After ${money(refiFeesTotal)} refi fees, ${money(netProceeds)} net proceeds must cover ${money(bridgePayoff)} bridge payoff + ${money(realtorFee.refi)} buyer agent fee; funding shortfall ${money(shortfall)}.`],
        }]
      : []),
  ];

  const hasSellerFinancingOption = offer?.structure === 'wrap';

  return {
    lens: activeLens,
    units,
    purchase,
    repairs,
    closing,
    processing,
    pointsPct,
    points,
    ratePct,
    deferredMonths,
    deferredInterest,
    termMonths,
    loanTermMonths,
    prepayment,
    extension: {
      count: extensionCount,
      months: extensionMonths,
      feePct: extensionFeePct,
      display: extensionDisplay,
      pillCount: extensionCount > 0 ? String(extensionCount) : 'None',
      pillMonths: `${extensionMonths} mo`,
      pillFee: `${extensionFeePct}%`,
    },
    drawFee,
    drawFeeDisplay,
    minParticipation,
    feesTotal,
    subtotal,
    totalLoan,
    commitment: totalLoan,
    contingency,
    contingencyUsed: effectiveContingencyUsed,
    undrawnCommitment,
    actualAdvancedPrincipal,
    initialDrawn,
    initialMonthlyInterest,
    fullMonthlyInterest,
    monthlyInterest,
    paidInterest,
    totalHoldInterest,
    monthEndDeferredInterest,
    monthEndTotalInterest,
    drawSchedule: scaledDraws,
    drawScheduleUnavailable,
    timingBasis: hasDrawSchedule && rehabMode === 'draws_non_dutch' ? 'beginning_of_month' : 'initial_balance',
    drawnRepairAmount,
    bridgePayoff,
    fullCommitmentPayoff,
    downPayment,
    ltcPct,
    rehabMode,
    fundedRepairs,
    drawCount,
    drawFeesTotal,
    prepaymentAmount: bridgePrepayInfo.modeled ? bridgePrepayInfo.amount : 0,
    value,
    steps,
    loanAskRows,
    bridgeTermsRows,
    privatePool: {
      ratePct: privateRate,
      pointsPct: privatePointsPct,
      termMonths: privateTermMonths,
      extensionCount: privateExtensionCount,
      extensionMonths: privateExtensionMonths,
      termSummary: privateTermSummary,
      prepayment: privatePrepayment,
      prepaymentAmount: privatePrepayInfo.modeled ? privatePrepayInfo.amount : 0,
      minParticipation,
      totalFunds: privateTotalFunds,
      monthlyInterest: privateMonthlyInterest,
      minMonthlyReturn: privateMinMonthlyReturn,
      minAnnualReturn: privateMinAnnualReturn,
      participantCap,
    },
    privateFundsRows,
    privateOptions,
    privatePoolRows,
    dscrLoanRows,
    refiCheck: {
      refiLtv,
      refiRate,
      refiYears,
      refiDscr,
      refiPayment,
      newLoan,
      loanByLtv: takeout.ltvCapacity,
      loanByDscr,
      limitedBy,
      dscrNoiAnnual,
      actualDscr,
      refiFeesFlat,
      refiFeesPct,
      refiFeesPctAmt,
      refiFeesTotal,
      refiReserve,
      refiFeesSource,
      bridgePayoff,
      realtorFee,
      buyerCashAtClosing: downPayment + realtorFee.closing,
      netProceeds,
      shortfall,
      surplus,
      coversPayoff,
    },
    refiCheckRows,
    hasSellerFinancingOption,
    opexCalc,
    laundry: opexCalc?.laundry || null,
  };
}

// Fallback rent-plan builder when commercial_get_lead_guide is not yet populated for a deal.
export function buildFallbackRentValue(base = {}, pkg = null) {
  const rent = num(base?.rent, 0);
  const low = pos(base?.marketRentLow);
  const high = pos(base?.marketRentHigh);
  if (!(rent > 0) && !(low > 0 && high >= low)) return null;
  const unitsCount = Math.max(1, num(base?.units, 10) || 10);
  const ourRent = rent > 0 ? rent : Math.round((low + high) / 2);
  const opex = hasOpex(base) ? base.opex : null;
  const laundry = base?.laundry || opex?.laundry || null;
  const wifiAddPerUnit = Math.max(0, num(opex?.wifiRentAddPerUnit, 0));
  const vacancyPct = opex ? num(opex.vacancyPct, BASE_DEFAULTS.vacancyPct) : num(base?.vacancyPct, BASE_DEFAULTS.vacancyPct);
  const capRate = resolveCapRate(base?.valueCapRate ?? opex?.capRate);
  const taxesMo = Math.max(0, num(base?.taxes, 0)) / 12;
  const insuranceMo = Math.max(0, num(base?.insurance, 0)) / 12;
  const waterMo = Math.max(0, num(base?.waterMo, 0));
  const emptyUnitUtilMo = Math.max(0, num(base?.emptyUnitUtilMo, 0));
  const reservesMo = (unitsCount * Math.max(0, num(base?.reservesPerUnit, BASE_DEFAULTS.reservesPerUnit))) / 12;
  const afterOpex = opex ? computeOpex({ opex, laundry, units: unitsCount, rentedUnits: unitsCount, grossRentMonthly: unitsCount * ourRent, applyVacancy: true, capRate }) : null;
  const asisOpex = opex ? computeOpex({ opex, laundry, units: unitsCount, rentedUnits: 0, grossRentMonthly: 0, applyVacancy: false, capRate }) : null;
  const costsMo = afterOpex ? afterOpex.totalExpensesMonthly : (taxesMo + insuranceMo + waterMo + reservesMo);
  const asisCostsMo = asisOpex ? asisOpex.totalExpensesMonthly : (taxesMo + insuranceMo + waterMo + unitsCount * emptyUnitUtilMo);
  const allIn = pkg?.totalLoan || (pkg?.purchase || 0) + (pkg?.repairs || 0);
  const rentMoAfter = afterOpex ? afterOpex.effectiveRentMonthly : (unitsCount * ourRent * (1 - vacancyPct / 100));
  const netYrAfter = afterOpex ? afterOpex.noiAnnual : ((rentMoAfter - costsMo) * 12);
  const valueAfter = afterOpex ? afterOpex.value : Math.max(0, netYrAfter / (capRate / 100));
  const asisNetYr = asisOpex ? asisOpex.noiAnnual : ((0 - asisCostsMo) * 12);
  const caps = [capRate, capRate + 1, capRate + 2, capRate + 3];
  const maxRent = high > 0 ? high : Infinity;
  const cappedBase = Math.min(ourRent, maxRent);
  const rents = [...new Set(
    [-2, -1, 0, 1, 2]
      .map((k) => Math.min(cappedBase + k * 100, maxRent))
      .filter((r) => r > 0),
  )].sort((a, b) => a - b);
  return {
    version: 1,
    ourRent,
    capRate,
    allIn,
    buyout: pkg?.purchase || 0,
    repairs: pkg?.repairs || 0,
    units: Array.from({ length: unitsCount }, (_, i) => ({
      id: String(i + 1),
      repairs: 0,
      occupied: false,
      rentToday: null,
      ourRent,
      marketRent: null,
      gap: null,
      note: '',
    })),
    views: [
      {
        key: 'asis',
        label: 'As is',
        rented: 0,
        total: unitsCount,
        rentMo: 0,
        costsMo: asisCostsMo,
        netYr: asisNetYr,
        value: 0,
        allIn: pkg?.purchase || 0,
        rentOverlay: [`0 of ${unitsCount} rented today`],
        costsOverlay: asisOpex ? asisOpex.costsOverlay : [`Operating costs: ${money(asisCostsMo)}/mo`],
        netOverlay: [`($0 − ${money(asisCostsMo)}) × 12 = ${money(asisNetYr)}/yr`],
        valueOverlay: ['$0/yr'],
        allInOverlay: [`Purchase: ${money(pkg?.purchase || 0)}`],
      },
      {
        key: 'after',
        label: 'After repairs',
        rented: unitsCount,
        total: unitsCount,
        rentMo: rentMoAfter,
        costsMo,
        netYr: netYrAfter,
        value: valueAfter,
        allIn,
        rentOverlay: [
          wifiAddPerUnit > 0
            ? `${unitsCount} × (${money(ourRent)} + ${money(wifiAddPerUnit)} Wi-Fi)/mo = ${money(unitsCount * (ourRent + wifiAddPerUnit))}/mo`
            : `${unitsCount} × ${money(ourRent)}/mo = ${money(unitsCount * ourRent)}/mo`,
          afterOpex ? afterOpex.vacancyOverlayLine : `Less ${vacancyPct}% vacancy: ${money(rentMoAfter)}/mo`,
        ].filter(Boolean),
        costsOverlay: afterOpex ? afterOpex.costsOverlay : [`Operating costs: ${money(costsMo)}/mo`],
        netOverlay: [`(${money(rentMoAfter)} − ${money(costsMo)}) × 12 = ${money(netYrAfter)}/yr`],
        valueOverlay: [`${money(netYrAfter)}/yr ÷ ${capRate}% cap rate = ${money(valueAfter)}`],
        allInOverlay: [`Total cost: ${money(allIn)}`],
      },
    ],
    caps,
    grid: rents.map((r) => {
      const rowOpex = opex ? computeOpex({ opex, laundry, units: unitsCount, rentedUnits: unitsCount, grossRentMonthly: unitsCount * r, applyVacancy: true, capRate }) : null;
      const rMo = rowOpex ? rowOpex.effectiveRentMonthly : (unitsCount * r * (1 - vacancyPct / 100));
      const rCostsMo = rowOpex ? rowOpex.totalExpensesMonthly : costsMo;
      const nYr = rowOpex ? rowOpex.noiAnnual : ((rMo - costsMo) * 12);
      const laundryNote = rowOpex?.laundry?.active ? [`Laundry net: +${money(rowOpex.laundryNetMonthly)}/mo`] : [];
      const waterBBNote = rowOpex?.waterBillBackMonthly > 0 ? [`Water bill-back: +${money(rowOpex.waterBillBackMonthly)}/mo`] : [];
      const rowRentLine = wifiAddPerUnit > 0
        ? `${unitsCount} units × (${money(r)} + ${money(wifiAddPerUnit)} Wi-Fi)/mo, less ${vacancyPct}% vacancy: ${money(rMo)}/mo`
        : `${unitsCount} units × ${money(r)}/mo, less ${vacancyPct}% vacancy: ${money(rMo)}/mo`;
      return {
        rent: r,
        cells: caps.map((c) => {
          const v = Math.max(0, nYr / (c / 100));
          return {
            cap: c,
            value: v,
            clears: v >= allIn,
            stabilized: r === cappedBase && c === capRate,
            overlay: [rowRentLine, ...laundryNote, ...waterBBNote, `Less costs: ${money(rCostsMo)}/mo`, `${money(nYr)}/yr ÷ ${c}% = ${money(v)}`, `All in: ${money(allIn)}`],
          };
        }),
      };
    }),
    ...(opex ? { opex } : {}),
    ...(laundry ? { laundry } : {}),
    marketRange: low > 0 && high >= low
      ? { low, high, defaultRent: ourRent, units: unitsCount, vacancyPct, costsMo, capRate, allIn, ...(opex ? { opex } : {}), ...(laundry ? { laundry } : {}) }
      : null,
    valueRange: pkg?.value > 0 && valueAfter > pkg.value
      ? { low: pkg.value, high: valueAfter, lowOverlay: ['Value used for the refinance'], highOverlay: [`${money(netYrAfter)}/yr ÷ ${capRate}% cap rate = ${money(valueAfter)}`] }
      : null,
  };
}

export function parseNumericTerm(val, fallback = 0) {
  if (typeof val === 'number') return Number.isFinite(val) ? val : fallback;
  const s = String(val ?? '').trim();
  if (!s) return fallback;
  if (/^none$/i.test(s)) return 0;
  const cleaned = s.replace(/[$,]/g, '');
  const m = cleaned.match(/-?\d+(?:\.\d+)?/);
  if (!m) return fallback;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : fallback;
}

function parseRefiFeesTerm(val, defaultFlat, defaultPct) {
  const s = String(val ?? '').trim();
  if (!s) return { flat: defaultFlat, pct: defaultPct };
  if (/^none$/i.test(s)) return { flat: 0, pct: 0 };
  const flatMatch = s.match(/\$([\d,]+(?:\.\d+)?)/);
  const pctMatch = s.match(/(\d+(?:\.\d+)?)\s*%/);
  if (flatMatch || pctMatch) {
    return {
      flat: flatMatch ? Number(flatMatch[1].replace(/,/g, '')) : 0,
      pct: pctMatch ? Number(pctMatch[1]) : 0,
    };
  }
  const plain = parseNumericTerm(s, defaultFlat);
  return plain <= 10 ? { flat: 0, pct: plain } : { flat: plain, pct: 0 };
}

function parsePrepayPenalty(val, loanAmount) {
  const s = String(val ?? '').trim();
  if (!s || /^(none|no|0|\$0|0%|no prepay.*|no penalty)$/i.test(s)) {
    return { modeled: true, amount: 0, note: '' };
  }
  const pctMatch = s.match(/(\d+(?:\.\d+)?)\s*%/);
  if (pctMatch) {
    const pct = Number(pctMatch[1]);
    return { modeled: true, amount: (Math.max(0, loanAmount) * pct) / 100, note: `${pct}% prepay (${s})` };
  }
  const dollarMatch = s.match(/\$\s*([\d,]+(?:\.\d+)?)/);
  if (dollarMatch) {
    return { modeled: true, amount: Number(dollarMatch[1].replace(/,/g, '')), note: s };
  }
  return { modeled: false, amount: 0, note: s };
}

function parseTermMonths(val, fallbackMonths) {
  const s = String(val ?? '').trim();
  if (!s) return fallbackMonths;
  const yrMatch = s.match(/(\d+(?:\.\d+)?)\s*(?:yr|year)/i);
  if (yrMatch) return Math.max(1, Math.round(Number(yrMatch[1]) * 12));
  const n = parseNumericTerm(s, fallbackMonths);
  return n > 0 ? n : fallbackMonths;
}

function parseRehabMode(val) {
  const s = String(val ?? '').trim().toLowerCase();
  if (!s) return 'draws_non_dutch';
  if (/not\s*fund|no\s*rehab|0%\s*rehab|purchase\s*only/i.test(s)) return 'no_rehab';
  if (/dutch/i.test(s) && !/non[-\s]?dutch/i.test(s)) return 'draws_dutch';
  if (/at\s*clos|upfront|100%\s*at\s*close/i.test(s)) return 'at_closing';
  return 'draws_non_dutch';
}

const MODELED_TERM_KEYS = new Set([
  'LTC (% of cost)',
  'Max LTV (% of value)',
  'Your participation',
  'Minimum DSCR',
  'Interest rate',
  'Origination points',
  'Processing fee',
  'Term & amortization',
  'Loan term',
  'Deferred interest',
  'Rehab draws',
  'Draw fee',
  'Refi fees',
  'Prepayment penalty',
]);

// Live outcome summary for Lender "Your terms" ("How it works out" + "Test the numbers").
export function computeTermsOutcome({
  pkg = null,
  base = {},
  offer = null,
  guide = null,
  lens = 'bridge',
  termValues = {},
  rent = null,
  unitsRented = null,
  participation = null,
} = {}) {
  const basePkg = pkg || buildLenderPackage({ base, offer, guide, lens });
  const totalUnits = Math.max(1, num(base?.units, basePkg.units || 10) || 10);
  const occupiedUnits = unitsRented === null || unitsRented === undefined
    ? totalUnits
    : Math.max(0, Math.min(totalUnits, Math.round(num(unitsRented, totalUnits))));
  const rentPerUnit = rent !== null && rent !== undefined && Number.isFinite(+rent) && +rent > 0
    ? +rent
    : firstSet(base?.rent) ?? pos(guide?.rentValue?.ourRent, guide?.rent, 1000);

  const v = termValues || {};
  const ltcVal = Math.max(0, Math.min(100, parseNumericTerm(v['LTC (% of cost)'], basePkg.ltcPct || 100)));
  const rateVal = parseNumericTerm(v['Interest rate'], lens === 'private' ? basePkg.privatePool.ratePct : lens === 'dscr' ? basePkg.refiCheck.refiRate : basePkg.ratePct);
  const pointsVal = parseNumericTerm(v['Origination points'], lens === 'private' ? basePkg.privatePool.pointsPct : basePkg.pointsPct);
  const deferredVal = parseNumericTerm(v['Deferred interest'], basePkg.deferredMonths);
  const processingVal = parseNumericTerm(v['Processing fee'], basePkg.processing);
  const termMonthsVal = parseTermMonths(v['Loan term'], lens === 'private' ? basePkg.privatePool.termMonths : basePkg.termMonths);
  const drawFeeVal = parseNumericTerm(v['Draw fee'], basePkg.drawFee);
  const rehabModeVal = parseRehabMode(v['Rehab draws']);
  const ltvVal = parseNumericTerm(v['Max LTV (% of value)'], basePkg.refiCheck.refiLtv);
  const minDscrVal = parseNumericTerm(v['Minimum DSCR'], basePkg.refiCheck.refiDscr);
  const amortVal = parseNumericTerm(v['Term & amortization'], basePkg.refiCheck.refiYears);
  const feesParsed = parseRefiFeesTerm(v['Refi fees'], basePkg.refiCheck.refiFeesFlat, basePkg.refiCheck.refiFeesPct);
  const partVal = participation !== null && participation !== undefined && Number.isFinite(+participation)
    ? Math.max(0, +participation)
    : parseNumericTerm(v['Your participation'], basePkg.minParticipation);
  const prepayRaw = v['Prepayment penalty'];

  const opexSrc = resolveCanonicalOpex(base, null, guide);
  const laundrySrc = resolveCanonicalLaundry(base, null, guide);
  const capRate = resolveCapRate(base?.valueCapRate ?? opexSrc?.capRate);

  // Compute stabilized NOI at rentPerUnit & current NOI at (rentPerUnit, occupiedUnits)
  const stabilizedOpex = opexSrc
    ? computeOpex({ opex: opexSrc, laundry: laundrySrc, units: totalUnits, rentedUnits: totalUnits, grossRentMonthly: totalUnits * rentPerUnit, applyVacancy: rentPerUnit > 0, capRate })
    : null;
  const currentOpex = opexSrc
    ? computeOpex({ opex: opexSrc, laundry: laundrySrc, units: totalUnits, rentedUnits: occupiedUnits, grossRentMonthly: occupiedUnits * rentPerUnit, applyVacancy: occupiedUnits > 0 && rentPerUnit > 0, capRate })
    : null;

  const fallbackFixedMo = (Math.max(0, num(base?.taxes, 0)) + Math.max(0, num(base?.insurance, 0))) / 12 + Math.max(0, num(base?.waterMo, 0));
  const fallbackMgmtPct = num(base?.mgmtPct, BASE_DEFAULTS.mgmtPct);
  const fallbackVacPct = num(base?.vacancyPct, BASE_DEFAULTS.vacancyPct);
  const currentRentMo = currentOpex
    ? currentOpex.effectiveRentMonthly
    : occupiedUnits * rentPerUnit * (occupiedUnits > 0 ? 1 - fallbackVacPct / 100 : 1);
  const currentNoiMo = currentOpex
    ? currentOpex.noiMonthly
    : (currentRentMo * (1 - fallbackMgmtPct / 100) - fallbackFixedMo);
  const stabilizedNoiAnnual = stabilizedOpex
    ? stabilizedOpex.noiAnnual
    : Math.max(0, ((totalUnits * rentPerUnit * (1 - fallbackVacPct / 100)) * (1 - fallbackMgmtPct / 100) - fallbackFixedMo) * 12);

  const simBase = {
    ...base,
    units: totalUnits,
    rent: rentPerUnit,
    purchasePrice: basePkg.purchase,
    bridgeClosing: basePkg.closing,
    bridgeLtcPct: lens === 'bridge' ? ltcVal : basePkg.ltcPct,
    bridgeRehabMode: lens === 'bridge' ? rehabModeVal : basePkg.rehabMode,
    bridgeDrawFee: lens === 'bridge' ? Math.max(0, drawFeeVal) : basePkg.drawFee,
    bridgeTermMonths: lens === 'bridge' ? termMonthsVal : basePkg.termMonths,
    bridgePrepayment: lens === 'bridge' && prepayRaw !== undefined ? String(prepayRaw) : basePkg.prepayment,
    bridgeRate: lens === 'bridge' ? Math.max(0, rateVal) : basePkg.ratePct,
    bridgePointsPct: lens === 'bridge' ? Math.max(0, pointsVal) : basePkg.pointsPct,
    bridgeDeferredMonths: lens === 'bridge' ? Math.max(0, deferredVal) : basePkg.deferredMonths,
    bridgeProcessing: lens === 'bridge' ? Math.max(0, processingVal) : basePkg.processing,
    privateRate: lens === 'private' ? Math.max(0, rateVal) : basePkg.privatePool.ratePct,
    privatePointsPct: lens === 'private' ? Math.max(0, pointsVal) : basePkg.privatePool.pointsPct,
    privateTermMonths: lens === 'private' ? termMonthsVal : basePkg.privatePool.termMonths,
    privatePrepayment: lens === 'private' && prepayRaw !== undefined ? String(prepayRaw) : basePkg.privatePool.prepayment,
    privateMinParticipation: lens === 'private' ? Math.max(1000, partVal || basePkg.minParticipation) : basePkg.minParticipation,
    refiLtv: lens === 'dscr' ? Math.max(0, Math.min(100, ltvVal)) : basePkg.refiCheck.refiLtv,
    refiRate: lens === 'dscr' ? Math.max(0, rateVal) : basePkg.refiCheck.refiRate,
    refiYears: lens === 'dscr' ? Math.max(1, amortVal || 30) : basePkg.refiCheck.refiYears,
    refiDscr: lens === 'dscr' ? Math.max(0.5, minDscrVal || 1.25) : basePkg.refiCheck.refiDscr,
    refiFeesFlat: lens === 'dscr' ? Math.max(0, feesParsed.flat) : basePkg.refiCheck.refiFeesFlat,
    refiFeesPct: lens === 'dscr' ? Math.max(0, feesParsed.pct) : basePkg.refiCheck.refiFeesPct,
  };
  const simPkg = buildLenderPackage({ base: simBase, offer, guide, lens });

  const unmodeledTerms = [];
  const prepayCheck = parsePrepayPenalty(prepayRaw, lens === 'private' ? simPkg.privatePool.totalFunds : simPkg.totalLoan);
  if (prepayRaw !== undefined && String(prepayRaw).trim() && !/^(none|no|0|\$0|0%)$/i.test(String(prepayRaw).trim())) {
    if (lens === 'dscr') {
      unmodeledTerms.push({ label: 'Prepayment penalty', reason: 'Applies only on early DSCR exit, not monthly debt service or takeout proceeds.' });
    } else if (!prepayCheck.modeled) {
      unmodeledTerms.push({ label: 'Prepayment penalty', reason: `Qualitative condition ("${String(prepayRaw).trim()}") cannot be converted into a dollar payoff adjustment.` });
    }
  }
  const lienRaw = String(v['Lien position'] ?? '').trim();
  if (lienRaw && !/^(1st|first(\s+lien)?)$/i.test(lienRaw)) {
    unmodeledTerms.push({ label: 'Lien position', reason: `"${lienRaw}" affects legal priority and takeout eligibility, not monthly P&I.` });
  }
  const seasonRaw = String(v['Seasoning'] ?? '').trim();
  if (lens === 'dscr' && seasonRaw && !/^(none|0)$/i.test(seasonRaw)) {
    unmodeledTerms.push({ label: 'Seasoning', reason: `Timing requirement ("${seasonRaw}") shifts when refinance can close, not monthly payment or LTV.` });
  }
  const extRaw = String(v['Extensions'] ?? '').trim();
  const defaultExt = lens === 'private' ? `${basePkg.privatePool.extensionCount} × ${basePkg.privatePool.extensionMonths} mo` : basePkg.extension.display;
  if (extRaw && !/^(none|0)$/i.test(extRaw) && extRaw.toLowerCase() !== defaultExt.toLowerCase()) {
    unmodeledTerms.push({ label: 'Extensions', reason: 'Extension options and fees apply only if held past initial maturity.' });
  }
  for (const [label, raw] of Object.entries(v)) {
    if (!MODELED_TERM_KEYS.has(label) && !['Lien position', 'Seasoning', 'Extensions', '_contact'].includes(label) && String(raw ?? '').trim()) {
      unmodeledTerms.push({ label, reason: 'Informational or structural term not included in monthly cash-flow math.' });
    }
  }

  if (lens === 'private') {
    const share = Math.max(simPkg.minParticipation, Math.min(Math.max(simPkg.minParticipation, simPkg.privatePool.totalFunds), partVal || simPkg.minParticipation));
    const ret = computePrivateReturn(share, simPkg.privatePool.ratePct);
    const poolPayMo = simPkg.privatePool.monthlyInterest;
    const cashFlowMo = currentNoiMo - poolPayMo;
    const dscr = poolPayMo > 0 ? currentNoiMo / poolPayMo : null;
    const termMonthsOut = simPkg.privatePool.termMonths;
    const termInterestReturn = ret.perYearAtRate * (termMonthsOut / 12);
    const prepayShare = simPkg.privatePool.totalFunds > 0 && simPkg.privatePool.prepaymentAmount > 0
      ? (simPkg.privatePool.prepaymentAmount * share) / simPkg.privatePool.totalFunds
      : 0;
    const payoffAtTerm = share + prepayShare;
    return {
      simPkg,
      rentPerUnit,
      unitsRented: occupiedUnits,
      participation: share,
      downPayment: 0,
      termMonths: termMonthsOut,
      termInterestReturn,
      unmodeledTerms,
      rentMo: currentRentMo,
      noiAnnual: currentNoiMo * 12,
      value: stabilizedOpex ? stabilizedOpex.value : simPkg.value,
      payment: ret.monthly,
      paymentLabel: `${moneyCents(ret.monthly)}/mo`,
      paymentOverlay: [
        `Your share (${money(share)}) at ${simPkg.privatePool.ratePct}% IO = ${moneyCents(ret.monthly)}/mo.`,
        `Whole pool (${money(simPkg.privatePool.totalFunds)}): ${moneyCents(poolPayMo)}/mo.`,
        `${termMonthsOut}-month term interest on your share: ${money(termInterestReturn)}.`,
      ],
      dscr,
      dscrLabel: dscr !== null ? `${dscr.toFixed(2)}x` : '—',
      dscrOverlay: [`${occupiedUnits} of ${totalUnits} units at ${money(rentPerUnit)}/mo: NOI ${money(currentNoiMo)}/mo ÷ ${money(poolPayMo)}/mo pool interest.`],
      cashFlowMonthly: cashFlowMo,
      cashFlowLabel: `${cashFlowMo < 0 ? '−' : ''}${money(Math.abs(cashFlowMo))}/mo`,
      cashFlowOverlay: [`Operating NOI ${money(currentNoiMo)}/mo − ${money(poolPayMo)}/mo pool interest.`],
      payoff: payoffAtTerm,
      payoffLabel: money(payoffAtTerm),
      payoffOverlay: [
        `Your ${money(share)} principal returned in full at refinance payoff (pool total ${money(simPkg.privatePool.totalFunds)}).`,
        prepayShare > 0 ? `Includes ${money(prepayShare)} share of prepayment fee.` : null,
      ].filter(Boolean),
    };
  }

  if (lens === 'dscr') {
    const payMo = simPkg.refiCheck.refiPayment;
    const dscr = payMo > 0 ? currentNoiMo / payMo : null;
    const cashFlowMo = currentNoiMo - payMo;
    return {
      simPkg,
      rentPerUnit,
      unitsRented: occupiedUnits,
      participation: 0,
      downPayment: simPkg.refiCheck.shortfall,
      limitedBy: simPkg.refiCheck.limitedBy,
      shortfall: simPkg.refiCheck.shortfall,
      coversPayoff: simPkg.refiCheck.coversPayoff,
      unmodeledTerms,
      rentMo: currentRentMo,
      noiAnnual: currentNoiMo * 12,
      value: stabilizedOpex ? stabilizedOpex.value : simPkg.value,
      payment: payMo,
      paymentLabel: `${money(payMo)}/mo`,
      paymentOverlay: [
        `${money(simPkg.refiCheck.newLoan)} (${simPkg.refiCheck.limitedBy === 'DSCR' ? `${simPkg.refiCheck.refiDscr}x DSCR cap` : `${simPkg.refiCheck.refiLtv}% LTV`}) over ${simPkg.refiCheck.refiYears} yrs at ${simPkg.refiCheck.refiRate}%.`,
      ],
      dscr,
      dscrLabel: dscr !== null ? `${dscr.toFixed(2)}x` : '—',
      dscrOverlay: [`${occupiedUnits} of ${totalUnits} units at ${money(rentPerUnit)}/mo: NOI ${money(currentNoiMo)}/mo ÷ ${money(payMo)}/mo P&I (min ${simPkg.refiCheck.refiDscr}x).`],
      cashFlowMonthly: cashFlowMo,
      cashFlowLabel: `${cashFlowMo < 0 ? '−' : ''}${money(Math.abs(cashFlowMo))}/mo`,
      cashFlowOverlay: [`Operating NOI ${money(currentNoiMo)}/mo − ${money(payMo)}/mo P&I.`],
      payoff: simPkg.refiCheck.bridgePayoff,
      payoffLabel: money(simPkg.refiCheck.newLoan),
      payoffOverlay: [
        simPkg.refiCheck.coversPayoff
          ? `Takeout loan ${money(simPkg.refiCheck.newLoan)} pays off ${money(simPkg.refiCheck.bridgePayoff)} bridge + ${money(simPkg.refiCheck.refiFeesTotal)} fees.`
          : `Takeout loan ${money(simPkg.refiCheck.newLoan)} leaves ${money(simPkg.refiCheck.shortfall)} shortfall against ${money(simPkg.refiCheck.bridgePayoff)} bridge + ${money(simPkg.refiCheck.refiFeesTotal)} fees.`,
      ],
    };
  }

  // Bridge lens
  const payMo = simPkg.initialMonthlyInterest;
  const dscr = payMo > 0 ? currentNoiMo / payMo : null;
  const cashFlowMo = currentNoiMo - simPkg.fullMonthlyInterest;
  const termInterestTotal = simPkg.fullMonthlyInterest * Math.max(0, simPkg.termMonths - simPkg.deferredMonths) + simPkg.deferredInterest;
  return {
    simPkg,
    rentPerUnit,
    unitsRented: occupiedUnits,
    participation: 0,
    downPayment: simPkg.downPayment,
    drawFeesTotal: simPkg.drawFeesTotal,
    termMonths: simPkg.termMonths,
    termInterestTotal,
    unmodeledTerms,
    rentMo: currentRentMo,
    noiAnnual: currentNoiMo * 12,
    value: stabilizedOpex ? stabilizedOpex.value : simPkg.value,
    payment: payMo,
    paymentLabel: `${money(payMo)}/mo`,
    paymentOverlay: [
      `At close (${money(simPkg.initialDrawn)} drawn at ${simPkg.ratePct}% IO, ${simPkg.ltcPct}% LTC): ${money(payMo)}/mo.`,
      `Full committed balance (${money(simPkg.totalLoan)}): ${money(simPkg.fullMonthlyInterest)}/mo.`,
      simPkg.downPayment > 0 ? `Borrower cash down at close: ${money(simPkg.downPayment)}.` : null,
    ].filter(Boolean),
    dscr,
    dscrLabel: dscr !== null ? `${dscr.toFixed(2)}x` : '—',
    dscrOverlay: [
      `${occupiedUnits} of ${totalUnits} units at ${money(rentPerUnit)}/mo: NOI ${money(currentNoiMo)}/mo ÷ ${money(payMo)}/mo initial interest.`,
      `Stabilized NOI (${money(stabilizedNoiAnnual)}/yr) covers takeout refi.`,
    ],
    cashFlowMonthly: cashFlowMo,
    cashFlowLabel: `${cashFlowMo < 0 ? '−' : ''}${money(Math.abs(cashFlowMo))}/mo`,
    cashFlowOverlay: [`Operating NOI ${money(currentNoiMo)}/mo − ${money(simPkg.fullMonthlyInterest)}/mo full interest.`],
    payoff: simPkg.bridgePayoff,
    payoffLabel: money(simPkg.bridgePayoff),
    payoffOverlay: [
      `${money(simPkg.totalLoan)} bridge loan + ${money(simPkg.deferredInterest)} (${simPkg.deferredMonths} mo deferred)${simPkg.drawFeesTotal > 0 ? ` + ${money(simPkg.drawFeesTotal)} draw fees` : ''}${simPkg.prepaymentAmount > 0 ? ` + ${money(simPkg.prepaymentAmount)} prepay` : ''} = ${money(simPkg.bridgePayoff)}.`,
    ],
  };
}
