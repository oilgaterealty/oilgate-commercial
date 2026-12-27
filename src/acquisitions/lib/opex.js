// Single-source operating expense (opex) and laundry income calculator. Pure functions, no network, no hardcoded deal dollars.

const num = (v, d = 0) => (v !== undefined && v !== null && v !== '' && Number.isFinite(+v) ? Math.max(0, +v) : d);

export function parseOptionalMgmtFeePct(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const n = +raw;
  if (!Number.isFinite(n)) return null;
  return Math.min(15, Math.max(0, n));
}

export function resolveHoldMonths({ base = null, plan = null, guide = null, holdMonths = null } = {}) {
  const candidates = [
    holdMonths,
    base?.holdMonths,
    plan?.refiMonth,
    guide?.refi?.month,
    guide?.holdSchedule?.defaultHoldMonths,
    base?.bridgeTermMonths,
  ];
  for (const c of candidates) {
    if (c !== undefined && c !== null && c !== '' && Number.isFinite(+c) && +c >= 1) {
      return Math.max(1, Math.round(+c));
    }
  }
  return 12;
}

export const DEFAULT_CAP_RATE = 9;

// Shared cap-rate normalizer across operating(), valueSummary(), refi(), rentValue(), and buildLenderPackage().
export function resolveCapRate(raw) {
  if (raw === '' || raw === null || raw === undefined) return DEFAULT_CAP_RATE;
  const n = +raw;
  if (!Number.isFinite(n) || n < 0.1 || n > 30) return DEFAULT_CAP_RATE;
  return n;
}

export const DEFAULT_LAUNDRY = {
  enabled: false,
  stacks: 2,
  pricePerLoad: 4,
  loadsPerUnitPerWeek: 3,
  utilityPerLoad: 0.45,
  cardSharePct: 60,
  cardFeePct: 4,
  readerFeesAnnual: 480,
  repairsPerStackAnnual: 250,
  sources: {},
};

export function roundDisplayDollars(v) {
  if (v === null || v === undefined || !Number.isFinite(v)) return null;
  const rounded = v < 0 ? -Math.round(Math.abs(v)) : Math.round(v);
  return rounded === 0 ? 0 : rounded;
}

const moneyRound = (v) => {
  const rounded = roundDisplayDollars(v);
  if (rounded === null) return '—';
  return (rounded < 0 ? '−$' : '$') + Math.abs(rounded).toLocaleString('en-US');
};

export function moneyCents(v) {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const sign = v < 0 ? '−$' : '$';
  const cents = Math.round(Math.abs(v) * 100);
  const dollars = Math.floor(cents / 100);
  const rem = cents % 100;
  return rem === 0
    ? sign + dollars.toLocaleString('en-US')
    : sign + dollars.toLocaleString('en-US') + '.' + String(rem).padStart(2, '0');
}

export function hasOpex(obj) {
  return Boolean(obj && typeof obj === 'object' && obj.opex && typeof obj.opex === 'object');
}

// Single canonical precedence across every model and UI view: base -> plan -> guide.
export function resolveCanonicalOpex(base, plan = null, guide = null) {
  const raw = hasOpex(base)
    ? base.opex
    : (hasOpex(plan) ? plan.opex : (hasOpex(guide) ? guide.opex : null));
  if (!raw) return null;
  const normalized = normalizeOpex(raw);
  if (base && base.mgmtFeePct !== undefined && base.mgmtFeePct !== null && base.mgmtFeePct !== '' && (!hasOpex(base) || base.opex.mgmtFeePct === undefined)) {
    const m = parseOptionalMgmtFeePct(base.mgmtFeePct);
    return { ...normalized, mgmtFeePct: m };
  }
  return normalized;
}

export function resolveCanonicalLaundry(base, plan = null, guide = null) {
  const raw = base?.laundry
    || base?.opex?.laundry
    || plan?.laundry
    || plan?.opex?.laundry
    || guide?.laundry
    || guide?.opex?.laundry
    || null;
  return raw ? normalizeLaundry(raw) : null;
}

export function resolveCanonicalUpside() {
  return null;
}

function cleanSourcesMap(rawSources) {
  const s = rawSources && typeof rawSources === 'object' ? rawSources : {};
  const cleanSources = {};
  for (const [k, v] of Object.entries(s)) {
    if (k === 'heatGas') continue;
    if (typeof v === 'string' && v.trim()) cleanSources[k] = v.trim();
  }
  return cleanSources;
}

