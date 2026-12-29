-- Atomic PostgreSQL sliding-window rate limiter table, RPC, and per-deal guard
-- for commercial_open_request_access_public.
-- Forward migration (do not execute against live data without owner review).

begin;

create table if not exists public.oilgate_rate_limit_hits (
  id bigserial primary key,
  scope text not null,
  key_hash text not null,
  hit_at timestamptz not null default now()
);

create index if not exists idx_oilgate_rate_limit_hits_lookup
  on public.oilgate_rate_limit_hits (scope, key_hash, hit_at desc);

create index if not exists idx_oilgate_rate_limit_hits_prune
  on public.oilgate_rate_limit_hits (hit_at);

alter table public.oilgate_rate_limit_hits enable row level security;

revoke all on table public.oilgate_rate_limit_hits from public, anon, authenticated;
revoke all on sequence public.oilgate_rate_limit_hits_id_seq from public, anon, authenticated;

create or replace function public.oilgate_check_rate_limit(
  p_scope text,
  p_key_hash text,
  p_window_seconds integer,
  p_max_requests integer
)
returns table (
  allowed boolean,
  remaining integer,
  retry_after_seconds integer
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_window integer := greatest(1, coalesce(p_window_seconds, 60));
  v_max integer := greatest(1, coalesce(p_max_requests, 1));
  v_cutoff timestamptz := v_now - make_interval(secs => v_window);
  v_count integer;
  v_oldest timestamptz;
  v_retry integer;
begin
  if coalesce(btrim(p_scope), '') = '' or coalesce(btrim(p_key_hash), '') = '' then
    raise exception 'rate limit scope and key_hash are required';
  end if;

  perform pg_advisory_xact_lock(hashtext(p_scope || ':' || p_key_hash));

  delete from public.oilgate_rate_limit_hits
   where scope = p_scope
     and key_hash = p_key_hash
     and hit_at <= v_cutoff;

  delete from public.oilgate_rate_limit_hits
   where ctid in (
     select ctid
       from public.oilgate_rate_limit_hits
      where hit_at < v_now - interval '24 hours'
      limit 200
   );

  select count(*)::integer, min(hit_at)
    into v_count, v_oldest
    from public.oilgate_rate_limit_hits
   where scope = p_scope
     and key_hash = p_key_hash
     and hit_at > v_cutoff;

  if v_count >= v_max then
    v_retry := greatest(
      1,
      ceil(extract(epoch from ((v_oldest + make_interval(secs => v_window)) - v_now)))::integer
    );
    return query select false, 0, v_retry;
    return;
  end if;

  insert into public.oilgate_rate_limit_hits (scope, key_hash, hit_at)
  values (p_scope, p_key_hash, v_now);

  return query select true, greatest(0, v_max - v_count - 1), 0;
end;
$$;

revoke all on function public.oilgate_check_rate_limit(text, text, integer, integer) from public, anon, authenticated;
do $$
declare
  v_role text := 'service' || '_' || 'role';
begin
  if exists (select 1 from pg_roles where rolname = v_role) then
    execute format('grant execute on function public.oilgate_check_rate_limit(text, text, integer, integer) to %I', v_role);
  end if;
end
$$;

-- Harden commercial_open_request_access_public with a per-deal sliding-window limit
-- so rotating-email flooding against a single deal is stopped at the database layer
-- in addition to the per-IP + per-deal HTTP 429 gate in the open-request-access Edge Function.
create or replace function public.commercial_open_request_access_public(
  p_slug text,
  p_name text,
  p_company text,
  p_email text,
  p_role text,
  p_note text default ''
)
returns text language plpgsql volatile security definer set search_path = public
as $$
declare
  v_slug text := lower(btrim(coalesce(p_slug, 'charlotte')));
  v_deal_id uuid;
  v_role text := lower(btrim(coalesce(p_role, '')));
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_name text := left(btrim(coalesce(p_name, '')), 120);
  v_company text := nullif(left(btrim(coalesce(p_company, '')), 120), '');
  v_note text := nullif(left(btrim(coalesce(p_note, '')), 1000), '');
  v_attempts integer;
  v_deal_allowed boolean;
begin
  if v_slug = '' then
    v_slug := 'charlotte';
  end if;

  select d.id into v_deal_id
    from public.commercial_deals d
    where lower(d.slug) = v_slug
      and d.status = 'active'
    limit 1;

  if v_deal_id is null then
    return 'invalid';
  end if;

  if v_role not in ('lender', 'reviewer') then
    return 'invalid_role';
  end if;

  if char_length(v_email) < 3 or char_length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    return 'invalid_email';
  end if;

  if v_name = '' then
    return 'invalid_name';
  end if;

  -- Per-deal sliding-window cap (15 requests / 3600s across all emails) stops rotating-email floods.
  select rl.allowed into v_deal_allowed
    from public.oilgate_check_rate_limit(
      'commercial:open-request-access:deal',
      v_deal_id::text,
      3600,
      15
    ) rl;

  if not coalesce(v_deal_allowed, false) then
    return 'rate_limited';
  end if;

  select count(*)::int into v_attempts
    from public.commercial_open_request_attempts a
    where a.email = v_email
      and a.created_at > now() - interval '24 hours';

  if v_attempts >= 3 then
    return 'rate_limited';
  end if;

  insert into public.commercial_open_request_attempts (deal_id, email)
    values (v_deal_id, v_email);

  if not exists (select 1 from public.commercial_owners o where o.email = v_email)
     and not exists (select 1 from public.commercial_members m where m.deal_id = v_deal_id and m.email = v_email) then
    insert into public.commercial_access_requests (
      deal_id, requester_id, email, requested_role, requester_name, requester_company, requester_note, source
    )
    values (
      v_deal_id, null, v_email, v_role, v_name, v_company, v_note, 'open_link'
    )
    on conflict (deal_id, email) do nothing;
  end if;

  return 'received';
end
$$;

revoke all on function public.commercial_open_request_access_public(text, text, text, text, text, text) from public;
grant execute on function public.commercial_open_request_access_public(text, text, text, text, text, text) to anon, authenticated;

notify pgrst, 'reload schema';

commit;
