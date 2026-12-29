import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  filterOffersForRole,
  getDealSnapshot,
  loadDealStore,
  retryFailedSaves,
  saveDealBaseNow,
  scheduleDealPersist,
  setDealOffers,
  subscribeDealStore,
  updateDealBase,
  updateDealOffer,
  updatePlanState,
} from './dealStore.js';
import { supabase } from './supabase.js';
import { isLegacyDeal } from './legacyDeal.js';

// Shared per-deal state across Owner views & "See as" previews. The owner's changes save; real non-owners stay a local what-if.
export function useDealModel(deal, { owner, onlyShared } = {}) {
  const dealId = deal?.id;
  const snapshot = useSyncExternalStore(
    (cb) => (dealId ? subscribeDealStore(dealId, cb) : () => {}),
    () => (dealId ? getDealSnapshot(dealId) : null),
    () => (dealId ? getDealSnapshot(dealId) : null),
  );

  // Real non-owners (not in an owner preview session) keep local what-if edits isolated from the shared store.
  const [localWhatIf, setLocalWhatIf] = useState(null);
  const [editedAtRev, setEditedAtRev] = useState(null);

  useEffect(() => {
    if (!dealId) return undefined;
    loadDealStore(deal, { owner, onlyShared });

    const refreshLive = () => {
      loadDealStore(deal, { owner, onlyShared, force: !owner });
    };
    const onVis = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') refreshLive();
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', refreshLive);
      window.addEventListener('online', refreshLive);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVis);
    }

    const ch = typeof supabase?.channel === 'function'
      ? supabase
          .channel(`deal-sync-${dealId}-${Math.random()}`)
          .on('postgres_changes', { event: '*', schema: 'public', table: 'commercial_models', filter: `deal_id=eq.${dealId}` }, refreshLive)
          .on('postgres_changes', { event: '*', schema: 'public', table: 'commercial_offers', filter: `deal_id=eq.${dealId}` }, refreshLive)
          .subscribe()
      : null;

    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', refreshLive);
        window.removeEventListener('online', refreshLive);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVis);
      }
      if (ch && typeof supabase?.removeChannel === 'function') {
        supabase.removeChannel(ch);
      }
    };
  }, [dealId, deal?.slug, owner, onlyShared]);

  const useStoreState = Boolean(owner || snapshot?.dirtyByOwner);
  const storeOffers = snapshot?.offers ?? null;
  const filteredStoreOffers = filterOffersForRole(storeOffers, { owner, onlyShared });

  const offers = useStoreState
    ? filteredStoreOffers
    : (localWhatIf?.offers ?? filteredStoreOffers);
  const defaultBase = isLegacyDeal(deal) ? { units: 10, strUnits: 0 } : {};
  const base = useStoreState
    ? (snapshot?.base || defaultBase)
    : (localWhatIf?.base ?? (snapshot?.base || defaultBase));

  const later = (key, fn) => {
    if (!owner || !dealId) return;
    scheduleDealPersist(dealId, key, fn);
  };

  const setBase = (nextBaseOrFn) => {
    if (!dealId) return;
    if (owner) {
      updateDealBase(deal, nextBaseOrFn, { owner: true, persist: true });
      return;
    }
    const curBase = localWhatIf?.base ?? base;
    const resolved = typeof nextBaseOrFn === 'function' ? nextBaseOrFn(curBase) : nextBaseOrFn;
    if (editedAtRev === null) setEditedAtRev(snapshot?.providerRevision ?? 0);
    const nextLocalBase = { ...(resolved || {}) };
    if (isLegacyDeal(deal)) {
      if (!(Number.isFinite(+nextLocalBase.units) && +nextLocalBase.units > 0)) nextLocalBase.units = 10;
      if (!(Number.isFinite(+nextLocalBase.strUnits) && +nextLocalBase.strUnits >= 0)) nextLocalBase.strUnits = 0;
    }
    setLocalWhatIf({
      offers: localWhatIf?.offers ?? filteredStoreOffers,
      base: nextLocalBase,
    });
  };

  const saveBaseNow = async (nextBaseOrFn) => {
    if (!dealId) return null;
    if (owner) {
      return saveDealBaseNow(deal, nextBaseOrFn, { owner: true });
    }
    setBase(nextBaseOrFn);
    return null;
  };

  const setOffers = (nextOffersOrFn) => {
    if (!dealId) return;
    if (owner) {
      setDealOffers(deal, nextOffersOrFn);
      return;
    }
    const curOffers = localWhatIf?.offers ?? filteredStoreOffers;
    const resolved = typeof nextOffersOrFn === 'function' ? nextOffersOrFn(curOffers) : nextOffersOrFn;
    if (editedAtRev === null) setEditedAtRev(snapshot?.providerRevision ?? 0);
    setLocalWhatIf({
      offers: resolved,
      base: localWhatIf?.base ?? base,
    });
  };

  const setPlan = (nextPlanOrFn) => {
    if (!owner || !dealId) return null;
    return updatePlanState(deal, nextPlanOrFn, { owner: true, persist: true });
  };

  const patchOffer = (offerId, patch) => {
    if (!dealId) return;
    if (owner) {
      updateDealOffer(deal, offerId, patch, { owner: true, persist: true });
      return;
    }
    setOffers((list) => (list || []).map((o) => (o.id === offerId ? { ...o, ...patch } : o)));
  };

  const reset = () => {
    if (!owner) {
      setLocalWhatIf(null);
      setEditedAtRev(null);
    }
  };

  const refresh = () => {
    if (!dealId) return Promise.resolve(null);
    return loadDealStore(deal, { owner, onlyShared, force: true });
  };

  const retryFailed = () => (dealId ? retryFailedSaves(dealId) : Promise.resolve(true));

  const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
  const original = snapshot?.original || null;
  const touched = !owner && !snapshot?.dirtyByOwner && !!original && (!same(offers, original.list) || !same(base, original.base));
  const lead = Array.isArray(storeOffers) ? (storeOffers.find((o) => o.is_lead) || storeOffers[0]) : null;
  const wrapWithGuide = Array.isArray(storeOffers) ? storeOffers.find((o) => o.structure === 'wrap' && o.seller_summary?.guide) : null;
  const liveSummary = useStoreState ? (lead?.seller_summary || wrapWithGuide?.seller_summary || null) : null;
  const liveGuide = useStoreState ? (lead?.seller_summary?.guide || wrapWithGuide?.seller_summary?.guide || null) : null;
  const providerUpdated = Boolean(
    !owner && localWhatIf && editedAtRev !== null && (snapshot?.providerRevision ?? 0) > editedAtRev,
  );

  return {
    offers,
    setOffers,
    patchOffer,
    base,
    setBase,
    saveBaseNow,
    plan: snapshot?.plan || null,
    setPlan,
    comps: snapshot?.comps || [],
    liveSummary,
    liveGuide,
    later,
    saved: snapshot?.saved || '',
    error: snapshot?.error || '',
    failedWrites: snapshot?.failedWrites || [],
    retryFailed,
    providerConflict: Boolean(snapshot?.providerConflict),
    providerUpdated,
    refresh,
    reset,
    touched,
    original,
  };
}
