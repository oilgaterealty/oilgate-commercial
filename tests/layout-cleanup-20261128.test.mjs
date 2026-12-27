import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { transformSync } from 'esbuild';

import { computeOpex, resolveCanonicalUpside } from '../src/acquisitions/lib/opex.js';
import { offerSellerSummary, simulateSellerNoteLedger } from '../src/acquisitions/lib/dealplan.js';
import { buildLenderPackage } from '../src/acquisitions/lib/lenderModel.js';
import { annotateSignins, isTestAccount } from '../src/acquisitions/lib/signinActivity.js';
import { sharedPhotos } from '../src/acquisitions/lib/leaseUp.js';
import { WALK_SHARES } from '../src/acquisitions/lib/walkShare.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');

function walkFiles(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (!['node_modules', 'dist', '.git'].includes(e.name)) walkFiles(p, out);
    } else if (/\.(js|jsx|sql|mjs)$/.test(e.name)) {
      out.push(p);
    }
  }
  return out;
}

const CHARLOTTE_OPEX = {
  taxesAnnual: 13544,
  insuranceAnnual: 6500,
  waterSewerTrashAnnual: 12000,
  waterBillBackPct: 75,
  commonAreaUtilitiesAnnual: 1800,
  reservesPerUnitAnnual: 450,
  vacancyPct: 5,
  repairsMaintPct: 8,
  mgmtHelpAnnual: 1500,
  wifiAnnual: 840,
  wifiRentAddPerUnit: 30,
  camerasAnnual: 200,
  rentalRegPerUnitAnnual: 15,
  snowLawnAnnual: 3000,
  capRate: 9,
};

const CHARLOTTE_LAUNDRY = {
  enabled: true,
  stacks: 2,
  pricePerLoad: 4,
  washPrice: 2,
  dryPrice: 2,
  loadsPerUnitPerWeek: 2.75,
  cardSharePct: 50,
  cardFeePct: 5,
  utilityPerLoad: 0.4,
  readerFeesAnnual: 200,
  repairsPerStackAnnual: 150,
};

const CHARLOTTE_PLAN = {
  refiMonth: 12,
  sellerLoanBalance: 275000,
  sellerLoanRate: 6.5,
  sellerLoanYears: 25,
  contingency: 20000,
  opex: CHARLOTTE_OPEX,
  laundry: CHARLOTTE_LAUNDRY,
  costs: [
    { label: 'Speed Queen laundry setup', group: 'laundry', cost: 4000 },
    { label: 'Paperwork & permits', group: 'permits', cost: 1640 },
    { label: 'Unit 3 cash for keys', group: 'eviction', cost: 2750 },
    { label: 'Building & systems', group: 'building', cost: 34550 },
    { label: 'Lease-up per finished unit', group: 'lease-up', cost: 1000 },
  ],
  units: Array.from({ length: 10 }, (_, i) => ({
    id: String(i + 1),
    rehab: i < 2 ? 0 : 7250,
    ready: i < 2 ? 0 : 2 + i,
    occupied: i < 2,
  })),
};

const CHARLOTTE_BASE = {
  units: 10,
  rent: 1000,
  vacancyPct: 5,
  taxes: 13544,
  insurance: 6500,
  waterMo: 1000,
  emptyUnitUtilMo: 0,
  reservesPerUnit: 450,
  valueCapRate: 9,
  refiRate: 7.5,
  refiYears: 30,
  refiLtv: 75,
  refiDscr: 1.15,
  refiFeesFlat: 15000,
  refiFeesPct: 0,
  refiReserve: 0,
  opex: CHARLOTTE_OPEX,
  laundry: CHARLOTTE_LAUNDRY,
};

test('Zero 8.1 and zero TBD in src/ and migration 0042; Upside is completely removed', () => {
  for (const file of walkFiles(join(root, 'src'))) {
    const rel = file.slice(root.length);
    const s = readFileSync(file, 'utf8');
    assert.doesNotMatch(s, /\b8\.1\b/, `Found 8.1 in ${rel}`);
    assert.doesNotMatch(s, /\bTBD\b/, `Found TBD in ${rel}`);
  }
  const mig42 = read('supabase/migrations/0042_charlotte_layout_cleanup.sql');
  assert.doesNotMatch(mig42, /\b8\.1\b/);
  assert.doesNotMatch(mig42, /\bTBD\b/);
  assert.doesNotMatch(mig42, /jsonb_build_object\('rate',\s*8\)/);
  assert.equal(resolveCanonicalUpside({ upside: { items: [{ label: 'X', annual: 100 }] } }, {}, {}), null);
});

