import { useMemo, useState } from 'react';
import { money } from '../lib/dealmath.js';
import { when, roleLabel } from '../lib/format.js';
import { buyerName } from '../lib/people.js';
import {
  KIND_LABEL, MY_STATUS_LABEL, STATUS_LABEL, answerInput, canSendInput, removeInput, saveInput, useSubmissions, waitingCount,
} from '../lib/submissions.js';
import { Badge, Button, Card, CardTitle, Empty } from './Shell.jsx';
import { useDealModel } from '../lib/useDealModel.js';
import { runTermsSandbox, signedMoney } from '../lib/termsSandbox.js';

const TONE = { sent: 'close', accepted: 'pass', declined: 'none' };
const FILTERS = [['all', 'All'], ['comp', 'Comps'], ['offer', 'Numbers'], ['terms', 'Terms'], ['note', 'Notes']];

const fmtNum = (label, v) => {
  if (v === null || v === undefined) return 'blank';
  if (/%|rate|cap|months|hold|ltv|points/i.test(label) && Math.abs(v) < 1000) return String(v);
  return Math.abs(v) >= 100 ? money(v) : String(v);
};

// What was saved, shown the same way to the owner and to the person who saved it.
function InputBody({ r }) {
  const d = r.data || {};
  if (r.kind === 'comp') {
    const perUnit = d.units ? Math.round(Number(d.sale_price) / Number(d.units)) : null;
    return (
      <div className="space-y-1">
        <p className="text-base font-semibold break-words">{d.address}{d.city ? `, ${d.city}` : ''}</p>
        <dl className="grid grid-cols-3 gap-2 text-sm">
          <div><dt className="text-xs text-ink-soft">Units</dt><dd className="font-semibold">{d.units}</dd></div>
          <div><dt className="text-xs text-ink-soft">Sale price</dt><dd className="font-semibold">{money(Number(d.sale_price))}</dd></div>
          <div><dt className="text-xs text-ink-soft">Per unit</dt><dd className="font-semibold">{perUnit ? money(perUnit) : '–'}</dd></div>
        </dl>
        <p className="text-xs text-ink-soft">
          {d.sale_date ? `Sold ${d.sale_date}` : 'Sale date not given'}
          {d.distance_mi !== undefined ? ` · ${d.distance_mi} mi away` : ''}
          {d.source ? ` · Source: ${d.source}` : ''}
        </p>
      </div>
    );
  }
  if (r.kind === 'offer') {
    const changes = Array.isArray(d.changes) ? d.changes : [];
    return (
      <div className="space-y-2">
        {changes.length > 0 && (
          <ul className="space-y-1 text-sm">
            {changes.map((c, i) => (
              <li key={i} className="flex flex-wrap justify-between gap-x-3">
                <span className="text-ink-soft">{c.label}</span>
                <span className="font-semibold">{fmtNum(c.label, c.from)} → {fmtNum(c.label, c.to)}</span>
              </li>
            ))}
          </ul>
        )}
        {d.summary && (
          <details className="rounded-xl bg-paper p-2 text-xs">
            <summary className="cursor-pointer font-medium">What their numbers do (estimate)</summary>
            <pre className="mt-1 whitespace-pre-wrap font-sans">{d.summary}</pre>
          </details>
        )}
      </div>
    );
  }
  if (r.kind === 'terms') {
    const fields = Object.entries(d.fields || {}).filter(([, v]) => String(v || '').trim());
    return (
      <div className="space-y-1">
        {d.program_label && <p className="text-sm font-semibold">{d.program_label}</p>}
        <dl className="space-y-1">
          {fields.map(([k, v]) => (
            <div key={k} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] gap-3 text-sm">
              <dt className="text-ink-soft">{k}</dt>
              <dd className="font-medium break-words">{v}</dd>
            </div>
          ))}
        </dl>
      </div>
    );
  }
  return null;
}

