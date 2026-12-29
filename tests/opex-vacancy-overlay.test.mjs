import test from 'node:test';
import assert from 'node:assert/strict';
import { computeOpex, groupOpexCalc } from '../src/acquisitions/lib/opex.js';

test('vacancy overlay displays the monthly deduction matching the annual rent line', () => {
  for (const wifiRentAddPerUnit of [0, 25]) {
    const calc = computeOpex({
      opex: { vacancyPct: 5, wifiRentAddPerUnit, sources: { vacancy: 'Vacancy assumption' } },
      units: 10,
      rentedUnits: 10,
      grossRentMonthly: 10000,
      applyVacancy: true,
    });
    const money = (value) => `$${Math.round(value).toLocaleString('en-US')}`;
    const expected = `Less 5% vacancy: ${money(calc.vacancyAnnual / 12)}/mo (Vacancy assumption)`;
    assert.equal(calc.vacancyOverlayLine, expected);
    assert.ok(!expected.includes(`${money(calc.effectiveRentMonthly)}/mo`));
    const vacancy = groupOpexCalc(calc).find((group) => group.key === 'rent-in')
      .items.find((item) => item.key === 'vacancy');
    assert.equal(vacancy.valueText, `−${money(calc.vacancyAnnual)}/yr`);
    assert.deepEqual(vacancy.overlay, [expected]);
    if (wifiRentAddPerUnit === 0) {
      assert.equal(calc.vacancyAnnual, 6000);
      assert.equal(calc.effectiveRentMonthly, 9500);
      assert.equal(expected, 'Less 5% vacancy: $500/mo (Vacancy assumption)');
    }
  }
});
