-- 0041: Charlotte financial consistency repair across SQL helpers, guide refi sizing,
-- seller note principal amortization / deferred ledger, and realtime publication.
-- Re-derives seller_summary strictly from stored commercial_offers.inputs without
-- inventing note terms or updating deals table timestamp columns.
begin;

-- 1. Canonical opex / laundry / upside precedence (base -> plan -> guide).
create or replace function commercial_access_private.canonical_opex(
  p_base jsonb,
  p_plan jsonb,
  p_guide jsonb
)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    case when jsonb_typeof(p_base->'opex') = 'object' and p_base->'opex' <> '{}'::jsonb then p_base->'opex' end,
    case when jsonb_typeof(p_plan->'opex') = 'object' and p_plan->'opex' <> '{}'::jsonb then p_plan->'opex' end,
    case when jsonb_typeof(p_guide->'opex') = 'object' and p_guide->'opex' <> '{}'::jsonb then p_guide->'opex' end,
    null
  );
$$;

create or replace function commercial_access_private.canonical_laundry(
  p_base jsonb,
  p_plan jsonb,
  p_guide jsonb
)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    case when jsonb_typeof(p_base->'laundry') = 'object' and p_base->'laundry' <> '{}'::jsonb then p_base->'laundry' end,
    case when jsonb_typeof(p_plan->'laundry') = 'object' and p_plan->'laundry' <> '{}'::jsonb then p_plan->'laundry' end,
    case when jsonb_typeof(p_guide->'laundry') = 'object' and p_guide->'laundry' <> '{}'::jsonb then p_guide->'laundry' end,
    case when jsonb_typeof(commercial_access_private.canonical_opex(p_base, p_plan, p_guide)->'laundry') = 'object'
         and commercial_access_private.canonical_opex(p_base, p_plan, p_guide)->'laundry' <> '{}'::jsonb
         then commercial_access_private.canonical_opex(p_base, p_plan, p_guide)->'laundry' end,
    null
  );
$$;

create or replace function commercial_access_private.canonical_upside(
  p_base jsonb,
  p_plan jsonb,
  p_guide jsonb
)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    case when jsonb_typeof(p_base->'upside') = 'object' and p_base->'upside' <> '{}'::jsonb then p_base->'upside' end,
    case when jsonb_typeof(p_plan->'upside') = 'object' and p_plan->'upside' <> '{}'::jsonb then p_plan->'upside' end,
    case when jsonb_typeof(p_guide->'upside') = 'object' and p_guide->'upside' <> '{}'::jsonb then p_guide->'upside' end,
    case when jsonb_typeof(commercial_access_private.canonical_opex(p_base, p_plan, p_guide)->'upside') = 'object'
         and commercial_access_private.canonical_opex(p_base, p_plan, p_guide)->'upside' <> '{}'::jsonb
         then commercial_access_private.canonical_opex(p_base, p_plan, p_guide)->'upside' end,
    null
  );
$$;

