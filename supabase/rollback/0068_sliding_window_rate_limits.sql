-- Undo migration for 0068_sliding_window_rate_limits.sql.
-- Restores commercial_open_request_access_public to migration 0063 behavior and drops rate-limit objects.
-- Do not execute against live data without owner review.

begin;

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

drop function if exists public.oilgate_check_rate_limit(text, text, integer, integer);
drop table if exists public.oilgate_rate_limit_hits;

notify pgrst, 'reload schema';

commit;
