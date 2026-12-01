-- 0051: Master Single-Source Bridge 1A (10% IO, $800 draw fees), Realtor Acquisition A/B Selection,
--       and Guaranteed Populated Seller Financing (1B) Summary & RPC (2026-11-30).
begin;

-- 1. Extend commercial_realtor_pay_selections with acquisition_option under existing RLS & Owner lock.
alter table public.commercial_realtor_pay_selections
  add column if not exists acquisition_option text
    check (acquisition_option in ('option_a_refi', 'option_b_closing'));

-- 2. Private helper to synthesize a complete 6-tile + 11-row Seller Financing summary from live Master data
--    whenever a wrap offer row has missing or partial seller_summary fields.
create or replace function commercial_access_private.build_wrap_seller_summary(
  p_deal uuid,
  p_inputs jsonb,
  p_existing jsonb default null
)
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $function$
declare
  v_slug text;
  v_base jsonb := '{}'::jsonb;
  v_plan_raw text;
  v_plan jsonb := '{}'::jsonb;
  v_opex jsonb;
  v_laundry jsonb;
  v_budgets jsonb;
  v_laundry_items jsonb;
  v_paperwork_items jsonb;
  v_price numeric := 275000;
  v_rate numeric := 6.5;
  v_amort numeric := 25;
  v_reno_rate numeric := 8;
  v_closing numeric := 5500;
  v_bills_from_rent boolean := true;
  v_reno_from_seller boolean := true;
  v_total_repairs numeric := 145940;
  v_cont numeric := 20000;
  v_planned_repairs numeric := 125940;
  v_reno_amt numeric;
  v_rent numeric := 1000;
  v_wifi_add numeric := 30;
  v_cap numeric := 9;
  v_hold_months int := 12;
  v_note_pay numeric;
  v_reno_pay numeric;
  v_full_pay numeric;
  v_ledger jsonb;
  v_rem_prin numeric;
  v_def_total numeric;
  v_total_payoff numeric;
  v_full_opex jsonb;
  v_bills_mo numeric;
  v_table jsonb := '[]'::jsonb;
  v_covered_at int := null;
  v_u int;
  v_u_opex jsonb;
  v_u_rent_in numeric;
  v_u_bills numeric;
  v_u_after_bills numeric;
  v_u_note_paid numeric;
  v_u_waits numeric;
  v_u_bills_carried numeric;
  v_u_covered boolean;
  v_terms jsonb;
  v_steps jsonb;
  v_guide jsonb;
