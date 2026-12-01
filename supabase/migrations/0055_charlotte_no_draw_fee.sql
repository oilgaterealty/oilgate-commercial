-- Owner (Dec 1 2026): our bridge ask carries no draw fee. Lenders can still propose one in Your Terms.
do $$
declare
  v_deal_id uuid;
begin
  select id into v_deal_id from public.commercial_deals where slug = 'charlotte' limit 1;
  if v_deal_id is null then
    return;
  end if;
  update public.commercial_models
     set base = coalesce(base, '{}'::jsonb) || jsonb_build_object('bridgeDrawFee', 0),
         updated_at = now()
   where deal_id = v_deal_id;
end $$;
