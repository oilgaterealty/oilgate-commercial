// Deal math. Pure functions, no network. Every default is labeled with where it came from.
import {
  DEFAULT_LAUNDRY,
  computeLaundry,
  computeOpex,
  hasOpex,
  normalizeLaundry,
  normalizeOpex,
  normalizeUpside,
  resolveCanonicalLaundry,
  resolveCanonicalOpex,
  resolveCanonicalUpside,
  resolveCapRate,
  resolveHoldMonths,
  syncOpexOverride,
} from './opex.js';
import { voiceForRole } from './voice.js';
export { voiceForRole, translateSellerCopy, translateBuyerCopy } from './voice.js';
export {
  DEFAULT_LAUNDRY,
  computeLaundry,
  computeOpex,
  hasOpex,
  normalizeLaundry,
  normalizeOpex,
  normalizeUpside,
  resolveCanonicalLaundry,
  resolveCanonicalOpex,
  resolveCanonicalUpside,
  resolveCapRate,
  resolveHoldMonths,
  syncOpexOverride,
};

// Building numbers shared by every offer. Each deal's real numbers live in its private database row,
// never in this (public) code. These blanks are only a starting template.
export const BASE_FIELDS = [
  ['rent', 'Rent per unit (base)', '$'],
  ['vacancyPct', 'Vacancy + collection loss', '%'],
  ['taxes', 'Taxes / yr', '$'],
  ['insurance', 'Insurance / yr', '$'],
  ['waterMo', 'Water and trash / mo', '$'],
  ['reservesPerUnit', 'Reserves per unit / yr', '$'],
  ['value', 'Value after repairs', '$'],
  ['rehab', 'Repair budget', '$'],
  ['refiRate', 'Refinance rate', '%'],
  ['refiYears', 'Refinance term (years)', 'n'],
  ['refiLtv', 'Most a bank lends, as % of value', '%'],
  ['refiDscr', 'How much rent must exceed the bank payment', 'x'],
  ['refiFeesPct', 'Refinance fees (% of loan)', '%'],
  ['refiFeesFlat', 'Refinance fees, flat', '$'],
  ['refiReserve', 'Cash the bank holds back at refinance', '$'],
];

// Facts about the building (from the rent roll, bills and seller records). Only the owner can change these.
// Everything else is an assumption anyone with access can try a what-if on.
// Rent is a what-if anyone on the team can try; only the owner's changes save.
export const KNOWN_BASE = ['taxes', 'insurance', 'waterMo', 'emptyUnitUtilMo'];

export const BASE_DEFAULTS = {
  units: 10, rent: 0, vacancyPct: 7,
  taxes: 0, insurance: 0, waterMo: 0, emptyUnitUtilMo: 0, utilities: 0, admin: 0, turns: 0,
  mgmtPct: 0, reservesPerUnit: 300, value: 0, rehab: 0,
  purchasePrice: 0, bridgeRepairs: 0, bridgeClosing: 0, bridgeProcessing: 1295, bridgePointsPct: 1, bridgeRate: 10,
  bridgeDeferredMonths: 2, bridgeTermMonths: 12, privateRate: 8, privateTermMonths: 12, privateMinParticipation: 20000,
  marketRentLow: 0, marketRentHigh: 0,
  refiRate: 7.5, refiYears: 30, refiLtv: 75, refiDscr: 1.25, refiFeesPct: 0, refiFeesFlat: 15000, refiReserve: 0,
};

export const STRUCTURES = {
  master_lease: {
    label: 'Lease now, buy later',
    fields: [
      ['payment', 'Monthly payment to the seller (once full)', '$'],
      ['optionPrice', 'Price we lock in to buy later', '$'],
      ['sellerAdvances', 'Seller’s upfront money, added to the price', '$'],
      ['creditPct', 'Share of each payment that counts toward the price', '%'],
      ['exerciseClosing', 'Closing costs when we buy', '$'],
      ['shortCarry', 'Short months paid by the repair loan ($)', '$'],
      ['buyerCash', 'Your cash in', '$'],
    ],
    defaults: { payment: 0, optionPrice: 0, sellerAdvances: 0, creditPct: 100, exerciseClosing: 0, shortCarry: 0, buyerCash: 0 },
  },
  wrap: {
    label: 'Seller financing',
    fields: [
      ['note', 'What we owe the seller (price + their upfront money)', '$'],
      ['rate', 'Interest rate we pay the seller', '%'],
      ['amortYears', 'Years to pay it down (0 = interest only)', 'n'],
      ['sellerLoanPayment', 'Seller’s own loan payment / mo (0 = unknown)', '$'],
      ['closing', 'Closing costs', '$'],
      ['buyerCash', 'Your cash in', '$'],
      ['billsFromRent', 'Bills paid from rent first; the rest is paid at refi', 'bool'],
      ['renoFromSeller', 'Seller funds the repairs as a second note', 'bool'],
      ['renoRate', 'Seller repair note rate (interest only, no points)', '%'],
    ],
    defaults: { note: 0, rate: 5, amortYears: 0, sellerLoanPayment: 0, closing: 0, shortCarry: 0, buyerCash: 0, billsFromRent: false, renoFromSeller: false, renoRate: 8 },
  },
  partnership: {
    label: 'Partner now, buy out later',
    fields: [
      ['buyout', 'Buyout price, paid by a refinance', '$'],
      ['sellerAdvances', 'Seller’s upfront money, paid back at buyout', '$'],
      ['stepUp', 'Monthly payment to the seller once full', '$'],
      ['monthsToBuyout', 'Months until we buy them out', 'n'],
      ['closing', 'Closing costs at buyout', '$'],
      ['buyerCash', 'Your cash in', '$'],
    ],
    defaults: { buyout: 0, sellerAdvances: 0, stepUp: 0, monthsToBuyout: 12, closing: 0, shortCarry: 0, buyerCash: 0 },
  },
  cash: {
    label: 'Straight sale with a bank loan',
    fields: [
      ['price', 'Price', '$'],
      ['downPct', 'Down payment', '%'],
      ['rate', 'Loan rate', '%'],
      ['years', 'Loan term (years)', 'n'],
      ['closingPct', 'Closing costs (% of price)', '%'],
    ],
    defaults: { price: 0, downPct: 25, rate: 7.5, years: 30, closingPct: 2 },
  },
  seller_rehab: {
    label: 'Seller funds part of the rehab, buyout at refi',
    fields: [
      ['sellerFund', 'Seller’s rehab money', '$'],
      ['fillTarget', 'Units filled before you share in the rent', 'n'],
      ['buyerSplitPct', 'Your share of what’s left after that', '%'],
      ['refiMonth', 'Months to the refinance', 'n'],
      ['closing', 'Closing costs at the refinance', '$'],
      ['buyerCash', 'Your cash in', '$'],
      ['addFundToBuyout', 'Add his rehab money to the buyout', 'bool'],
    ],
    defaults: { sellerFund: 0, fillTarget: 7, buyerSplitPct: 50, refiMonth: 12, closing: 0, shortCarry: 0, buyerCash: 0, addFundToBuyout: false },
  },
};

const num = (v, d = 0) => (Number.isFinite(+v) && v !== '' && v !== null ? +v : d);

