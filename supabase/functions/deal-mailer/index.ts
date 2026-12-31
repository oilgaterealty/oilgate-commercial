// deal-mailer: sends the emails queued in public.commercial_outbox (migration 0058).
// Called by the database right after it queues an email, and every minute while anything is waiting.
// Callers must supply the shared secret in the x-mailer-secret header (project secret DEAL_MAILER_SECRET).
// Mail goes through Gmail (SMTP, port 465) with an app password kept as project secrets:
//   DEAL_MAILER_SECRET  shared secret required in the x-mailer-secret request header
//   GMAIL_USER          the Gmail address that sends
//   GMAIL_APP_PASSWORD  a Google app password for that address (never the real password)
// Until DEAL_MAILER_SECRET is set and matched, requests fail closed with HTTP 401.
// Until GMAIL_USER and GMAIL_APP_PASSWORD are set, nothing is claimed and the queue simply waits.
import { createClient } from 'jsr:@supabase/supabase-js@2';
import nodemailer from 'npm:nodemailer@6.9.16';

type OutboxRow = { id: string; to_email: string; subject: string; body: string };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

function timingSafeEqual(a: string, b: string): boolean {
  if (!a || !b) return false;
  const encoder = new TextEncoder();
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);
  const len = Math.max(aBytes.length, bBytes.length);
  let diff = aBytes.length ^ bBytes.length;
  for (let i = 0; i < len; i++) {
    diff |= (aBytes[i] ?? 0) ^ (bBytes[i] ?? 0);
  }
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  const expectedSecret = Deno.env.get('DEAL_MAILER_SECRET') || '';
  const providedSecret = req.headers.get('x-mailer-secret') || '';
  if (!timingSafeEqual(providedSecret, expectedSecret)) return json({ error: 'unauthorized' }, 401);

  const user = Deno.env.get('GMAIL_USER') || '';
  const pass = (Deno.env.get('GMAIL_APP_PASSWORD') || '').replace(/\s+/g, '');
  if (!user || !pass) return json({ sent: 0, waiting: 'mail credential not set' });

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });
  const { data: rows, error } = await db.rpc('commercial_outbox_claim', { p_limit: 20 });
  if (error) return json({ error: 'claim failed' }, 500);
  if (!rows?.length) return json({ sent: 0 });

  const fromName = Deno.env.get('MAIL_FROM_NAME') || 'Oilgate Commercial Deals';
  const transport = nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user, pass } });
  let sent = 0;
  for (const row of rows as OutboxRow[]) {
    try {
      await transport.sendMail({ from: { name: fromName, address: user }, to: row.to_email, subject: row.subject, text: row.body });
      await db.rpc('commercial_outbox_done', { p_id: row.id, p_error: null });
      sent += 1;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await db.rpc('commercial_outbox_done', { p_id: row.id, p_error: msg.slice(0, 300) });
    }
  }
  return json({ sent, tried: rows.length });
});
