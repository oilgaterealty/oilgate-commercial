import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { buyerTag, sellerTag, viewingRole } from '../lib/people.js';
import { supabase } from '../lib/supabase.js';
import { GLOSSARY, abbrLines } from '../lib/glossary.js';
import { DictatedField } from './Dictation.jsx';
import { OgIdHelpButton } from './og-id-help.tsx';
import { OgIdInstallButton } from './og-id-install.tsx';

// One compact top row: street + city/state on the left, gear/role + sign out on the right. No brand bar.
export default function Shell({ children, session, head, role, wide, headerAction = null }) {
  return (
    <div className="min-h-screen overflow-x-clip">
      <main className={`mx-auto ${wide ? 'max-w-7xl' : 'max-w-6xl'} px-3 pb-8 pt-2.5 sm:px-4 sm:pt-3`}>
        <div className="mb-1.5 flex flex-nowrap items-center justify-between gap-1.5 sm:gap-3">
          <div className="min-w-0 flex-1">{head}</div>
          {(headerAction || session) && (
            <div className="flex shrink-0 flex-nowrap items-center gap-1 sm:gap-2">
              {headerAction}
              {session && <Account session={session} role={role} />}
            </div>
          )}
        </div>
        {children}
      </main>
    </div>
  );
}

export function Account({ session, role }) {
  return (
    <div className="flex flex-nowrap items-center gap-1.5 text-xs text-ink-soft sm:gap-2.5 sm:text-sm">
      {role && <span className="shrink-0 rounded-full bg-warm-soft px-2 py-0.5 text-[11px] font-medium text-ink sm:text-xs">{role}</span>}
      <span className="hidden max-w-[200px] truncate md:inline">{session.user.email}</span>
      <span className="shrink-0 empty:hidden" style={{ '--ogi-radius': '9999px' }}>
        <OgIdInstallButton appName="Oilgate Commercial Deals" className="whitespace-nowrap" />
      </span>
      <OgIdHelpButton email={session.user.email} className="inline-flex min-h-[36px] shrink-0 items-center whitespace-nowrap underline-offset-4 hover:underline">
        <span className="md:hidden">Get Help</span>
        <span className="hidden md:inline">Get Help / Report Issue</span>
      </OgIdHelpButton>
      <button className="inline-flex min-h-[36px] shrink-0 items-center whitespace-nowrap underline-offset-4 hover:underline" onClick={() => supabase.auth.signOut()}>Sign out</button>
    </div>
  );
}

const HEADER_PARTIES_ROLES = new Set(['owner', 'realtor', 'seller', 'lender', 'reviewer']);
export const showHeaderParties = (role = viewingRole()) => HEADER_PARTIES_ROLES.has(role);

// Property name with city/state on the exact same line, compact at 390px and full width on desktop.
export function PropertyHead({ deal, role }) {
  const city = (deal.address || '').split(',').slice(1).join(',').trim();
  const activeRole = role ?? viewingRole();
  const showParties = showHeaderParties(activeRole);
  return (
    <div className="flex min-w-0 flex-nowrap items-center gap-1.5 overflow-hidden sm:gap-2.5">
      {showParties && (
        <span className="shrink-0 self-center"><InfoTip label="Buyer and seller" lines={activeRole === 'seller' ? [sellerTag(deal)] : [buyerTag(deal), sellerTag(deal)]} /></span>
      )}
      <a href={`#/d/${deal.slug}`} className="shrink-0 whitespace-nowrap font-display text-[15px] font-semibold leading-tight tracking-tight sm:text-2xl">{deal.title}</a>
      {city && <span className="min-w-0 truncate whitespace-nowrap text-[10px] font-medium uppercase tracking-[0.04em] text-warm sm:text-xs sm:tracking-[0.14em]">{city}</span>}
    </div>
  );
}