export function normalizeLaundry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    enabled: Boolean(raw.enabled),
    stacks: num(raw.stacks, DEFAULT_LAUNDRY.stacks),
    pricePerLoad: num(raw.pricePerLoad, DEFAULT_LAUNDRY.pricePerLoad),
    loadsPerUnitPerWeek: num(raw.loadsPerUnitPerWeek, DEFAULT_LAUNDRY.loadsPerUnitPerWeek),
    utilityPerLoad: num(raw.utilityPerLoad, DEFAULT_LAUNDRY.utilityPerLoad),
    cardSharePct: num(raw.cardSharePct, DEFAULT_LAUNDRY.cardSharePct),
    cardFeePct: num(raw.cardFeePct, DEFAULT_LAUNDRY.cardFeePct),
    readerFeesAnnual: num(raw.readerFeesAnnual, DEFAULT_LAUNDRY.readerFeesAnnual),
    repairsPerStackAnnual: num(raw.repairsPerStackAnnual, DEFAULT_LAUNDRY.repairsPerStackAnnual),
    sources: cleanSourcesMap(raw.sources),
  };
}

export function computeLaundry(rawLaundry, rentedUnits = 0) {
  const n = normalizeLaundry(rawLaundry);
  const rented = Math.max(0, num(rentedUnits, 0));
  if (!n || !n.enabled || rented <= 0) {
    return {
      enabled: Boolean(n?.enabled),
      active: false,
      stacks: n?.stacks ?? 0,
      rentedUnits: rented,
      loads: 0,
      grossAnnual: 0,
      grossMonthly: 0,
      utilityAnnual: 0,
      cardFeeAnnual: 0,
      readerFeesAnnual: 0,
      repairsAnnual: 0,
      costsAnnual: 0,
      costsMonthly: 0,
      netAnnual: 0,
      netMonthly: 0,
      overlay: n?.enabled ? ['Laundry enabled: $0 while 0 units are rented.'] : [],
      config: n,
    };
  }
  const loads = rented * n.loadsPerUnitPerWeek * 52;
  const grossAnnual = loads * n.pricePerLoad;
  const utilityAnnual = loads * n.utilityPerLoad;
  const cardFeeAnnual = grossAnnual * (n.cardSharePct / 100) * (n.cardFeePct / 100);
  const readerFeesAnnual = n.readerFeesAnnual;
  const repairsAnnual = n.stacks * n.repairsPerStackAnnual;
  const costsAnnual = utilityAnnual + cardFeeAnnual + readerFeesAnnual + repairsAnnual;
  const netAnnual = grossAnnual - costsAnnual;
  const src = n.sources || {};
  const overlay = [
    `${rented} units × ${n.loadsPerUnitPerWeek} loads/wk × 52 wks = ${Math.round(loads).toLocaleString('en-US')} loads/yr at ${moneyCents(n.pricePerLoad)}/load (${moneyCents(n.pricePerLoad / 2)} wash + ${moneyCents(n.pricePerLoad / 2)} dry = ${moneyCents(n.pricePerLoad)}/load) = ${moneyRound(grossAnnual)}/yr${src.gross ? ` (${src.gross})` : ''}`,
    `Laundry utilities (${moneyCents(n.utilityPerLoad)}/load): −${moneyRound(utilityAnnual)}/yr`,
    `Card fees (${n.cardSharePct}% card × ${n.cardFeePct}% fee): −${moneyRound(cardFeeAnnual)}/yr`,
    `Reader fees: −${moneyRound(readerFeesAnnual)}/yr${src.reader ? ` (${src.reader})` : ''}`,
    `Machine repairs (${n.stacks} stacks × ${moneyRound(n.repairsPerStackAnnual)}/yr): −${moneyRound(repairsAnnual)}/yr`,
    `Laundry net: ${moneyRound(netAnnual)}/yr (${moneyRound(netAnnual / 12)}/mo).`,
  ];
  return {
    enabled: true,
    active: true,
    stacks: n.stacks,
    rentedUnits: rented,
    loads,
    grossAnnual,
    grossMonthly: grossAnnual / 12,
    utilityAnnual,
    cardFeeAnnual,
    readerFeesAnnual,
    repairsAnnual,
    costsAnnual,
    costsMonthly: costsAnnual / 12,
    netAnnual,
    netMonthly: netAnnual / 12,
    overlay,
    config: n,
  };
}

export function normalizeUpside() {
  return null;
}

