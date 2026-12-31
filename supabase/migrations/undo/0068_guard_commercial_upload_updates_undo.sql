-- Undo migration for 0068_guard_commercial_upload_updates.sql.
-- Stored under supabase/migrations/undo/ so automated migration runners do not auto-apply it.
begin;

drop trigger if exists commercial_uploads_guard_update_trg on public.commercial_uploads;
drop function if exists public.commercial_uploads_guard_update();

alter table public.commercial_uploads
  drop constraint if exists commercial_uploads_storage_path_prefix_check;

alter policy uploads_share on public.commercial_uploads
  using (public.commercial_is_owner() or public.commercial_member_role(deal_id) in ('owner', 'realtor'))
  with check (public.commercial_is_owner() or public.commercial_member_role(deal_id) in ('owner', 'realtor'));

drop policy if exists commercial_files_read on storage.objects;
create policy commercial_files_read on storage.objects for select to authenticated using (
  case when bucket_id = 'commercial-files' then exists (select 1 from public.commercial_uploads u where u.storage_path = storage.objects.name) else false end
);

notify pgrst, 'reload schema';
commit;
