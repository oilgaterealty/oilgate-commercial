export const canShareSellerPhoto = (role, preview = false) => role === 'owner' && !preview;

export const isSellerShared = (item) => item.source === 'upload'
  ? item.upload?.visibility === 'seller'
  : item.share_seller === true;

// Returning the updated id makes an RLS-filtered zero-row update a visible failure.
export async function saveSellerPhotoShare(client, item, shared, role, preview = false) {
  if (!canShareSellerPhoto(role, preview)) throw new Error('Only the owner can share photos with the seller.');
  let table, patch, id;
  if (item.source === 'upload') {
    table = 'commercial_uploads';
    id = item.upload?.id;
    patch = { visibility: shared ? 'seller' : 'team' };
  } else if (item.source === 'walkthrough' && ['photo', 'video'].includes(item.type)) {
    table = item.type === 'video' ? 'commercial_walkthrough_videos' : 'commercial_walkthrough_photos';
    id = item.rawId;
    patch = { share_seller: shared };
  }
  if (!table || !id) throw new Error('This photo cannot be shared.');
  const { data, error } = await client.from(table).update(patch).eq('id', id).select('id').single();
  if (error || !data) throw new Error('Could not save sharing change. Please retry.');
}