export function normalizeOpex(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const cleanSources = cleanSourcesMap(raw.sources);
  const laundry = raw.laundry && typeof raw.laundry === 'object' ? normalizeLaundry(raw.laundry) : null;
  return {
    capRate: resolveCapRate(raw.capRate),
    taxesAnnual: num(raw.taxesAnnual, 0),
    insuranceAnnual: num(raw.insuranceAnnual, 0),
    waterSewerTrashAnnual: num(raw.waterSewerTrashAnnual, 0),
    waterBillBackPct: Math.min(100, num(raw.waterBillBackPct, 0)),
    commonAreaUtilitiesAnnual: num(raw.commonAreaUtilitiesAnnual, 0),
    reservesPerUnitAnnual: num(raw.reservesPerUnitAnnual, 0),
    vacancyPct: num(raw.vacancyPct, 0),
    repairsMaintPct: num(raw.repairsMaintPct, 0),
    mgmtFeePct: parseOptionalMgmtFeePct(raw.mgmtFeePct),
    mgmtHelpPct: num(raw.mgmtHelpPct, 0),
    mgmtHelpAnnual: num(raw.mgmtHelpAnnual, 0),
    wifiAnnual: num(raw.wifiAnnual, 0),
    wifiLabel: typeof raw.wifiLabel === 'string' && raw.wifiLabel.trim() ? raw.wifiLabel.trim() : '',
    wifiRentAddPerUnit: num(raw.wifiRentAddPerUnit, 0),
    camerasAnnual: num(raw.camerasAnnual, 0),
    rentalRegPerUnitAnnual: num(raw.rentalRegPerUnitAnnual, 0),
    snowLawnAnnual: num(raw.snowLawnAnnual, 0),
    turnoverAnnual: num(raw.turnoverAnnual, 0),
    pestControlAnnual: num(raw.pestControlAnnual, 0),
    legalAccountingAnnual: num(raw.legalAccountingAnnual, 0),
    sources: cleanSources,
    ...(laundry ? { laundry } : {}),
  };
}

function fmtLine(label, annual, sources, key, extraNote = '') {
  const src = sources?.[key] || extraNote;
  const mo = annual / 12;
  return `${label}: ${moneyRound(mo)}/mo (${moneyRound(annual)}/yr)${src ? ` — ${src}` : ''}`;
}

// Allocate whole display dollars by largest remainder so signed components sum
// to the target rounded total while keeping each value within $1 of its raw amount.
function allocateDisplayDollars(amounts, target = null) {
  if (!amounts.length) return [];
  const rawSum = amounts.reduce((sum, amount) => sum + amount, 0);
  const desired = Number.isFinite(target) ? roundDisplayDollars(target) : roundDisplayDollars(rawSum);
  const displayed = amounts.map(Math.floor);
  const remainder = desired - displayed.reduce((sum, amount) => sum + amount, 0);
  if (remainder > 0) {
    const order = amounts
      .map((amount, index) => ({ index, fraction: amount - displayed[index] }))
      .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
    const steps = Math.min(remainder, order.length);
    for (let i = 0; i < steps; i += 1) displayed[order[i].index] += 1;
  } else if (remainder < 0) {
    const order = amounts
      .map((amount, index) => ({ index, fraction: amount - displayed[index] }))
      .sort((a, b) => a.fraction - b.fraction || a.index - b.index);
    const steps = Math.min(-remainder, order.length);
    for (let i = 0; i < steps; i += 1) displayed[order[i].index] -= 1;
  }
  return displayed.map((value) => (value === 0 ? 0 : value));
}

// Allocate whole display dollars by largest remainder so children add to the
// rounded subtotal. Keep raw annual amounts and calculation overlays intact.
function expenseItems(lines, targetTotal = null) {
  const amounts = lines.map((line) => line.annual || 0);
  const displayed = allocateDisplayDollars(amounts, targetTotal);
  return lines.map((item, index) => ({
    key: item.key,
    label: item.label,
    valueText: `−${moneyRound(displayed[index])}/yr`,
    overlay: [item.text].filter(Boolean),
    tone: 'default',
  }));
}

function formatGroupSubtotalText(key, value) {
  if (!Number.isFinite(value)) return `${moneyRound(value)}/yr`;
  if (key === 'rent-in') return `${moneyRound(value)}/yr`;
  if (key === 'water-billback') return `+${moneyRound(value)}/yr`;
  if (key === 'laundry') return value < 0 ? `${moneyRound(value)}/yr` : `+${moneyRound(value)}/yr`;
  return `−${moneyRound(Math.abs(value))}/yr`;
}

function parseDisplayDollars(text) {
  if (!text) return null;
  const cleaned = String(text).replace(/−/g, '-').trim();
  const match = cleaned.match(/([+-]?)\s*\$\s*([\d,]+)/);
  if (!match) return null;
  const n = Number(match[2].replace(/,/g, ''));
  if (!Number.isFinite(n)) return null;
  return match[1] === '-' ? -n : n;
}

