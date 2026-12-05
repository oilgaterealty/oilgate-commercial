-- Owner can invite by name only (no email): a single-use link that the first person to open it claims.
-- The name typed by the owner becomes the member's display name. Signed-in people can set their own name.

create or replace function public.commercial_create_role_link(p_deal uuid, p_role text, p_label text default ''::text, p_recipient_email text default null::text, p_expires_days integer default 14)
 returns text
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  tok text;
  v_email text := nullif(lower(btrim(coalesce(p_recipient_email, ''))), '');
  v_label text := left(btrim(coalesce(p_label, '')), 80);
begin
  if not public.commercial_is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_role not in ('realtor','seller','lender','reviewer','viewer','lead_guest') then raise exception 'bad role' using errcode = '22023'; end if;
  if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'bad email' using errcode = '22023'; end if;
  if v_email is null and v_label = '' then raise exception 'name or email required' using errcode = '22023'; end if;
  if p_expires_days is null or p_expires_days < 1 or p_expires_days > 90 then raise exception 'bad expiration' using errcode = '22023'; end if;
  if not exists (select 1 from commercial_deals where id = p_deal) then raise exception 'no deal'; end if;
  tok := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into commercial_role_links (deal_id, role, label, recipient_email, token_hash, expires_at, max_uses)
    values (p_deal, p_role, v_label, v_email, encode(sha256(convert_to(tok, 'UTF8')), 'hex'), now() + make_interval(days => p_expires_days), 1);
  return tok;
end $function$;

create or replace function public.commercial_redeem_role_link(p_token text)
 returns text
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  l commercial_role_links;
  me text := commercial_access_private.verified_email();
  m commercial_members;
  s text;
  v_name text;
begin
  if me is null or me = '' then raise exception 'sign in first' using errcode = '42501'; end if;
  if p_token is null or p_token !~ '^[a-f0-9]{64}$' then raise exception 'link not valid'; end if;
  select * into l from commercial_role_links
    where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
    for update;
  if not found then raise exception 'link not valid'; end if;
  if l.revoked_at is not null then raise exception 'link revoked'; end if;
  if l.expires_at <= now() then raise exception 'link expired'; end if;
  if l.recipient_email is not null and l.recipient_email <> me then
    raise exception 'wrong recipient' using errcode = '42501';
  end if;
  select slug into s from commercial_deals where id = l.deal_id;
  if public.commercial_is_owner() then return s; end if;
  select left(btrim(coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name', '')), 120)
    into v_name from auth.users u where u.id = auth.uid();
  v_name := coalesce(nullif(btrim(coalesce(l.label, '')), ''), nullif(v_name, ''), '');
  select * into m from commercial_members where deal_id = l.deal_id and email = me;
  if found then
    if m.status <> 'active' then raise exception 'access removed'; end if;
    if coalesce(btrim(m.display_name), '') = '' and v_name <> '' then
      update commercial_members set display_name = v_name where id = m.id;
    end if;
    if m.link_id is not null and m.link_id <> l.id and m.role = l.role
       and exists (select 1 from commercial_role_links prev where prev.id = m.link_id and (prev.revoked_at is not null or prev.expires_at <= now())) then
      if l.uses >= l.max_uses then raise exception 'link already used'; end if;
      update commercial_members set link_id = l.id where id = m.id;
      update commercial_role_links set uses = uses + 1 where id = l.id;
    end if;
    return s;
  end if;
  if l.uses >= l.max_uses then raise exception 'link already used'; end if;
  insert into commercial_members (deal_id, email, role, display_name, ntfy_topic, status, link_id)
    values (
      l.deal_id, me, l.role, v_name,
      case when l.role in ('realtor', 'reviewer', 'lender') then 'ogdeal-' || replace(gen_random_uuid()::text, '-', '') end,
      'active', l.id
    );
  update commercial_role_links set uses = uses + 1 where id = l.id;
  return s;
end $function$;

-- A signed-in person fills in their name; it shows on their member rows that have no name yet.
create or replace function public.commercial_set_my_name(p_name text)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  me text := commercial_access_private.verified_email();
  v text := left(btrim(coalesce(p_name, '')), 120);
begin
  if me is null or me = '' then raise exception 'sign in first' using errcode = '42501'; end if;
  if v = '' then raise exception 'name required' using errcode = '22023'; end if;
  update commercial_members set display_name = v where email = me and coalesce(btrim(display_name), '') = '';
end $function$;

revoke all on function public.commercial_create_role_link(uuid, text, text, text, integer) from public, anon;
revoke all on function public.commercial_redeem_role_link(text) from public, anon;
revoke all on function public.commercial_set_my_name(text) from public, anon;
grant execute on function public.commercial_create_role_link(uuid, text, text, text, integer) to authenticated;
grant execute on function public.commercial_redeem_role_link(text) to authenticated;
grant execute on function public.commercial_set_my_name(text) to authenticated;
