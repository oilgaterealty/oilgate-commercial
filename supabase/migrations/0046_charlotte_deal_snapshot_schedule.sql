-- 0046: Populate public-safe holdSchedule and refi.month on Charlotte lead guide
-- so Reviewer, Realtor, and Lender recompute exact hold-month (6-18) draw interest
-- and seller-note balances without touching Seller isolation or owner-only deal_plan.
begin;

do $$
declare
  v_deal_id uuid;
  v_plan_raw text;
  v_plan jsonb := '{}'::jsonb;
  v_refi_month int := 12;
  v_lease_up_weeks numeric := 4;
  v_rehab_start_week numeric := 0;
  v_weeks_per_month numeric := 52.0 / 12.0;
  v_rented_per_month jsonb := '[]'::jsonb;
  v_draws jsonb := '[]'::jsonb;
  v_draw_arr numeric[] := array_fill(0::numeric, array[18]);
  v_work_budget numeric := 0;
  v_m int;
  v_cnt int;
  v_u jsonb;
  v_c jsonb;
  v_cost numeric;
  v_start numeric;
  v_end numeric;
  v_m_start int;
  v_m_end int;
  v_tot_w numeric;
  v_w_in_m numeric;
  v_idx int;
  v_offer record;
  v_ss jsonb;
  v_guide jsonb;
  v_base jsonb;