export const NUMERIC_BOUNDS = {
  rent: { min: 0, max: 100000, positive: false, fallback: 0, label: 'Base rent ($)' },
  vacancyPct: { min: 0, max: 100, positive: false, fallback: BASE_DEFAULTS.vacancyPct, label: 'Vacancy (%)' },
  mgmtPct: { min: 0, max: 100, positive: false, fallback: BASE_DEFAULTS.mgmtPct, label: 'Management (%)' },
  mgmtFeePct: { min: 0, max: 15, positive: false, fallback: 0, label: 'Management (%)' },
  holdMonths: { min: 6, max: 18, positive: true, fallback: 12, label: 'Hold months' },
  repairsMaintPct: { min: 0, max: 100, positive: false, fallback: 0, label: 'Repairs & maintenance (%)' },
  valueCapRate: { min: 0.1, max: 30, positive: true, fallback: 9, label: 'Value cap rate (%)' },
  refiRate: { min: 0, max: 30, positive: false, fallback: BASE_DEFAULTS.refiRate, label: 'Refinance rate (%)' },
  refiYears: { min: 1, max: 50, positive: true, fallback: BASE_DEFAULTS.refiYears, label: 'Refinance amortization (years)' },
  refiLtv: { min: 0, max: 100, positive: false, fallback: BASE_DEFAULTS.refiLtv, label: 'Refinance max LTV (%)' },
  refiDscr: { min: 0.01, max: 10, positive: true, fallback: BASE_DEFAULTS.refiDscr, label: 'Minimum DSCR' },
  refiFeesPct: { min: 0, max: 20, positive: false, fallback: BASE_DEFAULTS.refiFeesPct, label: 'Refinance percentage fees (%)' },
  refiFeesFlat: { min: 0, max: 1000000, positive: false, fallback: BASE_DEFAULTS.refiFeesFlat, label: 'Refinance flat fees ($)' },
  refiReserve: { min: 0, max: 1000000, positive: false, fallback: BASE_DEFAULTS.refiReserve, label: 'Refinance lender reserve ($)' },
  bridgeRate: { min: 0, max: 35, positive: false, fallback: BASE_DEFAULTS.bridgeRate, label: 'Bridge interest rate (%)' },
  bridgePointsPct: { min: 0, max: 15, positive: false, fallback: BASE_DEFAULTS.bridgePointsPct, label: 'Bridge points (%)' },
  bridgeLtcPct: { min: 0, max: 100, positive: false, fallback: 100, label: 'LTC (%)' },
  bridgeTermMonths: { min: 1, max: 120, positive: true, fallback: BASE_DEFAULTS.bridgeTermMonths, label: 'Bridge term (months)' },
  bridgeDeferredMonths: { min: 0, max: 60, positive: false, fallback: BASE_DEFAULTS.bridgeDeferredMonths, label: 'Bridge deferred months' },
  privateRate: { min: 0, max: 35, positive: false, fallback: BASE_DEFAULTS.privateRate, label: 'Private rate (%)' },
  privateTermMonths: { min: 1, max: 120, positive: true, fallback: BASE_DEFAULTS.privateTermMonths, label: 'Private term (months)' },
  privateMinParticipation: { min: 1000, max: 10000000, positive: true, fallback: BASE_DEFAULTS.privateMinParticipation, label: 'Private min participation ($)' },
  rate: { min: 0, max: 50, positive: false, fallback: 0, label: 'Interest rate (%)' },
  renoRate: { min: 0, max: 50, positive: false, fallback: 8, label: 'Renovation note rate (%)' },
  amortYears: { min: 0, max: 50, positive: false, fallback: 0, label: 'Amortization (years)' },
  years: { min: 1, max: 50, positive: true, fallback: 30, label: 'Loan term (years)' },
  downPct: { min: 0, max: 100, positive: false, fallback: 25, label: 'Down payment (%)' },
  closingPct: { min: 0, max: 100, positive: false, fallback: 2, label: 'Closing costs (%)' },
  creditPct: { min: 0, max: 100, positive: false, fallback: 100, label: 'Credit (%)' },
  buyerSplitPct: { min: 0, max: 100, positive: false, fallback: 50, label: 'Buyer split (%)' },
  taxes: { min: 0, max: 10000000, positive: false, fallback: 0, label: 'Taxes / yr ($)' },
  insurance: { min: 0, max: 10000000, positive: false, fallback: 0, label: 'Insurance / yr ($)' },
  waterMo: { min: 0, max: 1000000, positive: false, fallback: 0, label: 'Water / mo ($)' },
  reservesPerUnit: { min: 0, max: 100000, positive: false, fallback: BASE_DEFAULTS.reservesPerUnit, label: 'Reserves / unit / yr ($)' },
  value: { min: 0, max: 100000000, positive: false, fallback: 0, label: 'Value ($)' },
  rehab: { min: 0, max: 100000000, positive: false, fallback: 0, label: 'Repair budget ($)' },
};

export function validateFieldValue(field, raw) {
  const spec = NUMERIC_BOUNDS[field];
  if (!spec) {
    if (raw === '' || raw === null || raw === undefined) return { valid: true, blank: true, value: 0, reason: '' };
    const n = +raw;
    if (!Number.isFinite(n)) return { valid: false, blank: false, value: null, reason: 'Must be a valid number.' };
    return { valid: true, blank: false, value: n, reason: '' };
  }
  if (raw === '' || raw === null || raw === undefined) {
    return { valid: true, blank: true, value: spec.fallback, reason: '' };
  }
  const n = +raw;
  if (!Number.isFinite(n)) {
    return { valid: false, blank: false, value: null, reason: `${spec.label} must be a valid number.` };
  }
  if (spec.positive && n <= 0) {
    return { valid: false, blank: false, value: null, reason: `${spec.label} must be greater than 0.` };
  }
  if (n < spec.min || n > spec.max) {
    return { valid: false, blank: false, value: null, reason: `${spec.label} must be between ${spec.min} and ${spec.max}.` };
  }
  return { valid: true, blank: false, value: n, reason: '' };
}

export function pmt(ratePct, years, principal) {
  const r = ratePct / 100 / 12, n = years * 12;
  if (!principal || n <= 0) return 0;
  if (r === 0) return principal / n;
  return (principal * r) / (1 - (1 + r) ** -n);
}
export function pv(ratePct, years, payment) {
  const r = ratePct / 100 / 12, n = years * 12;
  if (n <= 0 || payment <= 0) return 0;
  if (r === 0) return payment * n;
  return (payment * (1 - (1 + r) ** -n)) / r;
}

// One shared permanent-takeout calculation used by operating(), refi(), monthlyPlan(), and buildLenderPackage().
export function computeTakeout({
  noiAnnual = 0,
  value = 0,
  refiRate,
  refiYears,
  refiLtv,
  refiDscr,
  refiFeesPct = 0,
  refiFeesFlat = 0,
  refiReserve = 0,
  payoffNeeded = 0,
} = {}) {
  const rateCheck = validateFieldValue('refiRate', refiRate);
  const yearsCheck = validateFieldValue('refiYears', refiYears);
  const ltvCheck = validateFieldValue('refiLtv', refiLtv);
  const dscrCheck = validateFieldValue('refiDscr', refiDscr);
  const feesPct = Math.max(0, num(refiFeesPct, 0));
  const feesFlat = Math.max(0, num(refiFeesFlat, 0));
  const reserve = Math.max(0, num(refiReserve, 0));
  const need = Math.max(0, num(payoffNeeded, 0));
  const val = Math.max(0, num(value, 0));
  const noiAnn = Number.isFinite(+noiAnnual) ? +noiAnnual : 0;
  const noiMo = noiAnn / 12;

  const invalidReasons = [rateCheck, yearsCheck, ltvCheck, dscrCheck].filter((c) => !c.valid).map((c) => c.reason);
  if (invalidReasons.length > 0) {
    return {
      valid: false,
      invalidReasons,
      rate: rateCheck.value ?? 0,
      years: yearsCheck.value ?? 0,
      ltvPct: ltvCheck.value ?? 0,
      minDscr: dscrCheck.value ?? 0,
      value: val,
      noiAnnual: noiAnn,
      noiMonthly: noiMo,
      ltvCapacity: 0,
      dscrCapacity: 0,
      fundedLoan: 0,
      limitedBy: 'INVALID',
      effectiveLtvPct: 0,
      paymentMonthly: 0,
      actualDscr: null,
      feesPct,
      feesPctAmt: 0,
      feesFlat,
      feesTotal: 0,
      reserve,
      netProceeds: 0,
      payoffNeeded: need,
      shortfall: need,
      coversPayoff: need <= 1e-6,
    };
  }

  const rate = rateCheck.value;
  const years = yearsCheck.value;
  const ltvPct = ltvCheck.value;
  const minDscr = dscrCheck.value;

  const ltvCapacity = Math.max(0, (ltvPct / 100) * val);
  const dscrCapacity = noiMo > 0 ? Math.max(0, pv(rate, years, noiMo / minDscr)) : 0;
  const fundedLoan = Math.min(ltvCapacity, dscrCapacity);
  const limitedBy = dscrCapacity < ltvCapacity - 1e-6 ? 'DSCR' : 'LTV';
  const effectiveLtvPct = val > 0 ? (fundedLoan / val) * 100 : ltvPct;
  const paymentMonthly = pmt(rate, years, fundedLoan);
  const actualDscr = paymentMonthly > 0 && noiAnn > 0 ? noiAnn / (paymentMonthly * 12) : null;
  const feesPctAmt = (fundedLoan * feesPct) / 100;
  const feesTotal = feesFlat + feesPctAmt;
  const netProceeds = fundedLoan - feesTotal - reserve;
  const shortfall = Math.max(0, need - netProceeds);
  const coversPayoff = shortfall <= 1e-6;

  return {
    valid: true,
    invalidReasons: [],
    rate,
    years,
    ltvPct,
    minDscr,
    value: val,
    noiAnnual: noiAnn,
    noiMonthly: noiMo,
    ltvCapacity,
    dscrCapacity,
    fundedLoan,
    limitedBy,
    effectiveLtvPct,
    paymentMonthly,
    actualDscr,
    feesPct,
    feesPctAmt,
    feesFlat,
    feesTotal,
    reserve,
    netProceeds,
    payoffNeeded: need,
    shortfall,
    coversPayoff,
  };
}

