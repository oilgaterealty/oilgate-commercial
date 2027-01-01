// OG-ID Install App & PWA Update: the one Install App / Check for Update / Update App button,
// menu item, prompt capture store, hybrid update detector, and browser-specific instruction
// overlay for every Oilgate app (owner, 2026-12-24; PWA update parity, 2026-12-28).
// Install App is for phones and tablets only. A computer never shows it (owner, 2026-12-31).
//
// CANONICAL COPY: oilgate-ai/src/components/og-id/og-id-install.tsx. Other repos hold exact
// copies (src/components/og-id-install.tsx). Do not edit a copy: change this file, then run
// `node scripts/og-id-kit-sync.mjs` in oilgate-ai. Each repo's check fails if its copy differs.
//
// Self-contained on purpose: React and react-dom only, no Tailwind, no icon library, class
// prefix "ogi-". Styles render through React 19 <style> hoisting. Call captureOgIdInstallPrompt()
// from the app's entry file as early as possible (it also runs automatically on import).
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

export type OgIdInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

export type OgIdInstallBrowser =
  | "ios-safari"
  | "ios-chrome"
  | "samsung-internet"
  | "android-chrome"
  | "desktop-chromium"
  | "desktop-safari"
  | "fallback";

export type OgIdInstallOutcome =
  | "accepted"
  | "dismissed"
  | "overlay"
  | "opened-top-level"
  | "already-installed";

export type OgIdUpdateStatus = "idle" | "checking" | "available" | "up-to-date" | "error";

export type OgIdInstallInstructions = {
  browser: OgIdInstallBrowser;
  title: string;
  steps: readonly string[];
};

const DISPLAY_MODES = [
  "(display-mode: standalone)",
  "(display-mode: minimal-ui)",
  "(display-mode: window-controls-overlay)",
] as const;

const SENSITIVE_PARAMS = new Set([
  "code", "state", "token", "access_token", "refresh_token", "id_token",
  "token_hash", "ogid_code", "ogid_state", "ogid_dest", "authorization_id",
  "error", "error_description",
]);

const SYSTEM_SANS =
  "system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif";

const UPDATE_CHECK_MIN_MS = 350;
const UP_TO_DATE_HOLD_MS = 4500;
const TOAST_HOLD_MS = 2000;
const SW_INSTALL_WAIT_MS = 2500;

