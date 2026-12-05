import { useState } from 'react';
import { supabase } from '../lib/supabase.js';
import Shell, { Button, Card, Field } from './Shell.jsx';

export const sessionName = (session) => String(
  session?.user?.user_metadata?.full_name || session?.user?.user_metadata?.name || '',
).trim();

// Anyone signed in without a name is asked once, before their page opens.
export default function NamePrompt({ session, onDone }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const save = async (e) => {
    e.preventDefault();
    const v = name.trim();
    if (!v || busy) return;
    setBusy(true); setErr('');
    const { error } = await supabase.auth.updateUser({ data: { full_name: v } });
    if (error) { setBusy(false); setErr('Couldn’t save. Try again.'); return; }
    await supabase.rpc('commercial_set_my_name', { p_name: v }).then(() => {}, () => {});
    await supabase.auth.refreshSession().catch(() => {});
    setBusy(false);
    onDone?.(v);
  };
  return (
    <Shell session={session} head={<h1 className="font-display text-3xl font-semibold">Your name</h1>}>
      <Card className="max-w-md">
        <form onSubmit={save} className="space-y-3" data-name-prompt>
          <Field required autoFocus autoComplete="name" maxLength={120} placeholder="First and last name" value={name} onChange={(e) => setName(e.target.value)} />
          <Button type="submit" className="w-full" disabled={busy || !name.trim()}>{busy ? 'Saving…' : 'Continue'}</Button>
          {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
        </form>
      </Card>
    </Shell>
  );
}
