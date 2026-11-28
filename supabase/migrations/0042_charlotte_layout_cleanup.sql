-- Charlotte Layout & Cleanup Round (2026-11-28, Sections E, F, G, H, J).
-- Covers:
--   E. Photo visibility: lender/reviewer/realtor/viewer/guest read ALL kind='photo' uploads;
--      walkthrough photos/videos default share_seller=true; backfill Charlotte photos share_seller=true / visibility='seller'.
--   G. Water bill-back (75% of water/sewer/trash = $9,000/yr = $75/unit/mo) flows into NOI, value, DSCR, takeout, overlays;
--      laundry overlay shows "$2 wash + $2 dry = $4/load";
--      Upside & unquantified placeholders removed from SQL functions, Charlotte models, plan, and offers.
--   F. Single stored refiDscr preserved cleanly everywhere (fallback 1.25 only when unset).
--   H. Preserve stored purchase-note rate (6.5%, 25yr amort -> $1,857/mo); Seller "Rate" tile shows
--      "Purchase 6.5% · Renovation 8%" from stored inputs; Purchase note overlay shows payment & 25yr term;
--      Building bills paid first derived from full canonical compute_opex_view ($4,494/mo stabilized, $3,295/mo vacant base);
--      Execution steps explicitly label Costs vs income including Lease-up cost: $1,000 and Weeks 2-3 renovation/eviction reference.
--   J. Exclude test/QA accounts (is_test flag + identity filter, NEVER deleting rows) across members, activity, requests, sign-ins, realtor seller activity.
-- Idempotent and strictly scoped to public.commercial_* and commercial_access_private.*.
begin;

-- ============================================================================
-- 1. Section J: Test/QA account flag & exclusion helpers (never delete rows)
-- ============================================================================
alter table public.commercial_members
  add column if not exists is_test boolean not null default false;

alter table public.commercial_activity
  add column if not exists is_test boolean not null default false;

do $$
begin
  if exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'commercial_access_requests'
  ) then
    execute 'alter table public.commercial_access_requests add column if not exists is_test boolean not null default false';
  end if;
end $$;

create or replace function public.commercial_is_test_identity(p_email text, p_name text default '')
returns boolean
language sql
immutable
set search_path = ''
as $$
  select
    lower(btrim(coalesce(p_email, ''))) like '%@example.invalid'
    or lower(btrim(coalesce(p_email, ''))) like '%@test.invalid'
    or lower(btrim(coalesce(p_email, ''))) like 'qa-%'
    or lower(btrim(coalesce(p_email, ''))) like 'live390%'
    or lower(btrim(coalesce(p_email, ''))) like 'pw390%'
    or lower(btrim(coalesce(p_name, ''))) ~ '^qa([[:space:]]|$|-|_)'
    or lower(btrim(coalesce(p_name, ''))) = 'qa';
$$;

revoke all on function public.commercial_is_test_identity(text, text) from public, anon, authenticated;
grant execute on function public.commercial_is_test_identity(text, text) to authenticated;

update public.commercial_members
   set is_test = true
 where coalesce(is_test, false) = false
   and public.commercial_is_test_identity(email, display_name);

update public.commercial_activity a
   set is_test = true
 where coalesce(a.is_test, false) = false
   and (
     public.commercial_is_test_identity(a.actor_email, a.actor_name)
     or exists (
       select 1 from public.commercial_members m
       where m.deal_id = a.deal_id
         and lower(btrim(m.email)) = lower(btrim(a.actor_email))
         and m.is_test = true
     )
   );

do $$
begin
  if exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'commercial_access_requests'
  ) then
    execute $q$
      update public.commercial_access_requests
         set is_test = true
       where coalesce(is_test, false) = false
         and public.commercial_is_test_identity(email, requester_name)
    $q$;
  end if;
end $$;

create or replace function public.commercial_mark_test_row()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'commercial_members' then
    new.is_test := coalesce(new.is_test, false) or public.commercial_is_test_identity(new.email, new.display_name);
  elsif tg_table_name = 'commercial_activity' then
    new.is_test := coalesce(new.is_test, false)
      or public.commercial_is_test_identity(new.actor_email, new.actor_name)
      or exists (
        select 1 from public.commercial_members m
        where m.deal_id = new.deal_id
          and lower(btrim(m.email)) = lower(btrim(new.actor_email))
          and m.is_test = true
      );
  elsif tg_table_name = 'commercial_access_requests' then
    new.is_test := coalesce(new.is_test, false) or public.commercial_is_test_identity(new.email, new.requester_name);
  end if;
  return new;
end
$$;

revoke all on function public.commercial_mark_test_row() from public, anon, authenticated;

drop trigger if exists commercial_members_mark_test on public.commercial_members;
create trigger commercial_members_mark_test
  before insert or update on public.commercial_members
  for each row execute function public.commercial_mark_test_row();

drop trigger if exists commercial_activity_mark_test on public.commercial_activity;
create trigger commercial_activity_mark_test
  before insert or update on public.commercial_activity
  for each row execute function public.commercial_mark_test_row();

do $$
begin
  if exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'commercial_access_requests'
  ) then
    execute 'drop trigger if exists commercial_access_requests_mark_test on public.commercial_access_requests';
    execute 'create trigger commercial_access_requests_mark_test before insert or update on public.commercial_access_requests for each row execute function public.commercial_mark_test_row()';
  end if;
end $$;

