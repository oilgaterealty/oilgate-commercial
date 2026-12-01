-- Unify Charlotte onto Owner Master Page (2026-11-30):
--   1. Plan 1A = Bridge (lender) loan (sort = 1, is_lead = true, shared with realtor/reviewer/lender)
--   2. Plan 1B = Seller financing (sort = 2, is_lead = false, hidden from realtor/reviewer/lender; preserved for Owner & Seller toggle)
--   3. Sync commercial_models.base ourOffer <-> purchasePrice so Owner Master Page drives all views
--   4. Allow realtor role in get_lead_guide so Realtor cash-out at refi ($149,179) matches Owner & Reviewer to the dollar
--   5. Inject live cleanBuyoutPrice from commercial_models.base into get_seller_offer while preserving Seller Financing schedule
begin;

create or replace function commercial_access_private.get_lead_guide(p_deal uuid)
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $function$
declare
  r text := public.commercial_member_role(p_deal);
  g jsonb;
  v_slug text;
  v_budgets jsonb;
  v_laundry_items jsonb;
  v_opex jsonb;
  v_plan_raw text;
  v_plan jsonb := '{}'::jsonb;
  v_base jsonb := '{}'::jsonb;
  v_total numeric := 0;
  v_cont numeric;
  v_rehab_sub numeric;
  v_units_amt numeric;
  v_bldg_amt numeric := 0;
  v_laundry_amt numeric := 0;
  v_setup_amt numeric;
  v_heading text;
  v_one_line text;
  v_lines jsonb;
  v_heading_overlay jsonb;
  v_cs jsonb;
  v_item jsonb;
  v_idx int := 0;
  v_l_label text;
  v_l_cost numeric;
  v_l_src text;
  v_unit_items jsonb := '[]'::jsonb;
  v_bldg_items jsonb := '[]'::jsonb;
  v_setup_items jsonb := '[]'::jsonb;
  v_parts text[] := '{}';
