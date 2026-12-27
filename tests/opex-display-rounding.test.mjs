import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';
import React from 'react';
import * as JsxRuntime from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import * as opexLib from '../src/acquisitions/lib/opex.js';
import { computeOpex, groupOpexCalc, reconcileOpexGroups, roundDisplayDollars } from '../src/acquisitions/lib/opex.js';
import { money } from '../src/acquisitions/lib/dealmath.js';

const ROOT = process.cwd();
const expenseKeys = {
  fixed: ['taxes', 'insurance', 'waterSewerTrash', 'commonAreaUtilities'],
  upkeep: ['repairsMaint', 'reserves', 'turnover'],
  operations: ['mgmtHelp', 'wifi', 'cameras', 'rentalReg', 'snowLawn', 'pestControl', 'legalAccounting'],
};
const dollars = (text) => Number(text.replace(/[^0-9.]/g, ''));
const signedDollars = (text) => {
  const cleaned = String(text).replace(/−/g, '-').trim();
  const match = cleaned.match(/([+-]?)\s*\$\s*([\d,]+(?:\.\d+)?)/);
  assert.ok(match, `Expected dollar text, got "${text}"`);
  const value = Number(match[2].replace(/,/g, ''));
  const signed = match[1] === '-' ? -value : value;
  return signed === 0 ? 0 : signed;
};

function loadOperatingBreakdown({ expandAll = false } = {}) {
  const src = fs.readFileSync(path.join(ROOT, 'src/acquisitions/components/OperatingBreakdown.jsx'), 'utf8')
    .replace(/import\.meta\.env\.VITE_SITE_KIND/g, '""');
  const { code } = esbuild.transformSync(src, {
    loader: 'jsx',
    format: 'cjs',
    jsx: 'automatic',
    sourcefile: 'src/acquisitions/components/OperatingBreakdown.jsx',
  });
  const mod = { exports: {} };
  const ShellStub = {
    Card: ({ children }) => React.createElement('section', null, children),
    CardTitle: ({ children, aside }) => React.createElement('div', null, React.createElement('h2', null, children), aside),
    OverlayTrigger: ({ children }) => React.createElement('span', null, children),
    Abbr: ({ children, term }) => React.createElement('span', null, children || term),
  };
  const reactStub = expandAll
    ? {
        ...React,
        useState: () => [{
          'rent-in': true,
          'water-billback': true,
          laundry: true,
          fixed: true,
          upkeep: true,
          operations: true,
        }, () => {}],
      }
    : React;
  const fn = new Function('require', 'module', 'exports', code);
  fn((id) => {
    if (id === 'react') return reactStub;
    if (id === 'react/jsx-runtime') return JsxRuntime;
    if (id === './Shell.jsx') return ShellStub;
    if (id === '../lib/dealmath.js') return { money };
    if (id === '../lib/opex.js') return opexLib;
    throw new Error(`Unexpected import ${id}`);
  }, mod, mod.exports);
  return mod.exports.default;
}

function assertGroupChildrenReconcile(group) {
  const sub = signedDollars(group.subtotalText);
  if (group.key === 'rent-in') {
    const childSum = group.items.reduce((s, item) => s + signedDollars(item.valueText), 0);
    assert.equal(childSum, sub, `rent-in children sum ${childSum} != subtotal ${sub}`);
    return;
  }
  if (group.key === 'water-billback') {
    assert.equal(signedDollars(group.items[0].valueText), sub);
    return;
  }
  if (group.key === 'laundry') {
    const gross = signedDollars(group.items.find((i) => i.key === 'laundryGross').valueText);
    const costs = signedDollars(group.items.find((i) => i.key === 'laundryCosts').valueText);
    assert.equal(gross + costs, sub, `laundry ${gross} + (${costs}) != subtotal ${sub}`);
    return;
  }
  const childSum = group.items.reduce((s, item) => s + signedDollars(item.valueText), 0);
  assert.equal(childSum, sub, `${group.key} children sum ${childSum} != subtotal ${sub}`);
}

