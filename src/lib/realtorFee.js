// Buyer-side transaction cost. Never import from seller entrypoints or recurring NOI math.
export function resolveRealtorFee(base = {}, purchasePrice = 0) {
  base ||= {};
  const price = Math.max(0, Number.isFinite(+base.purchasePrice) ? +base.purchasePrice : (+purchasePrice || 0));
  const standard = Math.round(price * 0.03);
  const atClosing = base.realtorFeeTiming === 'closing';
  const amount = atClosing ? standard : Math.max(0, Number.isFinite(+base.realtorFeeAmount) && base.realtorFeeAmount !== null && base.realtorFeeAmount !== '' ? +base.realtorFeeAmount : 10000);
  return { amount, standard, purchasePrice: price, timing: atClosing ? 'closing' : 'refi', closing: atClosing ? amount : 0, refi: atClosing ? 0 : amount };
}

// Optional one-time leasing compensation; never part of recurring underwriting.
export function resolveRealtorLeaseUp(base = {}, units = 10) {
  base ||= {};
  const rent = Math.max(0, Number.isFinite(+base.rent) && base.rent != null && base.rent !== '' ? +base.rent : 1000);
  const unitCount = Math.min(10, Math.max(0, Number.isFinite(+units) ? Math.floor(+units) : 10));
  const standardPerUnit = Math.round(rent * 0.5);
  const moveIn = Math.round(standardPerUnit / 2);
  const thirdMonth = standardPerUnit - moveIn;
  const bonusPerUnit = standardPerUnit + 100;
  const standardMax = standardPerUnit * unitCount;
  const bonusMax = bonusPerUnit * unitCount;
  const refiAmount = resolveRealtorFee({ ...base, realtorFeeTiming: 'refi' }).amount;
  return { units: unitCount, standardPerUnit, moveIn, thirdMonth, bonusPerUnit, standardMax, bonusMax, combinedMax: refiAmount + bonusMax };
}
