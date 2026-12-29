// Regression tests for dead plan links and role route aliases.
// Uses source-level contract checks only; no real deal data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');

function extractBlock(src, startRe, endToken) {
  const match = src.match(startRe);
  assert.ok(match, `Expected pattern ${startRe} to match`);
  const start = match.index;
  const end = src.indexOf(endToken, start);
  assert.ok(end > start, `Expected closing token ${endToken}`);
  return src.slice(start, end + endToken.length);
}

test('Offers.jsx does not emit dead /plans/ links in planHrefOf while Owner.jsx preserves fallback mapping', () => {
  const offersSrc = read('src/acquisitions/views/Offers.jsx');
  const planHrefLine = offersSrc.split('\n').find((line) => line.includes('const planHrefOf'));
  assert.ok(planHrefLine, 'Expected const planHrefOf definition in src/acquisitions/views/Offers.jsx');
  assert.doesNotMatch(planHrefLine, /\/plans\//, 'planHrefOf must not emit /plans/ links');
  assert.match(planHrefLine, /=>\s*null/, 'planHrefOf should return null');

  // Optional props remain intact for component tests
  assert.match(offersSrc, /export function OptionTable\(\{ offers, stories, planHrefOf \}\)/);
  assert.match(offersSrc, /planHref=\{planHrefOf\(x\)\}/);

  // Old bookmarks to #/d/<slug>/plans/... still land cleanly on offers
  const ownerSrc = read('src/acquisitions/views/Owner.jsx');
  assert.match(ownerSrc, /tab === 'plans'/);
});

test('Realtor, Reviewer, and Lender map input and your-input to deal-room in useSectionScroll', () => {
  for (const file of ['src/acquisitions/views/Realtor.jsx', 'src/acquisitions/views/Reviewer.jsx', 'src/acquisitions/views/Lender.jsx']) {
    const src = read(file);
    const scrollBlock = extractBlock(src, /useSectionScroll\(tab,\s*\w+,\s*\{/, '});');
    assert.match(scrollBlock, /\binput:\s*'deal-room'/, `${file} useSectionScroll must map input to 'deal-room'`);
    assert.match(scrollBlock, /'your-input':\s*'deal-room'/, `${file} useSectionScroll must map 'your-input' to 'deal-room'`);

    const dealRoomAliases = extractBlock(src, /const DEAL_ROOM_ALIASES = \{/, '};');
    assert.match(dealRoomAliases, /\binput:\s*'input'/, `${file} DEAL_ROOM_ALIASES must map input to 'input'`);
    assert.match(dealRoomAliases, /'your-input':\s*'input'/, `${file} DEAL_ROOM_ALIASES must map 'your-input' to 'input'`);
  }
});

test('Realtor.jsx routes tenants into InPagePanel and does not render standalone Tenants below main sections', () => {
  const realtorSrc = read('src/acquisitions/views/Realtor.jsx');

  const panelAliases = extractBlock(realtorSrc, /const PANEL_ALIASES = \{/, '};');
  assert.match(panelAliases, /\btenants:\s*'tenants'/, "PANEL_ALIASES must map tenants to 'tenants'");

  const panelTitles = extractBlock(realtorSrc, /const PANEL_TITLES = \{/, '};');
  assert.match(panelTitles, /\btenants:\s*'Tenants'/, "PANEL_TITLES must map tenants to 'Tenants'");

  const scrollBlock = extractBlock(realtorSrc, /useSectionScroll\(tab,\s*SECTIONS,\s*\{/, '});');
  assert.match(scrollBlock, /\btenants:\s*'overview'/, "useSectionScroll must map tenants to 'overview'");

  const inPagePanel = extractBlock(realtorSrc, /<InPagePanel\b/, '</InPagePanel>');
  assert.match(
    inPagePanel,
    /panel === 'tenants' && <Tenants\b/,
    'Realtor.jsx must render <Tenants> inside <InPagePanel> when panel === "tenants"',
  );

  // Confirm <Tenants> is rendered only once (inside InPagePanel) and never outside it
  const tenantsMatches = realtorSrc.match(/<Tenants\b/g) || [];
  assert.equal(tenantsMatches.length, 1, 'Realtor.jsx must render <Tenants> only inside InPagePanel');
  assert.doesNotMatch(realtorSrc, /tab === 'tenants' && <Tenants/, 'Standalone tab === "tenants" render must be removed');
});
