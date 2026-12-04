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

/**
 * Strip SQL line (-- ...) and block (/* ... *\/) comments while preserving
 * single-quoted ('...') and dollar-quoted ($tag$...$tag$) string literals.
 */
function stripSqlComments(sql) {
  let out = '';
  let i = 0;
  let state = 'code'; // code | sq | dollar | line | block
  let dollarTag = '';
  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (state === 'code') {
      if (ch === '-' && next === '-') { state = 'line'; i += 2; continue; }
      if (ch === '/' && next === '*') { state = 'block'; i += 2; continue; }
      if (ch === "'") { state = 'sq'; out += ch; i += 1; continue; }
      if (ch === '$') {
        const m = /^\$[A-Za-z_0-9]*\$/.exec(sql.slice(i));
        if (m) {
          dollarTag = m[0];
          state = 'dollar';
          out += dollarTag;
          i += dollarTag.length;
          continue;
        }
      }
      out += ch;
      i += 1;
    } else if (state === 'line') {
      if (ch === '\n' || ch === '\r') { state = 'code'; out += ch; }
      i += 1;
    } else if (state === 'block') {
      if (ch === '*' && next === '/') { state = 'code'; i += 2; continue; }
      if (ch === '\n') out += '\n';
      i += 1;
    } else if (state === 'sq') {
      out += ch;
      if (ch === "'" && next === "'") { out += next; i += 2; continue; }
      if (ch === "'") state = 'code';
      i += 1;
    } else if (state === 'dollar') {
      if (sql.startsWith(dollarTag, i)) {
        out += dollarTag;
        i += dollarTag.length;
        state = 'code';
        dollarTag = '';
      } else {
        out += ch;
        i += 1;
      }
    }
  }
  return out;
}

/**
 * Find user-visible "Deal room" / "DealRoom" strings in a line of JS/JSX/TS/HTML/JSON
 * while leaving internal lowercase 'deal-room' keys and module import paths like
 * './views/DealRoom.jsx' allowed.
 */
function hasVisibleDealRoomText(line, isMarkupOrStatic) {
  if (/\bdeal[\s\u00a0]+rooms?\b/i.test(line)) return true;
  if (isMarkupOrStatic && /\bdealroom\b/i.test(line)) return true;
  // Quoted string/template literals containing one-word DealRoom (excluding .jsx/.js paths)
  const strRe = /(['"`])((?:\\.|(?!\1).)*)\1/g;
  let m;
  while ((m = strRe.exec(line)) !== null) {
    const val = m[2];
    if (!/\.(?:jsx?|tsx?)\b/i.test(val) && /\bdeal[\s\u00a0]*rooms?\b/i.test(val)) {
      return true;
    }
  }
  // JSX text nodes containing one-word DealRoom
  const jsxTextRe = />([^<{]+)</g;
  while ((m = jsxTextRe.exec(line)) !== null) {
    if (/\bdeal[\s\u00a0]*rooms?\b/i.test(m[1])) return true;
  }
  return false;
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

test('Email edge function deal-mailer uses exact "Oilgate Commercial Deals" sender fallback and zero "Deal Room" / "DealRoom" strings', () => {
  const mailer = stripJsComments(read('supabase/functions/deal-mailer/index.ts'));
  assert.match(
    mailer,
    /MAIL_FROM_NAME['"]?\)\s*\|\|\s*['"]Oilgate Commercial Deals['"]/,
    'deal-mailer sender display name fallback must be exactly "Oilgate Commercial Deals"',
  );
  const bad = [];
  const lines = mailer.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    if (/\bdeal[\s\u00a0]*rooms?\b/i.test(lines[i])) {
      bad.push(`supabase/functions/deal-mailer/index.ts:${i + 1}: ${lines[i].trim()}`);
    }
  }
  assert.deepEqual(bad, [], `deal-mailer still contains "Deal Room"/"DealRoom":\n${bad.join('\n')}`);
});

test('Latest on_submission_created migration uses exact Docs + sentence while keeping 0058 and approval email untouched', () => {
  const migDir = join(ROOT, 'supabase', 'migrations');
  const migFiles = readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort();
  const targetFns = [
    'commercial_access_private.on_submission_created',
    'commercial_access_private.on_access_request',
    'commercial_access_private.on_access_decided',
    'commercial_access_private.push_activity',
  ];
  const latestDef = new Map();

  for (const file of migFiles) {
    const stripped = stripSqlComments(readFileSync(join(migDir, file), 'utf8'));
    for (const fnName of targetFns) {
      const escaped = fnName.replace('.', '\\.');
      const re = new RegExp(
        `create\\s+or\\s+replace\\s+function\\s+${escaped}\\b[\\s\\S]*?(?:\\$\\$[\\s\\S]*?\\$\\$|\\$[A-Za-z_0-9]+\\$[\\s\\S]*?\\$[A-Za-z_0-9]+\\$)`,
        'gi',
      );
      let m;
      while ((m = re.exec(stripped)) !== null) {
        latestDef.set(fnName, { file, body: m[0] });
      }
    }
  }

  const sub = latestDef.get('commercial_access_private.on_submission_created');
  assert.ok(sub, 'Latest definition for commercial_access_private.on_submission_created must exist');
  assert.ok(
    sub.file > '0058_member_routing_email_alerts.sql',
    `on_submission_created must be updated in a migration newer than 0058 (found ${sub.file})`,
  );
  assert.ok(
    sub.body.includes('See it in Docs +, Team Input on your owner page.'),
    `Latest on_submission_created (${sub.file}) must contain exact sentence "See it in Docs +, Team Input on your owner page."`,
  );

  const mig0058 = read('supabase/migrations/0058_member_routing_email_alerts.sql');
  assert.ok(
    mig0058.includes('See it in Deal Room, Team Input on your owner page.'),
    '0058_member_routing_email_alerts.sql must remain immutable',
  );

  const decided = latestDef.get('commercial_access_private.on_access_decided');
  assert.ok(decided, 'Latest definition for commercial_access_private.on_access_decided must exist');
  assert.equal(
    decided.file,
    '0058_member_routing_email_alerts.sql',
    'Approval email function on_access_decided must remain untouched in 0058',
  );

  for (const fnName of targetFns) {
    const entry = latestDef.get(fnName);
    if (!entry) continue;
    assert.doesNotMatch(
      entry.body,
      /\bdeal[\s\u00a0]*rooms?\b/i,
      `Latest ${fnName} in ${entry.file} still contains "Deal Room" / "DealRoom"`,
    );
  }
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
