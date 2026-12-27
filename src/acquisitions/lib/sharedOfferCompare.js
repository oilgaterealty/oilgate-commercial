import { BASE_DEFAULTS, evaluate, money, operating, pmt } from './dealmath.js';
import { buildDealSnapshot, resolveHoldMonths, simulateSellerNoteHold } from './dealSnapshot.js';
import { LENDER_DEFAULTS, moneyCents } from './lenderModel.js';
import { resolveCanonicalLaundry, resolveCanonicalOpex } from './opex.js';
import { voiceForRole } from './voice.js';
import { resolveRealtorFee } from './realtorFee.js';

const num = (v, d = 0) => (v !== undefined && v !== null && v !== '' && Number.isFinite(+v) ? +v : d);

// Public/shared-safe like-for-like 1A (Bridge loan) vs 1B (Seller financing) builder
// for Reviewer, Realtor, and Lender views. Never imports owner-only dealplan.js.
export function buildSharedPlanCompare({
  deal = null,
  base = {},
  plan = null,
  offer = null,
  bridgeOffer = null,
  guide = null,
  comps = [],
  contingencyUsed = 0,
  holdMonths = null,
  touched = false,
  role = 'reviewer',
} = {}) {
  const v = voiceForRole(role);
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
  const activeMgmt = opex?.mgmtFeePct ?? null;
  const guideMgmt = guide?.opex?.mgmtFeePct ?? null;
  const mgmtChanged = activeMgmt !== guideMgmt;

  const wrapInputs = offer?.inputs || {};
  const ev = evaluate('wrap', wrapInputs, commonBase, { comps });
  const o = ev.operating || operating(commonBase);
  const noiMo = (o.noi || 0) / 12;
  const rentMo = o.rentMo || 0;
  const waterBillBackMo = o.opexCalc?.waterBillBackMonthly || 0;
  const laundryNetMo = o.opexCalc?.laundryNetMonthly || 0;
  const runningMo = o.costsMo || 0;

  const posVal = (...vals) => { for (const val of vals) { const n = num(val, 0); if (n > 0) return n; } return 0; };
  const purchaseOriginal = posVal(commonBase.purchasePrice, wrapInputs.note, wrapInputs.price, 275000);
  const purchaseRate = Math.max(0, num(wrapInputs.rate, 6.5));
  const purchaseAmortYears = Math.max(0, num(wrapInputs.amortYears, 25));
  const renoFromSeller = wrapInputs.renoFromSeller !== false;
  const renoRate = Math.max(0, num(wrapInputs.renoRate, 8));
  const guideMonth = guide?.refi?.month ?? guide?.holdSchedule?.defaultHoldMonths ?? null;
  const holdChanged = guideMonth !== null && resolvedHoldMonths !== Math.round(num(guideMonth, 12));
  const rf = !touched && !holdChanged && !mgmtChanged && guide?.refi ? guide.refi : null;

  const lastRow = guide && Array.isArray(guide.rows) && guide.rows.length
    ? guide.rows[guide.rows.length - 1]
    : null;
  const notePay = rf && lastRow ? +(lastRow.notePaid ?? 0) : (purchaseAmortYears > 0 ? pmt(purchaseRate, purchaseAmortYears, purchaseOriginal) : (purchaseOriginal * purchaseRate) / 1200);
  const plannedRepairs = Math.max(0, num(guide?.costSummary?.planned ?? (num(commonBase.rehab, 80000) - num(commonBase.contingency, 20000)), 80000));
  const contingencyTotal = Math.max(0, num(guide?.costSummary?.contingency ?? commonBase.contingency, 20000));
  const closingSeller = Math.max(0, num(rf?.closing ?? wrapInputs.closing, 5000));
  const closingInLoan = Math.max(0, num(rf?.closingInLoan, renoFromSeller ? closingSeller : 0));
  const contUsed = Math.max(0, Math.min(contingencyTotal, num(contingencyUsed, 0)));

  const sim1A = (!rf || contUsed > 0)
    ? simulateSellerNoteHold({ base: commonBase, plan, offer, guide, holdMonths: resolvedHoldMonths, contingencyUsed: contUsed })
    : null;

  const renoPrincipal = rf && contUsed === 0
    ? +(rf.renoNotePrincipal ?? (plannedRepairs + closingInLoan))
    : (sim1A ? sim1A.renoPrincipal : (plannedRepairs + contUsed + closingInLoan));
  const renoPay = rf && lastRow && contUsed === 0
    ? +(lastRow.renoPaid ?? 0)
    : (renoFromSeller ? (renoPrincipal * (renoRate / 100)) / 12 : 0);
  const bothNotePayments = notePay + renoPay;
  const fullLeft = noiMo - bothNotePayments;

  const arv = num(rf?.estimatedValue ?? o.b?.value, 0);
  const refiLtv = num(rf?.ltvPct ?? commonBase.refiLtv, LENDER_DEFAULTS.refiLtv);
  const refiLoan = num(rf?.loan ?? o.refiLoan, 0);
  const refiLtvShown = arv > 0 ? Math.round((refiLoan / arv) * 100) : Math.round(refiLtv);
  const refiFees = Math.max(0, num(commonBase.refiFeesFlat, LENDER_DEFAULTS.refiFeesFlat));
  const refiReserve = Math.max(0, num(rf?.reserve ?? commonBase.refiReserve, 0));
  const netRefiProceeds = num(rf?.inHand ?? o.refiNet, refiLoan - refiFees - refiReserve);
  const refiPayment = num(rf?.monthlyPayment ?? o.refiPayment, 0);
  const afterLeft = noiMo - refiPayment;

  const purchasePayoff = rf
    ? num(rf.sellerNotePrincipal, purchaseOriginal)
    : (sim1A ? sim1A.remainingPrincipal : purchaseOriginal);
  const deferredBills = rf ? num(rf.sellerCarriedBills, 0) : (sim1A ? sim1A.deferredTotal : 0);
  const sellerPayoff = rf && contUsed === 0
    ? num(rf.sellerTotalPayoff ?? rf.sellerPayoff, purchasePayoff + (renoFromSeller ? renoPrincipal : 0) + deferredBills)
    : (sim1A ? sim1A.sellerPayoff : (purchasePayoff + (renoFromSeller ? renoPrincipal : 0) + deferredBills));

  const refiClosing1A = rf ? num(rf.closing, 0) : (sim1A ? sim1A.refiClosing : 0);
  const realtorFee = resolveRealtorFee(commonBase, purchaseOriginal);
  const buyerCashIn1A = (renoFromSeller ? 0 : (num(wrapInputs.buyerCash, 0) + plannedRepairs + closingSeller)) + realtorFee.closing;
  // Recompute from payoff components: saved guides may predate buyer fee handling.
  const cashOut1A = netRefiProceeds - sellerPayoff - refiClosing1A - realtorFee.refi;

  const resolvedBridgeOffer = bridgeOffer || (offer && offer.structure && offer.structure !== 'wrap' ? offer : null);
  const snapshot = buildDealSnapshot({
    deal,
    base: commonBase,
    plan,
    offer,
    bridgeOffer: resolvedBridgeOffer,
    guide,
    comps,
    contingencyUsed: contUsed,
    holdMonths: resolvedHoldMonths,
    role,
  });
  const bridgePkg = snapshot.bridgePkg;

  const bridgePayoff = num(bridgePkg.bridgePayoff, 0);
  const cashOut1B = netRefiProceeds - bridgePayoff - realtorFee.refi;
  const bridgeFees = num(bridgePkg.closing, 0) + num(bridgePkg.processing, 0) + num(bridgePkg.points, 0) + num(bridgePkg.drawFeesTotal, 0);
  const buyerCashIn1B = num(bridgePkg.downPayment, 0) + num(bridgePkg.paidInterest, 0) + realtorFee.closing;

  const breakEven1A = guide?.sellerCoveredAt !== undefined && guide?.sellerCoveredAt !== null
    ? `${guide.sellerCoveredAt} units rented`
    : (ev.breakEvenUnits ? `${ev.breakEvenUnits} units rented` : 'Once stabilized');

  const scheduleText = purchaseAmortYears > 0 ? `${purchaseRate}% · ${purchaseAmortYears}-year schedule` : `${purchaseRate}% IO`;
  const refiLoanValue = `${money(refiLoan)} (${refiLtvShown}% of ${money(arv)}) at month ${resolvedHoldMonths}, P&I ${money(refiPayment)}/mo`;
  const refiLoanOverlay = [
    `Refinance loan: ${money(refiLoan)} (${refiLtvShown}% of ${money(arv)} ARV) at month ${resolvedHoldMonths}, P&I ${money(refiPayment)}/mo.`,
  ];

  const sellerPlan = {
    key: '1b',
    kind: 'seller',
    badge: 'Plan 1B · Alternative',
    title: 'Plan 1B: Seller financing',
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
        label: 'Refinance loan',
        value: refiLoanValue,
        overlay: refiLoanOverlay,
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
        overlay: [`${money(netRefiProceeds)} net takeout − ${money(sellerPayoff)} seller payoff${refiClosing1A > 0 ? ` − ${money(refiClosing1A)} closing` : ''} − ${money(realtorFee.refi)} buyer agent fee = ${cashOut1A >= 0 ? money(cashOut1A) : v.bring(money(-cashOut1A))}.`],
      },
    ],
  };

  const bridgePlan = {
    key: '1a',
    kind: 'bridge',
    badge: 'Plan 1A · Lead',
    title: 'Plan 1A: Bridge (lender) loan',
    purchaseOriginal,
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
        label: `Bridge interest, ${resolvedHoldMonths} months`,
        value: `${money(bridgePkg.totalHoldInterest)} total · ${money(bridgePkg.paidInterest)} paid monthly · ${money(bridgePkg.deferredInterest)} added to payoff`,
        overlay: [`${moneyCents(bridgePkg.deferredInterest)} deferred (${bridgePkg.deferredMonths} mo) added to payoff + ${moneyCents(bridgePkg.paidInterest)} paid monthly during ${resolvedHoldMonths}-month hold = ${moneyCents(bridgePkg.totalHoldInterest)} total.`],
      },
      {
        label: 'Closing, processing & points',
        value: money(bridgeFees),
        overlay: [`${money(bridgePkg.closing)} closing + ${money(bridgePkg.processing)} processing + ${money(bridgePkg.points)} points${bridgePkg.drawFeesTotal > 0 ? ` + ${money(bridgePkg.drawFeesTotal)} draw fees` : ''} = ${money(bridgeFees)}.`],
      },
      {
        label: v.cashIn,
        value: `${money(bridgePkg.downPayment)} down + hold int.`,
        overlay: [`Down payment ${money(bridgePkg.downPayment)} + hold interest paid ${moneyCents(bridgePkg.paidInterest)}.`],
      },
      {
        label: 'Refinance loan',
        value: refiLoanValue,
        overlay: refiLoanOverlay,
      },
      {
        label: 'Bridge payoff at refinance',
        value: moneyCents(bridgePayoff),
        overlay: [`${moneyCents(bridgePkg.actualAdvancedPrincipal)} advanced + ${moneyCents(bridgePkg.deferredInterest)} added to payoff${bridgePkg.drawFeesTotal > 0 ? ` + ${moneyCents(bridgePkg.drawFeesTotal)} draw fees` : ''} = ${moneyCents(bridgePayoff)}.`],
      },
      {
        label: 'Cash out at refinance',
        value: cashOut1B >= 0 ? money(cashOut1B) : v.bring(money(-cashOut1B)),
        tone: cashOut1B >= 0 ? 'pass' : 'fail',
        overlay: [`At the same ${refiLtv}% LTV (${money(netRefiProceeds)} net takeout) − ${moneyCents(bridgePayoff)} bridge payoff − ${money(realtorFee.refi)} buyer agent fee = ${cashOut1B >= 0 ? money(cashOut1B) : v.bring(money(-cashOut1B))}.`],
      },
    ],
  };

  return {
    role,
    v,
    horizonMonths: resolvedHoldMonths,
    arv,
    refiLtv,
    refiLtvShown,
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
    plan1A: bridgePlan,
    plan1B: sellerPlan,
    bridgePlan,
    sellerPlan,
    snapshot,
    advantageRefiCash: cashOut1B - cashOut1A,
  };
}