const CSS = `
.ogi-btn{appearance:none;display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:44px;padding:0 16px;border-radius:var(--ogi-radius,10px);border:1px solid var(--ogi-border,var(--ogl-border,var(--oga-border,rgba(148,163,184,0.32))));background:var(--ogi-bg,transparent);color:var(--ogi-ink,var(--ogl-muted,var(--oga-ink,inherit)));font:600 14px/1.2 ${SYSTEM_SANS};cursor:pointer;text-decoration:none;transition:background-color .12s ease,border-color .12s ease,color .12s ease}
.ogi-btn:hover:not(:disabled){background:var(--ogi-hover,rgba(148,163,184,0.12));color:var(--ogi-hover-ink,var(--ogl-ink,var(--oga-ink,inherit)));border-color:var(--ogi-hover-border,rgba(148,163,184,0.52))}
.ogi-btn:disabled{opacity:.65;cursor:wait}
.ogi-btn:focus-visible{outline:3px solid var(--ogi-focus,var(--ogl-primary,var(--oga-primary,#0A9BFF)));outline-offset:2px}
.ogi-btn svg{flex:none}
.ogi-pre{visibility:hidden!important}
@media (hover:hover) and (pointer:fine){.ogi-pre{display:none!important}}
.ogi-state-available{border-color:var(--ogi-accent,#0A9BFF)!important;background:rgba(10,155,255,0.16)!important;color:var(--ogi-accent-ink,#0A9BFF)!important;font-weight:700!important}
.ogi-state-available:hover:not(:disabled){background:rgba(10,155,255,0.24)!important}
.ogi-state-uptodate{border-color:rgba(22,163,74,0.55)!important;background:rgba(22,163,74,0.14)!important;color:#15803d!important;font-weight:700!important}
.ogi-state-error{border-color:rgba(220,38,38,0.55)!important;background:rgba(220,38,38,0.12)!important;color:#b91c1c!important;font-weight:700!important}
@media (prefers-color-scheme:dark){.ogi-state-uptodate{color:#4ade80!important;border-color:rgba(74,222,128,0.45)!important;background:rgba(34,197,94,0.16)!important}.ogi-state-error{color:#f87171!important;border-color:rgba(248,113,113,0.45)!important;background:rgba(239,68,68,0.16)!important}.ogi-state-available{color:#38bdf8!important}}
.ogi-menu-item{display:flex;align-items:center;justify-content:space-between;gap:8px}
.ogi-menu-item:disabled{opacity:.7;cursor:wait}
.ogi-menu-item-label{display:inline-flex;align-items:center;gap:8px}
.ogi-dot{width:8px;height:8px;border-radius:999px;background:var(--ogi-accent,#0A9BFF);flex:none;box-shadow:0 0 0 3px rgba(10,155,255,0.22)}
.ogi-pill-ok{display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;font:700 12px/1.3 ${SYSTEM_SANS};background:rgba(22,163,74,0.16);color:#15803d;flex:none}
@media (prefers-color-scheme:dark){.ogi-pill-ok{color:#4ade80;background:rgba(34,197,94,0.18)}}
.ogi-toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:1300;max-width:min(360px,calc(100vw - 32px));padding:10px 16px;border-radius:999px;border:1px solid var(--ogi-dialog-border,#243241);background:var(--ogi-dialog-bg,#0B1015);color:var(--ogi-dialog-ink,#F3F6F9);font:600 13px/1.3 ${SYSTEM_SANS};box-shadow:0 12px 32px rgba(0,0,0,0.35);pointer-events:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ogi-toast-ok{border-color:rgba(34,197,94,0.55);background:#052e16;color:#bbf7d0}
.ogi-toast-accent{border-color:rgba(10,155,255,0.65);background:#082f49;color:#e0f2fe}
.ogi-toast-err{border-color:rgba(239,68,68,0.6);background:#450a0a;color:#fecaca}
.ogi-backdrop{position:fixed;inset:0;z-index:1100;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(2,8,20,0.68)}
.ogi-dialog{box-sizing:border-box;width:min(380px,100%);max-height:calc(100dvh - 32px);overflow-y:auto;padding:22px 20px 18px;border-radius:16px;border:1px solid var(--ogi-dialog-border,#243241);background:var(--ogi-dialog-bg,#0B1015);color:var(--ogi-dialog-ink,#F3F6F9);font-family:${SYSTEM_SANS};box-shadow:0 24px 60px rgba(0,0,0,0.45);text-align:left}
.ogi-dialog *,.ogi-dialog *::before,.ogi-dialog *::after{box-sizing:border-box}
.ogi-dialog-title{margin:0;font-size:18px;line-height:1.3;font-weight:700;color:inherit}
.ogi-steps{margin:14px 0 18px;padding-left:22px;list-style:decimal outside;display:grid;gap:10px;font-size:15px;line-height:1.45;color:inherit}
.ogi-steps li{display:list-item}
.ogi-dialog-actions{display:flex;justify-content:flex-end}
.ogi-close{appearance:none;display:inline-flex;align-items:center;justify-content:center;min-height:44px;min-width:88px;padding:0 18px;border-radius:10px;border:1px solid var(--ogi-dialog-border,#34424F);background:var(--ogi-close-bg,#15202B);color:var(--ogi-dialog-ink,#F3F6F9);font:600 15px/1.2 ${SYSTEM_SANS};cursor:pointer}
.ogi-close:hover{filter:brightness(1.12)}
.ogi-close:focus-visible{outline:3px solid var(--ogi-focus,#0A9BFF);outline-offset:2px}
@media (prefers-reduced-motion:reduce){.ogi-btn{transition:none!important}}
`;
type UpdateToast = { text: string; tone: "ok" | "accent" | "err" };

type StoreState = {
  prompt: OgIdInstallPromptEvent | null;
  installed: boolean;
  overlayOpen: boolean;
  appName: string | null;
  returnFocus: HTMLElement | null;
  updateStatus: OgIdUpdateStatus;
  waitingWorker: ServiceWorker | null;
  updateToast: UpdateToast | null;
};

const state: StoreState = {
  prompt: null,
  installed: false,
  overlayOpen: false,
  appName: null,
  returnFocus: null,
  updateStatus: "idle",
  waitingWorker: null,
  updateToast: null,
};

let listenersAttached = false;
let cleanupFns: Array<() => void> = [];
let activeHostId: number | null = null;
let nextHostId = 1;
const hostOwners = new Map<number, (owner: boolean) => void>();
let fallbackDialogEl: HTMLElement | null = null;
let fallbackKeyHandler: ((e: KeyboardEvent) => void) | null = null;
let upToDateTimer: ReturnType<typeof setTimeout> | null = null;
let toastTimer: ReturnType<typeof setTimeout> | null = null;
let checkingPromise: Promise<"available" | "up-to-date" | "error"> | null = null;
let swListenersAttached = false;
let applyingUpdate = false;
let backgroundCheckStarted = false;
const subscribers = new Set<() => void>();

function emit() {
  for (const fn of [...subscribers]) fn();
}

function clearUpToDateTimer() {
  if (upToDateTimer !== null) {
    clearTimeout(upToDateTimer);
    upToDateTimer = null;
  }
}

function clearToastTimer() {
  if (toastTimer !== null) {
    clearTimeout(toastTimer);
    toastTimer = null;
  }
}

function showUpdateToast(text: string, tone: "ok" | "accent" | "err") {
  clearToastTimer();
  state.updateToast = { text, tone };
  emit();
  toastTimer = setTimeout(() => {
    toastTimer = null;
    if (state.updateToast?.text === text) {
      state.updateToast = null;
      emit();
    }
  }, TOAST_HOLD_MS);
}

