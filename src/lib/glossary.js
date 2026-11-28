// Standard real-estate and lending abbreviations with tap/hover explanations.
export const GLOSSARY = Object.freeze({
  NOI: Object.freeze({
    label: 'NOI',
    full: 'Net Operating Income',
    text: 'NOI — Net Operating Income: yearly rent collected minus operating expenses, before loan payments.',
  }),
  ARV: Object.freeze({
    label: 'ARV',
    full: 'After-Repair Value',
    text: 'ARV — After-Repair Value: estimated property value once repairs and lease-up are finished.',
  }),
  LTV: Object.freeze({
    label: 'LTV',
    full: 'Loan-to-Value',
    text: 'LTV — Loan-to-Value: loan amount divided by property value.',
  }),
  LTC: Object.freeze({
    label: 'LTC',
    full: 'Loan-to-Cost',
    text: 'LTC — Loan-to-Cost: loan amount divided by total purchase plus repair cost.',
  }),
  DSCR: Object.freeze({
    label: 'DSCR',
    full: 'Debt Service Coverage Ratio',
    text: 'DSCR — Debt Service Coverage Ratio: yearly NOI divided by yearly loan payments.',
  }),
  IO: Object.freeze({
    label: 'IO',
    full: 'Interest-Only',
    text: 'IO — Interest-Only: monthly payment covers interest only; principal is repaid at payoff.',
  }),
  Cap: Object.freeze({
    label: 'Cap rate',
    full: 'Capitalization rate',
    text: 'Cap rate — Capitalization rate: yearly NOI divided by property value.',
  }),
  'P&I': Object.freeze({
    label: 'P&I',
    full: 'Principal & Interest',
    text: 'P&I — Principal & Interest: monthly amortizing loan payment covering interest and loan balance.',
  }),
});

export function abbrLines(term, extra = []) {
  const entry = GLOSSARY[term];
  const extras = Array.isArray(extra) ? extra : [extra];
  const out = [];
  const seen = new Set();
  for (const line of [entry?.text, ...extras]) {
    const s = String(line || '').trim();
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}
