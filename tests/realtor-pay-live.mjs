// Opt-in real Supabase + Playwright acceptance. Only temporary QA fixtures are changed.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { chromium, expect } from '@playwright/test';
import { REALTOR_PAY_TABLE as table } from '../src/acquisitions/lib/realtorPaySelection.js';
const env = Object.fromEntries(readFileSync(new URL('../.env.production', import.meta.url), 'utf8').split(/\r?\n/).filter((l) => /^VITE_/.test(l)).map((l) => { const n = l.indexOf('='); return [l.slice(0, n), l.slice(n + 1).replace(/^['"]|['"]$/g, '')]; }));
const project = new URL(env.VITE_SUPABASE_URL).hostname.split('.')[0];
if (!/^[a-z]{20}$/.test(project)) throw new Error('Invalid project');
let keys;
try {
  if (process.env.SUPABASE_ACCESS_TOKEN) {
    const response = await fetch(`https://api.supabase.com/v1/projects/${project}/api-keys?reveal=true`, { headers: { Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}` } });
    if (!response.ok) throw new Error('Management API denied access');
    keys = await response.json();
  } else {
    keys = JSON.parse(execFileSync('cmd.exe', ['/d', '/s', '/c', `npx.cmd --yes supabase projects api-keys --remote=${project} --reveal --output json`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }));
  }
}
catch { throw new Error('Supabase CLI administrative test access unavailable'); }
const key = keys.find((k) => k.name === 'service_role')?.api_key;
if (!key) throw new Error('Administrative test access unavailable');
const authOpts = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(env.VITE_SUPABASE_URL, key, authOpts);
const urls = process.argv.length > 2 ? process.argv.slice(2) : [process.env.QA_SELLER_URL, process.env.QA_REALTOR_URL, process.env.QA_OWNER_URL].filter(Boolean);
if (urls.length !== 3) throw new Error('Pass Seller, Realtor and Owner site URLs as three arguments.');
const sites = { seller: urls[0], realtor: urls[1], owner: urls[2] };
const prefix = `qa-pay-${Date.now()}`;
const users = {}, contexts = [], checks = [];
let deal, browser;
const check = (r, label) => { if (r.error) throw new Error(`${label}: ${r.error.message}`); return r.data; };
const pass = (label) => { checks.push(label); console.log(`PASS ${label}`); };
const folder = new URL('../test-results/realtor-pay/', import.meta.url);
mkdirSync(folder, { recursive: true });
try {
  for (const role of ['owner', 'realtor', 'seller']) {
    const email = `${prefix}-${role}@example.invalid`, password = `${randomUUID()}aA1!`;
    const user = check(await admin.auth.admin.createUser({ email, password, email_confirm: true }), `Create ${role}`).user;
    users[role] = { id: user.id, email };
    const client = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_ANON_KEY, authOpts);
    const auth = check(await client.auth.signInWithPassword({ email, password }), `Sign in ${role}`);
    Object.assign(users[role], { client, session: auth.session });
  }
  check(await admin.from('commercial_owners').insert({ email: users.owner.email }), 'Owner fixture');
  deal = check(await admin.from('commercial_deals').insert({ slug: prefix, title: 'Temporary Realtor Pay QA', address: 'QA fixture, Akron, OH' }).select().single(), 'Deal fixture');
  check(await admin.from('commercial_members').insert(['seller', 'realtor'].map((role) => ({ deal_id: deal.id, email: users[role].email, role, display_name: role === 'realtor' ? 'Alexis QA' : 'Seller QA', is_test: true }))), 'Memberships');
  const r = users.realtor.client, o = users.owner.client, s = users.seller.client;
  const forbidden = await r.from(table).insert({ deal_id: deal.id, lease_up_option: 'option_1_bonus', locked: true });
  expect(Boolean(forbidden.error)).toBe(true);
  check(await r.from(table).insert({ deal_id: deal.id, lease_up_option: 'option_1_bonus', selected_by_email: users.realtor.email, selected_at: new Date().toISOString() }), 'Realtor insert');
  expect(check(await s.from(table).select('*').eq('deal_id', deal.id), 'Seller read')).toEqual([]);
  expect(Boolean((await s.from(table).upsert({ deal_id: deal.id, lease_up_option: 'option_2_split' })).error)).toBe(true);
  expect(check(await s.from(table).update({ locked: true }).eq('deal_id', deal.id).select(), 'Seller update')).toEqual([]);
  pass('Live RLS: Realtor unlocked insert allowed, Realtor lock denied, Seller read/insert/update denied');

  browser = await chromium.launch({ headless: true });
  const errors = { seller: [], realtor: [], owner: [] };
  const pageFor = async (role) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } }); contexts.push(context);
    await context.addInitScript(({ session, project }) => localStorage.setItem(`sb-${project}-auth-token`, JSON.stringify(session)), { session: users[role].session, project });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors[role].push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors[role].push(m.text()); });
    await page.goto(`${sites[role]}#/d/${deal.slug}`);
    return page;
  };
  const realtor = await pageFor('realtor');
  const acqA = realtor.locator('[data-realtor-acq-option="option_a_refi"]');
  const acqB = realtor.locator('[data-realtor-acq-option="option_b_closing"]');
  const one = realtor.locator('[data-realtor-pay-option="option_1_bonus"]');
  const two = realtor.locator('[data-realtor-pay-option="option_2_split"]');
  await expect(one).toBeEnabled({ timeout: 30000 });
  await acqB.click(); await expect(acqB).toHaveAttribute('aria-pressed', 'true');
  await two.click(); await expect(two).toHaveAttribute('aria-pressed', 'true');
  await expect(two).toBeEnabled();
  await realtor.reload(); await expect(acqB).toHaveAttribute('aria-pressed', 'true'); await expect(two).toHaveAttribute('aria-pressed', 'true');
  await acqA.click(); await expect(acqA).toHaveAttribute('aria-pressed', 'true');
  await one.click(); await expect(one).toHaveAttribute('aria-pressed', 'true'); await expect(one).toBeEnabled();
  pass('Realtor browser: select Option 2, persist across reload, switch to Option 1');
  await realtor.screenshot({ path: new URL('realtor-selected.png', folder).pathname.replace(/^\/(\w:)/, '$1'), fullPage: true });
  const owner = await pageFor('owner');
  const card = owner.locator('[data-owner-realtor-pay]');
  await expect(card).toContainText('Option 1: $600/unit ($6,000)');
  await expect(card).toContainText('Alexis QA');
  await expect(card.locator('time')).toHaveCount(1);
  await expect(card.locator('time')).toContainText(/\w{3} \d+, \d+:\d+ [AP]M/);
  await card.locator('[data-owner-realtor-pay-lock]').click();
  await expect(card).toContainText('Locked');
  await expect(card.locator('[data-owner-realtor-pay-lock]')).toHaveText('Unlock');
  const locked = check(await o.from(table).select('*').eq('deal_id', deal.id).single(), 'Read locked');
  expect(locked.lease_up_option).toBe('option_1_bonus');
  expect(locked.locked_by_email).toBe(users.owner.email);
  const stale = await r.from(table).upsert({ deal_id: deal.id, lease_up_option: 'option_2_split', locked: false }).select();
  expect(Boolean(stale.error)).toBe(true);
  // The Realtor still has its pre-lock state: rejection must refetch and show Locked.
  await two.click();
  await expect(realtor.locator('[data-realtor-pay-status]')).toContainText('Locked');
  await expect(acqA).toBeDisabled(); await expect(acqB).toBeDisabled(); await expect(one).toBeDisabled(); await expect(two).toBeDisabled();
  await realtor.reload(); await expect(two).toBeDisabled();
  await expect(realtor.locator('[data-realtor-pay-status]')).toContainText('Locked');
  pass('Owner browser: selection + Phoenix timestamp + Lock; live RLS rejects stale upsert; Realtor refetches Locked and disables both options');
  await owner.screenshot({ path: new URL('owner-locked.png', folder).pathname.replace(/^\/(\w:)/, '$1'), fullPage: true });
  await realtor.screenshot({ path: new URL('realtor-locked.png', folder).pathname.replace(/^\/(\w:)/, '$1'), fullPage: true });
  await card.locator('[data-owner-realtor-pay-lock]').click();
  await expect(card.locator('[data-owner-realtor-pay-lock]')).toHaveText('Lock');
  await realtor.reload(); await expect(two).toBeEnabled();
  await two.click(); await expect(two).toHaveAttribute('aria-pressed', 'true');
  await owner.reload(); await expect(card).toContainText('Option 2: $500/unit ($5,000, 50/50 split)');
  pass('Owner Unlock restores Realtor edits; Owner sees persisted Option 2');
  const seller = await pageFor('seller');
  await expect(seller.locator('body')).toContainText('Temporary Realtor Pay QA', { timeout: 30000 });
  await expect(seller.locator('[data-section="offer"]')).toBeVisible({ timeout: 30000 });
  await expect(seller.locator('[data-section="offer"]').getByRole('heading', { name: /^The offer/ })).toBeVisible();
  await expect(seller.locator('[data-realtor-pay], [data-owner-realtor-pay]')).toHaveCount(0);
  expect(await seller.locator('body').innerText()).not.toMatch(/Your pay|Realtor pay selection|option_1_bonus|option_2_split|\$16,000|\$15,000/);
  const js = await seller.evaluate(async () => {
    const urls = new Set([...document.querySelectorAll('script[src]')].map((el) => el.src));
    for (const entry of performance.getEntriesByType('resource')) if (entry.name.startsWith(location.origin) && /\.js(?:\?|$)/.test(entry.name)) urls.add(entry.name);
    return Promise.all([...urls].map((url) => fetch(url).then((r) => r.text())));
  });
  for (const source of js) expect(source).not.toMatch(/commercial_realtor_pay_selections|realtorPaySelection|lease_up_option|option_1_bonus|option_2_split/);
  expect(errors.seller).toEqual([]);
  await seller.screenshot({ path: new URL('seller-isolation.png', folder).pathname.replace(/^\/(\w:)/, '$1'), fullPage: true });
  pass('Seller loaded live view: zero pay DOM/bundle leaks including lazy-loaded scripts, zero console errors');
  writeFileSync(new URL('summary.json', folder), JSON.stringify({ checks, sellerErrors: errors.seller, otherErrors: { realtor: errors.realtor, owner: errors.owner } }, null, 2));
} finally {
  await Promise.allSettled(contexts.map((ctx) => ctx.close()));
  if (browser) await browser.close().catch(() => {});
  const cleanup = [];
  if (deal) cleanup.push(admin.from('commercial_deals').delete().eq('id', deal.id).then((r) => check(r, 'Remove QA deal')));
  if (users.owner) cleanup.push(admin.from('commercial_owners').delete().eq('email', users.owner.email).then((r) => check(r, 'Remove QA owner')));
  for (const user of Object.values(users)) cleanup.push(admin.auth.admin.deleteUser(user.id).then((r) => check(r, 'Remove QA user')));
  const cleanupResults = await Promise.allSettled(cleanup);
  if (cleanupResults.some((r) => r.status === 'rejected')) throw new Error('QA fixture cleanup incomplete; inspect QA fixture IDs before retrying.');
  console.log('Temporary QA fixtures removed; no Charlotte business rows changed.');
}
