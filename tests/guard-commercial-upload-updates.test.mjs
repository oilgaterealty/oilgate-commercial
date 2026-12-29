import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyMigrations } from '../scripts/apply-migrations.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');

test('0068 up migration installs BEFORE UPDATE trigger, CHECK constraint, and storage_path prefix policies', () => {
  const upPath = 'supabase/migrations/0068_guard_commercial_upload_updates.sql';
  assert.ok(existsSync(join(root, upPath)), '0068 up migration must exist');
  const sql = read(upPath);

  assert.match(sql, /^\s*--[\s\S]*begin;/i);
  assert.match(sql, /notify pgrst,\s*'reload schema';/i);
  assert.match(sql, /commit;\s*$/i);
  assert.doesNotMatch(sql, /\b(drop table|drop column|truncate|delete from)\b/i);

  // Trigger function must be SECURITY INVOKER so current_user is never escalated to postgres.
  assert.match(sql, /create or replace function public\.commercial_uploads_guard_update\(\)\s*returns trigger/i);
  assert.doesNotMatch(sql, /security definer/i, 'trigger function must stay SECURITY INVOKER');
  assert.match(sql, /set search_path = public/i);

  // Owner and service_role bypass for legitimate owner actions and drive-relay background updates.
  assert.match(sql, /public\.commercial_is_owner\(\)/i);
  assert.match(sql, /coalesce\(auth\.jwt\(\)\s*->>\s*'role',\s*''\)\s*=\s*'service_role'/i);

  // Immutable and owner-only columns rejected for non-owners.
  for (const col of [
    'id',
    'deal_id',
    'storage_path',
    'file_name',
    'mime',
    'size_bytes',
    'kind',
    'uploaded_by_email',
    'uploaded_by_role',
    'drive_file_id',
    'created_at',
    'featured',
    'share_public_viewer',
  ]) {
    assert.match(
      sql,
      new RegExp(`new\\.${col}\\s+is\\s+distinct\\s+from\\s+old\\.${col}`, 'i'),
      `trigger must guard column ${col}`,
    );
  }

  // Non-owners cannot flip seller visibility on photos, while document visibility/audience/note remain mutable.
  assert.match(sql, /old\.kind\s*=\s*'photo'\s+and\s+new\.visibility\s+is\s+distinct\s+from\s+old\.visibility/i);

  // Trigger attachment.
  assert.match(
    sql,
    /create trigger commercial_uploads_guard_update_trg\s+before update on public\.commercial_uploads\s+for each row\s+execute function public\.commercial_uploads_guard_update\(\)/i,
  );

  // CHECK constraint enforcing storage_path prefix invariant with safe validation.
  assert.match(
    sql,
    /add constraint commercial_uploads_storage_path_prefix_check\s+check\s*\(\s*storage_path like deal_id::text \|\| '\/%'\s*\)\s+not valid/i,
  );
  assert.match(sql, /validate constraint commercial_uploads_storage_path_prefix_check/i);

  // Policy hardening on commercial_uploads (uploads_share) and storage.objects (commercial_files_read).
  assert.match(
    sql,
    /alter policy uploads_share on public\.commercial_uploads[\s\S]*with check\s*\([\s\S]*storage_path like deal_id::text \|\| '\/%'/i,
  );
  assert.match(
    sql,
    /create policy commercial_files_read on storage\.objects for select to authenticated using\s*\([\s\S]*bucket_id = 'commercial-files'[\s\S]*u\.storage_path like u\.deal_id::text \|\| '\/%'/i,
  );
});

test('matching undo migration exists under supabase/migrations/undo/ and cleanly reverts 0068', () => {
  const undoPath = 'supabase/migrations/undo/0068_guard_commercial_upload_updates_undo.sql';
  assert.ok(existsSync(join(root, undoPath)), 'matching undo migration must exist');
  const sql = read(undoPath);

  assert.match(sql, /^\s*--[\s\S]*begin;/i);
  assert.match(sql, /drop trigger if exists commercial_uploads_guard_update_trg on public\.commercial_uploads;/i);
  assert.match(sql, /drop function if exists public\.commercial_uploads_guard_update\(\);/i);
  assert.match(sql, /drop constraint if exists commercial_uploads_storage_path_prefix_check;/i);
  assert.match(sql, /alter policy uploads_share on public\.commercial_uploads/i);
  assert.match(sql, /create policy commercial_files_read on storage\.objects/i);
  assert.match(sql, /notify pgrst,\s*'reload schema';/i);
  assert.match(sql, /commit;\s*$/i);
});

test('applyMigrations dry-run queues 0068 up migration and ignores undo file without stderr warnings', async () => {
  let stdout = '';
  let stderr = '';
  const result = await applyMigrations({
    token: 'mock-access-token-value',
    projectRef: 'testref123',
    migrationsDir: join(root, 'supabase/migrations'),
    baselinePath: join(root, 'supabase/migrations-baseline.json'),
    dryRun: true,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify([]);
      },
    }),
    stdout: { write: (s) => { stdout += String(s); } },
    stderr: { write: (s) => { stderr += String(s); } },
  });

  assert.equal(result.exitCode, 0);
  assert.ok(result.pending.includes('0068_guard_commercial_upload_updates'));
  assert.ok(!result.pending.some((n) => n.includes('undo')), 'undo migration must not be auto-applied');
  assert.equal(stderr, '', 'must not emit warnings for undo migration');
  assert.match(stdout, /0068_guard_commercial_upload_updates/);
});

test('Photos.jsx restricts featured cover-photo star control to owner while Files.jsx preserves realtor document sharing', () => {
  const photosSrc = read('src/components/Photos.jsx');
  const filesSrc = read('src/components/Files.jsx');

  // Photos.jsx star() and button must be owner-only and surface errors.
  assert.match(photosSrc, /const star = async \(r\) => \{\s*if \(!owner\) return;/);
  assert.match(photosSrc, /\{owner && <button onClick=\{\(\) => star\(r\)\}/);
  assert.doesNotMatch(photosSrc, /\{!preview && <button onClick=\{\(\) => star\(r\)\}/);
  assert.match(photosSrc, /Could not update cover photo/);

  // Files.jsx keeps photo sharing owner-only, audience owner-only, and document Seller chip open for realtor.
  assert.match(filesSrc, /if \(isPhoto && \(!owner \|\| preview\)\) return null;/);
  assert.match(filesSrc, /chip\(r\.visibility === 'seller', 'Seller'/);
  assert.match(filesSrc, /isPhoto && owner && chip\(Boolean\(r\.share_public_viewer\), 'Public viewer'/);
  assert.match(filesSrc, /!isPhoto && owner && AUD\.map/);
});
