// Math Watch Layer 1 (property-based): fast-check fuzzing over operating/opex/laundry,
// takeout LTV/DSCR caps, monthlyPlan cash-flow conservation, and what-if rent/unit grids.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';

import { computeTakeout, operating } from '../src/acquisitions/lib/dealmath.js';
import { computeLaundry, computeOpex, groupOpexCalc, roundDisplayDollars } from '../src/acquisitions/lib/opex.js';
import { monthlyPlan } from '../src/acquisitions/lib/dealplan.js';
import { whatIfGrid, whatIfViews } from '../src/acquisitions/lib/rangeValue.js';
import { resolveRealtorFee, resolveRealtorLeaseUp } from '../src/acquisitions/lib/realtorFee.js';
import { buildDealSnapshot } from '../src/acquisitions/lib/dealSnapshot.js';

test('lease-up split conserves pay and maxima track rent, units and refi amount', () => {
  fc.assert(fc.property(fc.integer({ min: 0, max: 10000 }), fc.integer({ min: -5, max: 30 }), fc.integer({ min: 0, max: 50000 }), (rent, units, refiAmount) => {
    const base = { rent, realtorFeeAmount: refiAmount, realtorFeeTiming: 'closing' };
    const pay = resolveRealtorLeaseUp(base, units);
    assert.equal(pay.units, Math.min(10, Math.max(0, units)));
    assert.equal(pay.standardPerUnit, Math.round(rent / 2));
    assert.equal(pay.moveIn + pay.thirdMonth, pay.standardPerUnit);
    assert.ok(Math.abs(pay.moveIn - pay.thirdMonth) <= 1);
    assert.equal(pay.bonusPerUnit - pay.standardPerUnit, 100);
    assert.equal(pay.standardMax, pay.standardPerUnit * pay.units);
    assert.equal(pay.bonusMax, pay.bonusPerUnit * pay.units);
    assert.equal(pay.combinedMax, refiAmount + pay.bonusMax);
    assert.ok(resolveRealtorLeaseUp({ ...base, rent: rent + 100 }, units).combinedMax >= pay.combinedMax);
  }), { numRuns: 200 });
});

test('payout cost and cash conservation for both timings across purchase, refi fee and rent ranges', () => {
  fc.assert(fc.property(fc.integer({ min: 10000, max: 2000000 }), fc.integer({ min: 0, max: 50000 }), fc.integer({ min: 500, max: 2500 }), fc.boolean(), (price, amount, rent, closing) => {
    const base = { purchasePrice: price, units: 10, rent, value: 900000, realtorFeeTiming: closing ? 'closing' : 'refi', realtorFeeAmount: amount, opex: CHARLOTTE_OPEX };
    const fee = resolveRealtorFee(base);
    assert.equal(fee.standard, Math.round(price * 0.03));
    const zero = buildDealSnapshot({ base: { ...base, realtorFeeTiming: 'refi', realtorFeeAmount: 0 } });
    const paid = buildDealSnapshot({ base });
    for (const key of ['plan1A', 'plan1B']) {
      assert.ok(Math.abs(paid[key].metrics.totalCostIn - zero[key].metrics.totalCostIn - fee.amount) < 1e-6);
      assert.ok(Math.abs(zero[key].metrics.netCashOut - paid[key].metrics.netCashOut - fee.amount) < 1e-6);
      assert.equal(paid[key].metrics.dscr, zero[key].metrics.dscr);
      assert.equal(paid[key].metrics.cashFlowMo, zero[key].metrics.cashFlowMo);
      const m = paid[key].metrics;
      if (m.cashLeftIn > 0) assert.ok(Math.abs(m.cashOnCashPct - m.cashFlowAnnual / m.cashLeftIn * 100) < 1e-6);
    }
  }), { numRuns: 100 });
});

