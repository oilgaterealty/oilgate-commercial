// Buyer-side transaction cost. Never import from seller entrypoints or recurring NOI math.
export function resolveRealtorFee(base = {}, purchasePrice = 0) {
  base ||= {};
  const price = Math.max(0, Number.isFinite(+base.purchasePrice) ? +base.purchasePrice : (+purchasePrice || 0));
  const standard = Math.round(price * 0.03);
  const atClosing = base.realtorFeeTiming === 'closing';
  const amount = atClosing ? standard : Math.max(0, Number.isFinite(+base.realtorFeeAmount) && base.realtorFeeAmount !== null && base.realtorFeeAmount !== '' ? +base.realtorFeeAmount : 10000);
  return { amount, standard, purchasePrice: price, timing: atClosing ? 'closing' : 'refi', closing: atClosing ? amount : 0, refi: atClosing ? 0 : amount };
}
