import { DictatedField } from './Dictation.jsx';
import { roleLabel } from '../lib/format.js';
import { buyerName } from '../lib/people.js';
import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase.js';
import { Card, CardTitle, Button, Empty, InfoTip } from './Shell.jsx';

// Who a new task is for, and which roles can read it. The owner always sees every task.
const FOR = () => [['owner', buyerName(), []], ['shared', `${buyerName()} + realtor`, ['realtor']], ['realtor', 'Realtor', ['realtor']], ['reviewer', 'Reviewer', ['reviewer']], ['lender', 'Lender', ['lender']]];

function LinkedText({ text }) {
  return text.split(/(https?:\/\/[^\s]+)/g).map((part, i) => /^https?:\/\//.test(part) ? <a key={i} href={part} target="_blank" rel="noreferrer" className="break-all underline">{part}</a> : part);
}

// Separate, explicitly shared working material. Never pulls private owner notes or offers.
export function WorkBoard({ deal, role, me, preview, kind = 'task', title = 'Tasks', compactLimit = null }) {
  const [rows, setRows] = useState(null);
  const [body, setBody] = useState('');
  const [audience, setAudience] = useState(kind === 'task' ? 'shared' : 'realtor');
  const [error, setError] = useState('');
  const [pending, setPending] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [doneOpen, setDoneOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const load = async () => {
    const r = await supabase.from('commercial_work_items').select('*').eq('deal_id', deal.id).eq('kind', kind).order('created_at', { ascending: false });
    setError(r.error ? 'This list didn’t load. Please refresh, or message the buyer.' : '');
    setRows((r.data || []).filter(x => !preview || (x.audience.includes(role) && x.author_role === 'owner')));
  };
  useEffect(() => { load(); }, [deal.id, kind, role, preview]);
  const add = async e => {
    e.preventDefault();
    if (!body.trim() || preview) return;
    const pick = FOR().find(([k]) => k === audience);
    const row = { deal_id: deal.id, kind, body: body.trim(), author_email: me.email, author_role: role, audience: role === 'owner' ? pick[2] : [role] };
    if (kind === 'task') row.assignee = role === 'owner' ? pick[1] : roleLabel[role];
    let r = await supabase.from('commercial_work_items').insert(row);
    if (r.error && row.assignee) { delete row.assignee; r = await supabase.from('commercial_work_items').insert(row); }
    if (r.error) return setError('Could not save. Your text is still here; try again.');
    setBody('');
    if (compactLimit) setAddOpen(false);
    await load();
  };
  const toggle = async row => {
    if (pending) return;
    setPending(row.id);
    setRows(list => list.map(x => x.id === row.id ? { ...x, done: !row.done } : x));
    const r = await supabase.rpc('commercial_set_task_done', { p_id: row.id, p_done: !row.done });
    if (r.error) { setError('Could not update the task.'); setRows(list => list.map(x => x.id === row.id ? { ...x, done: row.done } : x)); }
    else setError('');
    setPending('');
  };

  const openRows = rows === null
    ? null
    : kind === 'task'
      ? rows.filter((r) => !r.done)
      : rows;
  const doneRows = rows !== null && kind === 'task'
    ? rows.filter((r) => Boolean(r.done))
    : [];
  const hasCompactCap = Number.isFinite(compactLimit) && compactLimit > 0;
  const visibleRows = openRows && hasCompactCap && !showAll ? openRows.slice(0, compactLimit) : openRows;
  const hasMore = Boolean(openRows && hasCompactCap && openRows.length > compactLimit);
  const canAdd = !preview && (role === 'owner' || kind !== 'research');

  const aside = (hasMore || (hasCompactCap && canAdd)) ? (
    <div className="flex flex-wrap items-center gap-3">
      {hasMore && (
        <button
          type="button"
          data-tasks-see-all
          aria-expanded={showAll}
          onClick={() => setShowAll((v) => !v)}
          className="inline-flex min-h-[40px] items-center text-sm font-medium text-ink underline underline-offset-4 hover:text-ink-soft"
        >
          {showAll ? 'Show fewer' : `See all (${openRows.length})`}
        </button>
      )}
      {hasCompactCap && canAdd && (
        <button
          type="button"
          data-tasks-add-toggle
          aria-expanded={addOpen}
          onClick={() => setAddOpen((v) => !v)}
          className="inline-flex min-h-[40px] items-center rounded-full border border-line bg-paper px-3 py-1 text-xs font-semibold text-ink hover:border-ink"
        >
          {addOpen ? 'Cancel' : `+ Add ${kind}`}
        </button>
      )}
    </div>
  ) : null;

  const renderItem = (r) => (
    <li key={r.id} className="flex gap-3 py-2.5 text-sm">
      {kind === 'task' && (
        <label className="inline-flex min-h-[40px] min-w-[40px] shrink-0 cursor-pointer items-center justify-center">
          <input type="checkbox" aria-label={`Complete ${r.body}`} checked={r.done} disabled={Boolean(pending) || preview || (role !== 'owner' && r.author_role !== 'owner' && r.author_email !== me.email)} onChange={() => toggle(r)} className="h-5 w-5 rounded border-line accent-ink" />
        </label>
      )}
      <div className="flex min-w-0 items-start gap-2"><p className={`min-w-0 whitespace-pre-wrap ${r.done ? 'line-through text-ink-soft' : ''}`}><LinkedText text={r.body} /></p><InfoTip label="Who this is for" lines={[`${r.assignee ? `For ${r.assignee}` : r.author_email === me.email ? 'Added by you' : `Added by ${roleLabel[r.author_role] || 'the team'}`}${role === 'owner' && !r.assignee ? ` · seen by ${r.audience.join(', ') || 'only you'}` : ''}`]} /></div>
    </li>
  );

  return <Card><CardTitle aside={aside}>{title}</CardTitle>
    {error && <p role="alert" className="mb-3 text-sm text-red-700">{error}</p>}
    {visibleRows === null ? <Empty>Loading…</Empty> : !visibleRows.length ? (doneRows.length > 0 ? <p className="text-sm text-ink-soft">No open tasks.</p> : <Empty>{kind === 'research' ? 'No research shared yet. The buyer posts findings here.' : kind === 'update' ? 'No updates yet.' : 'No tasks yet.'}</Empty>) : <ul className="divide-y divide-line">{visibleRows.map(renderItem)}</ul>}
    {kind === 'task' && doneRows.length > 0 && (
      <div className="mt-2 border-t border-line pt-1.5">
        <button
          type="button"
          data-tasks-done-toggle
          aria-expanded={doneOpen}
          onClick={() => setDoneOpen((v) => !v)}
          className="inline-flex min-h-[36px] items-center gap-1.5 text-xs font-medium text-ink-soft hover:text-ink"
        >
          <span aria-hidden="true">{doneOpen ? '▾' : '▸'}</span>
          <span>Done ({doneRows.length})</span>
        </button>
        {doneOpen && <ul className="mt-1 divide-y divide-line">{doneRows.map(renderItem)}</ul>}
      </div>
    )}
    {canAdd && (!hasCompactCap || addOpen) && <form onSubmit={add} className="mt-4 space-y-2">
      <DictatedField as="textarea" aria-label={`New ${kind}`} required maxLength={4000} value={body} onChange={e => setBody(e.target.value)} placeholder={kind === 'task' ? 'A task or question…' : kind === 'update' ? 'An update…' : 'Research to share…'} className="w-full rounded-xl border border-line px-3 py-2" />
      <div className="flex flex-wrap gap-2">{role === 'owner' && <select aria-label={kind === 'task' ? 'Who it is for' : 'Share with'} value={audience} onChange={e => setAudience(e.target.value)} className="rounded-xl border border-line px-3 py-2">{FOR().filter(([k]) => kind === 'task' || k !== 'shared').map(([k, l]) => <option key={k} value={k}>{kind === 'task' ? `For ${l}` : k === 'owner' ? 'Only me' : `Share with ${l.toLowerCase()}`}</option>)}</select>}<Button type="submit" disabled={!body.trim()}>Add {kind}</Button></div>
    </form>}
  </Card>;
}
