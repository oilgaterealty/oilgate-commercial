-- Undo for 0068_remove_unauthenticated_ntfy.sql
-- Restores the previous definitions of all 5 functions from migrations
-- 0059, 0058, 0057, 0023, and 0001.
-- Stored under supabase/migrations/undo/ so scripts/apply-migrations.mjs ignores it.
-- Never run against a live database without explicit owner approval.

-- 1) Restore commercial_access_private.push_activity from 0059_specific_phone_alerts.sql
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

-- 2) Restore commercial_access_private.on_access_request from 0058_member_routing_email_alerts.sql
create or replace function commercial_access_private.on_access_request()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $function$
declare t text; e text; v_who text; v_deal text;
begin
  select value into t from public.commercial_settings where key = 'owner_ntfy_topic';
  if t is not null then
    perform net.http_post(url := 'https://ntfy.sh', body := jsonb_build_object('topic', t, 'title', 'Charlotte: access request', 'message', new.email || ' asked for ' || replace(new.requested_role, '_', ' ') || ' access. Approve it on your owner page.'));
  end if;
  v_who := coalesce(nullif(btrim(new.requester_name), ''), new.email);
  v_deal := commercial_access_private.deal_label(new.deal_id);
  for e in select * from commercial_access_private.owner_emails() loop
    perform commercial_access_private.queue_email(
      new.deal_id, e,
      v_deal || ': ' || v_who || ' asked for access',
      v_who || ' (' || new.email || ') asked for ' || replace(coalesce(new.requested_role, 'viewer'), '_', ' ') || ' access to ' || v_deal || '.'
        || case when nullif(btrim(coalesce(new.requester_company, '')), '') is not null then E'\nCompany: ' || new.requester_company else '' end
        || case when nullif(btrim(coalesce(new.requester_note, '')), '') is not null then E'\nNote: ' || new.requester_note else '' end
        || E'\n\nApprove or deny it under Settings, People on your owner page.',
      'request:' || new.id, interval '1 day');
  end loop;
  return new;
end $function$;