export function operating(baseIn = {}) {
  const b = {
    ...BASE_DEFAULTS,
    ...Object.fromEntries(
      Object.entries(baseIn).map(([k, v]) => (k === 'opex' || k === 'laundry' || k === 'upside' || k.startsWith('_') ? [k, v] : [k, num(v, BASE_DEFAULTS[k])])),
    ),
  };
  // All units are long-term rentals; ignore any legacy short-term values.
  const strUnits = 0;
  const ltrUnits = b.units;
  const canonicalOpex = resolveCanonicalOpex(baseIn);
  const canonicalLaundry = resolveCanonicalLaundry(baseIn);
  const canonicalUpside = resolveCanonicalUpside(baseIn);
  const capRate = resolveCapRate(baseIn.valueCapRate ?? canonicalOpex?.capRate);

  if (canonicalOpex) {
    const opexCalc = computeOpex({
      opex: canonicalOpex,
      laundry: canonicalLaundry,
      upside: canonicalUpside,
      units: b.units,
      rentedUnits: b.units,
      grossRentMonthly: ltrUnits * b.rent,
      applyVacancy: true,
      capRate,
    });
    const gpr = opexCalc.grossAnnual;
    const egi = opexCalc.effectiveRentAnnual;
    const mgmt = opexCalc.mgmtHelpAnnual;
    const fixed = opexCalc.fixedAnnual + opexCalc.repairsMaintAnnual;
    const reserves = opexCalc.reservesAnnual;
    const noi = opexCalc.noiAnnual;
    const cashFlow = noi; // reserves and laundry net are already included inside opexCalc
    const effectiveValue = baseIn._valueOverride && b.value > 0 ? b.value : (opexCalc.value > 0 ? opexCalc.value : b.value);
    const takeout = computeTakeout({
      noiAnnual: cashFlow,
      value: effectiveValue,
      refiRate: baseIn.refiRate,
      refiYears: baseIn.refiYears,
      refiLtv: baseIn.refiLtv,
      refiDscr: baseIn.refiDscr,
      refiFeesPct: baseIn.refiFeesPct,
      refiFeesFlat: baseIn.refiFeesFlat,
      refiReserve: baseIn.refiReserve,
    });
    b.vacancyPct = opexCalc.vacancyPct;
    b.reservesPerUnit = opexCalc.normalized.reservesPerUnitAnnual;
    if (!baseIn._valueOverride && opexCalc.value > 0) b.value = opexCalc.value;
    return {
      b, strUnits, ltrUnits, gpr, egi, mgmt, fixed, noi, reserves, cashFlow,
      capRate: effectiveValue ? noi / effectiveValue : null,
      takeout,
      refiLoan: takeout.fundedLoan,
      refiLimitedBy: takeout.limitedBy,
      refiNet: takeout.netProceeds,
      refiPayment: takeout.paymentMonthly,
      refiActualDscr: takeout.actualDscr,
      refiValid: takeout.valid,
      opexCalc,
    };
  }
  const gpr = ltrUnits * b.rent * 12;
  const egi = gpr * (1 - b.vacancyPct / 100);
  const mgmt = egi * (b.mgmtPct / 100);
  // Utilities already include water when supplied; otherwise waterMo is a separate monthly bill.
  const waterAnnual = num(b.utilities) > 0 ? 0 : Math.max(0, num(b.waterMo)) * 12;
  const fixed = b.taxes + b.insurance + b.utilities + b.admin + b.turns + waterAnnual;
  const noi = egi - mgmt - fixed;
  const reserves = b.units * b.reservesPerUnit;
  const cashFlow = noi - reserves; // yearly, before any debt or payment to the seller
  const takeout = computeTakeout({
    noiAnnual: cashFlow,
    value: b.value,
    refiRate: baseIn.refiRate,
    refiYears: baseIn.refiYears,
    refiLtv: baseIn.refiLtv,
    refiDscr: baseIn.refiDscr,
    refiFeesPct: baseIn.refiFeesPct,
    refiFeesFlat: baseIn.refiFeesFlat,
    refiReserve: baseIn.refiReserve,
  });
  return {
    b, strUnits, ltrUnits, gpr, egi, mgmt, fixed, noi, reserves, cashFlow,
    capRate: b.value ? noi / b.value : null,
    takeout,
    refiLoan: takeout.fundedLoan,
    refiLimitedBy: takeout.limitedBy,
    refiNet: takeout.netProceeds,
    refiPayment: takeout.paymentMonthly,
    refiActualDscr: takeout.actualDscr,
    refiValid: takeout.valid,
  };
}

// Single occupancy cash-flow projection used by evaluate(), Dashboard, and unitsRentedTable().
export function projectOccupancyCashFlow({
  base = {},
  structure = 'wrap',
  inputs = {},
  rentedUnits = null,
  totalUnits = null,
  renoNotePrincipal = null,
  renoNoteRate = null,
  externalRepairInterest = 0,
  applyVacancy = true,
  plan = null,
  guide = null,
} = {}) {
  const def = STRUCTURES[structure]?.defaults || {};
  const x = {
    ...def,
    ...Object.fromEntries(
      Object.entries(inputs || {}).map(([k, v]) => [k, typeof def[k] === 'boolean' ? Boolean(v) : num(v, def[k])])
    ),
  };
  const unitsCount = Math.max(1, Math.round(num(totalUnits ?? base?.units, BASE_DEFAULTS.units)));
  const rented = rentedUnits === null || rentedUnits === undefined
    ? unitsCount
    : Math.max(0, Math.min(unitsCount, Math.round(num(rentedUnits, unitsCount))));
  const rent = Math.max(0, num(base?.rent, 0));
  const canonicalOpex = resolveCanonicalOpex(base, plan, guide);
  const canonicalLaundry = resolveCanonicalLaundry(base, plan, guide);
  const canonicalUpside = resolveCanonicalUpside(base, plan, guide);
  const capRate = resolveCapRate(base?.valueCapRate ?? canonicalOpex?.capRate);

  let opexCalc = null;
  let operatingCashFlowMonthly = 0;
  let effectiveRentMonthly = 0;
  let totalExpensesMonthly = 0;
  if (canonicalOpex) {
    opexCalc = computeOpex({
      opex: canonicalOpex,
      laundry: canonicalLaundry,
      upside: canonicalUpside,
      units: unitsCount,
      rentedUnits: rented,
      grossRentMonthly: rented * rent,
      applyVacancy: applyVacancy && rented > 0,
      capRate,
    });
    operatingCashFlowMonthly = opexCalc.noiMonthly;
    effectiveRentMonthly = opexCalc.effectiveRentMonthly;
    totalExpensesMonthly = opexCalc.totalExpensesMonthly;
  } else {
    const vacPct = num(base?.vacancyPct, BASE_DEFAULTS.vacancyPct);
    const mgmtPct = num(base?.mgmtPct, BASE_DEFAULTS.mgmtPct);
    const empty = Math.max(0, unitsCount - rented);
    effectiveRentMonthly = rented * rent * (applyVacancy && rented > 0 ? (1 - vacPct / 100) : 1);
    const mgmtMo = effectiveRentMonthly * (mgmtPct / 100);
    const fixedMo = (Math.max(0, num(base?.taxes, 0)) + Math.max(0, num(base?.insurance, 0)) + Math.max(0, num(base?.utilities, 0)) + Math.max(0, num(base?.admin, 0)) + Math.max(0, num(base?.turns, 0))) / 12
      + (num(base?.utilities, 0) > 0 ? 0 : Math.max(0, num(base?.waterMo, 0)))
      + empty * Math.max(0, num(base?.emptyUnitUtilMo, 0));
    const reservesMo = (rented * Math.max(0, num(base?.reservesPerUnit, BASE_DEFAULTS.reservesPerUnit))) / 12;
    totalExpensesMonthly = mgmtMo + fixedMo + reservesMo;
    operatingCashFlowMonthly = effectiveRentMonthly - totalExpensesMonthly;
  }

  let purchaseNoteMonthly = 0;
  let renoPrincipal = 0;
  let renoNoteMonthly = 0;
  let repairInterestMonthly = 0;

  if (structure === 'wrap') {
    purchaseNoteMonthly = x.amortYears > 0 ? pmt(x.rate, x.amortYears, x.note) : (x.note * x.rate) / 100 / 12;
    if (x.renoFromSeller) {
      renoPrincipal = renoNotePrincipal !== null && renoNotePrincipal !== undefined
        ? Math.max(0, num(renoNotePrincipal, 0))
        : Math.max(0, num(base?.rehab, 0) - Math.max(0, num(base?.contingency, 0))) + Math.max(0, num(x.closing, 0));
      const rRate = renoNoteRate !== null && renoNoteRate !== undefined ? Math.max(0, num(renoNoteRate, 8)) : Math.max(0, num(x.renoRate, 8));
      renoNoteMonthly = (renoPrincipal * rRate) / 100 / 12;
    } else {
      repairInterestMonthly = Math.max(0, num(externalRepairInterest, 0));
    }
  }

  const debtMonthly = purchaseNoteMonthly + renoNoteMonthly + repairInterestMonthly;
  const buyerNetMonthly = operatingCashFlowMonthly - debtMonthly;

  return {
    unitsCount,
    rentedUnits: rented,
    effectiveRentMonthly,
    totalExpensesMonthly,
    operatingCashFlowMonthly,
    purchaseNoteMonthly,
    renoPrincipal,
    renoNoteMonthly,
    repairInterestMonthly,
    debtMonthly,
    buyerNetMonthly,
    opexCalc,
  };
}

