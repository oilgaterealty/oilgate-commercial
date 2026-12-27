import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isPublicViewerShared, savePublicViewerPhotoShare } from '../src/acquisitions/lib/sellerPhotoShare.js';
import { WALK_SHARES, walkSharesFor, saveWalkShare, walkShareButtons } from '../src/acquisitions/lib/walkShare.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('0065 migration adds share_public_viewer opt-in default false and gates commercial_open_viewer_public', () => {
  const sql = read('supabase/migrations/0065_charlotte_public_viewer_photo_optin.sql');
  assert.match(sql, /^\s*--[\s\S]*begin;/i);
  assert.match(sql, /notify pgrst,\s*'reload schema';/);
  assert.match(sql, /commit;\s*$/i);
  assert.doesNotMatch(sql, /\b(drop table|drop column|truncate|delete from)\b/i);
  assert.match(sql, /alter table public\.commercial_walkthrough_photos[\s\S]*add column if not exists share_public_viewer boolean not null default false/i);
  assert.match(sql, /alter table public\.commercial_uploads[\s\S]*add column if not exists share_public_viewer boolean not null default false/i);
  assert.match(sql, /and \(u\.featured = true or u\.share_public_viewer = true\)/i);
  assert.match(sql, /and p\.share_public_viewer = true/i);
  assert.match(sql, /grant execute on function public\.commercial_open_viewer_public\(text\) to anon, authenticated/i);
});

test('open-viewer-photos edge function defensively filters public slug responses to featured or share_public_viewer', () => {
  const fn = read('supabase/functions/open-viewer-photos/index.ts');
  assert.match(fn, /row\?\.featured === true \|\| row\?\.share_public_viewer === true/);
  assert.match(fn, /row\?\.share_public_viewer === true/);
});

test('walkShare exposes Public viewer alongside Seller for photos only and saves share_public_viewer', async () => {
  assert.deepEqual(WALK_SHARES.map(([f]) => f), ['share_seller', 'share_public_viewer']);
  assert.deepEqual(walkSharesFor('photo').map(([f]) => f), ['share_seller', 'share_public_viewer']);
  assert.deepEqual(walkSharesFor('video').map(([f]) => f), ['share_seller']);

  const photoBtns = walkShareButtons({ share_seller: false, share_public_viewer: true }, () => {}, false, 'photo');
  assert.deepEqual(photoBtns.map((b) => [b.key, b.label, b.pressed]), [
    ['seller', 'Share with seller', false],
    ['public_viewer', 'Public viewer', true],
  ]);

  const videoBtns = walkShareButtons({ share_seller: true }, () => {}, false, 'video');
  assert.deepEqual(videoBtns.map((b) => b.key), ['seller']);

  const calls = [];
  const fakeSupabase = {
    from: (t) => ({
      update: (patch) => {
        calls.push([t, patch]);
        return { eq: () => ({ eq: async () => ({ error: null }) }) };
      },
    }),
  };
  assert.equal(await saveWalkShare(fakeSupabase, 'd1', { id: 'p1' }, 'share_public_viewer', true, 'photo'), null);
  assert.deepEqual(calls, [['commercial_walkthrough_photos', { share_public_viewer: true }]]);
  assert.ok((await saveWalkShare(fakeSupabase, 'd1', { id: 'v1' }, 'share_public_viewer', true, 'video')) instanceof Error);
});

test('savePublicViewerPhotoShare enforces owner-only and persists share_public_viewer for uploads and walkthrough photos', async () => {
  assert.equal(isPublicViewerShared({ source: 'upload', upload: { share_public_viewer: true } }), true);
  assert.equal(isPublicViewerShared({ source: 'upload', upload: { share_public_viewer: false } }), false);
  assert.equal(isPublicViewerShared({ source: 'walkthrough', share_public_viewer: true }), true);
  assert.equal(isPublicViewerShared({ source: 'walkthrough', share_public_viewer: false }), false);

  await assert.rejects(savePublicViewerPhotoShare({}, { source: 'walkthrough', type: 'photo', rawId: 'p1' }, true, 'seller', false), /Only the owner/);
  await assert.rejects(savePublicViewerPhotoShare({}, { source: 'walkthrough', type: 'photo', rawId: 'p1' }, true, 'owner', true), /Only the owner/);
  await assert.rejects(savePublicViewerPhotoShare({}, { source: 'walkthrough', type: 'video', rawId: 'v1' }, true, 'owner', false), /cannot be shared/);

  for (const [item, table] of [
    [{ source: 'upload', upload: { id: 'u1' } }, 'commercial_uploads'],
    [{ source: 'walkthrough', type: 'photo', rawId: 'p1' }, 'commercial_walkthrough_photos'],
  ]) {
    const calls = [];
    const client = {
      from: (t) => {
        calls.push(t);
        return {
          update: (patch) => {
            calls.push(patch);
            return { eq: (k, id) => { calls.push([k, id]); return { select: () => ({ single: async () => ({ data: { id } }) }) }; } };
          },
        };
      },
    };
    await savePublicViewerPhotoShare(client, item, true, 'owner', false);
    assert.deepEqual(calls, [table, { share_public_viewer: true }, ['id', item.upload?.id || item.rawId]]);
  }
});

test('OpenViewer collapses public view into single Property section and hides UnitGallery on public view', () => {
  const ov = read('src/views/OpenViewer.jsx');
  assert.match(ov, /const isPublicView = !isOpenViewerToken\(token\);/);
  assert.match(ov, /const gLabel = isPublicView \? 'Property' : /);
  assert.match(ov, /group: isPublicView \? 'property' : /);
  assert.match(ov, /\{!isPublicView && \(\s*<InPagePanel[^>]*open=\{unitGalleryOpen\}/);
  assert.match(ov, /onOpenUnitGallery=\{!isPublicView && walkthroughPhotos\.length > 0/);
});
