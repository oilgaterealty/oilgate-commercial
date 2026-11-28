-- Next Round + Hotfix (2026-11-28):
-- 1. Rename seller's Charlotte income statement to a clear document name and guarantee
--    commercial_is_owner() sees every non-photo upload while keeping all non-owner permissions unchanged.
-- 2. Show the purchase note's 25-year schedule on Charlotte lead wrap seller_summary ("$275,000 · 6.5% · 25-year schedule").

begin;

update public.commercial_uploads
set file_name = 'Income statement - Jul-Sep 2026 (seller)'
where id = '29789a52-4f0c-400b-a21f-074c52d9f653';

drop policy if exists uploads_read on public.commercial_uploads;
create policy uploads_read on public.commercial_uploads for select using (
  public.commercial_is_owner()
  or (public.commercial_member_role(deal_id) = any (array['owner'::text, 'guest'::text]))
  or (uploaded_by_email = public.commercial_jwt_email())
  or ((kind = 'photo'::text) and (public.commercial_member_role(deal_id) = any (array['lender'::text, 'reviewer'::text, 'realtor'::text, 'viewer'::text, 'guest'::text])))
  or ((public.commercial_member_role(deal_id) = any (array['seller'::text, 'realtor'::text])) and (visibility = 'seller'::text))
  or ((public.commercial_member_role(deal_id) = 'lead_guest'::text) and (kind = 'photo'::text) and (featured = true) and ((visibility = 'seller'::text) or ('viewer'::text = any (audience))))
  or ((public.commercial_member_role(deal_id) = any (array['reviewer'::text, 'lender'::text, 'viewer'::text, 'realtor'::text])) and (public.commercial_member_role(deal_id) = any (audience)))
);

drop policy if exists commercial_viewer_photos_only on public.commercial_uploads;
create policy commercial_viewer_photos_only on public.commercial_uploads as restrictive for select to authenticated
  using (public.commercial_is_owner() or public.commercial_member_role(deal_id) not in ('viewer', 'guest') or kind = 'photo');

update public.commercial_offers o
set seller_summary = jsonb_set(
  o.seller_summary,
  '{terms}',
  (
    select jsonb_agg(
      case
        when elem->>'label' = 'Purchase note' and elem->>'value' = '$275,000'
          then jsonb_set(elem, '{value}', to_jsonb('$275,000 · 6.5% · 25-year schedule'::text))
        else elem
      end
    )
    from jsonb_array_elements(o.seller_summary->'terms') as elem
  )
)
from public.commercial_deals d
where o.deal_id = d.id
  and d.slug = 'charlotte'
  and o.structure = 'wrap'
  and o.is_lead = true
  and o.seller_summary ? 'terms'
  and jsonb_typeof(o.seller_summary->'terms') = 'array';

commit;
