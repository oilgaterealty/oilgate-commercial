-- 0060: one person, more than one view. The owner can give anyone extra views (extra_roles);
-- the person flips between them with a switch on their page. Same link, same sign-in.
-- Switching swaps the active role with the chosen extra one, so every existing access rule
-- keeps working off the single active role.
alter table public.commercial_members add column if not exists extra_roles text[] not null default '{}';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'commercial_members_extra_roles_check') then
    alter table public.commercial_members add constraint commercial_members_extra_roles_check
      check (extra_roles <@ array['realtor', 'reviewer', 'lender', 'viewer']::text[]);
  end if;
end $$;

create or replace function commercial_access_private.switch_role(p_deal uuid, p_role text)
returns text
language plpgsql
security definer
set search_path to ''
as $$
declare m public.commercial_members;
begin
  if auth.uid() is null then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into m from public.commercial_members
    where deal_id = p_deal and email = public.commercial_jwt_email() and status = 'active'
    for update;
  if not found or m.role in ('owner', 'seller') or p_role is null or not (p_role = any(m.extra_roles)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.commercial_members
    set role = p_role,
        extra_roles = array_append(array_remove(m.extra_roles, p_role), m.role),
        default_lens = case when p_role = 'lender' then coalesce(m.default_lens, 'bridge') else m.default_lens end,
        ntfy_topic = case when p_role in ('realtor', 'reviewer', 'lender')
          then coalesce(m.ntfy_topic, 'ogdeal-' || replace(gen_random_uuid()::text, '-', '')) else m.ntfy_topic end
    where id = m.id;
  return p_role;
end $$;
revoke execute on function commercial_access_private.switch_role(uuid, text) from public, anon, authenticated;

create or replace function public.commercial_switch_role(p_deal uuid, p_role text)
returns text language sql security definer set search_path to ''
as $$ select commercial_access_private.switch_role(p_deal, p_role) $$;
revoke execute on function public.commercial_switch_role(uuid, text) from public, anon;
grant execute on function public.commercial_switch_role(uuid, text) to authenticated;
