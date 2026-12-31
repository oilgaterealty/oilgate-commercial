-- Rollback for 0068_harden_commercial_rls_identity.sql (manual use only; never auto-applied).
-- Reverses sheet_sync_targets RLS enablement, realtor pay selection policy binding,
-- and commercial_jwt_email() email_confirmed_at verification.
begin;

-- 1. Revert RLS enablement on commercial_access_private.sheet_sync_targets while keeping privileges revoked.
alter table commercial_access_private.sheet_sync_targets disable row level security;
revoke all on commercial_access_private.sheet_sync_targets from public, anon, authenticated;

-- 2. Restore 0049_charlotte_realtor_pay_selection.sql realtor insert and update policies.
drop policy if exists realtor_pay_realtor_insert on public.commercial_realtor_pay_selections;
create policy realtor_pay_realtor_insert on public.commercial_realtor_pay_selections
  for insert to authenticated
  with check (
    public.commercial_member_role(deal_id) = 'realtor'
    and locked = false
    and locked_by_email is null
    and locked_at is null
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
  );

-- 3. Restore 0001_commercial.sql definition of public.commercial_jwt_email().
create or replace function public.commercial_jwt_email() returns text
language sql stable set search_path = ''
as $$ select lower(coalesce(auth.jwt() ->> 'email', '')) $$;

commit;
