import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listMigrationFiles } from '../scripts/apply-migrations.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const migrationsDir = join(root, 'supabase/migrations');

const DEAL_ID = '550e8400-e29b-41d4-a716-446655440000';
const OWNER_UID = '11111111-1111-1111-1111-111111111111';
const SELLER_UID = '22222222-2222-2222-2222-222222222222';
const LENDER_UID = '33333333-3333-3333-3333-333333333333';
const REALTOR_UID = '44444444-4444-4444-4444-444444444444';
const REVIEWER_UID = '55555555-5555-5555-5555-555555555555';

/**
 * Replays migration files up to an optional maxNumber and extracts the latest
 * active SQL definition for each policy, function, and trigger of interest.
 */
function replayMigrations({ maxNumber = Infinity } = {}) {
  const files = listMigrationFiles(migrationsDir).filter((f) => {
    const m = /^(\d+)/.exec(f.filename);
    return m && Number.parseInt(m[1], 10) <= maxNumber;
  });

  const state = {
    policies: new Map(),
    functions: new Map(),
    triggers: new Map(),
  };

  for (const file of files) {
    const sql = readFileSync(file.filePath, 'utf8');

    // Track DROP POLICY
    for (const m of sql.matchAll(/drop\s+policy\s+(?:if\s+exists\s+)?([a-z0-9_]+)\s+on\s+([a-z0-9_.]+)\s*;/gi)) {
      state.policies.delete(`${m[2].toLowerCase()}:${m[1].toLowerCase()}`);
    }
    // Track CREATE POLICY
    for (const m of sql.matchAll(/create\s+policy\s+([a-z0-9_]+)\s+on\s+([a-z0-9_.]+)[\s\S]*?;/gi)) {
      state.policies.set(`${m[2].toLowerCase()}:${m[1].toLowerCase()}`, {
        file: file.filename,
        sql: m[0],
      });
    }
    // Track CREATE OR REPLACE FUNCTION
    for (const m of sql.matchAll(/create\s+or\s+replace\s+function\s+([a-z0-9_.]+)\s*\([^)]*\)[\s\S]*?\$\$[\s\S]*?\$\$\s*;/gi)) {
      state.functions.set(m[1].toLowerCase(), {
        file: file.filename,
        sql: m[0],
      });
    }
    // Track DROP TRIGGER
    for (const m of sql.matchAll(/drop\s+trigger\s+(?:if\s+exists\s+)?([a-z0-9_]+)\s+on\s+([a-z0-9_.]+)\s*;/gi)) {
      state.triggers.delete(`${m[2].toLowerCase()}:${m[1].toLowerCase()}`);
    }
    // Track CREATE TRIGGER
    for (const m of sql.matchAll(/create\s+trigger\s+([a-z0-9_]+)\s+[\s\S]*?\bon\s+([a-z0-9_.]+)[\s\S]*?;/gi)) {
      state.triggers.set(`${m[2].toLowerCase()}:${m[1].toLowerCase()}`, {
        file: file.filename,
        sql: m[0],
      });
    }
  }

  return state;
}

/**
 * Evaluates the active RLS policies and ownership trigger semantics extracted
 * from the replayed migration state against an in-memory deal/storage store.
 */
