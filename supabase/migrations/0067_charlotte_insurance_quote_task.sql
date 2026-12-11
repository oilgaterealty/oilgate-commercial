-- 0067 (owner, Dec 11 2026): the $6,500 insurance figure has no known source. Add a task to get our own quote.
insert into public.commercial_work_items (deal_id, kind, body, audience, author_email, author_role, done, assignee)
select d.id, 'task',
       'Get our own insurance quote for the 10 units (the $6,500 in the model has no known source)',
       array[]::text[],
       (select w.author_email from public.commercial_work_items w where w.deal_id = d.id and w.author_role = 'owner' and w.author_email is not null limit 1),
       'owner', false, 'LaVante'
  from public.commercial_deals d
 where d.slug = 'charlotte'
   and not exists (select 1 from public.commercial_work_items w where w.deal_id = d.id and w.body like 'Get our own insurance quote%');
