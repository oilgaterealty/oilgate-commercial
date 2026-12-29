import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('deal-mailer maps SMTP errors to static safe codes and never persists raw e.message', () => {
  const src = read('supabase/functions/deal-mailer/index.ts');
  assert.match(src, /function mapSmtpErrorCode/);
  assert.match(src, /p_error:\s*mapSmtpErrorCode\(e\)/);
  assert.doesNotMatch(src, /e\.message/);
  assert.doesNotMatch(src, /msg\.slice\(/);
});

test('drive-relay/Code.gs and google-sheet/ProformaSync.gs strip raw HTTP bodies and raw console.error(e)', () => {
  const driveRelay = read('drive-relay/Code.gs');
  assert.doesNotMatch(driveRelay, /res\.getContentText\(\)\.slice\(/);
  assert.match(driveRelay, /throw new Error\('api_http_' \+ res\.getResponseCode\(\)\)/);

  const proformaSync = read('google-sheet/ProformaSync.gs');
  assert.doesNotMatch(proformaSync, /res\.getContentText\(\)\.slice\(/);
  assert.match(proformaSync, /throw new Error\('feed_http_' \+ res\.getResponseCode\(\)\)/);
  assert.doesNotMatch(proformaSync, /console\.error\(e\)/);
  assert.match(proformaSync, /console\.error\('proforma_sync_error:' \+ code\)/);
});

test('scripts/sync-proforma-sheet.mjs enforces TLS certificate verification and prints no financial figures', () => {
  const syncScript = read('scripts/sync-proforma-sheet.mjs');
  assert.doesNotMatch(syncScript, /rejectUnauthorized:\s*false/);
  assert.match(syncScript, /rejectUnauthorized:\s*true/);
  const logMatch = syncScript.match(/console\.log\('Computed Master-Page Proforma sync payload:'[\s\S]*?\)\);/);
  assert.ok(logMatch, 'expected metadata summary log in sync-proforma-sheet.mjs');
  for (const field of ['purchasePrice', 'repairsTotal', 'noiAnnual', 'arv', 'plan1ARefiCash', 'plan1BRefiCash']) {
    assert.ok(!logMatch[0].includes(field), `stdout log must not include financial field ${field}`);
  }
});
