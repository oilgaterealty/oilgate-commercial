// Single source of truth for the legacy deal slug.
export const LEGACY_DEAL_SLUG = 'charlotte';

export function normalizeDealSlug(dealOrSlug) {
  if (!dealOrSlug) return '';
  const raw = typeof dealOrSlug === 'string' ? dealOrSlug : dealOrSlug?.slug;
  return String(raw || '').trim().toLowerCase();
}

export function isLegacyDeal(dealOrSlug) {
  const slug = normalizeDealSlug(dealOrSlug);
  return Boolean(slug && slug === LEGACY_DEAL_SLUG);
}