export function isInstalledApp(win?: Window | null): boolean {
  const target = win ?? (typeof window !== "undefined" ? window : null);
  if (!target) return false;
  try {
    const nav = target.navigator as Navigator & { standalone?: boolean };
    if (nav?.standalone === true) return true;
  } catch {
    // Ignore inaccessible navigator.
  }
  if (typeof target.matchMedia === "function") {
    for (const query of DISPLAY_MODES) {
      try {
        if (target.matchMedia(query).matches) return true;
      } catch {
        // Ignore unsupported media query.
      }
    }
  }
  return false;
}

export function isFramedWindow(win?: Window | null): boolean {
  const target = win ?? (typeof window !== "undefined" ? window : null);
  if (!target) return false;
  try {
    return target.self !== target.top;
  } catch {
    return true;
  }
}

export function sanitizeTopLevelUrl(href: string): string {
  const url = new URL(href);
  for (const key of [...url.searchParams.keys()]) {
    const lower = key.toLowerCase();
    if (SENSITIVE_PARAMS.has(lower) || lower.startsWith("ogid_") || lower.includes("token")) {
      url.searchParams.delete(key);
    }
  }
  url.hash = "";
  return url.toString();
}

export function detectInstallBrowser(ua?: string, maxTouchPoints?: number): OgIdInstallBrowser {
  const nav = typeof navigator !== "undefined" ? navigator : undefined;
  const rawUa = ua ?? nav?.userAgent ?? "";
  const touch = maxTouchPoints ?? nav?.maxTouchPoints ?? 0;

  const isIPhoneOrIPod = /iPhone|iPod/i.test(rawUa);
  const isIPad = /iPad/i.test(rawUa) || (/Macintosh/i.test(rawUa) && touch > 1);
  if (isIPhoneOrIPod || isIPad) {
    if (/CriOS/i.test(rawUa)) return "ios-chrome";
    if (/FxiOS|EdgiOS|OPiOS/i.test(rawUa)) return "fallback";
    return "ios-safari";
  }

  // Samsung Internet UA includes "Chrome", so check it first.
  if (/SamsungBrowser/i.test(rawUa)) return "samsung-internet";
  if (/Android/i.test(rawUa)) {
    if (/Firefox/i.test(rawUa)) return "fallback";
    if (/Chrome|EdgA|Brave|OPR/i.test(rawUa)) return "android-chrome";
    return "fallback";
  }
  if (/Firefox/i.test(rawUa)) return "fallback";
  if (/Chrome|Chromium|Edg\/|Brave|OPR\//i.test(rawUa)) return "desktop-chromium";
  if (/Macintosh|Mac OS X/i.test(rawUa) && /Safari/i.test(rawUa)) return "desktop-safari";
  return "fallback";
}

/**
 * True on a phone or a tablet, false on a computer. Goes by the device, never by the window's width, so a narrow
 * window on a computer stays a computer. iPadOS and large Android tablets call themselves a Mac or Linux: touch
 * tells an iPad from a Mac, and a screen that can be turned tells an Android tablet from a Linux touch laptop.
 */
export function isPhoneOrTablet(win?: Window | null): boolean {
  const target = win ?? (typeof window !== "undefined" ? window : null);
  const nav = target?.navigator as (Navigator & { userAgentData?: { mobile?: boolean } }) | undefined;
  if (!target || !nav) return false;
  const ua = nav.userAgent ?? "";
  const touch = nav.maxTouchPoints ?? 0;
  if (/Windows NT|CrOS/i.test(ua)) return false;
  if (/iPhone|iPad|iPod|Android|Silk|Kindle|Mobile|Tablet/i.test(ua)) return true;
  if (/Macintosh/i.test(ua)) return touch > 1;
  if (nav.userAgentData?.mobile === true) return true;
  return /Linux/i.test(ua) && touch > 1 && "orientation" in target;
}

const noSubscription = () => () => {};

/** "pre" until the page is live in the browser (server HTML), then whether this device gets Install App. */
function useInstallDevice(): "yes" | "no" | "pre" {
  return useSyncExternalStore<"yes" | "no" | "pre">(
    noSubscription,
    () => (isPhoneOrTablet() ? "yes" : "no"),
    () => "pre",
  );
}

export function getInstallInstructions(
  browser: OgIdInstallBrowser,
  appName?: string | null,
): OgIdInstallInstructions {
  const label = appName?.trim() || "this app";
  switch (browser) {
    case "ios-safari":
      return { browser, title: `Install ${label}`, steps: ["Tap the Share icon at the bottom of Safari.", "Scroll down and tap Add to Home Screen.", "Tap Add in the top corner."] };
    case "ios-chrome":
      return { browser, title: `Install ${label}`, steps: ["Tap the Share icon in the address bar.", "Tap Add to Home Screen.", "Tap Add in the top corner."] };
    case "samsung-internet":
      return { browser, title: `Install ${label}`, steps: ["Tap the menu icon at the bottom right of Samsung Internet.", "Tap Add page to.", "Tap Home screen, then tap Add."] };
    case "android-chrome":
      return { browser, title: `Install ${label}`, steps: ["Tap the three-dot menu at the top right of Chrome.", "Tap Install app or Add to Home screen.", "Tap Install to confirm."] };
    case "desktop-chromium":
      return { browser, title: `Install ${label}`, steps: ["Click the install icon on the right side of the address bar, or open the browser menu and choose Install app.", "Click Install to confirm."] };
    case "desktop-safari":
      return { browser, title: `Install ${label}`, steps: ["Open the File menu in Safari.", "Choose Add to Dock.", "Click Add to confirm."] };
    default:
      return { browser: "fallback", title: `Install ${label}`, steps: ["Open your browser menu.", "Choose Install app or Add to Home screen.", "Confirm to place it on your device."] };
  }
}

function normalizeAssetPath(rawUrl: string): string | null {
  try {
    const base = typeof window !== "undefined" ? window.location.origin : "https://og.local";
    const parsed = new URL(rawUrl, base);
    if (!parsed.pathname.includes("/assets/") || !parsed.pathname.endsWith(".js")) return null;
    return parsed.pathname;
  } catch {
    const clean = rawUrl.split(/[?#]/)[0] ?? "";
    if (!clean.includes("/assets/") || !clean.endsWith(".js")) return null;
    return clean.startsWith("/") ? clean : `/${clean}`;
  }
}

/** Extract hashed Vite JS script paths from raw HTML. */
export function extractAssetScriptPaths(html: string): string[] {
  const out = new Set<string>();
  const re = /<script\b[^>]*\bsrc=["']([^"']*\/assets\/[^"'?#]+\.js(?:\?[^"']*)?)["'][^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html)) !== null) {
    const normalized = normalizeAssetPath(match[1]);
    if (normalized) out.add(normalized);
  }
  return [...out];
}

/** Collect hashed Vite JS script paths currently loaded in the document. */
export function getRunningAssetScriptPaths(doc?: Document | null): string[] {
  const target = doc ?? (typeof document !== "undefined" ? document : null);
  if (!target?.scripts) return [];
  const out = new Set<string>();
  for (let i = 0; i < target.scripts.length; i += 1) {
    const src = target.scripts[i]?.getAttribute?.("src") || target.scripts[i]?.src || "";
    if (!src) continue;
    const normalized = normalizeAssetPath(src);
    if (normalized) out.add(normalized);
  }
  return [...out];
}

export function hasNewAssetBundle(runningPaths: readonly string[], fetchedPaths: readonly string[]): boolean {
  if (runningPaths.length === 0 || fetchedPaths.length === 0) return false;
  const running = new Set(runningPaths);
  return fetchedPaths.some((p) => !running.has(p));
}

function markUpdateAvailable(worker?: ServiceWorker | null, announce = true) {
  clearUpToDateTimer();
  if (worker) state.waitingWorker = worker;
  const changed = state.updateStatus !== "available";
  state.updateStatus = "available";
  if (announce && changed) {
    showUpdateToast("Update ready — tap Update App to reload", "accent");
  } else {
    emit();
  }
}

function attachServiceWorkerUpdateListeners() {
  if (typeof navigator === "undefined" || swListenersAttached) return;
  const sw = navigator.serviceWorker;
  if (!sw || typeof sw.getRegistration !== "function") return;
  swListenersAttached = true;

  const onControllerChange = () => {
    if (applyingUpdate && typeof window !== "undefined") {
      applyingUpdate = false;
      window.location.reload();
    }
  };
  try {
    sw.addEventListener?.("controllerchange", onControllerChange);
    cleanupFns.push(() => sw.removeEventListener?.("controllerchange", onControllerChange));
  } catch {
    // Ignore unsupported listener API.
  }

  void sw.getRegistration().then((reg) => {
    if (!reg) return;
    if (reg.waiting && sw.controller) markUpdateAvailable(reg.waiting, false);
    const onUpdateFound = () => {
      const installing = reg.installing;
      if (!installing) return;
      installing.addEventListener?.("statechange", () => {
        if (installing.state === "installed" && sw.controller) {
          markUpdateAvailable(reg.waiting ?? installing, false);
        }
      });
    };
    reg.addEventListener?.("updatefound", onUpdateFound);
    cleanupFns.push(() => reg.removeEventListener?.("updatefound", onUpdateFound));
  }).catch(() => undefined);
}

type UpdateProbeResult = { ok: boolean; found: boolean; worker?: ServiceWorker | null };

async function detectUpdateViaServiceWorker(): Promise<UpdateProbeResult> {
  if (typeof navigator === "undefined") return { ok: false, found: false, worker: null };
  const sw = navigator.serviceWorker;
  if (!sw || typeof sw.getRegistration !== "function") return { ok: false, found: false, worker: null };
  try {
    const reg = await sw.getRegistration();
    if (!reg) return { ok: false, found: false, worker: null };
    if (reg.waiting && sw.controller) return { ok: true, found: true, worker: reg.waiting };
    if (typeof reg.update !== "function") return { ok: false, found: false, worker: null };
    await reg.update();
    if (reg.waiting && sw.controller) return { ok: true, found: true, worker: reg.waiting };
    const installing = reg.installing;
    if (installing && sw.controller) {
      const installed = await new Promise<boolean>((done) => {
        if (installing.state === "installed") { done(true); return; }
        let settled = false;
        const finish = (ok: boolean) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          installing.removeEventListener?.("statechange", onState);
          done(ok);
        };
        const onState = () => {
          if (installing.state === "installed") finish(true);
          else if (installing.state === "redundant") finish(false);
        };
        const timer = setTimeout(() => finish(installing.state === "installed"), SW_INSTALL_WAIT_MS);
        installing.addEventListener?.("statechange", onState);
      });
      if (installed) return { ok: true, found: true, worker: reg.waiting ?? installing };
    }
    return { ok: true, found: false, worker: null };
  } catch {
    return { ok: false, found: false, worker: null };
  }
}

async function detectUpdateViaBundleHash(): Promise<UpdateProbeResult> {
  if (typeof fetch !== "function" || typeof document === "undefined") return { ok: false, found: false };
  const running = getRunningAssetScriptPaths(document);
  if (running.length === 0) return { ok: false, found: false };
  try {
    const res = await fetch(`/?og_update_check=${Date.now()}`, {
      cache: "no-store",
      headers: { "Cache-Control": "no-cache" },
    });
    if (!res.ok) return { ok: false, found: false };
    const html = await res.text();
    const fetched = extractAssetScriptPaths(html);
    if (fetched.length === 0) return { ok: false, found: false };
    return { ok: true, found: hasNewAssetBundle(running, fetched) };
  } catch {
    return { ok: false, found: false };
  }
}

function runQuietBackgroundCheckOnce() {
  if (backgroundCheckStarted || typeof window === "undefined" || !isInstalledApp(window)) return;
  backgroundCheckStarted = true;
  void Promise.all([detectUpdateViaServiceWorker(), detectUpdateViaBundleHash()])
    .then(([swRes, bundleRes]) => {
      if (swRes.found || bundleRes.found) markUpdateAvailable(swRes.worker ?? null, false);
    })
    .catch(() => undefined);
}

/** Hybrid cross-platform PWA update check: SW reg.update() + no-store /index.html script hash compare. */
export function checkForOgIdUpdate(opts?: { minDelayMs?: number }): Promise<"available" | "up-to-date" | "error"> {
  if (checkingPromise) return checkingPromise;
  const minDelay = opts?.minDelayMs ?? UPDATE_CHECK_MIN_MS;
  clearUpToDateTimer();
  state.updateStatus = "checking";
  emit();
  const startedAt = Date.now();
  checkingPromise = (async () => {
    let found = false;
    let verified = false;
    let foundWorker: ServiceWorker | null = null;
    try {
      const [swRes, bundleRes] = await Promise.all([
        detectUpdateViaServiceWorker(),
        detectUpdateViaBundleHash(),
      ]);
      if (swRes.found) { found = true; foundWorker = swRes.worker ?? null; }
      if (bundleRes.found) found = true;
      if (swRes.ok || bundleRes.ok) verified = true;
    } finally {
      const elapsed = Date.now() - startedAt;
      if (minDelay > 0 && elapsed < minDelay) {
        await new Promise((r) => setTimeout(r, minDelay - elapsed));
      }
    }
    if (found) {
      markUpdateAvailable(foundWorker, true);
      return "available";
    }
    if (!verified) {
      state.updateStatus = "error";
      showUpdateToast("Could not check for updates", "err");
      clearUpToDateTimer();
      upToDateTimer = setTimeout(() => {
        upToDateTimer = null;
        if (state.updateStatus === "error") {
          state.updateStatus = "idle";
          emit();
        }
      }, UP_TO_DATE_HOLD_MS);
      return "error";
    }
    state.updateStatus = "up-to-date";
    showUpdateToast("App is up to date", "ok");
    clearUpToDateTimer();
    upToDateTimer = setTimeout(() => {
      upToDateTimer = null;
      if (state.updateStatus === "up-to-date") {
        state.updateStatus = "idle";
        emit();
      }
    }, UP_TO_DATE_HOLD_MS);
    return "up-to-date";
  })().finally(() => { checkingPromise = null; });
  return checkingPromise;
}

/** Activates any waiting Service Worker, clears stale HTML cache entries, and reloads. */
export async function applyOgIdUpdate(): Promise<void> {
  if (typeof window === "undefined") return;
  applyingUpdate = true;
  clearUpToDateTimer();
  let sentSkipWaiting = false;
  try {
    const sw = typeof navigator !== "undefined" ? navigator.serviceWorker : undefined;
    let targetWorker = state.waitingWorker;
    if (!targetWorker && sw && typeof sw.getRegistration === "function") {
      const reg = await sw.getRegistration().catch(() => undefined);
      targetWorker = reg?.waiting ?? null;
    }
    if (targetWorker && typeof targetWorker.postMessage === "function") {
      targetWorker.postMessage({ type: "SKIP_WAITING" });
      sentSkipWaiting = true;
    }
  } catch {
    // Continue to cache cleanup and reload.
  }
  try {
    if (typeof window.caches !== "undefined" && typeof window.caches.keys === "function") {
      const names = await window.caches.keys();
      await Promise.all(names.map(async (name) => {
        const cache = await window.caches.open(name);
        const keys = await cache.keys();
        await Promise.all(keys.filter((req) => {
          try { const p = new URL(req.url).pathname; return p === "/" || p === "/index.html"; }
          catch { return false; }
        }).map((req) => cache.delete(req)));
      }));
    }
  } catch {
    // Ignore Cache Storage errors.
  }
  if (sentSkipWaiting) await new Promise((r) => setTimeout(r, 180));
  if (applyingUpdate) { applyingUpdate = false; window.location.reload(); }
}

export function resetUpToDateStatusIfIdle(): void {
  if (state.updateStatus === "up-to-date" || state.updateStatus === "error") {
    clearUpToDateTimer();
    state.updateStatus = "idle";
    emit();
  }
}

export function captureOgIdInstallPrompt(): void {
  if (typeof window === "undefined" || listenersAttached) return;
  listenersAttached = true;
  state.installed = isInstalledApp(window);

  const onPrompt = (event: Event) => {
    event.preventDefault();
    state.prompt = event as OgIdInstallPromptEvent;
    emit();
  };
  const onInstalled = () => {
    state.installed = isInstalledApp(window);
    state.prompt = null;
    state.overlayOpen = false;
    removeFallbackDialog();
    if (state.installed) attachServiceWorkerUpdateListeners();
    emit();
  };
  window.addEventListener("beforeinstallprompt", onPrompt);
  window.addEventListener("appinstalled", onInstalled);
  cleanupFns.push(() => {
    window.removeEventListener("beforeinstallprompt", onPrompt);
    window.removeEventListener("appinstalled", onInstalled);
  });

  if (typeof window.matchMedia === "function") {
    for (const query of DISPLAY_MODES) {
      try {
        const media = window.matchMedia(query);
        const onChange = () => {
          const next = isInstalledApp(window);
          if (next !== state.installed) {
            state.installed = next;
            if (next) {
              state.prompt = null;
              state.overlayOpen = false;
              removeFallbackDialog();
              attachServiceWorkerUpdateListeners();
            }
            emit();
          }
        };
        if (typeof media.addEventListener === "function") {
          media.addEventListener("change", onChange);
          cleanupFns.push(() => media.removeEventListener("change", onChange));
        }
      } catch {
        // Ignore unsupported media query.
      }
    }
  }
  attachServiceWorkerUpdateListeners();
  runQuietBackgroundCheckOnce();
}

function removeFallbackDialog() {
  if (fallbackKeyHandler && typeof document !== "undefined") {
    document.removeEventListener("keydown", fallbackKeyHandler);
  }
  fallbackKeyHandler = null;
  if (fallbackDialogEl) { fallbackDialogEl.remove(); fallbackDialogEl = null; }
}

function mountFallbackDialog() {
  if (typeof document === "undefined") return;
  removeFallbackDialog();
  const instructions = getInstallInstructions(detectInstallBrowser(), state.appName);
  const backdrop = document.createElement("div");
  backdrop.className = "ogi-backdrop";
  backdrop.setAttribute("data-testid", "og-id-install-overlay");
  const dialog = document.createElement("div");
  dialog.className = "ogi-dialog";
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  dialog.setAttribute("aria-labelledby", "ogi-fallback-title");
  const title = document.createElement("h2");
  title.id = "ogi-fallback-title";
  title.className = "ogi-dialog-title";
  title.textContent = instructions.title;
  const list = document.createElement("ol");
  list.className = "ogi-steps";
  for (const step of instructions.steps) {
    const li = document.createElement("li");
    li.textContent = step;
    list.appendChild(li);
  }
  const actions = document.createElement("div");
  actions.className = "ogi-dialog-actions";
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "ogi-close";
  closeBtn.textContent = "Close";
  closeBtn.addEventListener("click", () => closeOgIdInstallOverlay());
  actions.appendChild(closeBtn);
  dialog.appendChild(title);
  dialog.appendChild(list);
  dialog.appendChild(actions);
  backdrop.appendChild(dialog);
  backdrop.addEventListener("mousedown", (e) => { if (e.target === backdrop) closeOgIdInstallOverlay(); });
  if (!document.getElementById("ogi-fallback-style")) {
    const style = document.createElement("style");
    style.id = "ogi-fallback-style";
    style.textContent = CSS;
    document.head.appendChild(style);
  }
  fallbackKeyHandler = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); closeOgIdInstallOverlay(); }
    else if (e.key === "Tab") { e.preventDefault(); closeBtn.focus(); }
  };
  document.addEventListener("keydown", fallbackKeyHandler);
  document.body.appendChild(backdrop);
  fallbackDialogEl = backdrop;
  closeBtn.focus();
}