test('seven $100.49 Operations expenses display children totaling $703 without changing raw math', () => {
  const opex = {
    mgmtHelpAnnual: 100.49, wifiAnnual: 100.49, camerasAnnual: 100.49,
    rentalRegPerUnitAnnual: 100.49, snowLawnAnnual: 100.49,
    pestControlAnnual: 100.49, legalAccountingAnnual: 100.49,
  };
  const before = structuredClone(opex);
  const calc = computeOpex({ opex, units: 1, grossRentMonthly: 1000 });
  const group = calc.groups.find((g) => g.key === 'operations');
  assert.equal(group.subtotalText, '−$703/yr');
  assert.deepEqual(group.items.map((item) => dollars(item.valueText)), [101, 101, 101, 100, 100, 100, 100]);
  assert.equal(group.items.reduce((sum, item) => sum + dollars(item.valueText), 0), 703);
  assert.ok(Math.abs(calc.totalExpensesAnnual - 703.43) < 1e-9);
  assert.ok(Math.abs(calc.noiAnnual - 11296.57) < 1e-9);
  assert.deepEqual(opex, before);
});

test('all expense groups reconcile rounded children for fractional, whole and zero amounts', () => {
  for (const fraction of [0, 0.01, 0.49, 0.5, 0.51, 0.99]) {
    for (const [key, keys] of Object.entries(expenseKeys)) {
      const lines = keys.map((lineKey, index) => ({
        key: lineKey, label: lineKey, annual: index === 0 ? 0 : 100 + fraction,
        text: `Original assumption ${index}`,
      }));
      const calc = { lines, units: 1, rentedUnits: 1, grossMonthly: 0 };
      const before = structuredClone(calc);
      const group = groupOpexCalc(calc).find((g) => g.key === key);
      const rawSum = lines.reduce((sum, line) => sum + line.annual, 0);
      assert.equal(group.subtotalAnnual, -rawSum);
      assert.equal(dollars(group.subtotalText), Math.round(rawSum));
      assert.equal(group.items.reduce((sum, item) => sum + dollars(item.valueText), 0), Math.round(rawSum));
      assert.deepEqual(group.items.map((item) => item.key), keys);
      for (const [index, item] of group.items.entries()) {
        assert.ok(Math.abs(dollars(item.valueText) - lines[index].annual) < 1);
        assert.deepEqual(item.overlay, [lines[index].text]);
      }
      assert.deepEqual(calc, before);
      assert.deepEqual(groupOpexCalc(calc).find((g) => g.key === key), group);
    }
  }
});

