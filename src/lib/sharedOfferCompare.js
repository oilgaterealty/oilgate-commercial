import { BASE_DEFAULTS, evaluate, money, operating, pmt } from './dealmath.js';
import { LENDER_DEFAULTS, buildLenderPackage, moneyCents } from './lenderModel.js';
import { resolveCanonicalLaundry, resolveCanonicalOpex } from './opex.js';
import { voiceForRole } from './voice.js';

const num = (v, d = 0) => (v !== undefined && v !== null && v !== '' && Number.isFinite(+v) ? +v : d);

// Public/shared-safe like-for-like 1A (Seller financing) vs 1B (Bridge loan) builder
// for Reviewer and Realtor views. Never imports owner-only dealplan.js.
export function buildSharedPlanCompare({
  deal = null,
  base = {},
  plan = null,
  offer = null,
  bridgeOffer = null,
  guide = null,
  comps = [],
  contingencyUsed = 0,
  touched = false,
  role = 'reviewer',
} = {}) {
  const v = voiceForRole(role);
  const opex = resolveCanonicalOpex(base, plan, guide);
  const laundry = resolveCanonicalLaundry(base, plan, guide);
  const commonBase = {
    ...BASE_DEFAULTS,
    ...base,
    ...(opex ? { opex } : {}),
    ...(laundry ? { laundry } : {}),
  };

  const wrapInputs = offer?.inputs || {};
  const ev = evaluate('wrap', wrapInputs, commonBase, { comps });
  const o = ev.operating || operating(commonBase);
  const noiMo = (o.noi || 0) / 12;
  const rentMo = o.rentMo || 0;
  const waterBillBackMo = o.opexCalc?.waterBillBackMonthly || 0;
  const laundryNetMo = o.opexCalc?.laundryNetMonthly || 0;
  const runningMo = o.costsMo || 0;

  const purchaseOriginal = Math.max(0, num(wrapInputs.note, num(commonBase.purchasePrice, 275000)));
  const purchaseRate = Math.max(0, num(wrapInputs.rate, 6.5));
  const purchaseAmortYears = Math.max(0, num(wrapInputs.amortYears, 25));
  const renoFromSeller = wrapInputs.renoFromSeller !== false;
  const renoRate = Math.max(0, num(wrapInputs.renoRate, 8));
  const rf = !touched && guide?.refi ? guide.refi : null;

  const lastRow = guide && Array.isArray(guide.rows) && guide.rows.length
    ? guide.rows[guide.rows.length - 1]
    : null;
  const notePay = rf && lastRow ? +(lastRow.notePaid ?? 0) : (purchaseAmortYears > 0 ? pmt(purchaseRate, purchaseAmortYears, purchaseOriginal) : (purchaseOriginal * purchaseRate) / 1200);
  const plannedRepairs = Math.max(0, num(guide?.costSummary?.planned ?? (num(commonBase.rehab, 80000) - num(commonBase.contingency, 20000)), 80000));
  const contingencyTotal = Math.max(0, num(guide?.costSummary?.contingency ?? commonBase.contingency, 20000));
  const closingSeller = Math.max(0, num(rf?.closing ?? wrapInputs.closing, 5000));
  const closingInLoan = Math.max(0, num(rf?.closingInLoan, renoFromSeller ? 5000 : 0));
  const contUsed = Math.max(0, Math.min(contingencyTotal, num(contingencyUsed, 0)));

  const renoPrincipal = rf && contUsed === 0
    ? +(rf.renoNotePrincipal ?? (plannedRepairs + closingInLoan))
    : plannedRepairs + contUsed + closingInLoan;
  const renoPay = rf && lastRow && contUsed === 0
    ? +(lastRow.renoPaid ?? 0)
    : (renoFromSeller ? (renoPrincipal * renoRate) / 1200 : 0);
  const bothNotePayments = notePay + renoPay;
  const fullLeft = noiMo - bothNotePayments;

  const refiLtv = num(rf?.ltvPct ?? commonBase.refiLtv, LENDER_DEFAULTS.refiLtv);
  const refiLoan = num(rf?.loan ?? o.refiLoan, 0);
  const refiFees = Math.max(0, num(commonBase.refiFeesFlat, LENDER_DEFAULTS.refiFeesFlat));
  const refiReserve = Math.max(0, num(rf?.reserve ?? commonBase.refiReserve, 0));
  const netRefiProceeds = num(rf?.inHand ?? o.refiNet, refiLoan - refiFees - refiReserve);
  const refiPayment = num(rf?.monthlyPayment ?? o.refiPayment, 0);
  const afterLeft = noiMo - refiPayment;

  const purchasePayoff = rf
    ? num(rf.sellerNotePrincipal, purchaseOriginal)
    : purchaseOriginal;
  const deferredBills = rf ? num(rf.sellerCarriedBills, 0) : 0;
  const sellerPayoff = rf && contUsed === 0
    ? num(rf.sellerTotalPayoff ?? rf.sellerPayoff, purchasePayoff + (renoFromSeller ? renoPrincipal : 0) + deferredBills)
    : purchasePayoff + (renoFromSeller ? renoPrincipal : 0) + deferredBills;

  const refiClosing1A = rf ? num(rf.closing, 5000) : num(wrapInputs.closing, 5000);
  const buyerCashIn1A = renoFromSeller ? 0 : (num(wrapInputs.buyerCash, 0) + plannedRepairs + closingSeller);
  const cashOut1A = rf && contUsed === 0
    ? num(rf.leftForYou, netRefiProceeds - sellerPayoff - refiClosing1A)
    : netRefiProceeds - sellerPayoff - refiClosing1A;

  const bridgeInputs = bridgeOffer?.inputs || {};
  const bridgePkg = buildLenderPackage({
    deal,
    plan: { ...(plan || {}), contingency: contingencyTotal },
    base: {
      ...commonBase,
      purchasePrice: purchaseOriginal,
      rehab: plannedRepairs + contingencyTotal,
      contingency: contingencyTotal,
      bridgeRate: num(bridgeInputs.rate, num(commonBase.bridgeRate, LENDER_DEFAULTS.bridgeRate)),
      bridgePointsPct: num(bridgeInputs.pointsPct, num(commonBase.bridgePointsPct, LENDER_DEFAULTS.bridgePointsPct)),
      bridgeProcessing: num(bridgeInputs.processing, num(commonBase.bridgeProcessing, LENDER_DEFAULTS.bridgeProcessing)),
      bridgeClosing: num(bridgeInputs.closing, num(commonBase.bridgeClosing, 5000)),
      bridgeTermMonths: num(rf?.month ?? guide?.refi?.month, 12),
    },
    offer,
    guide,
    lens: 'bridge',
    contingencyUsed: contUsed,
  });

  const bridgePayoff = num(bridgePkg.bridgePayoff, 0);
  const cashOut1B = netRefiProceeds - bridgePayoff;
  const bridgeFees = num(bridgePkg.closing, 0) + num(bridgePkg.processing, 0) + num(bridgePkg.points, 0) + num(bridgePkg.drawFeesTotal, 0);
  const buyerCashIn1B = num(bridgePkg.downPayment, 0) + num(bridgePkg.paidInterest, 0);

  const breakEven1A = guide?.sellerCoveredAt !== undefined && guide?.sellerCoveredAt !== null
    ? `${guide.sellerCoveredAt} units rented`
    : (ev.breakEvenUnits ? `${ev.breakEvenUnits} units rented` : 'Once stabilized');

  const scheduleText = purchaseAmortYears > 0 ? `${purchaseRate}% · ${purchaseAmortYears}-year schedule` : `${purchaseRate}% IO`;

  const plan1A = {
    key: '1a',
    badge: offer?.is_lead ? 'Plan 1A · Lead' : 'Plan 1A',
    title: 'Plan 1A: Seller financing',
    purchaseOriginal,
    purchasePayoff,
    renoPrincipal,
    notePay,
    renoPay,
    bothNotePayments,
    fullLeft,
    buyerCashIn: buyerCashIn1A,
    sellerPayoff,
    refiClosing: refiClosing1A,
    cashOutAtRefi: cashOut1A,
    scheduleText,
    renoRate,
    breakEvenText: breakEven1A,
    lines: [
      {
        label: 'Purchase note',
        value: `${money(purchaseOriginal)} · ${scheduleText}`,
        overlay: [
          `Original seller purchase note: ${money(purchaseOriginal)} (${money(notePay)}/mo).`,
          purchasePayoff !== purchaseOriginal ? `Remaining balance paid at refinance: ${money(purchasePayoff)}.` : null,
        ].filter(Boolean),
      },
      {
        label: renoFromSeller ? 'Seller renovation note' : 'Buyer rehab funds',
        value: `${money(renoPrincipal)} at ${renoRate}% IO`,
        overlay: [
          `${money(plannedRepairs)} planned repairs${closingInLoan > 0 ? ` + ${money(closingInLoan)} closing rolled in` : ''}${contUsed > 0 ? ` + ${money(contUsed)} contingency drawn` : ''}.`,
          contingencyTotal > 0 ? `${money(contingencyTotal)} contingency only added if actually used.` : null,
        ].filter(Boolean),
      },
      {
        label: 'Both note payments',
        value: `${money(bothNotePayments)}/mo`,
        overlay: [`Purchase note ${money(notePay)}/mo + renovation note ${money(renoPay)}/mo = ${money(bothNotePayments)}/mo.`],
      },
      {
        label: 'Break-even',
        value: breakEven1A,
        overlay: ['Units needed for rent to cover operating bills and both seller notes.'],
      },
      {
        label: v.cashIn,
        value: money(buyerCashIn1A),
        overlay: ['Closing and repairs funded by the seller notes while units fill.'],
      },
      {
        label: 'Seller payoff at refinance',
        value: money(sellerPayoff),
        overlay: [`Purchase balance ${money(purchasePayoff)} + renovation note ${money(renoPrincipal)}${deferredBills > 0 ? ` + deferred bills/interest ${money(deferredBills)}` : ''} = ${money(sellerPayoff)}.`],
      },
      {
        label: 'Cash out at refinance',
        value: cashOut1A >= 0 ? money(cashOut1A) : v.bring(money(-cashOut1A)),
        tone: cashOut1A >= 0 ? 'pass' : 'fail',
        overlay: [`${money(netRefiProceeds)} net takeout − ${money(sellerPayoff)} seller payoff − ${money(refiClosing1A)} closing = ${cashOut1A >= 0 ? money(cashOut1A) : v.bring(money(-cashOut1A))}.`],
      },
    ],
  };

  const plan1B = {
    key: '1b',
    badge: 'Plan 1B · Alternative',
    title: 'Plan 1B: Bridge (lender) loan',
    commitment: num(bridgePkg.commitment, 0),
    actualAdvanced: num(bridgePkg.actualAdvancedPrincipal, 0),
    ratePct: num(bridgePkg.ratePct, 0),
    pointsPct: num(bridgePkg.pointsPct, 0),
    bridgeFees,
    paidInterest: num(bridgePkg.paidInterest, 0),
    deferredInterest: num(bridgePkg.deferredInterest, 0),
    totalInterest: num(bridgePkg.totalHoldInterest, 0),
    buyerCashIn: buyerCashIn1B,
    bridgePayoff,
    cashOutAtRefi: cashOut1B,
    lines: [
      {
        label: 'Total bridge loan',
        value: `${money(bridgePkg.commitment)} (${bridgePkg.ltcPct}% LTC)`,
        overlay: [`Purchase ${money(purchaseOriginal)} + repairs ${money(plannedRepairs + contingencyTotal)} + lender fees rolled in. Actual advanced principal at $0 contingency drawn: ${money(bridgePkg.actualAdvancedPrincipal)}.`],
      },
      {
        label: 'Rate & terms',
        value: `${bridgePkg.ratePct}% IO · ${bridgePkg.pointsPct} pts`,
        overlay: [`${bridgePkg.ratePct}% IO (${bridgePkg.rehabMode === 'draws_dutch' ? 'Dutch' : 'non-Dutch'}), ${bridgePkg.pointsPct} pts origination (${money(bridgePkg.points)}), ${money(bridgePkg.processing)} processing.`],
      },
      {
        label: 'Hold interest (draws)',
        value: moneyCents(bridgePkg.totalHoldInterest),
        overlay: [`${moneyCents(bridgePkg.deferredInterest)} deferred (${bridgePkg.deferredMonths} mo) + ${moneyCents(bridgePkg.paidInterest)} paid during hold.`],
      },
      {
        label: 'Closing, processing & points',
        value: money(bridgeFees),
        overlay: [`${money(bridgePkg.closing)} closing + ${money(bridgePkg.processing)} processing + ${money(bridgePkg.points)} points = ${money(bridgeFees)}.`],
      },
      {
        label: v.cashIn,
        value: `${money(bridgePkg.downPayment)} down + hold int.`,
        overlay: [`Down payment ${money(bridgePkg.downPayment)} + hold interest paid ${moneyCents(bridgePkg.paidInterest)}.`],
      },
      {
        label: 'Bridge payoff at refinance',
        value: moneyCents(bridgePayoff),
        overlay: [`${moneyCents(bridgePkg.actualAdvancedPrincipal)} advanced + ${moneyCents(bridgePkg.deferredInterest)} deferred interest = ${moneyCents(bridgePayoff)}.`],
      },
      {
        label: 'Cash out at refinance',
        value: cashOut1B >= 0 ? money(cashOut1B) : v.bring(money(-cashOut1B)),
        tone: cashOut1B >= 0 ? 'pass' : 'fail',
        overlay: [`At the same ${refiLtv}% LTV (${money(netRefiProceeds)} net takeout) − ${moneyCents(bridgePayoff)} bridge payoff = ${cashOut1B >= 0 ? money(cashOut1B) : v.bring(money(-cashOut1B))}.`],
      },
    ],
  };

  return {
    role,
    v,
    horizonMonths: num(rf?.month ?? guide?.refi?.month, 12),
    refiLtv,
    refiLoan,
    refiFees,
    netRefiProceeds,
    noiMo,
    rentMo,
    waterBillBackMo,
    laundryNetMo,
    runningMo,
    refiPayment,
    afterLeft,
    refiRate: num(commonBase.refiRate, LENDER_DEFAULTS.refiRate),
    refiYears: num(commonBase.refiYears, 30),
    refiDscr: num(commonBase.refiDscr, LENDER_DEFAULTS.refiDscr),
    refiLimitedBy: rf?.limitedBy || o.refiLimitedBy || 'LTV',
    plan1A,
    plan1B,
    advantageRefiCash: cashOut1A - cashOut1B,
  };
}
