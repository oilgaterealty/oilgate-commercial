-- 0061: Push the owner's numbers to the deal's Google Sheet when they change (no timers).
-- Any insert, update or delete on a deal's model, offers, comps or plan setting posts once
-- per transaction to that deal's Apps Script web app, which pulls proforma-feed and rewrites
-- the sheet. The web app URL lives in a private table that the API cannot read.
create table if not exists commercial_access_private.sheet_sync_targets (
  slug text primary key,
  url text not null check (url like 'https://script.google.com/%'),
  updated_at timestamptz not null default now()
);
revoke all on commercial_access_private.sheet_sync_targets from public, anon, authenticated;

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

create or replace function commercial_access_private.sheet_sync_on_change()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare
  r record;
  v_slug text;
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  if tg_table_name = 'commercial_settings' then
    if r.key like 'deal_plan:%' then v_slug := substr(r.key, 11); end if;
  else
    select slug into v_slug from public.commercial_deals where id = r.deal_id;
  end if;
  perform commercial_access_private.ping_sheet_sync(v_slug);
  return null;
end $$;
revoke execute on function commercial_access_private.sheet_sync_on_change() from public, anon, authenticated;

drop trigger if exists sheet_sync_on_change on public.commercial_models;
create trigger sheet_sync_on_change after insert or update or delete on public.commercial_models
  for each row execute function commercial_access_private.sheet_sync_on_change();
drop trigger if exists sheet_sync_on_change on public.commercial_offers;
create trigger sheet_sync_on_change after insert or update or delete on public.commercial_offers
  for each row execute function commercial_access_private.sheet_sync_on_change();
drop trigger if exists sheet_sync_on_change on public.commercial_comps;
create trigger sheet_sync_on_change after insert or update or delete on public.commercial_comps
  for each row execute function commercial_access_private.sheet_sync_on_change();
drop trigger if exists sheet_sync_on_change on public.commercial_settings;
create trigger sheet_sync_on_change after insert or update or delete on public.commercial_settings
  for each row execute function commercial_access_private.sheet_sync_on_change();
