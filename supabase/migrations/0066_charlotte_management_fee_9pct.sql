-- 0066 (owner, Dec 11 2026, decision card after Chris Long's advice): add a 9% property management fee
-- even though the owner self-manages, because refi lenders count one. Replaces the flat $100/mo help line.
-- Same pattern as 0064/0047: plan opex copy, model base (opex, value, valueSource) and every saved offer guide.
begin;
do $$
declare
  v_deal_id uuid;
  v_raw text;
  v_plan jsonb := '{}'::jsonb;
  v_opex jsonb := '{}'::jsonb;
  v_laundry jsonb := null;
  v_base jsonb := '{}'::jsonb;
  v_rent numeric := 1000;
  v_cap numeric := 9;
  v_total numeric := 145940;
  v_budgets jsonb;
  v_calc jsonb;
  v_noi numeric;
  v_val numeric;
  v_offer record;
  v_ss jsonb;
  v_guide jsonb;
begin
  select d.id into v_deal_id from public.commercial_deals d where d.slug = 'charlotte' limit 1;
  if v_deal_id is null then return; end if;

  select s.value into v_raw from public.commercial_settings s where s.key = 'deal_plan:charlotte' limit 1;
  if v_raw is not null and btrim(v_raw) <> '' then
    begin v_plan := v_raw::jsonb; exception when others then v_plan := '{}'::jsonb; end;
  end if;

  v_opex := (coalesce(v_plan->'opex', '{}'::jsonb) - 'mgmtFeePct') || jsonb_build_object(
    'mgmtHelpAnnual', 0,
    'mgmtHelpPct', 9,
    'sources', coalesce(v_plan->'opex'->'sources', '{}'::jsonb) || jsonb_build_object(
      'mgmtHelp', '9% of rent for property management, even while self-managing, because refi lenders count it (owner, Dec 11 2026)'
    )
  );
  v_plan := jsonb_set(v_plan, '{opex}', v_opex, true);

  insert into public.commercial_settings (key, value)
  values ('deal_plan:charlotte', v_plan::text)
  on conflict (key) do update set value = excluded.value;

  select coalesce(m.base, '{}'::jsonb) into v_base from public.commercial_models m where m.deal_id = v_deal_id limit 1;
  v_laundry := coalesce(
    case when jsonb_typeof(v_base->'laundry') = 'object' then v_base->'laundry' end,
    case when jsonb_typeof(v_plan->'laundry') = 'object' then v_plan->'laundry' end
  );
  v_rent := greatest(0, coalesce((v_base->>'rent')::numeric, 1000));
  v_cap := greatest(0.1, coalesce((v_base->>'valueCapRate')::numeric, 9));
  v_budgets := commercial_access_private.plan_step_budgets('charlotte');
  if v_budgets is not null and coalesce(v_budgets->>'total', '') ~ '^-?\d+(\.\d+)?$' then
    v_total := (v_budgets->>'total')::numeric;
  end if;

  v_calc := commercial_access_private.compute_opex_view(v_opex, 10, 10, 10 * v_rent, true, v_cap, v_laundry);
  v_noi := (v_calc->>'netYr')::numeric;
  v_val := round((v_calc->>'value')::numeric);

  v_base := (v_base - 'mgmtFeePct') || jsonb_build_object(
    'opex', v_opex,
    'value', v_val,
    'valueSource', 'Value by income from operating costs, water bill-back & laundry: ' || commercial_access_private.fmt_money(v_noi) || '/yr NOI / ' || v_cap || '% cap rate = ' || commercial_access_private.fmt_money(v_val) || '.'
  );

  update public.commercial_models
  set base = v_base, updated_at = now()
  where deal_id = v_deal_id;

  for v_offer in
    select id, seller_summary
    from public.commercial_offers
    where deal_id = v_deal_id and seller_summary is not null
  loop
    v_ss := v_offer.seller_summary;
    if jsonb_typeof(v_ss->'guide') = 'object' then
      v_guide := commercial_access_private.apply_opex_to_guide(v_ss->'guide', v_opex, v_plan, v_base, v_total);
      v_ss := jsonb_set(v_ss, '{guide}', v_guide, true);
      update public.commercial_offers set seller_summary = v_ss, updated_at = now() where id = v_offer.id;
    end if;
  end loop;
end
$$;

notify pgrst, 'reload schema';
commit;