export function openOgIdInstallOverlay(opts?: { appName?: string | null; returnFocus?: HTMLElement | null }): void {
  state.appName = opts?.appName ?? null;
  state.returnFocus = opts?.returnFocus ?? (typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null);
  state.overlayOpen = true;
  if (activeHostId === null) mountFallbackDialog();
  emit();
}

export function closeOgIdInstallOverlay(): void {
  const wasOpen = state.overlayOpen || fallbackDialogEl !== null;
  const back = state.returnFocus;
  state.overlayOpen = false;
  state.returnFocus = null;
  removeFallbackDialog();
  if (wasOpen) emit();
  if (back && back.isConnected && typeof back.focus === "function") back.focus();
}

export async function triggerOgIdInstall(opts?: { appName?: string | null; returnFocus?: HTMLElement | null }): Promise<{ outcome: OgIdInstallOutcome; url?: string }> {
  if (typeof window === "undefined") return { outcome: "overlay" };
  captureOgIdInstallPrompt();
  if (isInstalledApp(window)) {
    state.installed = true;
    state.prompt = null;
    emit();
    return { outcome: "already-installed" };
  }
  if (isFramedWindow(window)) {
    const clean = sanitizeTopLevelUrl(window.location.href);
    window.open(clean, "_blank", "noopener,noreferrer");
    return { outcome: "opened-top-level", url: clean };
  }
  const promptEvent = state.prompt;
  if (promptEvent) {
    state.prompt = null;
    emit();
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      return { outcome: choice?.outcome === "accepted" ? "accepted" : "dismissed" };
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return { outcome: "dismissed" };
      openOgIdInstallOverlay(opts);
      return { outcome: "overlay" };
    }
  }
  openOgIdInstallOverlay(opts);
  return { outcome: "overlay" };
}

