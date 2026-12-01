-- 0052: Restore authenticated EXECUTE grants on commercial_access_private.get_lead_guide & get_seller_offer
--       (called by SECURITY INVOKER public RPC wrappers) and clear stale _valueOverride on Charlotte Master base.
begin;

grant usage on schema commercial_access_private to authenticated;
revoke all on function commercial_access_private.get_lead_guide(uuid) from public, anon, authenticated;
grant execute on function commercial_access_private.get_lead_guide(uuid) to authenticated;

revoke all on function commercial_access_private.get_seller_offer(uuid) from public, anon, authenticated;
grant execute on function commercial_access_private.get_seller_offer(uuid) to authenticated;

do $$
declare
  v_deal_id uuid;
  v_base jsonb;
  v_plan_raw text;
  v_plan jsonb := '{}'::jsonb;
  v_draws jsonb;
begin
  select id into v_deal_id from public.commercial_deals where slug = 'charlotte' limit 1;
  if v_deal_id is null then return; end if;

  select coalesce(base, '{}'::jsonb) into v_base from public.commercial_models where deal_id = v_deal_id limit 1;
  select value into v_plan_raw from public.commercial_settings where key = 'deal_plan:charlotte' limit 1;
  if v_plan_raw is not null and btrim(v_plan_raw) <> '' then
    begin v_plan := v_plan_raw::jsonb; exception when others then v_plan := '{}'::jsonb; end;
  end if;

  -- Clear stale manual _valueOverride = 1,240,000 if present so 9% cap stabilized value ($794,514) governs all roles.
  v_base := (v_base - '_valueOverride') || jsonb_build_object(
    'value', 794514,
    'valueCapRate', coalesce(nullif((v_base->>'valueCapRate')::numeric, 0), 9),
    'refiRate', coalesce(nullif((v_base->>'refiRate')::numeric, 0), 7.5),
    'refiLtv', coalesce(nullif((v_base->>'refiLtv')::numeric, 0), 75),
    'refiYears', coalesce(nullif((v_base->>'refiYears')::numeric, 0), 30),
    'refiFeesFlat', coalesce((v_base->>'refiFeesFlat')::numeric, 15000)
  );

  update public.commercial_models
     set base = v_base,
         updated_at = now()
   where deal_id = v_deal_id;
end $$;

notify pgrst, 'reload schema';
commit;