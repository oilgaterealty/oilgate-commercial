import { buyerName } from '../lib/people.js';
import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase.js';
import { Card, CardTitle, Button, voiceForRole as _voiceForRole } from './Shell.jsx';
import { sendToOwner } from './Messages.jsx';

const voiceForRole = _voiceForRole || ((role = 'seller') => ({
  sellerCurrentLoan: role === 'owner' ? 'Seller’s loan' : role === 'seller' ? 'Your current loan' : 'Seller’s current loan',
}));

import { LOAN_FIELDS, cleanMoneyInput, cleanPercentInput, validateLoanForm, shownLoanValue, toFormValue, blank } from '../lib/loanFields.js';

function LoanInput({ field, value, onChange, disabled, error }) {
  const id = `loan-${field.key}`;
  const base = 'w-full min-h-[40px] rounded-xl border bg-white py-2 text-sm tabular-nums outline-none focus:border-ink disabled:bg-paper';
  const border = error ? 'border-red-400' : 'border-line';
  let input;
  if (field.kind === 'money') {
    input = (
      <div className="relative">
        <span aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-ink-soft">$</span>
        <input id={id} data-loan-input={field.key} type="text" inputMode="decimal" autoComplete="off" disabled={disabled} placeholder="0" value={value}
          onChange={(e) => onChange(cleanMoneyInput(e.target.value))} className={`${base} ${border} pl-7 pr-3`} />
      </div>
    );
  } else if (field.kind === 'percent') {
    input = (
      <div className="relative">
        <input id={id} data-loan-input={field.key} type="text" inputMode="decimal" autoComplete="off" disabled={disabled} placeholder="0.0" value={value}
          onChange={(e) => onChange(cleanPercentInput(e.target.value))} className={`${base} ${border} pl-3 pr-8`} />
        <span aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-ink-soft">%</span>
      </div>
    );
  } else if (field.kind === 'date') {
    input = <input id={id} data-loan-input={field.key} type="date" min="1990-01-01" max="2080-12-31" disabled={disabled} value={value}
      onChange={(e) => onChange(e.target.value)} className={`${base} ${border} px-3`} />;
  } else {
    input = <input id={id} data-loan-input={field.key} type="text" autoComplete="organization" maxLength={120} disabled={disabled} placeholder="Bank name" value={value}
      onChange={(e) => onChange(e.target.value)} className={`${base} ${border} px-3`} />;
  }
  return (
    <label htmlFor={id} className="block text-sm">
      <span className="text-ink-soft">{field.label}</span>
      <span className="mt-1 block">{input}</span>
      {error && <span role="alert" className="mt-1 block text-xs text-red-700">{error}</span>}
    </label>
  );
}

