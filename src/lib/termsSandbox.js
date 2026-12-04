// Owner-only "what if I used this lender" run. Pure math on the fly: nothing here is saved anywhere.
import { computeTermsOutcome } from './lenderModel.js';
import { money } from './dealmath.js';

const REHAB_TEXT = { draws_non_dutch: 'In draws (non-Dutch)', draws_dutch: 'In draws (Dutch)', at_closing: 'All at closing', no_rehab: 'No rehab funding' };

// Terms the deal math reads for each program; anything the lender left out falls back to the owner's own number.
export const SANDBOX_TERMS = {
  bridge: [
    ['LTC (% of cost)', (p) => `${p.ltcPct}%`],
    ['Interest rate', (p) => `${p.ratePct}%`],
    ['Origination points', (p) => `${p.pointsPct} points`],
    ['Processing fee', (p) => money(p.processing)],
    ['Loan term', (p) => `${p.termMonths} months`],
    ['Deferred interest', (p) => (p.deferredMonths ? `${p.deferredMonths} months` : 'None')],
    ['Draw fee', (p) => `${money(p.drawFee)} per draw`],
    ['Rehab draws', (p) => REHAB_TEXT[p.rehabMode] || p.rehabMode],
    ['Prepayment penalty', (p) => p.prepayment || 'None'],
  ],
};

// "Up to 75% of ARV", "75% ARV", "75% of after-repair value" → 75
export function parseArvCapPct(...texts) {
  for (const t of texts) {
    const m = String(t || '').match(/(\d+(?:\.\d+)?)\s*%\s*(?:of\s+)?(?:the\s+)?(?:ARV|after[- ]repair(?:ed)?\s+value)/i);
    if (m) {
      const n = Number(m[1]);
      if (n > 0 && n <= 100) return n;
    }
  }
  return null;
}

const totalCost = (o) => {
  const p = o.simPkg || {};
  const interest = Number.isFinite(p.totalHoldInterest) ? p.totalHoldInterest : (o.termInterestTotal || 0);
  return (p.points || 0) + (p.processing || 0) + interest + (o.drawFeesTotal || p.drawFeesTotal || 0) + (p.prepaymentAmount || 0);
};

const loanOf = (o, lens) => (lens === 'dscr' ? o.simPkg?.refiCheck?.newLoan : lens === 'private' ? o.simPkg?.privatePool?.totalFunds : o.simPkg?.totalLoan) || 0;

export function runTermsSandbox({ base = {}, offer = null, guide = null, program = 'bridge', fields = {}, notes = '' } = {}) {
  const lens = ['bridge', 'dscr', 'private'].includes(program) ? program : 'bridge';
  const given = {};
  for (const [k, v] of Object.entries(fields || {})) if (String(v ?? '').trim()) given[k] = v;

  const mine = computeTermsOutcome({ base, offer, guide, lens, termValues: {} });
  let theirs = computeTermsOutcome({ base, offer, guide, lens, termValues: given });

  // Lender limits: cap the loan at X% of after-repair value when that is smaller than the LTC loan.
  let cap = null;
  const capPct = lens === 'bridge' ? parseArvCapPct(notes, ...Object.values(given)) : null;
  const arv = theirs.value || mine.value || 0;
  if (capPct && arv > 0) {
    const capLoan = arv * (capPct / 100);
    const uncapped = theirs;
    const loan = uncapped.simPkg.totalLoan;
    if (loan > capLoan && loan > 0) {
      const ltc = uncapped.simPkg.ltcPct * (capLoan / loan);
      theirs = computeTermsOutcome({ base, offer, guide, lens, termValues: { ...given, 'LTC (% of cost)': `${ltc}%` } });
      cap = { pct: capPct, arv, capLoan, applied: true, ltcLoan: loan, extraCash: Math.max(0, theirs.downPayment - uncapped.downPayment) };
    } else {
      cap = { pct: capPct, arv, capLoan, applied: false, ltcLoan: loan, extraCash: 0 };
    }
  }

  const defaults = (SANDBOX_TERMS[lens] || [])
    .filter(([label]) => !(label in given))
    .map(([label, show]) => ({ label, value: show(mine.simPkg) }));

  // better = which direction is good for the owner
  const rows = [
    { key: 'loan', label: 'Loan amount', mine: loanOf(mine, lens), theirs: loanOf(theirs, lens), better: 'neutral' },
    { key: 'cash', label: 'Cash to close', mine: mine.downPayment || 0, theirs: theirs.downPayment || 0, better: 'lower' },
    { key: 'payment', label: 'Monthly payment', mine: mine.payment || 0, theirs: theirs.payment || 0, better: 'lower', per: '/mo' },
    { key: 'cost', label: 'Total loan cost', mine: totalCost(mine), theirs: totalCost(theirs), better: 'lower' },
    { key: 'cashflow', label: 'Cash flow', mine: mine.cashFlowMonthly || 0, theirs: theirs.cashFlowMonthly || 0, better: 'higher', per: '/mo' },
    { key: 'payoff', label: 'Payoff at refi', mine: mine.payoff || 0, theirs: theirs.payoff || 0, better: 'neutral' },
  ].map((r) => {
    const diff = r.theirs - r.mine;
    const flat = Math.abs(diff) < 0.5;
    const good = flat || r.better === 'neutral' ? null : (r.better === 'lower' ? diff < 0 : diff > 0);
    return { ...r, diff: flat ? 0 : diff, good };
  });

  return { lens, rows, cap, defaults, unmodeled: theirs.unmodeledTerms || [], mine, theirs };
}

// Text for a signed money difference, e.g. "+$1,200/mo" or "−$350".
export function signedMoney(n, per = '') {
  if (!n) return `$0${per}`;
  return `${n > 0 ? '+' : '−'}${money(Math.abs(n))}${per}`;
}

