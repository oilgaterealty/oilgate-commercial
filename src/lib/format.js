export const when = (iso) => {
  const d = new Date(iso);
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
};
export const bytes = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
export const roleLabel = { owner: 'Buyer', realtor: 'Realtor', seller: 'Seller', guest: 'Viewer', lender: 'Lender', reviewer: 'Reviewer', viewer: 'Viewer' };
export const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

export const num = (v, d = 0) => (v !== undefined && v !== null && v !== '' && Number.isFinite(+v) ? +v : d);
export const nonNegNum = (v, d = 0) => (v !== undefined && v !== null && v !== '' && Number.isFinite(+v) ? Math.max(0, +v) : d);
export const finiteNum = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
export const numOrBlank = (v) => (v === '' ? '' : +v);

export const pickCanonicalObj = (...items) => items.find((x) => x && typeof x === 'object' && Object.keys(x).length > 0) || null;

export const money = (v) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : (v < 0 ? '−$' : '$') + Math.round(Math.abs(v)).toLocaleString('en-US'));
export const moneyCents = (v) => {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const sign = v < 0 ? '−$' : '$';
  const cents = Math.round(Math.abs(v) * 100);
  const dollars = Math.floor(cents / 100);
  const rem = cents % 100;
  return rem === 0
    ? sign + dollars.toLocaleString('en-US')
    : sign + dollars.toLocaleString('en-US') + '.' + String(rem).padStart(2, '0');
};
export const pct = (v, d = 0) => (v === null || !Number.isFinite(v) ? '—' : (v * 100).toFixed(d) + '%');

export function signedMoney(n, per = '') {
  if (!n) return `$0${per}`;
  return `${n > 0 ? '+' : '−'}${money(Math.abs(n))}${per}`;
}

export function signedDelta(v, { plusZero = false } = {}) {
  if (v === null || v === undefined) return '—';
  if (plusZero) return v >= 0 ? `+${money(v)}` : money(v);
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${money(Math.abs(v))}`;
}

export const stepFor = (unit, label) => (unit === '%' ? 0.25 : unit === 'x' ? 0.05 : unit === 'n' ? 1 : /\/ mo/.test(label) ? 25 : 1000);
export const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : '');
export function capFirst(s) {
  const t = String(s || '').trim();
  return t ? t[0].toUpperCase() + t.slice(1) : '';
}
export const range = (n) => Array.from({ length: n }, (_, i) => i + 1);
export function isFramed(win = window) {
  try {
    return win.self !== win.top;
  } catch {
    return true;
  }
}
