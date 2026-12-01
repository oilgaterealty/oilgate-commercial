import { money } from './dealmath.js';
import { normalizePlan, refi, simulateSellerNoteLedger } from './dealplan.js';
import { buildDealSnapshot, resolveHoldMonths } from './dealSnapshot.js';
import { buildLenderPackage, moneyCents } from './lenderModel.js';
import { resolveCanonicalLaundry, resolveCanonicalOpex } from './opex.js';
import { resolveRealtorFee } from './realtorFee.js';

const num = (v, d = 0) => (v !== undefined && v !== null && v !== '' && Number.isFinite(+v) ? +v : d);
const signed = (v) => (v >= 0 ? `+${money(v)}` : money(v));
const signedCents = (v) => (v >= 0 ? `+${moneyCents(v)}` : moneyCents(v));

// Like-for-like 1A (Bridge loan) vs 1B (Seller financing) comparison over the hold through refinance.
// Enforces one common LTV, one common contingency-used amount, one canonical operating NOI ledger,
// and draw-based bridge interest. Never compares mismatched LTVs.
export function compareSellerVsBridge({
  deal = null,
  base = {},
  plan = {},
  offer = null,
  guide = null,
  comps = [],
  contingencyUsed = 0,
} = {}) {
  const planNorm = normalizePlan(plan);
  const opex = resolveCanonicalOpex(base, planNorm, guide);
  const laundry = resolveCanonicalLaundry(base, planNorm, guide);
  const commonBase = {
    ...base,
    ...(opex ? { opex } : {}),
    ...(laundry ? { laundry } : {}),
  };

  const horizonMonths = resolveHoldMonths({ base: commonBase, plan: planNorm, guide });
  const sellerRefi = refi({ ...commonBase, holdMonths: horizonMonths }, planNorm, offer || {});
  const commonTakeout = sellerRefi.takeout;
  const refiLtv = sellerRefi.ltvPct;
  const netRefiProceeds = sellerRefi.inHand;
  const refiLoan = sellerRefi.loan;
  const refiPaymentMo = commonTakeout?.paymentMonthly ?? 0;
  const arv = sellerRefi.estimatedValue ?? 0;
  const refiLtvShown = arv > 0 ? Math.round((refiLoan / arv) * 100) : Math.round(refiLtv);
  const refiFees = (sellerRefi.feesFlat || 0) + (sellerRefi.feesPctAmt || 0);
  const contingencyTotal = Math.max(0, planNorm.contingency);
  const realtorFee = resolveRealtorFee(commonBase, offer?.inputs?.note);

  const evaluateCase = (rawContUsed) => {
    const usedCont = Math.max(0, Math.min(contingencyTotal, num(rawContUsed, 0)));
    const undrawnCont = Math.max(0, contingencyTotal - usedCont);
    const ledger = simulateSellerNoteLedger(commonBase, planNorm, offer || {}, { contingencyUsed: usedCont, months: horizonMonths });
    const bridgePkg = buildLenderPackage({
      deal,
      plan: planNorm,
      base: { ...commonBase, bridgeTermMonths: horizonMonths },
      offer,
      guide,
      lens: 'bridge',
      contingencyUsed: usedCont,
    });

    const renoFromSeller = offer?.inputs?.renoFromSeller !== false;
    const sellerClosing = Math.max(0, num(sellerRefi.closingInLoan, 0) + num(sellerRefi.closing, 0));
    const buyerFundedRepairs = renoFromSeller ? 0 : Math.max(0, num(bridgePkg.drawnRepairAmount, 0));
    const buyerUpfrontClosing = renoFromSeller ? 0 : Math.max(0, num(sellerRefi.closingInLoan, 0));
    const sellerPurchasePayoff = ledger.remainingPrincipal + ledger.bills + ledger.purchaseNote + ledger.renoNote;
    const sellerRenoPayoff = ledger.renoPrincipal;
    const sellerPayoff = sellerPurchasePayoff + sellerRenoPayoff;
    const sellerTotalInterest = ledger.totalInterestAccrued + ledger.totalRenoInterestAccrued;
    const sellerHoldCash = ledger.netOwnerCash - buyerFundedRepairs - buyerUpfrontClosing - realtorFee.closing;
    const sellerRefiCash = netRefiProceeds - sellerPayoff - num(sellerRefi.closing, 0) - realtorFee.refi;
    const sellerTotalCash = sellerHoldCash + sellerRefiCash;

    const noiTotal = ledger.totalNoi;
    const expensesTotal = ledger.totalOperatingExpenses;
    const bridgeHoldCash = noiTotal - bridgePkg.paidInterest - bridgePkg.downPayment - realtorFee.closing;
    const bridgePayoff = bridgePkg.bridgePayoff;
    const bridgeRefiCash = netRefiProceeds - bridgePayoff - realtorFee.refi;
    const bridgeTotalCash = bridgeHoldCash + bridgeRefiCash;
    const bridgeAcquisitionFees = bridgePkg.closing + bridgePkg.processing + bridgePkg.points + bridgePkg.drawFeesTotal;
    const bridgeCommitmentRefiCash = netRefiProceeds - bridgePkg.fullCommitmentPayoff - realtorFee.refi;

    const advantageTotalCash = sellerTotalCash - bridgeTotalCash;
    const interestSaved = bridgePkg.totalHoldInterest - sellerTotalInterest;
    const feeSaved = bridgeAcquisitionFees - sellerClosing;
    const holdCashDiff = sellerHoldCash - bridgeHoldCash;
    const refiCashDiff = sellerRefiCash - bridgeRefiCash;
    const commitmentRefiGap = sellerRefiCash - bridgeCommitmentRefiCash;

    const monthEndInterestDelta = bridgePkg.monthEndTotalInterest - bridgePkg.totalHoldInterest;
    const monthEndAdvantageTotalCash = advantageTotalCash + monthEndInterestDelta;

    return {
      contingencyUsed: usedCont,
      undrawnContingency: undrawnCont,
      refiLtv,
      refiLoan,
      refiFees,
      netRefiProceeds,
      noiTotal,
      expensesTotal,
      seller: {
        refiLtv,
        holdCash: sellerHoldCash,
        refiCash: sellerRefiCash,
        totalCash: sellerTotalCash,
        payoff: sellerPayoff,
        remainingPurchasePrincipal: ledger.remainingPrincipal,
        renoPrincipal: sellerRenoPayoff,
        deferredTotal: ledger.total,
        deferredBills: ledger.bills,
        deferredPurchaseInterest: ledger.purchaseNote,
        deferredRenoInterest: ledger.renoNote,
        purchaseInterestAccrued: ledger.totalInterestAccrued,
        renoInterestAccrued: ledger.totalRenoInterestAccrued,
        totalInterest: sellerTotalInterest,
        acquisitionFees: sellerClosing,
        renoFromSeller,
        buyerFundedRepairs,
        buyerUpfrontClosing,
      },
      bridge: {
        refiLtv: bridgePkg.refiCheck?.refiLtv ?? refiLtv,
        commitment: bridgePkg.commitment,
        actualAdvancedPrincipal: bridgePkg.actualAdvancedPrincipal,
        undrawnCommitment: bridgePkg.undrawnCommitment,
        downPayment: bridgePkg.downPayment,
        points: bridgePkg.points,
        processing: bridgePkg.processing,
        closing: bridgePkg.closing,
        drawFeesTotal: bridgePkg.drawFeesTotal,
        acquisitionFees: bridgeAcquisitionFees,
        deferredInterest: bridgePkg.deferredInterest,
        paidInterest: bridgePkg.paidInterest,
        totalInterest: bridgePkg.totalHoldInterest,
        monthEndDeferredInterest: bridgePkg.monthEndDeferredInterest,
        monthEndTotalInterest: bridgePkg.monthEndTotalInterest,
        payoff: bridgePayoff,
        fullCommitmentPayoff: bridgePkg.fullCommitmentPayoff,
        holdCash: bridgeHoldCash,
        refiCash: bridgeRefiCash,
        commitmentRefiCash: bridgeCommitmentRefiCash,
        totalCash: bridgeTotalCash,
        timingBasis: bridgePkg.timingBasis,
      },
      diff: {
        advantageTotalCash,
        interestSaved,
        feeSaved,
        holdCashDiff,
        refiCashDiff,
        commitmentRefiGap,
        monthEndAdvantageTotalCash,
      },
    };
  };

  const unusedCase = evaluateCase(0);
  const allUsedCase = contingencyTotal > 0 ? evaluateCase(contingencyTotal) : unusedCase;
  const requestedUsed = Math.max(0, Math.min(contingencyTotal, num(contingencyUsed, 0)));
  const selected = requestedUsed === 0
    ? unusedCase
    : requestedUsed === contingencyTotal
      ? allUsedCase
      : evaluateCase(requestedUsed);

  const contLabel = selected.contingencyUsed > 0
    ? `Contingency used (${money(selected.contingencyUsed)} spent in both)`
    : `Contingency unused ($0 spent in both; ${money(contingencyTotal)} undrawn)`;

  const overlays = {
    advantage: [
      `Like-for-like ${horizonMonths}-month comparison at ${refiLtv}% LTV (${money(refiLoan)} takeout, ${money(netRefiProceeds)} net after ${money(refiFees)} refi fees).`,
      contLabel,
      `Shared canonical ${horizonMonths}-month NOI: ${moneyCents(selected.noiTotal)} (expenses ${moneyCents(selected.expensesTotal)}).`,
      `Interest saved (1B Seller vs 1A Bridge): ${signedCents(selected.diff.interestSaved)} (${moneyCents(selected.bridge.totalInterest)} bridge − ${moneyCents(selected.seller.totalInterest)} seller).`,
      `Acquisition fee savings: ${signedCents(selected.diff.feeSaved)} (${moneyCents(selected.bridge.acquisitionFees)} bridge closing/processing/points − ${moneyCents(selected.seller.acquisitionFees)} seller closing).`,
      `Cash check: ${signedCents(selected.diff.holdCashDiff)} hold cash + ${signedCents(selected.diff.refiCashDiff)} equal-spend refi cash = ${signedCents(selected.diff.advantageTotalCash)}.`,
      `Bridge draw timing sensitivity (month-end draws): ${signedCents(selected.diff.monthEndAdvantageTotalCash)}.`,
      contingencyTotal > 0
        ? `Contingency scenarios: ${signedCents(unusedCase.diff.advantageTotalCash)} unused · ${signedCents(allUsedCase.diff.advantageTotalCash)} all used.`
        : null,
    ].filter(Boolean),
    seller: [
      `1B Seller financing · ${refiLtv}% LTV · ${contLabel}`,
      `${horizonMonths}-month owner cash during hold: ${moneyCents(selected.seller.holdCash)}${!selected.seller.renoFromSeller ? ` (after ${moneyCents(selected.seller.buyerFundedRepairs)} buyer-funded repairs + ${moneyCents(selected.seller.buyerUpfrontClosing)} closing)` : ''}`,
      `Cash out at refinance: ${moneyCents(selected.seller.refiCash)} (${moneyCents(netRefiProceeds)} net − ${moneyCents(selected.seller.payoff)} payoff)`,
      `Payoff breakdown: ${moneyCents(selected.seller.remainingPurchasePrincipal)} purchase balance + ${moneyCents(selected.seller.renoPrincipal)} reno note + ${moneyCents(selected.seller.deferredTotal)} deferred (${moneyCents(selected.seller.deferredBills)} bills, ${moneyCents(selected.seller.deferredPurchaseInterest)} purchase int, ${moneyCents(selected.seller.deferredRenoInterest)} reno int).`,
      `${horizonMonths}-month interest accrued: ${moneyCents(selected.seller.totalInterest)} (${moneyCents(selected.seller.purchaseInterestAccrued)} purchase + ${moneyCents(selected.seller.renoInterestAccrued)} reno).`,
      `Total ${horizonMonths}-month cash (hold + refi): ${moneyCents(selected.seller.totalCash)}.`,
    ],
    bridge: [
      `1A Bridge loan · ${refiLtv}% LTV · ${contLabel}`,
      `Commitment: ${moneyCents(selected.bridge.commitment)} · Actual advanced principal: ${moneyCents(selected.bridge.actualAdvancedPrincipal)} (${moneyCents(selected.bridge.undrawnCommitment)} undrawn contingency excluded from payoff).`,
      `Draw-based interest (${selected.bridge.timingBasis === 'beginning_of_month' ? 'beginning-of-month draws' : 'initial balance'}): ${moneyCents(selected.bridge.totalInterest)} total (${moneyCents(selected.bridge.deferredInterest)} deferred + ${moneyCents(selected.bridge.paidInterest)} paid during hold; month-end timing ${moneyCents(selected.bridge.monthEndTotalInterest)}).`,
      `Acquisition fees: ${moneyCents(selected.bridge.acquisitionFees)} (${moneyCents(selected.bridge.closing)} closing + ${moneyCents(selected.bridge.processing)} processing + ${moneyCents(selected.bridge.points)} points on full commitment).`,
      `${horizonMonths}-month hold cash (NOI − paid interest − down): ${moneyCents(selected.bridge.holdCash)}.`,
      `Cash out at refinance (actual draws): ${moneyCents(selected.bridge.refiCash)} (${moneyCents(netRefiProceeds)} net − ${moneyCents(selected.bridge.payoff)} payoff).`,
      `Total ${horizonMonths}-month cash (hold + refi): ${moneyCents(selected.bridge.totalCash)}.`,
    ],
    refiGap: [
      `At the same ${refiLtv}% LTV (${money(netRefiProceeds)} net refi proceeds):`,
      `1A Bridge refi cash (equal-spend ${moneyCents(selected.bridge.actualAdvancedPrincipal)} draws payoff ${moneyCents(selected.bridge.payoff)}): ${moneyCents(selected.bridge.refiCash)}.`,
      `1A Bridge refi cash (full ${moneyCents(selected.bridge.commitment)} commitment payoff ${moneyCents(selected.bridge.fullCommitmentPayoff)}): ${moneyCents(selected.bridge.commitmentRefiCash)} → gap ${signedCents(selected.diff.commitmentRefiGap)}.`,
      `1B Seller refi cash: ${moneyCents(selected.seller.refiCash)} → refi-only diff ${signedCents(selected.diff.refiCashDiff)}.`,
      'Refi cash alone omits hold-period cash flow and never compares different LTVs (such as 80% vs 75%).',
    ],
  };

  const snapshot = buildDealSnapshot({
    deal,
    base: commonBase,
    plan: planNorm,
    offer,
    guide,
    comps,
    contingencyUsed: requestedUsed,
    holdMonths: horizonMonths,
    role: 'owner',
  });

  return {
    horizonMonths,
    refiLtv,
    refiLtvShown,
    arv,
    refiLoan,
    refiPaymentMo,
    refiFees,
    netRefiProceeds,
    takeoutValid: Boolean(commonTakeout?.valid),
    contingencyTotal,
    selected,
    unused: unusedCase,
    allUsed: allUsedCase,
    overlays,
    snapshot,
    signed,
    signedCents,
  };
}
