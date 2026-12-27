// Math Watch Layer 1 (Rendered DOM): boots Vite with offline mocked Supabase,
// renders Owner, Lender (Bridge/Private/DSCR), Reviewer, Realtor, and Seller views in Playwright Chromium,
// and asserts: (1) zero NaN/Infinity/undefined, (2) every visible sum/waterfall/breakdown adds up within $1,
// (3) same labeled numbers match within $1 across all roles, (4) Seller DOM isolation holds.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { chromium } from '@playwright/test';

import { buildLeadGuide, offerSellerSummary } from '../src/acquisitions/lib/dealplan.js';
import { computeOpex } from '../src/acquisitions/lib/opex.js';
import { buildProformaSheetData } from '../src/acquisitions/lib/proformaSheet.js';
import { buildDealSnapshot } from '../src/acquisitions/lib/dealSnapshot.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

const CHARLOTTE_OPEX = {
  taxesAnnual: 13544,
  insuranceAnnual: 6500,
  waterSewerTrashAnnual: 12000,
  commonAreaUtilitiesAnnual: 1800,
  wifiAnnual: 1140,
  camerasAnnual: 200,
  mgmtHelpAnnual: 1200,
  snowLawnAnnual: 3000,
  rentalRegPerUnitAnnual: 15,
  reservesPerUnitAnnual: 450,
  turnoverAnnual: 1800,
  pestControlAnnual: 2400,
  legalAccountingAnnual: 1200,
  vacancyPct: 5,
  repairsMaintPct: 8,
  wifiRentAddPerUnit: 30,
  waterBillBackPct: 75,
  capRate: 9,
};

const CHARLOTTE_LAUNDRY = {
  enabled: true,
  stacks: 2,
  loadsPerUnitPerWeek: 3,
  pricePerLoad: 4,
  utilityPerLoad: 0.45,
  cardSharePct: 60,
  cardFeePct: 4,
  readerFeesAnnual: 480,
  repairsPerStackAnnual: 250,
};

const CHARLOTTE_UNITS = [
  { id: '1', rehab: 1500, ready: 2, occupied: true },
  { id: '2', rehab: 1500, ready: 2, occupied: true },
  { id: '3', rehab: 12000, ready: 10, occupied: false },
  { id: '4', rehab: 14500, ready: 16, occupied: false },
  { id: '5', rehab: 4500, ready: 4, occupied: false },
  { id: '6', rehab: 14500, ready: 14, occupied: false },
  { id: '7', rehab: 14500, ready: 12, occupied: false },
  { id: '8', rehab: 4500, ready: 4, occupied: false },
  { id: '9', rehab: 12000, ready: 8, occupied: false },
  { id: '10', rehab: 16500, ready: 18, occupied: false },
];

const CHARLOTTE_COSTS = [
  { label: 'Diligence (title, inspections, records)', group: 'diligence', cost: 2000, start: 0, end: 1 },
  { label: 'Security (Schlage smart locks, cameras, doors)', group: 'security', cost: 4500, start: 0, end: 2 },
  { label: 'Rental registration and zoning certificate', group: 'permits', cost: 300, start: 0, end: 2 },
  { label: 'Unit 3 removal through court', group: 'eviction', cost: 1500, start: 0, end: 3 },
  { label: 'Common areas cosmetic refresh', group: 'systems', cost: 2000, start: 2, end: 8 },
  { label: 'Exterior improvements & curb appeal', group: 'systems', cost: 2500, start: 2, end: 10 },
  { label: 'Lease-up (marketing, listings, showings)', group: 'leasing', cost: 1000, start: 2, end: 12 },
  { label: 'Gas check and furnace service', group: 'diligence', cost: 1500, start: 0, end: 2 },
  { label: 'Wi-Fi access points, both buildings', group: 'systems', cost: 1100, start: 1, end: 4 },
  { label: 'Storage cages: repair 10', group: 'systems', cost: 500, start: 2, end: 6 },
  { label: 'Parking: 10 signed spots', group: 'systems', cost: 500, start: 2, end: 6 },
  { label: 'Two Speed Queen stacked washer/dryers', group: 'laundry', cost: 10154, start: 1, end: 4 },
  { label: 'KioSoft Ultra V2 card readers (2) + hub + kiosk', group: 'laundry', cost: 1676, start: 1, end: 4 },
  { label: '240V electrical drops, plumbing tie-ins & venting', group: 'laundry', cost: 500, start: 1, end: 4 },
  { label: 'Basement laundry room cleanout, epoxy floor & LED', group: 'laundry', cost: 210, start: 1, end: 4 },
];

const CHARLOTTE_PLAN = {
  refiMonth: 12,
  leaseUpWeeks: 4,
  rehabStartWeek: 0,
  sellerLoanBalance: 275000,
  sellerLoanRate: 6.5,
  sellerLoanYears: 25,
  lenderRate: 10,
  lenderPoints: 1,
  contingency: 20000,
  opex: CHARLOTTE_OPEX,
  laundry: CHARLOTTE_LAUNDRY,
  costs: CHARLOTTE_COSTS,
  units: CHARLOTTE_UNITS,
};

const CHARLOTTE_BASE = {
  units: 10,
  rent: 1000,
  marketRentLow: 950,
  marketRentHigh: 1150,
  vacancyPct: 5,
  taxes: 13544,
  insurance: 6500,
  waterMo: 1000,
  emptyUnitUtilMo: 0,
  reservesPerUnit: 450,
  valueCapRate: 9,
  purchasePrice: 275000,
  askPrice: 375000,
  ourOffer: 275000,
  trackingSince: '2026-04-01',
  rehab: 145940,
  contingency: 20000,
  bridgeClosing: 5500,
  bridgeRate: 10,
  bridgePointsPct: 1,
  bridgeProcessing: 1295,
  bridgeDeferredMonths: 2,
  bridgeDrawFee: 200,
  bridgeDrawCount: 4,
  bridgeLtcPct: 100,
  bridgeRehabMode: 'draws_non_dutch',
  refiRate: 7.5,
  refiYears: 30,
  refiLtv: 75,
  refiDscr: 1.15,
  refiFeesPct: 0,
  refiFeesFlat: 15000,
  refiReserve: 0,
  opex: CHARLOTTE_OPEX,
  laundry: CHARLOTTE_LAUNDRY,
};

const DEAL_ID = '11111111-1111-4111-8111-111111111111';

