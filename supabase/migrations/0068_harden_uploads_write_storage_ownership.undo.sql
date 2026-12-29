-- Paired undo migration for 0068_harden_uploads_write_storage_ownership.sql.
-- Restores the prior uploads_write and commercial_files_write policies (from 0003_commercial_v2.sql)
-- and drops the storage ownership verification trigger and function.
-- Do NOT run automatically; apply manually only if rolling back 0068.

begin;

drop trigger if exists commercial_uploads_verify_storage_owner on public.commercial_uploads;
drop function if exists public.commercial_verify_upload_storage_owner();

drop policy if exists uploads_write on public.commercial_uploads;
create policy uploads_write on public.commercial_uploads for insert with check (
  uploaded_by_email = public.commercial_jwt_email()
  and uploaded_by_role = public.commercial_member_role(deal_id)
  and public.commercial_member_role(deal_id) in ('owner','realtor','seller','reviewer','lender')
  and storage_path like deal_id::text || '/%'
  and (public.commercial_member_role(deal_id) in ('owner','realtor') or (visibility = 'team' and audience = '{}' and not featured))
);

drop policy if exists commercial_files_write on storage.objects;
create policy commercial_files_write on storage.objects for insert to authenticated with check (
  case when bucket_id = 'commercial-files' and (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then public.commercial_member_role(((storage.foldername(name))[1])::uuid) in ('owner','realtor','seller','reviewer','lender')
    else false end
);

notify pgrst, 'reload schema';

commit;
