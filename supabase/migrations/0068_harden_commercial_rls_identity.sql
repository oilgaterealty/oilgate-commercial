-- 0068: Harden commercial RLS identity checks, bind realtor pay attribution,
-- and enable Row Level Security on commercial_access_private.sheet_sync_targets.
begin;

-- 1. Require confirmed auth.users email matching auth.uid() and JWT email claim.
-- Aligns with commercial_access_private.verified_email() while returning '' (never NULL)
-- to preserve compatibility with existing RLS policies and role helpers.
create or replace function public.commercial_jwt_email() returns text
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (
      select lower(u.email)
      from auth.users as u
      where u.id = (select auth.uid())
        and u.email_confirmed_at is not null
        and u.email is not null
        and u.email <> ''
        and lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
    ),
    ''
  )
$$;

-- 2. Bind selected_by_email to the authenticated caller in realtor pay selection policies.
drop policy if exists realtor_pay_realtor_insert on public.commercial_realtor_pay_selections;
create policy realtor_pay_realtor_insert on public.commercial_realtor_pay_selections
  for insert to authenticated
  with check (
    public.commercial_member_role(deal_id) = 'realtor'
    and locked = false
    and locked_by_email is null
    and locked_at is null
    and selected_by_email = public.commercial_jwt_email()
    and public.commercial_jwt_email() <> ''
  );

drop policy if exists realtor_pay_realtor_update on public.commercial_realtor_pay_selections;
create policy realtor_pay_realtor_update on public.commercial_realtor_pay_selections
  for update to authenticated
  using (
    public.commercial_member_role(deal_id) = 'realtor'
    and locked = false
  )
  with check (
    public.commercial_member_role(deal_id) = 'realtor'
    and locked = false
    and locked_by_email is null
    and locked_at is null
    and selected_by_email = public.commercial_jwt_email()
    and public.commercial_jwt_email() <> ''
  );

-- 3. Enable Row Level Security on the private sheet sync target table while keeping
-- all privileges revoked from public, anon, and authenticated.
alter table commercial_access_private.sheet_sync_targets enable row level security;
revoke all on commercial_access_private.sheet_sync_targets from public, anon, authenticated;

commit;
