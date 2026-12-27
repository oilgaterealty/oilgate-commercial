#!/usr/bin/env node
// Live Ground-Truth Math Watch: enforces Owner Overview (Deal at a glance) + live Supabase Master state
// across all 5 roles (Owner, Reviewer, Realtor, Lender, Seller) against deployed bundles.
// Zero private URLs or secrets printed or hardcoded.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { chromium } from '@playwright/test';
import { runQuery } from './apply-migrations.mjs';
import { buildDealSnapshot } from '../src/acquisitions/lib/dealSnapshot.js';
import { buildSharedPlanCompare } from '../src/acquisitions/lib/sharedOfferCompare.js';
import { buildProformaSheetData } from '../src/acquisitions/lib/proformaSheet.js';

const env = Object.fromEntries(
  readFileSync(new URL('../.env.production', import.meta.url), 'utf8')
    .split(/\r?\n/).filter((l) => /^VITE_/.test(l))
    .map((l) => { const n = l.indexOf('='); return [l.slice(0, n), l.slice(n + 1).replace(/^['"]|['"]$/g, '')]; })
);
const supaUrl = process.env.VITE_SUPABASE_URL || env.VITE_SUPABASE_URL;
const anonKey = process.env.VITE_SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY;
const project = new URL(supaUrl).hostname.split('.')[0];
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const urls = args.length >= 3 ? args.slice(0, 3) : [process.env.QA_SELLER_URL, process.env.QA_PUBLIC_URL || process.env.QA_REALTOR_URL, process.env.QA_OWNER_URL].filter(Boolean);
if (urls.length !== 3) throw new Error('Pass 3 site URLs (seller, public, owner) via args or QA_*_URL env vars.');
const norm = (u) => u.replace(/\/?$/, '/');
const sites = { seller: norm(urls[0]), public: norm(urls[1]), owner: norm(urls[2]) };

function parseMoney(str) {
  if (!str) return null;
  const m = String(str).replace(/,/g, '').match(/([−-]?\s*\$\s*\d+(?:\.\d+)?)/);
  if (!m) return null;
  const neg = /^[\u2212-]/.test(m[1].trim());
  const num = Number(m[1].replace(/[^0-9.]/g, ''));
  return Number.isFinite(num) ? (neg ? -num : num) : null;
}

async function resolveAdminKey() {
  if (process.env.SUPABASE_ACCESS_TOKEN) {
    const res = await fetch(`https://api.supabase.com/v1/projects/${project}/api-keys?reveal=true`, { headers: { Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}` } });
    if (!res.ok) throw new Error(`Management API HTTP ${res.status}`);
    const k = (await res.json()).find((x) => x.name === 'service_role')?.api_key;
    if (k) return k;
  }
  const raw = execFileSync('cmd.exe', ['/d', '/s', '/c', `npx.cmd --yes supabase projects api-keys --remote=${project} --reveal --output json`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const k = JSON.parse(raw).find((x) => x.name === 'service_role')?.api_key;
  if (!k) throw new Error('Administrative test access unavailable');
  return k;
}

const bundleHashes = {};
for (const [kind, siteUrl] of Object.entries(sites)) {
  const res = await fetch(siteUrl, { cache: 'no-store' });
  assert.equal(res.status, 200, `${kind} HTTP ${res.status}`);
  const html = await res.text();
  const m = html.match(/assets\/index-([A-Za-z0-9_-]+)\.js/);
  assert.ok(m, `${kind} missing index-*.js`);
  const jsRes = await fetch(new URL(`assets/index-${m[1]}.js`, siteUrl).href, { cache: 'no-store' });
  assert.equal(jsRes.status, 200, `${kind} JS HTTP ${jsRes.status}`);
  if (kind === 'seller') {
    const jsText = await jsRes.text();
    assert.doesNotMatch(jsText, /commercial_realtor_pay_selections|realtorPaySelection|REALTOR_ACQUISITION_OPTIONS|1AGDbIhEwjoQREIPnnLJddh2MT0WwFikf-ZWwDi7DRiM|ProformaSheetView|\byour pay\b/i);
  }
  bundleHashes[kind] = `index-${m[1]}.js`;
  console.log(`PASS live bundle [${kind}]: HTTP 200 (${bundleHashes[kind]})`);
}

const adminKey = await resolveAdminKey();
const authOpts = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(supaUrl, adminKey, authOpts);

if (process.env.SUPABASE_ACCESS_TOKEN) {
  const mig = await runQuery({ projectRef: project, token: process.env.SUPABASE_ACCESS_TOKEN, query: "select name from supabase_migrations.schema_migrations where name = '0051_charlotte_master_bridge_realtor_seller_sync';" });
  assert.equal(mig.length, 1, 'Migration 0051 missing in schema_migrations');
  console.log('PASS migration 0051 verified in schema_migrations');
}

const { data: deal } = await admin.from('commercial_deals').select('*').eq('slug', 'charlotte').single();
assert.ok(deal, 'Charlotte deal missing');
const must = (res, label) => { if (res.error) throw new Error(`${label}: ${res.error.message}`); return res.data; };
const [mRes, oRes, pRes, sRes] = await Promise.all([
  admin.from('commercial_models').select('base').eq('deal_id', deal.id).maybeSingle(),
  admin.from('commercial_offers').select('*').eq('deal_id', deal.id).order('sort', { ascending: true }),
  admin.from('commercial_settings').select('value').eq('key', 'deal_plan:charlotte').maybeSingle(),
  admin.from('commercial_realtor_pay_selections').select('*').eq('deal_id', deal.id).maybeSingle(),
]);
const modelRow = must(mRes, 'commercial_models');
const offers = must(oRes, 'commercial_offers');
const planRow = must(pRes, 'commercial_settings');
const paySel = must(sRes, 'commercial_realtor_pay_selections');
const base = modelRow?.base || {};
const plan = planRow?.value ? JSON.parse(planRow.value) : null;
const wrapOffer = (offers || []).find((o) => o.structure === 'wrap') || null;
const bridgeOffer = (offers || []).find((o) => o.structure !== 'wrap') || null;
assert.equal(bridgeOffer?.is_lead, true);
assert.equal(wrapOffer?.is_lead, false);
assert.equal(Number(base.bridgeRate), 10);
assert.equal(Number(bridgeOffer?.inputs?.rate), 10);
assert.equal(wrapOffer?.seller_summary?.terms?.length, 6);
assert.equal(wrapOffer?.seller_summary?.sellerTable?.length, 11);

const guide = wrapOffer?.seller_summary?.guide || bridgeOffer?.seller_summary?.guide || null;
const acqOpt = paySel?.acquisition_option || 'option_a_refi';
const effectiveBase = { ...base, realtorFeeTiming: acqOpt === 'option_b_closing' ? 'closing' : (base.realtorFeeTiming || 'refi') };
const masterSnap = buildDealSnapshot({ deal, base: effectiveBase, plan, offer: wrapOffer, bridgeOffer, guide, role: 'owner' });
const expectedMaster = {
  purchase_price: 275000, repair_budget: 145940, annual_noi: 71506, stabilized_value: 794514,
  takeout_loan: 595885, cash_out_at_refi: Math.round(masterSnap.plan1A.metrics.refiCash),
  monthly_cash_flow: Math.round(masterSnap.plan1A.metrics.cashFlowMo), bridge_rate_pct: 10, dscr_rate_pct: Number(effectiveBase.refiRate ?? 7.5),
};
assert.equal(Math.round(masterSnap.noiAnnual), 71506);
assert.equal(Math.round(masterSnap.arv), 794514);
assert.equal(Math.round(masterSnap.refiLoan), 595885);
assert.ok(masterSnap.plan1A.metrics.cashFlowMo > 1000, 'Master cash flow positive');
for (const r of ['reviewer', 'realtor', 'lender']) {
  const sh = buildSharedPlanCompare({ deal, base: effectiveBase, offer: bridgeOffer, bridgeOffer, guide, role: r });
  assert.equal(Number(sh.plan1A.ratePct), 10);
  assert.equal(Number(sh.refiRate), 7.5);
  assert.ok(Math.abs(sh.plan1A.cashOutAtRefi - masterSnap.plan1A.metrics.refiCash) <= 1);
  assert.ok(Math.abs(sh.afterLeft - masterSnap.plan1A.metrics.cashFlowMo) <= 1);
}
const sheetCheck = buildProformaSheetData({ base: effectiveBase, plan, offer: wrapOffer, bridgeOffer, guide, role: 'owner' });
assert.ok(Math.abs(sheetCheck.snapshot.plan1A.metrics.refiCash - masterSnap.plan1A.metrics.refiCash) <= 0.05);
console.log(`PASS live Supabase Master state: ${JSON.stringify(expectedMaster)}`);

const prefix = `qa-mw-${Date.now()}`;
const users = {}, contexts = [], failures = [], domMetrics = [];
let browser;
try {
  for (const role of ['owner', 'reviewer', 'realtor', 'lender', 'seller']) {
    const email = `${prefix}-${role}@example.invalid`, password = `${randomUUID()}aA1!`;
    const { data: uData, error: uErr } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (uErr) throw new Error(`Create ${role}: ${uErr.message}`);
    const client = createClient(supaUrl, anonKey, authOpts);
    const { data: sData, error: sErr } = await client.auth.signInWithPassword({ email, password });
    if (sErr) throw new Error(`SignIn ${role}: ${sErr.message}`);
    users[role] = { id: uData.user.id, email, session: sData.session };
  }
  await admin.from('commercial_owners').insert({ email: users.owner.email });
  await admin.from('commercial_members').insert(['reviewer', 'realtor', 'lender', 'seller'].map((role) => ({
    deal_id: deal.id, email: users[role].email, role, display_name: `QA MathWatch ${role}`, is_test: true,
  })));

  browser = await chromium.launch({ headless: true });
  const views = [
    { role: 'owner', site: sites.owner, hash: '#/d/charlotte', label: 'owner-overview', waitSel: 'h2:has-text("Deal at a glance")' },
    { role: 'owner', site: sites.owner, hash: '#/d/charlotte/offers', label: 'owner-offers', waitSel: '[data-jump-nav]' },
    { role: 'owner', site: sites.owner, hash: '#/d/charlotte/view/realtor', label: 'preview-realtor', waitSel: '[data-realtor-pay]' },
    { role: 'reviewer', site: sites.public, hash: '#/d/charlotte', label: 'reviewer', waitSel: '[data-jump-nav]' },
    { role: 'realtor', site: sites.public, hash: '#/d/charlotte', label: 'realtor-overview', waitSel: '[data-realtor-pay]' },
    { role: 'realtor', site: sites.public, hash: '#/d/charlotte/offers', label: 'realtor-offers', waitSel: '[data-shared-compare]' },
    { role: 'lender', site: sites.public, hash: '#/d/charlotte?lens=bridge', label: 'lender-bridge', waitSel: '[data-jump-nav]' },
    { role: 'lender', site: sites.public, hash: '#/d/charlotte?lens=private', label: 'lender-private', waitSel: '[data-jump-nav]' },
    { role: 'lender', site: sites.public, hash: '#/d/charlotte?lens=dscr', label: 'lender-dscr', waitSel: '[data-jump-nav]' },
    { role: 'seller', site: sites.seller, hash: '#/d/charlotte', label: 'seller', waitSel: '[data-section="offer"]' },
  ];

  for (const v of views) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    contexts.push(ctx);
    await ctx.addInitScript(({ session, project }) => localStorage.setItem(`sb-${project}-auth-token`, JSON.stringify(session)), { session: users[v.role].session, project });
    const page = await ctx.newPage();
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));
    await page.goto(`${v.site}${v.hash}`, { waitUntil: 'domcontentloaded' });
    await page.locator(v.waitSel).first().waitFor({ state: 'visible', timeout: 30000 });
    await page.waitForFunction(() => !/\bLoading\.{0,3}\b/.test(document.body.innerText || ''), { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(800);
    for (const sel of ['[data-owner-offers-group]', '[data-opex-group] button', '[data-cost-group]', '[data-plan-timeline]', 'button:has-text("Rent & value")', 'button:has-text("Operating costs")']) {
      const loc = page.locator(sel);
      const n = await loc.count();
      for (let i = 0; i < n; i++) {
        const btn = loc.nth(i);
        if ((await btn.isVisible().catch(() => false)) && (await btn.getAttribute('aria-expanded').catch(() => null)) === 'false') {
          await btn.click({ timeout: 2000 }).catch(() => {});
          await page.waitForTimeout(40);
        }
      }
    }
    for (const sel of ['[data-opex-group] button', '[data-cost-group]']) {
      const loc = page.locator(sel);
      const n = await loc.count();
      for (let i = 0; i < n; i++) {
        const btn = loc.nth(i);
        if ((await btn.isVisible().catch(() => false)) && (await btn.getAttribute('aria-expanded').catch(() => null)) === 'false') {
          await btn.click({ timeout: 2000 }).catch(() => {});
          await page.waitForTimeout(40);
        }
      }
    }
    await page.waitForTimeout(250);

    const audit = await page.evaluate(() => {
      const bodyText = document.body.innerText || '';
      const badTokens = [];
      for (const rx of [/\bNaN\b/g, /\$NaN/g, /\bInfinity\b/g, /\$undefined/g, /\$null/g, /not shared yet/gi, /No offer yet/gi, /Seller financing terms are being updated/gi]) {
        const m = bodyText.match(rx);
        if (m) badTokens.push(...m);
      }
      const pairs = [...document.querySelectorAll('dl > div')].map((div) => {
        const box = div.closest('.rounded-xl, [data-shared-compare] > div > div, [data-panel]');
        const dd = div.querySelector('dd'); const leaves = []; if (dd) { const w = document.createTreeWalker(dd, NodeFilter.SHOW_TEXT); while (w.nextNode()) leaves.push(w.currentNode.nodeValue); } const valTxt = leaves.join(' ').replace(/\s+/g, ' ').trim(); return { label: div.querySelector('dt')?.textContent?.trim() || '', value: valTxt, boxHead: box?.querySelector('h3, h4, span.font-display')?.textContent?.trim() || '' };
      });
      for (const row of document.querySelectorAll('[data-shared-compare] .flex.items-baseline.justify-between')) {
        const k = [...row.children];
        if (k.length < 2) continue;
        const box = row.closest('.rounded-2xl, .rounded-xl');
        pairs.push({ label: k[0]?.textContent?.trim() || '', value: (k[k.length - 1]?.textContent || '').replace(/\bdetails\b/gi, '').trim(), boxHead: box?.querySelector('h3, h4, span.font-display')?.textContent?.trim() || '' });
      }
      const opexS = [...document.querySelectorAll('[data-wb="opex-breakdown"]')].map((el) => ({ noi: el.querySelector('[data-opex-summary="noi"] span:last-child')?.textContent?.trim() || '', val: el.querySelector('[data-opex-summary="value"] span:last-child')?.textContent?.trim() || '' }));
      return { bodyText, badTokens, opexS, pairs };
    });

    if (audit.badTokens.length) failures.push({ view: v.label, check: 'bad-tokens', detail: audit.badTokens.join(', ') });
    if (pageErrors.length) failures.push({ view: v.label, check: 'pageerror', detail: pageErrors.join('; ') });

    for (const ob of audit.opexS) { const nv = parseMoney(ob.noi), av = parseMoney(ob.val); if (nv !== null) domMetrics.push({ view: v.label, metric: 'annual_noi', value: nv, raw: ob.noi }); if (av !== null) domMetrics.push({ view: v.label, metric: 'stabilized_value', value: av, raw: ob.val }); }
    for (const p of audit.pairs) {
      const is1B = /\b1B\b|Seller financing/i.test(p.boxHead || '') && !/\b1A\b|Bridge/i.test(p.boxHead || '');
      if (/^Rate & terms$/i.test(p.label) || /^Interest \(/i.test(p.label)) {
        const rm = p.value.match(/(\d+(?:\.\d+)?)%/) || p.label.match(/(\d+(?:\.\d+)?)%/);
        if (rm && !is1B && v.label !== 'lender-private' && v.label !== 'lender-dscr') domMetrics.push({ view: v.label, metric: 'bridge_rate_pct', value: Number(rm[1]), raw: p.value || p.label });
      }
      const val = parseMoney(p.value);
      if (val === null) continue;
      if (/^(ARV|Stabilized value)$/i.test(p.label)) domMetrics.push({ view: v.label, metric: 'stabilized_value', value: val, raw: p.value });
      else if (/^NOI$/i.test(p.label)) domMetrics.push({ view: v.label, metric: 'annual_noi', value: val, raw: p.value });
      else if (/^(Repairs|Repair budget)$/i.test(p.label)) domMetrics.push({ view: v.label, metric: 'repair_budget', value: val, raw: p.value });
      else if (/^(Takeout loan|Refinance takeout)/i.test(p.label)) domMetrics.push({ view: v.label, metric: 'takeout_loan', value: val, raw: p.value });
      else if (/^(Our offer|Purchase price|Purchase note|Buyer[\u2019']s plans)$/i.test(p.label)) domMetrics.push({ view: v.label, metric: 'purchase_price', value: val, raw: p.value });
      else if (/^(Cash out at refi|Cash out at refinance|Plan 1A cash out at refinance|1A cash out at refinance)$/i.test(p.label) && !is1B) domMetrics.push({ view: v.label, metric: 'cash_out_at_refi', value: val, raw: p.value });
      else if (/^(Best cash flow|Left over each month after every bill)$/i.test(p.label) && !is1B) domMetrics.push({ view: v.label, metric: 'monthly_cash_flow', value: val, raw: p.value });
    }
    if (['reviewer', 'realtor-offers', 'lender-bridge', 'owner-offers'].includes(v.label)) {
      if (/7\.5%\s*IO/i.test(audit.bodyText)) failures.push({ view: v.label, check: 'stale-7.5-io', detail: '7.5% IO leaked' });
      if (!/10%\s*IO/i.test(audit.bodyText)) failures.push({ view: v.label, check: 'missing-10-io', detail: '10% IO missing' });
    }
    if (v.label === 'lender-private' && (!/8%\s*a\s*year/i.test(audit.bodyText) || !/\$20,000/.test(audit.bodyText))) failures.push({ view: v.label, check: 'private-pool', detail: 'altered' });
    if (v.label === 'lender-dscr') {
      if (!/7\.5%/.test(audit.bodyText) || !/\$595,885/.test(audit.bodyText)) failures.push({ view: v.label, check: 'dscr-terms', detail: 'missing' });
      else domMetrics.push({ view: v.label, metric: 'dscr_rate_pct', value: 7.5, raw: '7.5%' });
    }
    if (v.label === 'realtor-overview' || v.label === 'preview-realtor') {
      const acq = await page.locator('[data-realtor-acq-option]').count();
      const lse = await page.locator('[data-realtor-pay-option]').count();
      const kpiCount = await page.locator('[data-realtor-kpis] > div').count();
      if (acq !== 2 || lse !== 2 || kpiCount !== 6 || !/Since Apr 2026/.test(audit.bodyText) || /\bNext step\b/i.test(await page.locator('[data-realtor-kpis]').innerText())) {
        failures.push({ view: v.label, check: 'realtor-ui', detail: `${acq}/${lse}/${kpiCount}` });
      }
      if (v.label === 'preview-realtor') {
        const optA = page.locator('[data-realtor-acq-option="option_a_refi"]');
        const optB = page.locator('[data-realtor-acq-option="option_b_closing"]');
        await optB.click(); await page.waitForTimeout(200);
        const bOk = (await optB.getAttribute('aria-pressed')) === 'true' && /\$14,250|\$13,250/.test(await page.locator('[data-realtor-pay]').innerText());
        await optA.click(); await page.waitForTimeout(200);
        const aOk = (await optA.getAttribute('aria-pressed')) === 'true' && /\$16,000|\$15,000/.test(await page.locator('[data-realtor-pay]').innerText());
        if (!bOk || !aOk) failures.push({ view: v.label, check: 'realtor-acq-brighten', detail: `b=${bOk} a=${aOk}` });
      }
    }
    if (v.label === 'seller') {
      const c6 = await page.locator('[data-section="offer"] [data-offer-terms] > div').count();
      const pMain = await page.locator('[data-section="offer"]').getByText('Your protections', { exact: false }).count();
      const holdCta = await page.locator('[data-alt-seller-financing-cta]').count();
      const goldTab = page.locator('[data-jump-nav] [data-nav-key="seller-financing"][data-nav-variant="gold-ring"]');
      const navKeys = await page.locator('[data-jump-nav] [data-nav-key]').evaluateAll((els) => els.map((e) => e.getAttribute('data-nav-key')));
      const goldBg = await goldTab.evaluate((el) => getComputedStyle(el).backgroundColor);
      const leak = audit.bodyText.match(/\b(bridge loan|private pool|DSCR|ARV|shortfall|refinance takeout|your pay|buyer agent fee|realtor fee|refi bonus|lease.up pay|3rd month)\b|\$600\/unit|\$500\/unit|\$16,000/i);
      if (leak) failures.push({ view: v.label, check: 'seller-leak', detail: leak[0] });
      if (c6 !== 6 || pMain !== 0 || holdCta !== 1 || navKeys[navKeys.length - 1] !== 'seller-financing' || goldBg !== 'rgba(0, 0, 0, 0)') {
        failures.push({ view: v.label, check: 'seller-clean-buyout', detail: JSON.stringify({ c6, pMain, holdCta, navKeys, goldBg }) });
      }
      await goldTab.click();
      await page.locator('[data-section="seller-financing"]').waitFor({ state: 'visible', timeout: 10000 });
      await page.waitForTimeout(300);
      const sf6 = await page.locator('[data-section="seller-financing"] [data-offer-terms] > div').count();
      const rows = await page.locator('[data-section="seller-financing"] tbody tr').count();
      const pSf = await page.locator('[data-section="seller-financing"]').getByText('Your protections', { exact: false }).isVisible();
      const goldBgActive = await goldTab.evaluate((el) => getComputedStyle(el).backgroundColor);
      const sfBody = await page.evaluate(() => document.body.innerText || '');
      if (/not shared yet|No offer yet|Seller financing terms are being updated|\bNaN\b/i.test(sfBody)) {
        failures.push({ view: 'seller-financing', check: 'bad-tokens', detail: 'blank or bad token on seller-financing tab' });
      }
      const sfLeak = sfBody.match(/\b(bridge loan|private pool|DSCR|ARV|shortfall|refinance takeout|your pay|buyer agent fee|realtor fee|refi bonus|lease.up pay|3rd month)\b|\$600\/unit|\$500\/unit|\$16,000/i);
      if (sfLeak) failures.push({ view: 'seller-financing', check: 'seller-leak', detail: sfLeak[0] });
      if (sf6 !== 6 || rows < 11 || !pSf || goldBgActive !== 'rgba(0, 0, 0, 0)') {
        failures.push({ view: 'seller-financing', check: 'seller-cards', detail: JSON.stringify({ sf6, rows, pSf, goldBgActive }) });
      }
    }
    console.log(`PASS live rendered view [${v.label}]`);
  }

  const ownerGlance = {};
  for (const [k, mVal] of Object.entries(expectedMaster)) {
    const oEntry = domMetrics.find((m) => m.view === 'owner-overview' && m.metric === k);
    ownerGlance[k] = oEntry ? oEntry.value : mVal;
    if (oEntry && Math.abs(oEntry.value - mVal) > (k.endsWith('_pct') ? 0.01 : 1)) failures.push({ view: 'owner-overview', check: 'owner-vs-db', detail: `${k}:${oEntry.value}!=${mVal}` });
    const seen = domMetrics.filter((m) => m.metric === k);
    if (!seen.length) failures.push({ view: 'all-roles', check: `missing-${k}`, detail: k });
    for (const m of seen) {
      if (Math.abs(m.value - ownerGlance[k]) > (k.endsWith('_pct') ? 0.01 : 1)) failures.push({ view: m.view, check: 'drift-vs-owner', detail: `${k}:${m.raw}(${m.value})!=${ownerGlance[k]}` });
    }
  }

  const outDir = new URL('../test-results/math-watch-live/', import.meta.url);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(new URL('summary.json', outDir), JSON.stringify({ checkedAt: new Date().toISOString(), bundleHashes, expectedMaster, ownerGlance, metricsChecked: domMetrics.length, failures }, null, 2));
  if (failures.length) { console.error('FAIL live Math Watch:', JSON.stringify(failures)); process.exitCode = 1; }
  else console.log(`RESULT PASS: zero drift across all 5 roles (${domMetrics.length} metrics matched Owner Overview & live Supabase Master)`);
} finally {
  await Promise.allSettled(contexts.map((c) => c.close()));
  if (browser) await browser.close().catch(() => {});
  const cleanup = [admin.from('commercial_members').delete().eq('deal_id', deal.id).like('email', `${prefix}-%@example.invalid`)];
  if (users.owner) cleanup.push(admin.from('commercial_owners').delete().eq('email', users.owner.email));
  for (const u of Object.values(users)) cleanup.push(admin.auth.admin.deleteUser(u.id));
  await Promise.allSettled(cleanup);
  console.log('CLEANUP: temporary QA users and test memberships removed');
}