export function reconcileOpexGroups(groups, noiAnnual = null) {
  if (!Array.isArray(groups) || !groups.length) return groups;
  const finiteIndices = [];
  for (let i = 0; i < groups.length; i += 1) {
    if (Number.isFinite(groups[i]?.subtotalAnnual)) finiteIndices.push(i);
  }
  if (!finiteIndices.length) return groups;
  const rawSum = finiteIndices.reduce((sum, idx) => sum + groups[idx].subtotalAnnual, 0);
  const target = Number.isFinite(noiAnnual) && Math.abs(noiAnnual - rawSum) <= 1e-6
    ? roundDisplayDollars(noiAnnual)
    : roundDisplayDollars(rawSum);
  const parsed = finiteIndices.map((idx) => parseDisplayDollars(groups[idx].subtotalText));
  if (parsed.every((v) => v !== null) && parsed.reduce((sum, v) => sum + v, 0) === target) {
    return groups;
  }
  const allocated = allocateDisplayDollars(
    finiteIndices.map((idx) => groups[idx].subtotalAnnual),
    target,
  );
  const byIndex = new Map(finiteIndices.map((idx, pos) => [idx, allocated[pos]]));
  return groups.map((group, idx) => (byIndex.has(idx)
    ? { ...group, subtotalText: formatGroupSubtotalText(group.key, byIndex.get(idx)) }
    : group));
}