const CHARLOTTE_OPEX = {
  taxesAnnual: 13544,
  insuranceAnnual: 6500,
  waterSewerTrashAnnual: 12000,
  commonAreaUtilitiesAnnual: 1800,
  wifiAnnual: 1140,
  camerasAnnual: 200,
  mgmtHelpAnnual: 1200,
  snowLawnAnnual: 3000,
  rentalRegPerUnitAnnual: 15,
  reservesPerUnitAnnual: 450,
  vacancyPct: 5,
  repairsMaintPct: 8,
  wifiRentAddPerUnit: 30,
  waterBillBackPct: 75,
  capRate: 9,
};

const CHARLOTTE_LAUNDRY = {
  enabled: true,
  stacks: 2,
  loadsPerUnitPerWeek: 3,
  pricePerLoad: 4,
  utilityPerLoad: 0.45,
  cardSharePct: 60,
  cardFeePct: 4,
  readerFeesAnnual: 480,
  repairsPerStackAnnual: 250,
};

const near = (a, b, tol = 0.05) => Math.abs(a - b) <= tol;
const isFiniteNum = (v) => typeof v === 'number' && Number.isFinite(v);

test('property: operating(), computeOpex(), and computeLaundry() conserve NOI and remain monotonic', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 780, max: 1150 }),
      fc.integer({ min: 0, max: 10 }),
      fc.integer({ min: 0, max: 15 }),
      fc.integer({ min: 0, max: 100 }),
      fc.double({ min: 6.5, max: 11.5, noNaN: true }),
      (rent, rentedUnits, vacancyPct, billBackPct, capRate) => {
        const opex = { ...CHARLOTTE_OPEX, vacancyPct, waterBillBackPct: billBackPct, capRate };
        const calc = computeOpex({
          opex,
          laundry: CHARLOTTE_LAUNDRY,
          units: 10,
          rentedUnits,
          grossRentMonthly: rentedUnits * rent,
          applyVacancy: true,
          capRate,
        });

        assert.ok(calc, 'computeOpex should return object');
        for (const v of [
          calc.grossMonthly,
          calc.effectiveRentMonthly,
          calc.waterBillBackMonthly,
          calc.laundryNetMonthly,
          calc.totalExpensesMonthly,
          calc.noiMonthly,
          calc.noiAnnual,
          calc.value,
        ]) {
          assert.ok(isFiniteNum(v), `non-finite opex field: ${v}`);
        }

        const expectedNoiMo =
          calc.effectiveRentMonthly +
          calc.waterBillBackMonthly +
          calc.laundryNetMonthly -
          calc.totalExpensesMonthly;
        assert.ok(near(calc.noiMonthly, expectedNoiMo, 0.02), `NOI mismatch ${calc.noiMonthly} vs ${expectedNoiMo}`);
        assert.ok(near(calc.noiAnnual, calc.noiMonthly * 12, 0.1));

        // Operating wrapper parity
        const op = operating({
          units: 10,
          rent,
          vacancyPct,
          valueCapRate: capRate,
          opex,
          laundry: CHARLOTTE_LAUNDRY,
        });
        assert.ok(isFiniteNum(op.noi) && isFiniteNum(op.gpr) && isFiniteNum(op.egi));

        // Higher rent strictly increases NOI when at least 1 unit rented and vacancy < 100
        if (rentedUnits > 0 && vacancyPct < 100) {
          const higher = computeOpex({
            opex,
            laundry: CHARLOTTE_LAUNDRY,
            units: 10,
            rentedUnits,
            grossRentMonthly: rentedUnits * (rent + 50),
            applyVacancy: true,
            capRate,
          });
          assert.ok(higher.noiMonthly > calc.noiMonthly, 'higher rent must increase NOI');
        }

        // Higher water bill-back increases NOI when at least 1 unit is rented
        if (rentedUnits > 0 && billBackPct < 100) {
          const higherWb = computeOpex({
            opex: { ...opex, waterBillBackPct: Math.min(100, billBackPct + 10) },
            laundry: CHARLOTTE_LAUNDRY,
            units: 10,
            rentedUnits,
            grossRentMonthly: rentedUnits * rent,
            applyVacancy: true,
            capRate,
          });
          assert.ok(higherWb.noiMonthly >= calc.noiMonthly, 'higher water bill-back must not lower NOI');
        }

        const laundry = computeLaundry(CHARLOTTE_LAUNDRY, rentedUnits);
        assert.ok(near(laundry.netAnnual, laundry.grossAnnual - laundry.costsAnnual, 0.01));
      }
    ),
    { numRuns: 150 }
  );
});

