-- 0058: send members to their own page, and email alerts.
--
-- 1) commercial_my_team_site(): a signed-in realtor, reviewer, lender or viewer who lands on the owner's
--    address or the seller's page gets a button to their own page instead of a dead end. The team-site
--    address lives in commercial_settings ('team_site_url'), set outside the repo.
-- 2) Email alerts through an outbox (commercial_outbox). Rows are queued here and sent by the
--    deal-mailer edge function. Nothing is lost while the mail credential is not set yet.
--      - new access request      -> the owner
--      - request approved        -> the person approved, with the link to their page
--      - new Team Input entry    -> the owner (at most one email per person per 10 minutes)

-- ---------- 1) Where a member's page is ----------
create or replace function commercial_access_private.my_team_site()
returns text
language plpgsql
stable
security definer
set search_path to ''
as $$
declare v_url text;
begin
  if auth.uid() is null or nullif(public.commercial_jwt_email(), '') is null then return null; end if;
  if not exists (
    select 1 from public.commercial_members m
    where m.email = public.commercial_jwt_email() and m.status = 'active'
      and m.role in ('realtor', 'reviewer', 'lender', 'viewer', 'lead_guest')
  ) then return null; end if;
  select value into v_url from public.commercial_settings where key = 'team_site_url';
  if v_url is null or v_url !~ '^https://[a-z0-9.-]+/?$' then return null; end if;
  return regexp_replace(v_url, '/?$', '/');
end $$;

create or replace function public.commercial_my_team_site()
returns text language sql stable security definer set search_path to ''
as $$ select commercial_access_private.my_team_site() $$;
revoke execute on function commercial_access_private.my_team_site() from public, anon, authenticated;
revoke execute on function public.commercial_my_team_site() from public, anon;
grant execute on function public.commercial_my_team_site() to authenticated;

-- ---------- 2) Outbox ----------
create table if not exists public.commercial_outbox (
  id uuid primary key default gen_random_uuid(),
  deal_id uuid references public.commercial_deals(id) on delete cascade,
  to_email text not null check (to_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and length(to_email) <= 254),
  subject text not null check (length(subject) between 1 and 200),
  body text not null check (length(body) between 1 and 6000),
  dedupe_key text,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  sent_at timestamptz,
  attempts int not null default 0,
  last_error text
);
create index if not exists commercial_outbox_pending on public.commercial_outbox (created_at) where sent_at is null;
create index if not exists commercial_outbox_dedupe on public.commercial_outbox (dedupe_key, created_at);
alter table public.commercial_outbox enable row level security;
-- No policies: nobody reads or writes it from the browser.
revoke all on public.commercial_outbox from anon, authenticated;

-- Queue one email. Skips it when the same dedupe key was queued within p_window.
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
  -- Ask the mailer to send now; the every-minute job retries anything left.
  begin
    perform net.http_post(url := 'https://ifaepctdhlmmcpqvnfxp.supabase.co/functions/v1/deal-mailer', body := '{}'::jsonb);
  exception when others then null;
  end;
end $$;
revoke execute on function commercial_access_private.queue_email(uuid, text, text, text, text, interval) from public, anon, authenticated;

-- Owner addresses for alerts: 'owner_alert_email' setting when set, otherwise every owner.
create or replace function commercial_access_private.owner_emails()
returns setof text
language sql
stable
security definer
set search_path to ''
as $$
  select lower(btrim(x)) from public.commercial_settings s, regexp_split_to_table(s.value, '\s*,\s*') x
    where s.key = 'owner_alert_email' and btrim(x) <> ''
  union
  select lower(o.email) from public.commercial_owners o
    where o.email !~* '\.(invalid|test|example)$'
      and not exists (select 1 from public.commercial_settings s where s.key = 'owner_alert_email' and btrim(coalesce(s.value, '')) <> '')
$$;
revoke execute on function commercial_access_private.owner_emails() from public, anon, authenticated;

create or replace function commercial_access_private.page_link(p_deal uuid)
returns text
language sql
stable
security definer
set search_path to ''
as $$
  select regexp_replace(s.value, '/?$', '/') || '#/d/' || d.slug
  from public.commercial_settings s, public.commercial_deals d
  where s.key = 'team_site_url' and d.id = p_deal
$$;
revoke execute on function commercial_access_private.page_link(uuid) from public, anon, authenticated;

create or replace function commercial_access_private.deal_label(p_deal uuid)
returns text language sql stable security definer set search_path to ''
as $$ select coalesce(nullif(btrim(d.title), ''), nullif(btrim(d.address), ''), initcap(d.slug)) from public.commercial_deals d where d.id = p_deal $$;
revoke execute on function commercial_access_private.deal_label(uuid) from public, anon, authenticated;

-- Sender side (deal-mailer edge function only; browsers cannot call these): claim a batch, then mark each one.
create or replace function public.commercial_outbox_claim(p_limit int default 20)
returns setof public.commercial_outbox
language sql
security definer
set search_path to ''
as $$
  update public.commercial_outbox o
    set claimed_at = now(), attempts = o.attempts + 1
  where o.id in (
    select id from public.commercial_outbox
    where sent_at is null and attempts < 5
      and (claimed_at is null or claimed_at < now() - interval '5 minutes')
    order by created_at
    limit greatest(1, least(coalesce(p_limit, 20), 50))
    for update skip locked
  )
  returning o.*