// One section at a time for every role: the sticky jump bar opens a section, the page starts at its top,
// and the address follows so the back button works. Same hook for owner, realtor, lender and reviewer.
export function useSectionScroll(tab, sections, aliases = {}) {
  const sectionKey = sections.map(([k]) => k).join(',');
  const pick = (t) => { const k = aliases[t] || t; return sections.some(([s]) => s === k) ? k : sections[0]?.[0] || 'overview'; };
  const [activeSection, setActiveSection] = useState(() => pick(tab));

  useEffect(() => {
    setActiveSection(pick(tab));
    try { window.scrollTo({ top: 0 }); } catch {}
  }, [tab, sectionKey]);

  const jumpTo = (id, base) => {
    setActiveSection(id);
    try { window.scrollTo({ top: 0 }); } catch {}
    if (base && typeof window !== 'undefined') {
      const defaultId = sections[0]?.[0] || 'overview';
      const next = id === defaultId ? base : `${base}/${id}`;
      if (window.location.hash !== next) window.location.hash = next;
    }
  };

  return { activeSection, jumpTo };
}

export function JumpNav({ sections, active, onJump, base, preview }) {
  const navRef = useRef(null);

  useEffect(() => {
    const el = navRef.current?.querySelector('[aria-current="location"]');
    if (el && typeof el.scrollIntoView === 'function') {
      try {
        el.scrollIntoView({ inline: 'nearest', block: 'nearest' });
      } catch {}
    }
  }, [active]);

  const defaultKey = sections[0]?.[0] || 'overview';
  return (
    <div
      data-jump-nav="true"
      style={preview ? { top: 'var(--preview-banner-h, 0px)' } : undefined}
      className={`sticky ${preview ? '' : 'top-0'} z-20 -mx-3 mb-2.5 border-b border-line/80 bg-paper/95 px-3 py-1.5 backdrop-blur sm:-mx-4 sm:px-4`}
    >
      {/* Only the chosen section shows; the rest stay one tap away on this bar. */}
      <style>{`[data-section]:not([data-section="${active}"]){display:none!important}`}</style>
      <nav
        ref={navRef}
        aria-label="Deal sections"
        className="nav-tabs flex w-full max-w-full flex-nowrap items-center gap-1 overflow-x-auto sm:gap-1.5"
      >
        {sections.map(([k, label, badge, variant]) => {
          // Alt offer tab: same pill and same blue fill when picked as every other tab; only its text is gold.
          const isGoldText = variant === 'gold-text';
          const pillStyle = active === k
            ? `border border-ink bg-ink ${isGoldText ? 'font-semibold text-amber-300' : 'text-white'}`
            : `border border-line bg-white ${isGoldText ? 'font-semibold text-amber-600 hover:border-ink hover:text-amber-700' : 'text-ink-soft hover:border-ink hover:text-ink'}`;
          return (
            <a
              key={k}
              href={k === defaultKey ? base : `${base}/${k}`}
              data-nav-key={k}
              data-nav-variant={variant || undefined}
              onClick={(e) => {
                e.preventDefault();
                onJump(k, base);
              }}
              aria-current={active === k ? 'location' : undefined}
              className={`inline-flex min-h-[36px] shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 capitalize py-1 text-[11px] font-medium transition sm:gap-1.5 sm:px-3 sm:text-sm ${pillStyle}`}
            >
              <span>{label}</span>
              {badge > 0 && (
                <span className={`inline-flex min-w-[16px] items-center justify-center rounded-full px-1.5 py-0.2 text-[10px] font-semibold tabular-nums ${
                  active === k ? 'bg-warm text-ink' : 'bg-ink text-white'
                }`}>
                  {badge}
                </span>
              )}
            </a>
          );
        })}
      </nav>
    </div>
  );
}

export function Tabs({ tabs, active, base }) {
  const navRef = useRef(null);

  useEffect(() => {
    const el = navRef.current?.querySelector('[aria-current="page"]');
    if (el && typeof el.scrollIntoView === 'function') {
      try {
        el.scrollIntoView({ inline: 'nearest', block: 'nearest' });
      } catch {}
    }
  }, [active]);

  return (
    <nav
      ref={navRef}
      aria-label="Deal sections"
      className="nav-tabs mb-4 flex w-full max-w-full flex-nowrap items-center gap-1.5 overflow-x-auto pb-1.5"
    >
      {tabs.map(([k, label]) => (
        <a
          key={k}
          href={`${base}/${k}`}
          aria-current={active === k ? 'page' : undefined}
          className={`inline-flex min-h-[40px] shrink-0 items-center whitespace-nowrap rounded-full px-3.5 py-2 text-sm font-medium transition ${
            active === k ? 'bg-ink text-white' : 'text-ink-soft hover:bg-warm-soft'
          }`}
        >
          {label}
        </a>
      ))}
    </nav>
  );
}