test('property: computeTakeout() obeys min(LTV, DSCR) caps and rate monotonicity', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 20000, max: 140000 }),
      fc.integer({ min: 300000, max: 1500000 }),
      fc.double({ min: 5, max: 12, noNaN: true }),
      fc.integer({ min: 65, max: 85 }),
      fc.double({ min: 1.15, max: 1.45, noNaN: true }),
      (noiAnnual, value, refiRate, refiLtv, refiDscr) => {
        const t = computeTakeout({
          noiAnnual,
          value,
          refiRate,
          refiYears: 25,
          refiLtv,
          refiDscr,
          refiFeesPct: 1.5,
          refiFeesFlat: 2500,
        });
        assert.ok(isFiniteNum(t.fundedLoan) && t.fundedLoan >= 0);
        assert.ok(isFiniteNum(t.ltvCapacity) && isFiniteNum(t.dscrCapacity));
        assert.ok(t.fundedLoan <= t.ltvCapacity + 1, `loan ${t.fundedLoan} > ltvCapacity ${t.ltvCapacity}`);
        assert.ok(t.fundedLoan <= t.dscrCapacity + 1, `loan ${t.fundedLoan} > dscrCapacity ${t.dscrCapacity}`);
        assert.ok(near(t.fundedLoan, Math.min(t.ltvCapacity, t.dscrCapacity), 1), 'fundedLoan should match min(ltvCapacity, dscrCapacity)');

        const higherRate = computeTakeout({
          noiAnnual,
          value,
          refiRate: refiRate + 1.5,
          refiYears: 25,
          refiLtv,
          refiDscr,
          refiFeesPct: 1.5,
          refiFeesFlat: 2500,
        });
        assert.ok(higherRate.dscrCapacity <= t.dscrCapacity + 0.01, 'higher rate must not raise DSCR capacity');
      }
    ),
    { numRuns: 150 }
  );
});