// Owner only: the deal run on this lender's terms next to your own numbers. Worked out on the fly, never saved.
export function TermsSandbox({ r, model }) {
  const d = r.data || {};
  const result = useMemo(() => {
    if (!model?.base) return null;
    try {
      return runTermsSandbox({ base: model.base, offer: model.plan, guide: model.liveGuide, program: d.program, fields: d.fields, notes: r.body });
    } catch {
      return null;
    }
  }, [model?.base, model?.plan, model?.liveGuide, d.program, d.fields, r.body]);
  if (!result) return null;
  const { rows, cap, defaults } = result;
  return (
    <div className="mt-3 rounded-xl border border-line bg-paper p-3" data-terms-sandbox>
      <p className="text-sm font-semibold">Your deal on these terms</p>
      <div className="mt-2 grid grid-cols-[minmax(0,1.1fr)_repeat(3,minmax(0,1fr))] gap-x-2 gap-y-1 text-sm">
        <span className="text-xs text-ink-soft" />
        <span className="text-right text-xs text-ink-soft">Yours</span>
        <span className="text-right text-xs text-ink-soft">Theirs</span>
        <span className="text-right text-xs text-ink-soft">+/−</span>
        {rows.map((row) => (
          <div key={row.key} className="contents" data-sandbox-row={row.key}>
            <span className="text-ink-soft">{row.label}</span>
            <span className="whitespace-nowrap text-right tabular-nums">{money(row.mine)}{row.per || ''}</span>
            <span className="whitespace-nowrap text-right font-semibold tabular-nums">{money(row.theirs)}{row.per || ''}</span>
            <span className={`whitespace-nowrap text-right font-semibold tabular-nums ${row.good === true ? 'text-good' : row.good === false ? 'text-red-700' : 'text-ink-soft'}`}>
              {signedMoney(Math.round(row.diff), row.per || '')}
            </span>
          </div>
        ))}
      </div>
      {cap && (
        <p className="mt-2 text-xs text-ink-soft">
          {cap.applied
            ? `Their ${cap.pct}% of ARV limit (${money(cap.arv)} value) caps the loan at ${money(cap.capLoan)} instead of ${money(cap.ltcLoan)} on cost, so you bring ${money(cap.extraCash)} more at closing.`
            : `Their ${cap.pct}% of ARV limit (${money(cap.capLoan)}) doesn’t cut this loan.`}
        </p>
      )}
      {defaults.length > 0 && (
        <p className="mt-2 text-xs text-ink-soft">
          Your default used where they left it blank: {defaults.map((x) => `${x.label} ${x.value}`).join(', ')}.
        </p>
      )}
      <p className="mt-2 text-xs text-ink-soft">Only you see this. Nothing is changed or saved.</p>
    </div>
  );
}

