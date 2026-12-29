-- 0068: Require shared secrets for server-to-server deal-mailer and Google Sheet sync webhooks.
--
-- Rollout order (do not run this migration until the secrets are configured in all three places):
--   1. Set DEAL_MAILER_SECRET in Supabase Edge Function secrets and deploy deal-mailer.
--   2. Set SHEET_SYNC_SECRET in Google Apps Script Project Settings > Script Properties and deploy ProformaSync.gs.
--   3. Populate commercial_access_private.webhook_secrets ('deal_mailer_secret', and optionally 'sheet_sync_secret')
--      and/or commercial_access_private.sheet_sync_targets.secret before enabling traffic.
--
-- Fail-closed behavior: if a secret is unset in the database private store, queue_email / flush_outbox /
-- ping_sheet_sync skip the outbound net.http_post call (queued emails remain safely in public.commercial_outbox).

create table if not exists commercial_access_private.webhook_secrets (
  key text primary key,
  secret text not null check (length(btrim(secret)) >= 16),
  updated_at timestamptz not null default now()
);
revoke all on commercial_access_private.webhook_secrets from public, anon, authenticated;

alter table commercial_access_private.sheet_sync_targets
  add column if not exists secret text;

create or replace function commercial_access_private.webhook_secret(p_key text)
returns text
language sql
stable
security definer
set search_path to ''
as $$
  select nullif(btrim(s.secret), '')
  from commercial_access_private.webhook_secrets s
  where s.key = p_key
$$;
revoke execute on function commercial_access_private.webhook_secret(text) from public, anon, authenticated;

-- Update queue_email (from 0058) to attach x-mailer-secret header when configured.
create or replace function commercial_access_private.queue_email(
  p_deal uuid, p_to text, p_subject text, p_body text, p_dedupe text default null, p_window interval default null)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_to text := lower(btrim(coalesce(p_to, '')));
  v_secret text;
begin
  if v_to !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then return; end if;
  if p_dedupe is not null and p_window is not null and exists (
    select 1 from public.commercial_outbox o
    where o.dedupe_key = p_dedupe and o.to_email = v_to and o.created_at > now() - p_window
  ) then return; end if;
  insert into public.commercial_outbox (deal_id, to_email, subject, body, dedupe_key)
    values (p_deal, v_to, left(p_subject, 200), left(p_body, 6000), p_dedupe);
  -- Ask the mailer to send now when the shared secret is configured; the every-minute job retries anything left.
  v_secret := commercial_access_private.webhook_secret('deal_mailer_secret');
  if v_secret is not null then
    begin
      perform net.http_post(
        url := 'https://ylvgptemlfdjcnjmhgta.supabase.co/functions/v1/deal-mailer',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-mailer-secret', v_secret
        ),
        body := '{}'::jsonb
      );
    exception when others then null;
    end;
  end if;
end $$;
revoke execute on function commercial_access_private.queue_email(uuid, text, text, text, text, interval) from public, anon, authenticated;

-- Helper invoked by pg_cron so the shared secret is read at execution time rather than stored in cron.job.
create or replace function commercial_access_private.flush_outbox()
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_secret text;
begin
  if not exists (select 1 from public.commercial_outbox where sent_at is null and attempts < 5) then
    return;
  end if;
  v_secret := commercial_access_private.webhook_secret('deal_mailer_secret');
  if v_secret is null then
    return;
  end if;
  begin
    perform net.http_post(
      url := 'https://ylvgptemlfdjcnjmhgta.supabase.co/functions/v1/deal-mailer',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-mailer-secret', v_secret
      ),
      body := '{}'::jsonb
    );
  exception when others then null;
  end;
end $$;
revoke execute on function commercial_access_private.flush_outbox() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'commercial-outbox-flush';
    perform cron.schedule('commercial-outbox-flush', '* * * * *', $job$
      select commercial_access_private.flush_outbox()
    $job$);
  end if;
end $$;

-- Update ping_sheet_sync (from 0061) to attach the shared secret in the POST JSON payload.
create or replace function commercial_access_private.ping_sheet_sync(p_slug text)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_url text;
  v_secret text;
  v_done text := coalesce(current_setting('oilgate_sheet.pinged', true), '');
begin
  if p_slug is null or position('|' || p_slug || '|' in v_done) > 0 then return; end if;
  select t.url, nullif(btrim(t.secret), '')
    into v_url, v_secret
  from commercial_access_private.sheet_sync_targets t
  where t.slug = p_slug;
  if v_url is null then return; end if;
  if v_secret is null then
    v_secret := commercial_access_private.webhook_secret('sheet_sync_secret');
  end if;
  if v_secret is null then return; end if;
  perform set_config('oilgate_sheet.pinged', v_done || '|' || p_slug || '|', true);
  begin
    perform net.http_post(
      url := v_url,
      headers := jsonb_build_object('Content-Type', 'application/json'),
      body := jsonb_build_object('slug', p_slug, 'secret', v_secret),
      timeout_milliseconds := 60000
    );
  exception when others then null;
  end;
end $$;
revoke execute on function commercial_access_private.ping_sheet_sync(text) from public, anon, authenticated;
