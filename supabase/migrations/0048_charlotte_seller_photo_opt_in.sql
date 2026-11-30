begin;

alter table public.commercial_walkthrough_photos alter column share_seller set default false;
alter table public.commercial_walkthrough_videos alter column share_seller set default false;

-- Owner explicitly requested a clean opt-in baseline for Charlotte walkthrough media.
-- Regular commercial_uploads sharing is intentionally preserved.
update public.commercial_walkthrough_photos set share_seller = false
where deal_id in (select id from public.commercial_deals where slug = 'charlotte');
update public.commercial_walkthrough_videos set share_seller = false
where deal_id in (select id from public.commercial_deals where slug = 'charlotte');

alter policy uploads_share on public.commercial_uploads
using (public.commercial_is_owner() or public.commercial_member_role(deal_id) in ('owner', 'realtor'))
with check (public.commercial_is_owner() or public.commercial_member_role(deal_id) in ('owner', 'realtor'));

commit;
