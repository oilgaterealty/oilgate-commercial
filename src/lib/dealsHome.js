export const SITE_BRAND = 'Oilgate Corporate Deal Site';

const STATUS_RANK = {
  active: 0,
  closed: 1,
  archived: 2,
};

const STATUS_LABEL = {
  active: 'Active',
  closed: 'Closed',
  archived: 'Archived',
};

/** Return display label for a deal status. */
export function statusLabel(status) {
  const key = String(status || '').trim().toLowerCase();
  if (STATUS_LABEL[key]) return STATUS_LABEL[key];
  if (!key) return 'Active';
  return key.charAt(0).toUpperCase() + key.slice(1);
}

/** Sort deals with active first, then earliest created_at so the first deal sits first. */
export function sortDealsForPicker(deals) {
  return [...(deals || [])].sort((a, b) => {
    const rankA = STATUS_RANK[String(a?.status || '').toLowerCase()] ?? 3;
    const rankB = STATUS_RANK[String(b?.status || '').toLowerCase()] ?? 3;
    if (rankA !== rankB) return rankA - rankB;
    const timeA = Date.parse(a?.created_at || '') || 0;
    const timeB = Date.parse(b?.created_at || '') || 0;
    if (timeA !== timeB) return timeA - timeB;
    return String(a?.title || '').localeCompare(String(b?.title || ''));
  });
}

/** Strip a duplicated street title prefix from the deal address for cleaner card display. */
export function formatDealLocation(deal) {
  const title = String(deal?.title || '').trim();
  const address = String(deal?.address || '').trim();
  if (!address) return '';
  if (!title) return address;
  const lowerAddr = address.toLowerCase();
  const lowerTitle = title.toLowerCase();
  if (lowerAddr.startsWith(`${lowerTitle},`)) {
    return address.slice(title.length + 1).trim();
  }
  return address;
}

/** Filter deals by case-insensitive substring across title, address, slug, and status. */
export function filterDeals(deals, query) {
  const list = deals || [];
  const q = String(query || '').trim().toLowerCase();
  if (!q) return list;
  return list.filter((d) =>
    [d?.title, d?.address, d?.slug, d?.status]
      .some((v) => String(v || '').toLowerCase().includes(q)),
  );
}
