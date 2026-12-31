import { supabase } from './supabase.js';
import { isLegacyDeal } from './legacyDeal.js';

function resolveBaseUnits(baseIn, dealOrSlug) {
  const rawUnits = baseIn?.units;
  const hasUnits = rawUnits !== undefined && rawUnits !== null && rawUnits !== '' && Number.isFinite(+rawUnits) && +rawUnits > 0;
  const units = hasUnits ? Math.round(+rawUnits) : (isLegacyDeal(dealOrSlug) ? 10 : undefined);
  const rawStr = baseIn?.strUnits;
  const hasStr = rawStr !== undefined && rawStr !== null && rawStr !== '' && Number.isFinite(+rawStr) && +rawStr >= 0;
  const strUnits = hasStr ? Math.round(+rawStr) : (isLegacyDeal(dealOrSlug) ? 0 : undefined);
  return {
    ...(units !== undefined ? { units } : {}),
    ...(strUnits !== undefined ? { strUnits } : {}),
  };
}

// Value by comps uses the owner's picks (the deal's chosen comps); every comp counts until the owner picks.
function pickChosenComps(comps, picks) {
  const ids = new Set((Array.isArray(picks) ? picks : []).filter((x) => x?.picker_role === 'owner').map((x) => x.comp_id));
  return ids.size ? comps.filter((c) => ids.has(c.id)) : comps;
}


const pickCanonicalObj = (...items) => items.find((x) => x && typeof x === 'object' && Object.keys(x).length > 0) || null;

// Owner-only dynamic import so public and seller builds never bundle dealplan or deal_plan data.
const loadPlanLib =
  import.meta.env.VITE_SITE_KIND === 'public' || import.meta.env.VITE_SITE_KIND === 'seller'
    ? null
    : () => import('./dealplan.js');

let cachedPlanLib = null;
async function getPlanLib() {
  if (cachedPlanLib) return cachedPlanLib;
  if (!loadPlanLib) return null;
  cachedPlanLib = await loadPlanLib();
  return cachedPlanLib;
}

const stores = new Map();

function deriveSaveState(entry) {
  const entries = Array.from(entry.writes.entries());
  const failed = [];
  let inFlight = false;
  let hasAny = entries.length > 0;
  for (const [key, state] of entries) {
    if (state.status === 'failed') {
      failed.push({ key, error: state.error || 'Save failed' });
    } else if (state.status === 'pending' || state.status === 'saving') {
      inFlight = true;
    }
  }
  entry.failedWrites = failed;
  if (failed.length > 0) {
    entry.saved = failed.length === entries.length
      ? 'Not saved. Check your connection.'
      : 'Some changes did not save.';
  } else if (inFlight) {
    entry.saved = 'Saving…';
  } else if (hasAny) {
    entry.saved = 'Saved';
  }
}

function buildSnapshot(entry) {
  return {
    dealId: entry.dealId,
    slug: entry.slug,
    loaded: entry.loaded,
    loadedOwner: entry.loadedOwner,
    base: entry.base,
    offers: entry.offers,
    plan: entry.plan,
    comps: entry.comps,
    saved: entry.saved,
    error: entry.error,
    dirtyByOwner: entry.dirtyByOwner,
    failedWrites: entry.failedWrites,
    providerRevision: entry.providerRevision,
    providerConflict: entry.providerConflict,
    original: entry.original,
  };
}

function getOrCreateEntry(dealOrId) {
  const dealId = typeof dealOrId === 'string' ? dealOrId : dealOrId?.id;
  if (!dealId) return null;
  const slug = typeof dealOrId === 'object' ? dealOrId?.slug || '' : '';
  let entry = stores.get(dealId);
  if (!entry) {
    entry = {
      dealId,
      slug,
      loaded: false,
      loadedOwner: false,
      loadingPromise: null,
      base: isLegacyDeal(dealOrId) ? { units: 10, strUnits: 0 } : {},
      offers: null,
      plan: null,
      comps: [],
      saved: '',
      error: '',
      dirtyByOwner: false,
      revision: 0,
      providerRevision: 0,
      providerConflict: false,
      writes: new Map(),
      failedWrites: [],
      original: null,
      timers: new Map(),
      listeners: new Set(),
      snapshot: null,
    };
    entry.snapshot = buildSnapshot(entry);
    stores.set(dealId, entry);
  } else if (slug && !entry.slug) {
    entry.slug = slug;
  }
  return entry;
}