export function groupOpexCalc(calc) {
  if (!calc || typeof calc !== 'object') return [];
  const lineMap = new Map((calc.lines || []).map((l) => [l.key, l]));
  const take = (keys) => keys.map((k) => lineMap.get(k)).filter(Boolean);
  const sum = (items) => items.reduce((s, l) => s + (l.annual || 0), 0);
  const activeUnits = calc.rentedUnits > 0 ? calc.rentedUnits : calc.units;
  const perUnitMo = activeUnits > 0 ? calc.grossMonthly / activeUnits : calc.grossMonthly;
  const hasWifiAdd = (calc.wifiRentAddAnnual || 0) > 0 && (calc.wifiRentAddPerUnit || 0) > 0;
  const perUnitBaseMo = activeUnits > 0
    ? (calc.baseGrossMonthly ?? calc.grossMonthly) / activeUnits
    : 0;

  const specs = [
    {
      key: 'rent-in',
      label: `Rent in (after ${calc.vacancyPct}% vacancy)`,
      subtotalAnnual: calc.effectiveRentAnnual,
      tone: 'default',
    },
  ];

  const l = calc.laundry;
  if ((calc.waterBillBackAnnual || 0) > 0 || (calc.waterBillBackPct || 0) > 0) {
    specs.push({
      key: 'water-billback',
      label: `Water bill-back (${moneyRound(calc.waterBillBackPerUnitMonthly)}/unit/mo)`,
      subtotalAnnual: calc.waterBillBackAnnual,
      tone: 'good',
    });
  }

  if (l?.enabled) {
    specs.push({
      key: 'laundry',
      label: 'Laundry income (net)',
      subtotalAnnual: l.netAnnual,
      tone: l.netAnnual < 0 ? 'fail' : 'good',
    });
  }

  const fixedLines = take(['taxes', 'insurance', 'waterSewerTrash', 'commonAreaUtilities']);
  if (fixedLines.length) {
    specs.push({
      key: 'fixed',
      label: 'Fixed costs',
      subtotalAnnual: -sum(fixedLines),
      tone: 'default',
      lines: fixedLines,
    });
  }

  const upkeepLines = take(['repairsMaint', 'reserves', 'turnover']);
  if (upkeepLines.length) {
    specs.push({
      key: 'upkeep',
      label: 'Upkeep',
      subtotalAnnual: -sum(upkeepLines),
      tone: 'default',
      lines: upkeepLines,
    });
  }

  const opsLines = take(['mgmtHelp', 'wifi', 'cameras', 'rentalReg', 'snowLawn', 'pestControl', 'legalAccounting']);
  if (opsLines.length) {
    specs.push({
      key: 'operations',
      label: 'Operations',
      subtotalAnnual: -sum(opsLines),
      tone: 'default',
      lines: opsLines,
    });
  }

  const finiteSpecs = specs
    .map((spec, index) => ({ index, amount: spec.subtotalAnnual }))
    .filter((entry) => Number.isFinite(entry.amount));
  const rawSum = finiteSpecs.reduce((s, entry) => s + entry.amount, 0);
  const targetNoi = finiteSpecs.length
    ? (Number.isFinite(calc.noiAnnual) && Math.abs(calc.noiAnnual - rawSum) <= 1e-6
        ? roundDisplayDollars(calc.noiAnnual)
        : roundDisplayDollars(rawSum))
    : null;
  const allocatedSubs = finiteSpecs.length
    ? allocateDisplayDollars(finiteSpecs.map((entry) => entry.amount), targetNoi)
    : [];
  const displaySubByIndex = new Map(finiteSpecs.map((entry, pos) => [entry.index, allocatedSubs[pos]]));

  return specs.map((spec, index) => {
    const displaySub = displaySubByIndex.has(index) ? displaySubByIndex.get(index) : null;

    if (spec.key === 'rent-in') {
      let rentItems;
      if (hasWifiAdd) {
        const canReconcile = displaySub !== null
          && Number.isFinite(calc.baseGrossAnnual)
          && Number.isFinite(calc.wifiRentAddAnnual)
          && Number.isFinite(calc.vacancyAnnual);
        const [dBase, dWifi, dVac] = canReconcile
          ? allocateDisplayDollars([calc.baseGrossAnnual, calc.wifiRentAddAnnual, -calc.vacancyAnnual], displaySub)
          : [calc.baseGrossAnnual, calc.wifiRentAddAnnual, -calc.vacancyAnnual];
        rentItems = [
          {
            key: 'baseRent',
            label: `Base rent (${activeUnits} × ${moneyRound(perUnitBaseMo)}/mo)`,
            valueText: `${moneyRound(dBase)}/yr`,
            overlay: [`${activeUnits} units × ${moneyRound(perUnitBaseMo)}/mo = ${moneyRound(calc.baseGrossMonthly)}/mo (${moneyRound(calc.baseGrossAnnual)}/yr)`],
            tone: 'default',
          },
          {
            key: 'wifiRent',
            label: `Wi-Fi included (+${moneyRound(calc.wifiRentAddPerUnit)}/unit)`,
            valueText: `+${moneyRound(dWifi)}/yr`,
            overlay: [`${activeUnits} units × ${moneyRound(calc.wifiRentAddPerUnit)}/mo = +${moneyRound(calc.wifiRentAddMonthly)}/mo (+${moneyRound(calc.wifiRentAddAnnual)}/yr)`],
            tone: 'default',
          },
          {
            key: 'vacancy',
            label: `Vacancy (${calc.vacancyPct}%)`,
            valueText: `−${moneyRound(Math.abs(dVac))}/yr`,
            overlay: [calc.vacancyOverlayLine].filter(Boolean),
            tone: 'default',
          },
        ];
      } else {
        const canReconcile = displaySub !== null
          && Number.isFinite(calc.grossAnnual)
          && Number.isFinite(calc.vacancyAnnual);
        const [dGross, dVac] = canReconcile
          ? allocateDisplayDollars([calc.grossAnnual, -calc.vacancyAnnual], displaySub)
          : [calc.grossAnnual, -calc.vacancyAnnual];
        rentItems = [
          {
            key: 'grossRent',
            label: `Gross rent (${activeUnits} × ${moneyRound(perUnitMo)}/mo)`,
            valueText: `${moneyRound(dGross)}/yr`,
            overlay: [`${activeUnits} units × ${moneyRound(perUnitMo)}/mo = ${moneyRound(calc.grossMonthly)}/mo (${moneyRound(calc.grossAnnual)}/yr)`],
            tone: 'default',
          },
          {
            key: 'vacancy',
            label: `Vacancy (${calc.vacancyPct}%)`,
            valueText: `−${moneyRound(Math.abs(dVac))}/yr`,
            overlay: [calc.vacancyOverlayLine].filter(Boolean),
            tone: 'default',
          },
        ];
      }
      return {
        key: spec.key,
        label: spec.label,
        subtotalAnnual: spec.subtotalAnnual,
        subtotalText: displaySub !== null
          ? formatGroupSubtotalText(spec.key, displaySub)
          : `${moneyRound(calc.effectiveRentAnnual)}/yr`,
        tone: spec.tone,
        items: rentItems,
      };
    }

    if (spec.key === 'water-billback') {
      const shown = displaySub ?? calc.waterBillBackAnnual;
      return {
        key: spec.key,
        label: spec.label,
        subtotalAnnual: spec.subtotalAnnual,
        subtotalText: formatGroupSubtotalText(spec.key, shown),
        tone: spec.tone,
        items: [
          {
            key: 'waterBillBack',
            label: `${calc.waterBillBackPct}% of water/sewer/trash (${calc.rentedUnits} rented)`,
            valueText: `+${moneyRound(shown)}/yr`,
            overlay: [calc.waterBillBackOverlayLine].filter(Boolean),
            tone: 'good',
          },
        ],
      };
    }

    if (spec.key === 'laundry') {
      const perHalf = l.config ? moneyCents(l.config.pricePerLoad / 2) : '$2';
      const perTotal = l.config ? moneyCents(l.config.pricePerLoad) : '$4';
      const pricingText = `${perHalf} wash + ${perHalf} dry = ${perTotal}/load`;
      const canReconcile = displaySub !== null && Number.isFinite(l.grossAnnual) && Number.isFinite(l.costsAnnual);
      const [dGross, dCosts] = canReconcile
        ? allocateDisplayDollars([l.grossAnnual, -l.costsAnnual], displaySub)
        : [l.grossAnnual, -l.costsAnnual];
      return {
        key: spec.key,
        label: spec.label,
        subtotalAnnual: spec.subtotalAnnual,
        subtotalText: formatGroupSubtotalText(spec.key, displaySub ?? l.netAnnual),
        tone: spec.tone,
        items: [
          {
            key: 'laundryPricing',
            label: 'Cycle pricing',
            valueText: pricingText,
            overlay: l.overlay,
            tone: 'default',
          },
          {
            key: 'laundryLoads',
            label: `Loads (${l.rentedUnits} rented)`,
            valueText: `${Math.round(l.loads).toLocaleString('en-US')}/yr`,
            overlay: l.overlay,
            tone: 'default',
          },
          {
            key: 'laundryGross',
            label: 'Laundry gross',
            valueText: `${moneyRound(dGross)}/yr`,
            overlay: l.overlay,
            tone: 'default',
          },
          {
            key: 'laundryCosts',
            label: 'Laundry costs',
            valueText: `−${moneyRound(Math.abs(dCosts))}/yr`,
            overlay: l.overlay,
            tone: 'default',
          },
        ],
      };
    }

    return {
      key: spec.key,
      label: spec.label,
      subtotalAnnual: spec.subtotalAnnual,
      subtotalText: formatGroupSubtotalText(spec.key, displaySub ?? spec.subtotalAnnual),
      tone: spec.tone,
      items: expenseItems(spec.lines, displaySub !== null ? Math.abs(displaySub) : null),
    };
  });
}

