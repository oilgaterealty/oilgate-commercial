import { useEffect } from 'react';
import { createPortal } from 'react-dom';

// Modal sheet/drawer over the active view (full-screen on phone, drawer on desktop).
export default function OverlaySheet({ open, title, kind = 'sheet', onClose, children }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-sheet={kind}
      className="fixed inset-0 z-[90] flex justify-end bg-black/50 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full flex-col bg-paper shadow-2xl sm:max-w-2xl sm:border-l sm:border-line"
      >
        <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-line bg-white px-4 py-3 sm:px-5">
          <h2 className="font-display text-xl font-semibold text-ink">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-line bg-white px-3 text-lg leading-none text-ink hover:border-ink"
          >
            ×
          </button>
        </header>
        <div className="flex-1 overflow-y-auto p-4 sm:p-5">
          {children}
        </div>
      </div>
    </div>,
    document.body,
  );
}

// In-page panel rendered below the unchanged JumpNav (Overview stays highlighted in the tab bar).
export function InPagePanel({ open, kind, title, onClose, backLabel = 'Overview', children }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <section
      role="region"
      aria-label={title}
      data-panel={kind}
      data-sheet={kind}
      className="space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-white px-4 py-2.5 shadow-[0_1px_0_rgba(20,33,61,0.04)]">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[40px] shrink-0 items-center gap-1 rounded-full border border-line bg-paper px-3 py-1 text-sm font-medium text-ink hover:border-ink"
          >
            <span aria-hidden="true">←</span>
            <span>{backLabel}</span>
          </button>
          <h2 className="truncate font-display text-xl font-semibold text-ink">{title}</h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full border border-line bg-white text-lg leading-none text-ink hover:border-ink"
        >
          ×
        </button>
      </div>
      <div className="space-y-5">
        {children}
      </div>
    </section>
  );
}

// Unified Docs + panel with compact sub-tabs (Docs, Messages, Records, Comps) inside the Docs + main tab.
export function DealRoomPanel({ tabs = [], active, onSelect, children }) {
  return (
    <div data-deal-room="true" data-deal-room-subtab={active} className="space-y-3">
      <div
        role="tablist"
        aria-label="Docs + sections"
        className="flex flex-nowrap items-center gap-1 overflow-x-auto rounded-2xl border border-line bg-white p-1"
      >
        {tabs.map((t) => {
          const isActive = t.key === active;
          const badge = t.badge || 0;
          return (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={isActive}
              data-deal-room-tab={t.key}
              data-badge-count={badge}
              onClick={() => onSelect?.(t.key)}
              className={`inline-flex min-h-[36px] flex-1 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-2.5 py-1.5 text-xs font-semibold transition sm:px-3 sm:text-sm ${
                isActive ? 'bg-ink text-white shadow-sm' : 'text-ink-soft hover:text-ink'
              }`}
            >
              <span className="capitalize">{t.label}</span>
              {badge > 0 && (
                <span className={`inline-flex min-w-[18px] items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                  isActive ? 'bg-warm text-ink' : 'bg-ink text-white'
                }`}>
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </div>
      <div role="tabpanel" aria-label={tabs.find((t) => t.key === active)?.label || 'Docs +'}>
        {children}
      </div>
    </div>
  );
}
