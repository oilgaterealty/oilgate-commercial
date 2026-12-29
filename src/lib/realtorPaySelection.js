// Buyer-side only. Never import this module from a Seller entrypoint.
export const REALTOR_PAY_TABLE = 'commercial_realtor_pay_selections';
export const REALTOR_ACQUISITION_OPTIONS = [
  { id: 'option_a_refi', shortLabel: 'Option A', label: 'Option A · Refi bonus — featured', timing: 'refi', amount: 10000 },
  { id: 'option_b_closing', shortLabel: 'Option B', label: 'Option B · Standard 3% at closing', timing: 'closing', amount: 8250 },
];
export const REALTOR_PAY_OPTIONS = [
  { id: 'option_1_bonus', label: 'Option 1: $600/unit ($6,000) — up to $16,000 total', perUnit: 600, total: 6000, combined: 16000, terms: 'If all 10 units are leased within 3 months.' },
  { id: 'option_2_split', label: 'Option 2: $500/unit ($5,000, 50/50 split) — up to $15,000 total', perUnit: 500, total: 5000, combined: 15000, terms: '$250 at move-in + $250 after the tenant’s 3rd month’s rent clears. 90-day free re-lease on early default.' },
];
export const canSelectRealtorPay = ({ preview = false, loading = false, busy = false, selection = null, dealId = null } = {}) => Boolean(dealId && !preview && !loading && !busy && !selection?.locked);
export async function loadRealtorPay(client, dealId) {
  const { data, error } = await client.from(REALTOR_PAY_TABLE).select('*').eq('deal_id', dealId).maybeSingle();
  if (error) throw error;
  return data;
}
const normalizeEmail = (email) => {
  const clean = typeof email === 'string' ? email.trim().toLowerCase() : '';
  return clean || null;
};
const stamp = (me, at) => ({
  selected_by_email: normalizeEmail(me?.email),
  selected_by_name: me?.name || me?.display_name || me?.user_metadata?.full_name || me?.user_metadata?.name || null,
  selected_at: at,
  updated_at: at,
});
export async function saveRealtorPay(client, dealId, option, me, selection = null) {
  if (selection?.locked || !REALTOR_PAY_OPTIONS.some((o) => o.id === option)) throw new Error('Selection is locked or invalid.');
  const at = new Date().toISOString();
  const { data, error } = await client.from(REALTOR_PAY_TABLE).upsert({ deal_id: dealId, lease_up_option: option, ...stamp(me, at) }, { onConflict: 'deal_id' }).select('*').single();
  if (error) throw error;
  return data;
}
export async function saveRealtorAcquisitionPay(client, dealId, acqOption, me, selection = null) {
  if (selection?.locked || !REALTOR_ACQUISITION_OPTIONS.some((o) => o.id === acqOption)) throw new Error('Selection is locked or invalid.');
  const at = new Date().toISOString();
  const { data, error } = await client.from(REALTOR_PAY_TABLE).upsert({ deal_id: dealId, acquisition_option: acqOption, ...stamp(me, at) }, { onConflict: 'deal_id' }).select('*').single();
  if (error) throw error;
  return data;
}
export async function setRealtorPayLock(client, dealId, locked, me) {
  const at = new Date().toISOString();
  const { data, error } = await client.from(REALTOR_PAY_TABLE).upsert({ deal_id: dealId, locked, locked_by_email: locked ? normalizeEmail(me?.email) : null, locked_at: locked ? at : null, updated_at: at }, { onConflict: 'deal_id' }).select('*').single();
  if (error) throw error;
  return data;
}
