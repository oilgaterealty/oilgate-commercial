import { OPEN_VIEWER_FACTS } from './openViewerFacts.js';

// Single source of truth for the legacy deal slug, matching src/lib/openViewerFacts.js.
export const LEGACY_DEAL_SLUG = Object.keys(OPEN_VIEWER_FACTS)[0];

export function normalizeDealSlug(dealOrSlug) {
  if (!dealOrSlug) return '';
  const raw = typeof dealOrSlug === 'string' ? dealOrSlug : dealOrSlug?.slug;
  return String(raw || '').trim().toLowerCase();
}

export function isLegacyDeal(dealOrSlug) {
  const slug = normalizeDealSlug(dealOrSlug);
  return Boolean(slug && slug === LEGACY_DEAL_SLUG);
}
