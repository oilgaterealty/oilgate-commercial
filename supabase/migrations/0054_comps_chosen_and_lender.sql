-- 0054: Comps are wired to the owner's picks, and lenders get the Comps tab.
--   * The owner's picks are the deal's "chosen comps": every team member
--     (realtor, reviewer, lender) can read the owner's picks, never another
--     member's picks.
--   * Lenders can read the comp list and cap rate, and save their own picks,
--     the same as reviewers. Only the owner adds or removes comps.
begin;

drop policy if exists commercial_comps_team_read on public.commercial_comps;
create policy commercial_comps_team_read on public.commercial_comps
  for select to authenticated
  using (public.commercial_member_role(deal_id) in ('realtor','reviewer','lender'));

drop policy if exists commercial_comp_settings_team_read on public.commercial_comp_settings;
create policy commercial_comp_settings_team_read on public.commercial_comp_settings
  for select to authenticated
  using (public.commercial_member_role(deal_id) in ('realtor','reviewer','lender'));

drop policy if exists commercial_comp_picks_own_select on public.commercial_comp_picks;
create policy commercial_comp_picks_own_select on public.commercial_comp_picks
  for select to authenticated
  using (
    picker_uid = (select auth.uid())
    or public.commercial_member_role(deal_id) = 'owner'
    or (picker_role = 'owner' and public.commercial_member_role(deal_id) in ('realtor','reviewer','lender'))
  );

drop policy if exists commercial_comp_picks_own_insert on public.commercial_comp_picks;
create policy commercial_comp_picks_own_insert on public.commercial_comp_picks
  for insert to authenticated
  with check (
    picker_uid = (select auth.uid())
    and picker_role = public.commercial_member_role(deal_id)
    and public.commercial_member_role(deal_id) in ('owner','realtor','reviewer','lender')
    and exists (select 1 from public.commercial_comps c where c.id = comp_id and c.deal_id = commercial_comp_picks.deal_id)
  );

commit;