$$;
create or replace function public.commercial_outbox_done(p_id uuid, p_error text default null)
returns void
language sql
security definer
set search_path to ''
as $$
  update public.commercial_outbox
    set sent_at = case when p_error is null then now() end,
        claimed_at = case when p_error is null then claimed_at end,
        last_error = left(p_error, 500)
  where id = p_id
$$;
revoke execute on function public.commercial_outbox_claim(int) from public, anon, authenticated;
revoke execute on function public.commercial_outbox_done(uuid, text) from public, anon, authenticated;

-- ---------- Alerts ----------
-- New access request: phone push (as before) and email to the owner.
create or replace function commercial_access_private.on_access_request()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $function$
declare t text; e text; v_who text; v_deal text;
begin
  select value into t from public.commercial_settings where key = 'owner_ntfy_topic';
  if t is not null then
    perform net.http_post(url := 'https://ntfy.sh', body := jsonb_build_object('topic', t, 'title', 'Charlotte: access request', 'message', new.email || ' asked for ' || replace(new.requested_role, '_', ' ') || ' access. Approve it on your owner page.'));
  end if;
  v_who := coalesce(nullif(btrim(new.requester_name), ''), new.email);
  v_deal := commercial_access_private.deal_label(new.deal_id);
  for e in select * from commercial_access_private.owner_emails() loop
    perform commercial_access_private.queue_email(
      new.deal_id, e,
      v_deal || ': ' || v_who || ' asked for access',
      v_who || ' (' || new.email || ') asked for ' || replace(coalesce(new.requested_role, 'viewer'), '_', ' ') || ' access to ' || v_deal || '.'
        || case when nullif(btrim(coalesce(new.requester_company, '')), '') is not null then E'\nCompany: ' || new.requester_company else '' end
        || case when nullif(btrim(coalesce(new.requester_note, '')), '') is not null then E'\nNote: ' || new.requester_note else '' end
        || E'\n\nApprove or deny it under Settings, People on your owner page.',
      'request:' || new.id, interval '1 day');
  end loop;
  return new;
end $function$;

-- Approved: email the person their link.
create or replace function commercial_access_private.on_access_decided()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare v_link text; v_deal text; v_role text;
begin
  if new.status <> 'approved' or old.status = 'approved' then return new; end if;
  v_link := commercial_access_private.page_link(new.deal_id);
  v_deal := commercial_access_private.deal_label(new.deal_id);
  v_role := replace(coalesce(new.approved_role, 'viewer'), '_', ' ');
  perform commercial_access_private.queue_email(
    new.deal_id, new.email,
    'You''re in: ' || v_deal,
    'You now have ' || v_role || ' access to ' || v_deal || '.'
      || case when v_link is not null then E'\n\nOpen your page: ' || v_link else '' end
      || E'\n\nSign in with Google using this email (' || new.email || ').'
      || case when new.approved_role in ('realtor', 'reviewer', 'lender') then E'\nAnything you save there (comps, numbers, terms, notes) goes straight to the buyer.' else '' end,
    'approved:' || new.id, interval '1 day');
  return new;
end $$;
revoke execute on function commercial_access_private.on_access_decided() from public, anon, authenticated;
drop trigger if exists commercial_access_request_decided on public.commercial_access_requests;
create trigger commercial_access_request_decided
  after update of status on public.commercial_access_requests
  for each row execute function commercial_access_private.on_access_decided();

-- New Team Input entry: email the owner (one per person per 10 minutes, so autosave never floods).
create or replace function commercial_access_private.on_submission_created()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare e text; v_who text; v_deal text; v_kind text;
begin
  v_who := coalesce(nullif(btrim(new.author_name), ''), new.author_email) || ' (' || new.author_role || ')';
  v_deal := commercial_access_private.deal_label(new.deal_id);
  v_kind := case new.kind when 'comp' then 'a comp' when 'offer' then 'proposed numbers' when 'terms' then 'lender terms' else 'a note' end;
  for e in select * from commercial_access_private.owner_emails() loop
    perform commercial_access_private.queue_email(
      new.deal_id, e,
      v_deal || ': ' || v_who || ' saved ' || v_kind,
      v_who || ' saved ' || v_kind || ' for you on ' || v_deal || '.'
        || case when nullif(btrim(coalesce(new.title, '')), '') is not null then E'\n' || new.title else '' end
        || case when nullif(btrim(coalesce(new.body, '')), '') is not null then E'\n\n' || left(new.body, 600) else '' end
        || E'\n\nSee it in Deal Room, Team Input on your owner page.',
      'input:' || new.deal_id || ':' || new.author_email, interval '10 minutes');
  end loop;
  return new;
end $$;
revoke execute on function commercial_access_private.on_submission_created() from public, anon, authenticated;
drop trigger if exists commercial_submission_created on public.commercial_submissions;
create trigger commercial_submission_created
  after insert on public.commercial_submissions
  for each row execute function commercial_access_private.on_submission_created();

-- Retry anything not sent yet, every minute, only when something is waiting.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'commercial-outbox-flush';
    perform cron.schedule('commercial-outbox-flush', '* * * * *', $job$
      select net.http_post(url := 'https://ifaepctdhlmmcpqvnfxp.supabase.co/functions/v1/deal-mailer', body := '{}'::jsonb)
      where exists (select 1 from public.commercial_outbox where sent_at is null and attempts < 5)
    $job$);
  end if;
end $$;
