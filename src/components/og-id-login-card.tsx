// OG-ID login card: the one sign-in card for every Oilgate app and every person who signs in
// to one. Each app only picks a theme (or passes its own).
//
// CANONICAL COPY: oilgate-ai/src/components/og-id/og-id-login-card.tsx. Other repos hold exact
// copies (src/components/og-id-login-card.tsx). Do not edit a copy: change this file, then run
// `node scripts/og-id-kit-sync.mjs` in oilgate-ai. Each repo's check fails if its copy differs.
// How to add an app: oilgate-ai/docs/og-id-kit.md, "Add OG-ID to a new app".
//
// Self-contained on purpose: React only, no Tailwind, no icon library. Styles are one string
// (class prefix "ogl-") rendered through React's <style> hoisting, so the file works in any
// React 19 app. Presentational only: no auth logic lives here. The page passes handlers, a busy
// flag, notices and an optional email form; it keeps every redirect and access check itself.
import { Fragment, useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { OgIdInstallButton } from "./og-id-install";

/** Where the shared brand logos are served. Every Oilgate app loads them from here. */
export const OG_ID_BRAND_ORIGIN = "https://oilgateai.com";
export const OG_ID_PRIVACY_URL = "https://oilgateai.com/privacy";
export const OG_ID_TERMS_URL = "https://oilgateai.com/terms";

export type OgIdParentBrand = "crew" | "ai" | "realty" | "commercial" | "vr";

export type OgIdRequestingApp = {
  name: string;
  lightSrc: string;
  darkSrc?: string;
  tileBg?: string;
  accent?: "studio" | "wellness" | "klas";
};

/** Real logo files from public/brand/logos/ only. "-dark" variants are white for dark cards. */
export const OG_ID_PARENT_LOGOS: Readonly<
  Record<OgIdParentBrand, { name: string; lightSrc: string; darkSrc: string }>
> = {
  crew: {
    name: "Oilgate Crew",
    lightSrc: "/brand/logos/crew-mark.png",
    darkSrc: "/brand/logos/crew-mark-dark.png",
  },
  ai: {
    name: "Oilgate AI",
    lightSrc: "/brand/logos/ai-mark.png",
    darkSrc: "/brand/logos/ai-mark.png",
  },
  realty: {
    name: "Oilgate Realty",
    lightSrc: "/brand/logos/realty-mark.png",
    darkSrc: "/brand/logos/realty-mark-dark.png",
  },
  commercial: {
    name: "Oilgate Commercial",
    lightSrc: "/brand/logos/commercial-mark.png",
    darkSrc: "/brand/logos/commercial-mark.png",
  },
  vr: {
    name: "Oilgate Vacation Rentals",
    lightSrc: "/brand/logos/vr-mark.png",
    darkSrc: "/brand/logos/vr-mark-dark.png",
  },
};

export function defaultParentsForTheme(themeKey: string): readonly OgIdParentBrand[] {
  return themeKey === "realty" ? ["crew", "realty"] : ["crew", "ai"];
}

export function isDarkCardColor(cardBg: string): boolean {
  const clean = /^#([0-9a-f]{6})$/i.exec(cardBg.trim());
  if (!clean) return false;
  const hex = clean[1];
  const r = Number.parseInt(hex.slice(0, 2), 16);
  const g = Number.parseInt(hex.slice(2, 4), 16);
  const b = Number.parseInt(hex.slice(4, 6), 16);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 140;
}

/**
 * TEMPORARY OG-ID logo (a fingerprint). The owner will design the real one: swap it here and
 * every card, button and footer changes with it.
 */
export function OgIdLogo({ size = 18, color = "currentColor", title }: { size?: number; color?: string; title?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
      focusable="false"
      className="ogl-logo-svg"
    >
      <path d="M6.3 5.7A8 8 0 0 1 20 12v1.5" />
      <path d="M4 12a8 8 0 0 1 1-3.9" />
      <path d="M4.3 16A8 8 0 0 1 4 14" />
      <path d="M8 12a4 4 0 0 1 8 0v1c0 2.2-.6 4.3-1.6 6" />
      <path d="M8 15.5c0 1.6-.4 3.1-1.1 4.4" />
      <path d="M12 12v1.5c0 3-.9 5.7-2.4 8" />
      <path d="M19.6 17c-.3 1.2-.7 2.4-1.2 3.4" />
    </svg>
  );
}

/** Logo zone content. "full" fills the logo and name zones together (Realty). */
export type OgIdLoginLogo =
  | { kind: "mark"; src: string; alt: string }
  | { kind: "full"; src: string; alt: string }
  | { kind: "ogid"; tile: string };

/** Name zone content. An image name falls back to the app name as text if it fails. */
export type OgIdLoginName =
  | { kind: "image"; src: string; alt: string; width: number }
  | { kind: "text"; family?: string; weight?: number; size?: number };

export type OgIdLoginTheme = {
  /** Short id, also used for data-theme. */
  key: string;
  appName: string;
  logo: OgIdLoginLogo;
  name: OgIdLoginName;
  pageBg: string;
  cardBg: string;
  border: string;
  ink: string;
  muted: string;
  primary: string;
  primaryInk: string;
  secondBg: string;
  secondBorder: string;
  buttonRadius: string;
  cardRadius?: string;
  shadow?: string;
  /** false on the OG-ID page itself: no "Continue With OG-ID" button there. */
  ogIdButton?: boolean;
};

export type OgIdLoginThemeKey = "ai" | "realty" | "studio" | "wellness" | "ogid" | "default";

const AI_MARK = "/brand/logos/ai-mark.png";
const AI_LOCKUP = "/brand/logos/ai-lockup.png";
const REALTY_MARK = "/brand/logos/realty-mark.png";
const SYSTEM_SANS =
  "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

const DARK = {
  pageBg: "#04070C",
  cardBg: "#0B1015",
  border: "#1E2A35",
  ink: "#F3F6F9",
  muted: "#9BA7B3",
  primary: "#0A9BFF",
  primaryInk: "#03111D",
  secondBg: "transparent",
  secondBorder: "#34424F",
  buttonRadius: "10px",
};

/** One entry per app. A future app copies "default" and changes appName (and colors if it wants). */
export const OG_ID_LOGIN_THEMES: Record<OgIdLoginThemeKey, OgIdLoginTheme> = {
  ai: {
    key: "ai",
    appName: "Oilgate AI",
    logo: { kind: "mark", src: AI_MARK, alt: "" },
    name: { kind: "image", src: AI_LOCKUP, alt: "Oilgate AI", width: 272 },
    ...DARK,
  },
  realty: {
    key: "realty",
    appName: "Oilgate Realty",
    logo: { kind: "full", src: REALTY_MARK, alt: "Oilgate Realty" },
    name: { kind: "text" },
    pageBg: "linear-gradient(155deg,#071D30 0%,#0B2742 60%,#123A5A 100%)",
    cardBg: "#FFFFFF",
    border: "#DDE4EA",
    ink: "#0B2239",
    muted: "#5A6B7B",
    primary: "#0C2A46",
    primaryInk: "#FFFFFF",
    secondBg: "#FFFFFF",
    secondBorder: "#C3CED8",
    buttonRadius: "10px",
    shadow: "0 24px 60px rgba(0,0,0,.28)",
  },
  studio: {
    key: "studio",
    appName: "Oilgate Studio",
    logo: { kind: "mark", src: AI_MARK, alt: "" },
    name: { kind: "text", family: SYSTEM_SANS, weight: 700, size: 28 },
    pageBg: "#FAF8F5",
    cardBg: "#FFFFFF",
    border: "#E6E1DA",
    ink: "#1D1B19",
    muted: "#68625B",
    primary: "#7C3AED",
    primaryInk: "#FFFFFF",
    secondBg: "#FFFFFF",
    secondBorder: "#CFC8BF",
    buttonRadius: "10px",
    shadow: "0 20px 50px rgba(30,20,60,.07)",
  },
  wellness: {
    key: "wellness",
    appName: "Oilgate Wellness",
    logo: { kind: "mark", src: AI_MARK, alt: "" },
    name: { kind: "text", family: "Georgia, 'Times New Roman', serif", weight: 400, size: 32 },
    pageBg: "linear-gradient(120deg,#F0D2BC 0%,#F4DFD1 45%,#EAE6DA 100%)",
    cardBg: "#FBF6EF",
    border: "#DCCFC5",
    ink: "#46261B",
    muted: "#6E4B3E",
    primary: "#6F3527",
    primaryInk: "#FFFFFF",
    secondBg: "#E8C2A8",
    secondBorder: "#CFA389",
    buttonRadius: "999px",
    cardRadius: "140px 140px 24px 24px",
    shadow: "0 20px 50px rgba(70,35,20,.12)",
  },
  ogid: {
    key: "ogid",
    appName: "OG-ID",
    logo: { kind: "ogid", tile: "#0A2236" },
    name: { kind: "text", family: SYSTEM_SANS, weight: 700, size: 28 },
    ...DARK,
    ogIdButton: false,
  },
  default: {
    key: "default",
    appName: "Oilgate",
    logo: { kind: "mark", src: AI_MARK, alt: "" },
    name: { kind: "text", family: SYSTEM_SANS, weight: 700, size: 28 },
    ...DARK,
  },
};

/**
 * A theme for an app that has no entry yet (or a client app with its own brand): start from
 * "default" and override only what differs, e.g. ogIdLoginTheme({ appName: "OGSIGN" }).
 */
export function ogIdLoginTheme(overrides: Partial<OgIdLoginTheme> & { appName: string }): OgIdLoginTheme {
  return { ...OG_ID_LOGIN_THEMES.default, key: "custom", ...overrides };
}

function resolveTheme(theme: OgIdLoginThemeKey | OgIdLoginTheme): OgIdLoginTheme {
  return typeof theme === "string" ? OG_ID_LOGIN_THEMES[theme] ?? OG_ID_LOGIN_THEMES.default : theme;
}

function resolveSrc(src: string, brandOrigin: string): string {
  return /^(https?:)?\/\//.test(src) || src.startsWith("data:") ? src : `${brandOrigin}${src}`;
}

function appInitials(name: string): string {
  const parts = name.replace(/^Oilgate\s+/i, "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "OG";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
}

const CSS = `
.ogl-page{box-sizing:border-box;min-height:100dvh;width:100%;max-width:100%;display:flex;flex-direction:column;align-items:center;padding:12px 16px;background:var(--ogl-page);color:var(--ogl-ink);font-family:${SYSTEM_SANS};-webkit-font-smoothing:antialiased;overflow-x:hidden;overflow-y:auto;-webkit-overflow-scrolling:touch;touch-action:manipulation}
.ogl-page[data-preview]{min-height:0;padding:28px 16px;border-radius:16px;overflow:visible}
.ogl-page *,.ogl-page *::before,.ogl-page *::after{box-sizing:border-box}
.ogl-card{width:400px;max-width:100%;min-width:0;margin:auto 0;padding:24px 24px 18px;background:var(--ogl-card);border:1px solid var(--ogl-border);border-radius:var(--ogl-card-radius);box-shadow:var(--ogl-shadow);text-align:center;color:var(--ogl-ink);overflow:visible}
.ogl-card[data-size=wide]{width:560px}
@media (max-width:360px){.ogl-card{padding-left:18px;padding-right:18px}}
.ogl-logo{height:112px;display:flex;align-items:center;justify-content:center}
.ogl-logo img{display:block;max-height:112px;max-width:100%;width:auto;height:auto}
.ogl-logo--full{height:166px}
.ogl-logo--full img{height:166px;max-height:166px}
.ogl-logo--full .ogl-name{margin:0}
.ogl-tile{width:112px;height:112px;border-radius:28px;display:flex;align-items:center;justify-content:center;flex:none}
.ogl-tile .ogl-logo-svg{width:68px;height:68px;flex:none}
.ogl-app-pair{display:inline-flex;align-items:center;justify-content:center;gap:12px;max-width:100%}
.ogl-app-pair .ogl-tile{width:80px;height:80px;border-radius:22px}
.ogl-app-pair .ogl-tile .ogl-logo-svg{width:48px;height:48px}
.ogl-app-sep{color:var(--ogl-muted);font:600 16px/1 ${SYSTEM_SANS};user-select:none;flex:none}
.ogl-app-badge{width:80px;height:80px;border-radius:22px;padding:12px;border:1px solid var(--ogl-border);background:#0F1A24;display:flex;align-items:center;justify-content:center;flex:none}
.ogl-app-badge[data-accent="studio"]{background:#7C3AED;border-color:#7C3AED}
.ogl-app-badge[data-accent="wellness"]{background:#6F3527;border-color:#6F3527}
.ogl-app-badge[data-accent="klas"]{background:#FFFFFF;border-color:#DCE5EE}
.ogl-app-badge img{display:block;max-width:100%;max-height:100%;width:auto;height:auto;object-fit:contain}
.ogl-app-fallback{font:700 20px/1 ${SYSTEM_SANS};color:var(--ogl-ink);letter-spacing:0.02em}
.ogl-app-badge .ogl-app-img--light{display:none}
.ogl-name{margin:14px 0 0;min-height:36px;display:flex;align-items:center;justify-content:center;font-family:var(--ogl-name-font);font-weight:var(--ogl-name-weight);font-size:var(--ogl-name-size);line-height:1.2;letter-spacing:-0.01em;color:var(--ogl-ink);overflow-wrap:anywhere}
.ogl-name img{display:block;max-width:100%;height:auto;max-height:38px}
.ogl-logo--full .ogl-name img{height:166px;max-height:166px;width:auto}
.ogl-line{margin:10px 0 0;font-size:0.9375rem;line-height:1.4;color:var(--ogl-muted)}
.ogl-notices{margin-top:14px;display:grid;gap:8px;text-align:left}
.ogl-notice{border:1px solid var(--ogl-border);border-radius:12px;padding:10px 12px;font-size:0.875rem;line-height:1.4;color:var(--ogl-ink);background:transparent;overflow-wrap:anywhere}
.ogl-notice--error{border-color:#D64545;background:rgba(214,69,69,.10)}
.ogl-notice--warn{border-color:#C98A14;background:rgba(201,138,20,.10)}
.ogl-notice p{margin:0}
.ogl-notice a,.ogl-notice .ogl-textbtn{color:inherit}
.ogl-actions{margin-top:20px;display:grid;gap:12px}
.ogl-actions--secondary{margin-top:0}
.ogl-btn{appearance:none;display:inline-flex;align-items:center;justify-content:center;gap:10px;width:100%;min-height:48px;height:auto;padding:10px 18px;border-radius:var(--ogl-btn-radius);font:600 1rem/1.25 ${SYSTEM_SANS};cursor:pointer;text-decoration:none;white-space:normal;text-align:center;transition:filter .12s ease,background-color .12s ease}
.ogl-btn--primary{background:var(--ogl-primary);color:var(--ogl-primary-ink);border:1px solid var(--ogl-primary)}
.ogl-btn--second{background:var(--ogl-second-bg);color:var(--ogl-ink);border:1px solid var(--ogl-second-border)}
.ogl-btn:hover:not(:disabled){filter:brightness(1.08)}
.ogl-btn--second:hover:not(:disabled){filter:brightness(.97)}
.ogl-btn:disabled{opacity:.72;cursor:not-allowed}
.ogl-btn svg{flex:none}
.ogl-textbtn{appearance:none;background:none;border:0;min-height:44px;height:auto;padding:6px 12px;font:600 0.875rem/1.25 ${SYSTEM_SANS};color:var(--ogl-ink);text-decoration:underline;text-underline-offset:3px;cursor:pointer;border-radius:8px;white-space:normal;text-align:center}
.ogl-textbtn:disabled{opacity:.6;cursor:not-allowed}
.ogl-or{margin:14px 0;display:flex;align-items:center;gap:12px;font-size:0.875rem;line-height:1.4;color:var(--ogl-muted)}
.ogl-or::before,.ogl-or::after{content:"";flex:1;height:1px;background:var(--ogl-border)}
.ogl-email{text-align:left;display:grid;gap:12px}
.ogl-email--primary,.ogl-email--code{margin-top:20px}
.ogl-form{display:grid;gap:12px;text-align:left}
.ogl-label{display:grid;gap:6px;font-size:0.875rem;line-height:1.35;font-weight:600;color:var(--ogl-ink)}
.ogl-input{width:100%;min-height:48px;padding:8px 14px;border-radius:min(var(--ogl-btn-radius),24px);border:1px solid var(--ogl-second-border);background:var(--ogl-card);color:var(--ogl-ink);font:400 1rem/1.3 ${SYSTEM_SANS}}
.ogl-input::placeholder{color:var(--ogl-muted);opacity:1}
.ogl-help{margin:0;font-size:0.875rem;line-height:1.4;color:var(--ogl-muted)}
.ogl-extra{margin-top:14px;display:grid;gap:12px}
.ogl-body{margin-top:20px;display:grid;gap:12px;text-align:left;font-size:0.9375rem;line-height:1.45}
.ogl-footer{margin-top:20px;padding-top:16px;border-top:1px solid var(--ogl-border)}
.ogl-footer-brand{display:inline-flex;align-items:center;justify-content:center;gap:8px;font-weight:700;font-size:1rem;line-height:1.35;color:var(--ogl-ink)}
.ogl-footer-tag{margin:4px 0 0;font-size:0.875rem;line-height:1.4;color:var(--ogl-muted)}
.ogl-footer-links{margin:8px 0 0;font-size:0.8125rem;line-height:1.5;color:var(--ogl-muted)}
.ogl-footer-links a{color:var(--ogl-muted);text-decoration:underline;text-underline-offset:2px;display:inline-block;padding:2px 4px;border-radius:4px}
.ogl-footer-links a:hover{color:var(--ogl-ink)}
.ogl-install{margin-top:12px;display:flex;justify-content:center}
.ogl-parents{margin-top:10px;padding-top:10px;border-top:1px solid var(--ogl-border);display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:10px}
.ogl-parent-img{display:block;height:22px;width:auto;max-width:104px;object-fit:contain;flex:0 1 auto}
.ogl-parent-img--light{display:none}
.ogl-parent-x{color:#C9A227;font:600 0.6875rem/1 ${SYSTEM_SANS};user-select:none;flex:none}
.ogl-page :focus-visible{outline:3px solid var(--ogl-focus);outline-offset:2px}
.ogl-sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
.ogl-otp-grid{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:8px;width:100%}
.ogl-otp-box{width:100%;height:auto;min-height:3rem;padding:0.4rem 0;text-align:center;border-radius:12px;border:1px solid var(--ogl-second-border);background:var(--ogl-card);color:var(--ogl-ink);font:700 clamp(1.25rem,6vw,2rem)/1.1 ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-variant-numeric:tabular-nums;caret-color:var(--ogl-primary)}
.ogl-otp-box:focus{outline:none;border-color:var(--ogl-primary);box-shadow:0 0 0 2px rgba(10,155,255,.28)}
.ogl-row-actions{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px}
.ogl-row-actions .ogl-textbtn{padding:6px}
@media (max-height:700px){.ogl-card{padding:14px 20px 12px}.ogl-logo{height:72px!important}.ogl-logo img{max-height:72px!important}.ogl-logo--full{height:104px!important}.ogl-logo--full img,.ogl-logo--full .ogl-name img{height:104px!important;max-height:104px!important}.ogl-tile{width:64px;height:64px;border-radius:18px}.ogl-tile .ogl-logo-svg{width:38px;height:38px}.ogl-app-pair{gap:10px}.ogl-app-pair .ogl-tile{width:64px;height:64px;border-radius:18px}.ogl-app-pair .ogl-tile .ogl-logo-svg{width:38px;height:38px}.ogl-app-badge{width:64px;height:64px;border-radius:18px;padding:10px}.ogl-app-badge img{max-height:42px!important;max-width:42px!important}.ogl-name{margin:8px 0 0!important;min-height:28px!important;line-height:1.2!important;font-size:1.5rem!important}.ogl-actions,.ogl-email--primary,.ogl-email--code{margin-top:14px;gap:10px}.ogl-actions--secondary{margin-top:0}.ogl-or{margin:10px 0}.ogl-btn,.ogl-input{min-height:42px!important;padding:8px 14px}.ogl-otp-box{min-height:2.875rem;padding:0.35rem 0}.ogl-install{margin-top:10px}.ogl-footer{margin-top:14px;padding-top:12px}.ogl-footer-links{margin:6px 0 0}.ogl-parents{margin-top:8px;padding-top:8px}}
@media (max-height:580px){.ogl-card{padding:12px 18px 10px}.ogl-logo{height:56px!important}.ogl-logo img{max-height:56px!important}.ogl-logo--full{height:84px!important}.ogl-logo--full img,.ogl-logo--full .ogl-name img{height:84px!important;max-height:84px!important}.ogl-tile{width:52px;height:52px;border-radius:14px}.ogl-tile .ogl-logo-svg{width:32px;height:32px}.ogl-app-pair .ogl-tile{width:52px;height:52px;border-radius:14px}.ogl-app-pair .ogl-tile .ogl-logo-svg{width:32px;height:32px}.ogl-app-badge{width:52px;height:52px;border-radius:14px;padding:8px}.ogl-app-badge img{max-height:34px!important;max-width:34px!important}.ogl-name{margin:6px 0 0!important;min-height:24px!important;font-size:1.375rem!important}.ogl-actions,.ogl-email--primary,.ogl-email--code{margin-top:10px;gap:8px}.ogl-actions--secondary{margin-top:0}.ogl-or{margin:8px 0}.ogl-form{gap:8px}.ogl-btn,.ogl-input{min-height:40px!important;padding:8px 14px}.ogl-otp-box{min-height:2.75rem;padding:0.3rem 0}.ogl-install{margin-top:8px}.ogl-footer{margin-top:10px;padding-top:10px}}
@media (prefers-color-scheme: light){.ogl-page[data-theme="ogid"]{color-scheme:light;--ogl-page:#F4F7FA!important;--ogl-card:#FFFFFF!important;--ogl-border:#DCE5EE!important;--ogl-ink:#0A2236!important;--ogl-muted:#4B6275!important;--ogl-primary:#0A2236!important;--ogl-primary-ink:#FFFFFF!important;--ogl-second-bg:#FFFFFF!important;--ogl-second-border:#B9C9D8!important;--ogl-focus:#0A2236!important;--ogl-shadow:0 18px 46px rgba(10,34,54,.10)!important}.ogl-page[data-theme="ogid"] .ogl-tile .ogl-logo-svg{stroke:#0A9BFF}.ogl-page[data-theme="ogid"] .ogl-app-badge:not([data-accent]){background:#EEF4F9}.ogl-page[data-theme="ogid"] .ogl-app-img--dark{display:none}.ogl-page[data-theme="ogid"] .ogl-app-img--light{display:block}.ogl-page[data-theme="ogid"] .ogl-parent-img--dark{display:none}.ogl-page[data-theme="ogid"] .ogl-parent-img--light{display:block}}
@media (prefers-reduced-motion:reduce){.ogl-page *{transition:none!important;animation:none!important}}
`;

function themeVars(t: OgIdLoginTheme): CSSProperties {
  const name = t.name.kind === "text" ? t.name : undefined;
  return {
    "--ogl-page": t.pageBg,
    "--ogl-card": t.cardBg,
    "--ogl-border": t.border,
    "--ogl-ink": t.ink,
    "--ogl-muted": t.muted,
    "--ogl-primary": t.primary,
    "--ogl-primary-ink": t.primaryInk,
    "--ogl-second-bg": t.secondBg,
    "--ogl-second-border": t.secondBorder,
    "--ogl-btn-radius": t.buttonRadius,
    "--ogl-card-radius": t.cardRadius ?? "20px",
    "--ogl-shadow": t.shadow ?? "none",
    "--ogl-focus": t.primary,
    "--ogl-name-font": name?.family ?? SYSTEM_SANS,
    "--ogl-name-weight": String(name?.weight ?? 700),
    "--ogl-name-size": `${((name?.size ?? 28) / 16).toFixed(4).replace(/0+$/, "").replace(/\.$/, "")}rem`,
  } as CSSProperties;
}

/** An error, status or warning line shown between the name and the buttons. */
export function OgIdLoginNotice({
  tone = "info",
  children,
  role,
}: {
  tone?: "info" | "warn" | "error";
  children: ReactNode;
  role?: "alert" | "status";
}) {
  return (
    <div
      className={`ogl-notice${tone === "info" ? "" : ` ogl-notice--${tone}`}`}
      role={role ?? (tone === "error" ? "alert" : "status")}
    >
      {children}
    </div>
  );
}

type ShellProps = {
  theme: OgIdLoginThemeKey | OgIdLoginTheme;
  /** Overrides the theme's app name (text name, alt text and fallbacks). */
  appName?: string;
  /** Optional visible line under the name (avoid helper text; prefer requestingApp + srLine). */
  line?: ReactNode;
  /** Visually hidden sentence kept for screen readers (e.g. "Sign in to continue to Oilgate AI."). */
  srLine?: string;
  /** Requesting app mark shown beside the OG-ID tile on the OG-ID hub page. */
  requestingApp?: OgIdRequestingApp | null;
  /** Errors, status and notices: shown between the name (or line) and the buttons. */
  notices?: ReactNode;
  children?: ReactNode;
  /** Inert preview: not full height, buttons do nothing, name is not a page heading. */
  preview?: boolean;
  /** Prefix for theme logo paths. "" serves them from the current site (oilgateai.com itself). */
  brandOrigin?: string;
  privacyHref?: string;
  termsHref?: string;
  /** Test id for the outer page. */
  testId?: string;
  /** Set by OgIdLoginCard: marks the page as the login card (class og-id-login), which the live sign-out check looks for. */
  login?: boolean;
  /** "wide" (560px) only for content pages such as the OG-ID account page. Sign-in stays 400px. */
  size?: "default" | "wide";
  /** Parent-company marks at the foot of the card (max 3). null hides the row; omitted uses the theme default. */
  parents?: readonly OgIdParentBrand[] | null;
};

function ParentLogoRow({
  parents,
  dark,
  brandOrigin,
  adaptiveLight = false,
}: {
  parents: readonly OgIdParentBrand[];
  dark: boolean;
  brandOrigin: string;
  adaptiveLight?: boolean;
}) {
  const [failed, setFailed] = useState<readonly string[]>([]);
  const visible = [...new Set(parents)]
    .filter((key) => key in OG_ID_PARENT_LOGOS && !failed.includes(key))
    .slice(0, 3);

  if (visible.length === 0) return null;

  return (
    <div className="ogl-parents" data-testid="ogl-parents" role="list" aria-label="Oilgate family">
      {visible.map((key, index) => {
        const brand = OG_ID_PARENT_LOGOS[key];
        const useSwap = adaptiveLight && brand.lightSrc !== brand.darkSrc;
        const src = resolveSrc(dark ? brand.darkSrc : brand.lightSrc, brandOrigin);
        return (
          <Fragment key={key}>
            {index > 0 ? (
              <span className="ogl-parent-x" aria-hidden="true">
                {"\u00D7"}
              </span>
            ) : null}
            {useSwap ? (
              <>
                <img
                  className="ogl-parent-img ogl-parent-img--dark"
                  role="listitem"
                  src={resolveSrc(brand.darkSrc, brandOrigin)}
                  alt={brand.name}
                  height={22}
                  onError={() =>
                    setFailed((prev) => (prev.includes(key) ? prev : [...prev, key]))
                  }
                />
                <img
                  className="ogl-parent-img ogl-parent-img--light"
                  role="listitem"
                  src={resolveSrc(brand.lightSrc, brandOrigin)}
                  alt={brand.name}
                  height={22}
                  onError={() =>
                    setFailed((prev) => (prev.includes(key) ? prev : [...prev, key]))
                  }
                />
              </>
            ) : (
              <img
                className="ogl-parent-img"
                role="listitem"
                src={src}
                alt={brand.name}
                height={22}
                onError={() =>
                  setFailed((prev) => (prev.includes(key) ? prev : [...prev, key]))
                }
              />
            )}
          </Fragment>
        );
      })}
    </div>
  );
}

function RequestingAppBadge({
  app,
  brandOrigin,
}: {
  app: OgIdRequestingApp;
  brandOrigin: string;
}) {
  const [failed, setFailed] = useState(false);
  const darkSrc = app.darkSrc ?? app.lightSrc;
  const hasSwap = darkSrc !== app.lightSrc;
  return (
    <span
      className="ogl-app-badge"
      data-testid="ogl-requesting-app"
      data-accent={app.accent}
      style={app.tileBg ? { background: app.tileBg, borderColor: app.tileBg } : undefined}
    >
      {failed ? (
        <span className="ogl-app-fallback" role="img" aria-label={app.name}>
          {appInitials(app.name)}
        </span>
      ) : hasSwap ? (
        <>
          <img
            className="ogl-app-img--dark"
            src={resolveSrc(darkSrc, brandOrigin)}
            alt={app.name}
            onError={() => setFailed(true)}
          />
          <img
            className="ogl-app-img--light"
            src={resolveSrc(app.lightSrc, brandOrigin)}
            alt={app.name}
            onError={() => setFailed(true)}
          />
        </>
      ) : (
        <img
          src={resolveSrc(app.lightSrc, brandOrigin)}
          alt={app.name}
          onError={() => setFailed(true)}
        />
      )}
    </span>
  );
}

function LogoAndName({
  theme,
  appName,
  preview,
  brandOrigin,
  requestingApp,
}: {
  theme: OgIdLoginTheme;
  appName: string;
  preview: boolean;
  brandOrigin: string;
  requestingApp?: OgIdRequestingApp | null;
}) {
  const [logoFailed, setLogoFailed] = useState(false);
  const [nameFailed, setNameFailed] = useState(false);
  const Heading = preview ? "div" : "h1";
  const logo = theme.logo;

  if (logo.kind === "full") {
    return (
      <div className="ogl-logo ogl-logo--full" data-zone="logo-name">
        {logoFailed ? (
          <Heading className="ogl-name">{appName}</Heading>
        ) : (
          <Heading className="ogl-name">
            <img src={resolveSrc(logo.src, brandOrigin)} alt={logo.alt || appName} height={166} onError={() => setLogoFailed(true)} />
          </Heading>
        )}
      </div>
    );
  }

  const name = theme.name;
  return (
    <>
      <div className="ogl-logo" data-zone="logo">
        {logo.kind === "ogid" ? (
          requestingApp ? (
            <div className="ogl-app-pair" data-testid="ogl-app-pair">
              <span className="ogl-tile" style={{ background: logo.tile }}>
                <OgIdLogo size={48} color={theme.primary} />
              </span>
              <span className="ogl-app-sep" aria-hidden="true">
                {"\u00D7"}
              </span>
              <RequestingAppBadge app={requestingApp} brandOrigin={brandOrigin} />
            </div>
          ) : (
            <span className="ogl-tile" style={{ background: logo.tile }}>
              <OgIdLogo size={68} color={theme.primary} />
            </span>
          )
        ) : logoFailed ? null : (
          <img src={resolveSrc(logo.src, brandOrigin)} alt={logo.alt} height={112} onError={() => setLogoFailed(true)} />
        )}
      </div>
      <Heading className="ogl-name" data-zone="name">
        {name.kind === "image" && !nameFailed ? (
          <img
            src={resolveSrc(name.src, brandOrigin)}
            alt={name.alt || appName}
            width={name.width}
            onError={() => setNameFailed(true)}
          />
        ) : (
          appName
        )}
      </Heading>
    </>
  );
}

/**
 * The shared page and card frame: logo zone, name, optional line, notices, the page's own
 * content and the OG-ID footer. Account, consent, callback and sign-out pages use it directly;
 * OgIdLoginCard uses it for the sign-in buttons.
 */
export function OgIdLoginShell({
  theme: themeIn,
  appName,
  line,
  srLine,
  requestingApp,
  notices,
  children,
  preview = false,
  brandOrigin = OG_ID_BRAND_ORIGIN,
  privacyHref = OG_ID_PRIVACY_URL,
  termsHref = OG_ID_TERMS_URL,
  testId,
  login = false,
  size = "default",
  parents,
}: ShellProps) {
  const theme = resolveTheme(themeIn);
  const name = appName ?? theme.appName;
  const Card = preview ? "section" : "main";
  const resolvedParents = parents === undefined ? defaultParentsForTheme(theme.key) : parents;
  const darkCard = isDarkCardColor(theme.cardBg);
  return (
    <div
      className={login ? "ogl-page og-id-login" : "ogl-page"}
      data-theme={theme.key}
      data-preview={preview ? "" : undefined}
      data-testid={testId ?? "og-id-login"}
      style={themeVars(theme)}
    >
      <style href="ogl-login-card" precedence="default">
        {CSS}
      </style>
      <Card className="ogl-card" data-size={size === "wide" ? "wide" : undefined} aria-label={preview ? `${name} sign-in preview` : undefined}>
        <LogoAndName
          theme={theme}
          appName={name}
          preview={preview}
          brandOrigin={brandOrigin}
          requestingApp={requestingApp}
        />
        {srLine ? (
          <p className="ogl-sr" data-testid="ogl-sr-line">
            {srLine}
          </p>
        ) : null}
        {line ? <p className="ogl-line">{line}</p> : null}
        {notices ? <div className="ogl-notices">{notices}</div> : null}
        {children}
        <footer className="ogl-footer">
          <div className="ogl-footer-brand">
            <OgIdLogo size={22} color="var(--ogl-primary)" />
            <span>OG-ID</span>
          </div>
          <p className="ogl-footer-links">
            <a href={privacyHref}>Privacy</a> {"\u00B7"} <a href={termsHref}>Terms</a>
          </p>
          {resolvedParents && resolvedParents.length > 0 ? (
            <ParentLogoRow parents={resolvedParents} dark={darkCard} brandOrigin={brandOrigin} adaptiveLight={theme.key === "ogid"} />
          ) : null}
        </footer>
      </Card>
    </div>
  );
}

export type OgIdLoginCardProps = ShellProps & {
  /** Disables every button while a sign-in is starting. */
  busy?: boolean;
  /** "Continue With OG-ID". Must start sign-in synchronously from the click where it does today. */
  onOgId?: () => void;
  /** "Continue With Google". */
  onGoogle?: () => void;
  /** The app's email box and its "Continue With Email" button. Always visible on the hub, never a password. */
  emailSlot?: ReactNode;
  /** Shows the permanent Install App control (default true). Pass false on consent/callback pages. */
  showInstall?: boolean;
  /** Unadvertised emergency path (?direct=1) that reveals Google and email directly on app cards. */
  directMode?: boolean;
  /** When true on the OG-ID hub code step, hides Google, "or", Install App, and extra children. */
  codeStep?: boolean;
  /** false keeps this page at the button instead of going straight to OG-ID. */
  handOff?: boolean;
};

/** Set when this tab was just sent to OG-ID, so someone who comes back signed out sees the button, never a loop. */
export const OG_ID_HANDOFF_KEY = "ogl:handoff-at";
const HANDOFF_AGAIN_MS = 2 * 60 * 1000;
/** Every app's "signed out by hand" marker ends like this (oilgate_studio_manual_signout_prompt). */
const SIGNED_OUT_MARKER = /_manual_signout_prompt$/;
/** What a sign-in brings back on the address: the app is still finishing it, or it failed. */
const RETURN_FIELD = /[?#&](code|access_token|error|error_code|error_description)=/;

/** Stop at the button instead of going straight to OG-ID: in a frame, on a local build, on a return from sign-in, after a sign-out, right after a hand-off, or opened again with Back or Forward. */
export function ogIdStopsAtButton(win: Window = window, now: number = Date.now()): boolean {
  try {
    if (win.top !== win) return true;
    if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(win.location.hostname)) return true;
    if (RETURN_FIELD.test(win.location.search + win.location.hash)) return true;
    const at = Number(win.sessionStorage.getItem(OG_ID_HANDOFF_KEY));
    if (at > 0 && now - at < HANDOFF_AGAIN_MS) return true;
    const visit = win.performance?.getEntriesByType?.("navigation")[0];
    if (visit && (visit as PerformanceNavigationTiming).type === "back_forward") return true;
    for (const store of [win.sessionStorage, win.localStorage]) {
      for (let n = 0; n < store.length; n += 1) {
        if (SIGNED_OUT_MARKER.test(store.key(n) ?? "")) return true;
      }
    }
    return false;
  } catch {
    // Another site's frame, or a browser that blocks storage, where a loop could not be stopped.
    return true;
  }
}

/**
 * The shared login page. Apps have no sign-in screen of their own: this sends people straight to
 * the one OG-ID page. It stops and shows Continue With OG-ID when ogIdStopsAtButton() says so, when
 * the app has something to say (notices), and on ?direct=1, which reveals Google and email where an
 * app still passes them. On the OG-ID hub (!showOgId) it never hands off: email is the primary
 * filled action on top, Google is secondary outlined below, and during codeStep only the mark, code
 * step content, and footer remain.
 */
export function OgIdLoginCard({
  busy = false,
  onOgId,
  onGoogle,
  emailSlot,
  showInstall = true,
  directMode,
  codeStep = false,
  handOff = true,
  children,
  ...shell
}: OgIdLoginCardProps) {
  const theme = resolveTheme(shell.theme);
  const preview = shell.preview ?? false;
  const name = shell.appName ?? theme.appName;
  const showOgId = theme.ogIdButton !== false;
  const [urlDirect, setUrlDirect] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    setUrlDirect(new URLSearchParams(window.location.search).get("direct") === "1");
  }, []);
  const showDirect = !showOgId || directMode === true || urlDirect;
  const press = (fn?: () => void) => () => {
    if (preview || busy) return;
    fn?.();
  };

  const mayHandOff = handOff && showOgId && !preview && directMode !== true && onOgId !== undefined;
  const hasNotices = Boolean(shell.notices);
  const [opening, setOpening] = useState(mayHandOff);
  const handedOff = useRef(false);
  const start = useRef(onOgId);
  useEffect(() => {
    start.current = onOgId;
  });
  useEffect(() => {
    if (!opening) return;
    const direct = new URLSearchParams(window.location.search).get("direct") === "1";
    if (!mayHandOff || direct || (hasNotices && !busy) || (!handedOff.current && ogIdStopsAtButton())) {
      setOpening(false);
      return;
    }
    // The app may still be checking for a saved session (busy): wait for it, but never forever.
    const giveUp = window.setTimeout(() => setOpening(false), 8000);
    const go =
      busy || handedOff.current
        ? undefined
        : window.setTimeout(() => {
            handedOff.current = true;
            window.sessionStorage.setItem(OG_ID_HANDOFF_KEY, String(Date.now()));
            start.current?.();
          }, 150);
    return () => {
      window.clearTimeout(giveUp);
      window.clearTimeout(go);
    };
  }, [opening, mayHandOff, hasNotices, busy]);
  // Back from OG-ID can restore this page as it was: show the button then.
  useEffect(() => {
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) setOpening(false);
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  if (opening) {
    return (
      <OgIdLoginShell {...shell} login>
        <p className="ogl-sr" role="status" data-testid="ogl-opening">
          Opening OG-ID
        </p>
      </OgIdLoginShell>
    );
  }

  if (!showOgId) {
    return (
      <OgIdLoginShell {...shell} login>
        {emailSlot !== undefined ? (
          <div className={`ogl-email ${codeStep ? "ogl-email--code" : "ogl-email--primary"}`} data-testid="ogl-email">
            {emailSlot}
          </div>
        ) : null}
        {codeStep ? null : (
          <>
            {emailSlot !== undefined && onGoogle ? <div className="ogl-or">or</div> : null}
            {onGoogle ? (
              <div className="ogl-actions ogl-actions--secondary" aria-busy={busy || undefined}>
                <button
                  type="button"
                  className="ogl-btn ogl-btn--second"
                  disabled={busy}
                  onClick={press(onGoogle)}
                  data-testid="ogl-google"
                >
                  Continue With Google
                </button>
              </div>
            ) : null}
            {children ? <div className="ogl-extra">{children}</div> : null}
            {showInstall ? (
              <div className="ogl-install">
                <OgIdInstallButton preview={preview} appName={name} />
              </div>
            ) : null}
          </>
        )}
      </OgIdLoginShell>
    );
  }

  return (
    <OgIdLoginShell {...shell} login>
      <div className="ogl-actions" aria-busy={busy || undefined}>
        <button type="button" className="ogl-btn ogl-btn--primary" disabled={busy} onClick={press(onOgId)} data-testid="ogl-ogid">
          <OgIdLogo size={18} />
          Continue With OG-ID
        </button>
        {showDirect ? (
          <button
            type="button"
            className="ogl-btn ogl-btn--second"
            disabled={busy}
            onClick={press(onGoogle)}
            data-testid="ogl-google"
          >
            Continue With Google
          </button>
        ) : null}
      </div>
      {showDirect && emailSlot !== undefined ? (
        <>
          <div className="ogl-or">or</div>
          <div className="ogl-email" data-testid="ogl-email">{emailSlot}</div>
        </>
      ) : null}
      {children ? <div className="ogl-extra">{children}</div> : null}
      {showInstall ? (
        <div className="ogl-install">
          <OgIdInstallButton preview={preview} appName={name} />
        </div>
      ) : null}
    </OgIdLoginShell>
  );
}
