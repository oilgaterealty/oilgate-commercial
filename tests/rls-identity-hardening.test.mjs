import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import {
  listMigrationFiles,
  findPendingMigrations,
  readBaseline,
} from '../scripts/apply-migrations.mjs';
import {
  REALTOR_PAY_TABLE,
  saveRealtorPay,
  saveRealtorAcquisitionPay,
  setRealtorPayLock,
} from '../src/lib/realtorPaySelection.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const migrationsDir = join(root, 'supabase', 'migrations');
const upPath = join(migrationsDir, '0068_harden_commercial_rls_identity.sql');
const undoPath = join(root, 'supabase', 'rollback', '0068_harden_commercial_rls_identity_undo.sql');

function readSql(path) {
  assert.ok(existsSync(path), `Expected SQL file to exist: ${path}`);
  return readFileSync(path, 'utf8');
}

function collectRlsCoverage() {
  const files = readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
  const created = new Map();
  const rlsEnabled = new Set();

  for (const file of files) {
    const sql = readFileSync(join(migrationsDir, file), 'utf8');
    for (const m of sql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?([a-z0-9_]+\.[a-z0-9_]+)/gi)) {
      created.set(m[1].toLowerCase(), file);
    }
    for (const m of sql.matchAll(/alter\s+table\s+(?:if\s+exists\s+)?([a-z0-9_]+\.[a-z0-9_]+)\s+enable\s+row\s+level\s+security/gi)) {
      rlsEnabled.add(m[1].toLowerCase());
    }
  }

  const missing = [...created.entries()].filter(([table]) => !rlsEnabled.has(table));
  return { totalTables: created.size, rlsEnabledCount: rlsEnabled.size, missing };
}

test('every table across all supabase/migrations/*.sql enables Row Level Security', () => {
  const { totalTables, missing } = collectRlsCoverage();
  assert.ok(totalTables >= 38, `expected at least 38 tables, found ${totalTables}`);
  assert.deepEqual(
    missing,
    [],
    `Tables missing ENABLE ROW LEVEL SECURITY: ${missing.map(([t, f]) => `${t} (${f})`).join(', ')}`,
  );
});

test('0068 hardens commercial_jwt_email() to require confirmed auth.users email matching auth.uid() and JWT', () => {
  const sql = readSql(upPath);
  const fnMatch = sql.match(
    /create\s+or\s+replace\s+function\s+public\.commercial_jwt_email\(\)\s+returns\s+text[\s\S]*?as\s+\$\$[\s\S]*?\$\$\s*;/i,
  );
  assert.ok(fnMatch, '0068 must redefine public.commercial_jwt_email()');
  const fn = fnMatch[0];
  assert.match(fn, /security\s+definer/i);
  assert.match(fn, /set\s+search_path\s*=\s*''/i);
  assert.match(fn, /from\s+auth\.users/i);
  assert.match(fn, /auth\.uid\(\)/i);
  assert.match(fn, /email_confirmed_at\s+is\s+not\s+null/i);
  assert.match(fn, /lower\(coalesce\(auth\.jwt\(\)\s*->>\s*'email',\s*''\)\)/i);
  assert.match(fn, /coalesce\([\s\S]*,\s*''\s*\)/i);
});

