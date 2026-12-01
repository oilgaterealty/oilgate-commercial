import { evaluate, money, valueSummary } from '../lib/dealmath.js';
import { buildDealSnapshot } from '../lib/dealSnapshot.js';
import { GLOSSARY, abbrLines } from '../lib/glossary.js';
import { useDealModel } from '../lib/useDealModel.js';
import { Card, OverlayTrigger } from '../components/Shell.jsx';
import { useUploads } from '../components/Files.jsx';
import { Cover, useDealGallery } from '../components/Photos.jsx';
import { WorkBoard } from '../components/DealWorkspace.jsx';
import Activity from '../components/Activity.jsx';

const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : '');
const PREVIEWS = [['seller', 'Seller'], ['realtor', 'Realtor'], ['reviewer', 'Reviewer'], ['lender', 'Lender'], ['viewer', 'Viewer']];

function Tile({ label, children, strong }) {
  return (
    <div className={`rounded-xl p-2 sm:p-2.5 ${strong ? 'bg-ink text-white' : 'bg-paper'}`}>
      <dt className={`text-[11px] leading-tight ${strong ? 'text-warm' : 'text-ink-soft'}`}>{label}</dt>
      <dd className="mt-0.5 font-display text-base font-semibold leading-tight tabular-nums sm:text-lg">{children}</dd>
    </div>
  );
}

// The two offers lead the glance: the seller's number and ours. Owner types them; everyone else reads them.
export const OFFER_TILES = [['askPrice', 'Seller’s offer'], ['ourOffer', 'Our offer']];
function CurrentOffer({ base, setBase, owner, field = 'askPrice', label = 'Seller’s offer' }) {
  const v = field === 'ourOffer' ? (base.ourOffer ?? base.purchasePrice) : base[field];
  if (!owner) return <Tile label={label} strong>{v ? money(+v) : 'Not set yet'}</Tile>;
  return (
    <div className="rounded-xl bg-ink p-2 text-white sm:p-2.5">
      <label htmlFor={`offer-${field}`} className="block text-[11px] leading-tight text-warm">{label}</label>
      <div className="relative mt-0.5">
        <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 font-display text-base text-white/60 sm:text-lg">$</span>
        <input
          id={`offer-${field}`}
          type="number"
          inputMode="decimal"
          min={0}
          step={5000}
          value={v ?? ''}
          placeholder="Type it"
          onChange={(e) => {
            const val = e.target.value === '' ? '' : +e.target.value;
            setBase({
              ...base,
              [field]: val,
              ...(field === 'ourOffer' && val !== '' && Number.isFinite(val) && val > 0 ? { purchasePrice: val } : {}),
            });
          }}
          className="w-full rounded-lg border border-white/20 bg-white/10 py-0.5 pl-5 pr-1.5 font-display text-base font-semibold text-white outline-none focus:border-warm sm:text-lg"
        />
      </div>
    </div>
  );
}

