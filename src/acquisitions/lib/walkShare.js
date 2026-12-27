// Sharing for walkthrough photos and videos: seller and public viewer visibility switches (opt-in; all other team roles see everything).
// Used by the Walkthrough and by Photos by unit so both work the same way.
export const WALK_SHARES = [
  ['share_seller', 'seller', 'S', 'Share with seller'],
  ['share_public_viewer', 'public_viewer', 'P', 'Public viewer'],
];

export const walkSharesFor = (kind = 'photo') => (kind === 'video' ? WALK_SHARES.filter(([f]) => f === 'share_seller') : WALK_SHARES);

export const walkTable = (kind) => (kind === 'video' ? 'commercial_walkthrough_videos' : 'commercial_walkthrough_photos');

// Saves one switch. Returns the error, or null.
export async function saveWalkShare(supabase, dealId, row, field, next, kind = 'photo') {
  if (!walkSharesFor(kind).some(([f]) => f === field)) return new Error('Unknown share');
  const { error } = await supabase.from(walkTable(kind)).update({ [field]: next }).eq('id', row.id).eq('deal_id', dealId);
  return error || null;
}

// Overlay and viewer buttons for one item.
export function walkShareButtons(row, onToggle, busy = false, kind = 'photo') {
  return walkSharesFor(kind).map(([field, key, icon, label]) => ({ key, icon, label, pressed: Boolean(row?.[field]), disabled: busy, onClick: () => void onToggle(row, field, kind) }));
}
