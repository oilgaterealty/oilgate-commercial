import test from 'node:test';
import assert from 'node:assert/strict';
import { safeHttpUrl } from '../src/lib/safeUrl.js';

test('safeHttpUrl accepts https and http URLs and rejects unsafe schemes', () => {
  assert.equal(safeHttpUrl('https://fiscaloffice.summitoh.net/record'), 'https://fiscaloffice.summitoh.net/record');
  assert.equal(safeHttpUrl('http://example.com/doc'), 'http://example.com/doc');
  assert.equal(safeHttpUrl('javascript:void(0)'), null);
  assert.equal(safeHttpUrl('  JAVASCRIPT:alert(1)'), null);
  assert.equal(safeHttpUrl('data:text/html,<script>alert(1)</script>'), null);
  assert.equal(safeHttpUrl(''), null);
  assert.equal(safeHttpUrl(null), null);
});
