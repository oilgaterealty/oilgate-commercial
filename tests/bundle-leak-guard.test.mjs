import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const srcDir = join(root, 'src');

function listSourceFiles(dir) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) files.push(...listSourceFiles(full));
    else if (/\.(?:jsx?|mjs|ts|tsx)$/.test(entry)) files.push(full);
  }
  return files;
}

const LEAK_RULES = [
  {
    name: 'live Google Sheets document URL',
    pattern: /https:\/\/docs\.google\.com\/spreadsheets\/d\/[A-Za-z0-9_-]{20,}/,
  },
  {
    name: 'hardcoded county parcel number',
    pattern: /\bparcels?\b[^\n]{0,40}\b\d{6,}\b/i,
  },
  {
    name: 'exported deal PARCELS constant',
    pattern: /export\s+const\s+[A-Z0-9_]*PARCELS\b/,
  },
  {
    name: 'hardcoded GPS marker coordinates',
    pattern: /marker=-?\d+\.\d+,-?\d+\.\d+/,
  },
  {
    name: 'hardcoded Google Maps directions destination',
    pattern: /google\.com\/maps\/dir\/\?api=1&destination=/,
  },
  {
    name: 'hardcoded deal-identifying site domain',
    pattern: /https?:\/\/[a-z0-9-]+\.oilgateai\.com/i,
  },
  {
    name: 'hardcoded county record TOPIC_IDS map',
    pattern: /\bconst\s+TOPIC_IDS\s*=/,
  },
];

test('src/ contains no hardcoded Google Sheets URLs, parcel IDs, GPS coordinates, map destinations, deal domains, or record ID maps', () => {
  const violations = [];
  for (const file of listSourceFiles(srcDir)) {
    const rel = relative(root, file);
    const content = readFileSync(file, 'utf8');
    for (const rule of LEAK_RULES) {
      if (rule.pattern.test(content)) {
        violations.push(`${rel}: matched ${rule.name}`);
      }
    }
  }
  assert.deepEqual(violations, [], `Bundle leak violations found:\n${violations.join('\n')}`);
});

test('proformaSheet.js, openViewerFacts.js, proformaFeed.js, and site.js ship neutral/empty defaults', async () => {
  const { rentCompBenchmarks, buildDealInputsRows } = await import('../src/lib/proformaSheet.js');
  const { OPEN_VIEWER_FACTS, getOpenViewerFacts } = await import('../src/lib/openViewerFacts.js');
  const { buildProformaFeed } = await import('../src/lib/proformaFeed.js');
  const { PUBLIC_SITE } = await import('../src/lib/site.js');

  assert.deepEqual(rentCompBenchmarks, []);
  assert.deepEqual(OPEN_VIEWER_FACTS, {});
  assert.equal(getOpenViewerFacts('any-deal'), null);
  assert.equal(PUBLIC_SITE, '');

  const rows = buildDealInputsRows({ base: {} });
  const byKey = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  assert.equal(byKey.trackingSince, '');
  assert.equal(byKey.purchasePrice, 0);
  assert.equal(byKey.plannedRepairs, 0);
  assert.equal(byKey.contingency, 0);
  assert.equal(byKey.bridgeProcessing, 0);
  assert.equal(byKey.bridgeClosing, 0);
  assert.equal(byKey.bridgeDrawFeesTotal, 0);
  assert.equal(byKey.refiFeesFlat, 0);
  assert.equal(byKey.rent, 0);

  const feed = buildProformaFeed({ base: {}, offers: [] }, new Date('2026-12-01T00:00:00Z'));
  assert.equal(feed.tabs['Mobile Summary'][0][0], 'Deal — Proforma Summary');
});