export default function LoanPosition({ deal, role, preview, me, sendTo = 'buyer', collapsedByDefault = false }) {
  const [loan, setLoan] = useState({});
  const [form, setForm] = useState({});
  const [errors, setErrors] = useState({});
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState(!collapsedByDefault);
  const owner = role === 'owner' && !preview;
  const canSave = !preview && (role === 'owner' || role === 'seller');

  useEffect(() => {
    supabase.from('commercial_seller_loans').select('details').eq('deal_id', deal.id).maybeSingle().then(({ data, error }) => {
      const details = data?.details || {};
      setLoan(details);
      setForm(Object.fromEntries(LOAN_FIELDS.map((f) => [f.key, toFormValue(f.key, details[f.key])])));
      if (error) setStatus('Loan details could not load. Please refresh.'); else setLoaded(true);
    });
  }, [deal.id]);

  const hasAny = LOAN_FIELDS.some((f) => !blank(loan[f.key]));
  // "See as seller" shows the same form the seller gets, locked.
  const showForm = (role === 'owner' || role === 'seller') && (editing || !hasAny);

  const save = async (e) => {
    e.preventDefault();
    if (!canSave || !loaded || busy) return;
    const { values, errors: errs } = validateLoanForm(form);
    setErrors(errs);
    if (Object.keys(errs).length) { setStatus('Fix the boxes marked in red.'); return; }
    if (LOAN_FIELDS.every((f) => values[f.key] === null)) { setStatus('Fill in at least one box.'); return; }
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc('commercial_seller_save_loan', {
        p_deal: deal.id,
        p_balance: values.balance,
        p_lender: values.lender,
        p_payment: values.payment,
        p_rate: values.rate,
        p_due: values.maturity,
      });
      if (error) { setStatus('Not saved. Please check the numbers and try again.'); return; }
      const saved = data && typeof data === 'object' ? data : {};
      setLoan(saved);
      setEditing(false);
      setStatus(owner ? 'Loan saved.' : `Saved. ${buyerName()} sees these numbers now.`);
      if (!owner) {
        const lines = LOAN_FIELDS.filter((f) => !blank(saved[f.key])).map((f) => `${f.label}: ${shownLoanValue(f.key, saved[f.key])}`);
        sendToOwner(deal, me, role, `I updated my loan details:\n${lines.join('\n')}`, 'Loan details').catch?.(() => {});
      }
    } catch {
      setStatus('Not saved. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const titleText = voiceForRole(owner ? 'owner' : role).sellerCurrentLoan;
  const summaryText = !blank(loan.lender) ? String(loan.lender) : !blank(loan.balance) ? shownLoanValue('balance', loan.balance) : 'Tap to view or enter';

  const formContent = showForm ? (
    <form onSubmit={save} className="space-y-4" data-loan-form noValidate>
      <div className="grid gap-3 sm:grid-cols-2">
        {LOAN_FIELDS.map((f) => (
          <LoanInput key={f.key} field={f} value={form[f.key] ?? ''} disabled={!loaded || busy || !canSave} error={errors[f.key]}
            onChange={(v) => { setForm((cur) => ({ ...cur, [f.key]: v })); setErrors((cur) => ({ ...cur, [f.key]: undefined })); }} />
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={!loaded || busy || !canSave}>{busy ? 'Saving…' : 'Save loan'}</Button>
        {editing && <Button type="button" kind="secondary" onClick={() => { setEditing(false); setErrors({}); setForm(Object.fromEntries(LOAN_FIELDS.map((f) => [f.key, toFormValue(f.key, loan[f.key])]))); }}>Cancel</Button>}
      </div>
      {!owner && <p className="text-xs text-ink-soft">Your numbers replace our estimates everywhere on this deal.</p>}
    </form>
  ) : (
    <div className="space-y-3">
      <dl className="grid gap-4 text-sm sm:grid-cols-2">
        {LOAN_FIELDS.map((f) => (
          <div key={f.key}><dt className="text-ink-soft">{f.label}</dt><dd className="font-medium tabular-nums">{shownLoanValue(f.key, loan[f.key])}</dd></div>
        ))}
      </dl>
      {canSave && <Button type="button" kind="secondary" onClick={() => setEditing(true)}>Edit loan</Button>}
    </div>
  );

  if (collapsedByDefault) {
    return (
      <Card>
        <button type="button" aria-expanded={open} data-loan-position-toggle onClick={() => setOpen((v) => !v)} className="flex min-h-[44px] w-full items-center justify-between gap-3 text-left">
          <span className="flex items-center gap-2 font-display text-lg font-semibold text-ink">
            <span aria-hidden="true" className="text-xs text-ink-soft">{open ? '▴' : '▾'}</span>
            <span>{titleText}</span>
          </span>
          <span className="text-xs font-medium text-ink-soft">{summaryText}</span>
        </button>
        {open && (
          <div className="mt-4 border-t border-line pt-4">
            {formContent}
            {status && <p role="status" className="mt-3 text-sm">{status}</p>}
          </div>
        )}
      </Card>
    );
  }
  return <Card><CardTitle>{titleText}</CardTitle>{formContent}<p role="status" className="mt-3 text-sm">{status}</p></Card>;
}