function InputCard({ r, owner, onChanged, model }) {
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const who = r.author_name || roleLabel[r.author_role] || 'Team';
  const isTerms = r.kind === 'terms';
  const act = async (status) => {
    if (busy) return;
    if (status === null && !reply.trim()) { setMsg(isTerms ? 'Write your question first.' : 'Write a reply first.'); return; }
    setBusy(true); setMsg('');
    const { error } = await answerInput(r.id, status, reply.trim());
    setBusy(false);
    if (error) { setMsg(error); return; }
    setReply('');
    setMsg(status === 'accepted' && r.kind === 'comp' ? 'Accepted. It’s now in the shared comp list.' : status === 'accepted' ? 'Accepted.' : status === 'declined' ? 'Passed.' : status === 'sent' ? 'Moved back to waiting.' : isTerms ? `Sent. ${who} can see your question.` : 'Reply saved.');
    onChanged?.();
  };
  const remove = async () => {
    if (busy || !window.confirm('Remove this? It will disappear from both your list and ' + buyerName() + '’s.')) return;
    setBusy(true);
    const error = await removeInput(r.id);
    setBusy(false);
    if (error) setMsg(error); else onChanged?.();
  };
  return (
    <li className="rounded-2xl border border-line bg-white p-4" data-team-input={r.kind}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm">
          <span className="font-semibold">{KIND_LABEL[r.kind]}</span>
          {owner && <span className="text-ink-soft"> from {who} ({roleLabel[r.author_role]})</span>}
        </p>
        {!isTerms && <Badge tone={TONE[r.status]}>{owner ? STATUS_LABEL[r.status] : MY_STATUS_LABEL[r.status]}</Badge>}
      </div>
      {r.title && <p className="mb-1 text-base font-semibold break-words">{r.title}</p>}
      <InputBody r={r} />
      {r.body && <p className="mt-2 whitespace-pre-wrap text-sm break-words">{r.body}</p>}
      {owner && isTerms && <TermsSandbox r={r} model={model} />}
      <p className="mt-2 text-xs text-ink-soft">
        Saved {when(r.created_at)}{r.updated_at && r.updated_at !== r.created_at ? ` · changed ${when(r.updated_at)}` : ''}
      </p>
      {r.owner_reply && (
        <p className="mt-2 rounded-xl bg-paper p-2 text-sm"><span className="font-semibold">{isTerms ? (owner ? 'Your question' : `${buyerName()} asks`) : (owner ? 'You' : buyerName())}:</span> {r.owner_reply}</p>
      )}
      {owner ? (
        <div className="mt-3 space-y-2 border-t border-line pt-3">
          {!isTerms && <div className="flex flex-wrap gap-2">
            {r.status !== 'accepted' && <Button onClick={() => act('accepted')} disabled={busy}>{r.kind === 'comp' ? 'Accept into comps' : 'Accept'}</Button>}
            {r.status !== 'declined' && <Button kind="secondary" onClick={() => act('declined')} disabled={busy}>Pass</Button>}
            {r.status !== 'sent' && !(r.kind === 'comp' && r.status === 'accepted') && <Button kind="secondary" onClick={() => act('sent')} disabled={busy}>Undo</Button>}
          </div>}
          <div className="flex gap-2">
            <label className="sr-only" htmlFor={`reply-${r.id}`}>{isTerms ? `Ask ${who} a question` : `Reply to ${who}`}</label>
            <input id={`reply-${r.id}`} type="text" maxLength={2000} value={reply} onChange={(e) => setReply(e.target.value)} placeholder={isTerms ? `Ask ${who} a question` : `Reply to ${who}`}
              className="min-h-[40px] w-full rounded-xl border border-line bg-white px-3 py-2 text-sm outline-none focus:border-ink" />
            <Button kind="secondary" onClick={() => act(null)} disabled={busy || !reply.trim()}>{isTerms ? 'Ask' : 'Reply'}</Button>
          </div>
          {!isTerms && r.kind !== 'comp' && r.status === 'accepted' && <p className="text-xs text-ink-soft">Accepting marks it. Your live numbers only change when you change them.</p>}
        </div>
      ) : r.status === 'sent' ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button kind="secondary" onClick={remove} disabled={busy}>Remove</Button>
        </div>
      ) : null}
      {msg && <p role="status" className="mt-2 text-sm text-ink-soft">{msg}</p>}
    </li>
  );
}

// A note or comment, saved straight to the owner.
function NoteBox({ deal, onSaved }) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const save = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (!body.trim()) { setMsg('Write your note first.'); return; }
    setBusy(true); setMsg('');
    const { error } = await saveInput(deal, { kind: 'note', title: title.trim(), body: body.trim() });
    setBusy(false);
    if (error) { setMsg(error); return; }
    setTitle(''); setBody('');
    setMsg(`✓ Added. ${buyerName()} can see it.`);
    onSaved?.();
  };
  return (
    <form onSubmit={save} className="space-y-2">
      <label className="block text-sm font-medium" htmlFor="team-note-title">Topic (optional)</label>
      <input id="team-note-title" type="text" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Roof, rents, closing date…"
        className="min-h-[40px] w-full rounded-xl border border-line bg-white px-3 py-2 text-sm outline-none focus:border-ink" />
      <label className="block text-sm font-medium" htmlFor="team-note-body">Your note</label>
      <textarea id="team-note-body" rows={4} maxLength={4000} value={body} onChange={(e) => setBody(e.target.value)} placeholder="What you found, what you think, what you'd change"
        className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm outline-none focus:border-ink" />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={busy}>{busy ? 'Adding…' : 'Add note'}</Button>
        <span role="status" className="text-sm text-ink-soft">{msg}</span>
      </div>
    </form>
  );
}