test('0068 binds selected_by_email = public.commercial_jwt_email() in both realtor pay insert and update policies', () => {
  const sql = readSql(upPath);

  assert.match(sql, /drop\s+policy\s+if\s+exists\s+realtor_pay_realtor_insert\s+on\s+public\.commercial_realtor_pay_selections/i);
  assert.match(sql, /drop\s+policy\s+if\s+exists\s+realtor_pay_realtor_update\s+on\s+public\.commercial_realtor_pay_selections/i);

  const insertPol = sql.match(/create\s+policy\s+realtor_pay_realtor_insert\s+on\s+public\.commercial_realtor_pay_selections[\s\S]*?;/i)?.[0];
  assert.ok(insertPol, 'realtor_pay_realtor_insert policy must be recreated');
  assert.match(insertPol, /for\s+insert\s+to\s+authenticated/i);
  assert.match(insertPol, /public\.commercial_member_role\(deal_id\)\s*=\s*'realtor'/i);
  assert.match(insertPol, /locked\s*=\s*false/i);
  assert.match(insertPol, /locked_by_email\s+is\s+null/i);
  assert.match(insertPol, /locked_at\s+is\s+null/i);
  assert.match(insertPol, /selected_by_email\s*=\s*public\.commercial_jwt_email\(\)/i);
  assert.match(insertPol, /public\.commercial_jwt_email\(\)\s*<>\s*''/i);

  const updatePol = sql.match(/create\s+policy\s+realtor_pay_realtor_update\s+on\s+public\.commercial_realtor_pay_selections[\s\S]*?;/i)?.[0];
  assert.ok(updatePol, 'realtor_pay_realtor_update policy must be recreated');
  assert.match(updatePol, /for\s+update\s+to\s+authenticated/i);
  assert.match(updatePol, /using\s*\([\s\S]*public\.commercial_member_role\(deal_id\)\s*=\s*'realtor'[\s\S]*locked\s*=\s*false[\s\S]*\)/i);
  assert.match(updatePol, /with\s+check\s*\([\s\S]*selected_by_email\s*=\s*public\.commercial_jwt_email\(\)[\s\S]*\)/i);
  assert.match(updatePol, /with\s+check\s*\([\s\S]*public\.commercial_jwt_email\(\)\s*<>\s*''[\s\S]*\)/i);
  assert.match(updatePol, /with\s+check\s*\([\s\S]*locked\s*=\s*false[\s\S]*locked_by_email\s+is\s+null[\s\S]*locked_at\s+is\s+null[\s\S]*\)/i);
});

test('0068 enables RLS on commercial_access_private.sheet_sync_targets and preserves revoke all', () => {
  const sql = readSql(upPath);
  assert.match(sql, /alter\s+table\s+commercial_access_private\.sheet_sync_targets\s+enable\s+row\s+level\s+security\s*;/i);
  assert.match(sql, /revoke\s+all\s+on\s+commercial_access_private\.sheet_sync_targets\s+from\s+public,\s*anon,\s*authenticated\s*;/i);
});

test('paired undo migration reverses 0068 cleanly and is excluded from auto-apply in supabase/migrations', () => {
  const undoSql = readSql(undoPath);
  assert.match(undoSql, /alter\s+table\s+commercial_access_private\.sheet_sync_targets\s+disable\s+row\s+level\s+security\s*;/i);
  assert.match(undoSql, /revoke\s+all\s+on\s+commercial_access_private\.sheet_sync_targets\s+from\s+public,\s*anon,\s*authenticated\s*;/i);
  assert.match(undoSql, /drop\s+policy\s+if\s+exists\s+realtor_pay_realtor_insert\s+on\s+public\.commercial_realtor_pay_selections/i);
  assert.match(undoSql, /drop\s+policy\s+if\s+exists\s+realtor_pay_realtor_update\s+on\s+public\.commercial_realtor_pay_selections/i);
  const undoFn = undoSql.match(
    /create\s+or\s+replace\s+function\s+public\.commercial_jwt_email\(\)\s+returns\s+text[\s\S]*?as\s+\$\$[\s\S]*?\$\$\s*;/i,
  )?.[0];
  assert.ok(undoFn, 'undo migration must restore public.commercial_jwt_email()');
  assert.doesNotMatch(undoFn, /email_confirmed_at/i);
  assert.match(undoFn, /lower\(coalesce\(auth\.jwt\(\)\s*->>\s*'email',\s*''\)\)/i);

  // Verify apply-migrations.mjs schedules 0068 up migration and never schedules any undo file.
  const files = listMigrationFiles(migrationsDir);
  const baseline = readBaseline(join(root, 'supabase', 'migrations-baseline.json'));
  const pending = findPendingMigrations(files, new Set(), { baseline }).map((f) => f.name);
  assert.ok(pending.includes('0068_harden_commercial_rls_identity'), '0068 up migration must be discoverable');
  assert.ok(!pending.some((name) => /undo/i.test(name)), 'undo SQL must never be auto-applied by apply-migrations.mjs');
});

