// OG-ID Install App: the one Install App button, menu item, prompt capture store, and
// browser-specific instruction overlay for every Oilgate app (owner, 2026-12-24).
//
// CANONICAL COPY: oilgate-ai/src/components/og-id/og-id-install.tsx. Other repos hold exact
// copies (src/components/og-id-install.tsx). Do not edit a copy: change this file, then run
// `node scripts/og-id-kit-sync.mjs` in oilgate-ai. Each repo's check fails if its copy differs.
//
// Self-contained on purpose: React and react-dom only, no Tailwind, no icon library, class
// prefix "ogi-". Styles render through React 19 <style> hoisting. Call captureOgIdInstallPrompt()
// from the app's entry file as early as possible (it also runs automatically on import).
import { useEffect, useId, useRef, useState } from "react";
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
  "code",
  "state",
  "token",
  "access_token",
  "refresh_token",
  "id_token",
  "token_hash",
  "ogid_code",
  "ogid_state",
  "ogid_dest",
  "authorization_id",
  "error",
  "error_description",
]);

const SYSTEM_SANS =
  "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

const CSS = `
.ogi-btn{appearance:none;display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:44px;padding:0 16px;border-radius:var(--ogi-radius,10px);border:1px solid var(--ogi-border,var(--ogl-border,var(--oga-border,rgba(148,163,184,0.32))));background:var(--ogi-bg,transparent);color:var(--ogi-ink,var(--ogl-muted,var(--oga-ink,inherit)));font:600 14px/1.2 ${SYSTEM_SANS};cursor:pointer;text-decoration:none;transition:background-color .12s ease,border-color .12s ease,color .12s ease}
.ogi-btn:hover:not(:disabled){background:var(--ogi-hover,rgba(148,163,184,0.12));color:var(--ogi-hover-ink,var(--ogl-ink,var(--oga-ink,inherit)));border-color:var(--ogi-hover-border,rgba(148,163,184,0.52))}
.ogi-btn:disabled{opacity:.6;cursor:not-allowed}
.ogi-btn:focus-visible{outline:3px solid var(--ogi-focus,var(--ogl-primary,var(--oga-primary,#0A9BFF)));outline-offset:2px}
.ogi-btn svg{flex:none}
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

type StoreState = {
  prompt: OgIdInstallPromptEvent | null;
  installed: boolean;
  overlayOpen: boolean;
  appName: string | null;
  returnFocus: HTMLElement | null;
};

const state: StoreState = {
  prompt: null,
  installed: false,
  overlayOpen: false,
  appName: null,
  returnFocus: null,
};

let listenersAttached = false;
let cleanupFns: Array<() => void> = [];
let activeHostId: number | null = null;
let nextHostId = 1;
let fallbackDialogEl: HTMLElement | null = null;
let fallbackKeyHandler: ((e: KeyboardEvent) => void) | null = null;
const subscribers = new Set<() => void>();

function emit() {
  for (const fn of [...subscribers]) fn();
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
  const isIos = isIPhoneOrIPod || isIPad;

  if (isIos) {
    if (/CriOS/i.test(rawUa)) return "ios-chrome";
    if (/FxiOS|EdgiOS|OPiOS/i.test(rawUa)) return "fallback";
    if (/Safari/i.test(rawUa) && !/Chrome|Chromium/i.test(rawUa)) return "ios-safari";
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

export function getInstallInstructions(
  browser: OgIdInstallBrowser,
  appName?: string | null,
): OgIdInstallInstructions {
  const label = appName?.trim() || "this app";
  switch (browser) {
    case "ios-safari":
      return {
        browser,
        title: `Install ${label}`,
        steps: [
          "Tap the Share icon at the bottom of Safari.",
          "Scroll down and tap Add to Home Screen.",
          "Tap Add in the top corner.",
        ],
      };
    case "ios-chrome":
      return {
        browser,
        title: `Install ${label}`,
        steps: [
          "Tap the Share icon in the address bar.",
          "Tap Add to Home Screen.",
          "Tap Add in the top corner.",
        ],
      };
    case "samsung-internet":
      return {
        browser,
        title: `Install ${label}`,
        steps: [
          "Tap the menu icon at the bottom right of Samsung Internet.",
          "Tap Add page to.",
          "Tap Home screen, then tap Add.",
        ],
      };
    case "android-chrome":
      return {
        browser,
        title: `Install ${label}`,
        steps: [
          "Tap the three-dot menu at the top right of Chrome.",
          "Tap Install app or Add to Home screen.",
          "Tap Install to confirm.",
        ],
      };
    case "desktop-chromium":
      return {
        browser,
        title: `Install ${label}`,
        steps: [
          "Click the install icon on the right side of the address bar, or open the browser menu and choose Install app.",
          "Click Install to confirm.",
        ],
      };
    case "desktop-safari":
      return {
        browser,
        title: `Install ${label}`,
        steps: [
          "Open the File menu in Safari.",
          "Choose Add to Dock.",
          "Click Add to confirm.",
        ],
      };
    default:
      return {
        browser: "fallback",
        title: `Install ${label}`,
        steps: [
          "Open your browser menu.",
          "Choose Install app or Add to Home screen.",
          "Confirm to place it on your device.",
        ],
      };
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
}

function removeFallbackDialog() {
  if (fallbackKeyHandler && typeof document !== "undefined") {
    document.removeEventListener("keydown", fallbackKeyHandler);
  }
  fallbackKeyHandler = null;
  if (fallbackDialogEl) {
    fallbackDialogEl.remove();
    fallbackDialogEl = null;
  }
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
  backdrop.addEventListener("mousedown", (e) => {
    if (e.target === backdrop) closeOgIdInstallOverlay();
  });

  if (!document.getElementById("ogi-fallback-style")) {
    const style = document.createElement("style");
    style.id = "ogi-fallback-style";
    style.textContent = CSS;
    document.head.appendChild(style);
  }

  fallbackKeyHandler = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      closeOgIdInstallOverlay();
    } else if (e.key === "Tab") {
      e.preventDefault();
      closeBtn.focus();
    }
  };
  document.addEventListener("keydown", fallbackKeyHandler);
  document.body.appendChild(backdrop);
  fallbackDialogEl = backdrop;
  closeBtn.focus();
}

export function openOgIdInstallOverlay(opts?: {
  appName?: string | null;
  returnFocus?: HTMLElement | null;
}): void {
  state.appName = opts?.appName ?? null;
  state.returnFocus =
    opts?.returnFocus ??
    (typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null);
  state.overlayOpen = true;
  if (activeHostId === null) {
    mountFallbackDialog();
  }
  emit();
}

export function closeOgIdInstallOverlay(): void {
  const wasOpen = state.overlayOpen || fallbackDialogEl !== null;
  const back = state.returnFocus;
  state.overlayOpen = false;
  state.returnFocus = null;
  removeFallbackDialog();
  if (wasOpen) emit();
  if (back && back.isConnected && typeof back.focus === "function") {
    back.focus();
  }
}

export async function triggerOgIdInstall(opts?: {
  appName?: string | null;
  returnFocus?: HTMLElement | null;
}): Promise<{ outcome: OgIdInstallOutcome; url?: string }> {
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
    // A captured prompt can only be used once: clear it before invoking prompt().
    state.prompt = null;
    emit();
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      return { outcome: choice?.outcome === "accepted" ? "accepted" : "dismissed" };
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        return { outcome: "dismissed" };
      }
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
  };
}

export function useOgIdInstallState() {
  const [snap, setSnap] = useState(() => getOgIdInstallSnapshot());
  useEffect(() => {
    captureOgIdInstallPrompt();
    const sync = () => setSnap(getOgIdInstallSnapshot());
    subscribers.add(sync);
    sync();
    return () => {
      subscribers.delete(sync);
    };
  }, []);
  return snap;
}

export function resetOgIdInstallForTests(): void {
  for (const fn of cleanupFns) fn();
  cleanupFns = [];
  listenersAttached = false;
  removeFallbackDialog();
  activeHostId = null;
  state.prompt = null;
  state.installed = false;
  state.overlayOpen = false;
  state.appName = null;
  state.returnFocus = null;
  subscribers.clear();
}

function InstallIcon() {
  return (
    <svg
      width={16}
      height={16}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M12 3v12" />
      <path d="m7 10 5 5 5-5" />
      <path d="M5 19h14" />
    </svg>
  );
}

/**
 * Singleton portal host for the browser-specific Install App overlay.
 * Mounts inside OgIdLoginCard / OgIdInstallButton and OgIdAccountSheet so only one dialog exists.
 */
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
    if (activeHostId === null || activeHostId === id) {
      activeHostId = id;
      setIsOwner(true);
      if (state.overlayOpen && fallbackDialogEl) {
        removeFallbackDialog();
      }
    }
    return () => {
      if (activeHostId === id) activeHostId = null;
    };
  }, []);

  const open = isOwner && snap.overlayOpen && !snap.installed;

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeOgIdInstallOverlay();
        return;
      }
      if (e.key !== "Tab" || !dialogRef.current) return;
      const focusable = [
        ...dialogRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ];
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!dialogRef.current.contains(document.activeElement)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

  if (!open || typeof document === "undefined") return null;
  const instructions = getInstallInstructions(detectInstallBrowser(), snap.appName);

  return createPortal(
    <>
      <style href="ogi-install" precedence="default">
        {CSS}
      </style>
      <div
        className="ogi-backdrop"
        data-testid="og-id-install-overlay"
        data-browser={instructions.browser}
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) closeOgIdInstallOverlay();
        }}
      >
        <div
          ref={dialogRef}
          className="ogi-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
        >
          <h2 id={titleId} className="ogi-dialog-title">
            {instructions.title}
          </h2>
          <ol className="ogi-steps">
            {instructions.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          <div className="ogi-dialog-actions">
            <button
              ref={closeRef}
              type="button"
              className="ogi-close"
              onClick={() => closeOgIdInstallOverlay()}
              data-testid="og-id-install-close"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </>,
    document.body,
  );
}

export type OgIdInstallButtonProps = {
  appName?: string | null;
  preview?: boolean;
  className?: string;
  testId?: string;
};

/** Permanent Install App button for login cards and app shell footers. */
export function OgIdInstallButton({
  appName,
  preview = false,
  className,
  testId = "og-id-install-btn",
}: OgIdInstallButtonProps) {
  const snap = useOgIdInstallState();
  const btnRef = useRef<HTMLButtonElement>(null);

  if (!preview && snap.installed) return null;

  return (
    <>
      <style href="ogi-install" precedence="default">
        {CSS}
      </style>
      <button
        ref={btnRef}
        type="button"
        className={`ogi-btn ${className ?? ""}`.trim()}
        data-testid={testId}
        onClick={() => {
          if (preview) return;
          void triggerOgIdInstall({ appName, returnFocus: btnRef.current });
        }}
      >
        <InstallIcon />
        <span>Install App</span>
      </button>
      {preview ? null : <OgIdInstallOverlayHost />}
    </>
  );
}

export type OgIdInstallMenuItemProps = {
  appName?: string | null;
  onBeforeAction?: () => void;
  returnFocus?: { current: HTMLElement | null };
  className?: string;
  testId?: string;
};

/** Permanent Install App item for account menus (closes the menu before opening any overlay). */
export function OgIdInstallMenuItem({
  appName,
  onBeforeAction,
  returnFocus,
  className,
  testId = "account-install-app",
}: OgIdInstallMenuItemProps) {
  const snap = useOgIdInstallState();
  if (snap.installed) return null;

  return (
    <button
      type="button"
      role="menuitem"
      className={className ?? "oga-menu-item ogi-menu-item"}
      data-testid={testId}
      onClick={() => {
        const back = returnFocus?.current ?? null;
        onBeforeAction?.();
        void triggerOgIdInstall({ appName, returnFocus: back });
      }}
    >
      Install App
    </button>
  );
}

// Early capture runs immediately on import so beforeinstallprompt is never missed.
if (typeof window !== "undefined") {
  captureOgIdInstallPrompt();
}