function buildFixtureData() {
  const opexCalc = computeOpex({
    opex: CHARLOTTE_OPEX,
    laundry: CHARLOTTE_LAUNDRY,
    units: 10,
    rentedUnits: 10,
    grossRentMonthly: 10000,
    applyVacancy: true,
    capRate: 9,
  });
  const baseWithVal = { ...CHARLOTTE_BASE, value: opexCalc.value };

  // Deliberately include stale rate: 7.5 in offer1A.inputs to prove Master base (10%) wins in every view!
  const offer1A = {
    id: '22222222-2222-4222-8222-222222222222',
    deal_id: DEAL_ID,
    structure: 'cash',
    name: '1A: Bridge (lender) loan',
    is_lead: true,
    sort: 1,
    share_realtor: true,
    share_reviewer: true,
    share_lender: true,
    inputs: {
      price: 275000,
      downPct: 0,
      rate: 7.5,
      years: 1,
      closingPct: 2,
    },
  };
  const offer1B = {
    id: '22222222-2222-4222-8222-222222222221',
    deal_id: DEAL_ID,
    structure: 'wrap',
    name: '1B: Seller financing',
    is_lead: false,
    sort: 2,
    share_realtor: false,
    share_reviewer: false,
    share_lender: false,
    inputs: {
      price: 275000,
      note: 275000,
      rate: 6.5,
      amortYears: 25,
      billsFromRent: true,
      renoFromSeller: true,
      renoRate: 8,
      closing: 5500,
    },
  };

  const guide = buildLeadGuide(baseWithVal, CHARLOTTE_PLAN, offer1B, []);
  const sellerSummary1B = offerSellerSummary(offer1B, baseWithVal, CHARLOTTE_PLAN, [], true);
  offer1B.seller_summary = { ...sellerSummary1B, cleanBuyoutPrice: 275000, guide };
  offer1A.seller_summary = {
    ...offerSellerSummary(offer1A, baseWithVal, CHARLOTTE_PLAN, [], true),
    cleanBuyoutPrice: 275000,
    title: 'Clean Buyout',
    steps: sellerSummary1B.steps,
    stepBudgets: sellerSummary1B.stepBudgets,
    guide,
  };

  const deal = {
    id: DEAL_ID,
    slug: 'charlotte',
    title: '2327 Charlotte Ave',
    address: '2327 Charlotte Ave, Akron, OH',
    status: 'active',
    buyer_name: 'Oilgate Buyer',
    seller_name: 'Property Seller',
    deal_plan: CHARLOTTE_PLAN,
    seller_content: {
      headline: 'A clear path to close on both parcels',
      intro: 'Side-by-side summary for the Charlotte property.',
      protections: [
        'Neutral monthly payment servicing with full statement visibility',
        'Signed deed held in escrow on payment default',
        '15-day grace period before default',
        'Named loss payee and additional insured on property policy',
        'Monthly rent, lease, and renovation photo updates',
        'Cross-collateralized equity backing from another rental property',
      ],
    },
  };

  return { deal, base: baseWithVal, offers: [offer1A, offer1B], guide, opexCalc };
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      srv.close(() => resolve(addr.port));
    });
  });
}