// Occupancy needed to cover fixed costs, reserves and the yearly payment.
export const breakEven = (o, debtYearly) => {
  if (!o.gpr) return null;
  if (o.opexCalc) {
    const oc = o.opexCalc;
    const mgmtRateOnCollected = oc.useMgmtFeePct
      ? ((oc.mgmtFeePct || 0) / 100) * (1 - (oc.vacancyPct || 0) / 100)
      : (oc.isFlatMgmtHelp ? 0 : oc.normalized.mgmtHelpPct / 100);
    const pctExpenses = oc.normalized.repairsMaintPct / 100 + mgmtRateOnCollected;
    const laundryVarNet = oc.laundry?.active ? (oc.laundry.grossAnnual - oc.laundry.utilityAnnual - oc.laundry.cardFeeAnnual) : 0;
    const laundryFixed = oc.laundry?.enabled ? (oc.laundry.config.readerFeesAnnual + oc.laundry.config.stacks * oc.laundry.config.repairsPerStackAnnual) : 0;
    const contribAtFull = o.gpr * (1 - pctExpenses) + (oc.waterBillBackAnnual || 0) + laundryVarNet;
    return contribAtFull > 0 ? (oc.fixedAnnual + laundryFixed + o.reserves + debtYearly) / contribAtFull : null;
  }
  return (o.fixed + o.reserves + debtYearly) / (o.gpr * (1 - o.b.mgmtPct / 100));
};

export function evaluate(structure, inputsIn = {}, baseIn = {}) {
  const o = operating(baseIn);
  const def = STRUCTURES[structure]?.defaults || {};
  const x = {
    ...def,
    ...Object.fromEntries(
      Object.entries(inputsIn || {}).map(([k, v]) => [k, typeof def[k] === 'boolean' ? Boolean(v) : num(v, def[k])])
    ),
  };
  let debtMonthly = 0, sellerMonthly = 0, purchaseNoteMonthly = 0, renoNoteMonthly = 0, sellerNet = null, allIn = 0, cashIn = num(x.buyerCash), extra = [];

  if (structure === 'master_lease') {
    debtMonthly = sellerMonthly = x.payment;
    allIn = x.optionPrice + x.sellerAdvances + x.exerciseClosing + cashIn;
    const needed = Math.max(0, x.optionPrice + x.sellerAdvances + x.exerciseClosing - o.refiNet);
    extra = [
      ['Credits needed before a refi can buy it', needed, '$'],
      ['You keep after we buy and refinance', o.cashFlow / 12 - o.refiPayment, '$/mo'],
    ];
  } else if (structure === 'wrap') {
    const wrapProj = projectOccupancyCashFlow({
      base: { ...o.b, ...baseIn },
      structure: 'wrap',
      inputs: x,
      rentedUnits: o.b.units,
      totalUnits: o.b.units,
    });
    purchaseNoteMonthly = wrapProj.purchaseNoteMonthly;
    renoNoteMonthly = wrapProj.renoNoteMonthly;
    debtMonthly = sellerMonthly = purchaseNoteMonthly + renoNoteMonthly;
    if (x.sellerLoanPayment > 0) sellerNet = sellerMonthly - x.sellerLoanPayment;
    allIn = x.note + x.closing + cashIn;
    extra = [['Seller keeps after their own loan payment', sellerNet, '$/mo']];
  } else if (structure === 'partnership') {
    sellerMonthly = x.stepUp;
    debtMonthly = o.refiPayment; // after the buyout the bank loan is the only payment
    allIn = x.buyout + x.sellerAdvances + x.closing + cashIn;
    const gap = x.buyout + x.sellerAdvances + x.closing - o.refiNet;
    extra = [
      ['You keep before the buyout (after step-ups)', o.cashFlow / 12 - x.stepUp, '$/mo'],
      ['Refinance comes up short at buyout by (negative = cash left over)', gap, '$'],
      ['Seller receives at buyout', x.buyout + x.sellerAdvances, '$'],
    ];
  } else if (structure === 'cash') {
    const loan = x.price * (1 - x.downPct / 100);
    debtMonthly = pmt(x.rate, x.years, loan);
    cashIn = x.price * (x.downPct / 100) + (x.price * x.closingPct) / 100 + o.b.rehab;
    allIn = x.price + (x.price * x.closingPct) / 100 + o.b.rehab;
    sellerMonthly = null; // paid once at closing
    extra = [['Seller is paid at closing', x.price, '$'], ['Loan amount', loan, '$']];
  } else if (structure === 'seller_rehab') {
    debtMonthly = o.refiPayment;
    const buyerShare = Math.max(0, Math.min(100, x.buyerSplitPct)) / 100;
    sellerMonthly = Math.max(0, (o.cashFlow / 12) * (1 - buyerShare));
    allIn = (x.addFundToBuyout ? x.sellerFund : 0) + x.closing + cashIn;
    extra = [
      ['Seller’s rehab money', x.sellerFund, '$'],
      ['You keep after refinance', o.cashFlow / 12 - o.refiPayment, '$/mo'],
    ];
  }

  const keepMonthly = o.cashFlow / 12 - debtMonthly;
  const dscr = debtMonthly > 0 ? o.cashFlow / (debtMonthly * 12) : Infinity;
  return {
    operating: o,
    inputs: x,
    sellerMonthly,
    purchaseNoteMonthly,
    renoNoteMonthly,
    sellerNet,
    keepMonthly,
    dscr,
    cashIn,
    cashOnCash: cashIn > 0 ? (keepMonthly * 12) / cashIn : null,
    allIn,
    allInPct: o.b.value ? allIn / o.b.value : null,
    breakEven: breakEven(o, debtMonthly * 12),
    extra,
  };
}

// Generally accepted tests (Nov 19 rule): DSCR 1.20-1.25, break-even <= ~85%, cash-on-cash 8-12%, all-in <= ~75% of ARV.
export function grade(metric, v) {
  if (v === null || v === undefined || Number.isNaN(v)) return 'none';
  v = Math.round(v * 100) / 100; // grade what is shown, so 1.25x never reads as "close"
  switch (metric) {
    case 'dscr': return v >= 1.25 ? 'pass' : v >= 1.2 ? 'close' : 'fail';
    case 'breakEven': return v <= 0.85 ? 'pass' : v <= 0.9 ? 'close' : 'fail';
    case 'cashOnCash': return v >= 0.08 ? 'pass' : v >= 0.05 ? 'close' : 'fail';
    case 'allInPct': return v <= 0.75 ? 'pass' : v <= 0.8 ? 'close' : 'fail';
    case 'keep': return v > 0 ? 'pass' : 'fail';
    default: return 'none';
  }
}

export const money = (v) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : (v < 0 ? '−$' : '$') + Math.round(Math.abs(v)).toLocaleString('en-US'));
export const moneyCents = (v) => {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const sign = v < 0 ? '−$' : '$';
  const cents = Math.round(Math.abs(v) * 100);
  const dollars = Math.floor(cents / 100);
  const rem = cents % 100;
  return rem === 0
    ? sign + dollars.toLocaleString('en-US')
    : sign + dollars.toLocaleString('en-US') + '.' + String(rem).padStart(2, '0');
};
export const pct = (v, d = 0) => (v === null || !Number.isFinite(v) ? '—' : (v * 100).toFixed(d) + '%');

export function moneyK(v) {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const abs = Math.abs(v);
  if (abs === 0) return '$0';
  const sign = v < 0 ? '−' : '';
  if (abs < 500) return `${sign}$${Math.round(abs).toLocaleString('en-US')}`;
  return `${sign}$${Math.round(abs / 1000).toLocaleString('en-US')}K`;
}

