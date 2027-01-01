// OG-ID Get Help / Report Issue: the one support button, menu item and form for every Oilgate app
// (owner, 2026-12-31). It sits in the account menu under Install App, and in Account Settings.
//
// CANONICAL COPY: oilgate-ai/src/components/og-id/og-id-help.tsx. Other repos hold exact copies
// (src/components/og-id-help.tsx). Do not edit a copy: change this file, then run
// `node scripts/og-id-kit-sync.mjs` in oilgate-ai. Each repo's check fails if its copy differs.
//
// Self-contained on purpose: React and react-dom only, no Tailwind, no icon library, class prefix
// "ogh-". openOgIdHelp() mounts its own dialog, so an app only places OgIdHelpMenuItem.
// Reports go to the hub's support_feedback list (28 Security, Vision), like support.oilgateai.com.
import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";

export const OG_ID_HELP_LABEL = "Get Help / Report Issue";
const HUB_URL = "https://qapbcjvcslablonfpuyd.supabase.co";
// The hub's public (anon) key: it can only add a new report, never read one.
const HUB_ANON =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFhcGJjanZjc2xhYmxvbmZwdXlkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYxNTAyNDIsImV4cCI6MjExMTcyNjI0Mn0.JStGdcXfiqTfa0hmxblTsRut-oS5k_9g8gCl8SxKAYc";
const MAX_MESSAGE = 2000;
const SEND_TIMEOUT_MS = 20000;

export type OgIdHelpKind = "help" | "issue";

/**
 * First match wins. `slug` must be one the hub's support_feedback table accepts; `app` is the
 * app's own name and always travels with the report.
 */
const HELP_APPS: readonly { host: RegExp; slug: string; app: string }[] = [
  { host: /^vacationrentals\.|^ogvr\./, slug: "vacation-rentals", app: "Vacation Rentals" },
  { host: /^realty\.oggenerationalwealth\.com$/, slug: "realty", app: "Realty Back End" },
  { host: /^studio\./, slug: "studio", app: "Studio Back End" },
  { host: /^wellness\./, slug: "wellness", app: "Wellness Back End" },
  { host: /^ai\.oggenerationalwealth\.com$/, slug: "ai", app: "AI Back End" },
  { host: /^id\.oilgateai\.com$/, slug: "ai", app: "OG-ID" },
  { host: /oilgatelinks\.com$/, slug: "og-links", app: "OG Links" },
  { host: /charlotte\./, slug: "commercial", app: "Charlotte" },
  { host: /scout\.oilgaterealty\.com$/, slug: "scout", app: "Scout" },
  { host: /^pi\.|^ogpi\./, slug: "opi", app: "Property Intelligence" },
  { host: /^invest\./, slug: "realty", app: "Investor Portal" },
  { host: /oilgateconstruction\.|^construction\.|^ogcon\./, slug: "construction", app: "Construction" },
  { host: /^brandkit\.|^ogbkit\./, slug: "brandkit", app: "Brand Kit" },
  { host: /^marketing\.|^ogmkt\./, slug: "marketing", app: "Marketing" },
  { host: /^prioritizer\./, slug: "ai", app: "Prioritizer" },
  { host: /^support\.|^oghelp\./, slug: "ai", app: "Support" },
  { host: /^apparel\.|^ogwear\./, slug: "studio", app: "Apparel" },
  { host: /oilgaterealty\.com$/, slug: "realty", app: "Realty" },
  { host: /oilgateai\.com$/, slug: "ai", app: "Oilgate AI" },
];

export function resolveOgIdHelpApp(hostname: string): { slug: string; app: string } {
  const host = String(hostname || "").toLowerCase().replace(/\.$/, "");
  const hit = HELP_APPS.find((entry) => entry.host.test(host));
  return hit ? { slug: hit.slug, app: hit.app } : { slug: "ai", app: host || "Unknown" };
}