test('G: 75% water bill-back ($75/unit/mo, $9,000/yr) flows into NOI/value/takeout & laundry shows $2+$2=$4/load', () => {
  const calc = computeOpex({
    opex: CHARLOTTE_OPEX,
    laundry: CHARLOTTE_LAUNDRY,
    units: 10,
    rentedUnits: 10,
    grossRentMonthly: 10000,
    applyVacancy: true,
    capRate: 9,
  });
  const baseNoWb = computeOpex({
    opex: { ...CHARLOTTE_OPEX, waterBillBackPct: 0 },
    laundry: CHARLOTTE_LAUNDRY,
    units: 10,
    rentedUnits: 10,
    grossRentMonthly: 10000,
    applyVacancy: true,
    capRate: 9,
  });
  assert.equal(calc.waterBillBackPerUnitMonthly, 75);
  assert.equal(calc.waterBillBackAnnual, 9000);
  assert.equal(calc.waterBillBackMonthly, 750);
  assert.ok(Math.abs((calc.noiAnnual - baseNoWb.noiAnnual) - 9000) < 0.01);
  assert.ok(Math.abs(calc.value - (calc.noiAnnual / 0.09)) <= 1);
  const laundryText = (calc.laundry?.overlay || []).join('\n');
  assert.match(laundryText, /\$2 wash \+ \$2 dry = \$4\/load/);
  assert.ok(calc.costsOverlay.some((l) => /Water bill-back \(\$75\/unit\/mo\)/.test(l)));

  const pkg = buildLenderPackage({ base: CHARLOTTE_BASE, plan: CHARLOTTE_PLAN, lens: 'dscr' });
  assert.equal(pkg.refiCheck.refiDscr, 1.15);
  assert.ok(Math.abs(pkg.value - calc.value) <= 1);
  assert.ok(Math.abs(pkg.refiCheck.newLoan - (calc.value * 0.75)) <= 1);
});

test('H-HOLD & H2: Lead wrap preserves 6.5%/25yr purchase note, shows "Purchase 6.5% · Renovation 8%" Rate tile, and uses canonical $4,494/mo bills', () => {
  const offer = {
    structure: 'wrap',
    name: 'B: Seller financing',
    inputs: { note: 275000, rate: 6.5, amortYears: 25, closing: 5500, billsFromRent: true, renoFromSeller: true, renoRate: 8 },
  };
  const s = offerSellerSummary(offer, CHARLOTTE_BASE, CHARLOTTE_PLAN, [], false);
  const rateTile = s.terms.find((t) => t.label === 'Rate');
  const noteTile = s.terms.find((t) => t.label === 'Purchase note');
  const billsTile = s.terms.find((t) => t.label === 'Building bills paid first');
  assert.equal(rateTile?.value, 'Purchase 6.5% · Renovation 8%');
  assert.ok(noteTile?.overlay.some((l) => /6\.5% a year, 25-year schedule \(\$1,857\/mo\)/.test(l)));
  assert.equal(billsTile?.value, '$4,494/mo');
  assert.ok(billsTile?.overlay.some((l) => /Property tax/.test(l)));
  assert.ok(billsTile?.overlay.some((l) => /Upkeep|Operations|Insurance/.test(l)));

  const ledger = simulateSellerNoteLedger(CHARLOTTE_BASE, CHARLOTTE_PLAN, offer);
  assert.ok(Math.round(ledger.originalPrincipal) === 275000);
});

