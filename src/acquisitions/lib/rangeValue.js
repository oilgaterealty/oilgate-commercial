import { money, moneyCents } from './dealmath.js';
import { computeOpex, hasOpex, resolveCapRate } from './opex.js';

function rentOverlayLine(units, baseRent, calc) {
  if ((calc.wifiRentAddMonthly || 0) > 0 && (calc.wifiRentAddPerUnit || 0) > 0) {
    return `${units} × (${money(baseRent)} + ${money(calc.wifiRentAddPerUnit)} Wi-Fi)/mo = ${money(calc.grossMonthly)}/mo`;
  }
  return `${units} × ${money(baseRent)}/mo = ${money(calc.grossMonthly)}/mo`;
}

export function defaultMarketRent(mr) {
  if (!mr) return 0;
  const low = +mr.low;
  const high = +mr.high;
  const def = +mr.defaultRent;
  if (Number.isFinite(def) && def > 0) {
    if (Number.isFinite(low) && Number.isFinite(high) && high >= low && low > 0) {
      return Math.round(Math.min(high, Math.max(low, def)));
    }
    return Math.round(def);
  }
  if (!Number.isFinite(low) || !Number.isFinite(high)) return 0;
  if (high <= low) return Math.round(low);
  return Math.round((low + high) / 2);
}

export function effectiveMarketRange(mr, base = null) {
  if (!mr) return null;
  const baseLow = +base?.marketRentLow;
  const baseHigh = +base?.marketRentHigh;
  const low = Number.isFinite(baseLow) && baseLow > 0
    ? baseLow
    : (Number.isFinite(+mr.low) && +mr.low > 0 ? +mr.low : 0);
  const high = Number.isFinite(baseHigh) && baseHigh > 0
    ? baseHigh
    : (Number.isFinite(+mr.high) && +mr.high > 0 ? +mr.high : 0);
  const baseRent = +base?.rent;
  const defaultRent = Number.isFinite(baseRent) && baseRent > 0
    ? baseRent
    : (Number.isFinite(+mr.defaultRent) && +mr.defaultRent > 0 ? +mr.defaultRent : undefined);
  const laundry = base?.laundry || mr?.laundry || mr?.opex?.laundry || null;
  const baseMerged = {
    ...mr,
    ...(defaultRent !== undefined ? { defaultRent } : {}),
    ...(laundry ? { laundry } : {}),
  };
  delete baseMerged.upside;
  if (!(low > 0) || !(high >= low)) return baseMerged;
  return { ...baseMerged, low, high };
}

export function rangeSummary(mr, rent) {
  if (!mr) return null;
  const units = mr.units || 10;
  const r = Number.isFinite(+rent) ? +rent : 0;
  const capRate = resolveCapRate(mr.capRate ?? mr.opex?.capRate);
  if (hasOpex(mr)) {
    const calc = computeOpex({
      opex: mr.opex,
      laundry: mr.laundry || mr.opex?.laundry || null,
      upside: mr.upside || mr.opex?.upside || null,
      units,
      rentedUnits: units,
      grossRentMonthly: units * r,
      applyVacancy: true,
      capRate,
    });
    return {
      grossMo: calc.grossMonthly,
      rentMo: calc.effectiveRentMonthly,
      costsMo: calc.totalExpensesMonthly,
      netYr: calc.noiAnnual,
      value: calc.value,
      vacancyPct: calc.vacancyPct,
      costsOverlay: calc.costsOverlay,
      rentOverlay: [rentOverlayLine(units, r, calc), calc.vacancyOverlayLine].filter(Boolean),
      opexCalc: calc,
    };
  }
  const grossMo = units * r;
  const rentMo = grossMo * (1 - mr.vacancyPct / 100);
  // Missing costs are unknown, not an assumption of zero operating expenses.
  const costsMo = mr.costsMo ?? null;
  const netYr = costsMo === null ? null : (rentMo - costsMo) * 12;
  const value = netYr === null ? null : (capRate > 0 ? Math.max(0, netYr / (capRate / 100)) : 0);
  return {
    grossMo,
    rentMo,
    costsMo,
    netYr,
    value,
    vacancyPct: mr.vacancyPct,
    costsOverlay: [costsMo === null ? 'Operating costs not provided; NOI and value unavailable' : `Operating costs: ${money(costsMo)}/mo`],
    rentOverlay: [`${units} × ${money(r)}/mo = ${money(grossMo)}/mo`, `Less ${mr.vacancyPct}% vacancy: ${money(rentMo)}/mo`],
    opexCalc: null,
  };
}

