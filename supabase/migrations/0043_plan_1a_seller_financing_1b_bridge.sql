-- Swap stored Charlotte offer labels and order to match Owner decision (2026-11-28):
--   Plan 1A = Seller financing (sort = 1, is_lead = true)
--   Plan 1B = Bridge (lender) loan (sort = 2, is_lead = false)
-- Preserves all numeric inputs, terms, seller_summary, commercial_models, and deal_plan settings untouched.
begin;

do $$
declare
  v_deal_id uuid;
  v_seller_id uuid;
  v_bridge_id uuid;
begin
  select id into v_deal_id
  from public.commercial_deals
  where slug = 'charlotte'
  limit 1;

  if v_deal_id is null then
    return;
  end if;

  select id into v_seller_id
  from public.commercial_offers
  where deal_id = v_deal_id
    and structure = 'wrap'
  order by is_lead desc, sort asc, updated_at desc, id asc
  limit 1;

  if v_seller_id is not null then
    update public.commercial_offers
       set is_lead = false,
           updated_at = now()
     where deal_id = v_deal_id
       and id <> v_seller_id
       and is_lead = true;

    update public.commercial_offers
       set name = '1A: Seller financing',
           sort = 1,
           is_lead = true,
           updated_at = now()
     where id = v_seller_id;
  end if;

  select id into v_bridge_id
  from public.commercial_offers
  where deal_id = v_deal_id
    and id <> coalesce(v_seller_id, '00000000-0000-0000-0000-000000000000'::uuid)
    and (
      name ~* '(bridge|lender|plan[[:space:]]+1a|^1a([:[:space:]—–-]|$))'
      or structure = 'cash'
    )
  order by (name ~* '(bridge|lender)') desc, sort asc, updated_at desc, id asc
  limit 1;

  if v_bridge_id is not null then
    update public.commercial_offers
       set name = case
             when name ~* '(bridge|lender)' then '1B: Bridge (lender) loan'
             when name ~* '^plan[[:space:]]+1a([^a-z0-9]|$)' then regexp_replace(name, '^plan[[:space:]]+1a', 'Plan 1B', 'i')
             when name ~* '^option[[:space:]]+1a([^a-z0-9]|$)' then regexp_replace(name, '^option[[:space:]]+1a', 'Option 1B', 'i')
             when name ~* '^1a([^a-z0-9]|$)' then regexp_replace(name, '^1a', '1B', 'i')
             else name
           end,
           sort = 2,
           is_lead = false,
           updated_at = now()
     where id = v_bridge_id;
  end if;

  with ranked as (
    select id, (2 + row_number() over (order by sort asc, id asc))::int as next_sort
    from public.commercial_offers
    where deal_id = v_deal_id
      and id <> coalesce(v_seller_id, '00000000-0000-0000-0000-000000000000'::uuid)
      and id <> coalesce(v_bridge_id, '00000000-0000-0000-0000-000000000000'::uuid)
  )
  update public.commercial_offers o
     set sort = r.next_sort,
         updated_at = now()
    from ranked r
   where o.id = r.id
     and o.sort is distinct from r.next_sort;
end $$;

notify pgrst, 'reload schema';
commit;