export function sellerLoanText(amount, forSeller = false) {
  return money(amount);
}

// Exact median $/unit from valid comps, scaled to the property's unit count.
export function compsMedian(comps = [], units = 0) {
  const perUnits = (comps || [])
    .filter((c) => Number.isFinite(+c?.units) && +c.units > 0 && Number.isFinite(+c?.sale_price) && +c.sale_price > 0)
    .map((c) => +c.sale_price / +c.units)
    .sort((a, b) => a - b);
  if (!perUnits.length) return { count: 0, perUnit: null, total: null };
  const mid = Math.floor(perUnits.length / 2);
  const perUnit = perUnits.length % 2 === 1 ? perUnits[mid] : (perUnits[mid - 1] + perUnits[mid]) / 2;
  const n = Math.round(+units || 0);
  return { count: perUnits.length, perUnit, total: n > 0 ? perUnit * n : null };
}

// Income value (NOI / cap rate) is primary; comps median is secondary. Math and valueSource stay in overlays.
export function valueSummary({ base = {}, noi = 0, units = 0, comps = [] } = {}) {
  const unitCount = Math.round(+units || +base.units || 0);
  const capRate = resolveCapRate(base.valueCapRate ?? resolveCanonicalOpex(base)?.capRate);
  const noiAnnual = Number.isFinite(+noi) ? +noi : 0;
  const incomeFromNoi = noiAnnual > 0 ? noiAnnual / (capRate / 100) : null;
  const savedVal = Number.isFinite(+base.value) && +base.value > 0 ? +base.value : null;
  const income = hasOpex(base) && !base._valueOverride && incomeFromNoi !== null
    ? incomeFromNoi
    : (base.valueBasis === 'income' && savedVal !== null ? savedVal : (incomeFromNoi ?? savedVal));
  const incomePerUnit = income !== null && unitCount > 0 ? income / unitCount : null;

  let compsCalc = compsMedian(comps, unitCount);
  if (compsCalc.count === 0 && (+base.compsPerUnit > 0 || +base.compsValue > 0)) {
    const perUnit = +base.compsPerUnit > 0 ? +base.compsPerUnit : (unitCount > 0 ? +base.compsValue / unitCount : null);
    const total = +base.compsValue > 0 ? +base.compsValue : (unitCount > 0 && perUnit !== null ? perUnit * unitCount : null);
    compsCalc = { count: Math.round(+base.compsCount || 0), perUnit, total };
  }

  const incomeLine = income !== null ? `Value ${money(income)}` : 'Value —';
  const compsLine = compsCalc.total !== null
    ? (compsCalc.perUnit !== null ? `Value by comps: ${money(compsCalc.total)} (${money(compsCalc.perUnit)}/unit)` : `Value by comps: ${money(compsCalc.total)}`)
    : null;

  const incomeOverlay = [];
  if (income !== null) {
    incomeOverlay.push(incomePerUnit !== null ? `Value by income: ${money(income)} (${money(incomePerUnit)}/unit)` : `Value by income: ${money(income)}`);
  }
  if (noiAnnual > 0) {
    const computed = noiAnnual / (capRate / 100);
    incomeOverlay.push(`${money(noiAnnual)} yearly NOI ÷ ${capRate}% cap rate = ${money(computed)}${unitCount > 0 ? ` (${money(computed / unitCount)}/unit across ${unitCount} units)` : ''}.`);
  }
  if (savedVal !== null && (!hasOpex(base) || base._valueOverride) && (noiAnnual <= 0 || Math.abs(savedVal - noiAnnual / (capRate / 100)) >= 500)) {
    incomeOverlay.push(`Saved value on file: ${money(savedVal)}${unitCount > 0 ? ` (${money(savedVal / unitCount)}/unit)` : ''}.`);
  }
  if (base.valueSource) incomeOverlay.push(`Source: ${String(base.valueSource)}`);

  const compsOverlay = compsCalc.total !== null
    ? [`${money(compsCalc.perUnit)} median/unit × ${unitCount} units = ${money(compsCalc.total)}${compsCalc.count ? ` (from ${compsCalc.count} comps)` : ''}.`]
    : [];

  return {
    units: unitCount,
    capRate,
    noiAnnual,
    income,
    incomePerUnit,
    compsCount: compsCalc.count,
    compsPerUnit: compsCalc.perUnit,
    compsTotal: compsCalc.total,
    valueSource: base.valueSource ? String(base.valueSource) : '',
    incomeLine,
    compsLine,
    incomeOverlay,
    compsOverlay,
  };
}

const signedEquationTerm = (amt, label) => (amt >= 0 ? ` + ${money(amt)} ${label}` : ` − ${money(-amt)} ${label}`);

