import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { canShareSellerPhoto, isSellerShared, saveSellerPhotoShare } from '../src/acquisitions/lib/sellerPhotoShare.js';
import { sharedPhotos } from '../src/acquisitions/lib/leaseUp.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('only the real owner may share gallery media', async () => {
  for (const role of ['seller', 'realtor', 'reviewer', 'lender', 'viewer', 'guest', 'owner']) {
    for (const preview of [true, false]) {
      assert.equal(canShareSellerPhoto(role, preview), role === 'owner' && !preview);
      if (!canShareSellerPhoto(role, preview)) await assert.rejects(
        saveSellerPhotoShare({}, {}, true, role, preview), /Only the owner/);
    }
  }
});

test('share and unshare persist to the correct table and raw media id; errors and RLS no-ops fail', async () => {
  for (const [item, table] of [
    [{ source: 'upload', upload: { id: 'upload', visibility: 'team' } }, 'commercial_uploads'],
    [{ source: 'walkthrough', type: 'photo', rawId: 'photo' }, 'commercial_walkthrough_photos'],
    [{ source: 'walkthrough', type: 'video', rawId: 'video' }, 'commercial_walkthrough_videos'],
  ]) for (const shared of [true, false]) {
    const calls = [];
    const client = { from: (t) => {
      calls.push(t);
      return { update: (patch) => { calls.push(patch); return { eq: (key, id) => {
        calls.push([key, id]); return { select: () => ({ single: async () => ({ data: { id } }) }) };
      } }; } };
    } };
    await saveSellerPhotoShare(client, item, shared, 'owner');
    assert.deepEqual(calls, [table, item.source === 'upload' ? { visibility: shared ? 'seller' : 'team' } : { share_seller: shared }, ['id', item.upload?.id || item.rawId]]);
    const fail = (result) => ({ from: () => ({ update: () => ({ eq: () => ({ select: () => ({ single: async () => result }) }) }) }) });
    await assert.rejects(saveSellerPhotoShare(fail({ error: { message: 'denied' } }), item, shared, 'owner'), /Could not save/);
    await assert.rejects(saveSellerPhotoShare(fail({ data: null }), item, shared, 'owner'), /Could not save/);
  }
});

test('real Seller filtering requires explicit consent and photo query selects that consent', () => {
  assert.deepEqual(sharedPhotos('seller', [{ id: 1, share_seller: true }, { id: 2, share_seller: false }, { id: 3 }]).map((r) => r.id), [1]);
  const photos = read('src/acquisitions/components/Photos.jsx');
  assert.match(photos, /role === 'owner' \|\| role === 'seller' \|\| preview \? ',share_seller'/);
  assert.match(photos, /base = base.filter\(\(r\) => r.visibility === 'seller'\)/);
  assert.match(photos, /setShareOverrides\(\(current\) => \(\{ \.\.\.current, \[item.id\]: previous \}\)\)/);
  assert.match(photos, /setShareError\(error.message/);
  assert.equal(isSellerShared({ source: 'upload', upload: { visibility: 'seller' } }), true);
  assert.equal(isSellerShared({ source: 'walkthrough', share_seller: false }), false);
});

test('both cover viewers wire owner-only actions; photo chip and overlay helpers enforce ownership', () => {
  for (const file of ['src/acquisitions/views/Dashboard.jsx', 'src/acquisitions/components/Photos.jsx']) {
    const source = read(file);
    assert.match(source, /const owner = role === 'owner' && !preview/);
    assert.match(source, /<Cover[^>]+actions=\{owner \? gallery.shareActions : undefined\}/);
    assert.match(source, /gallery.shareError/);
  }
  const files = read('src/acquisitions/components/Files.jsx');
  assert.match(files, /function uploadShareButtons[^]*?if \(!owner\) return \[\]/);
  assert.match(files, /if \(isPhoto && \(!owner \|\| preview\)\) return null/);
  assert.match(read('src/acquisitions/views/Seller.jsx'), /flatGrid/);
});

test('migration resets only Charlotte walkthrough consent and preserves all regular uploads', () => {
  const sql = read('supabase/migrations/0048_charlotte_seller_photo_opt_in.sql');
  assert.equal((sql.match(/set default false/g) || []).length, 2);
  assert.equal((sql.match(/where slug = 'charlotte'/g) || []).length, 2);
  assert.doesNotMatch(sql, /update public.commercial_uploads/);
  assert.equal((sql.match(/public.commercial_is_owner\(\)/g) || []).length, 2);
});
