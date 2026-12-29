import { createContext, createElement, useContext, useEffect } from 'react';
import { setSupabaseClient } from './lib/supabase.js';

export const VIEWER_REQUEST_ROLES = [
  ['lender', 'Lender'],
  ['reviewer', 'Reviewer'],
];

export function summarizeOpenViews(links = [], views = []) {
  const linkList = Array.isArray(links) ? links : [];
  const activeLink = linkList.find((l) => l && !l.revoked_at) || null;
  const viewList = Array.isArray(views) ? views : [];
  const visitors = new Set();
  let lastViewed = null;
  for (const v of viewList) {
    if (!v) continue;
    if (v.visitor) visitors.add(String(v.visitor));
    if (v.viewed_at && (!lastViewed || String(v.viewed_at) > lastViewed)) {
      lastViewed = String(v.viewed_at);
    }
  }
  return {
    activeLink,
    totalViews: viewList.length,
    uniqueVisitors: visitors.size,
    lastViewed,
  };
}

function defaultRouter() {
  return {
    get hash() {
      return typeof window !== 'undefined' ? window.location.hash : '';
    },
    get currentRoute() {
      const h = typeof window !== 'undefined' ? window.location.hash : '';
      const raw = (h || '').replace(/^#\/?/, '').split('?')[0];
      const parts = raw.split('/').filter(Boolean);
      if (parts[0] === 'd' && parts[1]) {
        return { name: 'deal', slug: parts[1], tab: parts[2] || '', sub: parts[3] || '' };
      }
      return { name: 'home', slug: '', tab: '', sub: '' };
    },
    navigate(nextHash) {
      if (typeof window !== 'undefined' && nextHash && window.location.hash !== nextHash) {
        window.location.hash = nextHash;
      }
    },
    replace(nextUrl) {
      if (typeof window !== 'undefined' && window.history?.replaceState) {
        window.history.replaceState(null, '', nextUrl);
      }
    },
    reload() {
      if (typeof window !== 'undefined' && window.location?.reload) {
        window.location.reload();
      }
    },
  };
}

const DEFAULT_HOST = {
  supabaseClient: null,
  router: defaultRouter(),
  dealSlug: null,
  currentUser: null,
  siteKind: '',
  publicSiteUrl: '',
  sheetBaseUrl: '',
  canAccessCityRecords: (kind, role, preview = false) =>
    kind !== 'seller' &&
    (['lender', 'realtor', 'reviewer'].includes(role) ||
      Boolean(kind !== 'public' && role === 'owner' && !preview)),
  canAccessOwnerPlan: (kind, role, preview = false) =>
    Boolean(kind !== 'public' && kind !== 'seller' && role === 'owner' && !preview),
  roleAllowedHere: (kind, role) => {
    if (kind === 'seller') return role === 'seller';
    if (kind === 'public') return role !== 'seller' && role !== 'owner';
    return true;
  },
  memberPageUrl: (role, slug) => (role === 'realtor' ? `#/d/${slug}/offers` : `#/d/${slug}`),
  openViewerUrl: (slug, token) => `#/d/${slug}/view/${token}`,
  roleLinkUrl: (token) => `#/join/${token}`,
  enableAccessRequests: () => false,
  renderShell: null,
  renderNoAccessFallback: null,
  getPropertyFacts: () => null,
  summarizeOpenViews,
};

let globalHost = DEFAULT_HOST;

export function setAcquisitionsHost(adapter) {
  globalHost = { ...DEFAULT_HOST, ...(adapter || {}), router: adapter?.router || defaultRouter() };
  if (adapter && 'supabaseClient' in adapter) {
    setSupabaseClient(adapter.supabaseClient);
  }
  return globalHost;
}

export function getAcquisitionsHost() {
  return globalHost;
}

const AcquisitionsHostContext = createContext(null);

export function AcquisitionsProvider({ host, supabaseClient, router, dealSlug, currentUser, children }) {
  const merged = {
    ...globalHost,
    ...(host || {}),
    ...(supabaseClient !== undefined ? { supabaseClient } : {}),
    ...(router !== undefined ? { router } : {}),
    ...(dealSlug !== undefined ? { dealSlug } : {}),
    ...(currentUser !== undefined ? { currentUser } : {}),
  };

  if (merged.supabaseClient) {
    setSupabaseClient(merged.supabaseClient);
  }

  useEffect(() => {
    if (merged.supabaseClient) setSupabaseClient(merged.supabaseClient);
  }, [merged.supabaseClient]);

  return createElement(AcquisitionsHostContext.Provider, { value: merged }, children);
}

export function useAcquisitionsHost() {
  return useContext(AcquisitionsHostContext) || globalHost;
}
