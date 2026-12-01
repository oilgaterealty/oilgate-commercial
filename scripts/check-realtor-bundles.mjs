import { readFileSync, readdirSync, statSync } from 'node:fs';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const walk = (dir) => readdirSync(dir).flatMap((name) => {
  const path = `${dir}/${name}`;
  return statSync(path).isDirectory() ? walk(path) : [path];
});
for (const kind of ['seller', 'public', 'owner']) {
  const files = walk(`${root}dist-${kind}`).filter((p) => /\.(js|html)$/.test(p));
  assert.ok(files.length > 1, `${kind} build missing`);
  const html = readFileSync(`${root}dist-${kind}/index.html`, 'utf8');
  assert.match(html, /frame-src 'self'(?: [^;]*)?;/, `${kind} self frame policy missing`);
  assert.doesNotMatch(html, /frame-src[^;]*docs\.google\.com/, `${kind} frame policy expanded`);
  if (kind === 'seller') {
    for (const path of files) assert.doesNotMatch(readFileSync(path, 'utf8'), /commercial_realtor_pay_selections|realtorPaySelection|REALTOR_ACQUISITION_OPTIONS|acquisition_option|option_a_refi|option_b_closing|lease_up_option|option_1_bonus|option_2_split/i, `Seller pay selection leak: ${path}`);
    for (const path of files) assert.doesNotMatch(readFileSync(path, 'utf8'), /1AGDbIhEwjoQREIPnnLJddh2MT0WwFikf-ZWwDi7DRiM|ProformaSheetView|Proforma sheet|docs\.google\.com\/spreadsheets/i, `Seller proforma sheet leak: ${path}`);
    for (const path of files) assert.doesNotMatch(readFileSync(path, 'utf8'), /\byour pay\b|realtorFee|realtorLeaseUp|buyer agent fee|realtor-pay|refi bonus|lease.?up pay|\$600\/unit|\$500\/unit|3rd month|\$16,000|bonusPerUnit|combinedMax/i, `Seller payout leak: ${path}`);
  } else {
    assert.ok(files.some((p) => readFileSync(p, 'utf8').includes('data-realtor-pay')), `${kind} Realtor component missing`);
  }
  console.log(`PASS ${kind}: ${files.length} JS/HTML files${kind === 'seller' ? ', zero buyer payout or proforma sheet leaks' : ''}`);
}
