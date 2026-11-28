import { evaluate, money, valueSummary } from '../lib/dealmath.js';
import { useDealModel } from '../lib/useDealModel.js';
import { SITE_KIND, canAccessCityRecords } from '../lib/site.js';
import { Button, Card, CardTitle } from '../components/Shell.jsx';
import { useUploads } from '../components/Files.jsx';
import { Cover, useDealGallery } from '../components/Photos.jsx';
import { OverviewActionButtons } from '../components/OverlaySheet.jsx';
import { useSheetBadges } from '../lib/sheetBadges.js';
import { WorkBoard } from '../components/DealWorkspace.jsx';
import { SellerPulse } from '../components/Pulse.jsx';
import Activity from '../components/Activity.jsx';

const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : '');
const PREVIEWS = [['seller', 'Seller'], ['realtor', 'Realtor'], ['reviewer', 'Reviewer'], ['lender', 'Lender'], ['viewer', 'Viewer']];

function Tile({ label, children, strong }) {
  return (
    <div className={`rounded-2xl p-3 ${strong ? 'bg-ink text-white' : 'bg-paper'}`}>
      <dt className={`text-xs ${strong ? 'text-warm' : 'text-ink-soft'}`}>{label}</dt>
      <dd className="mt-1 font-display text-xl font-semibold leading-tight">{children}</dd>
    </div>
  );
}

// The two offers lead the glance: the seller's number and ours. Owner types them; everyone else reads them.
export const OFFER_TILES = [['askPrice', 'Seller’s offer'], ['ourOffer', 'Our offer']];
function CurrentOffer({ base, setBase, owner, field = 'askPrice', label = 'Seller’s offer' }) {
  const v = base[field];
  if (!owner) return <Tile label={label} strong>{v ? money(+v) : 'Not set yet'}</Tile>;
  return (
    <div className="rounded-2xl bg-ink p-3 text-white">
      <label htmlFor={`offer-${field}`} className="text-xs text-warm">{label}</label>
      <div className="relative mt-1">
        <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 font-display text-xl text-white/60">$</span>
        <input id={`offer-${field}`} type="number" inputMode="decimal" min={0} step={5000} value={v ?? ''} placeholder="Type it" onChange={(e) => setBase({ ...base, [field]: e.target.value === '' ? '' : +e.target.value })}
          className="w-full rounded-lg border border-white/20 bg-white/10 py-1 pl-6 pr-2 font-display text-xl font-semibold text-white outline-none focus:border-warm" />
      </div>
    </div>
  );
}