test('policy predicate model rejects spoofed emails and unconfirmed or mismatched JWTs', () => {
  const users = new Map([
    ['u-confirmed', { id: 'u-confirmed', email: 'realtor@fixture.invalid', email_confirmed_at: '2026-12-01T00:00:00Z' }],
    ['u-unconfirmed', { id: 'u-unconfirmed', email: 'unconfirmed@fixture.invalid', email_confirmed_at: null }],
  ]);
  const memberships = new Map([
    ['realtor@fixture.invalid', 'realtor'],
    ['unconfirmed@fixture.invalid', 'realtor'],
  ]);

  function commercialJwtEmail(jwt) {
    if (!jwt?.sub) return '';
    const u = users.get(jwt.sub);
    const jwtEmail = String(jwt.email ?? '').toLowerCase();
    if (!u || !u.email_confirmed_at || !u.email) return '';
    return u.email.toLowerCase() === jwtEmail ? u.email.toLowerCase() : '';
  }

  function allowsRealtorPayWrite(jwt, row) {
    const email = commercialJwtEmail(jwt);
    const role = email ? memberships.get(email) ?? null : null;
    return (
      role === 'realtor' &&
      row.locked === false &&
      row.locked_by_email === null &&
      row.locked_at === null &&
      email !== '' &&
      row.selected_by_email === email
    );
  }

  const baseRow = { locked: false, locked_by_email: null, locked_at: null };

  // Confirmed realtor writing with own email: allowed
  assert.equal(
    allowsRealtorPayWrite(
      { sub: 'u-confirmed', email: 'realtor@fixture.invalid' },
      { ...baseRow, selected_by_email: 'realtor@fixture.invalid' },
    ),
    true,
  );

  // Confirmed realtor spoofing another email: rejected
  assert.equal(
    allowsRealtorPayWrite(
      { sub: 'u-confirmed', email: 'realtor@fixture.invalid' },
      { ...baseRow, selected_by_email: 'victim@fixture.invalid' },
    ),
    false,
  );

  // Confirmed realtor omitting selected_by_email: rejected
  assert.equal(
    allowsRealtorPayWrite(
      { sub: 'u-confirmed', email: 'realtor@fixture.invalid' },
      { ...baseRow, selected_by_email: null },
    ),
    false,
  );

  // Unconfirmed email in auth.users: commercial_jwt_email() returns '' and write is rejected
  assert.equal(commercialJwtEmail({ sub: 'u-unconfirmed', email: 'unconfirmed@fixture.invalid' }), '');
  assert.equal(
    allowsRealtorPayWrite(
      { sub: 'u-unconfirmed', email: 'unconfirmed@fixture.invalid' },
      { ...baseRow, selected_by_email: 'unconfirmed@fixture.invalid' },
    ),
    false,
  );

  // Confirmed user with forged/stale JWT email claim: commercial_jwt_email() returns ''
  assert.equal(commercialJwtEmail({ sub: 'u-confirmed', email: 'other@fixture.invalid' }), '');

  // Unauthenticated request (no sub): returns ''
  assert.equal(commercialJwtEmail({ sub: null, email: 'realtor@fixture.invalid' }), '');
});

test('realtorPaySelection normalizes mixed-case session emails to lowercase for RLS match', async () => {
  let payload;
  const client = {
    from(table) {
      assert.equal(table, REALTOR_PAY_TABLE);
      return {
        upsert(row) {
          payload = row;
          return { select: () => ({ single: async () => ({ data: row }) }) };
        },
      };
    },
  };

  await saveRealtorPay(client, 'deal-1', 'option_1_bonus', { email: '  Realtor@Fixture.INVALID ', name: 'Alexis' });
  assert.equal(payload.selected_by_email, 'realtor@fixture.invalid');

  await saveRealtorAcquisitionPay(client, 'deal-1', 'option_a_refi', { email: 'Realtor@Fixture.INVALID', name: 'Alexis' });
  assert.equal(payload.selected_by_email, 'realtor@fixture.invalid');

  await setRealtorPayLock(client, 'deal-1', true, { email: 'Owner@Fixture.INVALID' });
  assert.equal(payload.locked_by_email, 'owner@fixture.invalid');
});
