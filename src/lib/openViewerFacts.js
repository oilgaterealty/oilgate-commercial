// Allowlisted public property facts for the open-viewer payload, loaded from Supabase RPC / deal data.
export const ALLOWED_FACT_KEYS = Object.freeze(['building', 'neighborhood', 'schools', 'nearby', 'map']);

export const OPEN_VIEWER_FACTS = Object.freeze({});

const cleanText = (value) => String(value ?? '').trim();
const cleanStringList = (list) => (Array.isArray(list) ? list.map(cleanText).filter(Boolean) : []);

function isAllowedUrl(value, prefix) {
  const s = cleanText(value);
  return Boolean(s && s.startsWith(prefix));
}

function normalizePlaceList(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((item) => item && typeof item === 'object')
    .map((item) => ({
      name: cleanText(item.name),
      distance: cleanText(item.distance),
      time: cleanText(item.time),
    }))
    .filter((item) => item.name);
}

/**
 * Validates and allowlists a database-backed open-viewer facts object.
 * Returns null if no recognized fact section is present.
 */
export function normalizeOpenViewerFacts(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};

  if (raw.building && typeof raw.building === 'object' && !Array.isArray(raw.building)) {
    const stats = Array.isArray(raw.building.stats)
      ? raw.building.stats
          .filter((s) => s && typeof s === 'object')
          .map((s, i) => ({
            key: cleanText(s.key) || ('stat-' + i),
            label: cleanText(s.label),
            value: cleanText(s.value),
          }))
          .filter((s) => s.label && s.value)
      : [];
    if (stats.length) {
      out.building = {
        stats,
        sources: cleanStringList(raw.building.sources),
      };
    }
  }

  if (raw.neighborhood && typeof raw.neighborhood === 'object' && !Array.isArray(raw.neighborhood)) {
    const name = cleanText(raw.neighborhood.name);
    const highlight = cleanText(raw.neighborhood.highlight);
    const ws = raw.neighborhood.walkScore && typeof raw.neighborhood.walkScore === 'object'
      ? {
          value: Number.isFinite(Number(raw.neighborhood.walkScore.value)) ? Number(raw.neighborhood.walkScore.value) : null,
          label: cleanText(raw.neighborhood.walkScore.label),
          rating: cleanText(raw.neighborhood.walkScore.rating),
        }
      : null;
    const ts = raw.neighborhood.transitScore && typeof raw.neighborhood.transitScore === 'object'
      ? {
          value: Number.isFinite(Number(raw.neighborhood.transitScore.value)) ? Number(raw.neighborhood.transitScore.value) : null,
          label: cleanText(raw.neighborhood.transitScore.label),
        }
      : null;
    if (name || highlight || ws?.label || ts?.label) {
      out.neighborhood = {
        name,
        walkScore: ws && ws.label ? ws : null,
        transitScore: ts && ts.label ? ts : null,
        highlight,
        sources: cleanStringList(raw.neighborhood.sources),
      };
    }
  }

  if (raw.schools && typeof raw.schools === 'object' && !Array.isArray(raw.schools)) {
    const district = cleanText(raw.schools.district);
    const list = cleanStringList(raw.schools.list);
    if (district || list.length) {
      out.schools = {
        district,
        list,
        sources: cleanStringList(raw.schools.sources),
      };
    }
  }

  if (raw.nearby && typeof raw.nearby === 'object' && !Array.isArray(raw.nearby)) {
    const walk = normalizePlaceList(raw.nearby.walk);
    const drive = normalizePlaceList(raw.nearby.drive);
    const transit = raw.nearby.transit && typeof raw.nearby.transit === 'object'
      ? {
          label: cleanText(raw.nearby.transit.label),
          routes: cleanStringList(raw.nearby.transit.routes),
          sources: cleanStringList(raw.nearby.transit.sources),
        }
      : null;
    if (walk.length || drive.length || transit?.routes?.length) {
      out.nearby = {
        walk,
        drive,
        sources: cleanStringList(raw.nearby.sources),
        transit: transit && transit.routes.length ? transit : null,
      };
    }
  }

  if (raw.map && typeof raw.map === 'object' && !Array.isArray(raw.map)) {
    const embedUrl = isAllowedUrl(raw.map.embedUrl, 'https://www.openstreetmap.org/')
      ? cleanText(raw.map.embedUrl)
      : '';
    const directionsUrl = isAllowedUrl(raw.map.directionsUrl, 'https://www.google.com/maps/')
      ? cleanText(raw.map.directionsUrl)
      : '';
    if (embedUrl || directionsUrl) {
      out.map = { embedUrl, directionsUrl };
    }
  }

  return Object.keys(out).length ? out : null;
}

/**
 * Returns allowlisted public facts from a payload object or optional slug map, or null when absent.
 */
export function getOpenViewerFacts(slugOrPayload, factsBySlug = OPEN_VIEWER_FACTS) {
  if (slugOrPayload && typeof slugOrPayload === 'object' && !Array.isArray(slugOrPayload)) {
    return normalizeOpenViewerFacts(slugOrPayload.facts || slugOrPayload);
  }
  const key = String(slugOrPayload || '').trim().toLowerCase();
  if (!key || !factsBySlug || typeof factsBySlug !== 'object' || !Object.hasOwn(factsBySlug, key)) {
    return null;
  }
  return normalizeOpenViewerFacts(factsBySlug[key]);
}