function notify(entry) {
  entry.snapshot = buildSnapshot(entry);
  for (const listener of entry.listeners) {
    try {
      listener(entry.snapshot);
    } catch {
      // listener errors should not break store fan-out
    }
  }
}

export function getDealSnapshot(dealOrId) {
  const entry = getOrCreateEntry(dealOrId);
  return entry ? entry.snapshot : null;
}

export function subscribeDealStore(dealOrId, listener) {
  const entry = getOrCreateEntry(dealOrId);
  if (!entry || typeof listener !== 'function') return () => {};
  entry.listeners.add(listener);
  return () => {
    entry.listeners.delete(listener);
  };
}

export function resetDealStore(dealId = null) {
  if (dealId) {
    const entry = stores.get(dealId);
    if (entry) {
      for (const timer of entry.timers.values()) clearTimeout(timer);
      entry.timers.clear();
      stores.delete(dealId);
    }
    return;
  }
  for (const entry of stores.values()) {
    for (const timer of entry.timers.values()) clearTimeout(timer);
    entry.timers.clear();
  }
  stores.clear();
}

export function filterOffersForRole(offers, { owner, onlyShared } = {}) {
  if (!Array.isArray(offers)) return offers;
  if (onlyShared) {
    return offers
      .filter((x) => x.is_lead && Boolean(x['share_' + onlyShared]))
      .slice(0, 1)
      .map(({ note: _n, ...rest }) => rest);
  }
  if (!owner) {
    return offers.slice(0, 1).map(({ note: _n, ...rest }) => rest);
  }
  return offers;
}

export function getLiveSellerSummary(dealOrId) {
  const entry = getOrCreateEntry(dealOrId);
  if (!entry || (!entry.dirtyByOwner && !entry.loadedOwner) || !Array.isArray(entry.offers)) return null;
  const wrap = entry.offers.find((o) => o.structure === 'wrap');
  const lead = entry.offers.find((o) => o.is_lead) || entry.offers[0];
  const baseSummary = wrap?.seller_summary || lead?.seller_summary || null;
  const cleanPrice = +(entry.base?.purchasePrice || entry.base?.ourOffer || wrap?.inputs?.note || 0);
  if (!baseSummary && !(cleanPrice > 0)) return null;
  if (entry._liveSummaryCache && entry._liveSummaryCache.baseSummary === baseSummary && entry._liveSummaryCache.cleanPrice === cleanPrice) {
    return entry._liveSummaryCache.value;
  }
  const value = !baseSummary
    ? { cleanBuyoutPrice: cleanPrice }
    : (cleanPrice > 0 && baseSummary.cleanBuyoutPrice !== cleanPrice ? { ...baseSummary, cleanBuyoutPrice: cleanPrice } : baseSummary);
  entry._liveSummaryCache = { baseSummary, cleanPrice, value };
  return value;
}

export function getLiveLeadGuide(dealOrId) {
  const entry = getOrCreateEntry(dealOrId);
  if (!entry || !entry.dirtyByOwner || !Array.isArray(entry.offers)) return null;
  const wrap = entry.offers.find((o) => o.structure === 'wrap' && o.seller_summary?.guide);
  const withGuide = wrap || entry.offers.find((o) => o.seller_summary?.guide);
  return withGuide?.seller_summary?.guide || null;
}

