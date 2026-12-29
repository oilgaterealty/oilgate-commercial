import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('teamPageHref keeps the deal and drops owner-only sub-pages', async () => {
  const code = transformSync(read('src/components/MyPageLink.jsx'), { loader: 'jsx', format: 'esm', jsx: 'automatic' }).code;
  const fn = code.match(/const teamPageHref = ([\s\S]*?\n};)/)[1];
  const teamPageHref = new Function(`return ${fn.replace(/;$/, '')}`)();
  assert.equal(teamPageHref('https://team.example/', '#/d/charlotte/settings'), 'https://team.example/#/d/charlotte');
  assert.equal(teamPageHref('https://team.example/', '#/'), 'https://team.example/#/');
  assert.equal(teamPageHref('', '#/d/charlotte'), '');
});

test('owner site and seller site send team members to their page instead of a dead end', () => {
  const app = read('src/App.jsx');
  assert.match(app, /!isOwner && !rules\.guestsAllowed\)[\s\S]{0,200}<MyPageLink/);
  assert.doesNotMatch(app, /There’s nothing here for this email/);
  assert.match(app, /renderNoAccessFallback:[\s\S]{0,200}<MyPageLink/);
  const room = read('src/acquisitions/views/DealRoom.jsx');
  assert.match(room, /host\.renderNoAccessFallback/);
});

test('0058 queues owner and approval emails through an outbox nobody reads from the browser', () => {
  const sql = read('supabase/migrations/0058_member_routing_email_alerts.sql');
  assert.match(sql, /alter table public\.commercial_outbox enable row level security/);
  assert.match(sql, /revoke all on public\.commercial_outbox from anon, authenticated/);
  assert.match(sql, /after update of status on public\.commercial_access_requests/);
  assert.match(sql, /after insert on public\.commercial_submissions/);
  assert.match(sql, /interval '10 minutes'/);
  assert.match(sql, /revoke execute on function public\.commercial_outbox_claim\(int\) from public, anon, authenticated/);
  assert.match(sql, /grant execute on function public\.commercial_my_team_site\(\) to authenticated/);
});

test('0059 phone alerts name the person and role, link to the deal, and never show emails to the team', () => {
  const sql = read('supabase/migrations/0059_specific_phone_alerts.sql');
  assert.match(sql, /'click', regexp_replace\(v_site/);
  assert.match(sql, /owner_site_url/);
  assert.match(sql, /team_site_url/);
  assert.match(sql, /v_team_who := coalesce\(v_name \|\|/);
  assert.doesNotMatch(sql.split('v_team_who :=')[1].split(';')[0], /p_email/);
  assert.match(sql, /perform commercial_access_private\.push_activity\(p_deal, v_name, v_email, r, p_summary, p_visibility\)/);
  assert.match(sql, /if r <> 'owner' and not v_is_test then/);
});

test('0060 extra views: owner grants them, the person switches on their own page, sellers and owners never switch', () => {
  const sql = read('supabase/migrations/0060_extra_roles.sql');
  assert.match(sql, /extra_roles text\[\] not null default '\{\}'/);
  assert.match(sql, /m\.role in \('owner', 'seller'\)/);
  assert.match(sql, /not \(p_role = any\(m\.extra_roles\)\)/);
  assert.match(sql, /grant execute on function public\.commercial_switch_role\(uuid, text\) to authenticated/);
  const room = read('src/acquisitions/views/DealRoom.jsx');
  assert.match(room, /function RoleSwitch/);
  assert.match(room, /commercial_switch_role/);
  const owner = read('src/acquisitions/views/Owner.jsx');
  assert.match(owner, /data-extra-views/);
  assert.match(owner, /EXTRA_VIEW_ROLES = \['reviewer', 'lender', 'realtor', 'viewer'\]/);
});