/** Page address with plain page words only: no query, code, id or token ever leaves. */
export function cleanOgIdHelpAddress(href: string): string {
  const scrub = (path: string) =>
    path
      .split("/")
      .map((part, i, all) => {
        const afterLink = /^(invite|join|share|s|r|i|t|reset|verify|confirm|magic|token|code|callback|auth)$/i.test(all[i - 1] ?? "");
        return part === "" || (!afterLink && /^[a-z][a-z_-]{0,23}$/i.test(part)) ? part : ":id";
      })
      .join("/");
  try {
    const url = new URL(href);
    if (url.protocol !== "https:" && url.protocol !== "http:") return "";
    const route = url.hash.startsWith("#/") ? `#${scrub(url.hash.slice(1).split("?")[0])}` : "";
    return `${url.origin}${scrub(url.pathname)}${route}`.slice(0, 600);
  } catch {
    return "";
  }
}

/** A link pasted into the message keeps its address, never its query or fragment (codes, tokens, PINs). */
export function cleanOgIdHelpMessage(message: string): string {
  return message
    .replace(/\b(https?:\/\/[^\s?#]+)[?#]\S*/gi, "$1")
    .replace(/\beyJ[\w-]{8,}\.[\w-]+(?:\.[\w-]*)?/g, ":removed")
    .trim()
    .slice(0, MAX_MESSAGE);
}

const cleanEmail = (value: string | null | undefined) => (value ?? "").trim().slice(0, 160);
const isEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);

/** Sent with the report, so the same report sent twice is stored once. */
function newReportId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = [...b].map((n) => n.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export type OgIdHelpReport = {
  id: string;
  fleet_slug: string;
  app_surface: "public";
  page_url: string;
  category: "support" | "bug";
  message: string;
  contact_email: string | null;
  user_agent: string;
  status: "new";
  owner_section: string;
  metadata: Record<string, unknown>;
};

export function buildOgIdHelpReport(
  input: { kind: OgIdHelpKind; message: string; email?: string | null; id?: string },
  env: { href: string; hostname: string; userAgent?: string; width?: number; height?: number },
): OgIdHelpReport {
  const { slug, app } = resolveOgIdHelpApp(env.hostname);
  return {
    id: input.id ?? newReportId(),
    fleet_slug: slug,
    app_surface: "public",
    page_url: cleanOgIdHelpAddress(env.href),
    category: input.kind === "issue" ? "bug" : "support",
    message: cleanOgIdHelpMessage(input.message),
    contact_email: cleanEmail(input.email) || null,
    user_agent: (env.userAgent ?? "").slice(0, 300),
    status: "new",
    owner_section: "28-security-vision",
    metadata: {
      source: "og-id-help",
      app,
      host: env.hostname,
      ...(env.width && env.height ? { screen: `${env.width}x${env.height}` } : {}),
    },
  };
}

type HelpConfig = { getAccessToken?: () => Promise<string | null | undefined> };
let config: HelpConfig = {};

/**
 * Optional, for apps whose session is a hub (OG-ID) session: the report then belongs to the
 * person's own OG-ID, so they can follow it. Apps with their own Supabase project skip this.
 */
export function configureOgIdHelp(next: HelpConfig): void {
  config = { ...config, ...next };
}

/**
 * The person id inside a hub session token, only when the token is for the person who opened the
 * form (`email`): after an account switch the report goes out unsigned, never as someone else.
 */
export function hubUserId(token: string | null | undefined, email: string | null | undefined): string | null {
  try {
    const body = JSON.parse(atob((token ?? "").split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    const person = cleanEmail(email).toLowerCase();
    const mine =
      body.iss === `${HUB_URL}/auth/v1` && body.role === "authenticated" &&
      person !== "" && cleanEmail(body.email).toLowerCase() === person;
    return mine && typeof body.sub === "string" && body.exp * 1000 > Date.now() ? body.sub : null;
  } catch {
    return null;
  }
}

async function postReport(report: Record<string, unknown>, token: string): Promise<Response> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), SEND_TIMEOUT_MS);
  try {
    return await fetch(`${HUB_URL}/rest/v1/support_feedback`, {
      method: "POST",
      headers: {
        apikey: HUB_ANON,
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify(report),
      signal: stop.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

/** `signedInAs`: the signed-in person's email when the form was opened; empty when signed out. */
export async function sendOgIdHelpReport(report: OgIdHelpReport, signedInAs?: string | null): Promise<boolean> {
  // Duplicate id: this exact report is already in (an earlier try got through, its answer was lost).
  const stored = async (res: Response) =>
    res.ok || (res.status === 409 && (await res.json().catch(() => null))?.code === "23505");
  let token: string | null = null;
  try {
    token = signedInAs ? ((await config.getAccessToken?.()) ?? null) : null;
  } catch {
    token = null;
  }
  const userId = hubUserId(token, signedInAs);
  try {
    if (token && userId) {
      const own = await postReport({ ...report, user_id: userId }, token);
      if (await stored(own)) return true;
      // Only a refused sign-in is worth sending again without it.
      if (own.status !== 401 && own.status !== 403) return false;
    }
    return await stored(await postReport(report, HUB_ANON));
  } catch {
    return false;
  }
}

function hostTheme(): "dark" | "light" {
  if (typeof document === "undefined") return "light";
  const { documentElement: html, body } = document;
  const attr = (html.getAttribute("data-theme") || body?.getAttribute("data-theme") || "").toLowerCase();
  if (attr === "dark" || html.classList.contains("dark") || body?.classList.contains("dark")) return "dark";
  if (attr === "light" || html.classList.contains("light")) return "light";
  for (const el of [body, html]) {
    if (!el) continue;
    const m = getComputedStyle(el).backgroundColor.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/i);
    if (m && (m[4] === undefined || Number(m[4]) > 0.1)) {
      return (0.2126 * Number(m[1]) + 0.7152 * Number(m[2]) + 0.0722 * Number(m[3])) / 255 < 0.45 ? "dark" : "light";
    }
  }
  return "light";
}

const SYSTEM_SANS = "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

const CSS = `
.ogh-root{--ogh-bg:#ffffff;--ogh-ink:#0f172a;--ogh-soft:#475569;--ogh-field:#f8fafc;--ogh-line:#94a3b8;--ogh-track:#e2e8f0;--ogh-accent:#2563eb;--ogh-accent-ink:#ffffff;--ogh-err:#b91c1c;--ogh-ok:#15803d;color-scheme:light;font-family:${SYSTEM_SANS};color:var(--ogh-ink);text-align:left}
.ogh-root[data-ogh-theme="dark"]{--ogh-bg:#0f172a;--ogh-ink:#f8fafc;--ogh-soft:#cbd5e1;--ogh-field:#1e293b;--ogh-line:#64748b;--ogh-track:#1e293b;--ogh-accent:#60a5fa;--ogh-accent-ink:#0b1220;--ogh-err:#fca5a5;--ogh-ok:#4ade80;color-scheme:dark}
.ogh-root,.ogh-root *{box-sizing:border-box}
.ogh-backdrop{position:fixed;inset:0;z-index:2147483600;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(2,6,23,0.6);overflow-y:auto;overscroll-behavior:contain}
.ogh-dialog{position:relative;width:min(400px,100%);margin:auto;padding:16px;border-radius:16px;background:var(--ogh-bg);box-shadow:0 24px 60px rgba(2,6,23,0.4)}
.ogh-top{display:flex;align-items:center;gap:8px;margin-bottom:14px}
.ogh-root .ogh-kinds{flex:1 1 auto;display:grid;grid-template-columns:1fr 1fr;gap:4px;padding:4px;border-radius:12px;background:var(--ogh-track)}
.ogh-root .ogh-kind{appearance:none;min-height:40px;margin:0;padding:0 8px;border:0;border-radius:9px;background:transparent;color:var(--ogh-soft);font:600 14px/1.2 ${SYSTEM_SANS};cursor:pointer}
.ogh-root .ogh-kind[aria-checked="true"]{background:var(--ogh-bg);color:var(--ogh-ink);box-shadow:0 1px 3px rgba(2,6,23,0.22)}
.ogh-root[data-ogh-theme="dark"] .ogh-kind[aria-checked="true"]{background:#334155}
.ogh-root .ogh-x{appearance:none;flex:none;display:inline-flex;align-items:center;justify-content:center;width:44px;height:44px;margin:0;padding:0;border:0;border-radius:12px;background:transparent;color:var(--ogh-soft);cursor:pointer}
.ogh-root .ogh-x:hover{background:var(--ogh-track);color:var(--ogh-ink)}
.ogh-form{display:grid;gap:10px;width:100%;margin:0}
.ogh-root .ogh-input{appearance:none;display:block;width:100%;margin:0;padding:11px 12px;border:1px solid var(--ogh-line);border-radius:10px;background:var(--ogh-field);color:var(--ogh-ink);font:400 16px/1.45 ${SYSTEM_SANS};box-shadow:none}
.ogh-root .ogh-input::placeholder{color:var(--ogh-soft);opacity:1}
.ogh-root textarea.ogh-input{min-height:132px;max-height:40dvh;resize:vertical}
.ogh-root .ogh-send{appearance:none;display:flex;align-items:center;justify-content:center;width:100%;min-height:46px;margin:0;padding:0 16px;border:0;border-radius:10px;background:var(--ogh-accent);color:var(--ogh-accent-ink);font:600 15px/1.2 ${SYSTEM_SANS};cursor:pointer}
.ogh-root .ogh-send:hover:not(:disabled){filter:brightness(1.08)}
.ogh-root .ogh-send:disabled{opacity:.6;cursor:default}
.ogh-root .ogh-err{margin:0;color:var(--ogh-err);font:500 14px/1.4 ${SYSTEM_SANS}}
.ogh-root .ogh-sent{display:grid;justify-items:center;gap:14px;padding:18px 0 4px}
.ogh-root .ogh-sent-word{margin:0;color:var(--ogh-ink);font:700 18px/1.3 ${SYSTEM_SANS}}
.ogh-root .ogh-sent svg{color:var(--ogh-ok)}
.ogh-root :is(button,input,textarea):focus-visible{outline:3px solid var(--ogh-accent);outline-offset:2px}
@media (max-width:480px){.ogh-backdrop{align-items:flex-start;padding:12px}.ogh-dialog{margin:0 auto}}
`;

function CloseIcon() {
  return (
    <svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true" focusable="false">
      <path d="M18 6 6 18" /><path d="m6 6 12 12" />
    </svg>
  );
}

// Kept while the page is open, so closing the form by mistake never loses what was typed. It
// belongs to one person (`owner`), and is gone after an account change or once it is sent.
type Draft = { owner: string; kind: OgIdHelpKind; message: string; email: string | null; id: string; sentText: string };
const emptyDraft = (owner: string): Draft => ({ owner, kind: "help", message: "", email: null, id: "", sentText: "" });
let draft = emptyDraft("");
let pending: Promise<boolean> | null = null;

function draftFor(email: string | null | undefined): Draft {
  const owner = cleanEmail(email).toLowerCase();
  if (draft.owner !== owner) {
    draft = emptyDraft(owner);
    pending = null;
  }
  return draft;
}

export function resetOgIdHelpForTests(): void {
  draft = emptyDraft("");
  pending = null;
  config = {};
  unmountHelp();
}

export type OgIdHelpFormProps = {
  /** The signed-in person's email, filled in for them. */
  email?: string | null;
  onDone: () => void;
  /** Placed beside the two choices (the dialog's close button). */
  action?: ReactNode;
};

/** Height hidden by a phone keyboard, added under the form so Send can always be scrolled into view. */
function useKeyboardCover(): number {
  const [covered, setCovered] = useState(0);
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const measure = () => {
      const hidden = Math.round(window.innerHeight - view.height * view.scale);
      setCovered(hidden > 120 ? hidden : 0);
    };
    measure();
    view.addEventListener("resize", measure);
    return () => view.removeEventListener("resize", measure);
  }, []);
  return covered;
}

/** The form itself: used inside the dialog, and straight in Account Settings (never a second popup). */
export function OgIdHelpForm(props: OgIdHelpFormProps) {
  // One form per person: an account switch while it is open starts a clean one.
  return <HelpForm key={cleanEmail(props.email).toLowerCase()} {...props} />;
}

function HelpForm({ email, onDone, action }: OgIdHelpFormProps) {
  const [mine] = useState(() => draftFor(email));
  const [kind, setKind] = useState<OgIdHelpKind>(mine.kind);
  const [message, setMessage] = useState(mine.message);
  const [contact, setContact] = useState(mine.email ?? cleanEmail(email));
  const [phase, setPhase] = useState<"write" | "sending" | "sent">(pending ? "sending" : "write");
  const [error, setError] = useState("");
  const covered = useKeyboardCover();
  const theme = hostTheme();
  const alive = useRef(true);
  const doneRef = useRef<HTMLButtonElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const contactRef = useRef<HTMLInputElement>(null);
  const errorId = useId();

  useEffect(() => { textRef.current?.focus(); }, []);
  useEffect(() => { if (phase === "sent") doneRef.current?.focus(); }, [phase]);

  const follow = (sending: Promise<boolean>) => {
    void sending.then((ok) => {
      if (!alive.current) return;
      setPhase(ok ? "sent" : "write");
      if (!ok) setError("Couldn't confirm it sent. Try again.");
    });
  };
  // Closed while sending and opened again: show that same send, never start a second one.
  useEffect(() => {
    alive.current = true;
    if (pending) follow(pending);
    return () => { alive.current = false; };
  }, []);

  const pick = (next: OgIdHelpKind) => { mine.kind = next; setKind(next); setError(""); };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (pending) return;
    if (!message.trim()) {
      setError(kind === "issue" ? "Say what went wrong." : "Say what you need.");
      textRef.current?.focus();
      return;
    }
    const mail = cleanEmail(contact);
    if (mail ? !isEmail(mail) : kind === "help") {
      setError("Enter an email we can answer.");
      contactRef.current?.focus();
      return;
    }
    const text = JSON.stringify([kind, message, mail]);
    if (mine.sentText !== text) {
      mine.sentText = text;
      mine.id = newReportId();
    }
    setError("");
    setPhase("sending");
    const sending: Promise<boolean> = sendOgIdHelpReport(
      buildOgIdHelpReport(
        { kind, message, email: mail, id: mine.id },
        { href: location.href, hostname: location.hostname, userAgent: navigator.userAgent, width: window.innerWidth, height: window.innerHeight },
      ),
      email,
    ).then((ok) => {
      if (pending === sending) pending = null;
      if (ok && draft === mine) draft = emptyDraft(mine.owner);
      return ok;
    });
    pending = sending;
    follow(sending);
  };

  const kindButton = (value: OgIdHelpKind, label: string) => (
    <button
      type="button"
      role="radio"
      className="ogh-kind"
      aria-checked={kind === value}
      tabIndex={kind === value ? 0 : -1}
      disabled={phase === "sending"}
      data-testid={`og-id-help-${value}`}
      onClick={() => pick(value)}
      onKeyDown={(e) => {
        if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
        e.preventDefault();
        pick(value === "help" ? "issue" : "help");
        ((e.currentTarget.nextElementSibling ?? e.currentTarget.previousElementSibling) as HTMLElement | null)?.focus();
      }}
    >
      {label}
    </button>
  );

  return (
    <div className="ogh-root" data-ogh-theme={theme} data-testid="og-id-help" style={covered ? { paddingBottom: covered } : undefined}>
      <style href="ogh-help" precedence="default">{CSS}</style>
      {phase === "sent" ? (
        <div className="ogh-sent" role="status">
          <svg width={44} height={44} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="9" /><path d="m8 12.5 2.7 2.7L16 9.6" />
          </svg>
          <p className="ogh-sent-word">Sent</p>
          <button ref={doneRef} type="button" className="ogh-send" onClick={onDone} data-testid="og-id-help-done">Done</button>
        </div>
      ) : (
        <form className="ogh-form" onSubmit={submit} noValidate>
          <div className="ogh-top" style={{ marginBottom: 4 }}>
            <div className="ogh-kinds" role="radiogroup" aria-label="What this is">
              {kindButton("help", "Get Help")}
              {kindButton("issue", "Report Issue")}
            </div>
            {action}
          </div>
          <textarea
            ref={textRef}
            className="ogh-input"
            name="message"
            maxLength={MAX_MESSAGE}
            value={message}
            aria-label={kind === "issue" ? "What went wrong?" : "What do you need?"}
            placeholder={kind === "issue" ? "What went wrong?" : "What do you need?"}
            aria-describedby={error ? errorId : undefined}
            readOnly={phase === "sending"}
            onChange={(e) => { mine.message = e.target.value; setMessage(e.target.value); setError(""); }}
          />
          <input
            ref={contactRef}
            className="ogh-input"
            type="email"
            name="email"
            autoComplete="email"
            inputMode="email"
            maxLength={160}
            value={contact}
            aria-label="Email"
            placeholder="Email"
            aria-describedby={error ? errorId : undefined}
            readOnly={phase === "sending"}
            onChange={(e) => { mine.email = e.target.value; setContact(e.target.value); setError(""); }}
          />
          {error ? <p id={errorId} className="ogh-err" role="alert">{error}</p> : null}
          <button type="submit" className="ogh-send" disabled={phase === "sending"} data-testid="og-id-help-send">
            {phase === "sending" ? "Sending…" : "Send"}
          </button>
        </form>
      )}
    </div>
  );
}

let mount: { root: Root; node: HTMLElement; back: HTMLElement | null } | null = null;

function unmountHelp() {
  if (!mount) return;
  const { root, node } = mount;
  mount = null;
  root.unmount();
  node.remove();
}

export function closeOgIdHelp(): void {
  const back = mount?.back;
  unmountHelp();
  if (back?.isConnected) back.focus();
}

function HelpDialog({ email }: { email?: string | null }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        closeOgIdHelp();
        return;
      }
      if (e.key !== "Tab" || !box.current) return;
      const stops = [...box.current.querySelectorAll<HTMLElement>('button:not([disabled]):not([tabindex="-1"]), textarea, input')];
      if (stops.length === 0) return;
      const first = stops[0];
      const last = stops[stops.length - 1];
      const at = document.activeElement;
      if (!box.current.contains(at)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && at === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  return (
    <div
      className="ogh-root ogh-backdrop"
      data-ogh-theme={hostTheme()}
      data-testid="og-id-help-dialog"
      onMouseDown={(e) => { if (e.target === e.currentTarget) closeOgIdHelp(); }}
    >
      <style href="ogh-help" precedence="default">{CSS}</style>
      <div ref={box} className="ogh-dialog" role="dialog" aria-modal="true" aria-label={OG_ID_HELP_LABEL}>
        <OgIdHelpForm
          email={email}
          onDone={closeOgIdHelp}
          action={
            <button type="button" className="ogh-x" aria-label="Close" onClick={closeOgIdHelp} data-testid="og-id-help-close">
              <CloseIcon />
            </button>
          }
        />
      </div>
    </div>
  );
}

/** Opens the form over any app, with no host element to place. Closing gives focus back. */
export function openOgIdHelp(opts?: { email?: string | null; returnFocus?: HTMLElement | null }): void {
  if (typeof document === "undefined") return;
  unmountHelp();
  const node = document.createElement("div");
  document.body.appendChild(node);
  const root = createRoot(node);
  mount = { root, node, back: opts?.returnFocus ?? (document.activeElement as HTMLElement | null) };
  root.render(<HelpDialog email={opts?.email} />);
}

export type OgIdHelpMenuItemProps = {
  email?: string | null;
  onBeforeAction?: () => void;
  returnFocus?: { current: HTMLElement | null };
  className?: string;
  testId?: string;
};

/** Goes right under OgIdInstallMenuItem in every account menu, signed in or signed out. */
export function OgIdHelpMenuItem({ email, onBeforeAction, returnFocus, className, testId = "account-get-help" }: OgIdHelpMenuItemProps) {
  return (
    <button
      type="button"
      role="menuitem"
      className={className ?? "oga-menu-item"}
      data-testid={testId}
      onClick={() => {
        const back = returnFocus?.current ?? null;
        onBeforeAction?.();
        openOgIdHelp({ email, returnFocus: back });
      }}
    >
      {OG_ID_HELP_LABEL}
    </button>
  );
}

export type OgIdHelpButtonProps = {
  email?: string | null;
  className?: string;
  testId?: string;
  /** Shorter words for a tight header. The button keeps its full name for screen readers. */
  children?: ReactNode;
};

/** The same Get Help for apps whose Install App and Sign Out sit in a header or footer, not in a menu. */
export function OgIdHelpButton({ email, className, testId = "account-get-help", children }: OgIdHelpButtonProps) {
  return (
    <button
      type="button"
      className={className}
      data-testid={testId}
      aria-label={children ? OG_ID_HELP_LABEL : undefined}
      onClick={(event) => openOgIdHelp({ email, returnFocus: event.currentTarget })}
    >
      {children ?? OG_ID_HELP_LABEL}
    </button>
  );
}