export function operatingBreakdownFor(data, rent = null) {
  if (!data) return null;
  const mr = data.marketRange || null;
  const opex = mr?.opex || data.opex || null;
  if (!opex) return null;
  const laundry = mr?.laundry || data.laundry || opex.laundry || null;
  const upside = mr?.upside || data.upside || opex.upside || null;
  const units = mr?.units || (Array.isArray(data.units) && data.units.length ? data.units.length : 10);
  const capRate = resolveCapRate(mr?.capRate ?? data.capRate ?? opex.capRate);
  const activeRent = Number.isFinite(+rent) && +rent > 0 ? +rent : (Number.isFinite(+data.ourRent) ? +data.ourRent : 0);
  return computeOpex({
    opex,
    laundry,
    upside,
    units,
    rentedUnits: units,
    grossRentMonthly: units * activeRent,
    applyVacancy: true,
    capRate,
  });
}

export function rangeValue(mr, rent) {
  if (!mr || !((mr.capRate ?? mr.opex?.capRate) > 0)) return 0;
  return rangeSummary(mr, rent)?.value ?? 0;
}

const finiteRent = (rent) => (
  rent === null || rent === undefined || rent === '' ? NaN : +rent
);

export function whatIfViews(data, rent) {
  const mr = data?.marketRange;
  const r = finiteRent(rent);
  if (!mr || !Number.isFinite(r) || !Array.isArray(data?.views)) return data?.views;
  const capRate = resolveCapRate(mr.capRate ?? data.capRate ?? mr.opex?.capRate);
  const allInAfter = data.allIn ?? mr.allIn;
  const laundrySrc = mr.laundry || data?.laundry || mr.opex?.laundry || null;
  const upsideSrc = mr.upside || data?.upside || mr.opex?.upside || null;
  return data.views.map((v) => {
    if (v.key === 'asis') {
      const hasPayingUnit = Array.isArray(data?.units) && data.units.some((u) => (u.rentToday ?? 0) > 0);
      if (v.rented > 0 && (v.rentMo <= 0 || !hasPayingUnit)) {
        return { ...v, rented: 0, rentMo: 0, rentOverlay: [`0 of ${v.total} rented today`] };
      }
      return v;
    }
    if (v.key !== 'after' && v.key !== 'market') return v;
    const units = mr.units || v.total;
    if (hasOpex(mr)) {
      const calc = computeOpex({
        opex: mr.opex,
        laundry: laundrySrc,
        upside: upsideSrc,
        units,
        rentedUnits: units,
        grossRentMonthly: units * r,
        applyVacancy: true,
        capRate,
      });
      // Monthly rounding is multiplied by 12; retain cents so the visible sum reconciles.
      const wbPart = calc.waterBillBackMonthly > 0 ? ` + ${moneyCents(calc.waterBillBackMonthly)} water` : '';
      const laundryPart = calc.laundry?.active ? ` + ${moneyCents(calc.laundryNetMonthly)} laundry` : '';
      return {
        ...v,
        rentMo: calc.effectiveRentMonthly,
        waterBillBackMo: calc.waterBillBackMonthly,
        costsMo: calc.totalExpensesMonthly,
        netYr: calc.noiAnnual,
        value: calc.value,
        allIn: allInAfter ?? v.allIn,
        rentOverlay: [
          rentOverlayLine(units, r, calc),
          calc.vacancyOverlayLine,
        ].filter(Boolean),
        costsOverlay: calc.costsOverlay,
        netOverlay: [`(${moneyCents(calc.effectiveRentMonthly)}${wbPart}${laundryPart} − ${moneyCents(calc.totalExpensesMonthly)}) × 12 = ${money(calc.noiAnnual)}/yr`],
        valueOverlay: [`${money(calc.noiAnnual)}/yr ÷ ${capRate}% cap rate = ${money(calc.value)}`],
      };
    }
    const gross = units * r;
    const rentMo = gross * (1 - mr.vacancyPct / 100);
    const costsMo = v.costsMo ?? null;
    const netYr = costsMo === null ? null : (rentMo - costsMo) * 12;
    const value = netYr === null ? null : (capRate > 0 ? Math.max(0, netYr / (capRate / 100)) : 0);
    return {
      ...v,
      rentMo,
      costsMo,
      netYr,
      value,
      rentOverlay: [
        `${units} × ${money(r)}/mo = ${money(gross)}/mo`,
        `Less ${mr.vacancyPct}% vacancy: ${money(rentMo)}/mo`,
      ],
      costsOverlay: costsMo === null ? ['Operating costs not provided; NOI and value unavailable'] : v.costsOverlay,
      netOverlay: [netYr === null ? 'Operating costs not provided; NOI unavailable' : `(${moneyCents(rentMo)} − ${moneyCents(costsMo)}) × 12 = ${money(netYr)}/yr`],
      valueOverlay: [value === null ? 'Operating costs not provided; value unavailable' : `${money(netYr)}/yr ÷ ${capRate}% cap rate = ${money(value)}`],
    };
  });
}

