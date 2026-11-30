// Runs around the existing migration runner; logs counts only, never credentials or media.
import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { runQuery } from './apply-migrations.mjs';

const phase = process.argv[2];
assert.ok(['before', 'after'].includes(phase));
const query = (sql) => runQuery({ projectRef: process.env.SUPABASE_PROJECT_REF, token: process.env.SUPABASE_ACCESS_TOKEN, query: sql });
const [counts] = await query(`select
  (select count(*) from public.commercial_walkthrough_photos where deal_id=d.id) as photos,
  (select count(*) from public.commercial_walkthrough_photos where deal_id=d.id and share_seller) as shared_photos,
  (select count(*) from public.commercial_walkthrough_videos where deal_id=d.id) as videos,
  (select count(*) from public.commercial_walkthrough_videos where deal_id=d.id and share_seller) as shared_videos,
  (select count(*) from public.commercial_uploads where deal_id=d.id and kind='photo' and visibility='seller') as uploads_seller,
  (select count(*) from public.commercial_uploads where deal_id=d.id and kind='photo' and visibility='team') as uploads_team,
  exists(select 1 from supabase_migrations.schema_migrations where name='0048_charlotte_seller_photo_opt_in') as applied
from public.commercial_deals d where slug='charlotte';`);
assert.ok(counts, 'Charlotte deal must exist');
console.log(`Charlotte ${phase}: ${JSON.stringify(counts)}`);
const snapshot = new URL('../.seller-photo-before.json', import.meta.url);
if (phase === 'before') writeFileSync(snapshot, JSON.stringify(counts));
else {
  const before = JSON.parse(readFileSync(snapshot, 'utf8'));
  for (const key of ['photos', 'videos', 'uploads_seller', 'uploads_team']) assert.equal(counts[key], before[key], `${key} must stay intact`);
  // Subsequent reruns preserve any new explicit owner opt-ins.
  if (!before.applied) for (const key of ['shared_photos', 'shared_videos']) assert.equal(Number(counts[key]), 0, `${key} must start at zero`);
  const defaults = await query(`select table_name,column_default from information_schema.columns where table_schema='public' and table_name in ('commercial_walkthrough_photos','commercial_walkthrough_videos') and column_name='share_seller';`);
  assert.equal(defaults.length, 2);
  for (const row of defaults) assert.equal(row.column_default, 'false');
  const [policy] = await query(`select qual,with_check from pg_policies where schemaname='public' and tablename='commercial_uploads' and policyname='uploads_share';`);
  assert.ok(policy?.qual.includes('commercial_is_owner()') && policy?.with_check.includes('commercial_is_owner()'));
  console.log('PASS walkthrough opt-in defaults, uploads preserved, owner UPDATE policy parity');
}
