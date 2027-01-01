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
import { Fragment, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { OgIdInstallButton } from "./og-id-install";

/** Where the shared brand logos are served. Every Oilgate app loads them from here. */
export const OG_ID_BRAND_ORIGIN = "https://oilgateai.com";
export const OG_ID_PRIVACY_URL = "https://oilgateai.com/privacy";
export const OG_ID_TERMS_URL = "https://oilgateai.com/terms";

export type OgIdParentBrand = "crew" | "ai" | "realty" | "commercial" | "vr";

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

const CSS = `
.ogl-page{box-sizing:border-box;min-height:100vh;min-height:100dvh;display:flex;align-items:center;justify-content:center;padding:32px 16px;background:var(--ogl-page);color:var(--ogl-ink);font-family:${SYSTEM_SANS};-webkit-font-smoothing:antialiased;overflow-x:hidden}
.ogl-page[data-preview]{min-height:0;padding:28px 16px;border-radius:16px;overflow:hidden}
.ogl-page *,.ogl-page *::before,.ogl-page *::after{box-sizing:border-box}
.ogl-card{width:400px;max-width:100%;padding:36px 32px 26px;background:var(--ogl-card);border:1px solid var(--ogl-border);border-radius:var(--ogl-card-radius);box-shadow:var(--ogl-shadow);text-align:center;color:var(--ogl-ink)}
.ogl-card[data-size=wide]{width:560px}
@media (max-width:360px){.ogl-card{padding:32px 20px 24px}}
.ogl-logo{height:112px;display:flex;align-items:center;justify-content:center}
.ogl-logo img{display:block;max-height:112px;max-width:100%;width:auto;height:auto}
.ogl-logo--full{height:166px}
.ogl-logo--full img{height:166px;max-height:166px}
.ogl-logo--full .ogl-name{margin:0}
.ogl-tile{width:112px;height:112px;border-radius:28px;display:flex;align-items:center;justify-content:center}
.ogl-name{margin:16px 0 0;min-height:38px;display:flex;align-items:center;justify-content:center;font-family:var(--ogl-name-font);font-weight:var(--ogl-name-weight);font-size:var(--ogl-name-size);line-height:38px;letter-spacing:-0.01em;color:var(--ogl-ink);overflow-wrap:anywhere}
.ogl-name img{display:block;max-width:100%;height:auto;max-height:38px}
.ogl-logo--full .ogl-name img{height:166px;max-height:166px;width:auto}
.ogl-line{margin:10px 0 0;font-size:15px;line-height:22px;color:var(--ogl-muted)}
.ogl-notices{margin-top:16px;display:grid;gap:8px;text-align:left}
.ogl-notice{border:1px solid var(--ogl-border);border-radius:12px;padding:10px 12px;font-size:14px;line-height:20px;color:var(--ogl-ink);background:transparent}
.ogl-notice--error{border-color:#D64545;background:rgba(214,69,69,.10)}
.ogl-notice--warn{border-color:#C98A14;background:rgba(201,138,20,.10)}
.ogl-notice p{margin:0}
.ogl-notice a,.ogl-notice .ogl-textbtn{color:inherit}
.ogl-actions{margin-top:24px;display:grid;gap:12px}
.ogl-btn{appearance:none;display:inline-flex;align-items:center;justify-content:center;gap:10px;width:100%;min-height:48px;padding:0 18px;border-radius:var(--ogl-btn-radius);font:600 16px/1.2 ${SYSTEM_SANS};cursor:pointer;text-decoration:none;transition:filter .12s ease,background-color .12s ease}
.ogl-btn--primary{background:var(--ogl-primary);color:var(--ogl-primary-ink);border:1px solid var(--ogl-primary)}
.ogl-btn--second{background:var(--ogl-second-bg);color:var(--ogl-ink);border:1px solid var(--ogl-second-border)}
.ogl-btn:hover:not(:disabled){filter:brightness(1.08)}
.ogl-btn--second:hover:not(:disabled){filter:brightness(.97)}
.ogl-btn:disabled{opacity:.6;cursor:not-allowed}
.ogl-btn svg{flex:none}
.ogl-textbtn{appearance:none;background:none;border:0;min-height:44px;padding:0 12px;font:600 14px/1.2 ${SYSTEM_SANS};color:var(--ogl-ink);text-decoration:underline;text-underline-offset:3px;cursor:pointer;border-radius:8px}
.ogl-textbtn:disabled{opacity:.6;cursor:not-allowed}
.ogl-or{margin:18px 0;display:flex;align-items:center;gap:12px;font-size:14px;line-height:20px;color:var(--ogl-muted)}
.ogl-or::before,.ogl-or::after{content:"";flex:1;height:1px;background:var(--ogl-border)}
.ogl-email{text-align:left;display:grid;gap:12px}
.ogl-form{display:grid;gap:12px;text-align:left}
.ogl-label{display:grid;gap:6px;font-size:14px;line-height:20px;font-weight:600;color:var(--ogl-ink)}
.ogl-input{width:100%;min-height:48px;padding:0 14px;border-radius:min(var(--ogl-btn-radius),24px);border:1px solid var(--ogl-second-border);background:var(--ogl-card);color:var(--ogl-ink);font:400 16px/1.2 ${SYSTEM_SANS}}
.ogl-input::placeholder{color:var(--ogl-muted);opacity:1}
.ogl-help{margin:0;font-size:14px;line-height:20px;color:var(--ogl-muted)}
.ogl-extra{margin-top:16px;display:grid;gap:12px}
.ogl-body{margin-top:24px;display:grid;gap:12px;text-align:left;font-size:15px;line-height:22px}
.ogl-footer{margin-top:22px;padding-top:18px;border-top:1px solid var(--ogl-border)}
.ogl-footer-brand{display:inline-flex;align-items:center;justify-content:center;gap:8px;font-weight:700;font-size:16px;line-height:22px;color:var(--ogl-ink)}
.ogl-footer-tag{margin:4px 0 0;font-size:14px;line-height:20px;color:var(--ogl-muted)}
.ogl-footer-links{margin:10px 0 0;font-size:13px;line-height:20px;color:var(--ogl-muted)}
.ogl-footer-links a{color:var(--ogl-muted);text-decoration:underline;text-underline-offset:2px;display:inline-block;padding:2px 4px;border-radius:4px}
.ogl-footer-links a:hover{color:var(--ogl-ink)}
.ogl-install{margin-top:14px;display:flex;justify-content:center}
.ogl-parents{margin-top:12px;padding-top:12px;border-top:1px solid var(--ogl-border);display:flex;flex-wrap:nowrap;align-items:center;justify-content:center;gap:10px}
.ogl-parent-img{display:block;height:22px;width:auto;max-width:104px;object-fit:contain;flex:0 1 auto}
.ogl-parent-x{color:#C9A227;font:600 11px/1 ${SYSTEM_SANS};user-select:none;flex:none}
.ogl-page :focus-visible{outline:3px solid var(--ogl-focus);outline-offset:2px}
.ogl-sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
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
    "--ogl-name-size": `${name?.size ?? 28}px`,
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
  /** Optional line under the name. Only the OG-ID page uses it ("Sign in to continue to X."). */
  line?: ReactNode;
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
  /** "wide" (560px) only for content pages such as the OG-ID account page. Sign-in stays 400px. */
  size?: "default" | "wide";
  /** Parent-company marks at the foot of the card (max 3). null hides the row; omitted uses the theme default. */
  parents?: readonly OgIdParentBrand[] | null;
};

function ParentLogoRow({
  parents,
  dark,
  brandOrigin,
}: {
  parents: readonly OgIdParentBrand[];
  dark: boolean;
  brandOrigin: string;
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
        const src = resolveSrc(dark ? brand.darkSrc : brand.lightSrc, brandOrigin);
        return (
          <Fragment key={key}>
            {index > 0 ? (
              <span className="ogl-parent-x" aria-hidden="true">
                {"\u00D7"}
              </span>
            ) : null}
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
          </Fragment>
        );
      })}
    </div>
  );
}

function LogoAndName({ theme, appName, preview, brandOrigin }: { theme: OgIdLoginTheme; appName: string; preview: boolean; brandOrigin: string }) {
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
          <span className="ogl-tile" style={{ background: logo.tile }}>
            <OgIdLogo size={68} color={theme.primary} />
          </span>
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
  notices,
  children,
  preview = false,
  brandOrigin = OG_ID_BRAND_ORIGIN,
  privacyHref = OG_ID_PRIVACY_URL,
  termsHref = OG_ID_TERMS_URL,
  testId,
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
      className="ogl-page"
      data-theme={theme.key}
      data-preview={preview ? "" : undefined}
      data-testid={testId ?? "og-id-login"}
      style={themeVars(theme)}
    >
      <style href="ogl-login-card" precedence="default">
        {CSS}
      </style>
      <Card className="ogl-card" data-size={size === "wide" ? "wide" : undefined} aria-label={preview ? `${name} sign-in preview` : undefined}>
        <LogoAndName theme={theme} appName={name} preview={preview} brandOrigin={brandOrigin} />
        {line ? <p className="ogl-line">{line}</p> : null}
        {notices ? <div className="ogl-notices">{notices}</div> : null}
        {children}
        <footer className="ogl-footer">
          <div className="ogl-footer-brand">
            <OgIdLogo size={22} color={theme.primary} />
            <span>OG-ID</span>
          </div>
          <p className="ogl-footer-tag">One account for every Oilgate app</p>
          <p className="ogl-footer-links">
            <a href={privacyHref}>Privacy</a> {"\u00B7"} <a href={termsHref}>Terms</a>
          </p>
          {resolvedParents && resolvedParents.length > 0 ? (
            <ParentLogoRow parents={resolvedParents} dark={darkCard} brandOrigin={brandOrigin} />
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
  /** The app's email box and its "Email Me a Sign-In Link" button. Always visible, never a password. */
  emailSlot?: ReactNode;
  /** Shows the permanent Install App control (default true). Pass false on consent/callback pages. */
  showInstall?: boolean;
};

/** The shared login card. Same structure, sizes and wording in every app; colors come from the theme. */
export function OgIdLoginCard({
  busy = false,
  onOgId,
  onGoogle,
  emailSlot,
  showInstall = true,
  children,
  ...shell
}: OgIdLoginCardProps) {
  const theme = resolveTheme(shell.theme);
  const preview = shell.preview ?? false;
  const name = shell.appName ?? theme.appName;
  const showOgId = theme.ogIdButton !== false;
  const press = (fn?: () => void) => () => {
    if (preview || busy) return;
    fn?.();
  };

  return (
    <OgIdLoginShell {...shell}>
      <div className="ogl-actions" aria-busy={busy || undefined}>
        {showOgId ? (
          <button type="button" className="ogl-btn ogl-btn--primary" disabled={busy} onClick={press(onOgId)} data-testid="ogl-ogid">
            <OgIdLogo size={18} />
            Continue With OG-ID
          </button>
        ) : null}
        <button
          type="button"
          className={`ogl-btn ${showOgId ? "ogl-btn--second" : "ogl-btn--primary"}`}
          disabled={busy}
          onClick={press(onGoogle)}
          data-testid="ogl-google"
        >
          Continue With Google
        </button>
      </div>
      {emailSlot !== undefined ? (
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