begin
  select id into v_deal_id
  from public.commercial_deals
  where slug = 'charlotte'
  limit 1;

  if v_deal_id is null then
    return;
  end if;

  select s.value into v_plan_raw
  from public.commercial_settings s
  where s.key = 'deal_plan:charlotte'
  limit 1;

  if v_plan_raw is null or btrim(v_plan_raw) = '' then
    return;
  end if;

  begin
    v_plan := v_plan_raw::jsonb;
  exception when others then
    return;
  end;

  v_refi_month := greatest(6, least(18, coalesce((v_plan->>'refiMonth')::int, 12)));
  v_lease_up_weeks := greatest(0, coalesce((v_plan->>'leaseUpWeeks')::numeric, 4));
  v_rehab_start_week := greatest(0, coalesce((v_plan->>'rehabStartWeek')::numeric, 0));

  for v_m in 1..18 loop
    v_cnt := 0;
    if jsonb_typeof(v_plan->'units') = 'array' then
      for v_u in select value from jsonb_array_elements(v_plan->'units') loop
        v_idx := case
          when coalesce((v_u->>'occupied')::boolean, false) then 1
          else floor(greatest(0, coalesce((v_u->>'ready')::numeric, 0) + v_lease_up_weeks) / v_weeks_per_month)::int + 2
        end;
        if v_idx <= v_m then
          v_cnt := v_cnt + 1;
        end if;
      end loop;
    end if;
    v_rented_per_month := v_rented_per_month || to_jsonb(v_cnt);
  end loop;

  if jsonb_typeof(v_plan->'costs') = 'array' then
    for v_c in select value from jsonb_array_elements(v_plan->'costs') loop
      v_cost := greatest(0, coalesce((v_c->>'cost')::numeric, 0));
      if v_cost <= 0 then
        continue;
      end if;
      v_start := greatest(0, coalesce((v_c->>'start')::numeric, 0));
      v_end := greatest(v_start, coalesce((v_c->>'end')::numeric, v_start));
      if v_end <= v_start then
        v_idx := greatest(1, least(18, floor(v_start / v_weeks_per_month)::int + 1));
        v_draw_arr[v_idx] := v_draw_arr[v_idx] + v_cost;
      else
        v_tot_w := v_end - v_start;
        v_m_start := floor(v_start / v_weeks_per_month)::int + 1;
        v_m_end := floor(greatest(v_start, v_end - 1e-9) / v_weeks_per_month)::int + 1;
        for v_m in v_m_start..v_m_end loop
          v_w_in_m := greatest(0, least(v_end, v_m * v_weeks_per_month) - greatest(v_start, (v_m - 1) * v_weeks_per_month));
          if v_w_in_m > 0 then
            v_idx := greatest(1, least(18, v_m));
            v_draw_arr[v_idx] := v_draw_arr[v_idx] + v_cost * (v_w_in_m / v_tot_w);
          end if;
        end loop;
      end if;
      v_work_budget := v_work_budget + v_cost;
    end loop;
  end if;

  if jsonb_typeof(v_plan->'units') = 'array' then
    for v_u in select value from jsonb_array_elements(v_plan->'units') loop
      v_cost := greatest(0, coalesce((v_u->>'rehab')::numeric, 0));
      if v_cost <= 0 then
        continue;
      end if;
      v_start := least(v_rehab_start_week, greatest(0, coalesce((v_u->>'ready')::numeric, 0)));
      v_end := greatest(v_start, coalesce((v_u->>'ready')::numeric, 0));
      if v_end <= v_start then
        v_idx := greatest(1, least(18, floor(v_start / v_weeks_per_month)::int + 1));
        v_draw_arr[v_idx] := v_draw_arr[v_idx] + v_cost;
      else
        v_tot_w := v_end - v_start;
        v_m_start := floor(v_start / v_weeks_per_month)::int + 1;
        v_m_end := floor(greatest(v_start, v_end - 1e-9) / v_weeks_per_month)::int + 1;
        for v_m in v_m_start..v_m_end loop
          v_w_in_m := greatest(0, least(v_end, v_m * v_weeks_per_month) - greatest(v_start, (v_m - 1) * v_weeks_per_month));
          if v_w_in_m > 0 then
            v_idx := greatest(1, least(18, v_m));
            v_draw_arr[v_idx] := v_draw_arr[v_idx] + v_cost * (v_w_in_m / v_tot_w);
          end if;
        end loop;
      end if;
      v_work_budget := v_work_budget + v_cost;
    end loop;
  end if;

  for v_m in 1..18 loop
    v_draws := v_draws || to_jsonb(v_draw_arr[v_m]);
  end loop;

  for v_offer in
    select id, seller_summary
    from public.commercial_offers
    where deal_id = v_deal_id
      and is_lead = true
      and seller_summary is not null
  loop
    v_ss := v_offer.seller_summary;
    v_guide := coalesce(v_ss->'guide', '{}'::jsonb);
    if jsonb_typeof(v_guide) = 'object' then
      v_guide := jsonb_set(v_guide, '{holdSchedule}', jsonb_build_object(
        'rentedPerMonth', v_rented_per_month,
        'monthlyWorkDraws', v_draws,
        'workBudget', v_work_budget,
        'defaultHoldMonths', v_refi_month
      ), true);
      if jsonb_typeof(v_guide->'refi') = 'object' then
        v_guide := jsonb_set(v_guide, '{refi,month}', to_jsonb(v_refi_month), true);
      end if;
      if jsonb_typeof(v_guide->'bridge') = 'object' then
        v_guide := jsonb_set(v_guide, '{bridge,termMonths}', to_jsonb(v_refi_month), true);
      end if;
      v_ss := jsonb_set(v_ss, '{guide}', v_guide, true);
      update public.commercial_offers
         set seller_summary = v_ss,
             updated_at = now()
       where id = v_offer.id;
    end if;
  end loop;

  select base into v_base
  from public.commercial_models
  where deal_id = v_deal_id
  limit 1;

  if v_base is not null and not (v_base ? 'holdMonths') then
    update public.commercial_models
       set base = coalesce(base, '{}'::jsonb) || jsonb_build_object(
         'holdMonths', v_refi_month,
         'bridgeTermMonths', coalesce((base->>'bridgeTermMonths')::int, v_refi_month)
       ),
           updated_at = now()
     where deal_id = v_deal_id;
  end if;
end $$;

notify pgrst, 'reload schema';
commit;
