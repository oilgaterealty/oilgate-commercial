-- 0068: Remove all unauthenticated outbound net.http_post calls to https://ntfy.sh
-- from active Postgres functions and triggers.
--
-- In-app activity logging (public.commercial_activity), conversation timestamps
-- (public.commercial_conversations.last_message_at), team submission workflows
-- (public.commercial_submissions / public.commercial_comps), and email alerts
-- (public.commercial_outbox via commercial_access_private.queue_email) remain intact.

-- 1) commercial_access_private.push_activity (supersedes 0059_specific_phone_alerts.sql)
-- Kept as a safe no-op so public.commercial_record continues logging to commercial_activity
-- without posting actor emails, roles, deal titles, summaries, or site URLs to ntfy.sh.
create or replace function commercial_access_private.push_activity(
  p_deal uuid, p_name text, p_email text, p_role text, p_summary text, p_visibility text)
returns void
language plpgsql
security definer
set search_path to ''
as $$
begin
  return;
end $$;
revoke execute on function commercial_access_private.push_activity(uuid, text, text, text, text, text) from public, anon, authenticated;

-- 2) commercial_access_private.on_access_request (supersedes 0058_member_routing_email_alerts.sql)
-- Removes unauthenticated ntfy.sh post while preserving owner email queueing.
create or replace function commercial_access_private.on_access_request()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare e text; v_who text; v_deal text;
begin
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
revoke execute on function commercial_access_private.on_access_request() from public, anon, authenticated;

-- 3) commercial_access_private.submission_decide (supersedes 0057_team_submissions.sql)
-- Removes unauthenticated ntfy.sh post while preserving comp acceptance, status updates, and owner replies.
create or replace function commercial_access_private.submission_decide(p_id uuid, p_status text, p_reply text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_row public.commercial_submissions;
  v_reply text := btrim(coalesce(p_reply, ''));
  v_comp uuid;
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

  return to_jsonb(v_row);
end
$function$;
revoke all on function commercial_access_private.submission_decide(uuid, text, text) from public, anon, authenticated;
grant execute on function commercial_access_private.submission_decide(uuid, text, text) to authenticated;

-- 4) public.commercial_on_message (supersedes 0023_seller_messages_to_realtor.sql)
-- Removes unauthenticated ntfy.sh posts while preserving conversation timestamps and activity logging.
create or replace function public.commercial_on_message()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if new.conversation_id is null then
    perform public.commercial_record(new.deal_id, 'message', 'wrote: ' || left(new.body, 140), 'team');
    return new;
  end if;
  update public.commercial_conversations set last_message_at = now() where id = new.conversation_id;
  insert into public.commercial_activity (deal_id, actor_email, actor_role, actor_name, kind, summary, visibility)
  values (
    new.deal_id,
    new.author_email,
    new.author_role,
    coalesce(nullif(new.author_name, ''), public.commercial_actor_name(new.deal_id)),
    'message',
    'wrote' || coalesce(' (' || new.topic || ')', '') || ': ' || left(new.body, 140),
    'owner'
  );
  return new;
end $$;
revoke execute on function public.commercial_on_message() from public, anon, authenticated;

-- 5) public.commercial_push_alert (supersedes 0001_commercial.sql)
-- Legacy helper kept as a safe no-op so any dependent caller does not fail with a missing-function error.
create or replace function public.commercial_push_alert(
  p_deal uuid, p_title text, p_message text, p_visibility text)
returns void
language plpgsql
security definer
set search_path to ''
as $$
begin
  return;
end $$;
revoke execute on function public.commercial_push_alert(uuid, text, text, text) from public, anon, authenticated;

notify pgrst, 'reload schema';