async function waitForHttp(url, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for Vite at ${url}`);
}

function parseMoney(text) {
  if (!text) return null;
  const cleaned = String(text).replace(/−/g, '-').trim();
  const m = cleaned.match(/([+-]?)\s*\$\s*([\d,]+(?:\.\d+)?)/);
  if (!m) return null;
  const n = Number(m[2].replace(/,/g, ''));
  if (!Number.isFinite(n)) return null;
  // Detect leading minus sign anywhere right before $
  const prefix = cleaned.slice(0, m.index + (m[1] ? m[1].length : 0));
  const isNeg = m[1] === '-' || /-\s*$/.test(prefix);
  return isNeg ? -n : n;
}

async function installMockRoutes(page, fixture, role) {
  const media = {
    uploads: [
      { id: 'seller-photo', kind: 'photo', visibility: 'seller', storage_path: 'seller-photo.png', file_name: 'Seller selected photo', featured: true, audience: ['reviewer', 'lender', 'realtor'] },
      { id: 'team-photo', kind: 'photo', visibility: 'team', storage_path: 'team-photo.png', file_name: 'Private team photo', featured: false, audience: ['reviewer', 'lender', 'realtor'] },
      { id: 'seller-document', kind: 'document', visibility: 'seller', storage_path: 'seller-document.pdf', file_name: 'Seller document', audience: [] },
    ],
    photos: [{ id: 'walk-photo', unit_number: '1', room: 'general', storage_path: 'walk-photo.png', share_seller: true },
      ...Array.from({ length: role === 'seller' ? 325 : 1 }, (_, i) => ({ id: `unshared-${i}`, unit_number: '1', room: 'general', storage_path: `unshared-${i}.png`, share_seller: false }))],
    videos: [{ id: 'walk-video', unit_number: '1', storage_path: 'walk-video.mp4', share_seller: true }],
    failNext: false, writes: [], payRow: null,
  };
  // Media fixtures intentionally include data an owner session can see but a seller must never render.
  await page.route('https://docs.google.com/spreadsheets/**', (route) => route.abort());
  await page.route('https://mock.supabase.co/storage/v1/**', async (route) => {
    if (route.request().method() === 'POST') {
      const paths = route.request().postDataJSON()?.paths || [];
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(paths.map((path) => ({ path, signedURL: `/object/mock/${path}` }))) });
    }
    return route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64') });
  });
  const userId = `00000000-0000-4000-8000-0000000000${role === 'owner' ? '01' : role === 'lender' ? '02' : role === 'reviewer' ? '03' : role === 'realtor' ? '04' : '05'}`;
  const email = `${role}@fixture.invalid`;
  const sessionObj = {
    access_token: 'mock-access-token',
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    refresh_token: 'mock-refresh-token',
    user: { id: userId, email, role: 'authenticated', aud: 'authenticated', user_metadata: { full_name: `${role} fixture` } },
  };

  await page.addInitScript((sess) => {
    // Auth fixture belongs to the app, not opaque/sandboxed viewer media frames.
    if (window.top !== window) return;
    window.localStorage.setItem('sb-mock-auth-token', JSON.stringify(sess));
  }, sessionObj);

  await page.route('https://mock.supabase.co/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const accept = req.headers().accept || '';
    const isSingle = accept.includes('application/vnd.pgrst.object+json');
    if (path.startsWith('/storage/v1/')) return route.fallback();
    const reply = (data, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify(data),
      });

    if (path.startsWith('/auth/v1/user')) return reply(sessionObj.user);
    if (path.startsWith('/auth/v1/token')) return reply(sessionObj);

    if (path.startsWith('/rest/v1/rpc/')) {
      const fn = path.replace('/rest/v1/rpc/', '');
      if (fn === 'commercial_my_role') return reply(role);
      if (fn === 'commercial_get_lead_offer') {
        const lead = fixture.offers.filter((o) => o.is_lead);
        return reply(lead);
      }
      if (fn === 'commercial_get_lead_guide') return reply(fixture.guide);
      if (fn === 'commercial_get_seller_offer') {
        const wrap = fixture.offers.find((o) => o.structure === 'wrap') || fixture.offers[0];
        const { guide: _stripGuide, ...safeSellerSummary } = wrap.seller_summary || {};
        const sellerRow = {
          id: wrap.id,
          deal_id: DEAL_ID,
          structure: wrap.structure,
          name: wrap.name,
          seller_summary: safeSellerSummary,
        };
        return reply([sellerRow]);
      }
      if (fn === 'commercial_realtor_has_seller') return reply(true);
      if (fn === 'commercial_signin_activity') return reply([]);
      return reply(null);
    }

    if (path.startsWith('/rest/v1/')) {
      const table = path.replace('/rest/v1/', '');
      const list = ({ commercial_uploads: media.uploads, commercial_walkthrough_photos: media.photos, commercial_walkthrough_videos: media.videos })[table];
      if (list) {
        if (req.method() === 'PATCH') {
          const patch = req.postDataJSON();
          const id = (url.searchParams.get('id') || '').replace(/^eq\./, '');
          media.writes.push({ table, id, patch });
          if (media.failNext) { media.failNext = false; return reply(null); }
          const row = list.find((r) => r.id === id);
          if (row) Object.assign(row, patch);
          return reply(isSingle ? row : row ? [row] : []);
        }
        // Deliberately return unshared rows too: client consent filtering must hold in previews.
        return reply(list);
      }
      if (table === 'commercial_owners') {
        return reply(role === 'owner' ? [{ email }] : []);
      }
      if (table === 'commercial_deals') {
        const dealPayload = role === 'seller'
          ? { id: fixture.deal.id, slug: fixture.deal.slug, title: fixture.deal.title, address: fixture.deal.address, status: fixture.deal.status, seller_content: fixture.deal.seller_content }
          : fixture.deal;
        return reply(isSingle ? dealPayload : [dealPayload]);
      }
      if (table === 'commercial_members') {
        const m = {
          deal_id: DEAL_ID,
          email,
          role,
          display_name: `Fixture ${role}`,
          company: 'Oilgate Fixture',
          default_lens: 'bridge',
          ntfy_topic: '',
        };
        return reply(isSingle ? m : [m]);
      }
      if (table === 'commercial_models') {
        const row = { deal_id: DEAL_ID, base: fixture.base };
        return reply(isSingle ? row : [row]);
      }
      if (table === 'commercial_offers') {
        if (role === 'owner') return reply(fixture.offers);
        const col = `share_${role}`;
        return reply(fixture.offers.filter((o) => o[col]));
      }
      if (table === 'commercial_settings') {
        const keyParam = url.searchParams.get('key') || '';
        if (keyParam.includes('deal_plan:')) {
          const row = { key: 'deal_plan:charlotte', value: CHARLOTTE_PLAN };
          return reply(isSingle ? row : [row]);
        }
        return reply(isSingle ? null : []);
      }
      if (table === 'commercial_seller_loans') {
        const loan = { deal_id: DEAL_ID, details: { balance: 275000, lender: 'Fahey Bank', payment: 1857, rate: 6.5, maturity: '2028' } };
        return reply(isSingle ? loan : [loan]);
      }
      if (table === 'commercial_realtor_pay_selections') {
        if (role === 'seller') return reply(isSingle ? null : []);
        if (req.method() === 'POST' || req.method() === 'PATCH') {
          const body = req.postDataJSON() || {};
          media.payRow = { ...(media.payRow || { deal_id: DEAL_ID, locked: false }), ...body };
          return reply(isSingle ? media.payRow : [media.payRow]);
        }
        return reply(isSingle ? media.payRow : (media.payRow ? [media.payRow] : []));
      }
      if (table === 'commercial_lender_terms') {
        return reply([]);
      }
      return reply(isSingle ? null : []);
    }

    return reply({});
  });

  await page.route('wss://mock.supabase.co/**', (route) => route.abort());
  return media;
}

async function expandAndAuditPage(page, label, failures, metrics) {
  // Wait for Loading... to settle
  await page.waitForFunction(() => !document.body.innerText.includes('Loading…'), { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(450);

  // Expand collapsible groups so hidden breakdowns are rendered and checked
  const expandSelectors = [
    '[data-owner-offers-group]',
    '[data-opex-group] button',
    '[data-cost-group]',
    '[data-plan-timeline]',
    'button:has-text("Rent & value")',
    'button:has-text("Operating costs")',
  ];
  for (const sel of expandSelectors) {
    const loc = page.locator(sel);
    const n = await loc.count();
    for (let i = 0; i < n; i++) {
      const btn = loc.nth(i);
      if (!(await btn.isVisible().catch(() => false))) continue;
      const expanded = await btn.getAttribute('aria-expanded');
      if (expanded === 'false') {
        await btn.click({ timeout: 2000 }).catch(() => {});
        await page.waitForTimeout(50);
      }
    }
  }
  // Second pass for newly mounted nested opex/cost groups inside Rent & value
  for (const sel of ['[data-opex-group] button', '[data-cost-group]']) {
    const loc = page.locator(sel);
    const n = await loc.count();
    for (let i = 0; i < n; i++) {
      const btn = loc.nth(i);
      if (!(await btn.isVisible().catch(() => false))) continue;
      if ((await btn.getAttribute('aria-expanded')) === 'false') {
        await btn.click({ timeout: 2000 }).catch(() => {});
        await page.waitForTimeout(50);
      }
    }
  }
  await page.waitForTimeout(200);

  const audit = await page.evaluate(() => {
    const bodyText = document.body.innerText || '';
    const badTokens = [];
    for (const rx of [/\bNaN\b/g, /\$NaN/g, /\bInfinity\b/g, /\$undefined/g, /\$null/g, /not shared yet/gi, /No offer yet/gi, /Seller financing terms are being updated/gi]) {
      const m = bodyText.match(rx);
      if (m) badTokens.push(...m);
    }

    // 1. Audit every OperatingBreakdown rendered on the page
    const opexResults = [];
    for (const el of document.querySelectorAll('[data-wb="opex-breakdown"]')) {
      const groups = [];
      for (const g of el.querySelectorAll('[data-opex-group]')) {
        const key = g.getAttribute('data-opex-group');
        const btn = g.querySelector('button');
        const spans = btn ? [...btn.querySelectorAll('span')] : [];
        const subText = spans.length ? spans[spans.length - 1].textContent.trim() : '';
        const items = [...g.querySelectorAll('dl > div')].map((row) => ({
          label: row.querySelector('dt')?.textContent?.trim() || '',
          valueText: row.querySelector('dd')?.textContent?.trim() || '',
        }));
        groups.push({ key, subText, items });
      }
      const noiText = el.querySelector('[data-opex-summary="noi"] span:last-child')?.textContent?.trim() || '';
      const valText = el.querySelector('[data-opex-summary="value"] span:last-child')?.textContent?.trim() || '';
      const valLabel = el.querySelector('[data-opex-summary="value"] span:first-child')?.textContent?.trim() || '';
      opexResults.push({ groups, noiText, valText, valLabel });
    }

    // 2. Audit every CostSummary rendered on the page
    const costResults = [];
    for (const el of document.querySelectorAll('div')) {
      const ul = el.querySelector(':scope > ul');
      const head = el.querySelector(':scope > div');
      if (!ul || !head) continue;
      if (!el.className?.includes('rounded-2xl') || !el.className?.includes('bg-paper')) continue;
      const headText = head.textContent?.trim() || '';
      if (!/\$\d/.test(headText)) continue;
      const lines = [...ul.children].map((li) => {
        const btn = li.querySelector(':scope > button[data-cost-group]');
        if (btn) {
          const subUl = li.querySelector(':scope > ul');
          const subItems = subUl
            ? [...subUl.children].map((sli) => ({
                label: sli.children[0]?.textContent?.trim() || '',
                valueText: sli.children[1]?.textContent?.trim() || '',
              }))
            : [];
          return {
            kind: 'group',
            label: btn.textContent?.trim() || '',
            valueText: btn.querySelector(':scope > span:last-child')?.textContent?.trim() || '',
            subItems,
          };
        }
        const kids = [...li.children];
        return {
          kind: 'line',
          label: kids[0]?.textContent?.trim() || '',
          valueText: kids[1]?.textContent?.trim() || '',
        };
      });
      costResults.push({ headText, lines });
    }

    // 3. Audit UnitsRentedGuide Refinance waterfall
    const refiWaterfalls = [];
    for (const ol of document.querySelectorAll('ol')) {
      const lis = [...ol.querySelectorAll(':scope > li')];
      if (!lis.some((li) => /Left for you/i.test(li.textContent || ''))) continue;
      const lines = lis.map((li) => {
        const spans = [...li.children];
        return {
          label: spans[0]?.textContent?.replace(/^\d+\s*/, '').trim() || '',
          valueText: spans[spans.length - 1]?.textContent?.trim() || '',
        };
      });
      refiWaterfalls.push(lines);
    }

    // 4. Collect labeled metrics from <dt>/<dd> pairs and card labels for cross-role parity
    const dtPairs = [...document.querySelectorAll('dl > div')].map((div) => {
      const box = div.closest('.rounded-xl, [data-shared-compare] > div > div, [data-panel]');
      const dd = div.querySelector('dd'); const leaves = []; if (dd) { const w = document.createTreeWalker(dd, NodeFilter.SHOW_TEXT); while (w.nextNode()) leaves.push(w.currentNode.nodeValue); } const valTxt = leaves.join(' ').replace(/\s+/g, ' ').trim(); return { label: div.querySelector('dt')?.textContent?.trim() || '', value: valTxt, boxHead: box?.querySelector('h3, h4, span.font-display')?.textContent?.trim() || '' };
    });
    for (const row of document.querySelectorAll('[data-shared-compare] .flex.items-baseline.justify-between')) {
      const k = [...row.children];
      if (k.length < 2) continue;
      const box = row.closest('.rounded-2xl, .rounded-xl');
      dtPairs.push({ label: k[0]?.textContent?.trim() || '', value: (k[k.length - 1]?.textContent || '').replace(/\bdetails\b/gi, '').trim(), boxHead: box?.querySelector('h3, h4, span.font-display')?.textContent?.trim() || '' });
    }

    return { badTokens, opexResults, costResults, refiWaterfalls, dtPairs, bodyText };
  });

  if (audit.badTokens.length > 0) {
    failures.push({ view: label, check: 'no-broken-numbers', detail: `Found invalid numeric tokens: ${audit.badTokens.join(', ')}` });
  }

  // Validate OperatingBreakdown sums
  for (let idx = 0; idx < audit.opexResults.length; idx++) {
    const ob = audit.opexResults[idx];
    let groupSum = 0;
    for (const g of ob.groups) {
      const subVal = parseMoney(g.subText);
      if (subVal === null) {
        failures.push({ view: label, check: 'opex-group-parse', detail: `Could not parse subtotal for ${g.key}: "${g.subText}"` });
        continue;
      }
      groupSum += subVal;

      // Internal group item checks
      if (g.items.length > 0) {
        if (g.key === 'rent-in') {
          let sum = 0;
          for (const it of g.items) {
            const v = parseMoney(it.valueText);
            if (v !== null) sum += v;
          }
          if (Math.abs(sum - subVal) > 12) {
            failures.push({ view: label, check: 'opex-rent-in-items', detail: `rent-in items sum ${sum} != subtotal ${subVal}` });
          }
        } else if (g.key === 'laundry') {
          const gross = parseMoney(g.items.find((i) => /Laundry gross/i.test(i.label))?.valueText);
          const costs = parseMoney(g.items.find((i) => /Laundry costs/i.test(i.label))?.valueText);
          if (gross !== null && costs !== null && Math.abs(gross + costs - subVal) > 2) {
            failures.push({ view: label, check: 'opex-laundry-items', detail: `laundry ${gross} + (${costs}) != subtotal ${subVal}` });
          }
        } else if (['fixed', 'upkeep', 'operations', 'water-billback'].includes(g.key)) {
          const itemSum = g.items.reduce((s, it) => s + (parseMoney(it.valueText) || 0), 0);
          if (Math.abs(itemSum - subVal) > Math.max(1, g.items.length)) {
            failures.push({ view: label, check: `opex-${g.key}-items`, detail: `${g.key} items sum ${itemSum} != subtotal ${subVal}` });
          }
        }
      }
    }
    const noiVal = parseMoney(ob.noiText);
    if (noiVal !== null) {
      // Annual group subtotals are each rounded to nearest $1/yr; sum within $1/mo ($12/yr)
      if (Math.abs(groupSum - noiVal) > 12) {
        failures.push({ view: label, check: 'opex-groups-to-noi', detail: `Opex #${idx + 1}: group subtotals sum (${groupSum}/yr) != displayed NOI (${noiVal}/yr)` });
      }
      // Check monthly equivalent within $1
      if (Math.abs(groupSum / 12 - noiVal / 12) > 1) {
        failures.push({ view: label, check: 'opex-groups-to-noi-monthly', detail: `Opex #${idx + 1}: monthly equivalent differs by > $1 (${(groupSum / 12).toFixed(2)} vs ${(noiVal / 12).toFixed(2)})` });
      }
      metrics.push({ view: label, metric: 'annual_noi', value: noiVal, raw: ob.noiText });
    }
    const arvVal = parseMoney(ob.valText);
    if (arvVal !== null) {
      metrics.push({ view: label, metric: 'stabilized_value', value: arvVal, raw: ob.valText });
    }
  }

  // Validate CostSummary sums
  for (let idx = 0; idx < audit.costResults.length; idx++) {
    const cs = audit.costResults[idx];
    const total = parseMoney(cs.headText);
    if (total === null) continue;
    let lineSum = 0;
    let hasAmounts = false;
    for (const line of cs.lines) {
      const v = parseMoney(line.valueText);
      if (v !== null) {
        hasAmounts = true;
        lineSum += v;
      }
      if (line.kind === 'group' && line.subItems.length > 0 && v !== null) {
        const subSum = line.subItems.reduce((s, si) => s + (parseMoney(si.valueText) || 0), 0);
        if (Math.abs(subSum - v) > 1) {
          failures.push({ view: label, check: 'cost-summary-subgroup', detail: `CostSummary #${idx + 1} group "${line.label}" subitems ${subSum} != ${v}` });
        }
      }
    }
    if (hasAmounts && Math.abs(lineSum - total) > 1) {
      failures.push({ view: label, check: 'cost-summary-total', detail: `CostSummary #${idx + 1} line items sum (${lineSum}) != heading total (${total})` });
    }
    metrics.push({ view: label, metric: 'repair_budget', value: total, raw: cs.headText });
  }

  // Validate UnitsRentedGuide Refinance waterfall
  for (let idx = 0; idx < audit.refiWaterfalls.length; idx++) {
    const wf = audit.refiWaterfalls[idx];
    const inHand = parseMoney(wf.find((l) => /In hand after fees/i.test(l.label))?.valueText);
    const leftForYouLine = wf.find((l) => /Left for you/i.test(l.label));
    const leftUnused = parseMoney(leftForYouLine?.valueText);
    if (inHand !== null && leftUnused !== null) {
      let deductions = 0;
      for (const l of wf) {
        if (/^(Value|Loan at|In hand after fees|Left for you)/i.test(l.label)) continue;
        // Skip "Repair loan paid off" dual-number line only if unused value is parsed first
        const v = parseMoney(l.valueText);
        if (v !== null) deductions += v;
      }
      const expected = inHand - deductions;
      if (Math.abs(expected - leftUnused) > 1) {
        failures.push({ view: label, check: 'refi-waterfall', detail: `Refi waterfall #${idx + 1}: ${inHand} - ${deductions} = ${expected} != displayed Left for you ${leftUnused}` });
      }
    }
    const loanLine = wf.find((l) => /^Loan at /i.test(l.label));
    if (loanLine) {
      const lv = parseMoney(loanLine.valueText);
      if (lv !== null) metrics.push({ view: label, metric: 'takeout_loan', value: lv, raw: loanLine.valueText });
    }
  }

  // Record cross-role dt/dd metrics + Bridge/Private/DSCR percentage parity
  for (const pair of audit.dtPairs) {
    const is1B = /\b1B\b|Seller financing/i.test(pair.boxHead || '') && !/\b1A\b|Bridge/i.test(pair.boxHead || '');
    if (/^Rate & terms$/i.test(pair.label) || /^Interest \(/i.test(pair.label)) {
      const rm = pair.value.match(/(\d+(?:\.\d+)?)%/) || pair.label.match(/(\d+(?:\.\d+)?)%/);
      if (rm && !is1B && label !== 'lender-private' && label !== 'lender-dscr') metrics.push({ view: label, metric: 'bridge_rate_pct', value: Number(rm[1]), raw: pair.value || pair.label });
    }
    const v = parseMoney(pair.value);
    if (v === null) continue;
    if (/^(ARV|Stabilized value)$/i.test(pair.label)) metrics.push({ view: label, metric: 'stabilized_value', value: v, raw: pair.value });
    else if (/^NOI$/i.test(pair.label)) metrics.push({ view: label, metric: 'annual_noi', value: v, raw: pair.value });
    else if (/^(Repairs|Repair budget)$/i.test(pair.label)) metrics.push({ view: label, metric: 'repair_budget', value: v, raw: pair.value });
    else if (/^(Takeout loan|Refinance takeout)/i.test(pair.label)) metrics.push({ view: label, metric: 'takeout_loan', value: v, raw: pair.value });
    else if (/^(Our offer|Purchase price|Purchase note|Buyer’s plans|Buyer's plans)$/i.test(pair.label)) metrics.push({ view: label, metric: 'purchase_price', value: v, raw: pair.value });
    else if (/^(Cash out at refi|Cash out at refinance|Plan 1A cash out at refinance|1A cash out at refinance)$/i.test(pair.label) && !is1B) metrics.push({ view: label, metric: 'cash_out_at_refi', value: v, raw: pair.value });
    else if (/^(Best cash flow|Left over each month after every bill)$/i.test(pair.label) && !is1B) metrics.push({ view: label, metric: 'monthly_cash_flow', value: v, raw: pair.value });
  }
  if (label === 'lender-dscr' && /7\.5%/.test(audit.bodyText)) metrics.push({ view: label, metric: 'dscr_rate_pct', value: 7.5, raw: '7.5%' });
  if (['reviewer', 'realtor-overview', 'realtor-offers', 'lender-bridge', 'owner-offers'].includes(label) && /7\.5%\s*IO/i.test(audit.bodyText)) {
    failures.push({ view: label, check: 'bridge-rate-no-7.5-drift', detail: 'Stale 7.5% IO leaked onto Bridge view' });
  }
  if (['reviewer', 'realtor-offers', 'lender-bridge', 'owner-offers'].includes(label) && !/10%\s*IO/i.test(audit.bodyText)) {
    failures.push({ view: label, check: 'bridge-rate-10-present', detail: 'Expected 10% IO Bridge rate missing' });
  }
  if (label === 'lender-private' && (!/8%\s*a\s*year/i.test(audit.bodyText) || !/\$20,000/i.test(audit.bodyText))) {
    failures.push({ view: label, check: 'private-pool-untouched', detail: 'Lender Private pool 8% / $20,000 terms altered' });
  }
  if (label === 'lender-dscr' && (!/7\.5%/i.test(audit.bodyText) || !/\$595,885/i.test(audit.bodyText))) {
    failures.push({ view: label, check: 'dscr-rate-and-loan', detail: 'Lender DSCR 7.5% / $595,885 missing' });
  }

  // Seller DOM isolation check
  if (label.startsWith('seller')) {
    const forbidden = /\b(bridge loan|private pool|DSCR|ARV|shortfall|refinance takeout|your pay|buyer agent fee|realtor fee|refi bonus|lease.up pay|3rd month)\b|\$600\/unit|\$500\/unit|\$16,000/i;
    const m = audit.bodyText.match(forbidden);
    if (m) {
      failures.push({ view: label, check: 'seller-isolation', detail: `Seller DOM leaked buyer/lender term: "${m[0]}"` });
    }
  }

  return {
    opexCount: audit.opexResults.length,
    costCount: audit.costResults.length,
    refiCount: audit.refiWaterfalls.length,
  };
}

async function main() {
  const fixture = buildFixtureData();
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}/`;

  const vite = spawn(
    process.platform === 'win32' ? 'cmd.exe' : 'npx',
    process.platform === 'win32'
      ? ['/c', 'npx', 'vite', '--port', String(port), '--host', '127.0.0.1', '--strictPort']
      : ['vite', '--port', String(port), '--host', '127.0.0.1', '--strictPort'],
    {
      cwd: ROOT,
      env: {
        ...process.env,
        VITE_SITE_KIND: '',
        VITE_SUPABASE_URL: 'https://mock.supabase.co',
        VITE_SUPABASE_ANON_KEY: 'mock-anon-key',
      },
      stdio: 'ignore',
      windowsHide: true,
    }
  );

  let browser;
  const failures = [];
  const metrics = [];
  const viewStats = [];

  try {
    await waitForHttp(baseUrl);
    browser = await chromium.launch({ headless: true });

    const targets = [
      { role: 'owner', hash: '#/d/charlotte', label: 'owner-overview' },
      { role: 'owner', hash: '#/d/charlotte/offers', label: 'owner-offers' },
      { role: 'owner', hash: '#/d/charlotte/sheet', label: 'owner-sheet' },
      { role: 'owner', hash: '#/d/charlotte/walkthrough', label: 'owner-walkthrough' },
      { role: 'reviewer', hash: '#/d/charlotte/sheet', label: 'reviewer-sheet' },
      { role: 'lender', hash: '#/d/charlotte/sheet', label: 'lender-sheet' },
      { role: 'lender', hash: '#/d/charlotte?lens=bridge', label: 'lender-bridge' },
      { role: 'lender', hash: '#/d/charlotte?lens=private', label: 'lender-private' },
      { role: 'lender', hash: '#/d/charlotte?lens=dscr', label: 'lender-dscr' },
      { role: 'reviewer', hash: '#/d/charlotte', label: 'reviewer' },
      { role: 'realtor', hash: '#/d/charlotte', label: 'realtor-overview' },
      { role: 'realtor', hash: '#/d/charlotte/offers', label: 'realtor-offers' },
      { role: 'seller', hash: '#/d/charlotte', label: 'seller' },
      { role: 'viewer', hash: '#/d/charlotte', label: 'viewer' },
      { role: 'seller', authRole: 'owner', hash: '#/d/charlotte/view/seller', label: 'preview-seller' },
      { role: 'realtor', authRole: 'owner', hash: '#/d/charlotte/view/realtor', label: 'preview-realtor' },
    ];

    for (const t of targets) {
      if (process.env.MATH_WATCH_VIEWS && !process.env.MATH_WATCH_VIEWS.split(',').includes(t.label)) continue;
      console.log(`Checking ${t.label}`);
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      // Keep realtime offline too: HTTP mocks alone leave browser console DNS errors.
      await page.routeWebSocket('wss://mock.supabase.co/**', (socket) => {
        socket.onMessage((message) => {
          const [joinRef, ref, topic, event] = JSON.parse(String(message));
          if (event === 'phx_join' || event === 'heartbeat' || event === 'phx_leave') {
            socket.send(JSON.stringify([joinRef, ref, topic, 'phx_reply', { status: 'ok', response: {} }]));
          }
        });
      });
      const pageErrors = [];
      const walkthroughRequests = [];
      page.on('request', (request) => {
        if (/\/rest\/v1\/commercial_walkthrough_(photos|videos)/.test(request.url())) walkthroughRequests.push(request.url());
      });
      page.on('pageerror', (err) => pageErrors.push(err.message));
      page.on('console', (msg) => { if (msg.type() === 'error') pageErrors.push(msg.text()); });
      const media = await installMockRoutes(page, fixture, t.authRole || t.role);
      // Regression: the first owner's lazy module can take longer than two seconds
      // on a cold Vite start. Check the rendered view, never the Suspense fallback.
      if (t.label === 'owner-overview') {
        await page.route('**/src/acquisitions/views/Owner.jsx*', async (route) => {
          await new Promise((resolve) => setTimeout(resolve, 2500));
          await route.continue();
        });
      }
      await page.goto(`${baseUrl}${t.hash}`, { waitUntil: 'domcontentloaded' });
      await page.locator(t.role === 'seller' ? '[data-photo-count-badge]' : '[data-jump-nav]').waitFor({ state: 'visible' });
      for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
        await page.setViewportSize(viewport);
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.waitForTimeout(150);
        const card = page.locator('[data-realtor-pay]');
        const sheetTab = page.getByRole('link', { name: 'Sheet', exact: true });
        const hasSheet = ['owner', 'reviewer', 'lender'].includes(t.role);
        if ((await sheetTab.count()) !== (hasSheet ? 1 : 0)) failures.push({ view: t.label, check: 'sheet-role-navigation', detail: String(viewport.width) });
        if (t.label.endsWith('-sheet')) {
          const sheet = page.locator('[data-native-proforma]');
          await sheet.waitFor({ state: 'visible' });
          if (await sheet.locator('iframe').count()) failures.push({ view: t.label, check: 'native-sheet-no-frame', detail: String(viewport.width) });
          for (const [label, suffix] of [['Open in Google Sheets', '/edit?usp=sharing'], ['Make a copy', '/copy']]) {
            const link = sheet.getByRole('link', { name: label, exact: true });
            if (!(await link.isVisible()) || !(await link.getAttribute('href')).endsWith(suffix) || await link.getAttribute('target') !== '_blank' || await link.getAttribute('rel') !== 'noopener noreferrer') failures.push({ view: t.label, check: 'sheet-external-link', detail: label });
          }
          const expectedSheetTabs = t.role === 'owner' ? ['Plan 1A', 'Plan 1B', 'Rent Comps'] : ['Plan 1A', 'Rent Comps'];
          if (t.role !== 'owner' && (await sheet.getByRole('tab', { name: 'Plan 1B', exact: true }).count()) !== 0) {
            failures.push({ view: t.label, check: 'non-owner-hides-plan-1b', detail: 'Plan 1B tab visible to non-owner' });
          }
          for (const label of expectedSheetTabs) {
            await sheet.getByRole('tab', { name: label, exact: true }).click();
            if (await sheet.getByRole('tab', { name: label, exact: true }).getAttribute('aria-selected') !== 'true') failures.push({ view: t.label, check: 'sheet-subtab', detail: label });
            const text = await sheet.innerText();
            if (label !== 'Rent Comps' && (!text.includes('Operating expenses · 14 lines') || !text.includes('Unit 10') || !text.includes('Buyer realtor fee') || !text.includes('$10,000'))) failures.push({ view: t.label, check: 'sheet-content', detail: label });
            if (label !== 'Rent Comps') {
              const expected = buildProformaSheetData({ base: fixture.base, plan: t.role === 'owner' ? CHARLOTTE_PLAN : null, offer: fixture.offers.find((o) => o.structure === 'wrap'), bridgeOffer: fixture.offers.find((o) => o.structure !== 'wrap'), guide: fixture.guide, role: t.role });
              const key = label === 'Plan 1A' ? 'plan1A' : 'plan1B';
              const summary = sheet.getByRole('table', { name: 'Key returns & refi summary', exact: true });
              for (const [name, value] of [
                ['NOI / year', expected.snapshot.noiAnnual],
                ['Net cash-out at refi · ex-contingency', expected.snapshot[key].metrics.refiCash],
                ['Net cash-out at refi · incl. contingency', expected.withContingency[key].metrics.refiCash],
                ['Monthly cash flow · after refi', expected.snapshot[key].metrics.cashFlowMo],
              ]) {
                const cell = summary.getByRole('row').filter({ has: page.getByRole('rowheader', { name, exact: true }) }).getByRole('cell');
                const actual = parseMoney(await cell.innerText());
                if (actual === null || Math.abs(actual - value) > 1) failures.push({ view: t.label, check: 'sheet-canonical-parity', detail: `${label}: ${name}: ${actual} vs ${value}` });
              }
            }
            if (label === 'Rent Comps' && (!text.includes('675 SF') || !text.includes('unmeasured'))) failures.push({ view: t.label, check: 'sheet-sf-caveat', detail: text });
            const overflow = await sheet.evaluate((el) => el.scrollWidth > el.clientWidth || document.documentElement.scrollWidth > innerWidth);
            if (overflow) failures.push({ view: t.label, check: 'sheet-overflow', detail: `${label} ${viewport.width}` });
            await sheet.screenshot({ path: `../${t.label}-${label.replaceAll(' ', '-')}-${viewport.width}.png` });
            await sheet.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 80));
            await page.screenshot({ path: `../${t.label}-${label.replaceAll(' ', '-')}-${viewport.width}-viewport.png` });
          }
          await sheet.getByRole('tab', { name: 'Plan 1A', exact: true }).click();
        }
        if (t.role === 'seller') {
          const badge = page.locator('[data-photo-count-badge]');
          if (await badge.innerText() !== '3 photos' || !walkthroughRequests.length || await page.locator('img[src*="team-photo"],img[src*="unshared-"]').count()) failures.push({ view: t.label, check: 'seller-selected-photos-only', detail: JSON.stringify({ viewport, walkthroughRequests }) });
          if (await page.locator('iframe[src*="1_hiNc_I6LOdqLjUpn5RK0DM8SGvU-AcZhaaN-PLJP_M"]').count()) failures.push({ view: t.label, check: 'seller-sheet-isolation', detail: 'Sheet iframe exists' });
        } else if ((['reviewer', 'lender', 'realtor'].includes(t.role) || t.label === 'owner-walkthrough') && !walkthroughRequests.some((url) => url.includes('commercial_walkthrough_photos'))) {
          failures.push({ view: t.label, check: 'team-walkthrough-preserved', detail: 'No walkthrough photo query' });
        }
        const count = await card.count();
        if (t.role === 'realtor') {
          const text = count ? await card.innerText() : '';
          const box = count ? await card.boundingBox() : null;
          const expected = ['Acquisition pay', 'Lease-up pay', '$10,000', '$8,250', '+$1,750', 'Option 1: $600/unit ($6,000)', 'Option 2: $500/unit ($5,000, 50/50 split)', 'Up to $16,000 total', 'up to $15,000 total', '$250 at move-in + $250', 'all 10 units are leased within 3 months', '90-day free re-lease on early default'];
          if (count !== 1 || expected.some((s) => !text.includes(s)) || !box || box.y < 0 || box.y > viewport.height / 2) failures.push({ view: t.label, check: 'payout-content-and-top-position', detail: JSON.stringify({ viewport, text, box }) });
          // Four readable options may extend below the phone fold; the headline must be immediately visible.
          if (count && !(await card.evaluate((el) => el === el.parentElement.firstElementChild))) failures.push({ view: t.label, check: 'payout-first', detail: 'Card is not first in Realtor workspace' });
          if (count && (await card.locator('input,select').count() || await card.locator('[data-realtor-pay-option]').count() !== 2 || await card.locator('[data-realtor-acq-option]').count() !== 2)) failures.push({ view: t.label, check: 'payout-controls', detail: '2x2 buttons required' });
          if (t.label === 'realtor-overview') {
            const kt = await page.locator('[data-realtor-kpis]').innerText();
            if (!kt.includes('Clean Buyout') || !kt.includes('$275,000') || !kt.includes('Since Apr 2026')) failures.push({ view: t.label, check: 'realtor-kpis', detail: kt });
          }
          await page.screenshot({ path: `../realtor-${t.label}-${viewport.width}.png`, fullPage: true });
        } else if (count) failures.push({ view: t.label, check: 'payout-role-isolation', detail: 'Your pay card outside Realtor' });
        if (t.role === 'seller') {
          const checkGrid = (sel) => page.locator(sel).evaluateAll((els) => els.map((el) => ({ ok: (el.innerText || '').trim().length > 4 && [el, ...el.querySelectorAll('dt, dd, button')].every((n) => getComputedStyle(n).textAlign === 'left') && el.scrollWidth <= el.clientWidth })));
          const cGrid = await checkGrid('[data-section="offer"] [data-offer-terms] > div');
          const sfGrid = await checkGrid('[data-section="seller-financing"] [data-offer-terms] > div');
          // Clean buyout: price, worth today, monthly loss, commission, repairs (5). Seller financing keeps 6.
          if (cGrid.length !== 5 || sfGrid.length !== 6 || [...cGrid, ...sfGrid].some((x) => !x.ok)) failures.push({ view: t.label, check: 'aligned-offer-tiles', detail: JSON.stringify({ viewport, c: cGrid.length, sf: sfGrid.length }) });
          const pMain = await page.locator('[data-section="offer"]').getByText('Your protections', { exact: false }).count();
          const pSf = await page.locator('[data-section="seller-financing"]').getByText('Your protections', { exact: false }).count();
          const hold = await page.locator('[data-alt-seller-financing-cta]').count();
          if (pMain !== 0 || pSf < 1 || hold !== 1) failures.push({ view: t.label, check: 'seller-protections-moved', detail: pMain + '/' + pSf + '/' + hold });
          await page.screenshot({ path: `../${t.label}-${viewport.width}.png`, fullPage: true });
          const offer = page.locator('section').filter({ has: page.getByRole('heading', { name: /The offer:/ }) }).last();
          if (await offer.count()) await offer.screenshot({ path: `../${t.label}-offer-${viewport.width}.png` });
        }
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
        if (overflow) failures.push({ view: t.label, check: 'horizontal-overflow', detail: String(viewport.width) });
      }
      if (t.label === 'owner-overview' || t.label === 'realtor-overview' || t.role === 'seller') {
        await page.locator('[data-hero-photo]').first().click();
        const dialog = page.getByRole('dialog', { name: 'Photo viewer' });
        await dialog.waitFor();
        const share = dialog.getByRole('button', { name: /Share with seller$/ });
        if (t.label === 'owner-overview') {
          await share.waitFor();
          if (await share.getAttribute('aria-pressed') !== 'true') throw new Error('Owner initial upload consent missing');
          await share.click();
          await page.waitForFunction(() => document.querySelector('[data-viewer-actions] button')?.getAttribute('aria-pressed') === 'false');
          if (media.uploads[0].visibility !== 'team') throw new Error('Upload consent did not persist');
          media.failNext = true;
          await share.click();
          await page.getByRole('alert').filter({ hasText: 'Could not save sharing change' }).waitFor({ state: 'attached' });
          if (await share.getAttribute('aria-pressed') !== 'false') throw new Error('Failed upload consent did not roll back');
          await dialog.getByRole('button', { name: 'Next photo', exact: true }).click();
          await dialog.getByRole('button', { name: 'Next photo', exact: true }).click();
          await share.click();
          await page.waitForFunction(() => document.querySelector('[data-viewer-actions] button')?.disabled === false);
          if (!media.writes.some((w) => w.table === 'commercial_walkthrough_photos' && w.id === 'walk-photo' && w.patch.share_seller === false)) throw new Error('Walkthrough consent did not persist');
          await page.screenshot({ path: '../owner-photo-sharing.png' });
        } else if (await share.count()) throw new Error(`${t.label} exposed sharing controls`);
        if (t.role === 'seller') {
          await dialog.getByRole('button', { name: 'Photo grid', exact: true }).click();
          if (await dialog.locator('[data-viewer-grid] button[aria-label^="View photo"]').count() !== 3) throw new Error('Seller gallery flooded or shared media missing');
        }
        if (t.label === 'owner-overview') {
          await dialog.getByRole('button', { name: 'All photos by unit', exact: true }).click();
          const panel = page.locator('[data-panel="photos"]');
          await panel.getByRole('heading', { name: 'Cover photo', exact: true }).waitFor();
          await panel.locator('[data-hero-photo]').last().click();
          const coverShare = dialog.getByRole('button', { name: /Share with seller$/ });
          await coverShare.click();
          await page.waitForFunction(() => document.querySelector('[data-viewer-actions] button')?.getAttribute('aria-pressed') === 'true' && !document.querySelector('[data-viewer-actions] button')?.disabled);
          await dialog.getByRole('button', { name: 'Close', exact: true }).click();
          // Cover success must not mask a newer change through the photo's chip.
          await panel.getByRole('button', { name: /^.?\s*Seller$/, exact: false }).first().click();
          await page.waitForFunction(() => [...document.querySelectorAll('[data-panel="photos"] button')].some((b) => b.textContent === 'Seller' && b.getAttribute('aria-pressed') === 'false'));
          await panel.locator('[data-hero-photo]').last().click();
          if (await dialog.getByRole('button', { name: /Share with seller$/ }).getAttribute('aria-pressed') !== 'false') throw new Error('Cover masked a later thumbnail consent change');
          await dialog.getByRole('button', { name: 'Close', exact: true }).click();
          await panel.getByRole('button', { name: 'Overview', exact: true }).click();
        } else await dialog.getByRole('button', { name: 'Close', exact: true }).click();
      }
      const stats = await expandAndAuditPage(page, t.label, failures, metrics);
      if (pageErrors.length) {
        failures.push({ view: t.label, check: 'runtime-error', detail: pageErrors.join('; ') });
      }
      viewStats.push({ view: t.label, ...stats });
      await ctx.close();
    }

    const masterSnap = buildDealSnapshot({
      deal: fixture.deal, base: fixture.base, plan: CHARLOTTE_PLAN,
      offer: fixture.offers.find((o) => o.structure === 'wrap'),
      bridgeOffer: fixture.offers.find((o) => o.structure !== 'wrap'),
      guide: fixture.guide, role: 'owner',
    });
    const oDom = (k, fb) => metrics.find((m) => m.view === 'owner-overview' && m.metric === k)?.value ?? fb;
    const expectedGroundTruth = {
      purchase_price: oDom('purchase_price', 275000), repair_budget: oDom('repair_budget', 145940),
      annual_noi: oDom('annual_noi', Math.round(masterSnap.noiAnnual)), stabilized_value: oDom('stabilized_value', Math.round(masterSnap.arv)),
      takeout_loan: oDom('takeout_loan', Math.round(masterSnap.refiLoan)), cash_out_at_refi: oDom('cash_out_at_refi', Math.round(masterSnap.plan1A.metrics.refiCash)),
      monthly_cash_flow: oDom('monthly_cash_flow', Math.round(masterSnap.plan1A.metrics.cashFlowMo)), bridge_rate_pct: 10, dscr_rate_pct: 7.5,
    };
    for (const [k, g] of Object.entries({ purchase_price: 275000, repair_budget: 145940, annual_noi: 71506, stabilized_value: 794514, takeout_loan: 595885, cash_out_at_refi: Math.round(masterSnap.plan1A.metrics.refiCash), monthly_cash_flow: Math.round(masterSnap.plan1A.metrics.cashFlowMo), bridge_rate_pct: 10, dscr_rate_pct: 7.5 })) {
      if (Math.abs(expectedGroundTruth[k] - g) > (k.endsWith('_pct') ? 0.01 : 1)) failures.push({ view: 'owner-overview', check: 'owner-glance-master', detail: k + ':' + expectedGroundTruth[k] + '!=' + g });
    }
    for (const [metricKey, expectedVal] of Object.entries(expectedGroundTruth)) {
      const seen = metrics.filter((m) => m.metric === metricKey);
      if (!seen.length) failures.push({ view: 'ground-truth', check: `missing-${metricKey}`, detail: metricKey });
      for (const m of seen) {
        if (Math.abs(m.value - expectedVal) > (metricKey.endsWith('_pct') ? 0.01 : 1)) {
          failures.push({ view: m.view, check: 'master-ground-truth', detail: `${metricKey} ${m.raw} (${m.value}) != ${expectedVal}` });
        }
      }
    }

        // Same-number-everywhere parity check across all views (within $1)
    const byMetric = new Map();
    for (const m of metrics) {
      if (!byMetric.has(m.metric)) byMetric.set(m.metric, []);
      byMetric.get(m.metric).push(m);
    }
    for (const [metric, entries] of byMetric.entries()) {
      if (entries.length < 2) continue;
      const baseVal = entries[0].value;
      for (const e of entries.slice(1)) {
        if (Math.abs(e.value - baseVal) > 1) {
          failures.push({
            view: `${entries[0].view} vs ${e.view}`,
            check: 'same-number-everywhere',
            detail: `${metric} mismatch: ${entries[0].view}=${entries[0].raw} vs ${e.view}=${e.raw}`,
          });
        }
      }
    }

    console.log('=== Math Watch Rendered DOM Summary ===');
    for (const s of viewStats) {
      console.log(`VIEW ${s.view}: opex=${s.opexCount}, costSummary=${s.costCount}, refiWaterfall=${s.refiCount}`);
    }
    for (const [metric, entries] of byMetric.entries()) {
      console.log(`PARITY ${metric}: ${entries.map((e) => `${e.view}=${e.raw}`).join(' | ')}`);
    }

    if (failures.length > 0) {
      console.error(`\nFAIL ${failures.length} rendered-DOM check(s) failed:`);
      for (const f of failures) {
        console.error(`  - [${f.view}] (${f.check}): ${f.detail}`);
      }
      console.error(`MATH_WATCH_DOM_FAILURES_JSON:${JSON.stringify(failures)}`);
      process.exitCode = 1;
    } else {
      console.log(`\nPASS: ${viewStats.length} rendered views checked, all visible sums & cross-role figures consistent within $1.`);
    }
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (vite.pid) {
      if (process.platform === 'win32') {
        spawn('taskkill', ['/PID', String(vite.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      } else {
        vite.kill('SIGKILL');
      }
    }
  }
}

main().catch((err) => {
  console.error('MATH_WATCH_DOM_ERROR:', err);
  console.error(`MATH_WATCH_DOM_FAILURES_JSON:${JSON.stringify([{ view: 'runner', check: 'fatal', detail: err.message }])}`);
  process.exit(1);
});
