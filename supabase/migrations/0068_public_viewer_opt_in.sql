-- Public Viewer deal opt-in: add public_viewer_enabled boolean not null default false
-- to public.commercial_deals so unauthenticated public viewer RPCs
-- (commercial_open_viewer_public and commercial_open_request_access_public)
-- only serve deals explicitly opted in.
-- Additive and idempotent. Token-gated commercial_open_viewer(p_token) and
-- authenticated deal views are intentionally untouched.
begin;

alter table public.commercial_deals
  add column if not exists public_viewer_enabled boolean not null default false;

update public.commercial_deals
  set public_viewer_enabled = true
  where lower(slug) = 'charlotte';

create or replace function public.commercial_open_viewer_public(p_slug text default 'charlotte')
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  v_slug text := lower(btrim(coalesce(p_slug, 'charlotte')));
  v_deal public.commercial_deals;
begin
  if v_slug = '' then
    v_slug := 'charlotte';
  end if;

  select d.* into v_deal
    from public.commercial_deals d
    where lower(d.slug) = v_slug
      and d.status = 'active'
      and d.public_viewer_enabled = true
    limit 1;

  if not found then
    return null;
  end if;

  return jsonb_build_object(
    'deal', jsonb_build_object(
      'id', v_deal.id,
      'slug', v_deal.slug,
      'title', v_deal.title,
      'address', v_deal.address,
      'units', 10,
      'summary', coalesce(nullif(btrim(v_deal.seller_content ->> 'summary'), ''), '10-unit residential property.')
    ),
    'photos', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', u.id,
          'storage_path', u.storage_path,
          'note', u.note,
          'featured', u.featured,
          'share_public_viewer', u.share_public_viewer,
          'created_at', u.created_at
        )
        order by u.featured desc, u.created_at desc
      )
      from public.commercial_uploads u
      where u.deal_id = v_deal.id
        and u.kind = 'photo'
        and (u.featured = true or u.share_public_viewer = true)
    ), '[]'::jsonb),
    'walkthrough_photos', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', p.id,
          'unit_number', p.unit_number,
          'room', p.room,
          'storage_path', p.storage_path,
          'share_public_viewer', p.share_public_viewer,
          'created_at', p.created_at
        )
        order by p.created_at
      )
      from public.commercial_walkthrough_photos p
      where p.deal_id = v_deal.id
        and p.share_public_viewer = true
    ), '[]'::jsonb)
  );
end
$$;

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
      and d.public_viewer_enabled = true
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

revoke all on function public.commercial_open_viewer_public(text) from public;
revoke all on function public.commercial_open_request_access_public(text, text, text, text, text, text) from public;
grant execute on function public.commercial_open_viewer_public(text) to anon, authenticated;
grant execute on function public.commercial_open_request_access_public(text, text, text, text, text, text) to anon, authenticated;

notify pgrst, 'reload schema';
commit;
