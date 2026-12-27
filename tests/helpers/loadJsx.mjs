import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import * as React from 'react';
import { transformSync } from 'esbuild';
import { TEAM_INPUT_MOCKS } from '../team-input-mocks.mjs';

const require = createRequire(import.meta.url);
const jsxRuntime = require('react/jsx-runtime');
export const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const ACQ_HOST_PATH = resolve(REPO_ROOT, 'src/acquisitions/host.js');
const ACQ_SHELL_PATH = resolve(REPO_ROOT, 'src/acquisitions/components/Shell.jsx');
const ROOT_SHELL_PATH = resolve(REPO_ROOT, 'src/components/Shell.jsx');

export function createHostStub(overrides = {}) {
  const siteKind = overrides.siteKind ?? '';
  const host = {
    supabaseClient: null,
    router: {
      hash: '',
      currentRoute: { name: 'home', slug: '', tab: '', sub: '' },
      navigate: () => {},
      replace: () => {},
      reload: () => {},
    },
    dealSlug: null,
    currentUser: null,
    siteKind,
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
    summarizeOpenViews: (links = [], views = []) => {
      const linkList = Array.isArray(links) ? links : [];
      const activeLink = linkList.find((l) => l && !l.revoked_at) || null;
      const viewList = Array.isArray(views) ? views : [];
      const visitors = new Set();
      let lastViewed = null;
      for (const v of viewList) {
        if (!v) continue;
        if (v.visitor) visitors.add(String(v.visitor));
        if (v.viewed_at && (!lastViewed || String(v.viewed_at) > lastViewed)) lastViewed = String(v.viewed_at);
      }
      return { activeLink, totalViews: viewList.length, uniqueVisitors: visitors.size, lastViewed };
    },
    ...overrides,
  };
  return {
    __esModule: true,
    VIEWER_REQUEST_ROLES: [
      ['lender', 'Lender'],
      ['reviewer', 'Reviewer'],
    ],
    summarizeOpenViews: host.summarizeOpenViews,
    useAcquisitionsHost: () => host,
    getAcquisitionsHost: () => host,
    setAcquisitionsHost: (next) => Object.assign(host, next || {}),
    AcquisitionsProvider: ({ children }) => children,
  };
}

/**
 * Compile and load a JSX/JS source module in Node tests using esbuild,
 * with explicit module mocks and optional React hook overrides.
 */