export function getOgIdInstallSnapshot() {
  return {
    hasPrompt: state.prompt !== null,
    installed: state.installed,
    overlayOpen: state.overlayOpen,
    appName: state.appName,
    updateStatus: state.updateStatus,
    hasUpdateToast: state.updateToast !== null,
    updateToast: state.updateToast,
  };
}

export function useOgIdInstallState() {
  const [snap, setSnap] = useState(() => getOgIdInstallSnapshot());
  useEffect(() => {
    captureOgIdInstallPrompt();
    const sync = () => setSnap(getOgIdInstallSnapshot());
    subscribers.add(sync);
    sync();
    return () => { subscribers.delete(sync); };
  }, []);
  return snap;
}

export function resetOgIdInstallForTests(): void {
  for (const fn of cleanupFns) fn();
  cleanupFns = [];
  listenersAttached = false;
  swListenersAttached = false;
  backgroundCheckStarted = false;
  applyingUpdate = false;
  checkingPromise = null;
  clearUpToDateTimer();
  clearToastTimer();
  removeFallbackDialog();
  activeHostId = null;
  hostOwners.clear();
  state.prompt = null;
  state.installed = false;
  state.overlayOpen = false;
  state.appName = null;
  state.returnFocus = null;
  state.updateStatus = "idle";
  state.waitingWorker = null;
  state.updateToast = null;
  subscribers.clear();
}

