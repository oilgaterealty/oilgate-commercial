-- 0064 (owner, Dec 7 2026, after the Nov 23 walkthrough review and investor feedback):
-- new Charlotte baseline. 18-month hold and bridge term with refi at month 18; taxes on the
-- 2026 county value; 7% stabilized vacancy; 8 weeks from rent-ready to a signed lease.
-- Water bill-back, rent and unit budgets are unchanged on purpose.
-- Same pattern as 0047: update deal_plan:charlotte (incl. its opex copy), commercial_models.base
-- (opex, value, valueSource), and every saved offer guide.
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
  v_tax_src text := 'Summit County 2026 reappraisal: appraised value $477,530 (was $410,000). 2025 net tax $13,334.20 on $410,000 = 3.252% of value, so about $15,530 on the new value, plus $209.61 in 2026 special assessments = $15,740/yr (owner, Dec 7 2026).';
begin
  select d.id into v_deal_id from public.commercial_deals d where d.slug = 'charlotte' limit 1;
  if v_deal_id is null then return; end if;

  select s.value into v_raw from public.commercial_settings s where s.key = 'deal_plan:charlotte' limit 1;
  if v_raw is not null and btrim(v_raw) <> '' then
    begin v_plan := v_raw::jsonb; exception when others then v_plan := '{}'::jsonb; end;
  end if;

  v_opex := coalesce(v_plan->'opex', '{}'::jsonb) || jsonb_build_object(
    'taxesAnnual', 15740,
    'vacancyPct', 7,
    'sources', coalesce(v_plan->'opex'->'sources', '{}'::jsonb) || jsonb_build_object(
      'taxes', '2026 county value $477,530 at the 2025 tax rate, plus special assessments (owner, Dec 7 2026)',
      'vacancy', '7% of rent (owner, Dec 7 2026: nearby 2-beds at $895-$1,000 sitting in winter)'
    )
  );
  v_plan := jsonb_set(v_plan, '{opex}', v_opex, true)
    || jsonb_build_object('refiMonth', 18, 'months', 24, 'leaseUpWeeks', 8)
    || jsonb_build_object('sources', coalesce(v_plan->'sources', '{}'::jsonb) || jsonb_build_object(
         'leaseUp', 'Eight weeks from rent-ready to a signed lease (owner, Dec 7 2026): about 1-2 leases a month across the staggered ready dates, for a winter start and a market with similar units sitting.'));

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

  v_base := v_base || jsonb_build_object(
    'opex', v_opex,
    'holdMonths', 18,
    'bridgeTermMonths', 18,
    'vacancyPct', 7,
    'taxes', 15740,
    'taxesSource', v_tax_src,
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