begin
  select d.slug into v_slug from public.commercial_deals d where d.id = p_deal;
  select coalesce(m.base, '{}'::jsonb) into v_base from public.commercial_models m where m.deal_id = p_deal limit 1;
  select s.value into v_plan_raw from public.commercial_settings s where s.key = 'deal_plan:' || btrim(coalesce(v_slug, '')) limit 1;
  if v_plan_raw is not null and btrim(v_plan_raw) <> '' then
    begin v_plan := v_plan_raw::jsonb; exception when others then v_plan := '{}'::jsonb; end;
  end if;

  v_budgets := commercial_access_private.plan_step_budgets(v_slug);
  v_laundry_items := commercial_access_private.plan_laundry_items(v_slug);
  v_paperwork_items := commercial_access_private.plan_paperwork_items(v_slug);
  v_opex := coalesce(commercial_access_private.canonical_opex(v_base, v_plan, p_existing->'guide'), commercial_access_private.plan_opex(v_slug), '{}'::jsonb) - 'upside';
  v_laundry := coalesce(
    case when jsonb_typeof(v_base->'laundry') = 'object' then v_base->'laundry' end,
    case when jsonb_typeof(v_plan->'laundry') = 'object' then v_plan->'laundry' end
  );

  v_price := coalesce(
    nullif((v_base->>'purchasePrice')::numeric, 0),
    nullif((v_base->>'ourOffer')::numeric, 0),
    nullif((p_inputs->>'note')::numeric, 0),
    nullif((p_inputs->>'price')::numeric, 0),
    275000
  );
  v_rate := greatest(0, coalesce((p_inputs->>'rate')::numeric, 6.5));
  v_amort := greatest(0, coalesce((p_inputs->>'amortYears')::numeric, 25));
  v_reno_rate := greatest(0, coalesce((p_inputs->>'renoRate')::numeric, 8));
  v_closing := greatest(0, coalesce((p_inputs->>'closing')::numeric, (v_base->>'bridgeClosing')::numeric, 5500));
  v_bills_from_rent := case when jsonb_typeof(p_inputs->'billsFromRent') = 'boolean' then (p_inputs->>'billsFromRent')::boolean else true end;
  v_reno_from_seller := case when jsonb_typeof(p_inputs->'renoFromSeller') = 'boolean' then (p_inputs->>'renoFromSeller')::boolean else true end;

  v_total_repairs := coalesce(nullif((v_budgets->>'total')::numeric, 0), nullif((v_base->>'rehab')::numeric, 0), 145940);
  v_cont := coalesce((v_budgets->>'contingency')::numeric, (v_plan->>'contingency')::numeric, (v_base->>'contingency')::numeric, 20000);
  v_planned_repairs := greatest(0, v_total_repairs - v_cont);
  v_reno_amt := case when v_reno_from_seller then v_planned_repairs + v_closing else 0 end;

  v_rent := greatest(0, coalesce((v_base->>'rent')::numeric, 1000));
  v_wifi_add := greatest(0, coalesce((v_opex->>'wifiRentAddPerUnit')::numeric, 0));
  v_cap := greatest(0.1, coalesce((v_base->>'valueCapRate')::numeric, (v_opex->>'capRate')::numeric, 9));
  v_hold_months := greatest(1, coalesce((v_base->>'holdMonths')::int, (v_plan->>'refiMonth')::int, 12));

  v_note_pay := case
    when v_amort > 0 and v_rate > 0 then commercial_access_private.pmt_monthly(v_rate, v_amort, v_price)
    when v_amort > 0 then v_price / (v_amort * 12.0)
    else (v_price * v_rate) / 100.0 / 12.0
  end;
  v_reno_pay := case when v_reno_from_seller then (v_reno_amt * v_reno_rate) / 100.0 / 12.0 else 0 end;
  v_full_pay := v_note_pay + v_reno_pay;

  v_full_opex := commercial_access_private.compute_opex_view(v_opex, 10, 10, 10 * v_rent, true, v_cap, v_laundry);
  v_bills_mo := round(coalesce((v_full_opex->>'costsMo')::numeric, 4872));

  v_ledger := commercial_access_private.seller_note_ledger_opex(
    v_price, v_rate, v_amort, v_reno_amt, v_reno_rate, v_bills_from_rent,
    v_rent, case when v_rent > 0 then v_rent + v_wifi_add else 0 end,
    v_opex, greatest(0, coalesce((v_base->>'emptyUnitUtilMo')::numeric, 0)),
    v_plan, v_hold_months, v_laundry
  );
  v_rem_prin := coalesce((v_ledger->>'remainingPrincipal')::numeric, v_price);
  v_def_total := coalesce((v_ledger->>'total')::numeric, 0);
  v_total_payoff := round(v_rem_prin + v_def_total + v_reno_amt);

  for v_u in 0..10 loop
    v_u_opex := commercial_access_private.compute_opex_view(v_opex, 10, v_u, v_u * v_rent, v_u > 0, v_cap, v_laundry);
    v_u_rent_in := coalesce((v_u_opex->>'rentMo')::numeric, 0)
                 + coalesce((v_u_opex->>'waterBillBackMo')::numeric, 0)
                 + coalesce((v_u_opex->>'laundryNetMo')::numeric, 0);
    v_u_bills := coalesce((v_u_opex->>'costsMo')::numeric, v_bills_mo);
    if v_bills_from_rent then
      v_u_bills_carried := greatest(0, v_u_bills - v_u_rent_in);
      v_u_after_bills := greatest(0, v_u_rent_in - v_u_bills);
    else
      v_u_bills_carried := 0;
      v_u_after_bills := v_u_rent_in;
    end if;
    v_u_note_paid := least(v_full_pay, v_u_after_bills);
    v_u_waits := greatest(0, v_full_pay - v_u_note_paid);
    v_u_covered := (v_u_bills_carried <= 0.5 and v_u_waits <= 0.5);
    if v_u_covered and v_covered_at is null then
      v_covered_at := v_u;
    end if;
    v_table := v_table || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'units', v_u,
      'rentIn', round(v_u_rent_in),
      'note', round(v_u_note_paid),
      'noteWaits', case when round(v_u_waits) > 0 then round(v_u_waits) end,
      'bills', case when v_bills_from_rent then round(v_u_bills_carried) else round(v_u_bills) end,
      'billsLines', jsonb_build_array(
        'Building operating bills: ' || commercial_access_private.fmt_money(v_u_bills) || '/mo',
        'Paid from rent: ' || commercial_access_private.fmt_money(least(v_u_rent_in, v_u_bills)) || '/mo',
        case when round(v_u_bills_carried) > 0
          then 'Added to your payoff: ' || commercial_access_private.fmt_money(v_u_bills_carried) || '/mo'
          else 'All bills paid from rent'
        end
      ),
      'covered', v_u_covered
    )));
  end loop;

  v_terms := jsonb_build_array(
    jsonb_build_object(
      'label', 'Purchase note',
      'value', commercial_access_private.fmt_money(v_price) || ' · ' || v_rate || '% ? ' || round(v_amort) || '-year schedule',
      'overlay', jsonb_build_array(
        'Seller financing. You deed the building to the buyer at closing.',
        'Purchase note: ' || v_rate || '% a year, ' || round(v_amort) || '-year schedule (' || commercial_access_private.fmt_money(v_note_pay) || '/mo).',
        'Paid from rent as units are rented, then paid back in full.'
      )
    ),
    jsonb_build_object(
      'label', 'Renovation note',
      'value', commercial_access_private.fmt_money(v_reno_amt),
      'overlay', jsonb_build_array(
        'Planned repairs & permits: ' || commercial_access_private.fmt_money(v_planned_repairs),
        'Closing costs rolled into note: ' || commercial_access_private.fmt_money(v_closing),
        'Contingency (' || commercial_access_private.fmt_money(v_cont) || ', bringing total repair budget to ' || commercial_access_private.fmt_money(v_total_repairs) || '): only added if actually used.',
        'Second seller note funding the work and closing costs. Paid from rent as units fill, then paid back in full.'
      )
    ),
    jsonb_build_object(
      'label', 'Rate',
      'value', 'Purchase ' || v_rate || '% · Renovation ' || v_reno_rate || '%',
      'overlay', jsonb_build_array(
        'Purchase note: ' || v_rate || '% a year (' || commercial_access_private.fmt_money(v_note_pay) || '/mo).',
        'Renovation note: ' || v_reno_rate || '% a year (' || commercial_access_private.fmt_money(v_reno_pay) || '/mo).'
      )
    ),
    jsonb_build_object(
      'label', 'Your monthly payment',
      'value', commercial_access_private.fmt_money(v_full_pay) || '/mo when all 10 are rented',
      'overlay', jsonb_build_array(
        case when v_covered_at is not null then 'Covers your full payment once ' || v_covered_at || ' units are rented.' else 'Payments start as units are rented and grow with each unit.' end,
        'Purchase note: ' || commercial_access_private.fmt_money(v_note_pay) || '/mo',
        'Renovation note: ' || commercial_access_private.fmt_money(v_reno_pay) || '/mo',
        'Combined payment when all 10 are rented: ' || commercial_access_private.fmt_money(v_full_pay) || '/mo.'
      )
    ),
    jsonb_build_object(
      'label', 'Building bills paid first',
      'value', commercial_access_private.fmt_money(v_bills_mo) || '/mo',
      'overlay', jsonb_build_array(
        'Total building operating bills: ' || commercial_access_private.fmt_money(v_bills_mo) || '/mo.',
        'Rent pays these building operating bills before your monthly payment. Any unpaid part while units fill is added to what you are paid back at the end.'
      )
    ),
    jsonb_build_object(
      'label', 'Paid back in full',
      'value', commercial_access_private.fmt_money(v_total_payoff),
      'overlay', jsonb_build_array(
        'Purchase note remaining balance: ' || commercial_access_private.fmt_money(v_rem_prin),
        'Renovation note: ' || commercial_access_private.fmt_money(v_reno_amt),
        case when round(v_def_total) > 0 then 'Unpaid bills & payments while units fill: ' || commercial_access_private.fmt_money(v_def_total) else 'All bills & payments covered' end,
        'Total paid back when all 10 units are rented: ' || commercial_access_private.fmt_money(v_total_payoff) || ', on top of your monthly payments from rent.'
      )
    )
  );

  v_steps := case
    when jsonb_typeof(p_existing->'steps') = 'array' and jsonb_array_length(p_existing->'steps') > 0 then p_existing->'steps'
    else jsonb_build_array(
      jsonb_build_object('title', 'Seller financing', 'detail', 'At closing you deed the building to the buyer. Your purchase note is ' || commercial_access_private.fmt_money(v_price) || '. The buyer takes over the leasing and the repairs.', 'overlay', '[]'::jsonb),
      jsonb_build_object('title', 'Repairs', 'detail', 'You fund the repairs with a second seller note, ' || commercial_access_private.fmt_money(v_reno_amt) || ', at ' || v_reno_rate || '% a year (' || commercial_access_private.fmt_money(v_cont) || ' contingency only added if used). The buyer manages all work.', 'overlay', '[]'::jsonb),
      jsonb_build_object('title', 'Paid as units are rented', 'detail', 'Your payments start as units are rented and grow with each one. Rent pays building operating bills first (' || commercial_access_private.fmt_money(v_bills_mo) || '/mo full), then you (' || commercial_access_private.fmt_money(v_full_pay) || '/mo full). Any unpaid part while units fill is added to your payoff.', 'overlay', '[]'::jsonb),
      jsonb_build_object('title', 'Paid back in full', 'detail', 'You are paid back in full, ' || commercial_access_private.fmt_money(v_total_payoff) || ', on top of your monthly payments from rent.', 'overlay', '[]'::jsonb)
    )
  end;

  v_guide := case when jsonb_typeof(p_existing->'guide') = 'object' then p_existing->'guide' else null end;

  return jsonb_strip_nulls(jsonb_build_object(
    'version', coalesce(p_existing->'version', to_jsonb(1)),
    'locked', coalesce(p_existing->'locked', to_jsonb(false)),
    'cleanBuyoutPrice', v_price,
    'billsFromRent', v_bills_from_rent,
    'renoFromSeller', v_reno_from_seller,
    'title', coalesce(nullif(btrim(coalesce(p_existing->>'title', '')), ''), 'Seller financing'),
    'intro', coalesce(
      nullif(btrim(coalesce(p_existing->>'intro', '')), ''),
      'Seller financing with two seller notes: the purchase note and a renovation note for the repairs. Rent pays the building bills first, then both notes. Any unpaid part while units fill is added to your payoff.'
    ),
    'sellerCoveredAt', coalesce(v_covered_at, (p_existing->>'sellerCoveredAt')::int),
    'refiLine', 'Your monthly payments grow as units are rented to ' || commercial_access_private.fmt_money(v_full_pay) || '/mo when all 10 are rented, then you are paid back in full: ' || commercial_access_private.fmt_money(v_total_payoff) || '.',
    'terms', case
      when jsonb_typeof(p_existing->'terms') = 'array' and jsonb_array_length(p_existing->'terms') >= 6 then p_existing->'terms'
      else v_terms
    end,
    'steps', v_steps,
    'stepBudgets', coalesce(v_budgets, p_existing->'stepBudgets'),
    'laundryItems', case when jsonb_typeof(v_laundry_items) = 'array' and jsonb_array_length(v_laundry_items) > 0 then v_laundry_items else p_existing->'laundryItems' end,
    'paperworkItems', case when jsonb_typeof(v_paperwork_items) = 'array' and jsonb_array_length(v_paperwork_items) > 0 then v_paperwork_items else p_existing->'paperworkItems' end,
    'sellerTable', case
      when jsonb_typeof(p_existing->'sellerTable') = 'array' and jsonb_array_length(p_existing->'sellerTable') >= 10 then p_existing->'sellerTable'
      else v_table
    end,
    'guide', v_guide
  ));