function getButtonLabel(installed: boolean, updateStatus: OgIdUpdateStatus): string {
  if (!installed) return "Install App";
  if (updateStatus === "available") return "Update App";
  if (updateStatus === "checking") return "Checking for Update…";
  if (updateStatus === "up-to-date") return "Up to Date ✓";
  if (updateStatus === "error") return "Could not check";
  return "Check for Update";
}

function InstallIcon() {
  return (
    <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M12 3v12" /><path d="m7 10 5 5 5-5" /><path d="M5 19h14" />
    </svg>
  );
}

function UpdateIcon() {
  return (
    <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M21 12a9 9 0 1 1-2.64-6.36" /><path d="M21 3v6h-6" />
    </svg>
  );
}

export function OgIdInstallOverlayHost() {
  const idRef = useRef<number | null>(null);
  if (idRef.current === null) idRef.current = nextHostId++;
  const [isOwner, setIsOwner] = useState(false);
  const snap = useOgIdInstallState();
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();

  useEffect(() => {
    const id = idRef.current!;
    hostOwners.set(id, setIsOwner);
    if (activeHostId === null || activeHostId === id) {
      activeHostId = id;
      setIsOwner(true);
      if (state.overlayOpen && fallbackDialogEl) removeFallbackDialog();
    }
    return () => {
      hostOwners.delete(id);
      if (activeHostId === id) {
        activeHostId = null;
        const nextEntry = hostOwners.entries().next().value as [number, (owner: boolean) => void] | undefined;
        if (nextEntry) {
          activeHostId = nextEntry[0];
          nextEntry[1](true);
        }
      }
    };
  }, []);

  const open = isOwner && snap.overlayOpen && !snap.installed;
  const toast = isOwner ? snap.updateToast : null;

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); closeOgIdInstallOverlay(); return; }
      if (e.key !== "Tab" || !dialogRef.current) return;
      const focusable = [...dialogRef.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])')];
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!dialogRef.current.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

  if ((!open && !toast) || typeof document === "undefined") return null;
  const instructions = open ? getInstallInstructions(detectInstallBrowser(), snap.appName) : null;

  return createPortal(
    <>
      <style href="ogi-install" precedence="default">{CSS}</style>
      {open && instructions ? (
        <div className="ogi-backdrop" data-testid="og-id-install-overlay" data-browser={instructions.browser} onMouseDown={(e) => { if (e.target === e.currentTarget) closeOgIdInstallOverlay(); }}>
          <div ref={dialogRef} className="ogi-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}>
            <h2 id={titleId} className="ogi-dialog-title">{instructions.title}</h2>
            <ol className="ogi-steps">{instructions.steps.map((step) => <li key={step}>{step}</li>)}</ol>
            <div className="ogi-dialog-actions">
              <button ref={closeRef} type="button" className="ogi-close" onClick={() => closeOgIdInstallOverlay()} data-testid="og-id-install-close">Close</button>
            </div>
          </div>
        </div>
      ) : null}
      {toast ? (
        <div className={`oga-toast ogi-toast ${toast.tone === "ok" ? "ogi-toast-ok" : toast.tone === "err" ? "ogi-toast-err" : "ogi-toast-accent"}`} role="status" aria-live="polite" data-testid="og-id-update-toast">
          {toast.text}
        </div>
      ) : null}
    </>,
    document.body,
  );
}

