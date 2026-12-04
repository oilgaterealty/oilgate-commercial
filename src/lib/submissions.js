// Team input: realtors, reviewers and lenders save comps, proposed numbers, lender terms and notes.
// Saving IS sending: the owner sees every save right away in the Docs + Team Input tab.
// Every write goes through validated database functions (migration 0057); nobody writes the table directly.
import { useEffect, useState } from 'react';
import { supabase } from './supabase.js';
export { buyerName } from './people.js';

export const INPUT_ROLES = ['realtor', 'reviewer', 'lender'];
export const KIND_LABEL = { comp: 'Comp', offer: 'Proposed numbers', terms: 'Lender terms', note: 'Note' };
export const STATUS_LABEL = { sent: 'Waiting on you', accepted: 'Accepted', declined: 'Passed' };
export const MY_STATUS_LABEL = { sent: 'Saved, not answered yet', accepted: 'Accepted', declined: 'Passed' };

export const canSendInput = (role, preview) => INPUT_ROLES.includes(role) && !preview;

// Turn a database error into one plain sentence for the person.
export function inputError(error) {
  const msg = String(error?.message || '');
  if (!msg) return 'Did not save. Try again.';
  if (error?.code === '42501' || /not allowed/i.test(msg)) return 'Your sign-in cannot save here.';
  return msg.length > 160 ? 'Did not save. Try again.' : msg;
}

// Save new input (id null) or update your own unanswered input. Returns { row, error }.
export async function saveInput(deal, { id = null, kind, title = '', body = '', data = {} }) {
  const { data: row, error } = await supabase.rpc('commercial_submission_save', {
    p_deal: deal.id, p_id: id, p_kind: kind, p_title: title, p_body: body, p_data: data,
  });
  return { row: row || null, error: error ? inputError(error) : '' };
}

// Save, and if the earlier row was already answered by the owner, start a new one instead.
export async function saveOrRenew(deal, input) {
  const first = await saveInput(deal, input);
  if (first.error && input.id && /Already answered|not allowed/i.test(first.error)) {
    return saveInput(deal, { ...input, id: null });
  }
  return first;
}

export async function removeInput(id) {
  const { error } = await supabase.rpc('commercial_submission_delete', { p_id: id });
  return error ? inputError(error) : '';
}

// Owner: accept / decline / back to waiting, and/or reply.
export async function answerInput(id, status, reply = '') {
  const { data, error } = await supabase.rpc('commercial_submission_decide', { p_id: id, p_status: status, p_reply: reply });
  return { row: data || null, error: error ? inputError(error) : '' };
}