create or replace function public.commercial_record(p_deal uuid, p_kind text, p_summary text, p_visibility text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r text := coalesce(public.commercial_member_role(p_deal), 'system');
  t text;
  v_email text := public.commercial_jwt_email();
  v_name text := public.commercial_actor_name(p_deal);
  v_is_test boolean;
begin
  v_is_test := public.commercial_is_test_identity(v_email, v_name)
    or exists (
      select 1 from public.commercial_members m
      where m.deal_id = p_deal
        and lower(btrim(m.email)) = lower(btrim(v_email))
        and coalesce(m.is_test, false)
    );
  insert into commercial_activity (deal_id, actor_email, actor_role, actor_name, kind, summary, visibility, is_test)
  values (p_deal, v_email, r, v_name, p_kind, p_summary, p_visibility, v_is_test);
  select title into t from commercial_deals where id = p_deal;
  if r <> 'owner' and not v_is_test then
    perform public.commercial_push_alert(p_deal, coalesce(t, 'Oilgate Commercial'), p_summary, p_visibility);
  end if;
end
$$;
revoke execute on function public.commercial_record(uuid, text, text, text) from public, anon, authenticated;

create or replace function public.commercial_log_view(p_slug text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_slug text := lower(btrim(coalesce(p_slug, '')));
  v_deal_id uuid;
  v_role text;
  v_email text := public.commercial_jwt_email();
  v_is_test boolean;
begin
  if v_slug = '' or v_email = '' then
    return;
  end if;

  select d.id into v_deal_id
    from public.commercial_deals d
    where d.slug = v_slug;

  if v_deal_id is null then
    return;
  end if;

  v_role := public.commercial_member_role(v_deal_id);
  if v_role is null or v_role = 'owner' then
    return;
  end if;

  v_is_test := public.commercial_is_test_identity(v_email, '')
    or exists (
      select 1 from public.commercial_members m
      where m.deal_id = v_deal_id
        and lower(btrim(m.email)) = lower(btrim(v_email))
        and coalesce(m.is_test, false)
    );
  if v_is_test then
    return;
  end if;

  if exists (
    select 1
    from public.commercial_activity a
    where a.deal_id = v_deal_id
      and a.actor_email = v_email
      and a.kind = 'view'
      and a.created_at > now() - interval '1 hour'
  ) then
    return;
  end if;

  perform public.commercial_record(v_deal_id, 'view', 'opened the deal page', 'team');
end
$$;
revoke all on function public.commercial_log_view(text) from public, anon, authenticated;
grant execute on function public.commercial_log_view(text) to authenticated;

create or replace function public.commercial_signin_activity(p_deal uuid, p_limit int default 200)
returns table (email text, display_name text, role text, action text, at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_limit int := greatest(1, least(coalesce(p_limit, 200), 1000));
begin
  if not public.commercial_is_owner() then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  if p_deal is null then
    return;
  end if;

  return query
    with events as (
      select
        e.id,
        lower(btrim(coalesce(e.payload ->> 'actor_username', ''))) as ev_email,
        lower(btrim(coalesce(e.payload ->> 'actor_name', ''))) as ev_actor_name,
        e.payload ->> 'action' as ev_action,
        e.created_at as ev_at
      from auth.audit_log_entries e
      where e.payload ->> 'action' in ('login', 'user_signedup')
        and lower(btrim(coalesce(e.payload ->> 'actor_username', ''))) <> ''
        and lower(btrim(coalesce(e.payload ->> 'actor_username', ''))) <> 'service_role'
        and lower(btrim(coalesce(e.payload ->> 'actor_name', ''))) <> 'service_role'
        and position('@' in lower(btrim(coalesce(e.payload ->> 'actor_username', '')))) > 0
        and not public.commercial_is_test_identity(e.payload ->> 'actor_username', e.payload ->> 'actor_name')
    ),
    matched as (
      select
        ev.id,
        ev.ev_email,
        coalesce(nullif(btrim(m.display_name), ''), nullif(btrim(r.requester_name), ''), '') as ev_display_name,
        case
          when m.id is not null then m.role
          else 'requested ' || coalesce(nullif(btrim(r.requested_role), ''), 'access')
        end as ev_role,
        ev.ev_action,
        ev.ev_at
      from events ev
      left join public.commercial_members m
        on m.deal_id = p_deal
       and lower(btrim(m.email)) = ev.ev_email
      left join public.commercial_access_requests r
        on r.deal_id = p_deal
       and lower(btrim(r.email)) = ev.ev_email
      where (m.id is not null or r.id is not null)
        and not coalesce(m.is_test, false)
        and not coalesce(r.is_test, false)
        and not public.commercial_is_test_identity(
          ev.ev_email,
          coalesce(nullif(btrim(m.display_name), ''), nullif(btrim(r.requester_name), ''), '')
        )
        and not exists (
          select 1
          from public.commercial_owners o
          where lower(btrim(o.email)) = ev.ev_email
        )
    ),
    deduped as (
      select
        mt.ev_email,
        mt.ev_display_name,
        mt.ev_role,
        mt.ev_action,
        mt.ev_at,
        lag(mt.ev_at) over (
          partition by mt.ev_email, mt.ev_action
          order by mt.ev_at desc, mt.id desc
        ) as newer_at
      from matched mt
    )
    select
      d.ev_email as email,
      d.ev_display_name as display_name,
      d.ev_role as role,
      d.ev_action as action,
      d.ev_at as at
    from deduped d
    where d.newer_at is null
       or (d.newer_at - d.ev_at) > interval '5 seconds'
    order by d.ev_at desc
    limit v_limit;
end
$$;
revoke all on function public.commercial_signin_activity(uuid, int) from public, anon, authenticated;
grant execute on function public.commercial_signin_activity(uuid, int) to authenticated;

create or replace function public.commercial_realtor_seller_activity(p_deal uuid, p_limit int default 100)
returns table (kind text, display_name text, summary text, at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_limit int := greatest(1, least(coalesce(p_limit, 100), 1000));
  v_me text := public.commercial_jwt_email();
begin
  if p_deal is null or public.commercial_member_role(p_deal) is distinct from 'realtor' then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  return query
    with sellers as (
      select
        lower(btrim(m.email)) as email,
        coalesce(nullif(btrim(m.display_name), ''), nullif(btrim(d.seller_name), ''), 'Seller') as seller_name
      from public.commercial_members m
      join public.commercial_deals d on d.id = m.deal_id
      where m.deal_id = p_deal
        and m.role = 'seller'
        and not coalesce(m.is_test, false)
        and not public.commercial_is_test_identity(m.email, m.display_name)
        and not exists (
          select 1
          from public.commercial_owners o
          where lower(btrim(o.email)) = lower(btrim(m.email))
        )
    ),
    raw_signins as (
      select
        e.id,
        lower(btrim(coalesce(e.payload ->> 'actor_username', ''))) as ev_email,
        e.payload ->> 'action' as ev_action,
        e.created_at as ev_at
      from auth.audit_log_entries e
      where e.payload ->> 'action' in ('login', 'user_signedup')
        and lower(btrim(coalesce(e.payload ->> 'actor_username', ''))) <> ''
        and lower(btrim(coalesce(e.payload ->> 'actor_username', ''))) <> 'service_role'
        and lower(btrim(coalesce(e.payload ->> 'actor_name', ''))) <> 'service_role'
        and position('@' in lower(btrim(coalesce(e.payload ->> 'actor_username', '')))) > 0
        and not public.commercial_is_test_identity(e.payload ->> 'actor_username', e.payload ->> 'actor_name')
    ),
    matched_signins as (
      select
        rs.id,
        rs.ev_email,
        s.seller_name,
        rs.ev_action,
        rs.ev_at,
        lag(rs.ev_at) over (
          partition by rs.ev_email, rs.ev_action
          order by rs.ev_at desc, rs.id desc
        ) as newer_at
      from raw_signins rs
      join sellers s on s.email = rs.ev_email
    ),
    signins as (
      select
        case when ms.ev_action = 'user_signedup' then 'signup' else 'signin' end as kind,
        ms.seller_name as display_name,
        case when ms.ev_action = 'user_signedup' then 'Signed up' else 'Signed in' end as summary,
        ms.ev_at as at
      from matched_signins ms
      where ms.newer_at is null
         or (ms.newer_at - ms.ev_at) > interval '5 seconds'
    ),
    views as (
      select
        'view'::text as kind,
        coalesce(nullif(btrim(a.actor_name), ''), s.seller_name) as display_name,
        'Opened the seller page'::text as summary,
        a.created_at as at
      from public.commercial_activity a
      join sellers s on s.email = lower(btrim(a.actor_email))
      where a.deal_id = p_deal
        and a.actor_role = 'seller'
        and a.kind = 'view'
        and not coalesce(a.is_test, false)
        and not public.commercial_is_test_identity(a.actor_email, a.actor_name)
    ),
    messages as (
      select
        'message'::text as kind,
        coalesce(nullif(btrim(msg.author_name), ''), s.seller_name) as display_name,
        'Wrote' || coalesce(' (' || nullif(btrim(msg.topic), '') || ')', '') || ': ' || left(msg.body, 140) as summary,
        msg.created_at as at
      from public.commercial_messages msg
      join sellers s on s.email = lower(btrim(msg.author_email))
      left join public.commercial_conversations c
        on c.id = msg.conversation_id
       and c.deal_id = p_deal
      where msg.deal_id = p_deal
        and msg.author_role = 'seller'
        and not public.commercial_is_test_identity(msg.author_email, msg.author_name)
        and (
          (msg.conversation_id is not null and c.id is not null and v_me = any (c.participants))
          or (msg.conversation_id is null and msg.channel = 'seller')
        )
    )
    select combined.kind, combined.display_name, combined.summary, combined.at
    from (
      select * from signins
      union all
      select * from views
      union all
      select * from messages
    ) combined
    order by combined.at desc
    limit v_limit;
end
$$;
revoke all on function public.commercial_realtor_seller_activity(uuid, int) from public, anon, authenticated;
grant execute on function public.commercial_realtor_seller_activity(uuid, int) to authenticated;

-- ============================================================================
-- 2. Section E: Photo visibility & defaults
-- ============================================================================
drop policy if exists uploads_read on public.commercial_uploads;
create policy uploads_read on public.commercial_uploads for select using (
  (public.commercial_member_role(deal_id) = any (array['owner'::text, 'guest'::text]))
  or (uploaded_by_email = public.commercial_jwt_email())
  or ((kind = 'photo'::text) and (public.commercial_member_role(deal_id) = any (array['lender'::text, 'reviewer'::text, 'realtor'::text, 'viewer'::text, 'guest'::text])))
  or ((public.commercial_member_role(deal_id) = any (array['seller'::text, 'realtor'::text])) and (visibility = 'seller'::text))
  or ((public.commercial_member_role(deal_id) = 'lead_guest'::text) and (kind = 'photo'::text) and (featured = true) and ((visibility = 'seller'::text) or ('viewer'::text = any (audience))))
  or ((public.commercial_member_role(deal_id) = any (array['reviewer'::text, 'lender'::text, 'viewer'::text, 'realtor'::text])) and (public.commercial_member_role(deal_id) = any (audience)))
);

alter table public.commercial_walkthrough_photos
  alter column share_seller set default true;

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'commercial_walkthrough_videos' and column_name = 'share_seller'
  ) then
    execute 'alter table public.commercial_walkthrough_videos alter column share_seller set default true';
  end if;
end $$;

do $$
declare
  v_deal_id uuid;
begin
  select d.id into v_deal_id from public.commercial_deals d where d.slug = 'charlotte' limit 1;
  if v_deal_id is not null then
    update public.commercial_walkthrough_photos
       set share_seller = true
     where deal_id = v_deal_id
       and share_seller is distinct from true;

    update public.commercial_walkthrough_videos
       set share_seller = true
     where deal_id = v_deal_id
       and share_seller is distinct from true;

    update public.commercial_uploads
       set visibility = 'seller'
     where deal_id = v_deal_id
       and kind = 'photo'
       and visibility is distinct from 'seller';
  end if;
end $$;

-- ============================================================================
-- 3. Section G: Water bill-back counts + laundry $2+$2=$4 + zero Upside
-- ============================================================================
create or replace function commercial_access_private.canonical_upside(
  p_base jsonb,
  p_plan jsonb default null,
  p_guide jsonb default null
)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select null::jsonb;
$$;
revoke all on function commercial_access_private.canonical_upside(jsonb, jsonb, jsonb) from public, anon, authenticated;

create or replace function commercial_access_private.compute_opex_view(
  p_opex jsonb,
  p_units numeric,
  p_rented numeric,
  p_gross_mo numeric,
  p_apply_vacancy boolean,
  p_cap_rate numeric,
  p_laundry jsonb default null
)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_units numeric := greatest(0, coalesce(p_units, 10));
  v_rented numeric := greatest(0, least(greatest(0, coalesce(p_units, 10)), coalesce(p_rented, p_units)));
  v_base_gross_mo numeric := greatest(0, coalesce(p_gross_mo, 0));
  v_wifi_add_unit numeric := greatest(0, coalesce((p_opex->>'wifiRentAddPerUnit')::numeric, 0));
  v_wifi_add_mo numeric := case when v_base_gross_mo > 0 then v_rented * v_wifi_add_unit else 0 end;
  v_gross_mo numeric := v_base_gross_mo + v_wifi_add_mo;
  v_gross_yr numeric := v_gross_mo * 12.0;
  v_vac_pct numeric := greatest(0, coalesce((p_opex->>'vacancyPct')::numeric, 0));
  v_vac_yr numeric := case when coalesce(p_apply_vacancy, true) then v_gross_yr * (v_vac_pct / 100.0) else 0 end;
  v_eff_yr numeric := v_gross_yr - v_vac_yr;
  v_eff_mo numeric := v_eff_yr / 12.0;

  v_taxes numeric := greatest(0, coalesce((p_opex->>'taxesAnnual')::numeric, 0));
  v_ins numeric := greatest(0, coalesce((p_opex->>'insuranceAnnual')::numeric, 0));
  v_water numeric := greatest(0, coalesce((p_opex->>'waterSewerTrashAnnual')::numeric, 0));
  v_wb_pct numeric := greatest(0, least(100, coalesce((p_opex->>'waterBillBackPct')::numeric, 0)));
  v_wb_yr numeric := case when v_units > 0 then v_water * (v_wb_pct / 100.0) * (v_rented / v_units) else 0 end;
  v_wb_mo numeric := v_wb_yr / 12.0;
  v_wb_unit_mo numeric := case when v_units > 0 then (v_water * (v_wb_pct / 100.0)) / v_units / 12.0 else 0 end;
  v_common_util numeric := greatest(0, coalesce((p_opex->>'commonAreaUtilitiesAnnual')::numeric, 0));
  v_res_unit numeric := greatest(0, coalesce((p_opex->>'reservesPerUnitAnnual')::numeric, 0));
  v_res_yr numeric := v_rented * v_res_unit;
  v_rm_pct numeric := greatest(0, coalesce((p_opex->>'repairsMaintPct')::numeric, 0));
  v_rm_yr numeric := v_gross_yr * (v_rm_pct / 100.0);
  v_mgmt_flat numeric := greatest(0, coalesce((p_opex->>'mgmtHelpAnnual')::numeric, 0));
  v_mgmt_pct numeric := greatest(0, coalesce((p_opex->>'mgmtHelpPct')::numeric, 0));
  v_mgmt_yr numeric := case when v_mgmt_flat > 0 then v_mgmt_flat else v_gross_yr * (v_mgmt_pct / 100.0) end;
  v_wifi numeric := greatest(0, coalesce((p_opex->>'wifiAnnual')::numeric, 0));
  v_wifi_label text := coalesce(nullif(btrim(coalesce(p_opex->>'wifiLabel', '')), ''), 'Wi-Fi (smart locks)');
  v_cam numeric := greatest(0, coalesce((p_opex->>'camerasAnnual')::numeric, 0));
  v_reg_unit numeric := greatest(0, coalesce((p_opex->>'rentalRegPerUnitAnnual')::numeric, 0));
  v_reg_yr numeric := v_units * v_reg_unit;
  v_snow numeric := greatest(0, coalesce((p_opex->>'snowLawnAnnual')::numeric, 0));

  v_costs_yr numeric := v_taxes + v_ins + v_water + v_common_util + v_res_yr + v_rm_yr + v_mgmt_yr + v_wifi + v_cam + v_reg_yr + v_snow;
  v_costs_mo numeric := v_costs_yr / 12.0;

  v_l_enabled boolean := (p_laundry is not null and jsonb_typeof(p_laundry) = 'object' and coalesce((p_laundry->>'enabled')::boolean, false));
  v_l_stacks numeric := greatest(0, coalesce((p_laundry->>'stacks')::numeric, 0));
  v_l_price numeric := greatest(0, coalesce((p_laundry->>'pricePerLoad')::numeric, 0));
  v_l_lpw numeric := greatest(0, coalesce((p_laundry->>'loadsPerUnitPerWeek')::numeric, 0));
  v_l_util numeric := greatest(0, coalesce((p_laundry->>'utilityPerLoad')::numeric, 0));
  v_l_cshare numeric := greatest(0, least(100, coalesce((p_laundry->>'cardSharePct')::numeric, 0)));
  v_l_cfee numeric := greatest(0, coalesce((p_laundry->>'cardFeePct')::numeric, 0));
  v_l_rfees numeric := greatest(0, coalesce((p_laundry->>'readerFeesAnnual')::numeric, 0));
  v_l_rep numeric := greatest(0, coalesce((p_laundry->>'repairsPerStackAnnual')::numeric, 0));
  v_l_loads numeric := case when v_l_enabled then v_rented * v_l_lpw * 52.0 else 0 end;
  v_l_gross numeric := v_l_loads * v_l_price;
  v_l_util_yr numeric := case when v_l_enabled then v_l_loads * v_l_util else 0 end;
  v_l_proc_yr numeric := case when v_l_enabled then v_l_gross * (v_l_cshare / 100.0) * (v_l_cfee / 100.0) else 0 end;
  v_l_fees_yr numeric := case when v_l_enabled then v_l_proc_yr + v_l_rfees else 0 end;
  v_l_rep_yr numeric := case when v_l_enabled then v_l_stacks * v_l_rep else 0 end;
  v_l_costs numeric := v_l_util_yr + v_l_fees_yr + v_l_rep_yr;
  v_l_net numeric := v_l_gross - v_l_costs;

  v_noi_yr numeric := v_eff_yr + v_wb_yr + v_l_net - v_costs_yr;
  v_noi_mo numeric := v_noi_yr / 12.0;
  v_cap numeric := case when coalesce(p_cap_rate, 0) > 0 then p_cap_rate else 9 end;
  v_val numeric := greatest(0, v_noi_yr / (v_cap / 100.0));

  v_src jsonb := coalesce(p_opex->'sources', '{}'::jsonb);
  v_overlay jsonb := '[]'::jsonb;
  v_line text;
  v_s text;
  v_vac_line text := null;
  v_wb_label text := 'Water bill-back (' || commercial_access_private.fmt_money(v_wb_unit_mo) || '/unit/mo)';
begin
  if p_opex is null or jsonb_typeof(p_opex) <> 'object' then
    return null;
  end if;

  v_s := nullif(btrim(coalesce(v_src->>'taxes', '')), '');
  v_overlay := v_overlay || jsonb_build_array('Property taxes: ' || commercial_access_private.fmt_money(v_taxes / 12.0) || '/mo (' || commercial_access_private.fmt_money(v_taxes) || '/yr)' || coalesce(' — ' || v_s, ''));

  v_s := nullif(btrim(coalesce(v_src->>'insurance', '')), '');
  v_overlay := v_overlay || jsonb_build_array('Insurance: ' || commercial_access_private.fmt_money(v_ins / 12.0) || '/mo (' || commercial_access_private.fmt_money(v_ins) || '/yr)' || coalesce(' — ' || v_s, ''));

  v_s := nullif(btrim(coalesce(v_src->>'waterSewerTrash', '')), '');
  v_overlay := v_overlay || jsonb_build_array('Water, sewer and trash: ' || commercial_access_private.fmt_money(v_water / 12.0) || '/mo (' || commercial_access_private.fmt_money(v_water) || '/yr)' || coalesce(' — ' || v_s, ''));

  if v_common_util > 0 then
    v_s := nullif(btrim(coalesce(v_src->>'commonAreaUtilities', '')), '');
    v_overlay := v_overlay || jsonb_build_array('Common-area gas & electric: ' || commercial_access_private.fmt_money(v_common_util / 12.0) || '/mo (' || commercial_access_private.fmt_money(v_common_util) || '/yr)' || coalesce(' — ' || v_s, ''));
  end if;

  v_s := nullif(btrim(coalesce(v_src->>'reserves', '')), '');
  v_line := case when v_rented < v_units then 'Reserves (' || round(v_rented) || ' rented)' else 'Reserves (CapEx)' end;
  v_overlay := v_overlay || jsonb_build_array(v_line || ': ' || commercial_access_private.fmt_money(v_res_yr / 12.0) || '/mo (' || commercial_access_private.fmt_money(v_res_yr) || '/yr)' || coalesce(' — ' || v_s, ''));

  if v_rm_yr > 0 then
    v_s := nullif(btrim(coalesce(v_src->>'repairsMaint', '')), '');
    v_overlay := v_overlay || jsonb_build_array('Repairs & maintenance (' || v_rm_pct || '%): ' || commercial_access_private.fmt_money(v_rm_yr / 12.0) || '/mo (' || commercial_access_private.fmt_money(v_rm_yr) || '/yr)' || coalesce(' — ' || v_s, ''));
  end if;

  if v_mgmt_yr > 0 then
    v_s := nullif(btrim(coalesce(v_src->>'mgmtHelp', '')), '');
    v_line := case when v_mgmt_flat > 0 then 'Management help' else 'Management help (' || v_mgmt_pct || '%)' end;
    v_overlay := v_overlay || jsonb_build_array(v_line || ': ' || commercial_access_private.fmt_money(v_mgmt_yr / 12.0) || '/mo (' || commercial_access_private.fmt_money(v_mgmt_yr) || '/yr)' || coalesce(' — ' || v_s, ''));
  end if;

  if v_wifi > 0 then
    v_s := nullif(btrim(coalesce(v_src->>'wifi', '')), '');
    v_overlay := v_overlay || jsonb_build_array(v_wifi_label || ': ' || commercial_access_private.fmt_money(v_wifi / 12.0) || '/mo (' || commercial_access_private.fmt_money(v_wifi) || '/yr)' || coalesce(' — ' || v_s, ''));
  end if;

  if v_cam > 0 then
    v_s := nullif(btrim(coalesce(v_src->>'cameras', '')), '');
    v_overlay := v_overlay || jsonb_build_array('Cameras: ' || commercial_access_private.fmt_money(v_cam / 12.0) || '/mo (' || commercial_access_private.fmt_money(v_cam) || '/yr)' || coalesce(' — ' || v_s, ''));
  end if;

  if v_reg_yr > 0 then
    v_s := nullif(btrim(coalesce(v_src->>'rentalReg', '')), '');
    v_overlay := v_overlay || jsonb_build_array('Rental registration: ' || commercial_access_private.fmt_money(v_reg_yr / 12.0) || '/mo (' || commercial_access_private.fmt_money(v_reg_yr) || '/yr)' || coalesce(' — ' || v_s, ''));
  end if;

  if v_snow > 0 then
    v_s := nullif(btrim(coalesce(v_src->>'snowLawn', '')), '');
    v_overlay := v_overlay || jsonb_build_array('Snow and lawn: ' || commercial_access_private.fmt_money(v_snow / 12.0) || '/mo (' || commercial_access_private.fmt_money(v_snow) || '/yr)' || coalesce(' — ' || v_s, ''));
  end if;

  v_overlay := v_overlay || jsonb_build_array('Total operating costs: ' || commercial_access_private.fmt_money(v_costs_mo) || '/mo (' || commercial_access_private.fmt_money(v_costs_yr) || '/yr).');

  if v_wb_yr > 0 then
    v_overlay := v_overlay || jsonb_build_array(v_wb_label || ': +' || commercial_access_private.fmt_money(v_wb_mo) || '/mo (+' || commercial_access_private.fmt_money(v_wb_yr) || '/yr).');
  end if;

  if v_l_enabled and v_l_net <> 0 then
    v_overlay := v_overlay || jsonb_build_array('Laundry net income ($2 wash + $2 dry = $4/load): +' || commercial_access_private.fmt_money(v_l_net / 12.0) || '/mo (+' || commercial_access_private.fmt_money(v_l_net) || '/yr).');
  end if;

  if coalesce(p_apply_vacancy, true) then
    v_s := nullif(btrim(coalesce(v_src->>'vacancy', '')), '');
    v_vac_line := 'Less ' || v_vac_pct || '% vacancy: ' || commercial_access_private.fmt_money(v_eff_mo) || '/mo' || coalesce(' (' || v_s || ')', '');
  end if;

  return jsonb_build_object(
    'baseGrossMo', v_base_gross_mo,
    'wifiRentAddPerUnit', v_wifi_add_unit,
    'wifiRentAddMo', v_wifi_add_mo,
    'grossMo', v_gross_mo,
    'rentMo', v_eff_mo,
    'waterBillBackPct', v_wb_pct,
    'waterBillBackUnitMo', v_wb_unit_mo,
    'waterBillBackMo', v_wb_mo,
    'waterBillBackYr', v_wb_yr,
    'costsMo', v_costs_mo,
    'costsYr', v_costs_yr,
    'netYr', v_noi_yr,
    'noiMo', v_noi_mo,
    'value', v_val,
    'vacancyPct', v_vac_pct,
    'laundryNetYr', v_l_net,
    'laundryNetMo', v_l_net / 12.0,
    'laundryGrossYr', v_l_gross,
    'laundryCostsYr', v_l_costs,
    'laundryLoadsYr', v_l_loads,
    'laundry', case when v_l_enabled then jsonb_build_object(
      'enabled', true,
      'loadsYr', v_l_loads,
      'grossYr', v_l_gross,
      'grossMo', v_l_gross / 12.0,
      'utilYr', v_l_util_yr,
      'feesYr', v_l_fees_yr,
      'repairsYr', v_l_rep_yr,
      'costsYr', v_l_costs,
      'costsMo', v_l_costs / 12.0,
      'netYr', v_l_net,
      'netMo', v_l_net / 12.0
    ) else null end,
    'costsOverlay', v_overlay,
    'vacancyOverlayLine', v_vac_line
  );
end
$$;
revoke all on function commercial_access_private.compute_opex_view(jsonb, numeric, numeric, numeric, boolean, numeric, jsonb) from public, anon, authenticated;

-- Refresh apply_opex_to_guide to strip upside and propagate waterBillBackMo/Yr in views & grid overlays.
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

  v_opex := v_opex - 'upside';
  g := g - 'upside';
  g := jsonb_set(g, '{opex}', v_opex, true);
  if v_laundry is not null then
    g := jsonb_set(g, '{laundry}', v_laundry, true);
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
      'waterBillBackMo', coalesce((v_asis_c->>'waterBillBackMo')::numeric, 0),
      'costsMo', (v_asis_c->>'costsMo')::numeric,
      'laundryNetYr', (v_asis_c->>'laundryNetYr')::numeric,
      'netYr', (v_asis_c->>'netYr')::numeric,
      'value', (v_asis_c->>'value')::numeric,
      'allIn', v_buyout,
      'rentOverlay', jsonb_build_array(round(v_asis_rented) || ' of ' || round(v_units) || ' rented today'),
      'costsOverlay', v_asis_c->'costsOverlay',
      'netOverlay', jsonb_build_array('(' || commercial_access_private.fmt_money((v_asis_c->>'rentMo')::numeric) ||
        case when coalesce((v_asis_c->>'waterBillBackYr')::numeric, 0) <> 0 then ' + ' || commercial_access_private.fmt_money((v_asis_c->>'waterBillBackMo')::numeric) || ' water' else '' end ||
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
      'waterBillBackMo', coalesce((v_after_c->>'waterBillBackMo')::numeric, 0),
      'costsMo', (v_after_c->>'costsMo')::numeric,
      'laundryNetYr', (v_after_c->>'laundryNetYr')::numeric,
      'netYr', (v_after_c->>'netYr')::numeric,
      'value', (v_after_c->>'value')::numeric,
      'allIn', v_all_in,
      'rentOverlay', jsonb_build_array(v_after_rent_line, v_after_c->>'vacancyOverlayLine'),
      'costsOverlay', v_after_c->'costsOverlay',
      'netOverlay', jsonb_build_array('(' || commercial_access_private.fmt_money((v_after_c->>'rentMo')::numeric) ||
        case when coalesce((v_after_c->>'waterBillBackYr')::numeric, 0) <> 0 then ' + ' || commercial_access_private.fmt_money((v_after_c->>'waterBillBackMo')::numeric) || ' water' else '' end ||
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
      'waterBillBackMo', coalesce((v_mkt_c->>'waterBillBackMo')::numeric, 0),
      'costsMo', (v_mkt_c->>'costsMo')::numeric,
      'laundryNetYr', (v_mkt_c->>'laundryNetYr')::numeric,
      'netYr', (v_mkt_c->>'netYr')::numeric,
      'value', (v_mkt_c->>'value')::numeric,
      'allIn', v_all_in,
      'rentOverlay', v_mkt_rent_overlay,
      'costsOverlay', v_mkt_c->'costsOverlay',
      'netOverlay', jsonb_build_array('(' || commercial_access_private.fmt_money((v_mkt_c->>'rentMo')::numeric) ||
        case when coalesce((v_mkt_c->>'waterBillBackYr')::numeric, 0) <> 0 then ' + ' || commercial_access_private.fmt_money((v_mkt_c->>'waterBillBackMo')::numeric) || ' water' else '' end ||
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
          case when coalesce((v_row_c->>'waterBillBackMo')::numeric, 0) <> 0 then 'Water bill-back: +' || commercial_access_private.fmt_money((v_row_c->>'waterBillBackMo')::numeric) || '/mo' end,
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
    g := jsonb_set(g, '{rentValue}', (g->'rentValue') - 'upside', true);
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
        'laundry', v_laundry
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

-- Update plan_opex('charlotte') so fallback matches waterBillBackPct=75 and zero upside.
create or replace function commercial_access_private.plan_opex(p_slug text)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case when lower(coalesce(p_slug, '')) = 'charlotte' then jsonb_build_object(
    'taxesAnnual', 13544,
    'insuranceAnnual', 6500,
    'waterSewerTrashAnnual', 12000,
    'waterBillBackPct', 75,
    'commonAreaUtilitiesAnnual', 1800,
    'reservesPerUnitAnnual', 450,
    'vacancyPct', 5,
    'repairsMaintPct', 8,
    'mgmtHelpPct', 0,
    'mgmtHelpAnnual', 1200,
    'wifiAnnual', 1140,
    'wifiLabel', 'Building internet (Spectrum Business)',
    'wifiRentAddPerUnit', 30,
    'camerasAnnual', 200,
    'rentalRegPerUnitAnnual', 15,
    'snowLawnAnnual', 3000,
    'sources', jsonb_build_object(
      'taxes', '2025 county bill',
      'vacancy', '5% of rent',
      'reserves', 'CapEx / replacement reserves ($450/unit/yr; no separate 8% CapEx)',
      'repairsMaint', '8% of rent',
      'mgmtHelp', 'Flat $100/mo ($1,200/yr) — owner assumption',
      'waterSewerTrash', 'Trash is billed with water; second dumpster = $0',
      'waterBillBack', 'Ohio allows lease-based water bill-back (75% of water/sewer = $75/unit/mo)',
      'commonAreaUtilities', 'Estimate until house-meter bills are read; tenants pay their own unit heat; laundry gas/electric counted per load.',
      'wifi', 'Spectrum Business ($95/mo full rate after 12-month promo; promo pricing during first year)',
      'cameras', 'Wyze Cam Unlimited Pro',
      'rentalReg', 'City of Akron ($15/unit/yr)',
      'snowLawn', 'Snow and lawn',
      'refiFees', 'Owner''s 4 Flippin refinance closing statements (~$15,000 flat)'
    )
  ) else null::jsonb end;
$$;
revoke all on function commercial_access_private.plan_opex(text) from public, anon, authenticated;

-- Extend seller_note_ledger to accept optional full opex JSONB & rentPerUnit for canonical building bills and water bill-back.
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
  v_opex_row jsonb;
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

    v_opex_row := commercial_access_private.compute_opex_view(
      p_opex,
      10,
      v_rented_units,
      v_rented_units * greatest(0, coalesce(p_base_unit_rent, 0)),
      false,
      9,
      null
    );
    v_rent_in := coalesce((v_opex_row->>'rentMo')::numeric, v_rented_units * greatest(0, coalesce(p_effective_unit_rent, 0)))
               + coalesce((v_opex_row->>'waterBillBackMo')::numeric, 0);
    v_bills := coalesce((v_opex_row->>'costsMo')::numeric, 0)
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
revoke all on function commercial_access_private.seller_note_ledger_opex(numeric, numeric, numeric, numeric, numeric, boolean, numeric, numeric, jsonb, numeric, jsonb, int) from public, anon, authenticated;

-- ============================================================================
-- 4. Update Charlotte DB state (models, plan, lead offer 8%, seller_summary, execution_steps)
-- ============================================================================
do $$
declare
  v_deal_id uuid;
  v_plan_raw text;
  v_plan jsonb := '{}'::jsonb;
  v_base jsonb := '{}'::jsonb;
  v_opex jsonb;
  v_laundry jsonb;
  v_budgets jsonb;
  v_after_c jsonb;
  v_full_opex_row jsonb;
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
  v_row_opex jsonb;
  v_rent_in numeric;
  v_bills_row numeric;
  v_bills_paid numeric;
  v_note_paid numeric;
  v_reno_paid numeric;
  v_waits numeric;
  v_covered text;
  v_wb_mo numeric;
  v_exec_steps jsonb;
  v_sc jsonb;
begin
  select d.id, coalesce(d.seller_content, '{}'::jsonb)
    into v_deal_id, v_sc
    from public.commercial_deals d
   where d.slug = 'charlotte'
   limit 1;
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
  v_opex := (v_opex - 'upside') || jsonb_build_object(
    'waterBillBackPct', 75,
    'sources', (coalesce(v_opex->'sources', '{}'::jsonb)) || jsonb_build_object(
      'waterBillBack', 'Ohio allows lease-based water bill-back (75% of water/sewer = $75/unit/mo)'
    )
  );

  v_laundry := coalesce(commercial_access_private.canonical_laundry(v_base, v_plan, null), '{}'::jsonb);
  if v_laundry <> '{}'::jsonb then
    v_laundry := v_laundry || jsonb_build_object(
      'sources', (coalesce(v_laundry->'sources', '{}'::jsonb)) || jsonb_build_object(
        'revenue', '$2 wash + $2 dry = $4/load × 3 loads/unit/week × 52 wks (owner benchmark)'
      )
    );
  end if;

  v_budgets := commercial_access_private.plan_step_budgets('charlotte');
  v_total_budget := coalesce((v_budgets->>'total')::numeric, 0);
  v_cont := coalesce((v_budgets->>'contingency')::numeric, (v_plan->>'contingency')::numeric, 0);
  v_rehab_sub := greatest(0, v_total_budget - v_cont);
  v_rent := greatest(0, coalesce((v_base->>'rent')::numeric, 1000));
  v_wifi_add := greatest(0, coalesce((v_opex->>'wifiRentAddPerUnit')::numeric, 0));
  v_eff_rent := case when v_rent > 0 then v_rent + v_wifi_add else 0 end;
  v_empty_util_mo := greatest(0, coalesce((v_base->>'emptyUnitUtilMo')::numeric, 0));
  v_refi_month := greatest(1, coalesce((v_plan->>'refiMonth')::int, 12));

  v_after_c := commercial_access_private.compute_opex_view(
    v_opex,
    10,
    10,
    10 * v_rent,
    true,
    coalesce((v_base->>'valueCapRate')::numeric, 9),
    case when v_laundry <> '{}'::jsonb then v_laundry else null end
  );

  v_base := (v_base - 'upside') || jsonb_build_object(
    'opex', v_opex,
    'value', round((v_after_c->>'value')::numeric),
    'valueSource', 'Value by income from operating costs, water bill-back & laundry: '
      || commercial_access_private.fmt_money((v_after_c->>'netYr')::numeric)
      || '/yr NOI ÷ ' || coalesce((v_base->>'valueCapRate')::numeric, 9) || '% cap rate = '
      || commercial_access_private.fmt_money((v_after_c->>'value')::numeric) || '.'
  );
  if v_laundry <> '{}'::jsonb then
    v_base := jsonb_set(v_base, '{laundry}', v_laundry, true);
  end if;

  update public.commercial_models
     set base = v_base,
         updated_at = now()
   where deal_id = v_deal_id;

  v_plan := (v_plan - 'upside') || jsonb_build_object(
    'opex', v_opex,
    'sellerLoanRate', 8
  );
  if v_laundry <> '{}'::jsonb then
    v_plan := jsonb_set(v_plan, '{laundry}', v_laundry, true);
  end if;

  update public.commercial_settings
     set value = v_plan::text,
         updated_at = now()
   where key = 'deal_plan:charlotte';

  -- Section H: Update execution_steps with explicit Cost labels & Weeks 2-3 cost reference
  v_exec_steps := jsonb_build_array(
    jsonb_build_object(
      'key', 'week1_secure_and_start',
      'week', 'Week 1',
      'title', 'Secure, start near-ready units & launch laundry',
      'budgetKey', 'week1',
      'items', jsonb_build_array(
        jsonb_build_object('text', 'Cost — Doors, locks, cameras', 'budgetKey', 'security'),
        jsonb_build_object('text', 'Cost — Start near-ready units 5, 8, 1, 2', 'budgetKey', 'nearReadyUnits'),
        jsonb_build_object('text', 'Cost — Launch laundry (2 stacked sets: coins, tap/card, bills)', 'budgetKey', 'laundry'),
        jsonb_build_object('text', 'Cost — Paperwork & permits', 'budgetKey', 'paperwork'),
        jsonb_build_object('text', 'Cost — Unit 3 cash for keys or court removal', 'budgetKey', 'eviction'),
        jsonb_build_object(
          'text', 'Unit 10: confirm tenant status; start removal only if needed',
          'showZero', true,
          'zeroText', 'Cost: $0 unless needed',
          'overlay', jsonb_build_array('Occupancy and lease status are verified in Week 1. No eviction cost unless formal removal is required.')
        )
      )
    ),
    jsonb_build_object(
      'key', 'weeks2_3_empty_and_first',
      'week', 'Weeks 2-3',
      'title', 'First tenant moves in; units 3 and 9 empty',
      'detail', 'First tenant moves in Week 2 (Week 3 hard deadline). Unit 9 moves out; Unit 3 removal ($2,750 eviction budget in Week 1) wraps up by Week 3. Unit turnovers counted in the Week 1 ($7,000) & Weeks 2 onward ($67,000) repair budgets.'
    ),
    jsonb_build_object(
      'key', 'weeks2_onward_bigger_units',
      'week', 'Weeks 2 onward',
      'title', 'Bigger units & building systems',
      'budgetKey', 'week2Onward',
      'items', jsonb_build_array(
        jsonb_build_object('text', 'Cost — Bigger units 7, 6, 3, 10, then 4 (full gut)', 'budgetKey', 'biggerUnits'),
        jsonb_build_object('text', 'Cost — Plumbing, heat, electric, exterior, Wi-Fi APs, 10 cages & 10 spots', 'budgetKey', 'building')
      )
    ),
    jsonb_build_object(
      'key', 'as_each_unit_finishes',
      'week', 'As each unit finishes',
      'title', 'Inspect, lease, collect & update here',
      'detail', 'Lease-up cost: $1,000 across listings, showings & inspections per finished unit milestone; units leased to screened long-term tenants and rents posted here.',
      'budgetKey', 'leaseUp'
    ),
    jsonb_build_object(
      'key', 'within_1_year_payoff',
      'week', 'Within the 1-year renovation loan',
      'title', 'Your renovation loan is paid off in full.'
    )
  );

  update public.commercial_deals
     set seller_content = v_sc || jsonb_build_object('execution_steps', v_exec_steps)
   where id = v_deal_id;

  -- Rebuild Charlotte lead wrap seller_summary from canonical compute_opex_view & stored inputs
  v_full_opex_row := commercial_access_private.compute_opex_view(v_opex, 10, 10, 10 * v_rent, false, 9, null);
  v_bills_mo := coalesce((v_full_opex_row->>'costsMo')::numeric, 0);
  v_bills_overlay := coalesce(v_full_opex_row->'costsOverlay', '[]'::jsonb);
  -- Remove summary/laundry lines from bills overlay and append fixed vs variable note + bills rule
  v_bills_overlay := (
    select jsonb_agg(val)
    from jsonb_array_elements_text(v_bills_overlay) val
    where val not like 'Water bill-back%'
      and val not like 'Laundry net%'
  );
  v_bills_overlay := coalesce(v_bills_overlay, '[]'::jsonb) || jsonb_build_array(
    'Rent pays these building operating bills first, before your monthly payment. Any unpaid part while units fill is added to what you are paid back at the end.'
  );

  -- Rebuild Charlotte lead wrap seller_summary preserving stored purchase-note rate (H-HOLD: 6.5%, 25yr)
  for v_offer in
    select o.id, o.is_lead, o.inputs, o.seller_summary
      from public.commercial_offers o
     where o.deal_id = v_deal_id
       and o.structure = 'wrap'
       and o.is_lead = true
  loop
    v_inputs := coalesce(v_offer.inputs, '{}'::jsonb);
    v_ss := coalesce(v_offer.seller_summary, '{}'::jsonb) - 'upside';
    v_guide := coalesce(v_ss->'guide', '{}'::jsonb) - 'upside';
    v_rf := coalesce(v_guide->'refi', '{}'::jsonb);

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

    v_rows := '[]'::jsonb;
    v_covered_at := null;
    for v_idx in 0..10 loop
      v_row_opex := commercial_access_private.compute_opex_view(v_opex, 10, v_idx, v_idx * v_rent, false, 9, null);
      v_wb_mo := coalesce((v_row_opex->>'waterBillBackMo')::numeric, 0);
      v_rent_in := coalesce((v_row_opex->>'rentMo')::numeric, v_idx * v_eff_rent) + v_wb_mo;
      v_bills_row := coalesce((v_row_opex->>'costsMo')::numeric, 0) + (10 - v_idx) * v_empty_util_mo;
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
        'billsLines', jsonb_build_array(
          'Building operating bills (' || v_idx || ' rented): ' || commercial_access_private.fmt_money(v_bills_row) || '/mo',
          'Paid from rent: ' || commercial_access_private.fmt_money(v_bills_paid) || '/mo',
          case when v_bills_row - v_bills_paid > 0.01
            then 'Added to your payoff: ' || commercial_access_private.fmt_money(v_bills_row - v_bills_paid) || '/mo'
            else 'All bills paid from rent'
          end
        ),
        'covered', v_covered
      )));
    end loop;

    v_full_at := case when v_covered_at is not null then 'once ' || v_covered_at || ' units are rented' else 'once enough units are rented' end;
    v_purchase_terms_line := case
      when v_note_years > 0 then
        'Purchase note: ' || v_note_rate || '% a year, ' || round(v_note_years) || '-year schedule (' || commercial_access_private.fmt_money(v_note_pay) || '/mo).'
      else
        'Purchase note: ' || v_note_rate || '% a year, principal paid at payoff (' || commercial_access_private.fmt_money(v_note_pay) || '/mo).'
    end;

    v_pay_lines := jsonb_build_array(
      case when v_covered_at is not null then 'Covers your full payment once ' || v_covered_at || ' units are rented.' else 'Payments start as units are rented and grow with each unit.' end,
      'Purchase note: ' || commercial_access_private.fmt_money(v_note_pay) || '/mo',
      'Renovation note: ' || commercial_access_private.fmt_money(v_reno_pay) || '/mo',
      'Combined payment when all 10 are rented: ' || commercial_access_private.fmt_money(v_full_pay) || '/mo.',
      'Rent pays the building bills first, then you. Any unpaid part while units fill is added to what you are paid back.'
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
    v_reno_overlay := jsonb_strip_nulls(jsonb_build_array(
      'Planned repairs & permits: ' || commercial_access_private.fmt_money(v_rehab_sub),
      case when v_closing > 0 then 'Closing costs rolled into note: ' || commercial_access_private.fmt_money(v_closing) end,
      case when v_cont > 0 then 'Contingency (' || commercial_access_private.fmt_money(v_cont) || ', bringing total repair budget to ' || commercial_access_private.fmt_money(v_total_budget) || '): only added to the renovation note if actually used.' end,
      'Second seller note funding the work and closing costs. Paid from rent as units fill, then paid back in full.'
    ));
    v_terms := jsonb_build_array(
      jsonb_build_object(
        'label', 'Purchase note',
        'value', commercial_access_private.fmt_money(v_orig_principal),
        'overlay', jsonb_build_array(
          'Seller financing. You deed the building to the buyer at closing.',
          v_purchase_terms_line,
          'Paid from rent as units are rented, then paid back in full.'
        )
      ),
      jsonb_build_object('label', 'Renovation note', 'value', commercial_access_private.fmt_money(v_reno_amt), 'overlay', v_reno_overlay),
      jsonb_build_object(
        'label', 'Rate',
        'value', case
          when v_note_rate > 0 then 'Purchase ' || v_note_rate || '% · Renovation ' || v_reno_rate || '%'
          else v_reno_rate || '% a year'
        end,
        'overlay', jsonb_build_array(
          v_purchase_terms_line,
          'Renovation note: ' || v_reno_rate || '% a year (' || commercial_access_private.fmt_money(v_reno_pay) || '/mo at ' || commercial_access_private.fmt_money(v_reno_amt) || ').'
        )
      ),
      jsonb_build_object('label', 'Your monthly payment', 'value', commercial_access_private.fmt_money(v_full_pay) || '/mo when all 10 are rented', 'overlay', v_pay_lines),
      jsonb_build_object(
        'label', 'Building bills paid first',
        'value', commercial_access_private.fmt_money(v_bills_mo) || '/mo',
        'overlay', v_bills_overlay
      ),
      jsonb_build_object('label', 'Paid back in full', 'value', commercial_access_private.fmt_money(v_total_payback), 'overlay', v_payoff_lines)
    );
    v_steps := jsonb_build_array(
      jsonb_build_object('title', 'Seller financing', 'detail', 'At closing you deed the building to the buyer. Your purchase note is ' || commercial_access_private.fmt_money(v_orig_principal) || '. You can review or adjust this figure before signing. The buyer takes over the leasing and the repairs.', 'overlay', '[]'::jsonb),
      jsonb_build_object('title', 'Repairs', 'detail', 'You fund the repairs with a second seller note, ' || commercial_access_private.fmt_money(v_reno_amt) || ', at ' || v_reno_rate || '% a year' || case when v_cont > 0 then ' (' || commercial_access_private.fmt_money(v_cont) || ' contingency only added if used)' else '' end || '. The buyer manages all work.', 'overlay', v_reno_overlay),
      jsonb_build_object('title', 'Paid as units are rented', 'detail', 'Your payments start as units are rented and grow with each one. Rent pays building operating bills first (' || commercial_access_private.fmt_money(v_bills_mo) || '/mo full), then you. ' || upper(left(v_full_at, 1)) || substr(v_full_at, 2) || ' you receive the full ' || commercial_access_private.fmt_money(v_full_pay) || ' a month: ' || commercial_access_private.fmt_money(v_note_pay) || ' on the purchase note and ' || commercial_access_private.fmt_money(v_reno_pay) || ' on the renovation note. Any unpaid part before then is added to your payoff.', 'overlay', v_pay_lines),
      jsonb_build_object('title', 'Paid back in full', 'detail', 'You are paid back in full, ' || commercial_access_private.fmt_money(v_total_payback) || ', on top of your monthly payments from rent.', 'overlay', v_payoff_lines)
    );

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
      v_guide := commercial_access_private.apply_opex_to_guide(v_guide, v_opex, v_plan, v_base, v_total_budget);
    end if;

    v_ss := (v_ss - 'upside') || jsonb_build_object(
      'sellerTable', v_rows,
      'sellerCoveredAt', v_covered_at,
      'terms', v_terms,
      'steps', v_steps,
      'refiLine', 'Your monthly payments grow as units are rented to ' || commercial_access_private.fmt_money(v_full_pay) || '/mo when all 10 are rented, then you are paid back in full: ' || commercial_access_private.fmt_money(v_total_payback) || '.',
      'guide', v_guide
    );

    update public.commercial_offers
       set inputs = v_inputs,
           seller_summary = v_ss,
           updated_at = now()
     where id = v_offer.id;
  end loop;
end $$;

notify pgrst, 'reload schema';
commit;
