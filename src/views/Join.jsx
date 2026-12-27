import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase.js';
import { isLinkToken } from '../lib/site.js';
import { appendLensToHash, normalizeLenderLens, readStoredLenderLens } from '../acquisitions/lib/lenderLens.js';
import Shell, { Card, Empty } from '../components/Shell.jsx';

// Opens a role link the owner shared. The token is checked by the database; this page only passes it on.
export default function Join({ token, session, urlLens = '' }) {
  const activeLens = normalizeLenderLens(urlLens) || readStoredLenderLens();
  const [msg, setMsg] = useState('Opening your page…');

  useEffect(() => {
    if (!isLinkToken(token)) { setMsg('This link isn’t complete. Copy the whole link and try again.'); return; }
    (async () => {
      const { data: slug, error } = await supabase.rpc('commercial_redeem_role_link', { p_token: token });
      if (error || !slug) {
        const m = error?.message || '';
        setMsg(
          /wrong recipient/.test(m)
            ? 'This link was issued for a different verified email address.'
            : /expired/.test(m)
              ? 'This link has expired. Ask the person who sent it for a new one.'
              : /removed/.test(m)
                ? 'Your access to this property was removed. Ask the person who sent the link.'
                : /already used/.test(m)
                  ? 'This link has already been used.'
                  : 'This link was turned off or is invalid. Ask the person who sent it for a new one.'
        );
        return;
      }
      window.location.replace(`${window.location.pathname}${appendLensToHash(`#/d/${slug}`, activeLens)}`);
    })();
  }, [token, activeLens]);

  return (
    <Shell session={session} head={<h1 className="font-display text-3xl font-semibold">Welcome</h1>}>
      <Card><Empty>{msg}</Empty></Card>
    </Shell>
  );
}
