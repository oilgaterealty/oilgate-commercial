import { useEffect, useId, useState } from 'react';
import { Card, CardTitle } from './Shell.jsx';
import { useDealModel } from '../lib/useDealModel.js';
import { supabase } from '../lib/supabase.js';
import { buildProformaSheetData } from '../lib/proformaSheet.js';
import { buildProformaTables } from '../lib/proformaTables.js';

const GOOGLE_SHEET_BASE_RE = /^https:\/\/docs\.google\.com\/spreadsheets\/d\/[A-Za-z0-9_-]{10,}/;

export function resolveSheetBaseUrl(rawUrl) {
  const match = String(rawUrl || '').trim().match(GOOGLE_SHEET_BASE_RE);
  return match ? match[0] : '';
}


function SheetTable({ title, columns = ['Amount'], rows }) {
  return (
    <section className="min-w-0 overflow-hidden rounded-xl border border-line bg-white">
      <h3 className="bg-ink px-4 py-3 text-base font-semibold text-white">{title}</h3>
      <table className="w-full table-fixed text-sm">
        <caption className="sr-only">{title}</caption>
        <colgroup><col style={{ width: columns.length === 1 ? '62%' : '44%' }} />{columns.map((c) => <col key={c} />)}</colgroup>
        <thead className="bg-paper text-xs text-ink-soft"><tr><th scope="col" className="px-3 py-2 text-left font-medium">Line item</th>{columns.map((c) => <th key={c} scope="col" className="px-3 py-2 text-right font-medium">{c}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => (
          <tr key={`${r.label}-${i}`} className={`border-t border-line ${r.total ? 'bg-paper font-semibold' : i % 2 ? 'bg-paper/40' : ''}`}>
            <th scope="row" className="break-words px-3 py-3 text-left font-[inherit] leading-snug text-ink">{r.label}</th>
            {r.values.map((v, j) => <td key={j} className="break-words px-3 py-3 text-right align-top tabular-nums text-ink">{v}</td>)}
          </tr>
        ))}</tbody>
      </table>
    </section>
  );
}