export function scheduleDealPersist(dealOrId, key, fn, { delayMs = 600 } = {}) {
  const entry = getOrCreateEntry(dealOrId);
  if (!entry) return null;
  const prevTimer = entry.timers.get(key);
  if (prevTimer) clearTimeout(prevTimer);
  const prevState = entry.writes.get(key);
  const seq = (prevState?.seq || 0) + 1;
  entry.revision += 1;
  entry.writes.set(key, { status: 'pending', seq, revision: entry.revision, retryFn: fn, error: null });
  deriveSaveState(entry);
  notify(entry);

  const run = async () => {
    entry.timers.delete(key);
    const cur = entry.writes.get(key);
    if (!cur || cur.seq !== seq) return null;
    entry.writes.set(key, { ...cur, status: 'saving', error: null });
    deriveSaveState(entry);
    notify(entry);
    try {
      const res = await fn();
      const error = res?.error || null;
      const latest = entry.writes.get(key);
      if (latest && latest.seq === seq) {
        entry.writes.set(key, {
          ...latest,
          status: error ? 'failed' : 'saved',
          error: error ? (error.message || 'Save failed') : null,
        });
        deriveSaveState(entry);
        if (entry.failedWrites.length === 0 && !Array.from(entry.writes.values()).some((w) => w.status === 'pending' || w.status === 'saving')) {
          entry.providerConflict = false;
          if (typeof BroadcastChannel === 'function') {
            try {
              const bc = new BroadcastChannel(`oilgate-deal-sync-${entry.dealId}`);
              bc.postMessage({ revision: entry.revision });
              bc.close();
            } catch {}
          }
        }
        notify(entry);
      }
      return error;
    } catch (err) {
      const latest = entry.writes.get(key);
      if (latest && latest.seq === seq) {
        entry.writes.set(key, {
          ...latest,
          status: 'failed',
          error: err?.message || 'Save failed',
        });
        deriveSaveState(entry);
        notify(entry);
      }
      return err instanceof Error ? err : new Error('Save failed');
    }
  };
  if (delayMs <= 0) return run();
  entry.timers.set(key, setTimeout(run, delayMs));
  return null;
}

export async function retryFailedSaves(dealOrId) {
  const entry = getOrCreateEntry(dealOrId);
  if (!entry) return true;
  const toRetry = Array.from(entry.writes.entries()).filter(([, w]) => w.status === 'failed' && typeof w.retryFn === 'function');
  if (toRetry.length === 0) return true;
  const results = await Promise.all(toRetry.map(([key, w]) => scheduleDealPersist(entry.dealId, key, w.retryFn, { delayMs: 0 })));
  return results.every((err) => !err);
}

export function invalidateDealStore(dealOrId) {
  const entry = getOrCreateEntry(dealOrId);
  if (!entry) return;
  entry.dirtyByOwner = false;
  entry.providerConflict = false;
  entry.loaded = false;
  entry.loadedOwner = false;
  notify(entry);
}

function mergeBaseWithPlan(baseIn, plan, lib, dealOrSlug = null) {
  const next = { ...(baseIn || {}), ...resolveBaseUnits(baseIn, dealOrSlug) };
  if (plan) {
    const budget = lib ? lib.overallRepairBudget(plan) : 0;
    if (budget > 0) next.rehab = budget;
    if (plan.contingency !== undefined && next.contingency === undefined) next.contingency = plan.contingency;
    if (next.holdMonths === undefined && plan.refiMonth !== undefined) next.holdMonths = plan.refiMonth;
    if (next.bridgeTermMonths === undefined && next.holdMonths !== undefined) next.bridgeTermMonths = next.holdMonths;
    const opex = pickCanonicalObj(next.opex, plan.opex);
    const laundry = pickCanonicalObj(next.laundry, plan.laundry, opex?.laundry);
    if (opex && !next.opex) next.opex = opex;
    if (laundry && !next.laundry) next.laundry = laundry;
  }
  delete next.upside;
  if (next.opex && 'upside' in next.opex) {
    const clean = { ...next.opex };
    delete clean.upside;
    next.opex = clean;
  }
  return next;
}

