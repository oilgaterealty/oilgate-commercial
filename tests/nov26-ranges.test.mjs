// Nov 26: realtor sees building facts only; market rent range for lender and owner; value range; unknown rent counts as $0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rentValue } from '../src/acquisitions/lib/dealplan.js';
import { rangeValue } from '../src/acquisitions/lib/rangeValue.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');
const BASE = { rent: 1000, value: 500000, taxes: 12000, insurance: 6000, waterMo: 800, vacancyPct: 7, reservesPerUnit: 450, valueCapRate: 9, emptyUnitUtilMo: 60 };
const PLAN = { units: [{ id: '1', rehab: 1000 }, { id: '2', rehab: 1000, occupied: true }, ...Array.from({ length: 8 }, (_, i) => ({ id: String(i + 3), rehab: 1000 }))], contingency: 1000, marketRent: { low: 900, high: 1100, source: 'owner note' } };

test('a rented unit with no known rent counts as $0 today', () => {
  const rv = rentValue(BASE, PLAN, {});
  assert.equal(rv.units.find((u) => u.id === '2').rentToday, 0);
  assert.doesNotMatch(JSON.stringify(rv.views[0].rentOverlay), /not entered/);
});

test('value range: floor is the locked value, top is value after repairs; market range carries no source', () => {
  const rv = rentValue(BASE, PLAN, {});
  assert.equal(rv.valueRange.low, 500000);
  assert.ok(Math.abs(rv.valueRange.high - rv.views[1].value) < 1e-6);
  assert.equal(rv.marketRange.low, 900);
  assert.equal(rv.marketRange.high, 1100);
  assert.doesNotMatch(JSON.stringify(rv), /owner note/);
  assert.equal(rentValue(BASE, { ...PLAN, marketRent: null }, {}).marketRange, null);
  const atLow = rangeValue(rv.marketRange, 900);
  assert.ok(rangeValue(rv.marketRange, 1100) > atLow && atLow > 0);
});

test('market range shows for lender and owner, not the reviewer', () => {
  assert.match(read('src/acquisitions/views/Lender.jsx'), /<RentValue data=\{effectiveGuide\.rentValue\} showMarket hideUnits\b/);
  assert.doesNotMatch(read('src/acquisitions/views/Reviewer.jsx'), /showMarket/);
  assert.match(read('src/acquisitions/components/OwnerRentValue.jsx'), /showMarket[\s\S]*sourceLines=\{model\.plan\.marketRent\?\.source/);
  const mig = read('supabase/migrations/0024_note_waits_market_range.sql');
  assert.match(mig, /if r = 'reviewer' and g is not null then g := g #- '\{rentValue,marketRange\}'/);
  assert.match(mig, /'noteWaits', t->'noteWaits'/);
});

test('realtor overview: short phone-first overview with cover, lead offer, units, repair budget, status and next step (no repeated address)', () => {
  const r = read('src/acquisitions/views/Realtor.jsx');
  assert.match(r, /<Cover items=\{gallery\.items\} compact/);
  assert.doesNotMatch(r.slice(r.indexOf('function RealtorOverview'), r.indexOf('export default function Realtor')), />Address</);
  assert.match(r, />Post-rehab leasing</);
  assert.match(r, />Off-market tracked</);
  assert.match(r, />Repair budget</);
  assert.match(r, />Buyer’s plans</);
  assert.doesNotMatch(r, />Next step</);
  assert.doesNotMatch(r, /Not shared yet/i);
  assert.doesNotMatch(read('src/acquisitions/views/Dashboard.jsx'), /sub=\{|sub="/);
});

test('lender page: no unit-by-unit table, identical views merge, terms before the plan, no buyer net in shared tables', async () => {
  const { mergeViews } = await import('../src/acquisitions/components/RentValue.jsx').catch(() => ({}));
  const lender = read('src/acquisitions/views/Lender.jsx');
  assert.ok(lender.indexOf("['terms', 'Your Terms']") < lender.indexOf("['plan', 'The Plan']"));
  assert.ok(lender.indexOf('id="sec-terms"') < lender.indexOf('id="sec-plan"'));
  assert.match(read('src/acquisitions/components/UnitsRentedGuide.jsx'), /\{!shared && <th scope="col" className="px-3 py-2\.5">\{v\.youNet\}<\/th>\}/);
  assert.match(read('src/acquisitions/components/RentValue.jsx'), /export function mergeViews/);
  assert.match(read('src/acquisitions/views/LenderTerms.jsx'), />Bridge<|label:\s*'Bridge'/);
  assert.match(read('src/acquisitions/views/LenderTerms.jsx'), /label:\s*'Private'/);
  assert.match(read('src/acquisitions/views/LenderTerms.jsx'), /label:\s*'DSCR'/);
  assert.doesNotMatch(read('src/acquisitions/views/LenderTerms.jsx'), /Your name/);
  assert.match(read('src/acquisitions/views/LenderTerms.jsx'), /resolveLenderIdentity/);
  void mergeViews;
});

test('realtor file access is owner-controlled; people show who has opened their page', () => {
  const sql = read('supabase/migrations/0026_realtor_file_audience.sql');
  assert.match(sql, /array_append\(coalesce\(audience, '\{\}'::text\[\]\), 'realtor'\)/);
  assert.doesNotMatch(sql, /array\['owner'::text, 'realtor'::text, 'guest'::text\]/);
  assert.match(sql, /'reviewer'::text, 'lender'::text, 'viewer'::text, 'realtor'::text\]\)\) and \(public\.commercial_member_role\(deal_id\) = any \(audience\)\)/);
  assert.match(read('src/acquisitions/components/Files.jsx'), /\['realtor', 'Realtor'\]/);
  const owner = read('src/acquisitions/views/Owner.jsx');
  assert.match(owner, /\.eq\('kind', 'view'\)/);
  assert.match(owner, /Not opened yet/);
});