function createPolicyHarness(state) {
  const uploadsWriteSql = state.policies.get('public.commercial_uploads:uploads_write')?.sql || '';
  const filesWriteSql = state.policies.get('storage.objects:commercial_files_write')?.sql || '';
  const ownerTrigger = state.triggers.get('public.commercial_uploads:commercial_uploads_verify_storage_owner');
  const ownerFnSql = state.functions.get('public.commercial_verify_upload_storage_owner')?.sql || '';

  const uwBlocksCityRecords = /city-records\/%/i.test(uploadsWriteSql);
  const uwBlocksNestedSubpath = /not\s+like\s+deal_id::text\s*\|\|\s*'\/%\/%'/i.test(uploadsWriteSql);
  const cfwBlocksCityRecords = /city-records/i.test(filesWriteSql) && /array_length\s*\(\s*storage\.foldername\s*\(\s*name\s*\)\s*,\s*1\s*\)\s*=\s*1/i.test(filesWriteSql);
  const hasOwnerTrigger = Boolean(
    ownerTrigger &&
    /before\s+insert/i.test(ownerTrigger.sql) &&
    /o\.bucket_id\s*=\s*'commercial-files'/i.test(ownerFnSql) &&
    /o\.name\s*=\s*new\.storage_path/i.test(ownerFnSql) &&
    /o\.owner\s*=\s*auth\.uid\(\)/i.test(ownerFnSql),
  );

  const storageObjects = new Map(); // name -> { bucket_id, name, owner }
  const uploads = []; // rows in public.commercial_uploads

  function foldername(name) {
    const parts = String(name).split('/');
    return parts.slice(0, -1);
  }

  function storageInsert(actor, { bucket_id = 'commercial-files', name }) {
    if (actor.authRole === 'service_role') {
      storageObjects.set(name, { bucket_id, name, owner: actor.uid ?? null });
      return { ok: true };
    }
    if (bucket_id !== 'commercial-files') return { ok: false, error: 'RLS: wrong bucket' };
    const folders = foldername(name);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(folders[0] || '')) {
      return { ok: false, error: 'RLS: invalid deal folder' };
    }
    if (!['owner', 'realtor', 'seller', 'reviewer', 'lender'].includes(actor.dealRole)) {
      return { ok: false, error: 'RLS: role not permitted to write storage' };
    }
    if (cfwBlocksCityRecords && actor.dealRole !== 'owner') {
      if ((folders[1] || '').toLowerCase() === 'city-records' || folders.length !== 1 || /(^|\/)\.\.(\/|$)/.test(name)) {
        return { ok: false, error: 'RLS: commercial_files_write rejected restricted/nested path' };
      }
    }
    storageObjects.set(name, { bucket_id, name, owner: actor.uid });
    return { ok: true };
  }

  function uploadsInsert(actor, row) {
    const isServiceRole = actor.authRole === 'service_role';
    const isOwner = actor.dealRole === 'owner';

    // RLS: uploads_write (bypassed by service_role)
    if (!isServiceRole) {
      if (row.uploaded_by_email !== actor.email) return { ok: false, error: 'RLS: email mismatch' };
      if (row.uploaded_by_role !== actor.dealRole) return { ok: false, error: 'RLS: role mismatch' };
      if (!['owner', 'realtor', 'seller', 'reviewer', 'lender'].includes(actor.dealRole)) {
        return { ok: false, error: 'RLS: role not allowed' };
      }
      if (!row.storage_path.startsWith(`${row.deal_id}/`)) {
        return { ok: false, error: 'RLS: storage_path outside deal prefix' };
      }
      if (!['owner', 'realtor'].includes(actor.dealRole)) {
        if (row.visibility !== 'team' || (row.audience && row.audience.length > 0) || row.featured) {
          return { ok: false, error: 'RLS: restricted visibility/audience/featured' };
        }
      }
      if (!isOwner && uwBlocksCityRecords) {
        if (row.storage_path.toLowerCase().startsWith(`${row.deal_id.toLowerCase()}/city-records/`)) {
          return { ok: false, error: 'RLS: uploads_write rejected city-records prefix' };
        }
      }
      if (!isOwner && uwBlocksNestedSubpath) {
        const rest = row.storage_path.slice(row.deal_id.length + 1);
        if (!rest || rest.includes('/') || /(^|\/)\.\.(\/|$)/.test(row.storage_path)) {
          return { ok: false, error: 'RLS: uploads_write rejected nested or invalid subpath' };
        }
      }
    }

    // BEFORE INSERT trigger: commercial_uploads_verify_storage_owner
    if (hasOwnerTrigger && !isServiceRole && !isOwner) {
      if (
        !row.storage_path ||
        row.storage_path.toLowerCase().startsWith(`${row.deal_id.toLowerCase()}/city-records/`) ||
        row.storage_path.slice(row.deal_id.length + 1).includes('/') ||
        /(^|\/)\.\.(\/|$)/.test(row.storage_path)
      ) {
        return { ok: false, error: '42501: restricted storage path for non-owner upload' };
      }
      const obj = storageObjects.get(row.storage_path);
      if (!actor.uid || !obj || obj.bucket_id !== 'commercial-files' || obj.owner !== actor.uid) {
        return { ok: false, error: '42501: caller does not own referenced storage object' };
      }
    }

    uploads.push({ ...row });
    return { ok: true };
  }

  function canDownloadViaCommercialFilesRead(actor, storagePath) {
    // Mirrors commercial_files_read: SELECT on storage.objects granted whenever a visible commercial_uploads row matches storage.objects.name
    const obj = storageObjects.get(storagePath);
    if (!obj || obj.bucket_id !== 'commercial-files') return false;
    return uploads.some((u) => {
      if (u.storage_path !== storagePath) return false;
      // Mirrors uploads_read (0045_charlotte_next_round.sql)
      if (actor.dealRole === 'owner') return true;
      if (u.uploaded_by_email === actor.email) return true;
      if (actor.dealRole === 'seller' && u.visibility === 'seller') return true;
      if (['reviewer', 'lender', 'realtor', 'viewer'].includes(actor.dealRole) && (u.audience || []).includes(actor.dealRole)) {
        return true;
      }
      return false;
    });
  }

  return {
    flags: { uwBlocksCityRecords, uwBlocksNestedSubpath, cfwBlocksCityRecords, hasOwnerTrigger },
    storageInsert,
    uploadsInsert,
    canDownloadViaCommercialFilesRead,
  };
}