function recomputeOffersSummaries(entry, lib, { persist = false, client = supabase, delayMs = 600 } = {}) {
  if (!lib || !entry.plan || !Array.isArray(entry.offers) || entry.offers.length === 0) return;
  const updates = [];
  entry.offers = entry.offers.map((o) => {
    const summary = lib.offerSellerSummary(o, entry.base, entry.plan, entry.comps, false, entry.slug);
    if (!summary) return o;
    updates.push([o.id, summary]);
    return { ...o, seller_summary: summary };
  });
  if (persist && client && updates.length > 0) {
    for (const [id, summary] of updates) {
      if (!id) continue;
      scheduleDealPersist(
        entry.dealId,
        `summary:${id}`,
        () => client.from('commercial_offers').update({ seller_summary: summary, updated_at: new Date().toISOString() }).eq('id', id),
        { delayMs },
      );
    }
  }
}

export async function loadDealStore(deal, { owner = false, onlyShared = undefined, client = supabase, force = false } = {}) {
  const entry = getOrCreateEntry(deal);
  if (!entry) return null;

  // If the owner already edited numbers in this session, keep live in-memory values for "See as" previews.
  if (!force && entry.dirtyByOwner && !owner) {
    return entry.snapshot;
  }
  if (!force && entry.loadingPromise && (!owner || entry.loadedOwner)) {
    return entry.loadingPromise;
  }

  const run = (async () => {
    const offersQuery = (owner || onlyShared)
      ? client.from('commercial_offers').select('*').eq('deal_id', deal.id).order('sort')
      : client.rpc('commercial_get_lead_offer', { p_deal: deal.id });

    const planPromise = owner && loadPlanLib && deal?.slug
      ? getPlanLib().then(async (lib) => (lib ? { lib, plan: await lib.fetchPlan(client, deal.slug) } : { lib: null, plan: null }))
      : Promise.resolve({ lib: cachedPlanLib, plan: null });

    // The seller's own loan details are the source of truth for his loan (balance, payment, rate, lender, due date).
    const sellerLoanPromise = owner
      ? Promise.resolve(client.from('commercial_seller_loans').select('details').eq('deal_id', deal.id).maybeSingle()).catch(() => null)
      : Promise.resolve(null);

    // Value by comps uses the owner's chosen comps (their picks); every comp counts until they pick.
    const compsPromise = owner
      ? Promise.all([
          client.from('commercial_comps').select('id,units,sale_price').eq('deal_id', deal.id),
          client.from('commercial_comp_picks').select('comp_id,picker_role').eq('deal_id', deal.id),
        ]).then(([c, p]) => (Array.isArray(c?.data) ? { data: pickChosenComps(c.data, p?.data) } : c))
      : Promise.resolve({ data: [] });

    const [offersRes, modelRes, planRes, compsRes, sellerLoanRes] = await Promise.all([
      offersQuery,
      client.from('commercial_models').select('base').eq('deal_id', deal.id).maybeSingle(),
      planPromise,
      compsPromise,
      sellerLoanPromise,
    ]);

    if (entry.dirtyByOwner && !owner) {
      entry.loadingPromise = null;
      return entry.snapshot;
    }

    const lib = planRes?.lib || cachedPlanLib;
    const rawPlan = planRes?.plan || entry.plan;
    const loanDetails = sellerLoanRes?.data?.details;
    const loadedPlan = rawPlan && lib?.applySellerLoan && loanDetails ? lib.applySellerLoan(rawPlan, loanDetails) : rawPlan;
    if (owner && lib?.persistPlan && rawPlan && loadedPlan !== rawPlan && deal?.slug
      && JSON.stringify(lib.normalizePlan ? lib.normalizePlan(loadedPlan) : loadedPlan) !== JSON.stringify(lib.normalizePlan ? lib.normalizePlan(rawPlan) : rawPlan)) {
      Promise.resolve(lib.persistPlan(client, deal.slug, loadedPlan)).catch(() => {});
    }
    const rawOffers = offersRes?.data || [];
    const nextOffers = Array.isArray(rawOffers) ? rawOffers : [];
    const loadedComps = Array.isArray(compsRes?.data) ? compsRes.data : entry.comps;
    const loadedBase = mergeBaseWithPlan(modelRes?.data?.base || {}, loadedPlan, lib, deal);

    const nextOriginal = {
      list: filterOffersForRole(nextOffers, { owner, onlyShared }),
      base: loadedBase,
      plan: loadedPlan,
    };
    const remoteChanged = Boolean(
      entry.original
      && (JSON.stringify(entry.original.base) !== JSON.stringify(nextOriginal.base)
        || JSON.stringify(entry.original.list) !== JSON.stringify(nextOriginal.list)
        || JSON.stringify(entry.original.plan) !== JSON.stringify(nextOriginal.plan)),
    );
    if (remoteChanged) entry.providerRevision += 1;

    if (owner && entry.dirtyByOwner && !force) {
      if (remoteChanged) {
        entry.providerConflict = true;
        entry.original = nextOriginal;
      }
      entry.loadingPromise = null;
      notify(entry);
      return entry.snapshot;
    }

    entry.offers = nextOffers;
    entry.base = loadedBase;
    if (loadedPlan) entry.plan = loadedPlan;
    entry.comps = loadedComps;
    entry.loaded = true;
    entry.loadedOwner = Boolean(owner || entry.loadedOwner);
    entry.providerConflict = false;
    entry.error = offersRes?.error || modelRes?.error ? 'Some numbers could not load. Refresh to try again.' : '';

    if (owner && lib && loadedPlan && entry.offers.length > 0) {
      const wrap = entry.offers.find((x) => x.structure === 'wrap');
      const lead = entry.offers.find((x) => x.is_lead);
      const targets = [wrap, lead && (!wrap || lead.id !== wrap.id) ? lead : null].filter(Boolean);
      for (const target of targets) {
        const forceRebuild = target.structure === 'wrap' && (!Array.isArray(target.seller_summary?.terms) || !target.seller_summary.terms.length || !Array.isArray(target.seller_summary?.sellerTable) || !target.seller_summary.sellerTable.length);
        const nextSummary = lib.offerSellerSummary(target, entry.base, loadedPlan, entry.comps, forceRebuild, deal);
        if (nextSummary && JSON.stringify(nextSummary) !== JSON.stringify(target.seller_summary)) {
          entry.offers = entry.offers.map((x) => (x.id === target.id ? { ...x, seller_summary: nextSummary } : x));
          // Supabase queries only run once awaited/then'd; a bare `void` never sent this save.
          Promise.resolve(client.from('commercial_offers').update({ seller_summary: nextSummary, updated_at: new Date().toISOString() }).eq('id', target.id)).catch(() => {});
        }
      }
    }

    entry.original = nextOriginal;
    entry.loadingPromise = null;
    notify(entry);
    return entry.snapshot;
  })();

  entry.loadingPromise = run;
  return run;
}