export const Card = ({ children, className = '' }) => (
  <section className={`rounded-2xl border border-line bg-white p-4 sm:p-5 shadow-[0_1px_0_rgba(20,33,61,0.04)] ${className}`}>{children}</section>
);
export const CardTitle = ({ children, aside, center = false }) => (
  <div className={`mb-3 flex flex-wrap items-baseline ${center ? 'justify-center text-center' : 'justify-between'} gap-x-3 gap-y-1`}>
    <h2 className="font-display text-xl font-semibold">{children}</h2>
    {aside}
  </div>
);
export const Button = ({ kind = 'primary', className = '', ...p }) => (
  <button
    {...p}
    className={`inline-flex min-h-[40px] items-center justify-center rounded-xl px-4 py-2 text-sm font-medium transition disabled:opacity-50 ${
      kind === 'primary' ? 'bg-ink text-white hover:bg-ink-soft' : 'border border-line bg-white hover:bg-warm-soft'
    } ${className}`}
  />
);
export const Field = (p) => (
  <DictatedField {...p} className={`w-full min-h-[40px] rounded-xl border border-line bg-white px-3 py-2 text-sm outline-none focus:border-ink ${p.className || ''}`} />
);
export const Empty = ({ children }) => <p className="text-sm text-ink">{children}</p>;

