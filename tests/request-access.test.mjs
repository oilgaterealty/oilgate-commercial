import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { REQUEST_ROLES, readRequestRole, saveRequestRole, clearRequestRole } from '../src/lib/requestRoles.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };

test('visitors can only ask for reviewer or lender (viewers use the public link)', () => {
  assert.deepEqual(REQUEST_ROLES.map(([k]) => k), ['reviewer', 'lender']);
  const src = read('src/views/RequestAccess.jsx') + read('src/views/SignIn.jsx') + read('src/components/RoleChoice.jsx');
  assert.doesNotMatch(src, /'seller'|'realtor'|'lead_guest'|Lead guest/);
});

test('the picked role is stored, read back and cleared', () => {
  const s = mem();
  assert.equal(readRequestRole(s), '');
  saveRequestRole('seller', s);
  assert.equal(readRequestRole(s), '');
  saveRequestRole('lender', s);
  assert.equal(readRequestRole(s), 'lender');
  clearRequestRole(s);
  assert.equal(readRequestRole(s), '');
  const broken = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } };
  assert.equal(readRequestRole(broken), '');
  saveRequestRole('lender', broken);
  clearRequestRole(broken);
});

test('request page keeps its role step, then the OG-ID card options as step 2', () => {
  const signIn = read('src/views/SignIn.jsx');
  assert.match(signIn, /if \(requestingAccess\) \{\s*return \(\s*<OgIdLoginCard/);
  assert.match(signIn, /1\. Your Role/);
  assert.match(signIn, /<RoleChoice value=\{role\} onChange=\{pick\} \/>/);
  assert.match(signIn, /2\. Verify Your Email and Send/);
  assert.match(signIn, /busy=\{busy \|\| blocked\}/);
  const owner = read('src/acquisitions/views/Owner.jsx');
  assert.match(owner, /setRole\(r, e\.target\.value\)/);
});

test('the name is asked once after sign-in (not on the login card), before any page opens', () => {
  const signIn = read('src/views/SignIn.jsx');
  assert.doesNotMatch(signIn, /placeholder="Your name"/);
  const app = read('src/App.jsx');
  assert.match(app, /!isOwner && !sessionName\(session\) && !namedNow\) return <NamePrompt/);
  const mig = read('supabase/migrations/0063_name_only_invites.sql');
  assert.match(mig, /name or email required/);
  assert.match(mig, /commercial_set_my_name/);
});
