// Buyer-side transaction cost. Never import from seller entrypoints or recurring NOI math.
export const DEFAULT_TRACKING_SINCE = '2026-04-01';

export function computeOffMarketMonths(trackingSince = DEFAULT_TRACKING_SINCE, now = new Date()) {
  const raw = typeof trackingSince === 'string' && /^\d{4}-\d{2}/.test(trackingSince.trim()) ? trackingSince.trim() : DEFAULT_TRACKING_SINCE;
  const [startYear, startMonth] = raw.slice(0, 7).split('-').map((n) => parseInt(n, 10));
  const refDate = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date(now);
  let curYear = refDate.getUTCFullYear();
  let curMonth = refDate.getUTCMonth() + 1;
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Phoenix', year: 'numeric', month: 'numeric' }).formatToParts(refDate);
    curYear = parseInt(parts.find((p) => p.type === 'year')?.value || curYear, 10);
    curMonth = parseInt(parts.find((p) => p.type === 'month')?.value || curMonth, 10);
  } catch {}
  return Math.max(1, (curYear - startYear) * 12 + (curMonth - startMonth) + 1);
}

export function resolveRealtorFee(base = {}, purchasePrice = 0) {
  base ||= {};
  const price = Math.max(0, Number.isFinite(+base.purchasePrice) ? +base.purchasePrice : (+purchasePrice || 0));
  const standard = Math.round(price * 0.03);
  const atClosing = base.realtorFeeTiming === 'closing';
  const amount = atClosing ? standard : Math.max(0, Number.isFinite(+base.realtorFeeAmount) && base.realtorFeeAmount !== null && base.realtorFeeAmount !== '' ? +base.realtorFeeAmount : 10000);
  return { amount, standard, purchasePrice: price, timing: atClosing ? 'closing' : 'refi', closing: atClosing ? amount : 0, refi: atClosing ? 0 : amount };
}

export function resolveRealtorLeaseUp(base = {}, units = undefined) {
  base ||= {};
  const rent = Math.max(0, Number.isFinite(+base.rent) && base.rent != null && base.rent !== '' ? +base.rent : 1000);
  const rawUnits = units !== undefined && units !== null && units !== ''
    ? units
    : (base.units !== undefined && base.units !== null && base.units !== '' ? base.units : 10);
  const unitCount = Math.max(0, Number.isFinite(+rawUnits) ? Math.floor(+rawUnits) : 10);
  const standardPerUnit = Math.round(rent * 0.5);
  const moveIn = Math.round(standardPerUnit / 2);
  const thirdMonth = standardPerUnit - moveIn;
  const bonusPerUnit = standardPerUnit + 100;
  const standardMax = standardPerUnit * unitCount;
  const bonusMax = bonusPerUnit * unitCount;
  const refiAmount = resolveRealtorFee({ ...base, realtorFeeTiming: 'refi' }).amount;
  return { units: unitCount, standardPerUnit, moveIn, thirdMonth, bonusPerUnit, standardMax, bonusMax, combinedMax: refiAmount + bonusMax };
}
