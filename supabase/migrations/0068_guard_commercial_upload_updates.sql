-- Guard public.commercial_uploads UPDATEs against non-owner column tampering
-- and enforce the deal_id storage_path prefix invariant on commercial_uploads and storage.objects.
begin;

create or replace function public.commercial_uploads_guard_update()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.deal_id is null
     or new.storage_path is null
     or new.storage_path not like new.deal_id::text || '/%' then
    raise exception 'storage_path must stay within the deal_id prefix'
      using errcode = '23514';
  end if;

  if current_user in ('postgres', 'supabase_admin', 'service_role')
     or coalesce(auth.jwt() ->> 'role', '') = 'service_role' then
    return new;
  end if;

  if public.commercial_is_owner() then
    return new;
  end if;

  if new.id is distinct from old.id
     or new.deal_id is distinct from old.deal_id
     or new.storage_path is distinct from old.storage_path
     or new.file_name is distinct from old.file_name
     or new.mime is distinct from old.mime
     or new.size_bytes is distinct from old.size_bytes
     or new.kind is distinct from old.kind
     or new.uploaded_by_email is distinct from old.uploaded_by_email
     or new.uploaded_by_role is distinct from old.uploaded_by_role
     or new.drive_file_id is distinct from old.drive_file_id
     or new.created_at is distinct from old.created_at
     or new.featured is distinct from old.featured
     or new.share_public_viewer is distinct from old.share_public_viewer then
    raise exception 'Only the owner may modify immutable upload fields or public visibility flags'
      using errcode = '42501';
  end if;

  if old.kind = 'photo' and new.visibility is distinct from old.visibility then
    raise exception 'Only the owner may change photo seller visibility'
      using errcode = '42501';
  end if;

  return new;
end
$$;

drop trigger if exists commercial_uploads_guard_update_trg on public.commercial_uploads;
create trigger commercial_uploads_guard_update_trg
  before update on public.commercial_uploads
  for each row
  execute function public.commercial_uploads_guard_update();

alter table public.commercial_uploads
  drop constraint if exists commercial_uploads_storage_path_prefix_check;
alter table public.commercial_uploads
  add constraint commercial_uploads_storage_path_prefix_check
  check (storage_path like deal_id::text || '/%') not valid;

do $$
begin
  if not exists (
    select 1
      from public.commercial_uploads
     where storage_path not like deal_id::text || '/%'
  ) then
    alter table public.commercial_uploads
      validate constraint commercial_uploads_storage_path_prefix_check;
  end if;
end
$$;

alter policy uploads_share on public.commercial_uploads
  using (public.commercial_is_owner() or public.commercial_member_role(deal_id) in ('owner', 'realtor'))
  with check (
    (public.commercial_is_owner() or public.commercial_member_role(deal_id) in ('owner', 'realtor'))
    and storage_path like deal_id::text || '/%'
  );

drop policy if exists commercial_files_read on storage.objects;
create policy commercial_files_read on storage.objects for select to authenticated using (
  case when bucket_id = 'commercial-files' then exists (
    select 1
      from public.commercial_uploads u
     where u.storage_path = storage.objects.name
       and u.storage_path like u.deal_id::text || '/%'
  ) else false end
);

notify pgrst, 'reload schema';
commit;