function applyDealBase(deal, nextBaseIn, { owner = true, persist = true, client = supabase, delayMs = 600 } = {}) {
  const entry = getOrCreateEntry(deal);
  if (!entry) return { snapshot: null, persistPromise: null };
  const prevBase = entry.base || {};
  const resolved = typeof nextBaseIn === 'function' ? nextBaseIn(prevBase) : nextBaseIn;
  const nextBase = { ...(resolved || {}), ...resolveBaseUnits(resolved, deal || entry.slug) };

  let syncedPurchase = null;
  if (nextBase.ourOffer !== prevBase.ourOffer && Number.isFinite(+nextBase.ourOffer) && +nextBase.ourOffer > 0) {
    syncedPurchase = +nextBase.ourOffer;
    nextBase.purchasePrice = syncedPurchase;
  } else if (nextBase.purchasePrice !== prevBase.purchasePrice && Number.isFinite(+nextBase.purchasePrice) && +nextBase.purchasePrice > 0) {
    syncedPurchase = +nextBase.purchasePrice;
    nextBase.ourOffer = syncedPurchase;
  }
  entry.base = nextBase;

  let planChanged = false;
  if (syncedPurchase !== null && entry.plan && entry.plan.sellerLoanSource !== 'seller' && entry.plan.sellerLoanSource !== 'owner' && entry.plan.sellerLoanBalance !== syncedPurchase) {
    entry.plan = { ...entry.plan, sellerLoanBalance: syncedPurchase };
    planChanged = true;
  }
  const bridgeChanged = ['bridgeRate', 'bridgePointsPct', 'bridgeProcessing', 'bridgeClosing', 'bridgeDeferredMonths', 'bridgeDrawFee', 'bridgeLtcPct'].some((k) => nextBase[k] !== prevBase[k]);
  if ((syncedPurchase !== null || bridgeChanged) && Array.isArray(entry.offers) && entry.offers.length > 0) {
    const offerInputUpdates = [];
    const pSync = syncedPurchase ?? (Number.isFinite(+nextBase.purchasePrice) && +nextBase.purchasePrice > 0 ? +nextBase.purchasePrice : null);
    entry.offers = entry.offers.map((o) => {
      const curInputs = o.inputs && typeof o.inputs === 'object' ? o.inputs : {};
      let nextInputs = { ...curInputs };
      if (o.structure === 'wrap') {
        if (pSync !== null) nextInputs = { ...nextInputs, note: pSync, price: pSync };
      } else {
        if (pSync !== null) nextInputs.price = pSync;
        if (Number.isFinite(+nextBase.bridgeRate)) nextInputs.rate = +nextBase.bridgeRate;
        if (Number.isFinite(+nextBase.bridgePointsPct)) nextInputs.pointsPct = +nextBase.bridgePointsPct;
        if (Number.isFinite(+nextBase.bridgeProcessing)) nextInputs.processing = +nextBase.bridgeProcessing;
        if (Number.isFinite(+nextBase.bridgeClosing)) nextInputs.closing = +nextBase.bridgeClosing;
        if (Number.isFinite(+nextBase.bridgeDeferredMonths)) nextInputs.deferredMonths = +nextBase.bridgeDeferredMonths;
        if (Number.isFinite(+nextBase.bridgeDrawFee)) nextInputs.drawFee = +nextBase.bridgeDrawFee;
        if (Number.isFinite(+nextBase.bridgeLtcPct)) nextInputs.ltcPct = +nextBase.bridgeLtcPct;
      }
      if (JSON.stringify(nextInputs) !== JSON.stringify(curInputs)) offerInputUpdates.push([o.id, nextInputs]);
      return { ...o, inputs: nextInputs };
    });
    if (owner && persist && client) {
      for (const [oid, nextInputs] of offerInputUpdates) {
        if (!oid) continue;
        scheduleDealPersist(
          entry.dealId,
          `offerInputs:${oid}`,
          () => client.from('commercial_offers').update({ inputs: nextInputs, updated_at: new Date().toISOString() }).eq('id', oid),
          { delayMs },
        );
      }
    }
  }
  if (Number.isFinite(+nextBase.holdMonths) && +nextBase.holdMonths >= 1) {
    const hm = Math.round(+nextBase.holdMonths);
    nextBase.holdMonths = hm;
    if (nextBase.bridgeTermMonths !== hm) {
      nextBase.bridgeTermMonths = hm;
      entry.base = nextBase;
    }
  }
  if (entry.plan) {
    const nextPlan = { ...entry.plan };
    if (nextBase.holdMonths !== undefined && nextBase.holdMonths !== entry.plan.refiMonth) {
      nextPlan.refiMonth = nextBase.holdMonths;
      nextPlan.bridgeTermMonths = nextBase.holdMonths;
      planChanged = true;
    }
    if (nextBase.opex && JSON.stringify(nextBase.opex) !== JSON.stringify(entry.plan.opex)) {
      nextPlan.opex = nextBase.opex;
      planChanged = true;
    }
    if (nextBase.laundry && JSON.stringify(nextBase.laundry) !== JSON.stringify(entry.plan.laundry)) {
      nextPlan.laundry = nextBase.laundry;
      planChanged = true;
    }
    if (planChanged) {
      entry.plan = cachedPlanLib ? cachedPlanLib.normalizePlan(nextPlan) : nextPlan;
      if (cachedPlanLib) {
        const total = cachedPlanLib.overallRepairBudget(entry.plan);
        if (total > 0) entry.base = { ...entry.base, rehab: total };
      }
    }
  }

  let persistPromise = null;
  if (owner) {
    entry.dirtyByOwner = true;
    entry.loaded = true;
    entry.loadedOwner = true;
    if (cachedPlanLib && entry.plan) {
      recomputeOffersSummaries(entry, cachedPlanLib, { persist, client, delayMs });
    } else if (loadPlanLib) {
      getPlanLib().then((lib) => {
        if (!lib || !entry.plan) return;
        recomputeOffersSummaries(entry, lib, { persist, client, delayMs });
        notify(entry);
      });
    }
    if (persist && client) {
      persistPromise = scheduleDealPersist(
        entry.dealId,
        'base',
        () => client.from('commercial_models').upsert({ deal_id: entry.dealId, base: entry.base, updated_at: new Date().toISOString() }),
        { delayMs },
      );
      if (planChanged && entry.slug && cachedPlanLib?.persistPlan) {
        const savedPlan = entry.plan;
        const savePlanFn = cachedPlanLib.persistPlan;
        scheduleDealPersist(
          entry.dealId,
          'plan',
          () => savePlanFn(client, entry.slug, savedPlan),
          { delayMs },
        );
      }
    }
  }

  notify(entry);
  return { snapshot: entry.snapshot, persistPromise };
}

