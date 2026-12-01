import { useEffect, useState } from 'react';
import { supabase } from './supabase.js';
import { loadRealtorPay, saveRealtorAcquisitionPay, saveRealtorPay, setRealtorPayLock } from './realtorPaySelection.js';

export function useRealtorPaySelection(dealId, me) {
  const [selection, setSelection] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    setLoading(true); setSelection(null);
    if (!dealId) { setLoading(false); return; }
    const refresh = () => loadRealtorPay(supabase, dealId).then((row) => { if (live) { setSelection(row); setError(''); setLoading(false); } }).catch(() => { if (live) { setError('Could not load pay selection. Refresh to try again.'); setLoading(false); } });
    refresh();
    window.addEventListener('focus', refresh);
    const timer = window.setInterval(refresh, 15000);
    return () => { live = false; window.removeEventListener('focus', refresh); window.clearInterval(timer); };
  }, [dealId]);
  const mutate = async (action) => {
    if (busy || loading) return;
    setBusy(true); setError('');
    try { setSelection(await action()); }
    catch {
      try {
        const current = await loadRealtorPay(supabase, dealId);
        setSelection(current);
        setError(current?.locked ? '' : 'Could not save. Please try again.');
      } catch { setError('Could not save or refresh. Refresh to try again.'); }
    } finally { setBusy(false); }
  };
  return {
    selection, loading, busy, error,
    onSelect: (option) => mutate(() => saveRealtorPay(supabase, dealId, option, me, selection)),
    onSelectAcquisition: (acq) => mutate(() => saveRealtorAcquisitionPay(supabase, dealId, acq, me, selection)),
    onLock: () => mutate(() => setRealtorPayLock(supabase, dealId, !selection?.locked, me)),
  };
}
