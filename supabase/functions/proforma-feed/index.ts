// proforma-feed: the live proforma for one deal, laid out as Google Sheet tabs.
// When a deal number changes, a database trigger pings the Google Sheet's Apps Script web app,
// which calls this feed and writes what it gets,
// so the sheet always matches the owner's numbers in the app (same math: feed.bundle.js).
// Read-only. The caller proves who it is in one of two ways:
//   - the shared key in the x-feed-key header (project secret PROFORMA_FEED_KEY), or
//   - a Google ID token (Apps Script ScriptApp.getIdentityToken()) in Authorization: Bearer,
//     whose verified email is on the allow list (PROFORMA_FEED_EMAILS, comma separated).
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { buildProformaFeed, PROFORMA_SHEET_TABS } from './feed.bundle.js';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

function sameKey(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const DEFAULT_EMAILS = 'oilgaterealty@gmail.com,oilgateai@gmail.com';

async function googleEmailAllowed(auth: string) {
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!token || token.split('.').length !== 3) return false;
  // Untrusted claims only choose a verifier. Never send a Hub token to Google.
  try {
    const rawPart = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = rawPart + '='.repeat((4 - (rawPart.length % 4)) % 4);
    const claims = JSON.parse(atob(padded));
    if (claims.iss === 'https://qapbcjvcslablonfpuyd.supabase.co/auth/v1') {
      if (claims.role !== 'authenticated' || 'client_id' in claims || claims.is_anonymous) return false;
      const response = await fetch('https://qapbcjvcslablonfpuyd.supabase.co/functions/v1/oilgate-id/me', {
        headers: { Authorization: auth }, redirect: 'error', signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) return false;
      const profile = await response.json();
      return Array.isArray(profile.apps) &&
        profile.apps.some((app: { slug: string; level: string }) => app.slug === 'crew' && app.level === 'owner');
    }
    if (!['accounts.google.com', 'https://accounts.google.com'].includes(claims.iss)) return false;
  } catch { return false; }
  const res = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(token)}`);
  if (!res.ok) return false;
  const info = await res.json();
  const issuerOk = info.iss === 'https://accounts.google.com' || info.iss === 'accounts.google.com';
  const fresh = Number(info.exp) * 1000 > Date.now();
  const verified = info.email_verified === true || info.email_verified === 'true';
  const allow = (Deno.env.get('PROFORMA_FEED_EMAILS') || DEFAULT_EMAILS).split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  return issuerOk && fresh && verified && allow.includes(String(info.email || '').toLowerCase());
}

Deno.serve(async (req) => {
  if (req.method !== 'GET') return json({ error: 'GET only' }, 405);
  const key = Deno.env.get('PROFORMA_FEED_KEY') || '';
  const keyOk = sameKey(req.headers.get('x-feed-key') || '', key);
  if (!keyOk && !(await googleEmailAllowed(req.headers.get('authorization') || ''))) return json({ error: 'not allowed' }, 401);

  const slug = new URL(req.url).searchParams.get('slug') || 'charlotte';
  if (!/^[a-z0-9-]{1,60}$/.test(slug)) return json({ error: 'bad slug' }, 400);
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

  const { data: deal } = await db.from('commercial_deals').select('id, slug, title').eq('slug', slug).maybeSingle();
  if (!deal) return json({ error: 'no such deal' }, 404);
  const [models, settings, offers, comps] = await Promise.all([
    db.from('commercial_models').select('base').eq('deal_id', deal.id).limit(1),
    db.from('commercial_settings').select('value').eq('key', `deal_plan:${slug}`).limit(1),
    db.from('commercial_offers').select('*').eq('deal_id', deal.id).order('sort', { ascending: true }),
    db.from('commercial_comps').select('*').eq('deal_id', deal.id).order('created_at', { ascending: true }),
  ]);
  const failed = [models, settings, offers, comps].find((r) => r.error);
  if (failed) return json({ error: 'read failed' }, 500);

  try {
    const feed = buildProformaFeed({
      base: models.data?.[0]?.base || {},
      planValue: settings.data?.[0]?.value ?? null,
      offers: offers.data || [],
      comps: comps.data || [],
      title: deal.title || slug,
    });
    return json({ slug, order: PROFORMA_SHEET_TABS, ...feed });
  } catch (_e) {
    return json({ error: 'build failed' }, 500);
  }
});