export function updateDealBase(deal, nextBaseIn, opts = {}) {
  return applyDealBase(deal, nextBaseIn, opts).snapshot;
}

export async function saveDealBaseNow(deal, nextBaseIn, { owner = true, client = supabase } = {}) {
  const { persistPromise } = applyDealBase(deal, nextBaseIn, { owner, persist: true, client, delayMs: 0 });
  return persistPromise ? await persistPromise : null;
}

export function updatePlanState(deal, nextPlanIn, { owner = true, persist = true, client = supabase, delayMs = 600 } = {}) {
  const entry = getOrCreateEntry(deal);
  if (!entry) return null;
  const resolved = typeof nextPlanIn === 'function' ? nextPlanIn(entry.plan || {}) : nextPlanIn;
  const normalized = cachedPlanLib ? cachedPlanLib.normalizePlan(resolved) : resolved;
  entry.plan = normalized;

  if (cachedPlanLib) {
    const budget = cachedPlanLib.overallRepairBudget(normalized);
    entry.base = {
      ...entry.base,
      ...resolveBaseUnits(entry.base, deal || entry.slug),
      ...(normalized.refiMonth ? { holdMonths: normalized.refiMonth, bridgeTermMonths: normalized.refiMonth } : {}),
      ...(budget > 0 ? { rehab: budget } : {}),
      ...(normalized.opex ? { opex: normalized.opex } : {}),
      ...(normalized.laundry ? { laundry: normalized.laundry } : {}),
    };
  }

  if (owner) {
    entry.dirtyByOwner = true;
    entry.loaded = true;
    entry.loadedOwner = true;
    if (cachedPlanLib) {
      recomputeOffersSummaries(entry, cachedPlanLib, { persist, client, delayMs });
    } else if (loadPlanLib) {
      getPlanLib().then((lib) => {
        if (!lib) return;
        const budget = lib.overallRepairBudget(entry.plan);
        entry.base = { ...entry.base, ...(budget > 0 ? { rehab: budget } : {}) };
        recomputeOffersSummaries(entry, lib, { persist, client, delayMs });
        notify(entry);
      });
    }
    if (persist && client && entry.slug && cachedPlanLib?.persistPlan) {
      const savePlanFn = cachedPlanLib.persistPlan;
      const savedPlan = entry.plan;
      scheduleDealPersist(
        entry.dealId,
        'plan',
        () => savePlanFn(client, entry.slug, savedPlan),
        { delayMs },
      );
      scheduleDealPersist(
        entry.dealId,
        'base',
        () => client.from('commercial_models').upsert({ deal_id: entry.dealId, base: entry.base, updated_at: new Date().toISOString() }),
        { delayMs },
      );
    } else if (persist && client) {
      if (entry.slug && loadPlanLib) {
        getPlanLib().then((lib) => {
          if (!lib?.persistPlan) return;
          scheduleDealPersist(entry.dealId, 'plan', () => lib.persistPlan(client, entry.slug, entry.plan), { delayMs });
        });
      }
      scheduleDealPersist(
        entry.dealId,
        'base',
        () => client.from('commercial_models').upsert({ deal_id: entry.dealId, base: entry.base, updated_at: new Date().toISOString() }),
        { delayMs },
      );
    }
  }

  notify(entry);
  return entry.snapshot;
}