// Loads the rows this sign-in may read (owner: everyone's; others: only their own), live.
export function useSubmissions(deal, { enabled = true } = {}) {
  const [rows, setRows] = useState(null);
  const [tick, setTick] = useState(0);
  const dealId = deal?.id;
  useEffect(() => {
    if (!enabled || !dealId) { setRows([]); return undefined; }
    let live = true;
    supabase.from('commercial_submissions').select('*').eq('deal_id', dealId).order('updated_at', { ascending: false }).limit(300)
      .then(({ data, error }) => { if (live) setRows(error ? [] : (data || [])); });
    return () => { live = false; };
  }, [dealId, enabled, tick]);
  useEffect(() => {
    if (!enabled || !dealId || typeof supabase?.channel !== 'function') return undefined;
    const ch = supabase
      .channel(`team-input-${dealId}-${Math.random()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'commercial_submissions', filter: `deal_id=eq.${dealId}` }, () => setTick((n) => n + 1))
      .subscribe();
    return () => { if (typeof supabase?.removeChannel === 'function') supabase.removeChannel(ch); };
  }, [dealId, enabled]);
  return { rows, reload: () => setTick((n) => n + 1) };
}

// Lender terms never wait on the owner: there's nothing to accept or pass, he just reads them.
export const waitingCount = (rows) => (rows || []).filter((r) => r.status === 'sent' && r.kind !== 'terms').length;

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// The numbers someone changed in the what-if, as typed rows { label, from, to } (numbers only).
// Mirrors whatIfMessage so the owner sees exactly what the summary text says.
export function whatIfChanges({ original, base, offers = [], labels = {}, structures = {}, defaults = {} }) {
  const out = [];
  if (!original) return out;
  const ob = original.base || {};
  const nb = base || {};
  for (const k of Object.keys({ ...ob, ...nb })) {
    if (['units', 'planOffer', 'askPrice', 'ourOffer', 'opex'].includes(k) || !(k in defaults) || ob[k] === nb[k]) continue;
    const to = num(nb[k]);
    if (to === null) continue;
    out.push({ label: labels[k] || k, from: num(ob[k]), to });
  }
  if (ob.holdMonths !== nb.holdMonths && num(nb.holdMonths) !== null && !('holdMonths' in defaults)) {
    out.push({ label: 'Hold months', from: num(ob.holdMonths), to: nb.holdMonths });
  }
  const omg = ob.opex?.mgmtFeePct ?? null;
  const nmg = nb.opex?.mgmtFeePct ?? null;
  if (omg !== nmg && num(nmg) !== null) out.push({ label: 'Management (%)', from: num(omg), to: nmg });
  for (const o of offers || []) {
    const before = (original.list || []).find((x) => x.id === o.id);
    const fields = structures[o.structure]?.fields || [];
    for (const [k, l] of fields) {
      const to = num(o.inputs?.[k]);
      if (to === null || before?.inputs?.[k] === o.inputs?.[k]) continue;
      out.push({ label: `${o.name}: ${l}`, from: before ? num(before.inputs?.[k]) : null, to });
    }
  }
  return out.slice(0, 80);
}

// Comp input saved by this person that the owner has not turned into a shared comp yet.
export const pendingComps = (rows) => (rows || [])
  .filter((r) => r.kind === 'comp' && r.status !== 'accepted')
  .map((r) => ({ ...r.data, id: r.id, submissionId: r.id, status: r.status, local: true, source_kind: 'user' }));

// Saves on its own, a moment after the person stops changing numbers. No Save button.
// payload: { kind, title, body, data } or null (nothing to save). Updates the same entry
// until the owner answers it; then the next change starts a new one.
// Returns { state: 'idle' | 'saving' | 'saved' | 'error', message, savedAt, reset }.
// Which entry each auto-saving panel is updating, kept across remounts so toggling a panel never makes a duplicate.
const autoIds = new Map();

export function useAutoSaveInput(deal, payload, { enabled = true, delayMs = 1500 } = {}) {
  const [state, setState] = useState({ state: 'idle', message: '', savedAt: null });
  const sig = payload ? JSON.stringify(payload) : '';
  const key = payload && deal?.id ? `${deal.id}:${payload.kind}:${payload.title || ''}` : '';
  useEffect(() => {
    if (!enabled || !payload || !key) return undefined;
    const known = autoIds.get(key);
    if (known && known.sig === sig) return undefined;
    const t = setTimeout(async () => {
      setState((s) => ({ ...s, state: 'saving', message: '' }));
      try {
        const { row, error } = await saveOrRenew(deal, { id: autoIds.get(key)?.id || null, ...payload });
        if (error) { setState({ state: 'error', message: error, savedAt: null }); return; }
        autoIds.set(key, { id: row?.id || null, sig });
        setState({ state: 'saved', message: '', savedAt: new Date() });
      } catch {
        setState({ state: 'error', message: 'Did not save. Check your connection.', savedAt: null });
      }
    }, delayMs);
    return () => clearTimeout(t);
  }, [sig, key, enabled, delayMs]); // eslint-disable-line react-hooks/exhaustive-deps
  // Reset: the next change starts a new entry (the saved one stays with the buyer).
  const reset = () => { if (key) autoIds.delete(key); setState({ state: 'idle', message: '', savedAt: null }); };
  return { ...state, reset };
}