test('pre-0068 baseline reproduces the uploads_write city-records ownership bypass', () => {
  const preState = replayMigrations({ maxNumber: 67 });
  const env = createPolicyHarness(preState);

  assert.equal(env.flags.uwBlocksCityRecords, false);
  assert.equal(env.flags.hasOwnerTrigger, false);

  const owner = { authRole: 'authenticated', dealRole: 'owner', uid: OWNER_UID, email: 'owner@example.test' };
  const seller = { authRole: 'authenticated', dealRole: 'seller', uid: SELLER_UID, email: 'seller@example.test' };

  const cityRecordPath = `${DEAL_ID}/city-records/tax-card.pdf`;
  assert.equal(env.storageInsert(owner, { name: cityRecordPath }).ok, true);
  assert.equal(env.canDownloadViaCommercialFilesRead(seller, cityRecordPath), false);

  // Before 0068, seller could insert a commercial_uploads row pointing to owner's city-records file and download it.
  const spoof = env.uploadsInsert(seller, {
    deal_id: DEAL_ID,
    storage_path: cityRecordPath,
    uploaded_by_email: seller.email,
    uploaded_by_role: 'seller',
    visibility: 'team',
    audience: [],
    featured: false,
  });
  assert.equal(spoof.ok, true);
  assert.equal(env.canDownloadViaCommercialFilesRead(seller, cityRecordPath), true);
});

