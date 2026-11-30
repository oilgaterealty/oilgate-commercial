create table public.commercial_realtor_pay_selections (
  deal_id uuid primary key references public.commercial_deals(id) on delete cascade,
  lease_up_option text check (lease_up_option in ('option_1_bonus', 'option_2_split')),
  selected_by_email text,
  selected_by_name text,
  selected_at timestamptz,
  locked boolean not null default false,
  locked_by_email text,
  locked_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.commercial_realtor_pay_selections enable row level security;
create policy realtor_pay_select on public.commercial_realtor_pay_selections for select to authenticated
using (public.commercial_is_owner() or public.commercial_member_role(deal_id) in ('owner', 'realtor'));
create policy realtor_pay_realtor_insert on public.commercial_realtor_pay_selections for insert to authenticated
with check (public.commercial_member_role(deal_id) = 'realtor' and locked = false and locked_by_email is null and locked_at is null);
create policy realtor_pay_realtor_update on public.commercial_realtor_pay_selections for update to authenticated
using (public.commercial_member_role(deal_id) = 'realtor' and locked = false)
with check (public.commercial_member_role(deal_id) = 'realtor' and locked = false and locked_by_email is null and locked_at is null);
create policy realtor_pay_owner_all on public.commercial_realtor_pay_selections for all to authenticated
using (public.commercial_is_owner() or public.commercial_member_role(deal_id) = 'owner')
with check (public.commercial_is_owner() or public.commercial_member_role(deal_id) = 'owner');
revoke all on public.commercial_realtor_pay_selections from anon, authenticated;
grant select, insert, update on public.commercial_realtor_pay_selections to authenticated;
