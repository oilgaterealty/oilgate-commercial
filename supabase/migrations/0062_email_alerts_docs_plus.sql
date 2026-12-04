-- 0062: update Team Input owner email alert wording from "Deal Room" to "Docs +".
-- Keeps 0058 immutable and preserves exact trigger, security, and 10-minute dedupe behavior.

create or replace function commercial_access_private.on_submission_created()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare e text; v_who text; v_deal text; v_kind text;
begin
  v_who := coalesce(nullif(btrim(new.author_name), ''), new.author_email) || ' (' || new.author_role || ')';
  v_deal := commercial_access_private.deal_label(new.deal_id);
  v_kind := case new.kind when 'comp' then 'a comp' when 'offer' then 'proposed numbers' when 'terms' then 'lender terms' else 'a note' end;
  for e in select * from commercial_access_private.owner_emails() loop
    perform commercial_access_private.queue_email(
      new.deal_id, e,
      v_deal || ': ' || v_who || ' saved ' || v_kind,
      v_who || ' saved ' || v_kind || ' for you on ' || v_deal || '.'
        || case when nullif(btrim(coalesce(new.title, '')), '') is not null then E'\n' || new.title else '' end
        || case when nullif(btrim(coalesce(new.body, '')), '') is not null then E'\n\n' || left(new.body, 600) else '' end
        || E'\n\nSee it in Docs +, Team Input on your owner page.',
      'input:' || new.deal_id || ':' || new.author_email, interval '10 minutes');
  end loop;
  return new;
end $$;
revoke execute on function commercial_access_private.on_submission_created() from public, anon, authenticated;