export type OgIdInstallButtonProps = { appName?: string | null; preview?: boolean; className?: string; testId?: string };

export function OgIdInstallButton({ appName, preview = false, className, testId = "og-id-install-btn" }: OgIdInstallButtonProps) {
  const snap = useOgIdInstallState();
  const device = useInstallDevice();
  const btnRef = useRef<HTMLButtonElement>(null);
  const installedMode = !preview && device !== "pre" && snap.installed;
  const label = getButtonLabel(installedMode, snap.updateStatus);
  const stateClass = installedMode
    ? (snap.updateStatus === "available"
      ? "ogi-state-available"
      : snap.updateStatus === "up-to-date"
        ? "ogi-state-uptodate"
        : snap.updateStatus === "error"
          ? "ogi-state-error"
          : "")
    : "";
  const isChecking = installedMode && snap.updateStatus === "checking";

  if (device === "no" && !installedMode) return null;

  return (
    <>
      <style href="ogi-install" precedence="default">{CSS}</style>
      <button
        ref={btnRef}
        type="button"
        className={`ogi-btn ${device === "pre" ? "ogi-pre" : ""} ${stateClass} ${className ?? ""}`.trim()}
        data-testid={testId}
        data-mode={installedMode ? "installed" : "browser"}
        data-update-state={installedMode ? snap.updateStatus : "install"}
        aria-busy={isChecking || undefined}
        disabled={isChecking}
        onClick={() => {
          if (preview) return;
          if (installedMode) {
            if (snap.updateStatus === "available") void applyOgIdUpdate();
            else void checkForOgIdUpdate();
            return;
          }
          void triggerOgIdInstall({ appName, returnFocus: btnRef.current });
        }}
      >
        {installedMode ? (snap.updateStatus === "available" ? <span className="ogi-dot" aria-hidden="true" /> : <UpdateIcon />) : <InstallIcon />}
        <span>{label}</span>
      </button>
      {preview ? null : <OgIdInstallOverlayHost />}
    </>
  );
}

