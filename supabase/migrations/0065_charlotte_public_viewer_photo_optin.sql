-- Public Viewer photo opt-in: add share_public_viewer boolean not null default false
-- to commercial_walkthrough_photos and commercial_uploads so Public Viewer (#/d/charlotte/view, #/view)
-- shows ONLY the featured cover photo plus any explicitly opted-in photos.
-- Seller, Reviewer, Realtor, Lender, and token-gated OpenViewer paths are intentionally untouched.
begin;

alter table public.commercial_walkthrough_photos
  add column if not exists share_public_viewer boolean not null default false;

alter table public.commercial_uploads
  add column if not exists share_public_viewer boolean not null default false;

create or replace function public.commercial_open_viewer_public(p_slug text default 'charlotte')
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  v_slug text := lower(btrim(coalesce(p_slug, 'charlotte')));
  v_deal public.commercial_deals;
begin
  if v_slug = '' then
    v_slug := 'charlotte';
  end if;

  select d.* into v_deal
    from public.commercial_deals d
    where lower(d.slug) = v_slug
      and d.status = 'active'
    limit 1;

  if not found then
    return null;
  end if;

  return jsonb_build_object(
    'deal', jsonb_build_object(
      'id', v_deal.id,
      'slug', v_deal.slug,
      'title', v_deal.title,
      'address', v_deal.address,
      'units', 10,
      'summary', coalesce(nullif(btrim(v_deal.seller_content ->> 'summary'), ''), '10-unit residential property.')
    ),
    'photos', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', u.id,
          'storage_path', u.storage_path,
          'note', u.note,
          'featured', u.featured,
          'share_public_viewer', u.share_public_viewer,
          'created_at', u.created_at
        )
        order by u.featured desc, u.created_at desc
      )
      from public.commercial_uploads u
      where u.deal_id = v_deal.id
        and u.kind = 'photo'
        and (u.featured = true or u.share_public_viewer = true)
    ), '[]'::jsonb),
    'walkthrough_photos', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', p.id,
          'unit_number', p.unit_number,
          'room', p.room,
          'storage_path', p.storage_path,
          'share_public_viewer', p.share_public_viewer,
          'created_at', p.created_at
        )
        order by p.created_at
      )
      from public.commercial_walkthrough_photos p
      where p.deal_id = v_deal.id
        and p.share_public_viewer = true
    ), '[]'::jsonb)
  );
end
$$;

revoke all on function public.commercial_open_viewer_public(text) from public;
grant execute on function public.commercial_open_viewer_public(text) to anon, authenticated;

notify pgrst, 'reload schema';
commit;
