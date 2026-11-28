-- Align commercial_access_private.seller_note_ledger_opex on canonical monthly NOI
-- (with vacancy applied and laundry net included) to match JS simulateSellerNoteLedger.
-- Idempotent and strictly scoped to commercial_access_private.* and public.commercial_offers.
begin;

drop function if exists commercial_access_private.seller_note_ledger_opex(
  numeric, numeric, numeric, numeric, numeric, boolean, numeric, numeric, jsonb, numeric, jsonb, int
);

create or replace function commercial_access_private.seller_note_ledger_opex(
  p_note numeric,
  p_rate numeric,
  p_amort_years numeric,
  p_reno_principal numeric,
  p_reno_rate numeric,
  p_bills_from_rent boolean,
  p_base_unit_rent numeric,
  p_effective_unit_rent numeric,
  p_opex jsonb,
  p_empty_util_mo numeric,
  p_plan jsonb,
  p_refi_month int default 12,
  p_laundry jsonb default null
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
  v_laundry jsonb := coalesce(p_laundry, p_opex->'laundry', p_plan->'laundry');
  v_vac_pct numeric := greatest(0, coalesce((p_opex->>'vacancyPct')::numeric, 0));
  v_total_paid_down numeric := 0;
  v_total_int_accrued numeric := 0;
  v_total_reno_int_accrued numeric := 0;
  v_total_expenses numeric := 0;
  v_total_noi numeric := 0;
  v_net_owner_cash numeric := 0;
  v_unpaid_purchase_int numeric := 0;
  v_unpaid_reno_int numeric := 0;
  v_unpaid_bills numeric := 0;
  v_m int;
  v_rented_units int;
  v_u jsonb;
  v_opex_row jsonb;
  v_rent_in numeric;
  v_base_bills numeric;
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
  v_total_units int;
  v_lease_up_weeks numeric := greatest(0, coalesce((p_plan->>'leaseUpWeeks')::numeric, 4));
  v_max_start_month int := 0;
  v_start_month int;
  v_end_month int;
begin
  v_unit_count := jsonb_array_length(v_units);
  v_total_units := case when v_unit_count > 0 then v_unit_count else 10 end;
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

    v_opex_row := commercial_access_private.compute_opex_view(
      p_opex,
      v_total_units,
      v_rented_units,
      v_rented_units * greatest(0, coalesce(p_base_unit_rent, 0)),
      true,
      9,
      v_laundry
    );
    v_rent_in := greatest(
      0,
      coalesce(
        (v_opex_row->>'rentMo')::numeric,
        v_rented_units * greatest(0, coalesce(p_effective_unit_rent, 0)) * (1.0 - v_vac_pct / 100.0)
      )
      + coalesce((v_opex_row->>'waterBillBackMo')::numeric, 0)
      + coalesce((v_opex_row->>'laundryNetMo')::numeric, 0)
    );
    v_base_bills := coalesce((v_opex_row->>'costsMo')::numeric, 0)
                  + greatest(0, v_total_units - v_rented_units) * greatest(0, coalesce(p_empty_util_mo, 0));
    v_bills := case when coalesce(p_bills_from_rent, false) then v_base_bills else 0 end;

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
    v_total_int_accrued := v_total_int_accrued + v_int_due;
    v_unpaid_purchase_int := v_unpaid_purchase_int + greatest(0, v_int_due - v_int_paid);

    if v_reno_due > 0 then
      v_reno_paid := least(v_rem, v_reno_due);
      v_rem := greatest(0, v_rem - v_reno_paid);
      v_total_reno_int_accrued := v_total_reno_int_accrued + v_reno_due;
      v_unpaid_reno_int := v_unpaid_reno_int + greatest(0, v_reno_due - v_reno_paid);
    end if;

    v_total_expenses := v_total_expenses + v_base_bills;
    v_total_noi := v_total_noi + (v_rent_in - v_base_bills);
    v_net_owner_cash := v_net_owner_cash + (v_rem - case when coalesce(p_bills_from_rent, false) then 0 else v_base_bills end);
  end loop;

  return jsonb_build_object(
    'originalPrincipal', v_orig_principal,
    'remainingPrincipal', v_rem_principal,
    'totalPrincipalPaid', v_total_paid_down,
    'totalInterestAccrued', v_total_int_accrued,
    'totalRenoInterestAccrued', v_total_reno_int_accrued,
    'totalOperatingExpenses', v_total_expenses,
    'totalNoi', v_total_noi,
    'netOwnerCash', v_net_owner_cash,
    'unpaidPurchaseInterest', v_unpaid_purchase_int,
    'unpaidRenoInterest', v_unpaid_reno_int,
    'unpaidBills', v_unpaid_bills,
    'totalDeferred', v_unpaid_bills + v_unpaid_purchase_int + v_unpaid_reno_int,
    'notePayMonthly', v_note_due,
    'renoPayMonthly', v_reno_due
  );
end
$$;

revoke all on function commercial_access_private.seller_note_ledger_opex(
  numeric, numeric, numeric, numeric, numeric, boolean, numeric, numeric, jsonb, numeric, jsonb, int, jsonb
) from public, anon, authenticated;

-- Sync Charlotte lead wrap offer stored seller_summary payoff fields to the aligned canonical-NOI ledger.
do $$
declare
  v_deal_id uuid;
  v_base jsonb;
  v_plan jsonb;
  v_opex jsonb;
  v_laundry jsonb;
  v_rent numeric;
  v_eff_rent numeric;
  v_empty_util_mo numeric;
  v_refi_month int;
  v_cont numeric;
  v_total_budget numeric;
  v_rehab_sub numeric;
  v_offer record;
  v_inputs jsonb;
  v_ss jsonb;
  v_guide jsonb;
  v_note_principal numeric;
  v_note_rate numeric;
  v_note_years numeric;
  v_reno_rate numeric;
  v_reno_from_seller boolean;
  v_bills_from_rent boolean;
  v_closing numeric;
  v_reno_amt numeric;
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
begin
  select id into v_deal_id from public.commercial_deals where slug = 'charlotte' limit 1;
  if v_deal_id is null then
    return;
  end if;

  select base into v_base from public.commercial_models where deal_id = v_deal_id limit 1;
  select value into v_plan from public.commercial_settings where key = 'deal_plan:charlotte' limit 1;
  v_base := coalesce(v_base, '{}'::jsonb);
  v_plan := coalesce(v_plan, '{}'::jsonb);
  v_opex := coalesce(v_base->'opex', v_plan->'opex', '{}'::jsonb);
  v_laundry := coalesce(v_base->'laundry', v_plan->'laundry', v_opex->'laundry');
  v_rent := greatest(0, coalesce((v_base->>'rent')::numeric, 1000));
  v_eff_rent := case when v_rent > 0 then v_rent + greatest(0, coalesce((v_opex->>'wifiRentAddPerUnit')::numeric, 0)) else 0 end;
  v_empty_util_mo := greatest(0, coalesce((v_base->>'emptyUnitUtilMo')::numeric, 0));
  v_refi_month := greatest(1, coalesce((v_plan->>'refiMonth')::int, 12));
  v_cont := greatest(0, coalesce((v_plan->>'contingency')::numeric, 0));

  select
    coalesce((select sum(greatest(0, coalesce((u->>'rehab')::numeric, 0))) from jsonb_array_elements(coalesce(v_plan->'units', '[]'::jsonb)) u), 0)
    + coalesce((select sum(greatest(0, coalesce((c->>'cost')::numeric, 0))) from jsonb_array_elements(coalesce(v_plan->'costs', '[]'::jsonb)) c), 0)
    + v_cont
  into v_total_budget;
  v_rehab_sub := greatest(0, v_total_budget - v_cont);

  for v_offer in
    select id, inputs, seller_summary
      from public.commercial_offers
     where deal_id = v_deal_id
       and structure = 'wrap'
       and is_lead = true
  loop
    v_inputs := coalesce(v_offer.inputs, '{}'::jsonb);
    v_ss := coalesce(v_offer.seller_summary, '{}'::jsonb);
    v_guide := coalesce(v_ss->'guide', '{}'::jsonb);
    v_note_principal := greatest(0, coalesce((v_inputs->>'note')::numeric, (v_plan->>'sellerLoanBalance')::numeric, 275000));
    v_note_rate := greatest(0, coalesce((v_inputs->>'rate')::numeric, 6.5));
    v_note_years := greatest(0, coalesce((v_inputs->>'amortYears')::numeric, 25));
    v_reno_rate := greatest(0, coalesce((v_inputs->>'renoRate')::numeric, 8));
    v_reno_from_seller := coalesce((v_inputs->>'renoFromSeller')::boolean, true);
    v_bills_from_rent := coalesce((v_inputs->>'billsFromRent')::boolean, true);
    v_closing := greatest(0, coalesce((v_inputs->>'closing')::numeric, 0));
    v_reno_amt := case when v_reno_from_seller then v_rehab_sub + v_closing else 0 end;

    v_ledger := commercial_access_private.seller_note_ledger_opex(
      v_note_principal,
      v_note_rate,
      v_note_years,
      v_reno_amt,
      v_reno_rate,
      v_bills_from_rent,
      v_rent,
      v_eff_rent,
      v_opex,
      v_empty_util_mo,
      v_plan,
      v_refi_month,
      v_laundry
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
      v_ss := jsonb_set(v_ss, '{guide}', v_guide, true);
    end if;

    v_ss := v_ss || jsonb_build_object(
      'refiLine', 'Your monthly payments grow as units are rented to ' || commercial_access_private.fmt_money(v_full_pay) || '/mo when all 10 are rented, then you are paid back in full: ' || commercial_access_private.fmt_money(v_total_payback) || '.'
    );

    update public.commercial_offers
       set seller_summary = v_ss,
           updated_at = now()
     where id = v_offer.id;
  end loop;
end $$;

notify pgrst, 'reload schema';
commit;