export function loadJsx(relPath, mocks = {}, options = {}) {
  const normalizedOpts =
    options && (typeof options.createElement === 'function' || typeof options.useState === 'function')
      ? { reactOverride: options }
      : options || {};
  const {
    reactOverride = React,
    includeTeamInputMocks = true,
    siteKind = '',
    globals = {},
  } = normalizedOpts;

  const mergedMocks = includeTeamInputMocks ? { ...TEAM_INPUT_MOCKS, ...mocks } : { ...mocks };
  const absPath = resolve(REPO_ROOT, relPath);
  const fileDir = dirname(absPath);
  const shellDefaults = createShellStub(reactOverride);

  // Build normalized mock map by resolved path for relative keys
  const resolvedMocks = new Map();
  let siteMock = null;
  let openViewerFactsMock = null;
  for (const [k, v] of Object.entries(mergedMocks)) {
    if (k.startsWith('.')) {
      const r = resolve(fileDir, k);
      resolvedMocks.set(r, v);
      if (k.endsWith('/site.js') || k === './site.js') siteMock = v;
      if (k.endsWith('/openViewerFacts.js') || k === './openViewerFacts.js') openViewerFactsMock = v;
    }
  }

  const wrapShellIfNeeded = (target, val) => {
    if ((target === ACQ_SHELL_PATH || target === ROOT_SHELL_PATH) && val && (typeof val === 'object' || typeof val === 'function')) {
      return typeof val === 'function' ? { ...shellDefaults, default: val, Shell: val, ...val } : { ...shellDefaults, ...val };
    }
    return val;
  };

  const compileAndRun = (targetPath, seen = new Map()) => {
    if (seen.has(targetPath)) return seen.get(targetPath);
    let src = readFileSync(targetPath, 'utf8')
      .replace(/import\.meta\.env\.VITE_SITE_KIND/g, JSON.stringify(siteKind))
      .replace(/import\.meta\.env\.VITE_GUEST_SITE/g, '""')
      .replace(/import\.meta\.env\.VITE_SUPABASE_URL/g, '""')
      .replace(/import\.meta\.env\.VITE_SUPABASE_ANON_KEY/g, '""');

    const code = transformSync(src, {
      loader: targetPath.endsWith('.tsx') ? 'tsx' : 'jsx',
      format: 'cjs',
      jsx: 'automatic',
      sourcefile: targetPath,
    }).code;

    const mod = { exports: {} };
    seen.set(targetPath, mod.exports);
    const curDir = dirname(targetPath);

    const localRequire = (spec) => {
      if (spec === 'react') return mergedMocks.react || reactOverride;
      if (spec === 'react/jsx-runtime') return jsxRuntime;
      if (spec in mergedMocks) {
        const target = spec.startsWith('.') ? resolve(curDir, spec) : spec;
        return wrapShellIfNeeded(target, mergedMocks[spec]);
      }
      if (spec.startsWith('.')) {
        const target = resolve(curDir, spec);
        if (resolvedMocks.has(target)) {
          return wrapShellIfNeeded(target, resolvedMocks.get(target));
        }
        if (target === ACQ_HOST_PATH) {
          const hostOverrides = { siteKind };
          if (openViewerFactsMock && typeof openViewerFactsMock.getOpenViewerFacts === 'function') {
            hostOverrides.getPropertyFacts = openViewerFactsMock.getOpenViewerFacts;
          }
          if (siteMock && typeof siteMock === 'object') {
            if (typeof siteMock.SITE_KIND === 'string') hostOverrides.siteKind = siteMock.SITE_KIND;
            if (typeof siteMock.canAccessCityRecords === 'function') hostOverrides.canAccessCityRecords = siteMock.canAccessCityRecords;
            if (typeof siteMock.canAccessDealPlan === 'function') hostOverrides.canAccessOwnerPlan = siteMock.canAccessDealPlan;
            if (typeof siteMock.roleAllowedHere === 'function') hostOverrides.roleAllowedHere = siteMock.roleAllowedHere;
            if (typeof siteMock.memberPageUrl === 'function') hostOverrides.memberPageUrl = siteMock.memberPageUrl;
            if (typeof siteMock.openViewerUrl === 'function') hostOverrides.openViewerUrl = siteMock.openViewerUrl;
            if (typeof siteMock.roleLinkUrl === 'function') hostOverrides.roleLinkUrl = siteMock.roleLinkUrl;
            if (typeof siteMock.enableAccessRequests === 'function') hostOverrides.enableAccessRequests = siteMock.enableAccessRequests;
          }
          return createHostStub(hostOverrides);
        }
        if (target.endsWith('.jsx') || target.endsWith('.tsx')) {
          return compileAndRun(target, seen);
        }
        if (target.endsWith('.js') && readFileSync(target, 'utf8').includes('import.meta.env')) {
          return compileAndRun(target, seen);
        }
        return require(target);
      }
      return require(spec);
    };

    const globalKeys = Object.keys(globals);
    const globalVals = globalKeys.map((k) => globals[k]);
    new Function('module', 'exports', 'require', ...globalKeys, code)(
      mod,
      mod.exports,
      localRequire,
      ...globalVals,
    );
    seen.set(targetPath, mod.exports);
    return mod.exports;
  };

  return compileAndRun(absPath);
}

export function createShellStub(R = React) {
  return {
    __esModule: true,
    default: ({ children, head }) => R.createElement('div', { 'data-shell': 'true' }, head, children),
    Shell: ({ children, head }) => R.createElement('div', { 'data-shell': 'true' }, head, children),
    Card: ({ children, className }) => R.createElement('section', { className }, children),
    CardTitle: ({ children }) => R.createElement('h2', null, children),
    Button: ({ children, ...p }) => R.createElement('button', p, children),
    Badge: ({ children }) => R.createElement('span', null, children),
    Field: (p) => R.createElement('input', p),
    Empty: ({ children }) => R.createElement('p', null, children),
    Skeleton: ({ label = 'Loading', variant = 'text', className = '' }) =>
      R.createElement('div', { role: 'status', 'aria-label': label, 'data-skeleton': variant, className }),
    InfoTip: ({ label }) =>
      R.createElement('button', { type: 'button', 'aria-label': label || 'Info' }, 'i'),
    OverlayTrigger: ({ children, label, className }) =>
      R.createElement('button', { type: 'button', 'aria-label': label, className }, children),
    PropertyHead: ({ deal }) => R.createElement('h1', null, deal?.title || ''),
    JumpNav: ({ sections = [], active }) =>
      R.createElement(
        'nav',
        { 'data-jump-nav': 'true', 'aria-label': 'Deal sections' },
        R.createElement('style', null, `[data-section]:not([data-section="${active}"]){display:none!important}`),
        sections.map(([k, label]) =>
          R.createElement('a', { key: k, href: `#${k}`, 'aria-current': active === k ? 'location' : undefined }, label),
        ),
      ),
    useSectionScroll: (tab, sections = []) => ({
      activeSection: sections.some(([k]) => k === tab) ? tab : sections[0]?.[0] || 'overview',
      jumpTo: () => {},
    }),
  };
}

export const SHELL_STUB = createShellStub(React);
