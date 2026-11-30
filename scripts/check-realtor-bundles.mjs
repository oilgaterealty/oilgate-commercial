import { readFileSync, readdirSync, statSync } from 'node:fs';
import assert from 'node:assert/strict';
const walk = (dir) => readdirSync(dir).flatMap((name) => {
  const path = `${dir}/${name}`;
  return statSync(path).isDirectory() ? walk(path) : [path];
});
for (const kind of ['seller', 'public', 'owner']) {
  const files = walk(`dist-${kind}`).filter((p) => /\.(js|html)$/.test(p));
  assert.ok(files.length > 1, `${kind} build missing`);
  if (kind === 'seller') {
    for (const path of files) assert.doesNotMatch(readFileSync(path, 'utf8'), /\byour pay\b|realtorFee|realtorLeaseUp|buyer agent fee|realtor-pay|refi bonus|lease.?up pay|\$600\/unit|\$500\/unit|3rd month|\$16,000|bonusPerUnit|combinedMax/i, `Seller payout leak: ${path}`);
  } else {
    assert.ok(files.some((p) => readFileSync(p, 'utf8').includes('data-realtor-pay')), `${kind} Realtor component missing`);
  }
  console.log(`PASS ${kind}: ${files.length} JS/HTML files${kind === 'seller' ? ', zero buyer payout leaks' : ''}`);
}
