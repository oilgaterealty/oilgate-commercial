-- 0059: phone (ntfy) alerts say who did what, and tapping one opens the deal.
--   Title:   "Alexis · Realtor · 23-27 Charlotte St"
--   Message: what they did, as in the app ("opened the deal page", "sent you a note: ...").
--   Tap:     owner alerts open the owner page ('owner_site_url' setting, kept out of the repo);
--            realtor alerts open the team site ('team_site_url'). No link when the setting is missing.
-- The owner sees the person's name, or their email when no name is on file.
-- Realtors (team alerts) see the name, or just the role: never another person's email.

create or replace function commercial_access_private.push_activity(
  p_deal uuid, p_name text, p_email text, p_role text, p_summary text, p_visibility text)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_deal text;
  v_slug text;
  v_role text := case p_role when 'realtor' then 'Realtor' when 'reviewer' then 'Reviewer' when 'lender' then 'Lender'
                   when 'seller' then 'Seller' when 'viewer' then 'Viewer' when 'guest' then 'Viewer' when 'lead_guest' then 'Viewer'
                   else initcap(coalesce(p_role, '')) end;
  v_name text := nullif(btrim(coalesce(p_name, '')), '');
  v_owner_who text;
  v_team_who text;
  v_topic text;
  v_site text;
  v_body jsonb;
begin
  select coalesce(nullif(btrim(title), ''), slug), slug into v_deal, v_slug from public.commercial_deals where id = p_deal;
  v_owner_who := coalesce(v_name, nullif(btrim(coalesce(p_email, '')), ''), 'Someone') || case when v_role <> '' then ' · ' || v_role else '' end;
  v_team_who := coalesce(v_name || case when v_role <> '' then ' · ' || v_role else '' end, nullif(v_role, ''), 'Someone');

  select value into v_topic from public.commercial_settings where key = 'owner_ntfy_topic';
  if v_topic is not null then
    select value into v_site from public.commercial_settings where key = 'owner_site_url';
    v_body := jsonb_build_object('topic', v_topic, 'title', left(v_owner_who || ' · ' || coalesce(v_deal, 'Deal'), 200), 'message', left(coalesce(p_summary, ''), 1000));
    if v_site ~ '^https://[a-z0-9.-]+/?$' and v_slug is not null then
      v_body := v_body || jsonb_build_object('click', regexp_replace(v_site, '/?$', '/') || '#/d/' || v_slug);
    end if;
    perform net.http_post(url := 'https://ntfy.sh', body := v_body);
  end if;

  if p_visibility in ('team', 'all') then
    select value into v_site from public.commercial_settings where key = 'team_site_url';
    for v_topic in select m.ntfy_topic from public.commercial_members m
      where m.deal_id = p_deal and m.role = 'realtor' and m.status = 'active' and m.ntfy_topic is not null
        and m.email <> public.commercial_jwt_email()
    loop
      v_body := jsonb_build_object('topic', v_topic, 'title', left(v_team_who || ' · ' || coalesce(v_deal, 'Deal'), 200), 'message', left(coalesce(p_summary, ''), 1000));
      if v_site ~ '^https://[a-z0-9.-]+/?$' and v_slug is not null then
        v_body := v_body || jsonb_build_object('click', regexp_replace(v_site, '/?$', '/') || '#/d/' || v_slug);
      end if;
      perform net.http_post(url := 'https://ntfy.sh', body := v_body);
    end loop;
  end if;
end $$;
revoke execute on function commercial_access_private.push_activity(uuid, text, text, text, text, text) from public, anon, authenticated;

create or replace function public.commercial_record(p_deal uuid, p_kind text, p_summary text, p_visibility text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r text := coalesce(public.commercial_member_role(p_deal), 'system');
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
  if r <> 'owner' and not v_is_test then
    perform commercial_access_private.push_activity(p_deal, v_name, v_email, r, p_summary, p_visibility);
  end if;
end
$$;
revoke execute on function public.commercial_record(uuid, text, text, text) from public, anon, authenticated;
