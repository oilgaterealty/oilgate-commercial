// Every box takes only its own kind of value: dollars, a name, a percent (0 to 20) or a real date.
export const LOAN_FIELDS = [
  { key: 'balance', label: 'Remaining loan balance', kind: 'money', max: 100000000 },
  { key: 'lender', label: 'Lender', kind: 'text' },
  { key: 'payment', label: 'Monthly loan payment', kind: 'money', max: 1000000 },
  { key: 'rate', label: 'Interest rate', kind: 'percent', max: 20 },
  { key: 'maturity', label: 'When it comes due', kind: 'date' },
];

// Typing filters: money keeps digits, commas and one decimal point; percent keeps digits and one point.
export const cleanMoneyInput = (v) => {
  const s = String(v ?? '').replace(/[^0-9.]/g, '');
  const [whole, ...rest] = s.split('.');
  const dec = rest.join('').slice(0, 2);
  const w = whole.replace(/^0+(?=\d)/, '').slice(0, 9);
  const withCommas = w.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return rest.length ? `${withCommas}.${dec}` : withCommas;
};
export const cleanPercentInput = (v) => {
  const s = String(v ?? '').replace(/[^0-9.]/g, '');
  const [whole, ...rest] = s.split('.');
  return rest.length ? `${whole.slice(0, 2)}.${rest.join('').slice(0, 3)}` : whole.slice(0, 2);
};
const toNumber = (v) => {
  const s = String(v ?? '').replace(/[$,%\s]/g, '');
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
};

// Returns { values, errors } ready for the save RPC. Blank boxes are left as they are.
export function validateLoanForm(form) {
  const values = {};
  const errors = {};
  for (const f of LOAN_FIELDS) {
    const raw = form[f.key];
    if (raw === undefined || raw === null || String(raw).trim() === '') { values[f.key] = null; continue; }
    if (f.kind === 'money' || f.kind === 'percent') {
      const n = toNumber(raw);
      if (!Number.isFinite(n) || n < 0 || n > f.max) {
        errors[f.key] = f.kind === 'percent' ? 'Enter a rate from 0 to 20%.' : 'Enter a dollar amount.';
      } else values[f.key] = n;
    } else if (f.kind === 'date') {
      const s = String(raw);
      const ok = /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && s >= '1990-01-01' && s <= '2080-12-31';
      if (!ok) errors[f.key] = 'Pick a date.'; else values[f.key] = s;
    } else {
      const s = String(raw).trim();
      if (s.length > 120 || /^[0-9.,$%\s-]+$/.test(s)) errors[f.key] = 'Enter the lender’s name.';
      else values[f.key] = s;
    }
  }
  return { values, errors };
}

export const blank = (v) => v === undefined || v === '' || v === null;
const money0 = (v) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(v);
const money2 = (v) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(v);
export const shownLoanValue = (key, value) => {
  if (blank(value)) return 'Not entered yet';
  const n = toNumber(value);
  if (key === 'balance') return Number.isFinite(n) ? money0(n) : String(value);
  if (key === 'payment') return Number.isFinite(n) ? `${money2(n)}/mo` : String(value);
  if (key === 'rate') return Number.isFinite(n) ? `${n}%` : String(value);
  if (key === 'maturity' && /^\d{4}-\d{2}-\d{2}$/.test(String(value))) {
    const d = new Date(`${value}T00:00:00Z`);
    return d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  }
  return String(value);
};
export const toFormValue = (key, value) => {
  if (blank(value)) return '';
  if (key === 'balance' || key === 'payment') return cleanMoneyInput(value);
  if (key === 'rate') return cleanPercentInput(value);
  if (key === 'maturity') return /^\d{4}-\d{2}-\d{2}$/.test(String(value)) ? String(value) : '';
  return String(value);
};

