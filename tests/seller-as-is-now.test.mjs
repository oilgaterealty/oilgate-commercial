import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sellerAsIsNow } from '../src/acquisitions/lib/dealplan.js';
import { LEGACY_DEAL_SLUG } from '../src/acquisitions/lib/legacyDeal.js';

const base = {
  rent: 1000, units: 10, valueCapRate: 9, emptyUnitUtilMo: 0,
  opex: {
    vacancyPct: 5, wifiAnnual: 1140, taxesAnnual: 13544, camerasAnnual: 200, mgmtHelpAnnual: 1200,
    snowLawnAnnual: 3000, turnoverAnnual: 1800, insuranceAnnual: 6500, repairsMaintPct: 8, waterBillBackPct: 75,
    pestControlAnnual: 2400, wifiRentAddPerUnit: 30, legalAccountingAnnual: 1200, reservesPerUnitAnnual: 450,
    waterSewerTrashAnnual: 12000, rentalRegPerUnitAnnual: 15, commonAreaUtilitiesAnnual: 1800,
  },
};

test('as-is value: $0 empty, and the literal (negative) value with one unit rented', () => {
  const r = sellerAsIsNow(base, {}, LEGACY_DEAL_SLUG);
  assert.equal(r.valueEmpty, 0);
  // 1 unit at $1,030 less 5% vacancy + water bill-back − full building costs = −$33,731/yr ÷ 9%.
  assert.equal(r.valueOneUnit, -374787);
  assert.ok(r.valueLines.some((l) => /Unit 9/.test(l)));
});

test('monthly loss is the empty building’s own bills, not our plan extras', () => {
  const r = sellerAsIsNow(base, {});
  // taxes 13,544 + insurance 6,500 + common utilities 1,800 + snow/lawn 3,000 + registration 150 (+ water when set) per year.
  const water = Number(base.opex?.waterSewerTrashAnnual || 0) || Number(base.waterMo || 0) * 12;
  assert.equal(r.monthlyLoss, Math.round((24994 + water) / 12));
  assert.ok(!r.lossLines.some((l) => /Wi-Fi|camera|management/i.test(l)));
});

test('no rent or no operating costs: nothing is made up', () => {
  assert.equal(sellerAsIsNow({ ...base, rent: 0 }, {}), null);
  assert.equal(sellerAsIsNow({ rent: 1000 }, {}), null);
});

test('seller offer card shows price "(or whatever you owe)", worth today and red monthly loss, and drops the old tiles', () => {
  const src = readFileSync(new URL('../src/acquisitions/views/Seller.jsx', import.meta.url), 'utf8');
  assert.match(src, /\(or whatever you owe\)/);
  assert.match(src, /What it’s worth today/);
  assert.match(src, /You’re losing each month/);
  assert.match(src, /border-red-300 bg-red-50/);
  for (const gone of ['Parcels & tenants', 'current occupants', 'Seller note held by you', "label: 'Existing Fahey loan'"]) {
    assert.ok(!src.includes(gone), gone);
  }
  assert.match(src, /'asIsNow'/);
  const sql = readFileSync(new URL('../supabase/migrations/0053_seller_as_is_now.sql', import.meta.url), 'utf8');
  assert.match(sql, /'asIsNow'/);
});

test('seller tiles: green for good numbers, red worth range on one line, reasons moved into See the math', () => {
  const src = readFileSync(new URL('../src/acquisitions/views/Seller.jsx', import.meta.url), 'utf8');
  assert.match(src, /key: 'price'[^\n]*tone: 'good'/);
  assert.match(src, /key: 'worth'[^\n]*tone: 'bad', nowrap: true/);
  assert.match(src, /Buyer pays <span className="text-emerald-700">3%<\/span>/);
  assert.match(src, /You pay <span className="font-semibold text-emerald-700">\$0<\/span>/);
  assert.match(src, /\{\(t\.why \|\| \[\]\)\.map/);
  assert.doesNotMatch(src, /detail: `\$0 empty\./);
});

test('Charlotte bridge ask carries no draw fee', () => {
  const sql = readFileSync(new URL('../supabase/migrations/0055_charlotte_no_draw_fee.sql', import.meta.url), 'utf8');
  assert.match(sql, /'bridgeDrawFee', 0/);
});

test('monthly loss counts existing lender loan payment and water', () => {
  const r = sellerAsIsNow(
    { units: 10, rent: 1000, valueCapRate: 9, opex: { taxesAnnual: 13544, insuranceAnnual: 6500, commonAreaUtilitiesAnnual: 1800, snowLawnAnnual: 3000, rentalRegPerUnitAnnual: 15, waterSewerTrashAnnual: 12000, vacancyPct: 5, repairsMaintPct: 8, reservesPerUnitAnnual: 450 } },
    { sellerLoanBalance: 275000, sellerLoanRate: 8, sellerLoanYears: 25 },
    LEGACY_DEAL_SLUG,
  );
  assert.equal(r.lossLines[0], 'Fahey Bank loan payment: $2,122/mo');
  assert.ok(r.lossLines.includes('Water, sewer and trash: $1,000/mo'));
  assert.equal(r.monthlyLoss, 5205);
  assert.ok(!r.lossLines.some((l) => /Before your/.test(l)));
  const named = sellerAsIsNow(
    { units: 10, rent: 1000, valueCapRate: 9, opex: { taxesAnnual: 13544, insuranceAnnual: 6500, commonAreaUtilitiesAnnual: 1800, snowLawnAnnual: 3000, rentalRegPerUnitAnnual: 15, waterSewerTrashAnnual: 12000, vacancyPct: 5, repairsMaintPct: 8, reservesPerUnitAnnual: 450 } },
    { sellerLoanBalance: 275000, sellerLoanRate: 8, sellerLoanYears: 25, sellerLoanLender: 'Sample Bank' },
  );
  assert.equal(named.lossLines[0], 'Sample Bank loan payment: $2,122/mo');
});