begin
  if r is null or r not in ('owner','lender','reviewer','realtor') then return null; end if;
  if r <> 'owner' and not exists (
    select 1 from public.commercial_offers lo
    where lo.deal_id = p_deal
      and lo.is_lead = true
      and (
        (r = 'reviewer' and lo.share_reviewer)
        or (r = 'lender' and lo.share_lender)
        or (r = 'realtor' and lo.share_realtor)
      )
  ) then
    return null;
  end if;
  select o.seller_summary->'guide' into g
    from public.commercial_offers o
   where o.deal_id = p_deal
     and jsonb_typeof(o.seller_summary->'guide') = 'object'
   order by (o.structure = 'wrap') desc, o.is_lead desc, o.sort asc, o.updated_at desc
   limit 1;
  if g is null then return null; end if;

  select d.slug into v_slug from public.commercial_deals d where d.id = p_deal;
  select s.value into v_plan_raw from public.commercial_settings s where s.key = 'deal_plan:' || btrim(v_slug) limit 1;
  begin
    if v_plan_raw is not null and btrim(v_plan_raw) <> '' then
      v_plan := v_plan_raw::jsonb;
    end if;
  exception when others then
    v_plan := '{}'::jsonb;
  end;

  v_budgets := commercial_access_private.plan_step_budgets(v_slug);
  v_laundry_items := commercial_access_private.plan_laundry_items(v_slug);

  if v_budgets is not null and coalesce(v_budgets->>'total', '') ~ '^-?\d+(\.\d+)?$' then
    v_total := (v_budgets->>'total')::numeric;
    if v_total > 0 then
      v_cont := coalesce((v_budgets->>'contingency')::numeric, 0);
      v_rehab_sub := greatest(0, v_total - v_cont);
      v_units_amt := coalesce((v_budgets->>'units')::numeric, 0);
      v_laundry_amt := coalesce((v_budgets->>'laundry')::numeric, 0);

      if jsonb_typeof(v_plan->'units') = 'array' then
        for v_item in select value from jsonb_array_elements(v_plan->'units') loop
          if coalesce((v_item->>'rehab')::numeric, 0) > 0 then
            v_unit_items := v_unit_items || jsonb_build_array(jsonb_build_object(
              'key', 'unit-' || coalesce(v_item->>'id', ''),
              'label', 'Unit ' || coalesce(v_item->>'id', ''),
              'amount', (v_item->>'rehab')::numeric,
              'overlay', jsonb_build_array('Unit ' || coalesce(v_item->>'id', '') || ': ' || commercial_access_private.fmt_money((v_item->>'rehab')::numeric))
            ));
          end if;
        end loop;
      end if;

      if jsonb_typeof(v_plan->'costs') = 'array' then
        v_idx := 0;
        for v_item in select value from jsonb_array_elements(v_plan->'costs') loop
          v_l_cost := greatest(0, coalesce((v_item->>'cost')::numeric, 0));
          if v_l_cost <= 0 then
            continue;
          end if;
          v_l_label := coalesce(v_item->>'label', '');
          v_l_src := nullif(btrim(coalesce(v_item->>'source', '')), '');
          if lower(coalesce(v_item->>'group', '')) = 'systems' then
            v_bldg_amt := v_bldg_amt + v_l_cost;
            v_bldg_items := v_bldg_items || jsonb_build_array(jsonb_build_object(
              'key', 'sys-' || v_idx,
              'label', v_l_label,
              'amount', v_l_cost,
              'overlay', case when v_l_src is not null
                then jsonb_build_array(v_l_src, v_l_label || ': ' || commercial_access_private.fmt_money(v_l_cost))
                else jsonb_build_array(v_l_label || ': ' || commercial_access_private.fmt_money(v_l_cost))
              end
            ));
          elsif lower(coalesce(v_item->>'group', '')) <> 'laundry' and v_l_label !~* '(laundry|washer|dryer)' then
            v_setup_items := v_setup_items || jsonb_build_array(jsonb_build_object(
              'key', 'setup-' || v_idx,
              'label', v_l_label,
              'amount', v_l_cost,
              'overlay', case when v_l_src is not null
                then jsonb_build_array(v_l_src, v_l_label || ': ' || commercial_access_private.fmt_money(v_l_cost))
                else jsonb_build_array(v_l_label || ': ' || commercial_access_private.fmt_money(v_l_cost))
              end
            ));
          end if;
          v_idx := v_idx + 1;
        end loop;
      else
        v_bldg_amt := coalesce((v_budgets->>'building')::numeric, 0);
      end if;
      v_setup_amt := greatest(0, v_rehab_sub - v_units_amt - v_bldg_amt - v_laundry_amt);
      v_heading := 'Repair budget ' || commercial_access_private.fmt_money(v_total);

      v_lines := '[]'::jsonb;
      v_heading_overlay := '[]'::jsonb;
      if v_units_amt > 0 then
        v_lines := v_lines || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
          'key', 'units',
          'label', 'Units ' || commercial_access_private.fmt_money(v_units_amt),
          'title', 'Units',
          'amount', v_units_amt,
          'detail', '',
          'overlay', jsonb_build_array('Total units: ' || commercial_access_private.fmt_money(v_units_amt) || '.'),
          'items', case when jsonb_array_length(v_unit_items) > 0 then v_unit_items end
        )));
        v_heading_overlay := v_heading_overlay || jsonb_build_array('Units: ' || commercial_access_private.fmt_money(v_units_amt));
        v_parts := array_append(v_parts, 'Units ' || commercial_access_private.fmt_money(v_units_amt));
      end if;
      if v_bldg_amt > 0 then
        v_lines := v_lines || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
          'key', 'building',
          'label', 'Building ' || commercial_access_private.fmt_money(v_bldg_amt),
          'title', 'Building',
          'amount', v_bldg_amt,
          'detail', '',
          'overlay', jsonb_build_array('Total building: ' || commercial_access_private.fmt_money(v_bldg_amt) || '.'),
          'items', case when jsonb_array_length(v_bldg_items) > 0 then v_bldg_items end
        )));
        v_heading_overlay := v_heading_overlay || jsonb_build_array('Building: ' || commercial_access_private.fmt_money(v_bldg_amt));
        v_parts := array_append(v_parts, 'Building ' || commercial_access_private.fmt_money(v_bldg_amt));
      end if;
      if v_setup_amt > 0 then
        v_lines := v_lines || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
          'key', 'setup',
          'label', 'Setup ' || commercial_access_private.fmt_money(v_setup_amt),
          'title', 'Setup',
          'amount', v_setup_amt,
          'detail', '',
          'overlay', jsonb_build_array('Total setup: ' || commercial_access_private.fmt_money(v_setup_amt) || '.'),
          'items', case when jsonb_array_length(v_setup_items) > 0 then v_setup_items end
        )));
        v_heading_overlay := v_heading_overlay || jsonb_build_array('Setup: ' || commercial_access_private.fmt_money(v_setup_amt));
        v_parts := array_append(v_parts, 'Setup ' || commercial_access_private.fmt_money(v_setup_amt));
      end if;
      if v_laundry_amt > 0 then
        v_heading_overlay := v_heading_overlay || jsonb_build_array('Laundry: ' || commercial_access_private.fmt_money(v_laundry_amt));
      end if;
      if jsonb_typeof(v_laundry_items) = 'array' and jsonb_array_length(v_laundry_items) > 0 then
        v_idx := 0;
        for v_item in select value from jsonb_array_elements(v_laundry_items) loop
          v_l_label := coalesce(v_item->>'label', '');
          v_l_cost := greatest(0, coalesce((v_item->>'cost')::numeric, 0));
          v_l_src := nullif(btrim(coalesce(v_item->>'source', '')), '');
          v_lines := v_lines || jsonb_build_array(jsonb_build_object(
            'key', 'laundry-' || v_idx,
            'label', v_l_label || ' — ' || commercial_access_private.fmt_money(v_l_cost),
            'title', v_l_label,
            'amount', v_l_cost,
            'detail', '',
            'overlay', case when v_l_src is not null
              then jsonb_build_array(v_l_src, v_l_label || ': ' || commercial_access_private.fmt_money(v_l_cost))
              else jsonb_build_array(v_l_label || ': ' || commercial_access_private.fmt_money(v_l_cost))
            end
          ));
          v_parts := array_append(v_parts, v_l_label || ' — ' || commercial_access_private.fmt_money(v_l_cost));
          v_idx := v_idx + 1;
        end loop;
      end if;
      if v_cont > 0 then
        v_lines := v_lines || jsonb_build_array(jsonb_build_object('key', 'contingency', 'label', 'Contingency ' || commercial_access_private.fmt_money(v_cont), 'detail', '', 'overlay', jsonb_build_array('Repair contingency: ' || commercial_access_private.fmt_money(v_cont) || '.')));
        v_heading_overlay := v_heading_overlay || jsonb_build_array('Rehab subtotal: ' || commercial_access_private.fmt_money(v_rehab_sub), 'Contingency: ' || commercial_access_private.fmt_money(v_cont), 'Total with contingency: ' || commercial_access_private.fmt_money(v_total) || '.');
        v_parts := array_append(v_parts, 'Contingency ' || commercial_access_private.fmt_money(v_cont));
      else
        v_heading_overlay := v_heading_overlay || jsonb_build_array('Total job: ' || commercial_access_private.fmt_money(v_total) || '.');
      end if;

      v_one_line := case when array_length(v_parts, 1) > 0 then v_heading || ' — ' || array_to_string(v_parts, ', ') else v_heading end;

      v_cs := coalesce(g->'costSummary', '{}'::jsonb) || jsonb_build_object(
        'total', v_total,
        'rehabTotal', v_rehab_sub,
        'contingency', v_cont,
        'heading', v_heading,
        'headingOverlay', v_heading_overlay,
        'oneLine', v_one_line,
        'stepBudgets', v_budgets,
        'laundryItems', v_laundry_items,
        'lines', v_lines
      );

      g := jsonb_set(g, '{cost}', v_lines, true);
      g := jsonb_set(g, '{costSummary}', v_cs, true);
      g := jsonb_set(g, '{costHeading}', to_jsonb(v_heading), true);
      if jsonb_typeof(g->'bridge') = 'object' then
        g := jsonb_set(g, '{bridge,repairs}', to_jsonb(v_total), true);
      end if;
      if jsonb_typeof(g->'rentValue') = 'object' then
        g := jsonb_set(g, '{rentValue,repairs}', to_jsonb(v_total), true);
      end if;
    end if;
  end if;

  select coalesce(m.base, '{}'::jsonb) into v_base from public.commercial_models m where m.deal_id = p_deal limit 1;
  v_opex := coalesce(commercial_access_private.canonical_opex(v_base, v_plan, g), commercial_access_private.plan_opex(v_slug));
  if v_opex is not null then
    g := commercial_access_private.apply_opex_to_guide(g, v_opex, v_plan, coalesce(v_base, '{}'::jsonb), v_total);
  end if;

  if r in ('reviewer', 'realtor') and g is not null then g := g #- '{rentValue,marketRange}'; end if;
  return g;