test('0068 migration hardens uploads_write, commercial_files_write, and installs SECURITY DEFINER ownership trigger', () => {
  const postState = replayMigrations();

  const uploadsWrite = postState.policies.get('public.commercial_uploads:uploads_write');
  const filesWrite = postState.policies.get('storage.objects:commercial_files_write');
  const ownerTrigger = postState.triggers.get('public.commercial_uploads:commercial_uploads_verify_storage_owner');
  const ownerFn = postState.functions.get('public.commercial_verify_upload_storage_owner');

  assert.equal(uploadsWrite?.file, '0068_harden_uploads_write_storage_ownership.sql');
  assert.equal(filesWrite?.file, '0068_harden_uploads_write_storage_ownership.sql');
  assert.equal(ownerTrigger?.file, '0068_harden_uploads_write_storage_ownership.sql');
  assert.equal(ownerFn?.file, '0068_harden_uploads_write_storage_ownership.sql');

  // Verify SECURITY DEFINER + locked search_path + revoke execute
  assert.match(ownerFn.sql, /security\s+definer/i);
  assert.match(ownerFn.sql, /set\s+search_path\s*=\s*public,\s*storage,\s*pg_temp/i);
  assert.match(ownerFn.sql, /o\.bucket_id\s*=\s*'commercial-files'/i);
  assert.match(ownerFn.sql, /o\.name\s*=\s*new\.storage_path/i);
  assert.match(ownerFn.sql, /o\.owner\s*=\s*auth\.uid\(\)/i);
  assert.match(ownerFn.sql, /errcode\s*=\s*'42501'/i);
  assert.match(ownerFn.sql, /coalesce\(auth\.role\(\),\s*''\)\s+not\s+in\s*\(\s*'authenticated',\s*'anon'\s*\)/i);
  assert.match(ownerFn.sql, /public\.commercial_member_role\(new\.deal_id\)\s*=\s*'owner'/i);
  assert.doesNotMatch(ownerFn.sql, /\bcurrent_user\b/i, 'must not rely on current_user inside SECURITY DEFINER');

  const upSql = readFileSync(join(migrationsDir, '0068_harden_uploads_write_storage_ownership.sql'), 'utf8');
  assert.match(upSql, /revoke\s+all\s+on\s+function\s+public\.commercial_verify_upload_storage_owner\(\)\s+from\s+public,\s*anon,\s*authenticated/i);
  assert.match(ownerTrigger.sql, /before\s+insert\s+or\s+update\s+of\s+storage_path,\s*deal_id\s+on\s+public\.commercial_uploads/i);
});

