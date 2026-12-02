-- 0056: The seller's own loan numbers are the source of truth (owner, Dec 1 2026).
-- 1) The seller (or owner) saves real loan details through one validated RPC:
--    balance and payment are dollars only, rate is a percent from 0 to 20,
--    lender is short text, due date is a real date. Bad input is refused.
-- 2) get_seller_offer also passes asIsNow.loanMo (the loan payment counted in
--    the monthly loss) so the seller page can show his real payment.

create or replace function commercial_access_private.seller_save_loan(
  p_deal uuid,
  p_balance numeric,
  p_lender text,
  p_payment numeric,
  p_rate numeric,
  p_due date
) returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $function$
declare
  r text := public.commercial_member_role(p_deal);
  v_lender text := nullif(btrim(coalesce(p_lender, '')), '');
  v_details jsonb;
begin
  if r is null or r not in ('seller', 'owner') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_balance is not null and (p_balance < 0 or p_balance > 100000000) then
    raise exception 'Remaining balance must be a dollar amount' using errcode = '22023';
  end if;
  if p_payment is not null and (p_payment < 0 or p_payment > 1000000) then
    raise exception 'Monthly payment must be a dollar amount' using errcode = '22023';
  end if;
  if p_rate is not null and (p_rate < 0 or p_rate > 20) then
    raise exception 'Interest rate must be between 0 and 20 percent' using errcode = '22023';
  end if;
  if v_lender is not null and (length(v_lender) > 120 or v_lender ~ '^[0-9.,$%\s-]+$') then
    raise exception 'Lender must be a name' using errcode = '22023';
  end if;
  if p_due is not null and (p_due < date '1990-01-01' or p_due > date '2080-12-31') then
    raise exception 'Due date must be a real date' using errcode = '22023';
  end if;

  v_details := jsonb_strip_nulls(jsonb_build_object(
    'balance', round(p_balance, 2),
    'lender', v_lender,
    'payment', round(p_payment, 2),
    'rate', round(p_rate, 3),
    'maturity', to_char(p_due, 'YYYY-MM-DD'),
    'source', r,
    'entered_at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
  ));

  insert into public.commercial_seller_loans as l (deal_id, details, updated_at)
  values (p_deal, v_details, now())
  on conflict (deal_id) do update
    set details = v_details, updated_at = now();
  return v_details;
end
$function$;

revoke all on function commercial_access_private.seller_save_loan(uuid, numeric, text, numeric, numeric, date) from public, anon, authenticated;
grant execute on function commercial_access_private.seller_save_loan(uuid, numeric, text, numeric, numeric, date) to authenticated;

create or replace function public.commercial_seller_save_loan(p_deal uuid, p_balance numeric, p_lender text, p_payment numeric, p_rate numeric, p_due date)
  returns jsonb
  language sql
  set search_path = ''
as $function$ select commercial_access_private.seller_save_loan(p_deal, p_balance, p_lender, p_payment, p_rate, p_due) $function$;

revoke all on function public.commercial_seller_save_loan(uuid, numeric, text, numeric, numeric, date) from public, anon;
grant execute on function public.commercial_seller_save_loan(uuid, numeric, text, numeric, numeric, date) to authenticated;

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
          'asIsNow', case when jsonb_typeof(v_summary->'asIsNow') = 'object' then jsonb_strip_nulls(jsonb_build_object(
            'valueOneUnit', case when jsonb_typeof(v_summary->'asIsNow'->'valueOneUnit') = 'number' then v_summary->'asIsNow'->'valueOneUnit' end,
            'monthlyLoss', case when jsonb_typeof(v_summary->'asIsNow'->'monthlyLoss') = 'number' then v_summary->'asIsNow'->'monthlyLoss' end,
            'valueLines', case when jsonb_typeof(v_summary->'asIsNow'->'valueLines') = 'array' then v_summary->'asIsNow'->'valueLines' end,
            'lossLines', case when jsonb_typeof(v_summary->'asIsNow'->'lossLines') = 'array' then v_summary->'asIsNow'->'lossLines' end,
            'loanMo', case when jsonb_typeof(v_summary->'asIsNow'->'loanMo') = 'number' then v_summary->'asIsNow'->'loanMo' end
          )) end,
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
grant execute on function commercial_access_private.get_seller_offer(uuid) to authenticated;
