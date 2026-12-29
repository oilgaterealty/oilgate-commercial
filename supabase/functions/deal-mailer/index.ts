// deal-mailer: sends the emails queued in public.commercial_outbox (migration 0058).
// Called by the database right after it queues an email, and every minute while anything is waiting.
// Anyone calling it can only make already-queued mail go out once, so it needs no sign-in.
// Mail goes through Gmail (SMTP, port 465) with an app password kept as project secrets:
//   GMAIL_USER          the Gmail address that sends
//   GMAIL_APP_PASSWORD  a Google app password for that address (never the real password)
// Until both are set, nothing is claimed and the queue simply waits.
import { createClient } from 'jsr:@supabase/supabase-js@2';
import nodemailer from 'npm:nodemailer@6.9.16';

type OutboxRow = { id: string; to_email: string; subject: string; body: string };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

function mapSmtpErrorCode(err: unknown): string {
  const code = typeof err === 'object' && err !== null && 'code' in err
    ? String((err as { code?: unknown }).code || '').toUpperCase()
    : '';
  if (code === 'EAUTH') return 'smtp_auth_failed';
  if (code === 'ETIMEDOUT' || code === 'ESOCKET') return 'smtp_timeout';
  if (code === 'ECONNECTION' || code === 'ECONNREFUSED' || code === 'ENOTFOUND') return 'smtp_connection_failed';
  if (code === 'EENVELOPE') return 'smtp_envelope_rejected';
  if (code === 'EMESSAGE') return 'smtp_message_rejected';
  return 'smtp_send_failed';
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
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
      await db.rpc('commercial_outbox_done', { p_id: row.id, p_error: mapSmtpErrorCode(e) });
    }
  }
  return json({ sent, tried: rows.length });
});