// Compact phone-first overview for the owner.
export default function Dashboard({ deal, me, role = 'owner', preview, onJump, onOpenPanel }) {
  const owner = role === 'owner' && !preview;
  const root = preview ? `#/d/${deal.slug}/view/${role}` : `#/d/${deal.slug}`;
  const [rows, loadUploads] = useUploads(deal);
  const gallery = useDealGallery(deal, role, preview, { includeVideos: true, externalRows: rows, reloadUploads: loadUploads });
  const model = useDealModel(deal, { owner, onlyShared: role === 'owner' ? undefined : role });
  const { offers, base, setBase, plan } = model;
  const effectiveBase = {
    ...base,
    ...(base?.contingency === undefined && plan?.contingency !== undefined ? { contingency: plan.contingency } : {}),
    ...(plan?.opex && !base?.opex ? { opex: plan.opex } : {}),
    ...(plan?.laundry && !base?.laundry ? { laundry: plan.laundry } : {}),
  };
  const wrapOffer = (offers || []).find((x) => x.structure === 'wrap') || offers?.[0] || null;
  const bridgeOffer = (offers || []).find((x) => x.structure !== 'wrap') || null;
  const snapshot = buildDealSnapshot({
    deal,
    base: effectiveBase,
    plan,
    offer: wrapOffer,
    bridgeOffer,
    comps: model.comps,
    role: 'owner',
  });
  const refiCash = snapshot.plan1A.metrics.refiCash;
  const cashOutOverlay = snapshot.plan1A.rows.find((r) => r.key === 'cashResult')?.overlay || [];
  const o = evaluate('cash', {}, effectiveBase).operating;
  const val = valueSummary({ base: { ...o.b, ...effectiveBase }, noi: snapshot.noiAnnual || o.noi, units: o.b.units });
  const shownValue = snapshot.arv > 0 ? snapshot.arv : (Boolean(effectiveBase?.opex) ? (val.income ?? o.b.value) : o.b.value);
  const shownNoi = snapshot.noiAnnual > 0 ? snapshot.noiAnnual : o.noi;
  const shownRepairs = (snapshot.ledger1A.plannedRepairs + snapshot.ledger1A.contingencyTotal) || o.b.rehab;
  const ready = offers !== null;
  const openPanel = (kind) => (onOpenPanel ? onOpenPanel(kind) : onJump?.(kind, root));

  return (
    <div className="space-y-2.5">
      {model.error && <p role="alert" className="text-sm text-red-700">{model.error}</p>}
      {gallery.items.length > 0 && (
        <Cover items={gallery.items} actions={owner ? gallery.shareActions : undefined} compact onOpenUnitGallery={() => openPanel('photos')} />
      )}
      {gallery.shareError && <p role="alert" className="text-sm text-red-700">{gallery.shareError}</p>}
      <Card className="!p-3 sm:!p-4">
        <div className="mb-2 flex flex-nowrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <h2 className="truncate font-display text-base font-semibold sm:text-xl">Deal at a glance</h2>
            <span className="hidden shrink-0 rounded-full bg-paper px-2 py-0.5 text-[11px] font-medium text-ink-soft sm:inline-flex">
              {o.b.units} units · {cap(deal.status)}
            </span>
          </div>
          <a
            className="inline-flex min-h-[32px] shrink-0 items-center whitespace-nowrap text-xs font-medium underline underline-offset-2 sm:text-sm"
            href={`${root}/offers`}
            onClick={onJump ? (e) => { e.preventDefault(); onJump('offers', root); } : undefined}
          >
            Compare the offers
          </a>
        </div>
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {OFFER_TILES.map(([f, l]) => <CurrentOffer key={f} field={f} label={l} base={base} setBase={setBase} owner={owner} />)}
          <Tile label="Cash out at refi" strong>
            {ready ? (
              <OverlayTrigger lines={cashOutOverlay} className="text-white">
                {refiCash >= 0 ? money(refiCash) : `Bring ${money(-refiCash)}`}
              </OverlayTrigger>
            ) : '…'}
          </Tile>
          <Tile label="Best cash flow" strong>{ready ? `${money(snapshot.plan1A.metrics.cashFlowMo)}/mo` : '…'}</Tile>
          <Tile label={<OverlayTrigger label={GLOSSARY.ARV.full} lines={abbrLines('ARV')} className="underline decoration-dotted underline-offset-2">ARV</OverlayTrigger>}>
            <OverlayTrigger lines={abbrLines('ARV', val?.incomeOverlay)}>{money(shownValue)}</OverlayTrigger>
          </Tile>
          <Tile label={<OverlayTrigger label={GLOSSARY.NOI.full} lines={abbrLines('NOI')} className="underline decoration-dotted underline-offset-2">NOI</OverlayTrigger>}>
            <OverlayTrigger lines={abbrLines('NOI')}>{money(shownNoi)}/yr</OverlayTrigger>
          </Tile>
          <Tile label="Repairs">{money(shownRepairs)}</Tile>
          <Tile label="Refinance takeout">{money(snapshot.refiLoan)}</Tile>
        </dl>
        {owner && (
          <a
            data-glance-plan-order
            href={`${root}/offers`}
            onClick={onJump ? (e) => { e.preventDefault(); onJump('offers', root); } : undefined}
            className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-paper px-2.5 py-1.5 text-xs font-medium text-ink transition hover:bg-warm-soft"
          >
            <span className="flex min-w-0 flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center rounded-full bg-ink px-2 py-0.5 text-[11px] font-semibold text-white">1A Bridge</span>
              <span className="inline-flex items-center rounded-full border border-line bg-white px-2 py-0.5 text-[11px] font-medium text-ink">1B Seller financing</span>
            </span>
            <span className="shrink-0 text-[11px] text-ink-soft">Compare →</span>
          </a>
        )}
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
      {owner && (
        <div className="flex flex-nowrap items-center gap-1 overflow-x-auto text-xs">
          <span className="mr-0.5 shrink-0 text-ink-soft">See as</span>
          {PREVIEWS.map(([k, l]) => (
            <a
              key={k}
              href={`#/d/${deal.slug}/view/${k}`}
              className="inline-flex min-h-[32px] shrink-0 items-center whitespace-nowrap rounded-full border border-line bg-white px-2 py-1 text-[11px] font-medium hover:border-ink sm:px-2.5 sm:text-xs"
            >
              {l}
            </a>
          ))}
        </div>
      )}
      <WorkBoard deal={deal} me={me} role={role} preview={preview} compactLimit={3} />
      <Activity deal={deal} title="Latest" compactLimit={3} onSeeAll={() => openPanel('activity')} />
    </div>
  );
}
