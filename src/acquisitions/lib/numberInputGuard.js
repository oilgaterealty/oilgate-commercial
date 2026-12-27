// App-wide rule (owner, Dec 2 2026): number boxes take numbers only.
// Every <input type="number"> refuses letters such as e/E, a plus sign, and a minus sign when the
// box cannot go below 0, and a mouse wheel never changes a value by accident.
export function blockedNumberKey(key, min) {
  if (key === 'e' || key === 'E' || key === '+') return true;
  if (key === '-' && !(Number.isFinite(min) && min < 0)) return true;
  return false;
}

export function installNumberInputGuard(doc = typeof document !== 'undefined' ? document : null) {
  if (!doc || doc.__oilgateNumberGuard) return;
  doc.__oilgateNumberGuard = true;
  doc.addEventListener('keydown', (e) => {
    const el = e.target;
    if (!el || el.tagName !== 'INPUT' || el.type !== 'number') return;
    const min = el.min === '' ? NaN : Number(el.min);
    if (blockedNumberKey(e.key, min)) e.preventDefault();
  }, true);
  doc.addEventListener('paste', (e) => {
    const el = e.target;
    if (!el || el.tagName !== 'INPUT' || el.type !== 'number') return;
    const text = e.clipboardData?.getData('text') ?? '';
    const cleaned = text.replace(/[$,\s%]/g, '');
    if (!/^-?\d*\.?\d+$/.test(cleaned)) e.preventDefault();
  }, true);
  doc.addEventListener('wheel', (e) => {
    const el = e.target;
    if (el && el.tagName === 'INPUT' && el.type === 'number' && doc.activeElement === el) el.blur();
  }, { capture: true, passive: true });
}