export function whatIfGrid(data, rent) {
  const mr = data?.marketRange;
  const baseRent = finiteRent(rent);
  if (!mr || !Number.isFinite(baseRent)) return data?.grid;
  const units = mr.units;
  const vacancyPct = mr.vacancyPct;
  const fullCosts = mr.costsMo ?? null;
  const caps = Array.isArray(data.caps) ? data.caps : [];
  const allIn = data.allIn ?? mr.allIn;
  const baseCap = resolveCapRate(data.capRate ?? mr.capRate ?? mr.opex?.capRate);
  const laundrySrc = mr.laundry || data?.laundry || mr.opex?.laundry || null;
  const maxRent = mr.high > 0 ? mr.high : Infinity;
  const clampedBase = Math.min(baseRent, maxRent);
  const rents = [...new Set(
    [-2, -1, 0, 1, 2]
      .map((k) => Math.min(clampedBase + k * 100, maxRent))
      .filter((r) => r > 0),
  )].sort((a, b) => a - b);
  return rents.map((r) => {
    const calc = hasOpex(mr)
      ? computeOpex({ opex: mr.opex, laundry: laundrySrc, units, rentedUnits: units, grossRentMonthly: units * r, applyVacancy: true, capRate: baseCap })
      : null;
    const rentMo = calc ? calc.effectiveRentMonthly : units * r * (1 - vacancyPct / 100);
    const rowVacPct = calc ? calc.vacancyPct : vacancyPct;
    const rowCosts = calc ? calc.totalExpensesMonthly : fullCosts;
    const netYr = calc ? calc.noiAnnual : (fullCosts === null ? null : (rentMo - fullCosts) * 12);
    const wbNote = calc?.waterBillBackMonthly > 0 ? [`Water bill-back: +${money(calc.waterBillBackMonthly)}/mo`] : [];
    const laundryNote = calc?.laundry?.active ? [`Laundry net: +${money(calc.laundryNetMonthly)}/mo`] : [];
    return {
      rent: r,
      cells: caps.map((c) => {
        const value = netYr === null ? null : (c > 0 ? Math.max(0, netYr / (c / 100)) : 0);
        return {
          cap: c,
          value,
          clears: value !== null && value >= allIn,
          stabilized: r === clampedBase && c === baseCap,
          overlay: [
            `${calc && (calc.wifiRentAddPerUnit || 0) > 0 ? `${units} units × (${money(r)} + ${money(calc.wifiRentAddPerUnit)} Wi-Fi)/mo` : `${units} units × ${money(r)}/mo`}, less ${rowVacPct}% vacancy: ${money(rentMo)}/mo`,
            ...wbNote,
            ...laundryNote,
            rowCosts === null ? 'Operating costs not provided; NOI and value unavailable' : `Less costs: ${money(rowCosts)}/mo`,
            netYr === null ? 'NOI and value unavailable' : `${money(netYr)}/yr ÷ ${c}% = ${money(value)}`,
            `All in: ${money(allIn)}`,
          ],
        };
      }),
    };
  });
}
