import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chosenComps, ownerPickIds } from '../src/acquisitions/lib/v63.js';
import { buildPrivateFundingOptions } from '../src/acquisitions/lib/lenderModel.js';

const comps = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

test('chosen comps are the owner’s picks; all comps count until the owner picks', () => {
  assert.deepEqual(chosenComps(comps, []).map((c) => c.id), ['a', 'b', 'c']);
  const picks = [{ comp_id: 'a', picker_role: 'owner' }, { comp_id: 'c', picker_role: 'owner' }, { comp_id: 'b', picker_role: 'reviewer' }];
  assert.deepEqual(chosenComps(comps, picks).map((c) => c.id), ['a', 'c']);
  assert.deepEqual([...ownerPickIds(picks)], ['a', 'c']);
});

test('Comps screen starts others on the chosen comps and labels whose value it is', () => {
  const src = readFileSync(new URL('../src/acquisitions/views/Comps.jsx', import.meta.url), 'utf8');
  assert.match(src, /Value by \{viewName\}/);
  assert.match(src, /'chosen comps'/);
  assert.match(src, /'my picks'/);
  assert.match(src, /const inheriting = !isOwnerView && hasChosen && ownPicks\.length === 0;/);
  assert.match(src, /\['owner', 'realtor', 'reviewer', 'lender'\]\.includes\(role\)/);
});

test('private lender option cards lead with the real purchase price; title/closing is listed separately', () => {
  const opts = buildPrivateFundingOptions({ purchase: 275000, repairs: 145940, closing: 5500 });
  const byKey = Object.fromEntries(opts.map((o) => [o.key, o]));
  assert.equal(byKey.purchase_only.headline, 275000);
  assert.equal(byKey.purchase_only.closingExtra, 5500);
  assert.equal(byKey.purchase_and_rehab.headline, 275000 + 145940);
  assert.equal(byKey.rehab_only.headline, 145940);
  // The total funds ledger still adds title/closing as its own line.
  assert.equal(byKey.purchase_only.totalFunds, 280500);
  const lender = readFileSync(new URL('../src/acquisitions/views/Lender.jsx', import.meta.url), 'utf8');
  assert.match(lender, /money\(opt\.headline \?\? opt\.totalFunds\)/);
});