export type OgIdInstallMenuItemProps = { appName?: string | null; onBeforeAction?: () => void; returnFocus?: { current: HTMLElement | null }; className?: string; testId?: string };

export function OgIdInstallMenuItem({ appName, onBeforeAction, returnFocus, className, testId = "account-install-app" }: OgIdInstallMenuItemProps) {
  const snap = useOgIdInstallState();
  const device = useInstallDevice();
  useEffect(() => () => { resetUpToDateStatusIfIdle(); }, []);
  const installedMode = device !== "pre" && snap.installed;
  const label = getButtonLabel(installedMode, snap.updateStatus);
  const stateClass = installedMode
    ? (snap.updateStatus === "available"
      ? "ogi-state-available"
      : snap.updateStatus === "up-to-date"
        ? "ogi-state-uptodate"
        : snap.updateStatus === "error"
          ? "ogi-state-error"
          : "")
    : "";
  const isChecking = installedMode && snap.updateStatus === "checking";

  if (device === "no" && !installedMode) return <OgIdInstallOverlayHost />;

  return (
    <>
      <style href="ogi-install" precedence="default">{CSS}</style>
      <button
        type="button"
        role="menuitem"
        className={`${className ?? "oga-menu-item ogi-menu-item"} ${device === "pre" ? "ogi-pre" : ""} ${stateClass}`.trim()}
        data-testid={testId}
        data-mode={installedMode ? "installed" : "browser"}
        data-update-state={installedMode ? snap.updateStatus : "install"}
        aria-busy={isChecking || undefined}
        disabled={isChecking}
        onClick={() => {
          if (installedMode) {
            if (snap.updateStatus === "available") void applyOgIdUpdate();
            else void checkForOgIdUpdate();
            return;
          }
          const back = returnFocus?.current ?? null;
          onBeforeAction?.();
          void triggerOgIdInstall({ appName, returnFocus: back });
        }}
      >
        <span className="ogi-menu-item-label">
          {installedMode && snap.updateStatus === "available" ? <span className="ogi-dot" aria-hidden="true" /> : null}
          <span>{label}</span>
        </span>
        {installedMode && snap.updateStatus === "up-to-date" ? <span className="ogi-pill-ok" aria-hidden="true">Verified</span> : null}
      </button>
      <OgIdInstallOverlayHost />
    </>
  );
}

// Early capture runs immediately on import so beforeinstallprompt is never missed.
if (typeof window !== "undefined") {
  captureOgIdInstallPrompt();
}