// Realtor / reviewer / lender: write a note and see everything you've saved, with the owner's answers.
export function MyInput({ deal, role, preview }) {
  const enabled = canSendInput(role, preview);
  const { rows, reload } = useSubmissions(deal, { enabled });
  return (
    <div className="space-y-4" data-my-input>
      <Card>
        <CardTitle>Note for {buyerName()}</CardTitle>
        <p className="mb-3 text-sm text-ink-soft">
          Anything you save here, plus comps you add, numbers you try on the offer and lender terms, goes straight to {buyerName()}. Only {buyerName()} and you can see it.
        </p>
        {enabled ? <NoteBox deal={deal} onSaved={reload} /> : <Empty>Preview: a real sign-in can save notes here.</Empty>}
      </Card>
      <Card>
        <CardTitle>What you’ve saved</CardTitle>
        {rows === null ? <Empty>Loading…</Empty> : !rows.length ? <Empty>Nothing saved yet.</Empty> : (
          <ul className="space-y-3">{rows.map((r) => <InputCard key={r.id} r={r} owner={false} onChanged={reload} />)}</ul>
        )}
      </Card>
    </div>
  );
}

// Owner: everyone's saved input in one place.
export function TeamInbox({ deal }) {
  const { rows, reload } = useSubmissions(deal);
  const model = useDealModel(deal, { owner: true });
  const [filter, setFilter] = useState('all');
  const [showDone, setShowDone] = useState(false);
  const list = (rows || []).filter((r) => (filter === 'all' || r.kind === filter) && (showDone || r.kind === 'terms' || r.status === 'sent'));
  const done = (rows || []).filter((r) => (filter === 'all' || r.kind === filter) && r.kind !== 'terms' && r.status !== 'sent').length;
  return (
    <Card>
      <CardTitle aside={<span className="text-sm text-ink-soft">{waitingCount(rows)} waiting</span>}>Team Input</CardTitle>
      <p className="mb-3 text-sm text-ink-soft">Comps, proposed numbers, lender terms and notes your realtor, reviewers and lenders saved. Each person only sees their own.</p>
      <div role="tablist" aria-label="Show" className="mb-3 flex flex-wrap gap-1.5">
        {FILTERS.map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={filter === k} onClick={() => setFilter(k)}
            className={`min-h-[36px] rounded-full px-3 text-sm font-medium ${filter === k ? 'bg-ink text-white' : 'border border-line bg-white'}`}>{l}</button>
        ))}
      </div>
      {rows === null ? <Empty>Loading…</Empty> : !list.length ? (
        <Empty>{showDone ? 'Nothing here yet.' : 'Nothing waiting on you.'}</Empty>
      ) : (
        <ul className="space-y-3">{list.map((r) => <InputCard key={r.id} r={r} owner onChanged={reload} model={model} />)}</ul>
      )}
      {done > 0 && (
        <button type="button" onClick={() => setShowDone((v) => !v)} className="mt-3 min-h-[40px] text-sm font-medium underline-offset-2 hover:underline">
          {showDone ? 'Hide answered' : `Show answered (${done})`}
        </button>
      )}
    </Card>
  );
}

// Owner badge for the Docs + tab.
export function useTeamInputBadge(deal, enabled) {
  const { rows } = useSubmissions(deal, { enabled });
  return waitingCount(rows);
}