test('A, B, C, D, E, F, H, J structural & UI guards across all role views', () => {
  const shell = read('src/acquisitions/components/Shell.jsx');
  const dealRoom = read('src/acquisitions/views/DealRoom.jsx');
  const dashboard = read('src/acquisitions/views/Dashboard.jsx');
  const owner = read('src/acquisitions/views/Owner.jsx');
  const offers = read('src/acquisitions/views/Offers.jsx');
  const lender = read('src/acquisitions/views/Lender.jsx');
  const seller = read('src/acquisitions/views/Seller.jsx');
  const reviewer = read('src/acquisitions/views/Reviewer.jsx');
  const sheet = read('src/acquisitions/components/OverlaySheet.jsx');
  const leadCard = read('src/acquisitions/components/LeadOfferCard.jsx');
  const workBoard = read('src/acquisitions/components/DealWorkspace.jsx');

  // A: Header & half-height hero
  assert.ok(shell.indexOf('InfoTip') < shell.indexOf('{deal.title}'));
  assert.match(dealRoom, /state\.role === 'owner' \? null : roleLabel\[state\.role\]/);
  assert.match(read('src/acquisitions/components/Photos.jsx'), /compact \? 'h-20 w-full object-cover sm:h-24' : 'h-40 w-full object-cover sm:h-52'/);
  assert.match(read('src/views/OpenViewer.jsx'), /h-20 w-full object-cover sm:h-24/);

  // B: DealRoomPanel replaces OverviewActionButtons row across Overviews
  assert.match(sheet, /export function DealRoomPanel/);
  assert.match(owner, /<DealRoomPanel/);
  assert.doesNotMatch(dashboard, /<OverviewActionButtons/);
  assert.doesNotMatch(dashboard, /data-open-numbers="true"/);

  // C: Owner 4 tabs, Plans/Numbers merged into Offers (1A & 1B only)
  assert.doesNotMatch(owner, /\['plans', 'Plans'\]/);
  assert.match(owner, /tab === 'plans' \|\| tab === 'numbers'/);
  assert.match(offers, /data-owner-offer="1a"/);
  assert.match(offers, /data-owner-offer="1b"/);
  assert.ok(offers.indexOf('data-owner-offer="1a"') < offers.indexOf('data-owner-offer="1b"'));
  const ownerCards = offers.slice(offers.indexOf('data-owner-offer="1a"'));
  assert.ok(ownerCards.indexOf('Bridge (lender) loan') < ownerCards.indexOf('Seller financing'));

  // D: No SellerPulse on Dashboard; WorkBoard hides done tasks under Done (N)
  assert.doesNotMatch(dashboard, /SellerPulse/);
  assert.match(workBoard, /data-tasks-done-toggle/);
  assert.match(workBoard, /Done \(\{doneRows\.length\}\)/);

  // E: All photos visible to lender/non-seller; seller-only checkbox; initialGrid for lender & reviewer; flatGrid for seller
  assert.deepEqual(WALK_SHARES.map(([f]) => f), ['share_seller', 'share_public_viewer']);
  assert.deepEqual(sharedPhotos('lender', [{ id: 1 }, { id: 2, share_seller: true }]).map((x) => x.id), [1, 2]);
  assert.match(lender, /initialGrid/);
  assert.match(reviewer, /initialGrid/);
  assert.match(seller, /flatGrid/);

  // F: Lender hero cleanup + no wrapping on 7.5% · 30-yr + RentValue cleanup
  assert.doesNotMatch(lender, /pkg\.lens\.lead/);
  assert.match(lender, /whitespace-nowrap[\s\S]*pkg\.refiCheck\.refiRate/);
  assert.doesNotMatch(read('src/acquisitions/components/RentValue.jsx'), /views\.length\} views|\{grid\.length\} ×/);

  // H: Plan step labels include Lease-up cost:
  assert.match(leadCard, /Lease-up cost:/);
  assert.match(leadCard, /text-center/);

  // J: Duplicate Recent activity title fixed + test accounts excluded
  assert.match(owner, /panel === 'activity'[\s\S]*?<Activity deal=\{deal\} title="Recent activity" hideTitle \/>/);
  assert.match(read('tests/live-role-check.mjs'), /is_test:\s*true/);
  assert.equal(isTestAccount({ email: 'qa-lender-123@example.invalid' }), true);
  assert.equal(isTestAccount({ email: 'real.lender@bank.com', display_name: 'Pat' }), false);
  const filteredSignins = annotateSignins([
    { email: 'qa-1@example.invalid', display_name: 'QA User', role: 'lender', action: 'login', at: '2026-11-28T01:00:00Z' },
    { email: 'real@bank.com', display_name: 'Real User', role: 'lender', action: 'login', at: '2026-11-28T01:05:00Z' },
  ]);
  assert.deepEqual(filteredSignins.map((x) => x.email), ['real@bank.com']);
});