export function NativeProformaSheet({ deal = null, dealSlug = null, base, plan, offer, bridgeOffer, guide, comps, role = 'owner', sheetUrl = '' }) {
  const dealRef = deal || dealSlug;
  const sheetBase = resolveSheetBaseUrl(
    sheetUrl || deal?.proforma_sheet_url || deal?.sheet_url || deal?.sheetUrl || base?.proformaSheetUrl || base?.sheetUrl || '',
  );
  const showSellerTab = role === 'owner';
  const tabs = showSellerTab ? [['1a', 'Plan 1A'], ['1b', 'Plan 1B'], ['comps', 'Rent Comps']] : [['1a', 'Plan 1A'], ['comps', 'Rent Comps']];
  const [rawTab, setTab] = useState('1a');
  const tab = !showSellerTab && rawTab === '1b' ? '1a' : rawTab;
  const id = useId();
  const data = buildProformaSheetData({ deal: dealRef, base, plan, offer, bridgeOffer, guide, comps, role });
  const view = buildProformaTables(data, tab, base, dealRef);
  return (
    <div className="min-w-0 space-y-4" data-native-proforma>
      <Card>
        <CardTitle>Proforma sheet</CardTitle>
        <p className="mt-2 max-w-prose text-sm leading-relaxed text-ink-soft">
          {sheetBase
            ? 'Live numbers from this deal — view-only. Open in Google Sheets to make your own editable copy.'
            : 'Live numbers from this deal — view-only.'}
        </p>
        {sheetBase && (
          <div className="mt-4 flex flex-wrap gap-2">
            <a href={`${sheetBase}/edit?usp=sharing`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-ink px-4 py-2 text-sm font-medium text-white hover:bg-ink-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink">Open in Google Sheets</a>
            <a href={`${sheetBase}/copy`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-ink px-4 py-2 text-sm font-medium text-ink hover:bg-paper focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink">Make a copy</a>
          </div>
        )}
      </Card>
      <div role="tablist" aria-label="Proforma worksheets" className={`grid ${tabs.length === 3 ? 'grid-cols-3' : 'grid-cols-2'} gap-2`}>
        {tabs.map(([key, label]) => (
          <button key={key} id={`${id}-${key}`} type="button" role="tab" aria-selected={tab === key} aria-controls={`${id}-panel`} tabIndex={tab === key ? 0 : -1}
            onClick={() => setTab(key)} onKeyDown={(e) => {
              const keys = tabs.map(([k]) => k);
              const next = e.key === 'Home' ? 0 : e.key === 'End' ? keys.length - 1 : e.key === 'ArrowRight' ? (keys.indexOf(tab) + 1) % keys.length : e.key === 'ArrowLeft' ? (keys.indexOf(tab) + keys.length - 1) % keys.length : null;
              if (next !== null) { e.preventDefault(); setTab(keys[next]); document.getElementById(`${id}-${keys[next]}`)?.focus(); }
            }} className={`min-h-[44px] rounded-full border px-2 py-2 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink ${tab === key ? 'border-ink bg-ink text-white' : 'border-line bg-white text-ink hover:bg-paper'}`}><span className="capitalize">{label}</span></button>
        ))}
      </div>
      <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-${tab}`} tabIndex={0} className="min-w-0 space-y-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink">
        <div><h2 className="font-display text-xl font-semibold text-ink">{view.title}</h2><p className="mt-1 text-sm text-ink-soft">{view.intro}</p></div>
        {!data.calc && tab !== 'comps' && <p role="status" className="rounded-xl border border-line bg-white p-4 text-sm">The itemized operating model has not been shared. Open the deal’s operating numbers to review the available assumptions.</p>}
        {view.tables.map((t) => <SheetTable key={t.title} title={t.title} columns={t.columns} rows={t.rows} />)}
        <p className="text-sm leading-relaxed text-ink-soft">{view.note}{sheetBase && tab !== 'comps' ? ' The Google Sheet copy rewrites itself from these same numbers whenever one of them changes.' : ''}</p>
      </div>
    </div>
  );
}

export default function ProformaSheetView({ deal, role, preview = false, base: activeBase, guide: activeGuide }) {
  const model = useDealModel(deal, { owner: role === 'owner', onlyShared: preview ? role : undefined });
  const [sharedGuide, setSharedGuide] = useState(null);
  const [settingsSheetUrl, setSettingsSheetUrl] = useState('');
  const effectiveBase = activeBase || model.base;
  const directSheetUrl = resolveSheetBaseUrl(
    deal?.proforma_sheet_url || deal?.sheet_url || deal?.sheetUrl || effectiveBase?.proformaSheetUrl || effectiveBase?.sheetUrl || '',
  );
  useEffect(() => {
    if (!deal?.id || role === 'owner' || activeGuide) return undefined;
    let live = true;
    const load = () => supabase.rpc('commercial_get_lead_guide', { p_deal: deal.id }).then(({ data }) => {
      const raw = Array.isArray(data) ? data[0] : data;
      if (live) setSharedGuide(raw?.guide || raw || null);
    });
    load(); window.addEventListener('focus', load);
    return () => { live = false; window.removeEventListener('focus', load); };
  }, [deal?.id, role, activeGuide, model.offers]);
  useEffect(() => {
    if (!deal?.slug || directSheetUrl || typeof supabase?.from !== 'function') {
      setSettingsSheetUrl('');
      return undefined;
    }
    let live = true;
    supabase
      .from('commercial_settings')
      .select('value')
      .eq('key', `proforma_sheet_url:${deal.slug}`)
      .maybeSingle()
      .then(({ data }) => {
        if (live) setSettingsSheetUrl(resolveSheetBaseUrl(data?.value));
      })
      .catch(() => {
        if (live) setSettingsSheetUrl('');
      });
    return () => { live = false; };
  }, [deal?.slug, directSheetUrl]);
  if (!['owner', 'reviewer', 'lender'].includes(role)) return null;
  if (!Array.isArray(model.offers)) return <Card><p role="status">Loading proforma…</p></Card>;
  const wrapOffer = model.offers.find((o) => o.structure === 'wrap') || null;
  const bridgeOffer = model.offers.find((o) => o.structure !== 'wrap') || null;
  const primaryOffer = wrapOffer || bridgeOffer || model.offers[0] || null;
  const guide = activeGuide || model.liveGuide || sharedGuide || primaryOffer?.seller_summary?.guide || wrapOffer?.seller_summary?.guide;
  if (!primaryOffer) return <Card><CardTitle>Proforma sheet</CardTitle><p role="status">Plan 1A has not been shared with this role.</p></Card>;
  return <NativeProformaSheet deal={deal} base={effectiveBase} plan={model.plan} offer={wrapOffer || primaryOffer} bridgeOffer={bridgeOffer} guide={guide} comps={model.comps} role={role} sheetUrl={directSheetUrl || settingsSheetUrl} />;
}
