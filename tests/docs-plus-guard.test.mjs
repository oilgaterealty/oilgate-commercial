import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadJsx } from './helpers/loadJsx.mjs';
import { seenBy } from '../src/acquisitions/lib/visibility.js';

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

function stripJsComments(code) {
  let out = '';
  let i = 0;
  let state = 'code';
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
    } else {
      out += ch;
      if (ch === '\\' && i + 1 < code.length) { out += code[i + 1]; i += 2; continue; }
      if ((state === 'sq' && ch === "'") || (state === 'dq' && ch === '"') || (state === 'bt' && ch === '`')) state = 'code';
      i += 1;
    }
  }
  return out;
}

function hasVisibleDealRoomText(line, isMarkupOrStatic) {
  if (/\bdeal[\s\u00a0]+rooms?\b/i.test(line)) return true;
  if (isMarkupOrStatic && /\bdealroom\b/i.test(line)) return true;
  const strRe = /(['"`])((?:\\.|(?!\1).)*)\1/g;
  let m;
  while ((m = strRe.exec(line)) !== null) {
    const val = m[2];
    if (!/\.(?:jsx?|tsx?)\b/i.test(val) && /\bdeal[\s\u00a0]*rooms?\b/i.test(val)) return true;
  }
  const jsxTextRe = />([^<{]+)</g;
  while ((m = jsxTextRe.exec(line)) !== null) {
    if (/\bdeal[\s\u00a0]*rooms?\b/i.test(m[1])) return true;
  }
  return false;
}

test('DealRoomPanel renders Docs + aria label and inner Docs sub-tab behaviorally', () => {
  const OverlayMod = loadJsx('src/acquisitions/components/OverlaySheet.jsx', {});
  const html = renderToStaticMarkup(
    React.createElement(
      OverlayMod.DealRoomPanel,
      {
        tabs: [
          { key: 'documents', label: 'Docs', badge: 2 },
          { key: 'messages', label: 'Messages', badge: 0 },
        ],
        activeTab: 'documents',
        onTab: () => {},
      },
      React.createElement('div', null, 'Docs content'),
    ),
  );
  assert.match(html, /aria-label="Docs \+ sections"/);
  assert.match(html, />Docs</);
  assert.doesNotMatch(html, /Deal\s*Room/i);
});

test('Upload visibility helper seenBy enforces role visibility across owner, realtor, seller, lender, and viewer', () => {
  const rows = [
    { id: '1', kind: 'document', visibility: 'seller' },
    { id: '2', kind: 'document', visibility: 'team', audience: ['lender'] },
    { id: '3', kind: 'photo', visibility: 'team', audience: ['viewer'] },
    { id: '4', kind: 'document', visibility: 'owner' },
  ];
  assert.deepEqual(seenBy('seller', rows).map((r) => r.id), ['1']);
  assert.deepEqual(seenBy('lender', rows).map((r) => r.id), ['2']);
  assert.deepEqual(seenBy('viewer', rows).map((r) => r.id), ['3']);
  assert.deepEqual(seenBy('owner', rows).map((r) => r.id), ['1', '2', '3', '4']);
});

test('Zero user-visible "Deal room" or "DealRoom" strings remain in src/, index.html, or public/', () => {
  const candidates = [
    ...walkFiles(join(ROOT, 'src'), /\.(js|jsx|ts|tsx|css|html)$/),
    join(ROOT, 'index.html'),
    ...walkFiles(join(ROOT, 'public'), /\.(html|json|webmanifest|txt|js|mjs)$/),
  ];
  const bad = [];
  for (const full of candidates) {
    if (!existsSync(full)) continue;
    const raw = readFileSync(full, 'utf8');
    const isCode = /\.(js|jsx|ts|tsx|mjs)$/.test(full);
    const text = isCode ? stripJsComments(raw) : raw;
    const isMarkupOrStatic = /\.(html|json|webmanifest|txt|css)$/.test(full);
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      if (hasVisibleDealRoomText(lines[i], isMarkupOrStatic)) {
        bad.push(`${relative(ROOT, full).replace(/\\/g, '/')}:${i + 1}: ${lines[i].trim()}`);
      }
    }
  }
  assert.deepEqual(bad, [], `Found user-visible "Deal room"/"DealRoom" string(s):\n${bad.join('\n')}`);
});

test('If built dist/ exists, built assets contain "Docs +" and zero user-visible "Deal room" / "DealRoom"', () => {
  const distHtml = join(ROOT, 'dist', 'index.html');
  if (!existsSync(distHtml)) return;
  const files = [distHtml, ...walkFiles(join(ROOT, 'dist', 'assets'), /\.(js|css)$/)];
  let docsPlusHits = 0;
  const bad = [];
  for (const f of files) {
    const content = readFileSync(f, 'utf8');
    const m = content.match(/Docs \+/g);
    if (m) docsPlusHits += m.length;
    if (/\bdeal[\s\u00a0]+rooms?\b/i.test(content) || /(['"`])[^'"`]*\bdealroom\b[^'"`]*\1/i.test(content)) {
      bad.push(relative(ROOT, f).replace(/\\/g, '/'));
    }
  }
  assert.ok(docsPlusHits > 0, 'Built dist/ must contain "Docs +"');
  assert.deepEqual(bad, [], `Built dist/ still contains "Deal room"/"DealRoom" in: ${bad.join(', ')}`);
});