test('0068 blocks seller/lender/reviewer/realtor from indexing or writing city-records or unowned objects while preserving legitimate uploads', () => {
  const postState = replayMigrations();
  const env = createPolicyHarness(postState);

  assert.equal(env.flags.uwBlocksCityRecords, true);
  assert.equal(env.flags.uwBlocksNestedSubpath, true);
  assert.equal(env.flags.cfwBlocksCityRecords, true);
  assert.equal(env.flags.hasOwnerTrigger, true);

  const owner = { authRole: 'authenticated', dealRole: 'owner', uid: OWNER_UID, email: 'owner@example.test' };
  const serviceRole = { authRole: 'service_role', dealRole: null, uid: null, email: '' };
  const seller = { authRole: 'authenticated', dealRole: 'seller', uid: SELLER_UID, email: 'seller@example.test' };
  const lender = { authRole: 'authenticated', dealRole: 'lender', uid: LENDER_UID, email: 'lender@example.test' };
  const realtor = { authRole: 'authenticated', dealRole: 'realtor', uid: REALTOR_UID, email: 'realtor@example.test' };
  const reviewer = { authRole: 'authenticated', dealRole: 'reviewer', uid: REVIEWER_UID, email: 'reviewer@example.test' };

  // 1. Owner uploads a restricted city-records file and another private deal file.
  const cityRecordPath = `${DEAL_ID}/city-records/tax-card.pdf`;
  const ownerPrivatePath = `${DEAL_ID}/aaaa0000-0000-0000-0000-000000000001-owner-memo.pdf`;
  assert.equal(env.storageInsert(owner, { name: cityRecordPath }).ok, true);
  assert.equal(env.storageInsert(owner, { name: ownerPrivatePath }).ok, true);

  // 2. Seller and lender attempting to index owner's city-records file are rejected and cannot download it.
  for (const actor of [seller, lender, reviewer, realtor]) {
    const citySpoof = env.uploadsInsert(actor, {
      deal_id: DEAL_ID,
      storage_path: cityRecordPath,
      uploaded_by_email: actor.email,
      uploaded_by_role: actor.dealRole,
      visibility: 'team',
      audience: [],
      featured: false,
    });
    assert.equal(citySpoof.ok, false, `${actor.dealRole} must be blocked from indexing city-records`);
    assert.equal(env.canDownloadViaCommercialFilesRead(actor, cityRecordPath), false);

    // 3. Attempting to index an owner-owned top-level file is rejected by the storage ownership trigger.
    const unownedSpoof = env.uploadsInsert(actor, {
      deal_id: DEAL_ID,
      storage_path: ownerPrivatePath,
      uploaded_by_email: actor.email,
      uploaded_by_role: actor.dealRole,
      visibility: 'team',
      audience: [],
      featured: false,
    });
    assert.equal(unownedSpoof.ok, false, `${actor.dealRole} must be blocked from indexing unowned object`);
    assert.match(unownedSpoof.error, /42501/);
    assert.equal(env.canDownloadViaCommercialFilesRead(actor, ownerPrivatePath), false);

    // 4. Attempting to upload directly into <deal_id>/city-records/* is rejected by commercial_files_write.
    const cityWrite = env.storageInsert(actor, { name: `${DEAL_ID}/city-records/forged-${actor.dealRole}.pdf` });
    assert.equal(cityWrite.ok, false, `${actor.dealRole} must be blocked from writing city-records`);
  }

  // 5. Legitimate member uploads (Files.jsx flow: upload to <deal_id>/<uuid>-<name> first, then insert metadata) succeed.
  for (const actor of [seller, lender, reviewer, realtor]) {
    const ownPath = `${DEAL_ID}/bbbb0000-0000-0000-0000-000000000002-${actor.dealRole}-doc.pdf`;
    assert.equal(env.storageInsert(actor, { name: ownPath }).ok, true);
    const ins = env.uploadsInsert(actor, {
      deal_id: DEAL_ID,
      storage_path: ownPath,
      uploaded_by_email: actor.email,
      uploaded_by_role: actor.dealRole,
      visibility: 'team',
      audience: [],
      featured: false,
    });
    assert.equal(ins.ok, true, `${actor.dealRole} legitimate upload should succeed: ${ins.error || ''}`);
    assert.equal(env.canDownloadViaCommercialFilesRead(actor, ownPath), true);
  }

  // 6. Owner and service_role (even with null auth.uid()) continue to succeed, including city-records.
  const ownerCityRow = env.uploadsInsert(owner, {
    deal_id: DEAL_ID,
    storage_path: cityRecordPath,
    uploaded_by_email: owner.email,
    uploaded_by_role: 'owner',
    visibility: 'team',
    audience: [],
    featured: false,
  });
  assert.equal(ownerCityRow.ok, true);

  const serviceRow = env.uploadsInsert(serviceRole, {
    deal_id: DEAL_ID,
    storage_path: `${DEAL_ID}/city-records/seeded-record.pdf`,
    uploaded_by_email: 'owner@example.test',
    uploaded_by_role: 'owner',
    visibility: 'team',
    audience: [],
    featured: false,
  });
  assert.equal(serviceRow.ok, true);
});

test('paired undo migration exists, restores prior policies, and is ignored by apply-migrations', () => {
  const undoPath = join(migrationsDir, '0068_harden_uploads_write_storage_ownership.undo.sql');
  assert.equal(existsSync(undoPath), true, 'paired undo migration file must exist');

  const undoSql = readFileSync(undoPath, 'utf8');
  assert.match(undoSql, /drop\s+trigger\s+if\s+exists\s+commercial_uploads_verify_storage_owner\s+on\s+public\.commercial_uploads/i);
  assert.match(undoSql, /drop\s+function\s+if\s+exists\s+public\.commercial_verify_upload_storage_owner\(\)/i);
  assert.match(undoSql, /create\s+policy\s+uploads_write\s+on\s+public\.commercial_uploads/i);
  assert.match(undoSql, /create\s+policy\s+commercial_files_write\s+on\s+storage\.objects/i);

  // Confirm apply-migrations.mjs includes the up migration and excludes the undo migration.
  const listed = listMigrationFiles(migrationsDir).map((f) => f.filename);
  assert.ok(listed.includes('0068_harden_uploads_write_storage_ownership.sql'));
  assert.ok(!listed.includes('0068_harden_uploads_write_storage_ownership.undo.sql'));
});
