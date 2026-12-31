-- Harden commercial_uploads inserts and commercial-files storage writes:
-- 1. Block non-owner deal members from indexing or writing restricted prefixes (such as <deal_id>/city-records/*)
--    or nested subdirectories under <deal_id>/.
-- 2. Enforce storage.objects ownership (bucket_id = 'commercial-files', name = new.storage_path, owner = auth.uid())
--    on non-owner commercial_uploads inserts and path/deal_id updates via a BEFORE trigger.
-- 3. Preserve owner-role uploads, privileged backend ingestion, and direct migration seeds.

begin;

drop policy if exists uploads_write on public.commercial_uploads;
create policy uploads_write on public.commercial_uploads for insert with check (
  uploaded_by_email = public.commercial_jwt_email()
  and uploaded_by_role = public.commercial_member_role(deal_id)
  and public.commercial_member_role(deal_id) in ('owner','realtor','seller','reviewer','lender')
  and storage_path like deal_id::text || '/%'
  and length(storage_path) > length(deal_id::text) + 1
  and not (storage_path ~ '(^|/)\.\.(/|$)')
  and (
    public.commercial_is_owner()
    or public.commercial_member_role(deal_id) = 'owner'
    or (
      not (lower(storage_path) like lower(deal_id::text) || '/city-records/%')
      and storage_path not like deal_id::text || '/%/%'
    )
  )
  and (public.commercial_member_role(deal_id) in ('owner','realtor') or (visibility = 'team' and audience = '{}' and not featured))
);

create or replace function public.commercial_verify_upload_storage_owner() returns trigger
language plpgsql security definer set search_path = public, storage, pg_temp as $$
begin
  -- Allow owner-role uploads, privileged server-side ingestion, and direct non-JWT migration seeds.
  if coalesce(auth.role(), '') not in ('authenticated', 'anon')
     or public.commercial_is_owner()
     or public.commercial_member_role(new.deal_id) = 'owner'
  then
    return new;
  end if;

  if new.storage_path is null
     or lower(new.storage_path) like lower(new.deal_id::text) || '/city-records/%'
     or new.storage_path like new.deal_id::text || '/%/%'
     or new.storage_path ~ '(^|/)\.\.(/|$)'
  then
    raise exception 'restricted storage path for non-owner upload' using errcode = '42501';
  end if;

  if auth.uid() is null
     or not exists (
       select 1
       from storage.objects o
       where o.bucket_id = 'commercial-files'
         and o.name = new.storage_path
         and o.owner = auth.uid()
     )
  then
    raise exception 'caller does not own referenced storage object' using errcode = '42501';
  end if;

  return new;
end $$;

revoke all on function public.commercial_verify_upload_storage_owner() from public, anon, authenticated;

drop trigger if exists commercial_uploads_verify_storage_owner on public.commercial_uploads;
create trigger commercial_uploads_verify_storage_owner
  before insert or update of storage_path, deal_id on public.commercial_uploads
  for each row execute function public.commercial_verify_upload_storage_owner();

drop policy if exists commercial_files_write on storage.objects;
create policy commercial_files_write on storage.objects for insert to authenticated with check (
  case
    when bucket_id = 'commercial-files'
      and (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then (
      public.commercial_member_role(((storage.foldername(name))[1])::uuid) = 'owner'
      or (
        public.commercial_member_role(((storage.foldername(name))[1])::uuid) in ('realtor','seller','reviewer','lender')
        and lower(coalesce((storage.foldername(name))[2], '')) <> 'city-records'
        and array_length(storage.foldername(name), 1) = 1
        and not (name ~ '(^|/)\.\.(/|$)')
      )
    )
    else false
  end
);

notify pgrst, 'reload schema';

commit;
