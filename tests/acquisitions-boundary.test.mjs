import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadJsx, SHELL_STUB } from './helpers/loadJsx.mjs';
import { buildProformaSheetData } from '../src/acquisitions/lib/proformaSheet.js';
import { buildProformaTables } from '../src/acquisitions/lib/proformaTables.js';
import { buildLeadGuide, sellerAsIsNow } from '../src/acquisitions/lib/dealplan.js';
import { money } from '../src/acquisitions/lib/dealmath.js';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const ACQ_DIR = join(ROOT, 'src/acquisitions');

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

test('src/acquisitions/ has zero imports reaching outside src/acquisitions/ into standalone host/auth/viewer files', () => {
  const files = walk(ACQ_DIR).filter((f) => /\.(js|jsx|ts|tsx|mjs)$/.test(f));
  assert.ok(files.length > 50, 'expected extracted acquisitions modules');

  const violations = [];
  const importRe = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;

  for (const file of files) {
    const src = readFileSync(file, 'utf8');
    let m;
    while ((m = importRe.exec(src)) !== null) {
      const spec = m[1] || m[2];
      if (!spec || !spec.startsWith('.')) continue;
      const resolved = resolve(dirname(file), spec);
      if (!resolved.startsWith(ACQ_DIR + '/') && resolved !== ACQ_DIR) {
        violations.push(`${relative(ROOT, file)} -> ${spec} (resolves to ${relative(ROOT, resolved)})`);
      }
    }
  }

  assert.deepEqual(
    violations,
    [],
    `Found cross-boundary imports leaving src/acquisitions/:\n${violations.join('\n')}`,
  );
});

test('Non-default deal renders cleanly with zero hardcoded deal-specific fallback leaks', () => {
  const deal = {
    id: 'deal-001',
    slug: 'oak-ave',
    title: '123 Oak Ave',
    address: '123 Oak Ave, Springfield, OH 45501',
    units: 16,
  };

  // 1. LeadOfferCard with empty content
  const LeadMod = loadJsx('src/acquisitions/components/LeadOfferCard.jsx', {
    './Shell.jsx': SHELL_STUB,
    '../lib/people.js': { buyerName: () => 'Buyer', sellerName: () => 'Seller' },
  });
  const leadHtml = renderToStaticMarkup(
    React.createElement(LeadMod.LeadOfferCard, { deal, content: {}, preview: false }),
  );

  // 2. Seller CleanBuyoutCard with custom lender
  const SellerMod = loadJsx('src/acquisitions/views/Seller.jsx', {
    '../lib/supabase.js': { supabase: {} },
    '../lib/people.js': { buyerName: () => 'Buyer', sellerName: () => 'Seller' },
    '../components/Shell.jsx': SHELL_STUB,
    '../components/Files.jsx': { Uploader: () => null, FileList: () => null, useUploads: () => [[], () => {}] },
    '../components/Photos.jsx': { Cover: () => null, SellerGallery: () => null, useDealGallery: () => ({ items: [] }) },
    '../components/Messages.jsx': { __esModule: true, default: () => null, sendToOwner: async () => null },
    '../components/LoanPosition.jsx': { __esModule: true, default: () => null },
    '../components/LeadOfferCard.jsx': LeadMod,
    '../components/OverlaySheet.jsx': { InPagePanel: () => null, DealRoomPanel: () => null, OverviewActionButtons: () => null },
    '../components/UnitGallery.jsx': { __esModule: true, default: () => null },
    '../lib/sheetBadges.js': { useSheetBadges: () => ({ docBadge: 0, msgBadge: 0, markDocsSeen: () => {}, markMsgsSeen: () => {} }) },
    '../lib/visibility.js': { seenBy: (_r, rows) => rows || [] },
  });
  const buyoutHtml = renderToStaticMarkup(
    React.createElement(SellerMod.CleanBuyoutCard, {
      price: 480000,
      asIsNow: sellerAsIsNow(
        { units: 16, rent: 950, valueCapRate: 9, opex: { taxesAnnual: 16000, insuranceAnnual: 8000, waterSewerTrashAnnual: 12000, commonAreaUtilitiesAnnual: 2000, snowLawnAnnual: 3000, rentalRegPerUnitAnnual: 15, vacancyPct: 5, repairsMaintPct: 8, reservesPerUnitAnnual: 400 } },
        { sellerLoanBalance: 400000, sellerLoanRate: 7.5, sellerLoanYears: 25, sellerLoanLender: 'Sample Bank' },
      ),
      sellerLoan: { lender: 'Sample Bank', payment: 2956 },
    }),
  );

  // 3. ProformaSheetView native tables for 16-unit deal
  const base16 = {
    units: 16, rent: 950, valueCapRate: 9, refiRate: 7.5, refiYears: 30, refiLtv: 75, refiDscr: 1.25,
    refiFeesFlat: 15000, realtorFeeAmount: 12000,
    opex: {
      taxesAnnual: 16000, insuranceAnnual: 8000, waterSewerTrashAnnual: 12000,
      commonAreaUtilitiesAnnual: 2000, wifiAnnual: 1200, camerasAnnual: 200,
      mgmtHelpAnnual: 1500, repairsMaintPct: 8, reservesPerUnitAnnual: 400,
      snowLawnAnnual: 3000, rentalRegPerUnitAnnual: 15, pestControlAnnual: 0,
      turnoverAnnual: 0, legalAccountingAnnual: 0, vacancyPct: 5,
      wifiRentAddPerUnit: 25, waterBillBackPct: 75, capRate: 9,
    },
  };
  const plan16 = {
    units: Array.from({ length: 16 }, (_, i) => ({ id: String(i + 1), rehab: 6000, ready: 0, occupied: i === 0 })),
    costs: [{ label: 'Common setup', group: 'systems', cost: 20000 }],
    contingency: 18000,
    refiMonth: 12,
  };
  const offer16 = {
    structure: 'wrap',
    inputs: { note: 480000, rate: 6.5, amortYears: 25, renoFromSeller: true, renoRate: 8, closing: 6000, billsFromRent: true },
  };
  const SheetMod = loadJsx('src/acquisitions/components/ProformaSheetView.jsx', {
    './Shell.jsx': SHELL_STUB,
    '../lib/proformaSheet.js': { buildProformaSheetData, rentCompBenchmarks: [] },
    '../lib/proformaTables.js': { buildProformaTables },
    '../lib/dealmath.js': { money },
    '../lib/useDealModel.js': {},
    '../lib/supabase.js': {},
  });
  const sheetHtml = renderToStaticMarkup(
    React.createElement(SheetMod.NativeProformaSheet, {
      base: base16,
      plan: plan16,
      offer: offer16,
      guide: buildLeadGuide(base16, plan16, offer16),
      role: 'owner',
    }),
  );

  const combined = `${leadHtml}\n${buyoutHtml}\n${sheetHtml}`;
  assert.match(buyoutHtml, /Sample Bank/);
  assert.match(buyoutHtml, /\$480,000/);
  assert.doesNotMatch(leadHtml, /Parcels included/);
  assert.match(sheetHtml, /16/);

  // Zero hardcoded fallback unit counts or 7-digit parcel IDs from another property
  assert.doesNotMatch(combined, /\b26\s+units\b/i, 'Non-default 16-unit deal must not leak a hardcoded 26-unit count');
  assert.doesNotMatch(combined, /\b\d{7}\b/, 'Non-default deal without parcels must not leak hardcoded 7-digit parcel numbers');
});