end
$function$;

revoke all on function commercial_access_private.get_lead_guide(uuid) from public, anon, authenticated;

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
  return query
    select o.id, o.name, o.structure,
      case when o.seller_summary is null then null else
        jsonb_strip_nulls(jsonb_build_object(
          'version', o.seller_summary->'version',
          'cleanBuyoutPrice', v_clean_price,
          'locked', o.seller_summary->'locked',
          'title', o.seller_summary->'title',
          'intro', o.seller_summary->'intro',
          'billsFromRent', case when jsonb_typeof(o.seller_summary->'billsFromRent') = 'boolean' then o.seller_summary->'billsFromRent' end,
          'renoFromSeller', case when jsonb_typeof(o.seller_summary->'renoFromSeller') = 'boolean' then o.seller_summary->'renoFromSeller' end,
          'sellerCoveredAt', o.seller_summary->'sellerCoveredAt',
          'refiLine', o.seller_summary->'refiLine',
          'terms', o.seller_summary->'terms',
          'steps', o.seller_summary->'steps',
          'stepBudgets', coalesce(v_budgets, o.seller_summary->'stepBudgets'),
          'laundryItems', case
            when jsonb_typeof(v_laundry_items) = 'array' and jsonb_array_length(v_laundry_items) > 0 then v_laundry_items
            else o.seller_summary->'laundryItems'
          end,
          'paperworkItems', case
            when jsonb_typeof(v_paperwork_items) = 'array' and jsonb_array_length(v_paperwork_items) > 0 then v_paperwork_items
            else o.seller_summary->'paperworkItems'
          end,
          'sellerTable', (
            select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('units', t->'units', 'rentIn', t->'rentIn', 'note', t->'note', 'noteWaits', t->'noteWaits', 'bills', t->'bills', 'billsLines', t->'billsLines', 'covered', t->'covered')) order by ord)
            from jsonb_array_elements(case when jsonb_typeof(o.seller_summary->'sellerTable') = 'array' then o.seller_summary->'sellerTable' else '[]'::jsonb end) with ordinality as x(t, ord)
          )
        ))
      end,
      o.updated_at
    from public.commercial_offers o
    where o.deal_id = p_deal
    order by (o.structure = 'wrap') desc, (o.seller_summary ? 'sellerTable') desc, o.is_lead desc, o.sort asc, o.updated_at desc
    limit 1;
