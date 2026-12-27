import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLeadStory, evaluate, money } from '../src/acquisitions/lib/dealmath.js';

test('refinance story displays the same fees deducted from net proceeds', () => {
  for (const useOpex of [false, true]) {
    for (const refiFeesFlat of [undefined, null, '', 0, 15000]) {
      for (const refiFeesPct of [0, 2]) {
        const base = {
          units: 10, rent: 1200, value: 1000000,
          refiRate: 7.5, refiYears: 30, refiLtv: 75, refiDscr: 1.25,
          refiFeesFlat, refiFeesPct, refiReserve: 0,
          ...(useOpex ? { opex: {} } : {}),
        };
        if (refiFeesFlat === undefined) delete base.refiFeesFlat;
        const before = structuredClone(base);
        const result = evaluate('wrap', { note: 300000, rate: 6, closing: 5000 }, base);
        const o = result.operating;
        assert.equal(Boolean(o.opexCalc), useOpex);
        const expectedFees = o.refiLoan * refiFeesPct / 100 + (Number(refiFeesFlat) || 0);
        assert.ok(Math.abs(o.refiLoan - expectedFees - o.refiNet) < 0.000001);
        for (const role of ['owner', 'realtor', 'reviewer', 'lender', 'seller', 'public']) {
          const story = buildLeadStory('wrap', result, { base, role });
          const step = story.steps.find((s) => s.title === 'Refinance');
          const feeLine = step.lines.find((line) => line.label === 'Refi fees');
          assert.equal(feeLine?.value, expectedFees > 0 ? money(expectedFees) : undefined);
          const loanLine = step.lines.find((line) => line.label === 'Loan');
          assert.ok(loanLine.overlay.some((text) => text.endsWith(`− ${money(expectedFees)} refi fees = ${money(o.refiNet)} net.`)));
          assert.ok(step.lines.at(-1).overlay.includes(`${money(o.refiNet)} net loan − ${money(300000)} seller − ${money(5000)} closing = ${money(o.refiNet - 305000)}.`));
        }
        assert.deepEqual(base, before);
      }
    }
  }
});