end
$function$;

revoke all on function commercial_access_private.build_wrap_seller_summary(uuid, jsonb, jsonb) from public, anon, authenticated;

-- 3. Harden get_seller_offer so Seller Financing is ALWAYS 100% populated (never blank or missing terms/table).
create or replace function commercial_access_private.get_seller_offer(p_deal uuid)
 returns table(id uuid, name text, structure text, seller_summary jsonb, updated_at timestamp with time zone)
 language plpgsql
 stable security definer
 set search_path = ''
as $function$
declare
  r text := public.commercial_member_role(p_deal);
  v_slug text;
  v_budgets jsonb;
  v_laundry_items jsonb;
  v_paperwork_items jsonb;
  v_clean_price numeric;
  v_row record;
  v_summary jsonb;
begin
  if r is null or r not in ('seller', 'realtor', 'owner') then
    return;
  end if;
  select d.slug into v_slug from public.commercial_deals d where d.id = p_deal;
  v_budgets := commercial_access_private.plan_step_budgets(v_slug);
  v_laundry_items := commercial_access_private.plan_laundry_items(v_slug);
  v_paperwork_items := commercial_access_private.plan_paperwork_items(v_slug);
  select coalesce(
    nullif((m.base->>'purchasePrice')::numeric, 0),
    nullif((m.base->>'ourOffer')::numeric, 0),
    275000
  )
  into v_clean_price
  from public.commercial_models m
  where m.deal_id = p_deal
  limit 1;
  v_clean_price := coalesce(v_clean_price, 275000);

  select o.id, o.name, o.structure, o.inputs, o.seller_summary, o.updated_at
    into v_row
    from public.commercial_offers o
   where o.deal_id = p_deal
   order by (o.structure = 'wrap') desc, (o.seller_summary ? 'sellerTable') desc, o.is_lead desc, o.sort asc, o.updated_at desc
   limit 1;

  if v_row.id is null then
    return;
  end if;

  v_summary := v_row.seller_summary;
  if v_row.structure = 'wrap' and (
    v_summary is null
    or jsonb_typeof(v_summary->'terms') <> 'array'
    or jsonb_array_length(v_summary->'terms') = 0
    or jsonb_typeof(v_summary->'sellerTable') <> 'array'
    or jsonb_array_length(v_summary->'sellerTable') = 0
  ) then
    v_summary := commercial_access_private.build_wrap_seller_summary(p_deal, coalesce(v_row.inputs, '{}'::jsonb), v_summary);
  end if;

  return query
    select v_row.id, v_row.name, v_row.structure,
      case when v_summary is null then null else
        jsonb_strip_nulls(jsonb_build_object(
          'version', v_summary->'version',
          'cleanBuyoutPrice', v_clean_price,
          'locked', v_summary->'locked',
          'title', v_summary->'title',
          'intro', v_summary->'intro',
          'billsFromRent', case when jsonb_typeof(v_summary->'billsFromRent') = 'boolean' then v_summary->'billsFromRent' end,
          'renoFromSeller', case when jsonb_typeof(v_summary->'renoFromSeller') = 'boolean' then v_summary->'renoFromSeller' end,
          'sellerCoveredAt', v_summary->'sellerCoveredAt',
          'refiLine', v_summary->'refiLine',
          'terms', v_summary->'terms',
          'steps', v_summary->'steps',
          'stepBudgets', coalesce(v_budgets, v_summary->'stepBudgets'),
          'laundryItems', case
            when jsonb_typeof(v_laundry_items) = 'array' and jsonb_array_length(v_laundry_items) > 0 then v_laundry_items
            else v_summary->'laundryItems'
          end,
          'paperworkItems', case
            when jsonb_typeof(v_paperwork_items) = 'array' and jsonb_array_length(v_paperwork_items) > 0 then v_paperwork_items
            else v_summary->'paperworkItems'
          end,
          'sellerTable', (
            select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('units', t->'units', 'rentIn', t->'rentIn', 'note', t->'note', 'noteWaits', t->'noteWaits', 'bills', t->'bills', 'billsLines', t->'billsLines', 'covered', t->'covered')) order by ord)
            from jsonb_array_elements(case when jsonb_typeof(v_summary->'sellerTable') = 'array' then v_summary->'sellerTable' else '[]'::jsonb end) with ordinality as x(t, ord)
          )
        ))
      end,
      v_row.updated_at;
