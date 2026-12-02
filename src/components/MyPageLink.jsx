// Shown when a realtor, reviewer, lender or viewer signs in on a site that isn't theirs
// (the owner's address or the seller's page). Asks the database where their page is and sends them there.
import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase.js';
import { Card, Empty } from './Shell.jsx';

export const teamPageHref = (site, hash = '') => {
  if (!site) return '';
  const m = /^#\/d\/([a-z0-9-]+)/.exec(hash || '');
  return `${site}#/${m ? `d/${m[1]}` : ''}`;
};

export default function MyPageLink({ session, fallback }) {
  const [site, setSite] = useState(undefined);
  useEffect(() => {
    let live = true;
    supabase.rpc('commercial_my_team_site').then(({ data, error }) => {
      if (live) setSite(!error && typeof data === 'string' && /^https:\/\//.test(data) ? data : null);
    });
    return () => { live = false; };
  }, [session?.user?.id]);
  const href = teamPageHref(site, typeof window !== 'undefined' ? window.location.hash : '');
  useEffect(() => {
    if (!href) return undefined;
    const t = setTimeout(() => window.location.assign(href), 1500);
    return () => clearTimeout(t);
  }, [href]);

  if (site === undefined) return <Card><Empty>Finding your page…</Empty></Card>;
  if (!href) return <Card><Empty>{fallback}</Empty></Card>;
  return (
    <Card>
      <div className="space-y-3">
        <p className="text-ink">Your page is on the team site. Taking you there now.</p>
        <a href={href} data-my-page-link className="inline-flex min-h-[44px] items-center rounded-xl bg-ink px-5 font-semibold text-white">Open my page</a>
        <p className="text-sm text-ink-soft">Sign in there with the same email ({session?.user?.email}).</p>
      </div>
    </Card>
  );
}
