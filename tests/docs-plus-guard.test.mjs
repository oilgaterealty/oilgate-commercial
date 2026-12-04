import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

function walkFiles(dir, exts) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walkFiles(full, exts));
    else if (!exts || exts.test(ent.name)) out.push(full);
  }
  return out;
}

/**
 * Strip JS/JSX single-line and block comments while keeping string/template literals intact
 * so user-visible strings are checked without false positives from code comments.
 */
function stripJsComments(code) {
  let out = '';
  let i = 0;
  let state = 'code'; // code | sq | dq | bt | line | block
  while (i < code.length) {
    const ch = code[i];
    const next = code[i + 1];
    if (state === 'code') {
      if (ch === '/' && next === '/') { state = 'line'; i += 2; continue; }
      if (ch === '/' && next === '*') { state = 'block'; i += 2; continue; }
      if (ch === "'") state = 'sq';
      else if (ch === '"') state = 'dq';
      else if (ch === '`') state = 'bt';
      out += ch;
      i += 1;
    } else if (state === 'line') {
      if (ch === '\n' || ch === '\r') { state = 'code'; out += ch; }
      i += 1;
    } else if (state === 'block') {
      if (ch === '*' && next === '/') { state = 'code'; i += 2; continue; }
      if (ch === '\n') out += '\n';
      i += 1;
    } else if (state === 'sq' || state === 'dq' || state === 'bt') {
      out += ch;
      if (ch === '\\' && i + 1 < code.length) {
        out += code[i + 1];
        i += 2;
        continue;
      }
      if ((state === 'sq' && ch === "'") || (state === 'dq' && ch === '"') || (state === 'bt' && ch === '`')) {
        state = 'code';
      }
      i += 1;
    }
  }
  return out;
}

test('Every role view labels the deal-room tab "Docs +" and keeps the inner "Docs" sub-tab', () => {
  for (const file of [
    'src/views/Owner.jsx',
    'src/views/Seller.jsx',
    'src/views/Realtor.jsx',
    'src/views/Lender.jsx',
    'src/views/Reviewer.jsx',
  ]) {
    const src = read(file);
    assert.match(src, /\['deal-room',\s*'Docs \+'/, `${file} must label deal-room tab as "Docs +"`);
    assert.match(src, /key:\s*'documents',\s*label:\s*'Docs'/, `${file} must keep inner "Docs" sub-tab`);
  }
  const sheet = read('src/components/OverlaySheet.jsx');
  assert.match(sheet, /aria-label="Docs \+ sections"/);
  assert.match(sheet, /\|\|\s*'Docs \+'/);
});

test('Zero user-visible "Deal room" strings remain in src/, index.html, or public/', () => {
  const candidates = [
    ...walkFiles(join(ROOT, 'src'), /\.(js|jsx|ts|tsx|css|html)$/),
    join(ROOT, 'index.html'),
    ...walkFiles(join(ROOT, 'public'), /\.(html|json|webmanifest|txt|js|mjs)$/),
  ];
  const bad = [];
  for (const full of candidates) {
    if (!existsSync(full)) continue;
    const raw = readFileSync(full, 'utf8');
    const text = /\.(js|jsx|ts|tsx|mjs)$/.test(full) ? stripJsComments(raw) : raw;
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      if (/\bdeal\s+rooms?\b/i.test(lines[i])) {
        bad.push(`${relative(ROOT, full).replace(/\\/g, '/')}:${i + 1}: ${lines[i].trim()}`);
      }
    }
  }
  assert.deepEqual(bad, [], `Found user-visible "Deal room" string(s):\n${bad.join('\n')}`);
});

test('If built dist/ exists, built assets contain "Docs +" and zero user-visible "Deal room"', () => {
  const distHtml = join(ROOT, 'dist', 'index.html');
  if (!existsSync(distHtml)) return;
  const files = [distHtml, ...walkFiles(join(ROOT, 'dist', 'assets'), /\.(js|css)$/)];
  let docsPlusHits = 0;
  const bad = [];
  for (const f of files) {
    const content = readFileSync(f, 'utf8');
    const m = content.match(/Docs \+/g);
    if (m) docsPlusHits += m.length;
    if (/\bdeal\s+rooms?\b/i.test(content)) {
      bad.push(relative(ROOT, f).replace(/\\/g, '/'));
    }
  }
  assert.ok(docsPlusHits > 0, 'Built dist/ must contain "Docs +"');
  assert.deepEqual(bad, [], `Built dist/ still contains "Deal room" in: ${bad.join(', ')}`);
});