// Short phone-first overview for the owner.
export default function Dashboard({ deal, me, role = 'owner', preview, onJump, onOpenPanel, onOpenNumbers }) {
  const owner = role === 'owner' && !preview;
  const root = preview ? `#/d/${deal.slug}/view/${role}` : `#/d/${deal.slug}`;
  const [rows] = useUploads(deal);
  const gallery = useDealGallery(deal, role, preview, { externalRows: rows });
  const docs = (rows || []).filter((r) => r.kind === 'document');
  const { docBadge, msgBadge } = useSheetBadges({ deal, me, role, preview, docs });
  const model = useDealModel(deal, { owner, onlyShared: role === 'owner' ? undefined : role });
  const { offers, base, setBase, plan } = model;
  const effectiveBase = {
    ...base,
    ...(base?.contingency === undefined && plan?.contingency !== undefined ? { contingency: plan.contingency } : {}),
    ...(plan?.opex && !base?.opex ? { opex: plan.opex } : {}),
    ...(plan?.laundry && !base?.laundry ? { laundry: plan.laundry } : {}),
    ...(plan?.upside && !base?.upside ? { upside: plan.upside } : {}),
  };
  const evals = (offers || []).map((x) => ({ x, e: evaluate(x.structure, x.inputs, effectiveBase) }));
  const best = evals.reduce((a, b) => (!a || b.e.keepMonthly > a.e.keepMonthly ? b : a), null);
  const o = evaluate('cash', {}, effectiveBase).operating;
  const shownValue = Boolean(effectiveBase?.opex)
    ? (valueSummary({ base: { ...o.b, ...effectiveBase }, noi: o.noi, units: o.b.units }).income ?? o.b.value)
    : o.b.value;
  const ready = offers !== null;
  const openPanel = (kind) => (onOpenPanel ? onOpenPanel(kind) : onJump?.(kind, root));
  const openNumbers = () => (onOpenNumbers ? onOpenNumbers() : openPanel('numbers'));

  return (
    <div className="space-y-4">
      {model.error && <p role="alert" className="text-sm text-red-700">{model.error}</p>}
      {gallery.items.length > 0 && (
        <Cover items={gallery.items} compact onOpenUnitGallery={() => openPanel('photos')} />
      )}
      <div className="flex flex-wrap items-center gap-2">
        <OverviewActionButtons
          showDocuments
          showMessages
          showCityRecords={canAccessCityRecords(SITE_KIND, role, preview)}
          showComps
          docCount={docBadge}
          msgCount={msgBadge}
          onOpenDocuments={() => openPanel('documents')}
          onOpenMessages={() => openPanel('messages')}
          onOpenCityRecords={() => openPanel('city-records')}
          onOpenComps={() => openPanel('comps')}
        />
        {owner && (
          <Button type="button" kind="primary" data-open-numbers="true" onClick={openNumbers}>
            Numbers
          </Button>
        )}
      </div>
      {owner && (
        <div className="flex flex-wrap items-center gap-1.5 text-sm">
          <span className="mr-1 text-ink-soft">See as</span>
          {PREVIEWS.map(([k, l]) => <a key={k} href={`#/d/${deal.slug}/view/${k}`} className="inline-flex min-h-[40px] shrink-0 items-center whitespace-nowrap rounded-full border border-line bg-white px-3 py-1 hover:border-ink">{l}</a>)}
        </div>
      )}
      <Card>
        <CardTitle aside={<a className="inline-flex min-h-[40px] items-center text-sm underline" href={`${root}/offers`} onClick={onJump ? (e) => { e.preventDefault(); onJump('offers', root); } : undefined}>Compare the offers</a>}>Deal at a glance</CardTitle>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {OFFER_TILES.map(([f, l]) => <CurrentOffer key={f} field={f} label={l} base={base} setBase={setBase} owner={owner} />)}
          <Tile label="Best cash flow" strong>{ready ? (best ? `${money(best.e.keepMonthly)}/mo` : 'No offers yet') : '…'}</Tile>
          <Tile label="Value after repairs">{money(shownValue)}</Tile>
          <Tile label="Repair budget">{money(o.b.rehab)}</Tile>
          <Tile label="Units">{o.b.units}</Tile>
          <Tile label="Status">{cap(deal.status)}</Tile>
        </dl>
        {owner && model.saved && model.saved !== 'Saved' && (
          <div role="status" className="mt-2 flex flex-wrap items-center gap-2 text-sm text-ink">
            <span>{model.saved}</span>
            {model.failedWrites?.length > 0 && (
              <button type="button" onClick={() => model.retryFailed?.()} className="rounded-lg border border-ink px-2.5 py-1 text-xs font-medium text-ink hover:bg-warm-soft">
                Retry
              </button>
            )}
          </div>
        )}
        {owner && model.providerConflict && (
          <div role="status" className="mt-2 flex flex-wrap items-center gap-2 text-sm text-amber-800">
            <span>Remote update arrived while editing.</span>
            <button type="button" onClick={() => model.refresh?.()} className="rounded-lg border border-amber-800 px-2.5 py-1 text-xs font-medium text-amber-800 hover:bg-warm-soft">
              Reload remote
            </button>
          </div>
        )}
      </Card>
      <SellerPulse deal={deal} />
      <WorkBoard deal={deal} me={me} role={role} preview={preview} compactLimit={3} />
      <Activity deal={deal} title="Latest" compactLimit={3} onSeeAll={() => openPanel('activity')} />
    </div>
  );
}