revoke all on function commercial_access_private.canonical_opex(jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke all on function commercial_access_private.canonical_laundry(jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke all on function commercial_access_private.canonical_upside(jsonb, jsonb, jsonb) from public, anon, authenticated;

-- 2. Monthly PMT + canonical DSCR/LTV takeout sizing matching src/lib/dealmath.js computeTakeout().
create or replace function commercial_access_private.pmt_monthly(
  p_rate numeric,
  p_years numeric,
  p_principal numeric
)
returns numeric
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_r numeric := coalesce(p_rate, 0) / 100.0 / 12.0;
  v_n numeric := coalesce(p_years, 0) * 12.0;
begin
  if coalesce(p_principal, 0) <= 0 or v_n <= 0 then
    return 0;
  end if;
  if v_r = 0 then
    return p_principal / v_n;
  end if;
  return (p_principal * v_r) / (1.0 - power(1.0 + v_r, -v_n));
end
$$;

create or replace function commercial_access_private.compute_takeout(
  p_noi_annual numeric,
  p_value numeric,
  p_rate numeric,
  p_years numeric,
  p_ltv numeric,
  p_dscr numeric,
  p_fees_pct numeric default 0,
  p_fees_flat numeric default 0,
  p_reserve numeric default 0,
  p_payoff_needed numeric default 0
)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_rate numeric := coalesce(p_rate, 7.5);
  v_years numeric := coalesce(p_years, 30);
  v_ltv numeric := coalesce(p_ltv, 75);
  v_dscr numeric := coalesce(p_dscr, 1.25);
  v_val numeric := greatest(0, coalesce(p_value, 0));
  v_noi_ann numeric := coalesce(p_noi_annual, 0);
  v_noi_mo numeric := v_noi_ann / 12.0;
  v_fees_pct numeric := greatest(0, coalesce(p_fees_pct, 0));
  v_fees_flat numeric := greatest(0, coalesce(p_fees_flat, 0));
  v_reserve numeric := greatest(0, coalesce(p_reserve, 0));
  v_need numeric := greatest(0, coalesce(p_payoff_needed, 0));
  v_ltv_cap numeric;
  v_dscr_cap numeric;
  v_loan numeric;
  v_limited_by text;
  v_pay_mo numeric;
  v_actual_dscr numeric;
  v_fees_pct_amt numeric;
  v_fees_total numeric;
  v_net_proceeds numeric;
  v_shortfall numeric;
begin
  if v_rate < 0 or v_rate > 30 or v_years < 1 or v_years > 50 or v_ltv < 0 or v_ltv > 100 or v_dscr < 0.01 or v_dscr > 10 then
    return jsonb_build_object(
      'valid', false,
      'ltvCapacity', 0,
      'dscrCapacity', 0,
      'fundedLoan', 0,
      'limitedBy', 'INVALID',
      'paymentMonthly', 0,
      'actualDscr', null,
      'feesPctAmt', 0,
      'feesTotal', 0,
      'netProceeds', 0,
      'shortfall', v_need,
      'coversPayoff', (v_need <= 0.000001)
    );
  end if;

  v_ltv_cap := greatest(0, (v_ltv / 100.0) * v_val);
  v_dscr_cap := case
    when v_noi_mo > 0 then greatest(0, commercial_access_private.pv_cap(v_rate, v_years, v_noi_mo / v_dscr))
    else 0
  end;
  v_loan := least(v_ltv_cap, v_dscr_cap);
  v_limited_by := case when v_dscr_cap < v_ltv_cap - 0.000001 then 'DSCR' else 'LTV' end;
  v_pay_mo := commercial_access_private.pmt_monthly(v_rate, v_years, v_loan);
  v_actual_dscr := case when v_pay_mo > 0 and v_noi_ann > 0 then v_noi_ann / (v_pay_mo * 12.0) else null end;
  v_fees_pct_amt := (v_loan * v_fees_pct) / 100.0;
  v_fees_total := v_fees_flat + v_fees_pct_amt;
  v_net_proceeds := v_loan - v_fees_total - v_reserve;
  v_shortfall := greatest(0, v_need - v_net_proceeds);

  return jsonb_build_object(
    'valid', true,
    'rate', v_rate,
    'years', v_years,
    'ltvPct', v_ltv,
    'minDscr', v_dscr,
    'value', v_val,
    'noiAnnual', v_noi_ann,
    'noiMonthly', v_noi_mo,
    'ltvCapacity', v_ltv_cap,
    'dscrCapacity', v_dscr_cap,
    'fundedLoan', v_loan,
    'limitedBy', v_limited_by,
    'effectiveLtvPct', case when v_val > 0 then (v_loan / v_val) * 100.0 else v_ltv end,
    'paymentMonthly', v_pay_mo,
    'actualDscr', v_actual_dscr,
    'feesPctAmt', v_fees_pct_amt,
    'feesFlat', v_fees_flat,
    'feesTotal', v_fees_total,
    'reserve', v_reserve,
    'netProceeds', v_net_proceeds,
    'payoffNeeded', v_need,
    'shortfall', v_shortfall,
    'coversPayoff', (v_shortfall <= 0.000001)
  );
end
$$;

revoke all on function commercial_access_private.pmt_monthly(numeric, numeric, numeric) from public, anon, authenticated;
revoke all on function commercial_access_private.compute_takeout(numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric) from public, anon, authenticated;

-- 3. Seller note principal amortization & unpaid-interest/bills ledger matching simulateSellerNoteLedger().
create or replace function commercial_access_private.seller_note_ledger(
  p_note numeric,
  p_rate numeric,
  p_amort_years numeric,
  p_reno_principal numeric,
  p_reno_rate numeric,
  p_bills_from_rent boolean,
  p_effective_unit_rent numeric,
  p_taxes_mo numeric,
  p_ins_mo numeric,
  p_water_mo numeric,
  p_empty_util_mo numeric,
  p_plan jsonb,
  p_refi_month int default 12
)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_orig_principal numeric := greatest(0, coalesce(p_note, 0));
  v_rem_principal numeric := v_orig_principal;
  v_rate numeric := greatest(0, coalesce(p_rate, 0));
  v_years numeric := greatest(0, coalesce(p_amort_years, 0));
  v_reno_amt numeric := greatest(0, coalesce(p_reno_principal, 0));
  v_reno_rate numeric := greatest(0, coalesce(p_reno_rate, 0));
  v_note_due numeric := case
    when v_years > 0 then commercial_access_private.pmt_monthly(v_rate, v_years, v_orig_principal)
    else (v_orig_principal * v_rate) / 100.0 / 12.0
  end;
  v_reno_due numeric := (v_reno_amt * v_reno_rate) / 100.0 / 12.0;
  v_refi_months int := greatest(1, coalesce(p_refi_month, 12));
  v_units jsonb := case when jsonb_typeof(p_plan->'units') = 'array' then p_plan->'units' else '[]'::jsonb end;
  v_total_paid_down numeric := 0;
  v_unpaid_purchase_int numeric := 0;
  v_unpaid_reno_int numeric := 0;
  v_unpaid_bills numeric := 0;
  v_m int;
  v_rented_units int;
  v_u jsonb;
  v_rent_in numeric;
  v_bills numeric;
  v_rem numeric;
  v_bills_paid numeric;
  v_note_paid numeric;
  v_sched numeric;
  v_int_due numeric;
  v_int_paid numeric;
  v_prin_paid numeric;
  v_reno_paid numeric;
  v_unit_count int;
  v_lease_up_weeks numeric := greatest(0, coalesce((p_plan->>'leaseUpWeeks')::numeric, 4));
  v_max_start_month int := 0;
  v_start_month int;
  v_end_month int;
begin
  v_unit_count := jsonb_array_length(v_units);
  if v_unit_count > 0 then
    for v_u in select value from jsonb_array_elements(v_units) loop
      v_start_month := case
        when coalesce((v_u->>'occupied')::boolean, false) then 1
        else floor(greatest(0, coalesce((v_u->>'ready')::numeric, 0) + v_lease_up_weeks) / (52.0 / 12.0))::int + 2
      end;
      v_max_start_month := greatest(v_max_start_month, v_start_month);
    end loop;
  end if;
  v_end_month := greatest(1, v_refi_months, v_max_start_month);
  for v_m in 1 .. v_end_month loop
    v_rented_units := 0;
    if v_unit_count > 0 then
      for v_u in select value from jsonb_array_elements(v_units) loop
        v_start_month := case
          when coalesce((v_u->>'occupied')::boolean, false) then 1
          else floor(greatest(0, coalesce((v_u->>'ready')::numeric, 0) + v_lease_up_weeks) / (52.0 / 12.0))::int + 2
        end;
        if v_start_month <= v_m then
          v_rented_units := v_rented_units + 1;
        end if;
      end loop;
    else
      v_rented_units := least(10, greatest(0, v_m));
    end if;

    v_rent_in := v_rented_units * greatest(0, coalesce(p_effective_unit_rent, 0));
    v_bills := greatest(0, coalesce(p_taxes_mo, 0))
             + greatest(0, coalesce(p_ins_mo, 0))
             + greatest(0, coalesce(p_water_mo, 0))
             + greatest(0, 10 - v_rented_units) * greatest(0, coalesce(p_empty_util_mo, 0));

    v_rem := v_rent_in;
    if coalesce(p_bills_from_rent, false) then
      v_bills_paid := least(v_rem, v_bills);
      v_unpaid_bills := v_unpaid_bills + greatest(0, v_bills - v_bills_paid);
      v_rem := greatest(0, v_rem - v_bills_paid);
    end if;

    v_int_due := (v_rem_principal * v_rate) / 100.0 / 12.0;
    v_sched := case
      when v_years > 0 then least(v_note_due, v_rem_principal + v_int_due)
      else v_int_due
    end;
    v_note_paid := least(v_rem, v_sched);
    v_rem := greatest(0, v_rem - v_note_paid);

    v_int_paid := least(v_note_paid, v_int_due);
    v_prin_paid := case
      when v_years > 0 then greatest(0, least(v_rem_principal, v_note_paid - v_int_paid))
      else 0
    end;
    v_rem_principal := v_rem_principal - v_prin_paid;
    v_total_paid_down := v_total_paid_down + v_prin_paid;
    v_unpaid_purchase_int := v_unpaid_purchase_int + greatest(0, v_int_due - v_int_paid);

    if v_reno_due > 0 then
      v_reno_paid := least(v_rem, v_reno_due);
      v_unpaid_reno_int := v_unpaid_reno_int + greatest(0, v_reno_due - v_reno_paid);
    end if;
  end loop;

  return jsonb_build_object(
    'originalPrincipal', v_orig_principal,
    'remainingPrincipal', v_rem_principal,
    'totalPrincipalPaid', v_total_paid_down,
    'unpaidPurchaseInterest', v_unpaid_purchase_int,
    'unpaidRenoInterest', v_unpaid_reno_int,
    'unpaidBills', v_unpaid_bills,
    'totalDeferred', v_unpaid_bills + v_unpaid_purchase_int + v_unpaid_reno_int,
    'notePayMonthly', v_note_due,
    'renoPayMonthly', v_reno_due
  );
end
$$;

revoke all on function commercial_access_private.seller_note_ledger(numeric, numeric, numeric, numeric, numeric, boolean, numeric, numeric, numeric, numeric, numeric, jsonb, int) from public, anon, authenticated;

-- 4. Refresh apply_opex_to_guide to use canonical precedence & compute_takeout.
create or replace function commercial_access_private.apply_opex_to_guide(
  p_guide jsonb,
  p_opex jsonb,
  p_plan jsonb,
  p_base jsonb,
  p_repairs numeric
)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  g jsonb := p_guide;
  v_opex jsonb := coalesce(commercial_access_private.canonical_opex(p_base, p_plan, g), p_opex);
  v_units numeric := greatest(1, coalesce((p_base->>'units')::numeric, 10));
  v_our_rent numeric := greatest(0, coalesce((p_base->>'rent')::numeric, (g->'rentValue'->>'ourRent')::numeric, 0));
  v_wifi_add numeric := greatest(0, coalesce((v_opex->>'wifiRentAddPerUnit')::numeric, 0));
  v_cap numeric := greatest(0.1, coalesce((p_base->>'valueCapRate')::numeric, (g->'rentValue'->>'capRate')::numeric, 9));
  v_repairs numeric := greatest(0, coalesce(p_repairs, (g->'costSummary'->>'total')::numeric, (p_base->>'rehab')::numeric, 0));
  v_buyout numeric := greatest(0, coalesce(
    nullif((p_base->>'ourOffer')::numeric, 0),
    nullif((p_base->>'purchasePrice')::numeric, 0),
    nullif((g->'rentValue'->>'buyout')::numeric, 0),
    nullif((p_plan->>'sellerLoanBalance')::numeric, 0),
    nullif((g->'refi'->>'sellerNotePrincipal')::numeric, 0),
    0
  ));
  v_all_in numeric := v_buyout + v_repairs;
  v_low numeric := coalesce(
    nullif((p_base->>'marketRentLow')::numeric, 0),
    nullif((p_plan->'marketRent'->>'low')::numeric, 0),
    nullif((g->'rentValue'->'marketRange'->>'low')::numeric, 0)
  );
  v_high numeric := coalesce(
    nullif((p_base->>'marketRentHigh')::numeric, 0),
    nullif((p_plan->'marketRent'->>'high')::numeric, 0),
    nullif((g->'rentValue'->'marketRange'->>'high')::numeric, 0)
  );
  v_laundry jsonb := commercial_access_private.canonical_laundry(p_base, p_plan, g);
  v_upside jsonb := commercial_access_private.canonical_upside(p_base, p_plan, g);
  v_asis_rented numeric := 0;
  v_asis_gross numeric := 0;
  v_market_gross numeric := 0;
  v_unit jsonb;
  v_asis_c jsonb;
  v_after_c jsonb;
  v_mkt_c jsonb;
  v_mkt_rent_overlay jsonb := '[]'::jsonb;
  v_after_rent_line text;
  v_views jsonb;
  v_caps jsonb;
  v_grid jsonb := '[]'::jsonb;
  v_r numeric;
  v_k int;
  v_rents numeric[] := '{}';
  v_max_grid numeric := case when v_high is not null and v_high > 0 then v_high else 9999999 end;
  v_row_c jsonb;
  v_cells jsonb;
  v_c numeric;
  v_c_val numeric;
  v_refi_rate numeric := coalesce((p_base->>'refiRate')::numeric, 7.5);
  v_refi_years numeric := coalesce((p_base->>'refiYears')::numeric, 30);
  v_refi_ltv numeric := coalesce((p_base->>'refiLtv')::numeric, (g->'refi'->>'ltvPct')::numeric, 75);
  v_refi_dscr numeric := coalesce((p_base->>'refiDscr')::numeric, 1.25);
  v_fees_pct numeric := coalesce((p_base->>'refiFeesPct')::numeric, (g->'refi'->>'feesPct')::numeric, 0);
  v_fees_flat numeric := coalesce((p_base->>'refiFeesFlat')::numeric, (g->'refi'->>'feesFlat')::numeric, 15000);
  v_reserve numeric := coalesce((p_base->>'refiReserve')::numeric, (g->'refi'->>'reserve')::numeric, 0);
  v_est_val numeric;
  v_seller_payoff numeric;
  v_repair_payoff numeric;
  v_cont numeric;
  v_closing numeric;
  v_takeout jsonb;
  v_loan_dscr numeric;
  v_loan_ltv numeric;
  v_loan numeric;
  v_limited_by text;
  v_fees_amt numeric;
  v_in_hand numeric;
  v_left numeric;
  v_left_cont numeric;
  v_cell_overlay jsonb;
  v_row_rent_line text;
begin
  if g is null or v_opex is null or jsonb_typeof(v_opex) <> 'object' then
    return g;
  end if;

  g := jsonb_set(g, '{opex}', v_opex, true);
  if v_laundry is not null then
    g := jsonb_set(g, '{laundry}', v_laundry, true);
  end if;
  if v_upside is not null then
    g := jsonb_set(g, '{upside}', v_upside, true);
  end if;

  for v_unit in
    select value from jsonb_array_elements(
      case when jsonb_typeof(g->'rentValue'->'units') = 'array' then g->'rentValue'->'units' else '[]'::jsonb end
    )
  loop
    if coalesce((v_unit->>'rentToday')::numeric, 0) > 0 then
      v_asis_rented := v_asis_rented + 1;
      v_asis_gross := v_asis_gross + (v_unit->>'rentToday')::numeric;
    end if;
    v_market_gross := v_market_gross + coalesce(nullif((v_unit->>'marketRent')::numeric, 0), v_our_rent);
    v_mkt_rent_overlay := v_mkt_rent_overlay || jsonb_build_array(
      'Unit ' || coalesce(v_unit->>'id', '') || ': ' ||
      commercial_access_private.fmt_money(coalesce(nullif((v_unit->>'marketRent')::numeric, 0), v_our_rent)) || '/mo' ||
      case when nullif((v_unit->>'marketRent')::numeric, 0) is null then ' (our rent)' else '' end
    );
  end loop;
  if v_market_gross <= 0 then
    v_market_gross := v_units * v_our_rent;
  end if;

  v_asis_c := commercial_access_private.compute_opex_view(v_opex, v_units, v_asis_rented, v_asis_gross, false, v_cap, v_laundry);
  v_after_c := commercial_access_private.compute_opex_view(v_opex, v_units, v_units, v_units * v_our_rent, true, v_cap, v_laundry);
  v_mkt_c := commercial_access_private.compute_opex_view(v_opex, v_units, v_units, v_market_gross, true, v_cap, v_laundry);

  v_mkt_rent_overlay := v_mkt_rent_overlay || jsonb_build_array(v_mkt_c->>'vacancyOverlayLine');
  v_after_rent_line := case
    when v_wifi_add > 0 then round(v_units) || ' × (' || commercial_access_private.fmt_money(v_our_rent) || ' + ' || commercial_access_private.fmt_money(v_wifi_add) || ' Wi-Fi)/mo = ' || commercial_access_private.fmt_money((v_after_c->>'grossMo')::numeric) || '/mo'
    else round(v_units) || ' × ' || commercial_access_private.fmt_money(v_our_rent) || '/mo = ' || commercial_access_private.fmt_money(v_units * v_our_rent) || '/mo'
  end;

  v_views := jsonb_build_array(
    jsonb_build_object(
      'key', 'asis',
      'label', 'As is',
      'rented', v_asis_rented,
      'total', v_units,
      'rentMo', (v_asis_c->>'rentMo')::numeric,
      'costsMo', (v_asis_c->>'costsMo')::numeric,
      'laundryNetYr', (v_asis_c->>'laundryNetYr')::numeric,
      'netYr', (v_asis_c->>'netYr')::numeric,
      'value', (v_asis_c->>'value')::numeric,
      'allIn', v_buyout,
      'rentOverlay', jsonb_build_array(round(v_asis_rented) || ' of ' || round(v_units) || ' rented today'),
      'costsOverlay', v_asis_c->'costsOverlay',
      'netOverlay', jsonb_build_array('(' || commercial_access_private.fmt_money((v_asis_c->>'rentMo')::numeric) ||
        case when coalesce((v_asis_c->>'laundryNetYr')::numeric, 0) <> 0 then ' + ' || commercial_access_private.fmt_money((v_asis_c->>'laundryNetMo')::numeric) || ' laundry' else '' end ||
        ' − ' || commercial_access_private.fmt_money((v_asis_c->>'costsMo')::numeric) || ') × 12 = ' || commercial_access_private.fmt_money((v_asis_c->>'netYr')::numeric) || '/yr'),
      'valueOverlay', jsonb_build_array(commercial_access_private.fmt_money((v_asis_c->>'netYr')::numeric) || '/yr ÷ ' || v_cap || '% cap rate = ' || commercial_access_private.fmt_money((v_asis_c->>'value')::numeric)),
      'allInOverlay', jsonb_build_array('Seller’s note ' || commercial_access_private.fmt_money(v_buyout))
    ),
    jsonb_build_object(
      'key', 'after',
      'label', 'After repairs',
      'rented', v_units,
      'total', v_units,
      'rentMo', (v_after_c->>'rentMo')::numeric,
      'costsMo', (v_after_c->>'costsMo')::numeric,
      'laundryNetYr', (v_after_c->>'laundryNetYr')::numeric,
      'netYr', (v_after_c->>'netYr')::numeric,
      'value', (v_after_c->>'value')::numeric,
      'allIn', v_all_in,
      'rentOverlay', jsonb_build_array(v_after_rent_line, v_after_c->>'vacancyOverlayLine'),
      'costsOverlay', v_after_c->'costsOverlay',
      'netOverlay', jsonb_build_array('(' || commercial_access_private.fmt_money((v_after_c->>'rentMo')::numeric) ||
        case when coalesce((v_after_c->>'laundryNetYr')::numeric, 0) <> 0 then ' + ' || commercial_access_private.fmt_money((v_after_c->>'laundryNetMo')::numeric) || ' laundry' else '' end ||
        ' − ' || commercial_access_private.fmt_money((v_after_c->>'costsMo')::numeric) || ') × 12 = ' || commercial_access_private.fmt_money((v_after_c->>'netYr')::numeric) || '/yr'),
      'valueOverlay', jsonb_build_array(commercial_access_private.fmt_money((v_after_c->>'netYr')::numeric) || '/yr ÷ ' || v_cap || '% cap rate = ' || commercial_access_private.fmt_money((v_after_c->>'value')::numeric)),
      'allInOverlay', jsonb_build_array('Seller’s note ' || commercial_access_private.fmt_money(v_buyout), 'Repairs ' || commercial_access_private.fmt_money(v_repairs))
    ),
    jsonb_build_object(
      'key', 'market',
      'label', 'Full market rent',
      'rented', v_units,
      'total', v_units,
      'rentMo', (v_mkt_c->>'rentMo')::numeric,
      'costsMo', (v_mkt_c->>'costsMo')::numeric,
      'laundryNetYr', (v_mkt_c->>'laundryNetYr')::numeric,
      'netYr', (v_mkt_c->>'netYr')::numeric,
      'value', (v_mkt_c->>'value')::numeric,
      'allIn', v_all_in,
      'rentOverlay', v_mkt_rent_overlay,
      'costsOverlay', v_mkt_c->'costsOverlay',
      'netOverlay', jsonb_build_array('(' || commercial_access_private.fmt_money((v_mkt_c->>'rentMo')::numeric) ||
        case when coalesce((v_mkt_c->>'laundryNetYr')::numeric, 0) <> 0 then ' + ' || commercial_access_private.fmt_money((v_mkt_c->>'laundryNetMo')::numeric) || ' laundry' else '' end ||
        ' − ' || commercial_access_private.fmt_money((v_mkt_c->>'costsMo')::numeric) || ') × 12 = ' || commercial_access_private.fmt_money((v_mkt_c->>'netYr')::numeric) || '/yr'),
      'valueOverlay', jsonb_build_array(commercial_access_private.fmt_money((v_mkt_c->>'netYr')::numeric) || '/yr ÷ ' || v_cap || '% cap rate = ' || commercial_access_private.fmt_money((v_mkt_c->>'value')::numeric)),
      'allInOverlay', jsonb_build_array('Seller’s note ' || commercial_access_private.fmt_money(v_buyout), 'Repairs ' || commercial_access_private.fmt_money(v_repairs))
    )
  );

  for v_k in -4..1 loop
    v_r := least(v_our_rent + v_k * 100, v_max_grid);
    if v_r > 0 and not (v_r = any(v_rents)) then
      v_rents := array_append(v_rents, v_r);
    end if;
  end loop;
  if v_our_rent > 0 and not (v_our_rent = any(v_rents)) then
    v_rents := array_append(v_rents, v_our_rent);
  end if;
  select array_agg(val order by val) into v_rents from unnest(v_rents) as val;
  if array_length(v_rents, 1) > 5 then
    v_rents := v_rents[array_length(v_rents, 1) - 4 : array_length(v_rents, 1)];
  end if;

  v_caps := jsonb_build_array(greatest(v_cap - 1.5, 4), greatest(v_cap - 1, 5), v_cap, v_cap + 1);

  if v_rents is not null then
    foreach v_r in array v_rents loop
      v_row_c := commercial_access_private.compute_opex_view(v_opex, v_units, v_units, v_units * v_r, true, v_cap, v_laundry);
      v_cells := '[]'::jsonb;
      v_row_rent_line := case
        when v_wifi_add > 0 then round(v_units) || ' units × (' || commercial_access_private.fmt_money(v_r) || ' + ' || commercial_access_private.fmt_money(v_wifi_add) || ' Wi-Fi)/mo, less ' || round((v_row_c->>'vacancyPct')::numeric) || '% vacancy: ' || commercial_access_private.fmt_money((v_row_c->>'rentMo')::numeric) || '/mo'
        else round(v_units) || ' units × ' || commercial_access_private.fmt_money(v_r) || '/mo, less ' || round((v_row_c->>'vacancyPct')::numeric) || '% vacancy: ' || commercial_access_private.fmt_money((v_row_c->>'rentMo')::numeric) || '/mo'
      end;
      for v_k in 0..(jsonb_array_length(v_caps) - 1) loop
        v_c := (v_caps->v_k)::numeric;
        v_c_val := greatest(0, (v_row_c->>'netYr')::numeric / (v_c / 100.0));
        v_cell_overlay := jsonb_strip_nulls(jsonb_build_array(
          v_row_rent_line,
          case when coalesce((v_row_c->>'laundryNetMo')::numeric, 0) <> 0 then 'Laundry net: +' || commercial_access_private.fmt_money((v_row_c->>'laundryNetMo')::numeric) || '/mo' end,
          'Less costs: ' || commercial_access_private.fmt_money((v_row_c->>'costsMo')::numeric) || '/mo',
          commercial_access_private.fmt_money((v_row_c->>'netYr')::numeric) || '/yr ÷ ' || v_c || '% = ' || commercial_access_private.fmt_money(v_c_val),
          'All in: ' || commercial_access_private.fmt_money(v_all_in)
        ));
        v_cells := v_cells || jsonb_build_array(jsonb_build_object(
          'cap', v_c,
          'value', v_c_val,
          'clears', (v_c_val >= v_all_in),
          'stabilized', (v_r = v_our_rent and v_c = v_cap),
          'overlay', v_cell_overlay
        ));
      end loop;
      v_grid := v_grid || jsonb_build_array(jsonb_build_object('rent', v_r, 'cells', v_cells));
    end loop;
  end if;

  if jsonb_typeof(g->'rentValue') = 'object' then
    g := jsonb_set(g, '{rentValue,ourRent}', to_jsonb(v_our_rent), true);
    g := jsonb_set(g, '{rentValue,repairs}', to_jsonb(v_repairs), true);
    g := jsonb_set(g, '{rentValue,buyout}', to_jsonb(v_buyout), true);
    g := jsonb_set(g, '{rentValue,capRate}', to_jsonb(v_cap), true);
    g := jsonb_set(g, '{rentValue,vacancyPct}', to_jsonb((v_after_c->>'vacancyPct')::numeric), true);
    g := jsonb_set(g, '{rentValue,costsMo}', to_jsonb((v_after_c->>'costsMo')::numeric), true);
    g := jsonb_set(g, '{rentValue,views}', v_views, true);
    g := jsonb_set(g, '{rentValue,caps}', v_caps, true);
    g := jsonb_set(g, '{rentValue,grid}', v_grid, true);
    g := jsonb_set(g, '{rentValue,opex}', v_opex, true);
    if v_laundry is not null then
      g := jsonb_set(g, '{rentValue,laundry}', v_laundry, true);
    end if;
    if v_upside is not null then
      g := jsonb_set(g, '{rentValue,upside}', v_upside, true);
    end if;
    if jsonb_typeof(g->'rentValue'->'marketRange') = 'object' then
      g := jsonb_set(g, '{rentValue,marketRange}', jsonb_strip_nulls(jsonb_build_object(
        'low', v_low,
        'high', v_high,
        'defaultRent', v_our_rent,
        'units', v_units,
        'vacancyPct', (v_after_c->>'vacancyPct')::numeric,
        'costsMo', (v_after_c->>'costsMo')::numeric,
        'capRate', v_cap,
        'allIn', v_all_in,
        'opex', v_opex,
        'laundry', v_laundry,
        'upside', v_upside
      )), true);
    end if;
  end if;

  if jsonb_typeof(g->'refi') = 'object' then
    v_est_val := (v_after_c->>'value')::numeric;
    v_seller_payoff := coalesce((g->'refi'->>'sellerPayoff')::numeric, 0);
    v_repair_payoff := coalesce((g->'refi'->>'repairLoanPayoff')::numeric, 0);
    v_closing := coalesce((g->'refi'->>'closing')::numeric, 0);
    v_cont := coalesce((g->'costSummary'->>'contingency')::numeric, (p_plan->>'contingency')::numeric, 0);
    v_takeout := commercial_access_private.compute_takeout(
      (v_after_c->>'netYr')::numeric,
      v_est_val,
      v_refi_rate,
      v_refi_years,
      v_refi_ltv,
      v_refi_dscr,
      v_fees_pct,
      v_fees_flat,
      v_reserve,
      v_seller_payoff + v_repair_payoff + v_closing
    );
    v_loan_dscr := coalesce((v_takeout->>'dscrCapacity')::numeric, 0);
    v_loan_ltv := coalesce((v_takeout->>'ltvCapacity')::numeric, 0);
    v_loan := coalesce((v_takeout->>'fundedLoan')::numeric, 0);
    v_limited_by := coalesce(v_takeout->>'limitedBy', 'LTV');
    v_fees_amt := coalesce((v_takeout->>'feesPctAmt')::numeric, 0);
    v_in_hand := coalesce((v_takeout->>'netProceeds')::numeric, 0);
    v_left := v_in_hand - v_seller_payoff - v_repair_payoff - v_closing;
    v_left_cont := v_left - v_cont;

    g := jsonb_set(g, '{refi}', (g->'refi') || jsonb_build_object(
      'dscrNoiMo', (v_after_c->>'noiMo')::numeric,
      'dscrNoiAnnual', (v_after_c->>'netYr')::numeric,
      'estimatedValue', v_est_val,
      'loanByDscr', v_loan_dscr,
      'loanByLtv', v_loan_ltv,
      'loan', v_loan,
      'limitedBy', v_limited_by,
      'ltvShownPct', case when v_est_val > 0 then round((v_loan / v_est_val) * 100.0) else round(v_refi_ltv) end,
      'feesPct', v_fees_pct,
      'feesPctAmt', v_fees_amt,
      'feesFlat', v_fees_flat,
      'reserve', v_reserve,
      'inHand', v_in_hand,
      'shortfall', coalesce((v_takeout->>'shortfall')::numeric, 0),
      'coversPayoff', coalesce((v_takeout->>'coversPayoff')::boolean, true),
      'actualDscr', v_takeout->'actualDscr',
      'refiValid', coalesce((v_takeout->>'valid')::boolean, true),
      'inHandOverlay', jsonb_strip_nulls(jsonb_build_array(
        'Loan: ' || commercial_access_private.fmt_money(v_loan),
        case when v_fees_amt > 0 then 'Fees (' || v_fees_pct || '%): −' || commercial_access_private.fmt_money(v_fees_amt) end,
        case when v_fees_flat > 0 then case when v_fees_amt > 0 then 'Flat fees: −' else 'Refi fees (' || commercial_access_private.fmt_money(v_fees_flat) || ' flat): −' end || commercial_access_private.fmt_money(v_fees_flat) end,
        case when v_reserve > 0 then 'Lender holdback: −' || commercial_access_private.fmt_money(v_reserve) end,
        'In hand: ' || commercial_access_private.fmt_money(v_in_hand) || '.'
      )),
      'estimatedValueOverlay', jsonb_build_array(
        'Value by income',
        'Full-occupancy NOI ' || commercial_access_private.fmt_money((v_after_c->>'netYr')::numeric) || '/yr (' || commercial_access_private.fmt_money((v_after_c->>'noiMo')::numeric) || '/mo after operating costs) ÷ ' || v_cap || '% cap rate = ' || commercial_access_private.fmt_money(v_est_val) || '.'
      ),
      'loanOverlay', jsonb_build_array(
        'Lower of ' || v_refi_dscr || 'x DSCR loan (' || commercial_access_private.fmt_money(v_loan_dscr) || ') and ' || v_refi_ltv || '% of value (' || commercial_access_private.fmt_money(v_loan_ltv) || ') at ' || v_refi_rate || '% / ' || round(v_refi_years) || ' yrs.'
      )
    ) || case when v_seller_payoff > 0 and v_repair_payoff > 0 then jsonb_build_object(
      'leftForYou', v_left,
      'leftForYouContUsed', v_left_cont,
      'leftForYouOverlay', jsonb_build_array(
        commercial_access_private.fmt_money(v_in_hand) || ' in hand − ' ||
        commercial_access_private.fmt_money(coalesce((g->'refi'->>'sellerNotePrincipal')::numeric, v_buyout)) || ' seller − ' ||
        commercial_access_private.fmt_money(coalesce((g->'refi'->>'sellerCarriedBills')::numeric, 0)) || ' deferred costs − ' ||
        commercial_access_private.fmt_money(v_repair_payoff) || ' seller renovation note = ' ||
        commercial_access_private.fmt_money(v_left) || '.'
      ),
      'leftForYouContUsedOverlay', jsonb_build_array(
        commercial_access_private.fmt_money(v_in_hand) || ' in hand − ' ||
        commercial_access_private.fmt_money(coalesce((g->'refi'->>'sellerNotePrincipal')::numeric, v_buyout)) || ' seller − ' ||
        commercial_access_private.fmt_money(coalesce((g->'refi'->>'sellerCarriedBills')::numeric, 0)) || ' deferred costs − ' ||
        commercial_access_private.fmt_money(v_repair_payoff + v_cont) || ' seller renovation note = ' ||
        commercial_access_private.fmt_money(v_left_cont) || '.'
      )
    ) else '{}'::jsonb end, true);
  end if;

  return g;
end
$$;

revoke all on function commercial_access_private.apply_opex_to_guide(jsonb, jsonb, jsonb, jsonb, numeric) from public, anon, authenticated;

-- 5. Refresh get_lead_guide to honor canonical_opex(base, plan, guide).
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
  if r is null or r not in ('owner','lender','reviewer') then return null; end if;
  select o.seller_summary->'guide' into g from public.commercial_offers o
   where o.deal_id = p_deal and o.is_lead = true
     and (r = 'owner' or (r = 'reviewer' and o.share_reviewer) or (r = 'lender' and o.share_lender))
   order by o.sort, o.updated_at desc limit 1;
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

  if r = 'reviewer' and g is not null then g := g #- '{rentValue,marketRange}'; end if;
  return g;
end
$function$;

revoke all on function commercial_access_private.get_lead_guide(uuid) from public, anon, authenticated;

-- 6. Re-derive Charlotte wrap offers' seller_summary strictly from stored commercial_offers.inputs.
--    Never overwrites inputs, never hardcodes a payment rate/amount, and leaves deals rows untouched.
do $$
declare
  v_deal_id uuid;
  v_plan_raw text;
  v_plan jsonb := '{}'::jsonb;
  v_base jsonb := '{}'::jsonb;
  v_opex jsonb;
  v_budgets jsonb;
  v_offer record;
  v_inputs jsonb;
  v_ss jsonb;
  v_rf jsonb;
  v_guide jsonb;
  v_note_principal numeric;
  v_note_rate numeric;
  v_note_years numeric;
  v_reno_rate numeric;
  v_reno_from_seller boolean;
  v_bills_from_rent boolean;
  v_closing numeric;
  v_total_budget numeric;
  v_cont numeric;
  v_rehab_sub numeric;
  v_reno_amt numeric;
  v_rent numeric;
  v_wifi_add numeric;
  v_eff_rent numeric;
  v_taxes_mo numeric;
  v_ins_mo numeric;
  v_water_mo numeric;
  v_empty_util_mo numeric;
  v_refi_month int;
  v_ledger jsonb;
  v_orig_principal numeric;
  v_rem_principal numeric;
  v_paid_down numeric;
  v_deferred numeric;
  v_note_pay numeric;
  v_reno_pay numeric;
  v_full_pay numeric;
  v_seller_payoff numeric;
  v_total_payback numeric;
  v_covered_at int;
  v_purchase_terms_line text;
  v_full_at text;
  v_bills_mo numeric;
  v_pay_lines jsonb;
  v_payoff_lines jsonb;
  v_reno_overlay jsonb;
  v_bills_overlay jsonb;
  v_terms jsonb;
  v_steps jsonb;
  v_rows jsonb := '[]'::jsonb;
  v_idx int;
  v_rent_in numeric;
  v_bills_row numeric;
  v_bills_paid numeric;
  v_note_paid numeric;
  v_reno_paid numeric;
  v_waits numeric;
  v_covered text;
begin
  select d.id into v_deal_id from public.commercial_deals d where d.slug = 'charlotte' limit 1;
  if v_deal_id is null then
    return;
  end if;

  select s.value into v_plan_raw from public.commercial_settings s where s.key = 'deal_plan:charlotte' limit 1;
  begin
    if v_plan_raw is not null and btrim(v_plan_raw) <> '' then
      v_plan := v_plan_raw::jsonb;
    end if;
  exception when others then
    v_plan := '{}'::jsonb;
  end;

  select coalesce(m.base, '{}'::jsonb) into v_base from public.commercial_models m where m.deal_id = v_deal_id limit 1;
  v_opex := coalesce(commercial_access_private.canonical_opex(v_base, v_plan, null), commercial_access_private.plan_opex('charlotte'));
  v_budgets := commercial_access_private.plan_step_budgets('charlotte');

  v_total_budget := coalesce((v_budgets->>'total')::numeric, 0);
  v_cont := coalesce((v_budgets->>'contingency')::numeric, (v_plan->>'contingency')::numeric, 0);
  v_rehab_sub := greatest(0, v_total_budget - v_cont);
  v_rent := greatest(0, coalesce((v_base->>'rent')::numeric, 1000));
  v_wifi_add := greatest(0, coalesce((v_opex->>'wifiRentAddPerUnit')::numeric, 0));
  v_eff_rent := case when v_rent > 0 then v_rent + v_wifi_add else 0 end;
  v_taxes_mo := greatest(0, coalesce((v_opex->>'taxesAnnual')::numeric, (v_base->>'taxes')::numeric, 0)) / 12.0;
  v_ins_mo := greatest(0, coalesce((v_opex->>'insuranceAnnual')::numeric, (v_base->>'insurance')::numeric, 0)) / 12.0;
  v_water_mo := greatest(0, coalesce((v_opex->>'waterSewerTrashAnnual')::numeric / 12.0, (v_base->>'waterMo')::numeric, 0));
  v_empty_util_mo := greatest(0, coalesce((v_base->>'emptyUnitUtilMo')::numeric, 0));
  v_bills_mo := v_taxes_mo + v_ins_mo + v_water_mo;
  v_refi_month := greatest(1, coalesce((v_plan->>'refiMonth')::int, 12));

  for v_offer in
    select o.id, o.inputs, o.seller_summary
    from public.commercial_offers o
    where o.deal_id = v_deal_id and o.structure = 'wrap' and o.seller_summary is not null
  loop
    v_inputs := coalesce(v_offer.inputs, '{}'::jsonb);
    v_ss := v_offer.seller_summary;
    v_guide := v_ss->'guide';
    v_rf := coalesce(v_guide->'refi', '{}'::jsonb);

    v_note_principal := greatest(0, coalesce((v_inputs->>'note')::numeric, (v_plan->>'sellerLoanBalance')::numeric, (v_rf->>'originalNotePrincipal')::numeric, (v_rf->>'sellerNotePrincipal')::numeric, 0));
    v_note_rate := greatest(0, coalesce((v_inputs->>'rate')::numeric, 0));
    v_note_years := greatest(0, coalesce((v_inputs->>'amortYears')::numeric, 0));
    v_reno_rate := greatest(0, coalesce((v_inputs->>'renoRate')::numeric, 8));
    v_reno_from_seller := coalesce((v_inputs->>'renoFromSeller')::boolean, false);
    v_bills_from_rent := coalesce((v_inputs->>'billsFromRent')::boolean, false);
    v_closing := greatest(0, coalesce((v_inputs->>'closing')::numeric, 0));

    v_reno_amt := case when v_reno_from_seller then v_rehab_sub + v_closing else 0 end;
    v_ledger := commercial_access_private.seller_note_ledger(
      v_note_principal,
      v_note_rate,
      v_note_years,
      v_reno_amt,
      v_reno_rate,
      v_bills_from_rent,
      v_eff_rent,
      v_taxes_mo,
      v_ins_mo,
      v_water_mo,
      v_empty_util_mo,
      v_plan,
      v_refi_month
    );

    v_orig_principal := (v_ledger->>'originalPrincipal')::numeric;
    v_rem_principal := (v_ledger->>'remainingPrincipal')::numeric;
    v_paid_down := (v_ledger->>'totalPrincipalPaid')::numeric;
    v_deferred := (v_ledger->>'totalDeferred')::numeric;
    v_note_pay := (v_ledger->>'notePayMonthly')::numeric;
    v_reno_pay := (v_ledger->>'renoPayMonthly')::numeric;
    v_full_pay := v_note_pay + case when v_reno_from_seller then v_reno_pay else 0 end;
    v_seller_payoff := v_rem_principal + v_deferred;
    v_total_payback := v_seller_payoff + case when v_reno_from_seller then v_reno_amt else 0 end;

    -- Re-derive sellerTable occupancy rows (0..10 units) cleanly from stored terms.
    v_rows := '[]'::jsonb;
    v_covered_at := null;
    for v_idx in 0..10 loop
      v_rent_in := v_idx * v_eff_rent;
      v_bills_row := v_bills_mo + (10 - v_idx) * v_empty_util_mo;
      if v_bills_from_rent then
        v_bills_paid := least(v_rent_in, v_bills_row);
        v_note_paid := least(greatest(0, v_rent_in - v_bills_paid), v_note_pay);
        v_reno_paid := case when v_reno_from_seller then least(greatest(0, v_rent_in - v_bills_paid - v_note_paid), v_reno_pay) else 0 end;
      else
        v_bills_paid := 0;
        v_note_paid := least(v_rent_in, v_note_pay);
        v_reno_paid := case when v_reno_from_seller then least(greatest(0, v_rent_in - v_note_paid), v_reno_pay) else 0 end;
      end if;
      v_waits := (v_note_pay - v_note_paid) + case when v_reno_from_seller then (v_reno_pay - v_reno_paid) else 0 end;
      v_covered := case
        when v_bills_from_rent then
          case
            when v_idx > 0 and (v_bills_row - v_bills_paid) <= 0.01 and v_waits <= 0.01 then 'yes'
            when (v_bills_paid + v_note_paid + v_reno_paid) > 0.01 then 'partly'
            else 'no'
          end
        else
          case
            when v_idx > 0 and v_waits <= 0.01 then 'yes'
            when (v_note_paid + v_reno_paid) > 0.01 then 'partly'
            else 'no'
          end
      end;
      if v_covered = 'yes' and v_covered_at is null then
        v_covered_at := v_idx;
      end if;
      v_rows := v_rows || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
        'units', v_idx,
        'rentIn', v_rent_in,
        'note', v_note_paid + v_reno_paid,
        'noteWaits', case when v_waits > 0.01 then v_waits else null end,
        'bills', case when v_bills_from_rent then greatest(0, v_bills_row - v_bills_paid) else v_bills_row end,
        'billsLines', coalesce((v_ss->'sellerTable'->v_idx)->'billsLines', '[]'::jsonb),
        'covered', v_covered
      )));
    end loop;

    v_full_at := case when v_covered_at is not null then 'once ' || v_covered_at || ' units are rented' else 'once enough units are rented' end;
    v_purchase_terms_line := case
      when v_note_rate > 0 and v_note_years > 0 then
        'Purchase note: ' || v_note_rate || '% a year, ' || round(v_note_years) || '-year schedule (' || commercial_access_private.fmt_money(v_note_pay) || '/mo).'
      when v_note_rate > 0 then
        'Purchase note: ' || v_note_rate || '% a year, principal paid at payoff (' || commercial_access_private.fmt_money(v_note_pay) || '/mo).'
      else null
    end;

    v_bills_overlay := coalesce((v_ss->'terms'->4->'overlay'), '[]'::jsonb);

    if v_reno_from_seller then
      v_pay_lines := jsonb_build_array(
        case when v_covered_at is not null then 'Covers your full payment once ' || v_covered_at || ' units are rented.' else 'Payments start as units are rented and grow with each unit.' end,
        'Purchase note: ' || commercial_access_private.fmt_money(v_note_pay) || '/mo',
        'Renovation note: ' || commercial_access_private.fmt_money(v_reno_pay) || '/mo',
        'Combined payment when all 10 are rented: ' || commercial_access_private.fmt_money(v_full_pay) || '/mo.',
        case when v_bills_from_rent then 'Rent pays the building bills first, then you. Any unpaid part while units fill is added to what you are paid back.' else 'Rent pays your notes first. Any unpaid part while units fill is added to what you are paid back.' end
      );
      v_payoff_lines := jsonb_strip_nulls(jsonb_build_array(
        case when v_paid_down > 0.01
          then 'Purchase note remaining balance: ' || commercial_access_private.fmt_money(v_rem_principal) || ' (after ' || commercial_access_private.fmt_money(v_paid_down) || ' paid down from rent)'
          else 'Purchase note: ' || commercial_access_private.fmt_money(v_rem_principal)
        end,
        'Renovation note: ' || commercial_access_private.fmt_money(v_reno_amt),
        case when round(v_deferred) > 0 then 'Unpaid bills & payments while units fill: ' || commercial_access_private.fmt_money(v_deferred) end,
        'Total paid back when all 10 units are rented: ' || commercial_access_private.fmt_money(v_total_payback) || ', on top of your monthly payments from rent.'
      ));
      v_reno_overlay := coalesce((v_ss->'terms'->1->'overlay'), jsonb_build_array(
        'Planned repairs & permits: ' || commercial_access_private.fmt_money(v_rehab_sub),
        case when v_closing > 0 then 'Closing costs rolled into note: ' || commercial_access_private.fmt_money(v_closing) end,
        case when v_cont > 0 then 'Contingency (' || commercial_access_private.fmt_money(v_cont) || ', bringing total repair budget to ' || commercial_access_private.fmt_money(v_total_budget) || '): only added to the renovation note if actually used.' end,
        'Second seller note funding the work and closing costs. Paid from rent as units fill, then paid back in full.'
      ));
      v_terms := jsonb_build_array(
        jsonb_build_object(
          'label', 'Purchase note',
          'value', commercial_access_private.fmt_money(v_orig_principal),
          'overlay', jsonb_strip_nulls(jsonb_build_array(
            'Seller financing. You deed the building to the buyer at closing.',
            v_purchase_terms_line,
            'Paid from rent as units are rented, then paid back in full.'
          ))
        ),
        jsonb_build_object('label', 'Renovation note', 'value', commercial_access_private.fmt_money(v_reno_amt), 'overlay', v_reno_overlay),
        jsonb_build_object(
          'label', 'Rate',
          'value', v_reno_rate || '% a year',
          'overlay', jsonb_strip_nulls(jsonb_build_array(
            'Renovation note: ' || v_reno_rate || '% a year (' || commercial_access_private.fmt_money(v_reno_pay) || '/mo at ' || commercial_access_private.fmt_money(v_reno_amt) || ').',
            v_purchase_terms_line
          ))
        ),
        jsonb_build_object('label', 'Your monthly payment', 'value', commercial_access_private.fmt_money(v_full_pay) || '/mo when all 10 are rented', 'overlay', v_pay_lines),
        jsonb_build_object(
          'label', case when v_bills_from_rent then 'Building bills paid first' else 'Building bills' end,
          'value', case when round(v_bills_mo) > 0 then commercial_access_private.fmt_money(v_bills_mo) || '/mo' when v_bills_from_rent then 'Paid from rent first' else 'Paid by buyer' end,
          'overlay', v_bills_overlay
        ),
        jsonb_build_object('label', 'Paid back in full', 'value', commercial_access_private.fmt_money(v_total_payback), 'overlay', v_payoff_lines)
      );
      v_steps := jsonb_build_array(
        jsonb_build_object('title', 'Seller financing', 'detail', 'At closing you deed the building to the buyer. Your purchase note is ' || commercial_access_private.fmt_money(v_orig_principal) || '. You can review or adjust this figure before signing. The buyer takes over the leasing and the repairs.', 'overlay', '[]'::jsonb),
        jsonb_build_object('title', 'Repairs', 'detail', 'You fund the repairs with a second seller note, ' || commercial_access_private.fmt_money(v_reno_amt) || ', at ' || v_reno_rate || '% a year' || case when v_cont > 0 then ' (' || commercial_access_private.fmt_money(v_cont) || ' contingency only added if used)' else '' end || '. The buyer manages all work.', 'overlay', coalesce((v_ss->'steps'->1->'overlay'), v_reno_overlay)),
        jsonb_build_object('title', 'Paid as units are rented', 'detail', case when v_bills_from_rent
          then 'Your payments start as units are rented and grow with each one. Rent pays property tax, insurance, water and trash first, then you. ' || upper(left(v_full_at, 1)) || substr(v_full_at, 2) || ' you receive the full ' || commercial_access_private.fmt_money(v_full_pay) || ' a month: ' || commercial_access_private.fmt_money(v_note_pay) || ' on the purchase note and ' || commercial_access_private.fmt_money(v_reno_pay) || ' on the renovation note. Any unpaid part before then is added to your payoff.'
          else 'Your payments start as units are rented and grow with each one. ' || upper(left(v_full_at, 1)) || substr(v_full_at, 2) || ' you receive the full ' || commercial_access_private.fmt_money(v_full_pay) || ' a month: ' || commercial_access_private.fmt_money(v_note_pay) || ' on the purchase note and ' || commercial_access_private.fmt_money(v_reno_pay) || ' on the renovation note. Any unpaid part before then is added to your payoff. The buyer pays the taxes, insurance, water and trash.'
        end, 'overlay', v_pay_lines),
        jsonb_build_object('title', 'Paid back in full', 'detail', 'You are paid back in full, ' || commercial_access_private.fmt_money(v_total_payback) || ', on top of your monthly payments from rent.', 'overlay', v_payoff_lines)
      );

      v_ss := v_ss || jsonb_build_object(
        'sellerTable', v_rows,
        'sellerCoveredAt', v_covered_at,
        'terms', v_terms,
        'steps', v_steps,
        'refiLine', 'Your monthly payments grow as units are rented to ' || commercial_access_private.fmt_money(v_full_pay) || '/mo when all 10 are rented, then you are paid back in full: ' || commercial_access_private.fmt_money(v_total_payback) || '.'
      );
    end if;

    if jsonb_typeof(v_guide) = 'object' and jsonb_typeof(v_guide->'refi') = 'object' then
      v_guide := jsonb_set(v_guide, '{refi}', (v_guide->'refi') || jsonb_build_object(
        'originalNotePrincipal', v_orig_principal,
        'principalPaidDown', v_paid_down,
        'sellerNotePrincipal', v_rem_principal,
        'sellerCarriedBills', v_deferred,
        'sellerPayoff', v_seller_payoff,
        'renoNotePrincipal', case when v_reno_from_seller then v_reno_amt else 0 end,
        'sellerTotalPayoff', v_total_payback
      ), true);
      if v_opex is not null then
        v_guide := commercial_access_private.apply_opex_to_guide(v_guide, v_opex, v_plan, v_base, v_total_budget);
      end if;
      v_ss := jsonb_set(v_ss, '{guide}', v_guide, true);
    end if;

    update public.commercial_offers
       set seller_summary = v_ss,
           updated_at = now()
     where id = v_offer.id;
  end loop;
end $$;

-- 7. Ensure supabase_realtime publishes live model/offer changes idempotently.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      execute 'alter publication supabase_realtime add table public.commercial_models';
    exception when duplicate_object then null; when undefined_object then null; when others then null;
    end;
    begin
      execute 'alter publication supabase_realtime add table public.commercial_offers';
    exception when duplicate_object then null; when undefined_object then null; when others then null;
    end;
  end if;
end $$;

commit;
