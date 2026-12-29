import { supabase } from '../lib/supabase.js';
import { OgIdInstallButton } from './og-id-install.tsx';

// Standalone outer shell for live oilgate-commercial / 2327charlotte sites.
// Reusable UI primitives live in src/acquisitions/components/Shell.jsx.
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
      <span className="shrink-0" style={{ '--ogi-radius': '9999px' }}>
        <OgIdInstallButton appName="Oilgate Commercial Deals" className="whitespace-nowrap" />
      </span>
      <button className="inline-flex min-h-[36px] shrink-0 items-center whitespace-nowrap underline-offset-4 hover:underline" onClick={() => supabase.auth.signOut()}>Sign out</button>
    </div>
  );
}

export {
  Abbr,
  Badge,
  Button,
  Card,
  CardTitle,
  Empty,
  Field,
  GlossaryText,
  InfoTip,
  JumpNav,
  OverlayTrigger,
  PropertyHead,
  Skeleton,
  Tabs,
  normalizeGlossaryKey,
  showHeaderParties,
  translateSellerCopy,
  useSectionScroll,
  voiceForRole,
} from '../acquisitions/components/Shell.jsx';