export function computeOpex({
  opex,
  laundry = null,
  upside = null,
  units = 10,
  rentedUnits = units,
  grossRentMonthly = 0,
  applyVacancy = true,
  capRate,
} = {}) {
  const n = normalizeOpex(opex);
  if (!n) return null;
  const unitCount = Math.max(0, num(units, 10));
  const rented = Math.max(0, Math.min(unitCount || 10, num(rentedUnits, unitCount)));
  const baseGrossMonthly = Math.max(0, num(grossRentMonthly, 0));
  const baseGrossAnnual = baseGrossMonthly * 12;
  const wifiAddActiveUnits = baseGrossMonthly > 0 ? rented : 0;
  const wifiRentAddMonthly = wifiAddActiveUnits * n.wifiRentAddPerUnit;
  const wifiRentAddAnnual = wifiRentAddMonthly * 12;
  const grossMonthly = baseGrossMonthly + wifiRentAddMonthly;
  const grossAnnual = grossMonthly * 12;
  const vacancyPct = n.vacancyPct;
  const vacancyAnnual = applyVacancy ? grossAnnual * (vacancyPct / 100) : 0;
  const effectiveRentAnnual = grossAnnual - vacancyAnnual;
  const effectiveRentMonthly = effectiveRentAnnual / 12;

  const taxesAnnual = n.taxesAnnual;
  const insuranceAnnual = n.insuranceAnnual;
  const waterSewerTrashAnnual = n.waterSewerTrashAnnual;
  const waterBillBackPct = n.waterBillBackPct;
  const waterBillBackPerUnitMonthly = unitCount > 0 ? (waterSewerTrashAnnual * (waterBillBackPct / 100)) / unitCount / 12 : 0;
  const waterBillBackAnnual = unitCount > 0 ? waterSewerTrashAnnual * (waterBillBackPct / 100) * (rented / unitCount) : 0;
  const waterBillBackMonthly = waterBillBackAnnual / 12;
  const commonAreaUtilitiesAnnual = n.commonAreaUtilitiesAnnual;
  const reservesAnnual = rented * n.reservesPerUnitAnnual;
  const repairsMaintAnnual = grossAnnual * (n.repairsMaintPct / 100);
  const explicitMgmtFeePct = parseOptionalMgmtFeePct(n.mgmtFeePct);
  const useMgmtFeePct = explicitMgmtFeePct !== null;
  const isFlatMgmtHelp = !useMgmtFeePct && n.mgmtHelpAnnual > 0;
  const mgmtHelpAnnual = useMgmtFeePct
    ? effectiveRentAnnual * (explicitMgmtFeePct / 100)
    : (isFlatMgmtHelp ? n.mgmtHelpAnnual : grossAnnual * (n.mgmtHelpPct / 100));
  const impliedMgmtFeePct = effectiveRentAnnual > 0
    ? Math.round((mgmtHelpAnnual / effectiveRentAnnual) * 1000) / 10
    : 0;
  const displayMgmtFeePct = useMgmtFeePct ? explicitMgmtFeePct : impliedMgmtFeePct;
  const wifiAnnual = n.wifiAnnual;
  const camerasAnnual = n.camerasAnnual;
  const rentalRegAnnual = unitCount * n.rentalRegPerUnitAnnual;
  const snowLawnAnnual = n.snowLawnAnnual;
  const turnoverAnnual = n.turnoverAnnual;
  const pestControlAnnual = n.pestControlAnnual;
  const legalAccountingAnnual = n.legalAccountingAnnual;

  const fixedAnnual = taxesAnnual
    + insuranceAnnual
    + waterSewerTrashAnnual
    + commonAreaUtilitiesAnnual
    + wifiAnnual
    + camerasAnnual
    + rentalRegAnnual
    + snowLawnAnnual
    + turnoverAnnual
    + pestControlAnnual
    + legalAccountingAnnual
    + (isFlatMgmtHelp ? mgmtHelpAnnual : 0);
  const variableAnnual = repairsMaintAnnual + (isFlatMgmtHelp ? 0 : mgmtHelpAnnual);
  const totalExpensesAnnual = fixedAnnual + reservesAnnual + variableAnnual;
  const totalExpensesMonthly = totalExpensesAnnual / 12;

  const laundryCalc = computeLaundry(laundry ?? n.laundry ?? null, rented);
  const laundryNetAnnual = laundryCalc.netAnnual;
  const laundryNetMonthly = laundryCalc.netMonthly;

  const noiAnnual = effectiveRentAnnual + waterBillBackAnnual + laundryNetAnnual - totalExpensesAnnual;
  const noiMonthly = noiAnnual / 12;
  const rate = resolveCapRate(capRate ?? n.capRate);
  const value = rate > 0 ? Math.max(0, noiAnnual / (rate / 100)) : 0;

  const src = n.sources || {};
  const waterBillBackOverlayLine = waterBillBackAnnual > 0
    ? `Water bill-back (${moneyRound(waterBillBackPerUnitMonthly)}/unit/mo): +${moneyRound(waterBillBackMonthly)}/mo (+${moneyRound(waterBillBackAnnual)}/yr)${src.waterBillBack ? ` — ${src.waterBillBack}` : ''}`
    : null;
  const mgmtLabel = useMgmtFeePct
    ? `Management (${explicitMgmtFeePct}%)`
    : (isFlatMgmtHelp
        ? `Management help (${moneyRound(mgmtHelpAnnual / 12)}/mo)`
        : `Management help (${n.mgmtHelpPct}%)`);
  const reservesLabel = rented < unitCount
    ? `Reserves (${rented} rented)`
    : `Reserves (${moneyRound(n.reservesPerUnitAnnual)}/unit)`;
  const rentalRegLabel = n.rentalRegPerUnitAnnual > 0
    ? `Rental registration (${moneyRound(n.rentalRegPerUnitAnnual)}/unit)`
    : 'Rental registration';

  const wifiLabel = n.wifiLabel || 'Wi-Fi (smart locks)';

  const makeLine = (key, label, annual) => ({
    key,
    label,
    annual,
    monthly: annual / 12,
    source: src[key] || '',
    text: fmtLine(label, annual, src, key),
  });

  const lines = [
    makeLine('taxes', 'Property taxes', taxesAnnual),
    makeLine('insurance', 'Insurance', insuranceAnnual),
    makeLine('waterSewerTrash', 'Water, sewer and trash', waterSewerTrashAnnual),
    ...(commonAreaUtilitiesAnnual > 0 ? [makeLine('commonAreaUtilities', 'Common-area gas & electric', commonAreaUtilitiesAnnual)] : []),
    makeLine('reserves', reservesLabel, reservesAnnual),
    ...(repairsMaintAnnual > 0 ? [makeLine('repairsMaint', `Repairs & maintenance (${n.repairsMaintPct}%)`, repairsMaintAnnual)] : []),
    ...(mgmtHelpAnnual > 0 ? [makeLine('mgmtHelp', mgmtLabel, mgmtHelpAnnual)] : []),
    ...(wifiAnnual > 0 ? [makeLine('wifi', wifiLabel, wifiAnnual)] : []),
    ...(camerasAnnual > 0 ? [makeLine('cameras', 'Cameras', camerasAnnual)] : []),
    ...(rentalRegAnnual > 0 ? [makeLine('rentalReg', rentalRegLabel, rentalRegAnnual)] : []),
    ...(turnoverAnnual > 0 ? [makeLine('turnover', 'Turnover & make-ready', turnoverAnnual)] : []),
    ...(snowLawnAnnual > 0 ? [makeLine('snowLawn', 'Snow and lawn', snowLawnAnnual)] : []),
    ...(pestControlAnnual > 0 ? [makeLine('pestControl', 'Pest control', pestControlAnnual)] : []),
    ...(legalAccountingAnnual > 0 ? [makeLine('legalAccounting', 'Legal & accounting reserve', legalAccountingAnnual)] : []),
  ];

  const costsOverlay = [
    ...lines.map((l) => l.text),
    `Total operating costs: ${moneyRound(totalExpensesMonthly)}/mo (${moneyRound(totalExpensesAnnual)}/yr).`,
    ...(waterBillBackOverlayLine ? [waterBillBackOverlayLine] : []),
    ...(laundryCalc.active ? [`Laundry net income (${moneyCents(laundryCalc.config.pricePerLoad / 2)} wash + ${moneyCents(laundryCalc.config.pricePerLoad / 2)} dry = ${moneyCents(laundryCalc.config.pricePerLoad)}/load): +${moneyRound(laundryNetMonthly)}/mo (+${moneyRound(laundryNetAnnual)}/yr).`] : []),
  ];

  const vacancyOverlayLine = applyVacancy
    ? `Less ${vacancyPct}% vacancy: ${moneyRound(vacancyAnnual / 12)}/mo${src.vacancy ? ` (${src.vacancy})` : ''}`
    : null;

  const vacancyLine = {
    key: 'vacancy',
    label: `Vacancy (${vacancyPct}%)`,
    annual: vacancyAnnual,
    monthly: vacancyAnnual / 12,
    source: src.vacancy || '',
    text: vacancyOverlayLine || `Vacancy (${vacancyPct}%): $0`,
  };

  const result = {
    normalized: n,
    units: unitCount,
    rentedUnits: rented,
    baseGrossMonthly,
    baseGrossAnnual,
    wifiRentAddPerUnit: n.wifiRentAddPerUnit,
    wifiRentAddMonthly,
    wifiRentAddAnnual,
    grossMonthly,
    grossAnnual,
    vacancyPct,
    vacancyAnnual,
    effectiveRentAnnual,
    effectiveRentMonthly,
    taxesAnnual,
    insuranceAnnual,
    waterSewerTrashAnnual,
    waterBillBackPct,
    waterBillBackPerUnitMonthly,
    waterBillBackAnnual,
    waterBillBackMonthly,
    waterBillBackOverlayLine,
    commonAreaUtilitiesAnnual,
    reservesAnnual,
    repairsMaintAnnual,
    mgmtFeePct: explicitMgmtFeePct,
    impliedMgmtFeePct,
    displayMgmtFeePct,
    useMgmtFeePct,
    mgmtHelpAnnual,
    isFlatMgmtHelp,
    wifiAnnual,
    camerasAnnual,
    rentalRegAnnual,
    snowLawnAnnual,
    turnoverAnnual,
    pestControlAnnual,
    legalAccountingAnnual,
    fixedAnnual,
    variableAnnual,
    totalExpensesAnnual,
    totalExpensesMonthly,
    laundry: laundryCalc,
    laundryNetAnnual,
    laundryNetMonthly,
    noiAnnual,
    noiMonthly,
    capRate: rate,
    value,
    lines,
    vacancyLine,
    costsOverlay,
    vacancyOverlayLine,
  };
  result.groups = groupOpexCalc(result);
  return result;
}

// Keep base.opex in sync when a user edits overlapping building assumptions in local what-if controls.
export function syncOpexOverride(base, field, value) {
  const next = { ...base, [field]: value };
  if (!hasOpex(base)) return next;
  const opex = { ...base.opex };
  const v = value === '' ? 0 : Math.max(0, +value || 0);
  if (field === 'vacancyPct') opex.vacancyPct = v;
  else if (field === 'taxes') opex.taxesAnnual = v;
  else if (field === 'insurance') opex.insuranceAnnual = v;
  else if (field === 'waterMo') opex.waterSewerTrashAnnual = v * 12;
  else if (field === 'waterBillBackPct') opex.waterBillBackPct = Math.min(100, v);
  else if (field === 'reservesPerUnit') opex.reservesPerUnitAnnual = v;
  else if (field === 'mgmtFeePct') {
    const parsed = parseOptionalMgmtFeePct(value);
    opex.mgmtFeePct = parsed;
    next.mgmtFeePct = parsed;
  }
  return { ...next, opex };
}