test('property: monthlyPlan() conserves row cash flows and has no NaN/false-payoff across structures', () => {
  const structures = fc.constantFrom('seller_rehab', 'master_lease', 'partnership', 'wrap');
  fc.assert(
    fc.property(
      structures,
      fc.integer({ min: 780, max: 1115 }),
      fc.double({ min: 5, max: 14, noNaN: true }),
      fc.integer({ min: 65, max: 85 }),
      fc.integer({ min: 0, max: 40000 }),
      (structure, rent, lenderRate, refiLtv, contingency) => {
        const base = {
          units: 10,
          rent,
          vacancyPct: 5,
          taxes: 13544,
          insurance: 6500,
          waterMo: 1000,
          reservesPerUnit: 450,
          valueCapRate: 9,
          purchasePrice: 275000,
          refiRate: 7.25,
          refiYears: 25,
          refiLtv,
          refiDscr: 1.25,
          opex: CHARLOTTE_OPEX,
          laundry: CHARLOTTE_LAUNDRY,
        };
        const plan = {
          refiMonth: 12,
          months: 18,
          sellerLoanBalance: 275000,
          sellerLoanRate: 6.5,
          sellerLoanYears: 25,
          lenderRate,
          lenderPoints: 1,
          contingency,
          opex: CHARLOTTE_OPEX,
          laundry: CHARLOTTE_LAUNDRY,
          costs: [{ label: 'Work', cost: 25000 + contingency, start: 0, end: 2 }],
          units: Array.from({ length: 10 }, (_, idx) => ({
            id: String(idx + 1),
            rehab: 3000,
            ready: idx === 0 ? 0 : idx * 2,
            occupied: idx === 0,
          })),
        };
        const inputsByStructure = {
          seller_rehab: { sellerFund: 150000, buyerSplitPct: 50, fillTarget: 10, closing: 5000 },
          master_lease: { price: 325000, payment: 2200, creditPct: 25, sellerAdvances: 10000, exerciseClosing: 5000 },
          partnership: { buyout: 325000, stepUp: 2400, monthsToBuyout: 12, sellerAdvances: 10000, closing: 5000 },
          wrap: { price: 325000, note: 275000, rate: 6.5, amortYears: 25, billsFromRent: true },
        };

        const res = monthlyPlan(structure, inputsByStructure[structure], base, plan);
        assert.ok(Array.isArray(res.rows) && res.rows.length === 18);

        for (const r of res.rows) {
          for (const v of [r.collected, r.mgmt, r.fixed, r.noi, r.seller, r.bank, r.interest, r.costTotal, r.fromPool, r.draw, r.keeps, r.cumulative]) {
            assert.ok(isFiniteNum(v), `non-finite row value in ${structure} m=${r.month}: ${v}`);
          }
          // Conservation check for standard rows (excluding wrap billsFromRent carried-bills deferral through refi month)
          if (!(structure === 'wrap' && inputsByStructure.wrap.billsFromRent && r.month <= 12)) {
            const refiExtra = r.refi && r.refi.left > 0 ? r.refi.left : 0;
            if (structure !== 'seller_rehab') {
              const lhs = r.noi - r.reserves - r.seller - r.bank - r.interest - r.costTotal + r.fromPool + (r.draw - r.points) + refiExtra;
              assert.ok(near(lhs, r.keeps, 1.5), `${structure} m=${r.month} row cash mismatch ${lhs} vs ${r.keeps}`);
            } else {
              // In seller_rehab, extra cash after sellerLoan + interest is split between seller and buyer (keeps)
              const grossCashIn = r.noi - r.reserves - r.bank - r.interest - r.costTotal + r.fromPool + (r.draw - r.points) + refiExtra;
              assert.ok(near(grossCashIn - r.seller, r.keeps, 1.5), `seller_rehab m=${r.month} mismatch ${grossCashIn - r.seller} vs ${r.keeps}`);
            }
          }
        }

        if (res.exit && res.exit.left < 0) {
          assert.ok(res.totals.buyerCashTotal >= -res.exit.left - 1, 'shortfall at refi must add to buyerCashTotal');
        }
      }
    ),
    { numRuns: 150 }
  );
});

test('property: whatIfViews() and whatIfGrid() produce finite monotonic results', () => {
  const sampleData = {
    ourRent: 1000,
    capRate: 9,
    allIn: 450000,
    caps: [8, 9, 10],
    marketRange: {
      low: 850,
      high: 1150,
      defaultRent: 1000,
      units: 10,
      capRate: 9,
      allIn: 450000,
      opex: CHARLOTTE_OPEX,
      laundry: CHARLOTTE_LAUNDRY,
    },
    views: [
      { key: 'asis', label: 'As is', rented: 1, total: 10, rentMo: 1000, costsMo: 3000, netYr: -24000, value: 0 },
      { key: 'after', label: 'Full', rented: 10, total: 10, rentMo: 9500, costsMo: 4000, netYr: 66000, value: 733333 },
    ],
  };

  fc.assert(
    fc.property(fc.integer({ min: 780, max: 1150 }), (rent) => {
      const views = whatIfViews(sampleData, rent);
      const viewsHigher = whatIfViews(sampleData, rent + 25);
      const afterLo = views.find((v) => v.key === 'after');
      const afterHi = viewsHigher.find((v) => v.key === 'after');
      assert.ok(isFiniteNum(afterLo.value) && isFiniteNum(afterLo.netYr));
      assert.ok(afterHi.value > afterLo.value, 'higher rent must increase stabilized value');

      const grid = whatIfGrid(sampleData, rent);
      assert.ok(Array.isArray(grid) && grid.length > 0);
      for (let i = 1; i < grid.length; i++) {
        assert.ok(grid[i].rent > grid[i - 1].rent);
        assert.ok(grid[i].cells[0].value >= grid[i - 1].cells[0].value);
      }
    }),
    { numRuns: 120 }
  );
});