-- 3) Restore commercial_access_private.submission_decide from 0057_team_submissions.sql
create or replace function commercial_access_private.submission_decide(p_id uuid, p_status text, p_reply text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $function$
declare
  v_row public.commercial_submissions;
  v_reply text := btrim(coalesce(p_reply, ''));
  v_comp uuid;
  v_topic text;
  v_title text;
  v_owner text;
begin
  select * into v_row from public.commercial_submissions s where s.id = p_id for update;
  if v_row.id is null or public.commercial_member_role(v_row.deal_id) is distinct from 'owner' then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_status is not null and p_status not in ('accepted', 'declined', 'sent') then
    raise exception 'Unknown answer' using errcode = '22023';
  end if;
  if length(v_reply) > 2000 then
    raise exception 'Reply is too long (2,000 characters max)' using errcode = '22023';
  end if;
  if p_status is null and v_reply = '' then
    raise exception 'Pick an answer or write a reply' using errcode = '22023';
  end if;

  v_comp := v_row.accepted_comp_id;
  if p_status = 'accepted' and v_row.kind = 'comp' and v_comp is null then
    insert into public.commercial_comps (deal_id, address, units, sale_price, sale_date, source, city, distance_mi, source_kind, added_by_role)
    values (
      v_row.deal_id,
      v_row.data->>'address',
      (v_row.data->>'units')::int,
      (v_row.data->>'sale_price')::numeric,
      nullif(v_row.data->>'sale_date', '')::date,
      coalesce(nullif(v_row.data->>'source', ''), 'Sent by ' || coalesce(nullif(v_row.author_name, ''), initcap(v_row.author_role))),
      nullif(v_row.data->>'city', ''),
      nullif(v_row.data->>'distance_mi', '')::numeric,
      'user',
      v_row.author_role
    )
    returning id into v_comp;
  end if;

  update public.commercial_submissions s
     set status = coalesce(p_status, s.status),
         decided_at = case when p_status is not null then now() else s.decided_at end,
         owner_reply = case when v_reply <> '' then v_reply else s.owner_reply end,
         replied_at = case when v_reply <> '' then now() else s.replied_at end,
         accepted_comp_id = v_comp,
         updated_at = now()
   where s.id = v_row.id
   returning * into v_row;

  select m.ntfy_topic into v_topic from public.commercial_members m
   where m.deal_id = v_row.deal_id and m.email = v_row.author_email and m.status = 'active' and m.ntfy_topic is not null
   limit 1;
  if v_topic is not null then
    select title into v_title from public.commercial_deals where id = v_row.deal_id;
    v_owner := case coalesce(p_status, '')
      when 'accepted' then 'Accepted what you sent'
      when 'declined' then 'Passed on what you sent'
      else 'Replied to what you sent' end;
    begin
      perform net.http_post(url := 'https://ntfy.sh', body := jsonb_build_object('topic', v_topic, 'title', coalesce(v_title, 'Deal'), 'message', v_owner));
    exception when others then null;
    end;
  end if;
  return to_jsonb(v_row);
end
$function$;
revoke all on function commercial_access_private.submission_decide(uuid, text, text) from public, anon, authenticated;
grant execute on function commercial_access_private.submission_decide(uuid, text, text) to authenticated;

-- 4) Restore public.commercial_on_message from 0023_seller_messages_to_realtor.sql
create or replace function public.commercial_on_message()
returns trigger
language plpgsql security definer set search_path = public, extensions as $$
declare t text; d text; who text; skip_owner boolean := false;
begin
  if new.conversation_id is null then
    perform public.commercial_record(new.deal_id, 'message', 'wrote: ' || left(new.body, 140), 'team');
    return new;
  end if;
  update commercial_conversations set last_message_at = now() where id = new.conversation_id;
  who := coalesce(nullif(new.author_name, ''), nullif(public.commercial_actor_name(new.deal_id), ''), initcap(new.author_role));
  insert into commercial_activity (deal_id, actor_email, actor_role, actor_name, kind, summary, visibility)
  values (new.deal_id, new.author_email, new.author_role, coalesce(nullif(new.author_name, ''), public.commercial_actor_name(new.deal_id)), 'message',
    'wrote' || coalesce(' (' || new.topic || ')', '') || ': ' || left(new.body, 140), 'owner');
  select title into d from commercial_deals where id = new.deal_id;
  if new.author_role = 'seller' and coalesce(public.commercial_seller_messages_to(new.deal_id), 'realtor') = 'realtor' then
    select exists (
      select 1 from commercial_members m join commercial_conversations c on c.id = new.conversation_id
      where m.deal_id = new.deal_id and m.status = 'active' and m.role = 'realtor' and m.email = any (c.participants)
    ) into skip_owner;
  end if;
  if new.author_role <> 'owner' and not skip_owner then
    select value into t from commercial_settings where key = 'owner_ntfy_topic';
    if t is not null then
      perform net.http_post(url := 'https://ntfy.sh', body := jsonb_build_object('topic', t, 'title', coalesce(d, 'Deal'), 'message', who || ': ' || left(new.body, 140)));
    end if;
  end if;
  for t in select m.ntfy_topic from commercial_members m join commercial_conversations c on c.id = new.conversation_id
    where m.deal_id = new.deal_id and m.status = 'active' and m.ntfy_topic is not null
      and m.email = any (c.participants) and m.email <> new.author_email
  loop
    perform net.http_post(url := 'https://ntfy.sh', body := jsonb_build_object('topic', t, 'title', coalesce(d, 'Deal'), 'message', 'New message from ' || who));
  end loop;
  return new;
end $$;
revoke execute on function public.commercial_on_message() from public, anon, authenticated;

-- 5) Restore public.commercial_push_alert from 0001_commercial.sql
create or replace function public.commercial_push_alert(p_deal uuid, p_title text, p_message text, p_visibility text)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare t text;
begin
  select value into t from commercial_settings where key = 'owner_ntfy_topic';
  if t is not null then
    perform net.http_post(url := 'https://ntfy.sh', body := jsonb_build_object('topic', t, 'title', p_title, 'message', p_message));
  end if;
  if p_visibility in ('team','all') then
    for t in select ntfy_topic from commercial_members
      where deal_id = p_deal and role = 'realtor' and status = 'active' and ntfy_topic is not null and email <> public.commercial_jwt_email()
    loop
      perform net.http_post(url := 'https://ntfy.sh', body := jsonb_build_object('topic', t, 'title', p_title, 'message', p_message));
    end loop;
  end if;
end $$;
revoke execute on function public.commercial_push_alert(uuid, text, text, text) from public, anon, authenticated;

notify pgrst, 'reload schema';