end
$function$;

revoke all on function commercial_access_private.get_seller_offer(uuid) from public, anon, authenticated;

-- 4. Stamp live Charlotte Master Bridge 1A fields, 1A offer inputs (10% IO, $800 draw fees), and 1B Seller Financing summary.
do $$
declare
  v_deal_id uuid;
  v_base jsonb := '{}'::jsonb;
  v_price numeric := 275000;
  v_budgets jsonb;
  v_total_repairs numeric := 145940;
  v_cont numeric := 20000;
  v_hold_months int := 12;
  v_seller_id uuid;
  v_seller_inputs jsonb;
  v_seller_ss jsonb;
  v_bridge_id uuid;
  v_bridge_inputs jsonb;
  v_bridge_ss jsonb;
  v_guide jsonb;
  v_bridge_obj jsonb;
begin
  select id into v_deal_id from public.commercial_deals where slug = 'charlotte' limit 1;
  if v_deal_id is null then
    return;
  end if;

  select coalesce(m.base, '{}'::jsonb) into v_base from public.commercial_models m where m.deal_id = v_deal_id limit 1;
  v_price := coalesce(
    nullif((v_base->>'purchasePrice')::numeric, 0),
    nullif((v_base->>'ourOffer')::numeric, 0),
    275000
  );
  v_budgets := commercial_access_private.plan_step_budgets('charlotte');
  v_total_repairs := coalesce(nullif((v_budgets->>'total')::numeric, 0), nullif((v_base->>'rehab')::numeric, 0), 145940);
  v_cont := coalesce((v_budgets->>'contingency')::numeric, (v_base->>'contingency')::numeric, 20000);
  v_hold_months := greatest(1, coalesce((v_base->>'holdMonths')::int, (v_base->>'bridgeTermMonths')::int, 12));

  -- Stamp Master Bridge 1A fields & April 2026 tracking start without touching Private pool or live OpEx/Refi.
  v_base := v_base || jsonb_build_object(
    'purchasePrice', v_price,
    'ourOffer', v_price,
    'rehab', v_total_repairs,
    'contingency', v_cont,
    'trackingSince', coalesce(nullif(btrim(coalesce(v_base->>'trackingSince', '')), ''), '2026-04-01'),
    'bridgeRate', case
      when coalesce((v_base->>'bridgeRate')::numeric, 0) in (0, 7.5) then 10
      else (v_base->>'bridgeRate')::numeric
    end,
    'bridgePointsPct', coalesce(nullif((v_base->>'bridgePointsPct')::numeric, 0), 1),
    'bridgeProcessing', coalesce(nullif((v_base->>'bridgeProcessing')::numeric, 0), 1295),
    'bridgeClosing', coalesce(nullif((v_base->>'bridgeClosing')::numeric, 0), 5500),
    'bridgeDeferredMonths', coalesce((v_base->>'bridgeDeferredMonths')::int, 2),
    'bridgeDrawFee', coalesce(nullif((v_base->>'bridgeDrawFee')::numeric, 0), 200),
    'bridgeDrawCount', coalesce(nullif((v_base->>'bridgeDrawCount')::int, 0), 4),
    'bridgeLtcPct', coalesce(nullif((v_base->>'bridgeLtcPct')::numeric, 0), 100),
    'bridgeRehabMode', coalesce(nullif(btrim(coalesce(v_base->>'bridgeRehabMode', '')), ''), 'draws_non_dutch')
  );

  update public.commercial_models
     set base = v_base,
         updated_at = now()
   where deal_id = v_deal_id;

  v_bridge_obj := jsonb_build_object(
    'purchase', v_price,
    'repairs', v_total_repairs,
    'closing', (v_base->>'bridgeClosing')::numeric,
    'processing', (v_base->>'bridgeProcessing')::numeric,
    'pointsPct', (v_base->>'bridgePointsPct')::numeric,
    'ratePct', (v_base->>'bridgeRate')::numeric,
    'deferredMonths', (v_base->>'bridgeDeferredMonths')::int,
    'drawFee', (v_base->>'bridgeDrawFee')::numeric,
    'drawCount', (v_base->>'bridgeDrawCount')::int,
    'ltcPct', (v_base->>'bridgeLtcPct')::numeric,
    'rehabMode', v_base->>'bridgeRehabMode',
    'termMonths', v_hold_months
  );

  select id, coalesce(inputs, '{}'::jsonb), seller_summary
    into v_seller_id, v_seller_inputs, v_seller_ss
    from public.commercial_offers
   where deal_id = v_deal_id and structure = 'wrap'
   order by sort asc, updated_at desc, id asc
   limit 1;

  select id, coalesce(inputs, '{}'::jsonb), seller_summary
    into v_bridge_id, v_bridge_inputs, v_bridge_ss
    from public.commercial_offers
   where deal_id = v_deal_id
     and id <> coalesce(v_seller_id, '00000000-0000-0000-0000-000000000000'::uuid)
   order by is_lead desc, (name ~* '(bridge|lender)') desc, sort asc, updated_at desc, id asc
   limit 1;

  v_guide := coalesce(
    case when jsonb_typeof(v_seller_ss->'guide') = 'object' then v_seller_ss->'guide' end,
    case when jsonb_typeof(v_bridge_ss->'guide') = 'object' then v_bridge_ss->'guide' end
  );
  if v_guide is not null then
    v_guide := jsonb_set(v_guide, '{bridge}', coalesce(v_guide->'bridge', '{}'::jsonb) || v_bridge_obj, true);
  end if;

  if v_seller_id is not null then
    v_seller_inputs := v_seller_inputs || jsonb_build_object(
      'note', v_price,
      'price', v_price,
      'rate', coalesce(nullif((v_seller_inputs->>'rate')::numeric, 0), 6.5),
      'amortYears', coalesce(nullif((v_seller_inputs->>'amortYears')::numeric, 0), 25),
      'renoRate', coalesce(nullif((v_seller_inputs->>'renoRate')::numeric, 0), 8),
      'closing', coalesce(nullif((v_seller_inputs->>'closing')::numeric, 0), 5500),
      'billsFromRent', case when jsonb_typeof(v_seller_inputs->'billsFromRent') = 'boolean' then (v_seller_inputs->>'billsFromRent')::boolean else true end,
      'renoFromSeller', case when jsonb_typeof(v_seller_inputs->'renoFromSeller') = 'boolean' then (v_seller_inputs->>'renoFromSeller')::boolean else true end
    );
    if v_guide is not null then
      v_seller_ss := coalesce(v_seller_ss, '{}'::jsonb) || jsonb_build_object('guide', v_guide);
    end if;
    v_seller_ss := commercial_access_private.build_wrap_seller_summary(v_deal_id, v_seller_inputs, v_seller_ss);

    update public.commercial_offers
       set name = '1B: Seller financing',
           sort = 2,
           is_lead = false,
           share_realtor = false,
           share_reviewer = false,
           share_lender = false,
           inputs = v_seller_inputs,
           seller_summary = v_seller_ss,
           updated_at = now()
     where id = v_seller_id;
  end if;

  if v_bridge_id is not null then
    v_bridge_inputs := v_bridge_inputs || jsonb_build_object(
      'price', v_price,
      'rate', (v_base->>'bridgeRate')::numeric,
      'pointsPct', (v_base->>'bridgePointsPct')::numeric,
      'processing', (v_base->>'bridgeProcessing')::numeric,
      'closing', (v_base->>'bridgeClosing')::numeric,
      'deferredMonths', (v_base->>'bridgeDeferredMonths')::int,
      'drawFee', (v_base->>'bridgeDrawFee')::numeric,
      'drawCount', (v_base->>'bridgeDrawCount')::int,
      'ltcPct', (v_base->>'bridgeLtcPct')::numeric,
      'rehabMode', v_base->>'bridgeRehabMode'
    );
    v_bridge_ss := coalesce(v_bridge_ss, '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object(
      'cleanBuyoutPrice', v_price,
      'title', 'Clean Buyout',
      'steps', coalesce(v_seller_ss->'steps', v_bridge_ss->'steps'),
      'stepBudgets', coalesce(v_budgets, v_seller_ss->'stepBudgets', v_bridge_ss->'stepBudgets'),
      'guide', v_guide
    ));

    update public.commercial_offers
       set name = '1A: Bridge (lender) loan',
           sort = 1,
           is_lead = true,
           share_realtor = true,
           share_reviewer = true,
           share_lender = true,
           inputs = v_bridge_inputs,
           seller_summary = v_bridge_ss,
           updated_at = now()
     where id = v_bridge_id;
  end if;
end $$;

notify pgrst, 'reload schema';
commit;