// Snapshot story for non-owner roles (never imports dealplan).
export function buildLeadStory(structure, evalResult, { base = {}, comps = [], role = 'owner', repairBudget = null, renoNotePrincipal = null } = {}) {
  const v = voiceForRole(role);
  const o = evalResult.operating;
  const b = o.b;
  const x = evalResult.inputs;
  const val = valueSummary({ base: { ...b, ...base }, noi: o.noi, units: b.units, comps });
  const rentMo = o.egi / 12;
  const waterBillBackMo = o.opexCalc ? num(o.opexCalc.waterBillBackMonthly, 0) : 0;
  const laundryNetMo = o.opexCalc ? num(o.opexCalc.laundryNetMonthly, 0) : 0;
  const mgmtMo = o.mgmt / 12;
  const taxesMo = b.taxes / 12;
  const insMo = b.insurance / 12;
  const utilMo = b.utilities / 12;
  const waterMo = num(b.utilities) > 0 ? 0 : Math.max(0, num(b.waterMo, 0));
  const adminMo = b.admin / 12;
  const turnsMo = b.turns / 12;
  const reservesMo = o.reserves / 12;
  const runningMo = o.opexCalc ? o.opexCalc.totalExpensesMonthly : (o.mgmt + o.fixed + o.reserves) / 12;
  const runningParts = o.opexCalc ? null : [
    mgmtMo > 0 ? `Management ${money(mgmtMo)}/mo` : null,
    taxesMo > 0 ? `Taxes ${money(taxesMo)}/mo` : null,
    insMo > 0 ? `Insurance ${money(insMo)}/mo` : null,
    utilMo > 0 ? `Utilities ${money(utilMo)}/mo` : null,
    waterMo > 0 ? `Water and trash ${money(waterMo)}/mo` : null,
    adminMo > 0 ? `Admin ${money(adminMo)}/mo` : null,
    turnsMo > 0 ? `Turns ${money(turnsMo)}/mo` : null,
    reservesMo > 0 ? `Reserves ${money(reservesMo)}/mo` : null,
  ].filter(Boolean);
  const runningOverlay = o.opexCalc
    ? o.opexCalc.costsOverlay
    : (runningParts.length ? [`${runningParts.join(' + ')} = ${money(runningMo)}/mo.`] : ['No running costs entered.']);
  const paymentMo = evalResult.sellerMonthly ?? (o.cashFlow / 12 - evalResult.keepMonthly);
  const fullLeft = structure === 'partnership' ? (o.cashFlow / 12 - paymentMo) : evalResult.keepMonthly;

  const advances = structure === 'master_lease' || structure === 'partnership' ? x.sellerAdvances : structure === 'seller_rehab' ? x.sellerFund : 0;
  const closingCostRaw = structure === 'master_lease' ? x.exerciseClosing : (structure === 'partnership' || structure === 'seller_rehab' || structure === 'wrap') ? x.closing : 0;
  // Seller repair note (seller financing): the repair budget (excluding unused contingency when provided) plus closing costs rolled into it.
  const shownRehab = repairBudget !== null && repairBudget !== undefined && Number.isFinite(+repairBudget)
    ? Math.max(0, +repairBudget)
    : b.rehab;
  const defaultRenoEst = Math.max(0, num(shownRehab, 0) - Math.max(0, num(base?.contingency ?? b.contingency, 0))) + Math.max(0, num(x.closing, 0));
  const renoNoteEst = structure === 'wrap' && x.renoFromSeller
    ? (renoNotePrincipal !== null && renoNotePrincipal !== undefined && Number.isFinite(+renoNotePrincipal) ? Math.max(0, +renoNotePrincipal) : defaultRenoEst)
    : 0;
  const closingCost = renoNoteEst > 0 ? 0 : closingCostRaw;
  const sellerPayoffBase = structure === 'master_lease'
    ? x.optionPrice + x.sellerAdvances
    : structure === 'wrap'
      ? x.note
      : structure === 'partnership'
        ? x.buyout + x.sellerAdvances
        : structure === 'seller_rehab'
          ? (x.addFundToBuyout ? x.sellerFund : 0)
          : x.price;
  const sellerPayoffEst = sellerPayoffBase + renoNoteEst;
  const refiLeft = structure === 'cash' ? null : o.refiNet - sellerPayoffEst - closingCost;
  const maxSellerAtRefi = structure === 'cash' ? null : o.refiNet - closingCost;
  const afterLeft = structure === 'cash' ? fullLeft : o.cashFlow / 12 - o.refiPayment;
  const refiFeesTotal = o.takeout.feesTotal;

  const purchaseNoteMo = structure === 'wrap'
    ? (x.amortYears > 0 ? pmt(x.rate, x.amortYears, x.note) : (x.note * x.rate) / 100 / 12)
    : 0;
  const renoNoteMo = renoNoteEst > 0 ? (renoNoteEst * num(x.renoRate, 8)) / 100 / 12 : 0;

  const sellerLine = structure === 'cash'
    ? `Paid ${money(x.price)} at closing`
    : structure === 'seller_rehab'
      ? `${money(evalResult.sellerMonthly)}/mo once full`
      : `${money(evalResult.sellerMonthly)}/mo once full`;
  const sellerOverlay = structure === 'master_lease'
    ? [`${money(x.payment)} full payment when all ${b.units} units rent (${x.creditPct}% credited toward the ${money(x.optionPrice)} locked price).`]
    : structure === 'partnership'
      ? [`${money(x.stepUp)} full payment once all ${b.units} units rent.`]
      : structure === 'wrap'
        ? [`${money(x.note)} at ${x.rate}%${x.amortYears > 0 ? ` (${x.amortYears}-yr amort)` : ' (interest only)'} = ${money(purchaseNoteMo)}/mo${renoNoteEst > 0 ? ` + ${money(renoNoteMo)}/mo renovation note` : ''}.`]
        : structure === 'seller_rehab'
          ? [
              `Seller gets all extra rent until ${x.fillTarget} units are filled, then ${100 - x.buyerSplitPct}% of what is left after his loan payment.`,
              'His rehab money is only paid back through his share of the rent. It is not added to the buyout unless you turn that on.',
            ]
          : [`${money(x.price)} paid at closing; bank payment ${money(paymentMo)}/mo (${x.downPct}% down, ${x.rate}% / ${x.years} yrs).`];

  const rehabItems = [`Repair budget: ${money(shownRehab)}`];

  const steps = [
    {
      num: 1,
      title: 'Take over',
      lines: [
        { label: 'Seller gets', value: sellerLine, overlay: sellerOverlay },
        {
          label: structure === 'seller_rehab' ? 'Seller’s rehab money' : 'Seller fronts',
          value: money(advances),
          overlay: structure === 'seller_rehab'
            ? ['His rehab money is only paid back through his share of the rent. It is not added to the buyout unless you turn that on.']
            : [advances > 0 ? `${money(advances)} fronted by the seller and paid back at the refinance.` : 'No upfront advance from the seller.'],
        },
      ],
    },
    {
      num: 2,
      title: 'Rehab',
      lines: [
        { label: 'Repair budget', value: money(shownRehab), overlay: [...rehabItems, `Total: ${money(shownRehab)}.`] },
      ],
    },
    {
      num: 5,
      title: 'Full',
      lines: structure === 'seller_rehab'
        ? [
            { label: 'Rent in', value: `${money(rentMo)}/mo`, overlay: [`${b.units} units after ${b.vacancyPct}% vacancy = ${money(rentMo)}/mo.`] },
            ...(runningMo > 0 ? [{ label: 'Running costs', value: `${money(runningMo)}/mo`, overlay: runningOverlay }] : []),
            { label: 'Seller gets', value: `${money(evalResult.sellerMonthly)}/mo`, overlay: sellerOverlay },
            {
              label: 'Left over each month after every bill',
              value: `${money(Math.max(0, (o.cashFlow / 12) * (Math.max(0, Math.min(100, x.buyerSplitPct)) / 100)))}/mo`,
              tone: 'pass',
              overlay: sellerOverlay,
            },
          ]
        : [
            { label: 'Rent in', value: `${money(rentMo)}/mo`, overlay: [`${b.units} units after ${b.vacancyPct}% vacancy = ${money(rentMo)}/mo.`] },
            ...(Math.abs(waterBillBackMo) >= 0.005 ? [{ label: 'Water bill-back', value: `${money(waterBillBackMo)}/mo`, ...(waterBillBackMo < 0 ? { tone: 'fail' } : {}), overlay: [`${o.opexCalc?.waterBillBackPct ?? 75}% of ${money(o.opexCalc?.waterSewerTrashAnnual ? o.opexCalc.waterSewerTrashAnnual / 12 : waterMo)}/mo water/sewer/trash = ${money(waterBillBackMo)}/mo.`] }] : []),
            ...(Math.abs(laundryNetMo) >= 0.005 ? [{ label: 'Laundry', value: `${money(laundryNetMo)}/mo`, ...(laundryNetMo < 0 ? { tone: 'fail' } : {}), overlay: [`Net laundry income: ${money(laundryNetMo)}/mo.`] }] : []),
            ...(runningMo > 0 ? [{ label: 'Running costs', value: `${money(runningMo)}/mo`, overlay: runningOverlay }] : []),
            { label: structure === 'cash' ? 'Bank payment' : (renoNoteEst > 0 ? 'Both note payments' : 'Seller payment'), value: `${money(paymentMo)}/mo`, overlay: sellerOverlay },
            {
              label: fullLeft >= 0 ? 'Left over each month after every bill' : `Short ${money(-fullLeft)} a month`,
              value: `${money(fullLeft)}/mo`,
              tone: fullLeft >= 0 ? 'pass' : 'fail',
              overlay: [`${money(rentMo)} rent${Math.abs(waterBillBackMo) >= 0.005 ? signedEquationTerm(waterBillBackMo, 'water bill-back') : ''}${Math.abs(laundryNetMo) >= 0.005 ? signedEquationTerm(laundryNetMo, 'laundry') : ''} − ${money(runningMo)} running costs − ${money(paymentMo)} payment = ${money(fullLeft)}/mo.`],
            },
          ],
    },
    {
      num: 6,
      title: 'Refinance',
      lines: structure === 'cash'
        ? [
            { label: val.incomeLine, value: '', overlay: val.incomeOverlay },
            ...(val.compsLine ? [{ label: val.compsLine, value: '', overlay: val.compsOverlay }] : []),
            { label: 'Loan', value: `${money(x.price * (1 - x.downPct / 100))} at closing`, overlay: [`Straight bank purchase loan from day 1.`] },
          ]
        : [
            { label: val.incomeLine, value: '', overlay: [...val.incomeOverlay, 'No lender has confirmed yet. A lender still has to confirm terms; the math still runs on today’s numbers.'] },
            ...(val.compsLine ? [{ label: val.compsLine, value: '', overlay: val.compsOverlay }] : []),
            { label: 'Loan', value: money(o.refiLoan), overlay: [`${money(o.refiLoan)} (${o.refiLimitedBy === 'LTV' ? `${b.refiLtv}% LTV` : `${b.refiDscr}x DSCR`}) − ${b.refiReserve > 0 ? 'fees & holdback' : `${money(refiFeesTotal)} refi fees`} = ${money(o.refiNet)} net.`] },
            ...(refiFeesTotal > 0 ? [{ label: 'Refi fees', value: money(refiFeesTotal), overlay: [`Refinance closing fees: ${money(refiFeesTotal)}.`] }] : []),
            {
              label: 'Pays seller',
              value: structure === 'seller_rehab'
                ? (x.addFundToBuyout ? `${money(x.sellerFund)} + his loan` : 'His loan')
                : money(sellerPayoffEst),
              overlay: structure === 'seller_rehab'
                ? ['Seller remaining loan balance at refinance is paid off.', 'Seller rehab money is only paid back through rent share unless added to buyout.']
                : [`Payoff ${money(sellerPayoffEst)} before monthly credits.`],
            },
            { label: 'Closing', value: money(closingCost), overlay: [`Closing costs at refinance: ${money(closingCost)}.`] },
            {
              label: refiLeft >= 0 ? v.takeHome(money(refiLeft)) : v.bring(money(-refiLeft)),
              value: '',
              big: true,
              tone: refiLeft >= 0 ? 'pass' : 'fail',
              overlay: [`${money(o.refiNet)} net loan − ${money(sellerPayoffEst)} seller − ${money(closingCost)} closing = ${money(refiLeft)}.`],
            },
          ],
    },
    {
      num: 7,
      title: 'After',
      lines: structure === 'cash'
        ? [
            {
              label: afterLeft >= 0 ? 'Left over each month after every bill' : `Short ${money(-afterLeft)} a month after every bill`,
              value: `${money(afterLeft)}/mo`,
              tone: afterLeft >= 0 ? 'pass' : 'fail',
              overlay: [`${money(rentMo)} rent − ${money(runningMo)} running costs − ${money(paymentMo)} bank payment = ${money(afterLeft)}/mo.`],
            },
          ]
        : [
            {
              label: 'NOI',
              value: `${money(o.noi / 12)}/mo`,
              overlay: [`${money(o.noi)}/yr ÷ 12 = ${money(o.noi / 12)}/mo.`],
            },
            {
              label: 'New refinance loan (P&I)',
              value: `−${money(o.refiPayment)}/mo`,
              overlay: [`${money(o.refiLoan)} at ${b.refiRate}% / ${b.refiYears} yrs = ${money(o.refiPayment)}/mo P&I.`],
            },
            {
              label: afterLeft >= 0 ? 'Left over each month after every bill' : `Short ${money(-afterLeft)} a month after every bill`,
              value: `${money(afterLeft)}/mo`,
              tone: afterLeft >= 0 ? 'pass' : 'fail',
              overlay: [`${money(o.noi / 12)} NOI − ${money(o.refiPayment)} refi P&I = ${money(afterLeft)}/mo.`],
            },
            {
              label: 'Cash out at refinance',
              value: refiLeft >= 0 ? money(refiLeft) : v.bring(money(-refiLeft)),
              tone: refiLeft >= 0 ? 'pass' : 'fail',
              overlay: [`Larger refinance loan (${money(o.refiLoan)}) replaces the seller notes and returns ${refiLeft >= 0 ? money(refiLeft) : '$0'} cash at refinance.`],
            },
          ],
    },
  ];

  return {
    _purchasePrincipal: structure === 'wrap' ? x.note : 0,
    _fullOperating: {
      rentMo,
      waterBillBackMo,
      laundryNetMo,
      runningMo,
      noiMo: o.noi / 12,
      refiLoan: o.refiLoan,
      refiPayment: o.refiPayment,
      refiRate: b.refiRate,
      refiYears: b.refiYears,
      refiFeesTotal,
    },
    headline: {
      moneyIn: {
        label: v.moneyIn,
        value: evalResult.cashIn > 0 ? money(evalResult.cashIn) : '$0',
        overlay: [evalResult.cashIn > 0 ? `${money(evalResult.cashIn)} buyer cash in.` : '$0 buyer cash in upfront.'],
      },
      cashOut: {
        label: 'Cash out at refinance',
        value: structure === 'cash' ? 'No refinance' : (refiLeft >= 0 ? money(refiLeft) : `Bring ${money(-refiLeft)}`),
        positive: structure === 'cash' ? null : refiLeft >= 0,
        overlay: structure === 'cash'
          ? ['Straight bank loan from closing; no refinance planned.']
          : [`${money(o.refiNet)} net loan − ${money(sellerPayoffEst)} seller − ${money(closingCost)} closing = ${money(refiLeft)}.`],
      },
      sellerTotal: {
        label: 'Seller gets at payoff',
        value: structure === 'seller_rehab'
          ? (x.addFundToBuyout ? `${money(x.sellerFund)} + his loan` : 'His loan')
          : money(sellerPayoffEst),
        overlay: structure === 'seller_rehab'
          ? ['Seller loan payoff at refinance plus monthly rent share.', 'Seller rehab money is only paid back through rent share unless added to buyout.']
          : [`${money(sellerPayoffEst)} at closing/refinance, plus monthly payments along the way.`],
      },
      maxSellerAtRefi: {
        label: v.maxSellerAtRefi,
        value: maxSellerAtRefi !== null ? money(maxSellerAtRefi) : '—',
        overlay: maxSellerAtRefi !== null ? [`${money(o.refiNet)} net loan − ${money(closingCost)} closing = ${money(maxSellerAtRefi)}.`] : [],
      },
    },
    steps,
    value: val,
  };
}