test('verified $2 case: OperatingBreakdown group subtotals and children reconcile exactly to displayed NOI', () => {
  // 50000.6 + 500.6 - 20000.49 - 3000.49 - 5000.42 = 22499.8 (round -> 22500),
  // whereas independent per-group rounding gives 50001 + 501 - 20000 - 3000 - 5000 = 22502.
  const opex = {
    taxesAnnual: 14994.49,
    waterSewerTrashAnnual: 5006,
    waterBillBackPct: 10,
    reservesPerUnitAnnual: 300.049,
    wifiAnnual: 5000.42,
    vacancyPct: 0,
    repairsMaintPct: 0,
    capRate: 10,
  };
  const before = structuredClone(opex);
  const calc = computeOpex({
    opex,
    units: 10,
    rentedUnits: 10,
    grossRentMonthly: 50000.6 / 12,
    applyVacancy: false,
    capRate: 10,
  });

  assert.ok(Math.abs(calc.effectiveRentAnnual - 50000.6) < 1e-9);
  assert.ok(Math.abs(calc.waterBillBackAnnual - 500.6) < 1e-9);
  assert.ok(Math.abs(calc.totalExpensesAnnual - 28001.4) < 1e-9);
  assert.ok(Math.abs(calc.noiAnnual - 22499.8) < 1e-9);
  assert.deepEqual(opex, before);

  const groupSubtotalSum = calc.groups.reduce((s, g) => s + signedDollars(g.subtotalText), 0);
  assert.equal(groupSubtotalSum, 22500);
  assert.equal(groupSubtotalSum, roundDisplayDollars(calc.noiAnnual));

  for (const g of calc.groups) {
    assert.ok(Math.abs(signedDollars(g.subtotalText) - g.subtotalAnnual) < 1);
    assertGroupChildrenReconcile(g);
  }

  for (const expandAll of [false, true]) {
    const OperatingBreakdown = loadOperatingBreakdown({ expandAll });
    const html = renderToStaticMarkup(React.createElement(OperatingBreakdown, { calc, card: true }));
    const noiMatch = html.match(/data-opex-summary="noi"[\s\S]*?>([^<]*\$[\d,]+\/yr)</);
    assert.ok(noiMatch, 'NOI summary row must render');
    assert.equal(signedDollars(noiMatch[1]), 22500);

    const renderedSubs = [...html.matchAll(/data-opex-group="[^"]+"[\s\S]*?<button[\s\S]*?<span[^>]*>([^<]*\$[\d,]+\/yr)<\/span>/g)]
      .map((m) => signedDollars(m[1]));
    assert.equal(renderedSubs.length, 5);
    assert.equal(renderedSubs.reduce((s, v) => s + v, 0), 22500);
  }

  // Pre-built un-reconciled calc.groups passed into OperatingBreakdown also reconcile via reconcileOpexGroups.
  const staleCalc = {
    ...calc,
    groups: [
      { key: 'rent-in', label: 'Rent in', subtotalAnnual: 50000.6, subtotalText: '$50,001/yr', tone: 'default', items: [] },
      { key: 'water-billback', label: 'Water bill-back', subtotalAnnual: 500.6, subtotalText: '+$501/yr', tone: 'good', items: [] },
      { key: 'fixed', label: 'Fixed costs', subtotalAnnual: -20000.49, subtotalText: '−$20,000/yr', tone: 'default', items: [] },
      { key: 'upkeep', label: 'Upkeep', subtotalAnnual: -3000.49, subtotalText: '−$3,000/yr', tone: 'default', items: [] },
      { key: 'operations', label: 'Operations', subtotalAnnual: -5000.42, subtotalText: '−$5,000/yr', tone: 'default', items: [] },
    ],
  };
  const reconciled = reconcileOpexGroups(staleCalc.groups, staleCalc.noiAnnual);
  assert.equal(reconciled.reduce((s, g) => s + signedDollars(g.subtotalText), 0), 22500);
  const OperatingBreakdown = loadOperatingBreakdown();
  const staleHtml = renderToStaticMarkup(React.createElement(OperatingBreakdown, { calc: staleCalc }));
  const staleSubs = [...staleHtml.matchAll(/data-opex-group="[^"]+"[\s\S]*?<button[\s\S]*?<span[^>]*>([^<]*\$[\d,]+\/yr)<\/span>/g)]
    .map((m) => signedDollars(m[1]));
  assert.equal(staleSubs.reduce((s, v) => s + v, 0), 22500);
});

test('edge cases: negative NOI, fractional laundry net, Wi-Fi rent add, and tiny negative NOI ($0) reconcile cleanly', () => {
  const OperatingBreakdown = loadOperatingBreakdown({ expandAll: true });

  const cases = [
    {
      name: 'negative NOI with fractional expenses and negative fractional laundry',
      opex: {
        taxesAnnual: 15000.6,
        insuranceAnnual: 5000.6,
        reservesPerUnitAnnual: 300.06,
        wifiAnnual: 1200.6,
        vacancyPct: 5,
        repairsMaintPct: 8,
        capRate: 9,
      },
      laundry: {
        enabled: true, stacks: 1, loadsPerUnitPerWeek: 1, pricePerLoad: 1.5,
        utilityPerLoad: 0.45, cardSharePct: 55, cardFeePct: 3.7,
        readerFeesAnnual: 480.4, repairsPerStackAnnual: 250.4,
      },
      grossRentMonthly: 1500.37,
    },
    {
      name: 'positive fractional laundry with Wi-Fi rent add and fractional vacancy',
      opex: {
        taxesAnnual: 10000.49,
        waterSewerTrashAnnual: 4321.45,
        waterBillBackPct: 67,
        reservesPerUnitAnnual: 450.04,
        wifiRentAddPerUnit: 30,
        wifiAnnual: 1140.49,
        vacancyPct: 7,
        repairsMaintPct: 8,
        capRate: 9,
      },
      laundry: {
        enabled: true, stacks: 2, loadsPerUnitPerWeek: 3, pricePerLoad: 4,
        utilityPerLoad: 0.45, cardSharePct: 60, cardFeePct: 4.1,
        readerFeesAnnual: 480, repairsPerStackAnnual: 250,
      },
      grossRentMonthly: 9876.54,
    },
    {
      name: 'tiny negative NOI (-0.4) renders $0/yr without negative-zero sign',
      opex: {
        taxesAnnual: 1000.4,
        vacancyPct: 0,
        repairsMaintPct: 0,
        capRate: 9,
      },
      laundry: null,
      grossRentMonthly: 1000 / 12,
    },
  ];

  for (const c of cases) {
    const calc = computeOpex({
      opex: c.opex,
      laundry: c.laundry,
      units: 10,
      rentedUnits: 10,
      grossRentMonthly: c.grossRentMonthly,
      applyVacancy: true,
      capRate: c.opex.capRate,
    });
    const expectedNoi = roundDisplayDollars(calc.noiAnnual);
    const groupSum = calc.groups.reduce((s, g) => s + signedDollars(g.subtotalText), 0);
    assert.equal(groupSum, expectedNoi, `${c.name}: group sum ${groupSum} != NOI ${expectedNoi}`);
    for (const g of calc.groups) {
      assert.ok(Math.abs(signedDollars(g.subtotalText) - g.subtotalAnnual) < 1, `${c.name} group ${g.key}`);
      assertGroupChildrenReconcile(g);
    }
    const html = renderToStaticMarkup(React.createElement(OperatingBreakdown, { calc }));
    if (c.name.includes('-0.4')) {
      assert.doesNotMatch(html, /data-opex-summary="noi"[\s\S]*?−\$0\/yr/);
      assert.match(html, /data-opex-summary="noi"[\s\S]*?>\$0\/yr</);
    }
  }
});

test('OperatingBreakdown bold Value and tooltip equations agree from raw NOI with zero discrepancy', () => {
  const OperatingBreakdown = loadOperatingBreakdown();
  const renderWithTooltips = (calc) => {
    const before = structuredClone(calc);
    const captured = [];
    const Trigger = ({ children, lines = [] }) => {
      captured.push(...lines);
      return React.createElement('span', null, children);
    };
    const html = renderToStaticMarkup(React.createElement(OperatingBreakdown, { calc, card: true, Trigger }));
    assert.deepEqual(calc, before, 'rendering must not mutate calc');
    return { html, captured };
  };

  const assertReconciles = (render, label) => {
    const valMatch = render.html.match(/data-opex-summary="value"[\s\S]*?>([−-]?\$[\d,]+)<\/span>\s*<\/span>\s*<\/div>/);
    assert.ok(valMatch, `${label}: visible bold value must render`);
    const visibleVal = signedDollars(valMatch[1]);
    const eqLines = render.captured.filter((line) => /cap rate = /.test(line));
    assert.equal(eqLines.length, 2, `${label}: expected 2 tooltip equation lines`);
    for (const line of eqLines) {
      const match = line.match(/([−-]?\s*\$[\d,]+(?:\.\d+)?)\/yr ÷ (\d+(?:\.\d+)?)% cap rate = ([−-]?\s*\$[\d,]+)$/);
      assert.ok(match, `${label}: unexpected equation format: ${line}`);
      const parsedNoi = signedDollars(match[1]);
      const parsedCap = Number(match[2]);
      const parsedVal = signedDollars(match[3]);
      assert.equal(parsedVal, visibleVal, `${label}: tooltip RHS (${parsedVal}) must equal visible bold value (${visibleVal})`);
      assert.equal(
        roundDisplayDollars(Math.max(0, parsedNoi / (parsedCap / 100))),
        parsedVal,
        `${label}: tooltip arithmetic (${parsedNoi} / ${parsedCap}%) must equal ${parsedVal}`
      );
    }
    return { visibleVal, eqLines };
  };

  // 1. Verified Charlotte fractional NOI: 76906.24 / 0.09 = 854513.78 ($854,514)
  const verified = renderWithTooltips({
    noiAnnual: 76906.24,
    capRate: 9,
    value: 76906.24 / 0.09,
    groups: [],
  });
  assertReconciles(verified, 'charlotte fractional NOI');
  assert.ok(verified.captured.includes('$76,906.24/yr ÷ 9% cap rate = $854,514'));
  assert.ok(verified.captured.includes('NOI $76,906.24/yr ÷ 9% cap rate = $854,514'));
  assert.ok(!verified.captured.some((line) => line.includes('$854,511')));
  assert.match(verified.html, /data-opex-summary="value"[\s\S]*?>\$854,514</);

  // 2. Detector example: 50000.49 / 0.09 = 555561.00 ($555,561)
  const detector = renderWithTooltips({
    noiAnnual: 50000.49,
    capRate: 9,
    value: 50000.49 / 0.09,
    groups: [],
  });
  assertReconciles(detector, 'detector fractional NOI');
  assert.ok(detector.captured.includes('$50,000.49/yr ÷ 9% cap rate = $555,561'));
  assert.ok(detector.captured.includes('NOI $50,000.49/yr ÷ 9% cap rate = $555,561'));

  // 3. Whole-dollar NOI stays formatted without trailing .00
  const whole = renderWithTooltips({
    noiAnnual: 50000,
    capRate: 9,
    value: 50000 / 0.09,
    groups: [],
  });
  assertReconciles(whole, 'whole-dollar NOI');
  assert.ok(whole.captured.includes('$50,000/yr ÷ 9% cap rate = $555,556'));
  assert.ok(whole.captured.includes('NOI $50,000/yr ÷ 9% cap rate = $555,556'));

  // 4. Extreme 0.1% cap rate floor with sub-cent fractional NOI
  for (const [noiAnnual, expectedVal] of [[50000.0049, 50000005], [50000.494, 50000494]]) {
    const lowCap = renderWithTooltips({
      noiAnnual,
      capRate: 0.1,
      value: noiAnnual / 0.001,
      groups: [],
    });
    const { visibleVal } = assertReconciles(lowCap, `0.1% cap rate (${noiAnnual})`);
    assert.equal(visibleVal, expectedVal);
  }

  // 5. Real computeOpex fractional NOI with fractional laundry card fees at 9% cap rate
  const realCalc = computeOpex({
    opex: {
      taxesAnnual: 13544,
      insuranceAnnual: 6500,
      waterSewerTrashAnnual: 12000,
      vacancyPct: 5,
      repairsMaintPct: 8,
      capRate: 9,
    },
    laundry: {
      enabled: true,
      stacks: 2,
      loadsPerUnitPerWeek: 3,
      pricePerLoad: 4,
      utilityPerLoad: 0.45,
      cardSharePct: 60,
      cardFeePct: 4.1,
      readerFeesAnnual: 480,
      repairsPerStackAnnual: 250,
    },
    units: 10,
    rentedUnits: 10,
    grossRentMonthly: 9876.54,
    applyVacancy: true,
    capRate: 9,
  });
  const realRender = renderWithTooltips(realCalc);
  assertReconciles(realRender, 'real computeOpex');

  // 6. Negative fractional NOI floors value and equation RHS at $0
  const negative = renderWithTooltips({
    noiAnnual: -12000.4,
    capRate: 9,
    value: 0,
    groups: [],
  });
  assertReconciles(negative, 'negative NOI');
  assert.ok(negative.captured.includes('−$12,000/yr ÷ 9% cap rate = $0'));
  assert.ok(negative.captured.includes('NOI −$12,000/yr ÷ 9% cap rate = $0'));

  // 7. Tiny negative NOI (-0.4) renders $0/yr without negative-zero sign
  const tinyNeg = renderWithTooltips({
    noiAnnual: -0.4,
    capRate: 9,
    value: 0,
    groups: [],
  });
  assertReconciles(tinyNeg, 'tiny negative NOI');
  assert.ok(tinyNeg.captured.includes('$0/yr ÷ 9% cap rate = $0'));
  assert.ok(!tinyNeg.captured.some((line) => line.includes('−$0')));

  // 8. Invalid cap rate shows guidance tooltip and renders '—'
  const invalid = renderWithTooltips({
    noiAnnual: 50000,
    capRate: 0,
    value: 0,
    groups: [],
  });
  assert.ok(invalid.captured.includes('Enter a valid cap rate (0.1%–30%)'));
  assert.match(invalid.html, /data-opex-summary="value"[\s\S]*?>—</);
});
