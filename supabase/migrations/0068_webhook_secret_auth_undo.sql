-- 0068 undo: Revert webhook shared-secret authentication for deal-mailer and Google Sheet sync.
-- Run manually only if rolling back 0068_webhook_secret_auth.sql (never auto-applied).

-- Restore queue_email to migration 0058 behavior.
create or replace function commercial_access_private.queue_email(
  p_deal uuid, p_to text, p_subject text, p_body text, p_dedupe text default null, p_window interval default null)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare v_to text := lower(btrim(coalesce(p_to, '')));
begin
  if v_to !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then return; end if;
  if p_dedupe is not null and p_window is not null and exists (
    select 1 from public.commercial_outbox o
    where o.dedupe_key = p_dedupe and o.to_email = v_to and o.created_at > now() - p_window
  ) then return; end if;
  insert into public.commercial_outbox (deal_id, to_email, subject, body, dedupe_key)
    values (p_deal, v_to, left(p_subject, 200), left(p_body, 6000), p_dedupe);
  begin
    perform net.http_post(url := 'https://ylvgptemlfdjcnjmhgta.supabase.co/functions/v1/deal-mailer', body := '{}'::jsonb);
  exception when others then null;
  end;
end $$;
revoke execute on function commercial_access_private.queue_email(uuid, text, text, text, text, interval) from public, anon, authenticated;

-- Restore commercial-outbox-flush pg_cron job to migration 0058 behavior.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'commercial-outbox-flush';
    perform cron.schedule('commercial-outbox-flush', '* * * * *', $job$
      select net.http_post(url := 'https://ylvgptemlfdjcnjmhgta.supabase.co/functions/v1/deal-mailer', body := '{}'::jsonb)
      where exists (select 1 from public.commercial_outbox where sent_at is null and attempts < 5)
    $job$);
  end if;
end $$;

-- Restore ping_sheet_sync to migration 0061 behavior.
create or replace function commercial_access_private.ping_sheet_sync(p_slug text)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_url text;
  v_done text := coalesce(current_setting('oilgate_sheet.pinged', true), '');
begin
  if p_slug is null or position('|' || p_slug || '|' in v_done) > 0 then return; end if;
  select url into v_url from commercial_access_private.sheet_sync_targets where slug = p_slug;
  if v_url is null then return; end if;
  perform set_config('oilgate_sheet.pinged', v_done || '|' || p_slug || '|', true);
  begin
    perform net.http_post(url := v_url, body := jsonb_build_object('slug', p_slug), timeout_milliseconds := 60000);
  exception when others then null;
  end;
end $$;
revoke execute on function commercial_access_private.ping_sheet_sync(text) from public, anon, authenticated;

drop function if exists commercial_access_private.flush_outbox();
drop function if exists commercial_access_private.webhook_secret(text);

alter table commercial_access_private.sheet_sync_targets
  drop column if exists secret;

drop table if exists commercial_access_private.webhook_secrets;