export function updateDealOffer(deal, offerId, patch, { owner = true, persist = true, client = supabase, delayMs = 600 } = {}) {
  const entry = getOrCreateEntry(deal);
  if (!entry || !Array.isArray(entry.offers)) return null;
  const existing = entry.offers.find((o) => o.id === offerId);
  if (!existing) return entry.snapshot;
  const nextPatch = { ...patch };
  if (owner && patch?.inputs && typeof patch.inputs === 'object') {
    const candidatePrice = existing.structure === 'wrap'
      ? +patch.inputs.note
      : +patch.inputs.price;
    if (Number.isFinite(candidatePrice) && candidatePrice > 0 && candidatePrice !== +(entry.base?.purchasePrice || 0)) {
      entry.base = { ...entry.base, purchasePrice: candidatePrice, ourOffer: candidatePrice };
      if (entry.plan && entry.plan.sellerLoanSource !== 'seller' && entry.plan.sellerLoanSource !== 'owner') entry.plan = { ...entry.plan, sellerLoanBalance: candidatePrice };
      if (persist && client) {
        scheduleDealPersist(
          entry.dealId,
          'base',
          () => client.from('commercial_models').upsert({ deal_id: entry.dealId, base: entry.base, updated_at: new Date().toISOString() }),
          { delayMs },
        );
      }
    }
  }
  if (owner && 'inputs' in patch && !('seller_summary' in patch) && cachedPlanLib && entry.plan) {
    const summary = cachedPlanLib.offerSellerSummary({ ...existing, inputs: patch.inputs }, entry.base, entry.plan, entry.comps, false, deal || entry.slug);
    if (summary) nextPatch.seller_summary = summary;
  }
  entry.offers = entry.offers.map((o) => (o.id === offerId ? { ...o, ...nextPatch } : o));
  if (owner) {
    entry.dirtyByOwner = true;
    if (owner && 'inputs' in patch && !('seller_summary' in patch) && !cachedPlanLib && loadPlanLib) {
      getPlanLib().then((lib) => {
        if (!lib || !entry.plan) return;
        const fresh = entry.offers.find((o) => o.id === offerId);
        if (!fresh) return;
        const summary = lib.offerSellerSummary(fresh, entry.base, entry.plan, entry.comps, false, deal || entry.slug);
        if (!summary) return;
        entry.offers = entry.offers.map((o) => (o.id === offerId ? { ...o, seller_summary: summary } : o));
        notify(entry);
        if (persist && client && offerId) {
          scheduleDealPersist(
            entry.dealId,
            offerId,
            () => client.from('commercial_offers').update({ ...nextPatch, seller_summary: summary, updated_at: new Date().toISOString() }).eq('id', offerId),
            { delayMs },
          );
        }
      });
    } else if (persist && client && offerId) {
      scheduleDealPersist(
        entry.dealId,
        offerId,
        () => client.from('commercial_offers').update({ ...nextPatch, updated_at: new Date().toISOString() }).eq('id', offerId),
        { delayMs },
      );
    }
  }
  notify(entry);
  return entry.snapshot;
}

export function setDealOffers(deal, nextOffersOrFn) {
  const entry = getOrCreateEntry(deal);
  if (!entry) return null;
  entry.offers = typeof nextOffersOrFn === 'function' ? nextOffersOrFn(entry.offers) : nextOffersOrFn;
  entry.loaded = true;
  notify(entry);
  return entry.snapshot;
}
