import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listMigrationFiles } from '../scripts/apply-migrations.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const MIGRATIONS_DIR = join(ROOT, 'supabase', 'migrations');
const UP_FILE = '0068_remove_unauthenticated_ntfy.sql';
const UNDO_PATH = join(MIGRATIONS_DIR, 'undo', '0068_remove_unauthenticated_ntfy.undo.sql');

function stripSqlComments(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/--[^\r\n]*/g, '');
}

/**
 * Parses sorted SQL migrations and returns a Map of lowercased function name
 * (`schema.name`) to `{ file, header, body, unauthenticatedNtfyCalls }`.
 */
function collectLatestFunctionDefs(files) {
  const fnHeaderRe = /create\s+or\s+replace\s+function\s+([a-z0-9_]+\.[a-z0-9_]+)\s*\(/gi;
  const ntfyCallRe = /net\.http_post\s*\(([^;]*?https:\/\/ntfy\.sh[^;]*?)\);/gis;
  const latest = new Map();

  for (const filename of files) {
    const raw = readFileSync(join(MIGRATIONS_DIR, filename), 'utf8');
    const sql = stripSqlComments(raw);
    fnHeaderRe.lastIndex = 0;

    let match;
    while ((match = fnHeaderRe.exec(sql)) !== null) {
      const fnName = match[1].toLowerCase();
      const rest = sql.slice(match.index);
      const dq = /\bas\s+(\$[A-Za-z0-9_]*\$)/i.exec(rest);
      if (!dq) continue;

      const tag = dq[1];
      const bodyStart = dq.index + dq[0].length;
      const bodyEnd = rest.indexOf(tag, bodyStart);
      if (bodyEnd === -1) continue;

      const header = rest.slice(0, dq.index);
      const body = rest.slice(bodyStart, bodyEnd);
      const unauthenticatedNtfyCalls = [];

      ntfyCallRe.lastIndex = 0;
      let callMatch;
      while ((callMatch = ntfyCallRe.exec(body)) !== null) {
        const args = callMatch[1];
        const hasHeaders = /headers\s*:=/i.test(args);
        const hasAuth = /authorization/i.test(args);
        if (!hasHeaders || !hasAuth) {
          unauthenticatedNtfyCalls.push(callMatch[0].trim());
        }
      }

      latest.set(fnName, { file: filename, header, body, unauthenticatedNtfyCalls });
    }
  }

  return latest;
}

test('No active Postgres function posts unauthenticated to https://ntfy.sh', () => {
  const migFiles = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  // Verify the detector catches all 5 historical offenders prior to 0068.
  const beforeFix = collectLatestFunctionDefs(migFiles.filter((f) => f < UP_FILE));
  const historicalOffenders = [...beforeFix.entries()]
    .filter(([, info]) => info.unauthenticatedNtfyCalls.length > 0)
    .map(([name]) => name)
    .sort();
  assert.deepEqual(historicalOffenders, [
    'commercial_access_private.on_access_request',
    'commercial_access_private.push_activity',
    'commercial_access_private.submission_decide',
    'public.commercial_on_message',
    'public.commercial_push_alert',
  ]);

  // Verify zero active functions post unauthenticated to https://ntfy.sh after all migrations.
  const afterFix = collectLatestFunctionDefs(migFiles);
  const activeOffenders = [...afterFix.entries()]
    .filter(([, info]) => info.unauthenticatedNtfyCalls.length > 0)
    .map(([name, info]) => `${name} (${info.file}): ${info.unauthenticatedNtfyCalls.join(' | ')}`);

  assert.deepEqual(
    activeOffenders,
    [],
    `Found active Postgres function(s) posting unauthenticated to https://ntfy.sh:\n${activeOffenders.join('\n')}`,
  );
});

test('0068 preserves in-app activity logging, email alerts, submission workflow, and security hardening', () => {
  const sql = readFileSync(join(MIGRATIONS_DIR, UP_FILE), 'utf8');
  const stripped = stripSqlComments(sql);

  // Zero ntfy.sh references in executable SQL
  assert.doesNotMatch(stripped, /https:\/\/ntfy\.sh/i);
  assert.doesNotMatch(stripped, /net\.http_post/i);

  // All 5 functions are replaced with security definer + hardened search_path
  const latest = collectLatestFunctionDefs([UP_FILE]);
  const expectedFns = [
    'commercial_access_private.push_activity',
    'commercial_access_private.on_access_request',
    'commercial_access_private.submission_decide',
    'public.commercial_on_message',
    'public.commercial_push_alert',
  ];
  for (const fnName of expectedFns) {
    const def = latest.get(fnName);
    assert.ok(def, `Expected ${UP_FILE} to replace ${fnName}`);
    assert.match(def.header, /security\s+definer/i, `${fnName} must remain security definer`);
    assert.match(def.header, /set\s+search_path\s+(?:to|=)\s+''/i, `${fnName} must set hardened search_path`);
  }

  // Preserved side effects
  const onAccessReq = latest.get('commercial_access_private.on_access_request');
  assert.match(onAccessReq.body, /commercial_access_private\.owner_emails\(\)/);
  assert.match(onAccessReq.body, /commercial_access_private\.queue_email\(/);

  const subDecide = latest.get('commercial_access_private.submission_decide');
  assert.match(subDecide.body, /insert\s+into\s+public\.commercial_comps/i);
  assert.match(subDecide.body, /update\s+public\.commercial_submissions/i);
  assert.match(subDecide.body, /return\s+to_jsonb\(v_row\)/i);

  const onMessage = latest.get('public.commercial_on_message');
  assert.match(onMessage.body, /perform\s+public\.commercial_record\(/i);
  assert.match(onMessage.body, /update\s+public\.commercial_conversations\s+set\s+last_message_at\s*=\s*now\(\)/i);
  assert.match(onMessage.body, /insert\s+into\s+public\.commercial_activity/i);

  // Preserved privilege revokes and grants
  assert.match(
    stripped,
    /revoke\s+execute\s+on\s+function\s+commercial_access_private\.push_activity\(uuid,\s*text,\s*text,\s*text,\s*text,\s*text\)\s+from\s+public,\s*anon,\s*authenticated/i,
  );
  assert.match(
    stripped,
    /revoke\s+execute\s+on\s+function\s+commercial_access_private\.on_access_request\(\)\s+from\s+public,\s*anon,\s*authenticated/i,
  );
  assert.match(
    stripped,
    /revoke\s+all\s+on\s+function\s+commercial_access_private\.submission_decide\(uuid,\s*text,\s*text\)\s+from\s+public,\s*anon,\s*authenticated/i,
  );
  assert.match(
    stripped,
    /grant\s+execute\s+on\s+function\s+commercial_access_private\.submission_decide\(uuid,\s*text,\s*text\)\s+to\s+authenticated/i,
  );
  assert.match(
    stripped,
    /revoke\s+execute\s+on\s+function\s+public\.commercial_on_message\(\)\s+from\s+public,\s*anon,\s*authenticated/i,
  );
  assert.match(
    stripped,
    /revoke\s+execute\s+on\s+function\s+public\.commercial_push_alert\(uuid,\s*text,\s*text,\s*text\)\s+from\s+public,\s*anon,\s*authenticated/i,
  );
});

test('Companion undo migration exists, restores all 5 functions, and is ignored by apply-migrations', () => {
  assert.ok(existsSync(UNDO_PATH), `Expected undo migration at ${UNDO_PATH}`);
  const undoSql = readFileSync(UNDO_PATH, 'utf8');
  for (const fnName of [
    'commercial_access_private.push_activity',
    'commercial_access_private.on_access_request',
    'commercial_access_private.submission_decide',
    'public.commercial_on_message',
    'public.commercial_push_alert',
  ]) {
    assert.ok(
      undoSql.includes(`create or replace function ${fnName}`),
      `Undo migration must restore ${fnName}`,
    );
  }

  const migrationFiles = listMigrationFiles(MIGRATIONS_DIR).map((f) => f.filename);
  assert.ok(migrationFiles.includes(UP_FILE), 'apply-migrations must include 0068 up migration');
  assert.ok(
    !migrationFiles.some((f) => f.includes('undo')),
    'apply-migrations must never auto-apply undo migrations',
  );
});