// Snapshot story for non-owner roles: when the saved units-rented guide has refi numbers, use them so every
// role shows the same payoff and the story adds up step by step (purchase note, repairs, lease-up, full, payoff).
export function applyGuideRefi(story, rf, guide = null, { role = story?.role || 'owner' } = {}) {
  if (!story || !rf || !Number.isFinite(+rf.leftForYou)) return story;
  const v = voiceForRole(role);
  const left = +rf.leftForYou;
  const sellerTotal = +(rf.sellerTotalPayoff ?? rf.sellerPayoff ?? 0);
  const leftLines = Array.isArray(rf.leftForYouOverlay) ? rf.leftForYouOverlay : [];
  const purchase = +(rf.sellerNotePrincipal ?? 0);
  const purchaseOriginal = +(story?._purchasePrincipal || purchase || 0);
  const reno = rf.renoFromSeller ? +(rf.renoNotePrincipal ?? 0) : 0;
  const deferred = +(rf.sellerCarriedBills ?? 0);
  const purchasePayoffOverlay = Array.isArray(rf.sellerPayoffOverlay) && rf.sellerPayoffOverlay.length
    ? rf.sellerPayoffOverlay
    : (purchaseOriginal > 0 && Math.round(purchaseOriginal) !== Math.round(purchase)
        ? [`Original ${money(purchaseOriginal)} purchase note minus principal paid down before refinance = ${money(purchase)} remaining balance.`]
        : []);
  const payoffLines = [
    { label: 'Purchase note', value: money(purchase), overlay: purchasePayoffOverlay, payback: true },
    ...(reno > 0 ? [{ label: 'Renovation note', value: money(reno), overlay: Array.isArray(rf.repairLoanOverlay) ? rf.repairLoanOverlay : [], payback: true }] : []),
    ...(deferred > 0 ? [{ label: 'Bills and payments that waited', value: money(deferred), overlay: Array.isArray(rf.sellerCarriedBillsOverlay) ? rf.sellerCarriedBillsOverlay : [], payback: true }] : []),
    { label: 'Pays seller', value: money(sellerTotal), overlay: [`${money(purchase)} + ${money(reno)} + ${money(deferred)} = ${money(sellerTotal)}.`], payback: true },
  ];
  const next = { ...story, role, headline: { ...story.headline } };
  next.headline.cashOut = { ...story.headline.cashOut, value: left >= 0 ? money(left) : v.bring(money(-left)), positive: left >= 0, overlay: leftLines };
  next.headline.sellerTotal = { ...story.headline.sellerTotal, value: money(sellerTotal), overlay: payoffLines.map((l) => `${l.label}: ${l.value}`) };

  const last = guide && Array.isArray(guide.rows) && guide.rows.length ? guide.rows[guide.rows.length - 1] : null;
  const notePay = last ? +(last.notePaid ?? 0) : null;
  const renoPay = last ? +(last.renoPaid ?? 0) : 0;
  const rc = rf.renoCompare || null;
  const budget = guide?.costSummary?.total ?? null;
  const contingency = +(guide?.costSummary?.contingency ?? 0);
  const op = story._fullOperating || null;
  const refiFeesTotal = +(op?.refiFeesTotal ?? rf.refiFeesTotal ?? 0);
  const fullLeftNote = op ? +(op.noiMo ?? rf.dscrNoiMo ?? 0) - ((notePay ?? 0) + renoPay) : +(rf.dscrNoiMo ?? 0) - ((notePay ?? 0) + renoPay);

  let steps = (story.steps || []).map((s) => {
    if (s.title === 'Refinance') {
      const refiHead = s.lines.filter((l) => !['Pays seller', 'Closing', 'Refi fees'].includes(l.label) && !l.big);
      return {
        ...s,
        lines: [
          ...refiHead,
          ...(refiFeesTotal > 0 ? [{ label: 'Refi fees', value: money(refiFeesTotal), overlay: [`Refinance closing fees: ${money(refiFeesTotal)}.`] }] : []),
          ...payoffLines,
          ...(rf.realtorFee?.refi > 0 ? [{ label: 'Buyer agent fee', value: money(rf.realtorFee.refi), overlay: ['One-time buyer cost paid at refinance; excluded from operating expenses.'] }] : []),
          { label: 'Closing', value: money(+(rf.closing ?? 0)), overlay: [`Closing costs at refinance: ${money(+(rf.closing ?? 0))}.`] },
          { label: left >= 0 ? v.takeHome(money(left)) : v.bring(money(-left)), value: '', big: true, tone: left >= 0 ? 'pass' : 'fail', overlay: leftLines },
        ],
      };
    }
    if (s.title === 'After' && op && op.refiLoan > 0) {
      const afterLeft = (op.noiMo ?? 0) - (op.refiPayment ?? 0);
      return {
        ...s,
        lines: [
          { label: 'NOI', value: `${money(op.noiMo)}/mo`, overlay: [`${money(op.noiMo * 12)}/yr ÷ 12 = ${money(op.noiMo)}/mo.`] },
          { label: 'New refinance loan (P&I)', value: `−${money(op.refiPayment)}/mo`, overlay: [`${money(op.refiLoan)} at ${op.refiRate}% / ${op.refiYears} yrs = ${money(op.refiPayment)}/mo P&I.`] },
          {
            label: afterLeft >= 0 ? 'Left over each month after every bill' : `Short ${money(-afterLeft)} a month after every bill`,
            value: `${money(afterLeft)}/mo`,
            tone: afterLeft >= 0 ? 'pass' : 'fail',
            overlay: [`${money(op.noiMo)} NOI − ${money(op.refiPayment)} refi P&I = ${money(afterLeft)}/mo.`],
          },
          {
            label: 'Cash out at refinance',
            value: left >= 0 ? money(left) : v.bring(money(-left)),
            tone: left >= 0 ? 'pass' : 'fail',
            overlay: leftLines.length ? leftLines : [`Net refi proceeds minus seller payoff and closing = ${left >= 0 ? money(left) : v.bring(money(-left))}.`],
          },
        ],
      };
    }
    if (!rf.renoFromSeller) return s;
    if (s.title === 'Take over' && notePay !== null) {
      return { ...s, lines: [
        {
          label: 'Seller financing: purchase note',
          value: money(purchaseOriginal),
          overlay: purchaseOriginal !== purchase && purchase > 0
            ? [`Original ${money(purchaseOriginal)} purchase note at closing (remaining balance at refinance: ${money(purchase)}).`, `Purchase note payment: ${money(notePay)}/mo.`]
            : [`Purchase note payment: ${money(notePay)}/mo.`],
        },
        { label: 'Purchase note payment', value: `${money(notePay)}/mo`, overlay: ['Paid from rent once units are rented.'] },
      ] };
    }
    if (s.title === 'Rehab') {
      return { ...s, lines: [
        ...(budget !== null ? [{ label: 'Repair budget', value: money(budget), overlay: s.lines[0]?.overlay || [] }] : s.lines),
        ...(+(rf.closingInLoan ?? 0) > 0 ? [{ label: 'Closing costs rolled in', value: money(+rf.closingInLoan), overlay: [] }] : []),
        ...(contingency > 0 ? [{ label: 'Contingency', value: `${money(contingency)}, only if used`, overlay: ['Not in the renovation note unless it is actually drawn.'] }] : []),
        { label: 'Seller renovation note', value: rc ? `${money(reno)} at ${rc.sellerRate}%, no points` : money(reno), overlay: rc ? [`Interest only: ${money(rc.sellerMo)}/mo on ${money(reno)} planned repairs + closing (without contingency), paid from rent once units are rented.`] : [] },
        ...(rc ? [{ label: 'Or a repair loan', value: `${rc.regularRate}% + ${rc.regularPointsPct} points`, overlay: [`Interest only: ${money(rc.regularMo)}/mo, plus ${money(rc.regularPoints)} in points upfront.`] }] : []),
      ] };
    }
    if (s.title === 'Lease-up') {
      const at = guide?.sellerCoveredAt;
      return {
        ...s,
        lines: [
          { label: 'Rent pays building bills first, then both seller notes.', value: '', overlay: [] },
          ...(at !== null && at !== undefined ? [{ label: `Both notes are covered starting at ${at} units rented.`, value: '', overlay: [] }] : []),
          { label: `Unpaid note interest before break-even is ${v.addedToSellerPayoff}.`, value: '', overlay: [] },
        ],
      };
    }
    if (s.title === 'Full' && notePay !== null) {
      const payments = notePay + renoPay;
      const fullLeft = fullLeftNote;
      const notesOverlay = [
        `Purchase note ${money(notePay)}/mo + renovation note ${money(renoPay)}/mo = ${money(payments)}/mo.`,
        ...(contingency > 0 ? [`Contingency (${money(contingency)}) is not included unless drawn; see Break-even guide for contingency-used totals.`] : []),
      ];
      if (op) {
        return {
          ...s,
          lines: [
            { label: 'Rent in', value: `${money(op.rentMo)}/mo`, overlay: [] },
            ...(Math.abs(op.waterBillBackMo) >= 0.005 ? [{ label: 'Water bill-back', value: `${money(op.waterBillBackMo)}/mo`, ...(op.waterBillBackMo < 0 ? { tone: 'fail' } : {}), overlay: [] }] : []),
            ...(Math.abs(op.laundryNetMo) >= 0.005 ? [{ label: 'Laundry', value: `${money(op.laundryNetMo)}/mo`, ...(op.laundryNetMo < 0 ? { tone: 'fail' } : {}), overlay: [] }] : []),
            ...(op.runningMo > 0 ? [{ label: 'Running costs', value: `${money(op.runningMo)}/mo`, overlay: [] }] : []),
            { label: 'Both note payments', value: `${money(payments)}/mo`, overlay: notesOverlay },
            {
              label: fullLeft >= 0 ? 'Left over each month after every bill' : `Short ${money(-fullLeft)} a month`,
              value: `${money(fullLeft)}/mo`,
              tone: fullLeft >= 0 ? 'pass' : 'fail',
              overlay: [`${money(op.rentMo)} rent${Math.abs(op.waterBillBackMo) >= 0.005 ? signedEquationTerm(op.waterBillBackMo, 'water bill-back') : ''}${Math.abs(op.laundryNetMo) >= 0.005 ? signedEquationTerm(op.laundryNetMo, 'laundry') : ''} − ${money(op.runningMo)} running − ${money(payments)} both notes = ${money(fullLeft)}/mo.`],
            },
          ],
        };
      }
      return { ...s, lines: s.lines.map((l) => {
        if (l.label === 'Seller payment' || l.label === 'Both note payments') return { ...l, label: 'Both note payments', value: `${money(payments)}/mo`, overlay: notesOverlay };
        if (l.tone) return { ...l, label: fullLeft >= 0 ? 'Left over each month after every bill' : `Short ${money(-fullLeft)} a month`, value: `${money(fullLeft)}/mo`, tone: fullLeft >= 0 ? 'pass' : 'fail', overlay: [] };
        return l;
      }) };
    }
    return s;
  });
  if (rf.renoFromSeller && guide && !steps.some((s) => s.title === 'Lease-up')) {
    const at = guide.sellerCoveredAt;
    const leaseUp = { num: 3, title: 'Lease-up', lines: [
      { label: 'Rent pays building bills first, then both seller notes.', value: '', overlay: [] },
      ...(at !== null && at !== undefined ? [{ label: `Both notes are covered starting at ${at} units rented.`, value: '', overlay: [] }] : []),
      { label: `Unpaid note interest before break-even is ${v.addedToSellerPayoff}.`, value: '', overlay: [] },
    ] };
    const i = steps.findIndex((s) => s.num > 3);
    steps = i < 0 ? [...steps, leaseUp] : [...steps.slice(0, i), leaseUp, ...steps.slice(i)];
  }
  next.steps = steps.map((s, i) => ({ ...s, num: i + 1 }));
  return next;
}

// Shared views (realtor, reviewer, lender):
// - Default (`keepRefi: false`): only says seller is paid back in full (backwards-compat with older shared assertions).
// - Reviewer / Realtor (`keepRefi: true`): preserves Refinance section with role voice while keeping owner-private limits hidden.
export function sharedRefiStory(story, { loanOption = false, keepRefi = false, role = 'reviewer' } = {}) {
  if (!story) return story;
  const h = story.headline || {};
  const next = {
    ...story,
    role,
    headline: keepRefi ? { ...h, maxSellerAtRefi: null } : { ...h, cashOut: null, maxSellerAtRefi: null },
  };
  next.steps = (story.steps || []).map((s) => {
    if (s.title === 'Rehab' && !loanOption) return { ...s, lines: s.lines.filter((l) => l.label !== 'Or a repair loan') };
    if (s.title !== 'Refinance' || keepRefi) return s;
    const pays = s.lines.filter((l) => l.payback || l.label === 'Pays seller');
    if (!pays.length) return s;
    return { ...s, title: 'Seller paid back', lines: pays.map((l) => (l.label === 'Pays seller' ? { ...l, label: 'Paid back in full' } : l)) };
  });
  return next;
}