export const Badge = ({ tone = 'none', children }) => {
  const c = { pass: 'bg-good/10 text-good', close: 'bg-amber-100 text-amber-800', fail: 'bg-red-50 text-red-700', none: 'bg-warm-soft text-ink-soft' }[tone];
  return <span className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium leading-4 ${c}`}>{children}</span>;
};

function useNonScrollingOverlay(lines) {
  const id = useId();
  const trigger = useRef(null);
  const popup = useRef(null);
  const timer = useRef(null);
  const [position, setPosition] = useState(null);
  const [pinned, setPinned] = useState(false);
  const details = (lines || []).filter(Boolean);

  const open = () => {
    clearTimeout(timer.current);
    if (!trigger.current) return;
    const r = trigger.current.getBoundingClientRect();
    const width = Math.min(480, window.innerWidth - 24);
    const left = Math.max(12, Math.min(r.left + window.scrollX, window.scrollX + window.innerWidth - width - 12));
    setPosition({ width, left, top: r.bottom + window.scrollY + 6 });
  };
  const close = () => { if (!pinned) timer.current = setTimeout(() => setPosition(null), 120); };

  useEffect(() => () => clearTimeout(timer.current), []);

  // Measure actual rendered height and flip above when more space exists above than below.
  useEffect(() => {
    if (!position || !popup.current || !trigger.current) return;
    const h = popup.current.offsetHeight;
    const r = trigger.current.getBoundingClientRect();
    const spaceBelow = window.innerHeight - r.bottom - 12;
    const spaceAbove = r.top - 12;
    const wantTop = h > spaceBelow && spaceAbove > spaceBelow
      ? Math.max(12, r.top + window.scrollY - h - 6)
      : r.bottom + window.scrollY + 6;
    if (Math.abs(wantTop - position.top) > 1) {
      setPosition((prev) => (prev ? { ...prev, top: wantTop } : prev));
    }
  }, [position]);

  useEffect(() => {
    if (!position) return;
    const outside = (e) => {
      if (!trigger.current?.contains(e.target) && !popup.current?.contains(e.target)) {
        setPinned(false); setPosition(null);
      }
    };
    const escape = (e) => { if (e.key === 'Escape') { setPinned(false); setPosition(null); } };
    const dismiss = () => { setPinned(false); setPosition(null); };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    window.addEventListener('resize', dismiss);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
      window.removeEventListener('resize', dismiss);
    };
  }, [position]);

  const portal = position && details.length > 0 ? createPortal(
    <div
      ref={popup}
      id={id}
      role="tooltip"
      style={position}
      onMouseEnter={() => clearTimeout(timer.current)}
      onMouseLeave={close}
      className="absolute z-50 break-words rounded-xl border border-line bg-ink p-3 text-xs text-white shadow-xl"
    >
      {details.map((line, i) => <div key={i} className="py-1 first:pt-0 last:pb-0">{line}</div>)}
    </div>,
    document.body
  ) : null;

  return {
    id,
    trigger,
    details,
    isOpen: !!position,
    portal,
    triggerProps: {
      onMouseEnter: open,
      onMouseLeave: close,
      onFocus: open,
      onBlur: close,
      onClick: () => { if (pinned) { setPinned(false); setPosition(null); } else { open(); setPinned(true); } },
    },
  };
}

// Hover/tap info overlay so sources and secondary notes never sit on the page as visible subtext.
export function InfoTip({ label = 'Details', lines = [] }) {
  const { id, trigger, details, isOpen, portal, triggerProps } = useNonScrollingOverlay(lines);
  if (!details.length) return null;
  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-label={label}
        aria-expanded={isOpen}
        aria-describedby={isOpen ? id : undefined}
        {...triggerProps}
        className="group -m-1.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-soft/60 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink"
      >
        <span aria-hidden="true" className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-full border border-current text-[10px] font-normal leading-none">i</span>
      </button>
      {portal}
    </>
  );
}

// Wraps any number or plain label with a non-scrolling hover/tap overlay showing its math or source.
export function OverlayTrigger({ children, lines = [], label, className = '' }) {
  const { id, trigger, details, isOpen, portal, triggerProps } = useNonScrollingOverlay(lines);
  if (!details.length) return <span className={className}>{children}</span>;
  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-label={label}
        aria-expanded={isOpen}
        aria-describedby={isOpen ? id : undefined}
        {...triggerProps}
        className={`rounded text-left decoration-dotted underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink ${className}`}
      >
        {children}
      </button>
      {portal}
    </>
  );
}

const TERM_RE = /(\bNOI\b|\bARV\b|\bLTV\b|\bLTC\b|\bDSCR\b|\bIO\b|P&I|\b[Cc]ap\s+rate\b|\bCap\b)/g;

export function normalizeGlossaryKey(token) {
  if (!token) return null;
  if (/^cap(?:\s+rate)?$/i.test(token)) return 'Cap';
  return GLOSSARY[token] ? token : null;
}

// Single tappable acronym/abbreviation using the shared GLOSSARY and OverlayTrigger.
export function Abbr({ term, extra = [], children, className = '', Trigger }) {
  const ActiveTrigger = Trigger || OverlayTrigger;
  const key = normalizeGlossaryKey(term) || term;
  const entry = GLOSSARY[key];
  if (!entry) return <span className={className}>{children || term}</span>;
  const lines = abbrLines(key, extra);
  return (
    <ActiveTrigger
      label={entry.full}
      lines={lines}
      className={`underline decoration-dotted underline-offset-2 ${className}`.trim()}
    >
      {children || term}
    </ActiveTrigger>
  );
}

// Wraps any standard acronym (NOI, ARV, LTV, LTC, DSCR, IO, P&I, Cap rate) inside plain text with Abbr.
export function GlossaryText({ text, Trigger, className = '' }) {
  const str = String(text ?? '');
  if (!str) return null;
  const parts = str.split(TERM_RE);
  if (parts.length === 1) return str;
  return (
    <>
      {parts.map((part, idx) => {
        if (!part) return null;
        const key = normalizeGlossaryKey(part);
        if (key && idx % 2 === 1) {
          return (
            <Abbr key={idx} term={key} Trigger={Trigger} className={className}>
              {part}
            </Abbr>
          );
        }
        return <span key={idx}>{part}</span>;
      })}
    </>
  );
}

export { voiceForRole, translateSellerCopy } from '../lib/voice.js';