const parseSignedDollars = (text) => {
  const cleaned = String(text).replace(/−/g, '-').trim();
  const m = cleaned.match(/([+-]?)\s*\$\s*([\d,]+(?:\.\d+)?)/);
  assert.ok(m, `Expected dollar amount in "${text}"`);
  const n = Number(m[2].replace(/,/g, ''));
  const signed = m[1] === '-' ? -n : n;
  return signed === 0 ? 0 : signed;
};

test('property: groupOpexCalc() subtotals and children always reconcile to rounded NOI', () => {
  fc.assert(
    fc.property(
      fc.double({ min: 0, max: 20000, noNaN: true }),
      fc.integer({ min: 0, max: 20 }),
      fc.double({ min: 0, max: 15000, noNaN: true }),
      fc.integer({ min: 0, max: 100 }),
      fc.integer({ min: 0, max: 60 }),
      fc.boolean(),
      fc.double({ min: 0.5, max: 6, noNaN: true }),
      fc.double({ min: 0, max: 15000, noNaN: true }),
      fc.double({ min: 0, max: 1500, noNaN: true }),
      fc.double({ min: 0, max: 5000, noNaN: true }),
      (grossRentMonthly, vacancyPct, waterSewerTrashAnnual, waterBillBackPct, wifiRentAddPerUnit, laundryEnabled, pricePerLoad, taxesAnnual, reservesPerUnitAnnual, wifiAnnual) => {
        const opex = {
          taxesAnnual,
          insuranceAnnual: 4321.45,
          waterSewerTrashAnnual,
          waterBillBackPct,
          commonAreaUtilitiesAnnual: 678.49,
          reservesPerUnitAnnual,
          vacancyPct,
          repairsMaintPct: 8,
          mgmtHelpAnnual: 1234.56,
          wifiAnnual,
          wifiRentAddPerUnit,
          turnoverAnnual: 777.49,
          pestControlAnnual: 333.49,
          legalAccountingAnnual: 444.49,
          capRate: 9,
        };
        const laundry = {
          enabled: laundryEnabled,
          stacks: 2,
          loadsPerUnitPerWeek: 3,
          pricePerLoad,
          utilityPerLoad: 0.45,
          cardSharePct: 60,
          cardFeePct: 4,
          readerFeesAnnual: 480.49,
          repairsPerStackAnnual: 250.49,
        };
        const calc = computeOpex({
          opex,
          laundry,
          units: 10,
          rentedUnits: 10,
          grossRentMonthly,
          applyVacancy: true,
          capRate: 9,
        });
        const groups = groupOpexCalc(calc);
        const subtotalSum = groups.reduce((s, g) => s + parseSignedDollars(g.subtotalText), 0);
        const expectedNoi = roundDisplayDollars(calc.noiAnnual);
        assert.equal(subtotalSum, expectedNoi, `group sum ${subtotalSum} != rounded NOI ${expectedNoi}`);

        for (const g of groups) {
          const displayedSub = parseSignedDollars(g.subtotalText);
          assert.ok(Math.abs(displayedSub - g.subtotalAnnual) < 1, `${g.key}: ${displayedSub} vs ${g.subtotalAnnual}`);
          if (g.key === 'water-billback') {
            assert.equal(parseSignedDollars(g.items[0].valueText), displayedSub);
          } else if (g.key === 'laundry') {
            const gross = parseSignedDollars(g.items.find((i) => i.key === 'laundryGross').valueText);
            const costs = parseSignedDollars(g.items.find((i) => i.key === 'laundryCosts').valueText);
            assert.equal(gross + costs, displayedSub);
          } else {
            const itemSum = g.items.reduce((s, item) => s + parseSignedDollars(item.valueText), 0);
            assert.equal(itemSum, displayedSub, `${g.key} children ${itemSum} != subtotal ${displayedSub}`);
          }
        }
      },
    ),
    { numRuns: 200 },
  );
});