end
$function$;

revoke all on function commercial_access_private.get_seller_offer(uuid) from public, anon, authenticated;

do $$
declare
  v_deal_id uuid;
  v_seller_id uuid;
  v_bridge_id uuid;
  v_guide jsonb;
  v_price numeric := 275000;
  v_plan_raw text;
  v_plan jsonb;
begin
  select id into v_deal_id
  from public.commercial_deals
  where slug = 'charlotte'
  limit 1;

  if v_deal_id is null then
    return;
  end if;

  select coalesce(
    nullif((m.base->>'purchasePrice')::numeric, 0),
    nullif((m.base->>'ourOffer')::numeric, 0),
    275000
  )
  into v_price
  from public.commercial_models m
  where m.deal_id = v_deal_id
  limit 1;
  v_price := coalesce(v_price, 275000);

  update public.commercial_models
     set base = coalesce(base, '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object(
           'purchasePrice', v_price,
           'ourOffer', v_price,
           'rehab', nullif((coalesce(commercial_access_private.plan_step_budgets('charlotte'), '{}'::jsonb)->>'total')::numeric, 0),
           'contingency', (coalesce(commercial_access_private.plan_step_budgets('charlotte'), '{}'::jsonb)->>'contingency')::numeric
         )),
         updated_at = now()
   where deal_id = v_deal_id;

  select value into v_plan_raw
  from public.commercial_settings
  where key = 'deal_plan:charlotte'
  limit 1;

  if v_plan_raw is not null and btrim(v_plan_raw) <> '' then
    begin
      v_plan := v_plan_raw::jsonb;
      if jsonb_typeof(v_plan) = 'object' then
        update public.commercial_settings
           set value = (v_plan || jsonb_build_object('sellerLoanBalance', v_price))::text,
               updated_at = now()
         where key = 'deal_plan:charlotte';
      end if;
    exception when others then
      null;
    end;
  end if;

  select id, seller_summary->'guide'
    into v_seller_id, v_guide
  from public.commercial_offers
  where deal_id = v_deal_id
    and structure = 'wrap'
  order by is_lead desc, sort asc, updated_at desc, id asc
  limit 1;

  select id
    into v_bridge_id
  from public.commercial_offers
  where deal_id = v_deal_id
    and id <> coalesce(v_seller_id, '00000000-0000-0000-0000-000000000000'::uuid)
    and (
      structure <> 'wrap'
      or name ~* '(bridge|lender)'
    )
  order by (name ~* '(bridge|lender)') desc, sort asc, updated_at desc, id asc
  limit 1;

  if v_bridge_id is not null then
    update public.commercial_offers
       set is_lead = false,
           updated_at = now()
     where deal_id = v_deal_id
       and id <> v_bridge_id
       and is_lead = true;

    update public.commercial_offers
       set name = '1A: Bridge (lender) loan',
           sort = 1,
           is_lead = true,
           share_realtor = true,
           share_reviewer = true,
           share_lender = true,
           inputs = coalesce(inputs, '{}'::jsonb) || jsonb_build_object('price', v_price),
           seller_summary = case
             when jsonb_typeof(v_guide) = 'object' then coalesce(seller_summary, '{}'::jsonb) || jsonb_build_object('guide', v_guide)
             else seller_summary
           end,
           updated_at = now()
     where id = v_bridge_id;
  end if;

  if v_seller_id is not null then
    update public.commercial_offers
       set name = '1B: Seller financing',
           sort = 2,
           is_lead = false,
           share_realtor = false,
           share_reviewer = false,
           share_lender = false,
           inputs = coalesce(inputs, '{}'::jsonb) || jsonb_build_object('note', v_price),
           updated_at = now()
     where id = v_seller_id;
  end if;

  with ranked as (
    select id, (2 + row_number() over (order by sort asc, id asc))::int as next_sort
    from public.commercial_offers
    where deal_id = v_deal_id
      and id <> coalesce(v_bridge_id, '00000000-0000-0000-0000-000000000000'::uuid)
      and id <> coalesce(v_seller_id, '00000000-0000-0000-0000-000000000000'::uuid)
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
