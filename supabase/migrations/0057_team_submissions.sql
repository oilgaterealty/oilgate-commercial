-- 0057: Everyone on the deal team can save and send their input to the owner (owner, Dec 2 2026).
-- Realtors, reviewers and lenders save typed input. Saving IS sending: the owner
-- sees every save right away in one place (no separate Send step). Kinds:
--   comp   - a sale comp (address, units, sale price, optional date/city/distance/source)
--   offer  - proposed numbers / counter-offer (list of label, from, to numbers + summary)
--   terms  - lender terms (program + field answers)
--   note   - a note or comment
-- Only the sender and the owner can read a submission. Nobody writes the table
-- directly: every write goes through the validated RPCs below. When the owner
-- accepts a comp it is copied into the shared comp list (one source of truth);
-- offer numbers and terms are marked accepted and never overwrite live numbers.
-- A save pushes the owner alert; the owner's answer pushes the sender's alert.
-- The sender can edit or remove their own input until the owner answers it.

create table if not exists public.commercial_submissions (
  id uuid primary key default gen_random_uuid(),
  deal_id uuid not null references public.commercial_deals(id) on delete cascade,
  author_uid uuid not null,
  author_email text not null,
  author_role text not null check (author_role in ('realtor', 'reviewer', 'lender')),
  author_name text not null default '',
  kind text not null check (kind in ('comp', 'offer', 'terms', 'note')),
  status text not null default 'sent' check (status in ('sent', 'accepted', 'declined')),
  title text not null default '' check (length(title) <= 200),
  body text not null default '' check (length(body) <= 4000),
  data jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object' and length(data::text) <= 20000),
  owner_reply text not null default '' check (length(owner_reply) <= 2000),
  accepted_comp_id uuid references public.commercial_comps(id) on delete set null,
  sent_at timestamptz,
  decided_at timestamptz,
  replied_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists commercial_submissions_deal_idx on public.commercial_submissions(deal_id, status, updated_at desc);
create index if not exists commercial_submissions_author_idx on public.commercial_submissions(deal_id, author_uid, updated_at desc);

alter table public.commercial_submissions enable row level security;
revoke all on public.commercial_submissions from public, anon, authenticated;
grant select on public.commercial_submissions to authenticated;

drop policy if exists commercial_submissions_read on public.commercial_submissions;
create policy commercial_submissions_read on public.commercial_submissions
  for select to authenticated
  using (
    public.commercial_member_role(deal_id) = 'owner'
    or (
      author_uid = auth.uid()
      and public.commercial_member_role(deal_id) = author_role
    )
  );

create schema if not exists commercial_access_private;

-- Validates and cleans one submission payload. Raises 22023 with a plain message on bad input.
create or replace function commercial_access_private.submission_clean(p_kind text, p_data jsonb, p_body text)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $function$
declare
  d jsonb := coalesce(p_data, '{}'::jsonb);
  v_out jsonb := '{}'::jsonb;
  v_addr text;
  v_units numeric;
  v_price numeric;
  v_dist numeric;
  v_date date;
  v_item jsonb;
  v_changes jsonb := '[]'::jsonb;
  v_fields jsonb := '{}'::jsonb;
  v_key text;
  v_val jsonb;
  v_n int := 0;
  v_num text := '^-?[0-9]+(\.[0-9]+)?$';
begin
  if jsonb_typeof(d) <> 'object' then
    raise exception 'Details must be a list of fields' using errcode = '22023';
  end if;

  if p_kind = 'comp' then
    v_addr := btrim(coalesce(d->>'address', ''));
    if length(v_addr) < 3 or length(v_addr) > 200 then
      raise exception 'Address is required' using errcode = '22023';
    end if;
    if coalesce(d->>'units', '') !~ '^[0-9]+$' then
      raise exception 'Units must be a whole number' using errcode = '22023';
    end if;
    v_units := (d->>'units')::numeric;
    if v_units < 1 or v_units > 1000 then
      raise exception 'Units must be between 1 and 1000' using errcode = '22023';
    end if;
    if coalesce(d->>'sale_price', '') !~ v_num then
      raise exception 'Sale price must be a dollar amount' using errcode = '22023';
    end if;
    v_price := (d->>'sale_price')::numeric;
    if v_price < 1000 or v_price > 1000000000 then
      raise exception 'Sale price must be between $1,000 and $1,000,000,000' using errcode = '22023';
    end if;
    v_out := jsonb_build_object('address', v_addr, 'units', v_units::int, 'sale_price', round(v_price, 2));
    if nullif(d->>'sale_date', '') is not null then
      begin
        v_date := (d->>'sale_date')::date;
      exception when others then
        raise exception 'Sale date must be a real date' using errcode = '22023';
      end;
      if v_date < date '1950-01-01' or v_date > current_date + 1 then
        raise exception 'Sale date must be a real past date' using errcode = '22023';
      end if;
      v_out := v_out || jsonb_build_object('sale_date', to_char(v_date, 'YYYY-MM-DD'));
    end if;
    if nullif(d->>'distance_mi', '') is not null then
      if (d->>'distance_mi') !~ v_num then
        raise exception 'Distance must be a number of miles' using errcode = '22023';
      end if;
      v_dist := (d->>'distance_mi')::numeric;
      if v_dist < 0 or v_dist > 500 then
        raise exception 'Distance must be between 0 and 500 miles' using errcode = '22023';
      end if;
      v_out := v_out || jsonb_build_object('distance_mi', round(v_dist, 2));
    end if;
    if nullif(btrim(coalesce(d->>'city', '')), '') is not null then
      if length(btrim(d->>'city')) > 80 or btrim(d->>'city') ~ '^[0-9.,$%\s-]+$' then
        raise exception 'City must be a name' using errcode = '22023';
      end if;
      v_out := v_out || jsonb_build_object('city', btrim(d->>'city'));
    end if;
    if nullif(btrim(coalesce(d->>'source', '')), '') is not null then
      if length(btrim(d->>'source')) > 200 then
        raise exception 'Source is too long' using errcode = '22023';
      end if;
      v_out := v_out || jsonb_build_object('source', btrim(d->>'source'));
    end if;
    return v_out;
  end if;

  if p_kind = 'offer' then
    if jsonb_typeof(coalesce(d->'changes', '[]'::jsonb)) <> 'array' then
      raise exception 'Changes must be a list' using errcode = '22023';
    end if;
    for v_item in select value from jsonb_array_elements(coalesce(d->'changes', '[]'::jsonb)) loop
      v_n := v_n + 1;
      if v_n > 80 then
        raise exception 'Too many changes in one send' using errcode = '22023';
      end if;
      if jsonb_typeof(v_item) <> 'object'
        or length(btrim(coalesce(v_item->>'label', ''))) not between 1 and 160
        or jsonb_typeof(v_item->'to') <> 'number'
        or (v_item ? 'from' and jsonb_typeof(v_item->'from') not in ('number', 'null')) then
        raise exception 'Each change needs a label and a number' using errcode = '22023';
      end if;
      v_changes := v_changes || jsonb_build_array(jsonb_build_object(
        'label', btrim(v_item->>'label'),
        'from', coalesce(v_item->'from', 'null'::jsonb),
        'to', v_item->'to'
      ));
    end loop;
    if v_n = 0 and length(btrim(coalesce(p_body, ''))) = 0 then
      raise exception 'Change a number or write a note before sending' using errcode = '22023';
    end if;
    v_out := jsonb_build_object('changes', v_changes);
    if nullif(btrim(coalesce(d->>'summary', '')), '') is not null then
      if length(d->>'summary') > 6000 then
        raise exception 'Summary is too long' using errcode = '22023';
      end if;
      v_out := v_out || jsonb_build_object('summary', d->>'summary');
    end if;
    return v_out;
  end if;

  if p_kind = 'terms' then
    if length(btrim(coalesce(d->>'program', ''))) not between 1 and 40 then
      raise exception 'Loan program is required' using errcode = '22023';
    end if;
    if jsonb_typeof(coalesce(d->'fields', '{}'::jsonb)) <> 'object' then
      raise exception 'Terms must be a list of answers' using errcode = '22023';
    end if;
    for v_key, v_val in select key, value from jsonb_each(coalesce(d->'fields', '{}'::jsonb)) loop
      v_n := v_n + 1;
      if v_n > 60 or length(v_key) > 120 or jsonb_typeof(v_val) not in ('string', 'number') or length(v_val #>> '{}') > 400 then
        raise exception 'Terms answers are too long' using errcode = '22023';
      end if;
      v_fields := v_fields || jsonb_build_object(v_key, v_val #>> '{}');
    end loop;
    if v_n = 0 then
      raise exception 'Fill in your terms before sending' using errcode = '22023';
    end if;
    return jsonb_build_object('program', btrim(d->>'program'), 'fields', v_fields)
      || case when nullif(btrim(coalesce(d->>'program_label', '')), '') is not null and length(d->>'program_label') <= 80
              then jsonb_build_object('program_label', btrim(d->>'program_label')) else '{}'::jsonb end;
  end if;

  if p_kind = 'note' then
    if length(btrim(coalesce(p_body, ''))) = 0 then
      raise exception 'Write your note first' using errcode = '22023';
    end if;
    return '{}'::jsonb;
  end if;

  raise exception 'Unknown kind' using errcode = '22023';
end
$function$;
revoke all on function commercial_access_private.submission_clean(text, jsonb, text) from public, anon, authenticated;

-- Short line for the owner's alert and activity feed.
create or replace function commercial_access_private.submission_line(p_kind text, p_title text, p_data jsonb, p_body text)
returns text
language sql
immutable
set search_path = ''
as $function$
  select left(case p_kind
    when 'comp' then 'sent you a comp: ' || coalesce(p_data->>'address', '') || ' (' || coalesce(p_data->>'units', '?') || ' units, $' || to_char(coalesce((p_data->>'sale_price')::numeric, 0), 'FM999,999,999') || ')'
    when 'offer' then 'sent you proposed numbers' || coalesce(': ' || nullif(btrim(p_title), ''), '')
    when 'terms' then 'sent you lender terms' || coalesce(' (' || nullif(p_data->>'program_label', '') || ')', '')
    else 'sent you a note: ' || btrim(coalesce(nullif(btrim(p_title), ''), p_body, ''))
  end, 160)
$function$;
revoke all on function commercial_access_private.submission_line(text, text, jsonb, text) from public, anon, authenticated;

-- Save (new or edit). Only realtors, reviewers and lenders; only their own, until the owner answers.
create or replace function commercial_access_private.submission_save(
  p_deal uuid,
  p_id uuid,
  p_kind text,
  p_title text,
  p_body text,
  p_data jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  r text := public.commercial_member_role(p_deal);
  v_uid uuid := auth.uid();
  v_email text := public.commercial_jwt_email();
  v_name text := coalesce(public.commercial_actor_name(p_deal), '');
  v_title text := btrim(coalesce(p_title, ''));
  v_body text := btrim(coalesce(p_body, ''));
  v_clean jsonb;
  v_row public.commercial_submissions;
begin
  if v_uid is null or r is null or r not in ('realtor', 'reviewer', 'lender') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('comp', 'offer', 'terms', 'note') then
    raise exception 'Unknown kind' using errcode = '22023';
  end if;
  if length(v_title) > 200 then
    raise exception 'Title is too long' using errcode = '22023';
  end if;
  if length(v_body) > 4000 then
    raise exception 'Note is too long (4,000 characters max)' using errcode = '22023';
  end if;
  v_clean := commercial_access_private.submission_clean(p_kind, p_data, v_body);

  if p_id is not null then
    select * into v_row from public.commercial_submissions s
     where s.id = p_id and s.deal_id = p_deal and s.author_uid = v_uid
     for update;
    if v_row.id is null then
      raise exception 'not allowed' using errcode = '42501';
    end if;
    if v_row.status <> 'sent' then
      raise exception 'Already answered. Save a new one instead.' using errcode = '22023';
    end if;
    if v_row.kind <> p_kind then
      raise exception 'Kind cannot change' using errcode = '22023';
    end if;
    update public.commercial_submissions s
       set title = v_title, body = v_body, data = v_clean,
           author_name = v_name, author_role = r,
           updated_at = now()
     where s.id = v_row.id
     returning * into v_row;
  else
    insert into public.commercial_submissions (deal_id, author_uid, author_email, author_role, author_name, kind, status, title, body, data, sent_at)
    values (p_deal, v_uid, v_email, r, v_name, p_kind, 'sent', v_title, v_body, v_clean, now())
    returning * into v_row;
  end if;

  perform public.commercial_record(p_deal, 'submission',
    case when p_id is not null then 'updated: ' else '' end
    || commercial_access_private.submission_line(v_row.kind, v_row.title, v_row.data, v_row.body), 'owner');
  return to_jsonb(v_row);
end
$function$;
revoke all on function commercial_access_private.submission_save(uuid, uuid, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function commercial_access_private.submission_save(uuid, uuid, text, text, text, jsonb) to authenticated;

create or replace function commercial_access_private.submission_delete(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_row public.commercial_submissions;
begin
  select * into v_row from public.commercial_submissions s where s.id = p_id;
  if v_row.id is null or v_row.author_uid is distinct from auth.uid() or v_row.status <> 'sent'
     or public.commercial_member_role(v_row.deal_id) is distinct from v_row.author_role then
    raise exception 'Only your own input that has not been answered can be removed' using errcode = '42501';
  end if;
  delete from public.commercial_submissions s where s.id = p_id;
  return true;
end
$function$;
revoke all on function commercial_access_private.submission_delete(uuid) from public, anon, authenticated;
grant execute on function commercial_access_private.submission_delete(uuid) to authenticated;

-- Owner answers: accept, decline and/or reply. Accepting a comp copies it into the shared comp list once.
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

grant usage on schema commercial_access_private to authenticated;

create or replace function public.commercial_submission_save(p_deal uuid, p_id uuid, p_kind text, p_title text, p_body text, p_data jsonb)
returns jsonb language sql set search_path = ''
as $function$ select commercial_access_private.submission_save(p_deal, p_id, p_kind, p_title, p_body, p_data) $function$;
revoke all on function public.commercial_submission_save(uuid, uuid, text, text, text, jsonb) from public, anon;
grant execute on function public.commercial_submission_save(uuid, uuid, text, text, text, jsonb) to authenticated;

create or replace function public.commercial_submission_delete(p_id uuid)
returns boolean language sql set search_path = ''
as $function$ select commercial_access_private.submission_delete(p_id) $function$;
revoke all on function public.commercial_submission_delete(uuid) from public, anon;
grant execute on function public.commercial_submission_delete(uuid) to authenticated;

create or replace function public.commercial_submission_decide(p_id uuid, p_status text, p_reply text)
returns jsonb language sql set search_path = ''
as $function$ select commercial_access_private.submission_decide(p_id, p_status, p_reply) $function$;
revoke all on function public.commercial_submission_decide(uuid, text, text) from public, anon;
grant execute on function public.commercial_submission_decide(uuid, text, text) to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'commercial_submissions') then
    execute 'alter publication supabase_realtime add table public.commercial_submissions';
  end if;
end $$;
