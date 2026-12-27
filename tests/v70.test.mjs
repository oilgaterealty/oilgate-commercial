import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canAccessDealPlan } from '../src/lib/site.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (path) => readFileSync(join(root, path), 'utf8');

test('Plans is merged under Owner Offers and owner plan code is never bundled into public/seller sites', () => {
  for (const kind of ['', 'owner', 'public']) for (const role of ['owner', 'lender', 'realtor', 'reviewer', 'seller', 'viewer']) {
    for (const preview of [true, false]) assert.equal(canAccessDealPlan(kind, role, preview), kind !== 'public' && role === 'owner' && !preview);
  }
  const owner = read('src/views/Owner.jsx');
  assert.doesNotMatch(owner, /\['plans', 'Plans'\]/);
  assert.match(owner, /tab === 'plans' \|\| tab === 'numbers'/);
  const offers = read('src/views/Offers.jsx');
  assert.match(offers, /import\.meta\.env\.VITE_SITE_KIND === 'public' \|\| import\.meta\.env\.VITE_SITE_KIND === 'seller'\s*\?\s*null/);
  assert.equal(existsSync(join(root, 'src/views/DealPlan.jsx')), false);
  assert.match(read('src/lib/dealplan.js'), /from\('commercial_settings'\)\.select\('value'\)\.eq\('key', `deal_plan:\$\{slug\}`\)\.maybeSingle\(\)/);
});

test('guest views never reference plan code; option links require the owner access guard', () => {
  for (const role of ['Lender', 'Realtor', 'Reviewer', 'Seller']) assert.doesNotMatch(read(`src/views/${role}.jsx`), /dealplan|DealPlan/);
  const offers = read('src/views/Offers.jsx');
  assert.match(offers, /owner && !onlyShared && canAccessDealPlan\(SITE_KIND, role, preview\)/);
  assert.match(offers, /data-owner-offer="1a"/);
  assert.match(offers, /data-owner-offer="1b"/);
});

test('every src file satisfies the wording rule', () => {
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)]);
  for (const file of walk(join(root, 'src'))) assert.doesNotMatch(readFileSync(file, 'utf8'), /AMHA|Section 8|group home|sublease/i, file);
});
