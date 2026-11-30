import test from 'node:test';
import assert from 'node:assert/strict';
import { computeOpex, groupOpexCalc } from '../src/lib/opex.js';

const expenseKeys = {
  fixed: ['taxes', 'insurance', 'waterSewerTrash', 'commonAreaUtilities'],
  upkeep: ['repairsMaint', 'reserves', 'turnover'],
  operations: ['mgmtHelp', 'wifi', 'cameras', 'rentalReg', 'snowLawn', 'pestControl', 'legalAccounting'],
};
const dollars = (text) => Number(text.replace(/[^0-9.]/g, ''));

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
