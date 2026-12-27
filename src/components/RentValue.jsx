import { useEffect, useState } from 'react';
import { Card, CardTitle, Button, OverlayTrigger } from './Shell.jsx';
import OperatingBreakdown from './OperatingBreakdown.jsx';
import { money, moneyK } from '../lib/dealmath.js';
import { defaultMarketRent, operatingBreakdownFor, rangeSummary, rangeValue, whatIfViews, whatIfGrid } from '../lib/rangeValue.js';

const midRent = (mr) => (
  typeof defaultMarketRent === 'function'
    ? defaultMarketRent(mr)
    : mr && Number.isFinite(+mr.defaultRent) && +mr.defaultRent > 0
      ? Math.round(+mr.defaultRent)
      : mr && Number.isFinite(+mr.low) && Number.isFinite(+mr.high)
        ? Math.round((+mr.low + +mr.high) / 2)
        : 0
);

export { whatIfViews, whatIfGrid } from '../lib/rangeValue.js';

export function isRentValue(rv) {
  return Boolean(rv && Array.isArray(rv.units) && rv.units.length && Array.isArray(rv.views) && Array.isArray(rv.grid));
}

const dash = '—';
const cash = (v) => (v === null || v === undefined ? dash : money(v));
const signed = (v) => (v === null || v === undefined ? dash : `${v > 0 ? '+' : v < 0 ? '−' : ''}${money(Math.abs(v))}`);
const numOrNull = (v) => (v === '' || v === null || v === undefined || !Number.isFinite(+v) ? null : Math.max(0, +v));

// Unit by unit rent, three side-by-side views and a rent × cap rate value grid. Lender, reviewer and owner only.
// Pure presentation of guide.rentValue; the owner can type rent today and market rent per unit.
// Value range (floor to value by income) and, for the lender and owner, the market rent range with a what-if slider.
// The slider is local only: it never saves and never changes anyone's numbers.
function Ranges({ data, showMarket, sourceLines, Trigger, rent, setRent }) {
  const vr = data.valueRange;
  const mr = showMarket ? data.marketRange : null;
  if (!vr && !mr) return null;
  const summary = mr && typeof rangeSummary === 'function' ? rangeSummary(mr, rent) : null;
  const v = summary ? summary.value : (mr ? rangeValue(mr, rent) : 0);
  const grossMo = summary ? summary.grossMo : (mr ? mr.units * rent : 0);
  const rentMo = summary ? summary.rentMo : (mr ? grossMo * (1 - mr.vacancyPct / 100) : 0);
  const activeCostsMo = summary ? summary.costsMo : (mr ? mr.costsMo : 0);
  const activeVacPct = summary ? summary.vacancyPct : (mr ? mr.vacancyPct : 0);
  const wifiAdd = Math.max(0, Number(data?.opex?.wifiRentAddPerUnit) || 0);
  const unitsCnt = Math.max(1, Number(mr?.units || data?.units?.length || 10));
  const opexForTenant = typeof operatingBreakdownFor === 'function' ? operatingBreakdownFor(data, rent) : null;
  const waterBBPerUnit = opexForTenant?.waterBillBackMonthly > 0 ? opexForTenant.waterBillBackMonthly / unitsCnt : 0;
  const tenantAllIn = rent + wifiAdd + waterBBPerUnit;
  const tenantAllInLine = (wifiAdd > 0 || waterBBPerUnit > 0) && rent > 0
    ? `Tenant all-in: ~${money(tenantAllIn)}/unit/mo (${money(rent)} base${wifiAdd > 0 ? ` + ${money(wifiAdd)} Wi-Fi` : ''}${waterBBPerUnit > 0 ? ` + ${money(waterBBPerUnit)} water bill-back` : ''}).`
    : null;
  const baseRentLines = summary?.rentOverlay?.length
    ? summary.rentOverlay
    : [`${mr?.units ?? 0} × ${money(rent)}/mo = ${money(grossMo)}/mo`, `Less ${activeVacPct}% vacancy: ${money(rentMo)}/mo`];
  const rentOverlayLines = tenantAllInLine ? [...baseRentLines, tenantAllInLine] : baseRentLines;
  return (
    <Card>
      <CardTitle>Value and market rent</CardTitle>
      <dl className="grid gap-2 sm:grid-cols-2">
        {vr && (
          <div className="rounded-2xl bg-paper p-3">
            <dt className="text-xs font-semibold uppercase tracking-wide text-ink-soft">Value</dt>
            <dd className="mt-1 text-lg font-semibold tabular-nums text-ink">
              <Trigger lines={vr.lowOverlay}>{money(vr.low)}</Trigger> to <Trigger lines={vr.highOverlay}>{money(vr.high)}</Trigger>
            </dd>
          </div>
        )}
        {mr && (
          <div className="rounded-2xl bg-paper p-3">
            <dt className="text-xs font-semibold uppercase tracking-wide text-ink-soft">Market rent per unit</dt>
            <dd className="mt-1 text-lg font-semibold tabular-nums text-ink">
              {sourceLines && sourceLines.length ? <Trigger lines={sourceLines}>{`${money(mr.low)} to ${money(mr.high)}`}</Trigger> : `${money(mr.low)} to ${money(mr.high)}`}
            </dd>
          </div>
        )}
      </dl>
      {mr && (
        <div className="mt-3 rounded-2xl border border-line bg-white p-3">
          <label htmlFor="market-rent-what-if" className="flex items-center justify-between text-sm font-medium">
            <span>What if rent is</span>
            <span className="tabular-nums">{money(rent)}</span>
          </label>
          <input id="market-rent-what-if" type="range" min={mr.low} max={mr.high} step={1} value={rent} onChange={(e) => setRent(+e.target.value)} className="mt-2 w-full accent-ink" />
          <div className="mt-1 flex items-center justify-between text-xs tabular-nums text-ink-soft">
            <span>{money(mr.low)}</span>
            <button type="button" onClick={() => setRent(midRent(mr))} className="underline decoration-dotted underline-offset-4 hover:text-ink">
              {money(midRent(mr))}
            </button>
            <span>{money(mr.high)}</span>
          </div>
          <dl className="mt-2 grid grid-cols-2 gap-2 text-sm tabular-nums">
            <div>
              <dt className="text-ink-soft">Rent in /mo</dt>
              <dd className="font-semibold">
                <Trigger lines={rentOverlayLines}>
                  {money(rentMo)}
                </Trigger>
              </dd>
            </div>
            <div><dt className="text-ink-soft">Value</dt><dd className={`font-semibold ${v >= mr.allIn ? 'text-good' : ''}`}><Trigger lines={[`${rentOverlayLines[0] || `${mr.units} × ${money(rent)}/mo`}, less ${activeVacPct}% vacancy`, `Less costs: ${money(activeCostsMo)}/mo`, `÷ ${mr.capRate}% cap rate`, `All in: ${money(mr.allIn)}`]}>{money(v)}</Trigger></dd></div>
          </dl>
        </div>
      )}
    </Card>
  );
}

// Views with the same numbers merge into one column, so the table never repeats itself.
export function mergeViews(views) {
  const out = [];
  for (const v of views || []) {
    const prev = out[out.length - 1];
    const same = prev && ['rented', 'rentMo', 'waterBillBackMo', 'costsMo', 'netYr', 'value', 'allIn'].every((k) => Math.round(+prev[k] || 0) === Math.round(+v[k] || 0));
    if (same) out[out.length - 1] = { ...prev, key: `${prev.key}+${v.key}`, label: `${prev.label} / ${v.label}` };
    else out.push(v);
  }
  return out;
}

export default function RentValue({ data, editable = false, onSave, Trigger = OverlayTrigger, showMarket = false, sourceLines = null, hideUnits = false, hideSlider = false, hideValueRange = false, collapseTables = false, rent: controlledRent = null, onRentChange = null, onOpenNumbers = null }) {
  const [draft, setDraft] = useState({});
  const [state, setState] = useState('');
  const [tablesOpen, setTablesOpen] = useState({ units: false, views: false, grid: false });
  const toggleTable = (k) => setTablesOpen((p) => ({ ...p, [k]: !p[k] }));
  const mr = showMarket && data?.marketRange ? data.marketRange : null;
  const [internalRent, setInternalRent] = useState(mr ? midRent(mr) : 0);
  const isControlled = controlledRent !== null && controlledRent !== undefined && typeof onRentChange === 'function';
  const rent = isControlled ? controlledRent : internalRent;
  const setRent = isControlled ? onRentChange : setInternalRent;
  useEffect(() => { setDraft({}); }, [data]);
  useEffect(() => { if (mr && !isControlled) setInternalRent(midRent(mr)); }, [mr?.low, mr?.high, mr?.defaultRent, isControlled]);
  if (!isRentValue(data)) return null;

  const val = (u, k) => (draft[u.id] && k in draft[u.id] ? draft[u.id][k] : u[k] ?? '');
  const set = (id, k, v) => setDraft((d) => ({ ...d, [id]: { ...d[id], [k]: v } }));
  const dirty = Object.keys(draft).length > 0;
  const saveFailed = state === 'Not saved. Try again.';
  const saving = state === 'Saving…';
  const canSave = (dirty || saveFailed) && !saving;
  const save = async () => {
    if (!onSave || !canSave) return;
    setState('Saving…');
    const units = data.units.map((u) => ({ id: u.id, rentToday: numOrNull(val(u, 'rentToday')), marketRent: numOrNull(val(u, 'marketRent')) }));
    const error = await onSave(units);
    setState(error ? 'Not saved. Try again.' : 'Saved.');
  };
  const input = (u, k, label) => (
    <input
      aria-label={`Unit ${u.id} ${label}`}
      type="number"
      inputMode="numeric"
      min={0}
      step={25}
      value={val(u, k)}
      onChange={(e) => set(u.id, k, e.target.value)}
      className="w-24 rounded-lg border border-line bg-white px-2 py-1.5 text-right tabular-nums focus:border-ink focus:outline-none"
    />
  );

  const useSlider = Boolean(mr);
  const views = mergeViews(useSlider ? whatIfViews(data, rent) : data.views);
  const grid = useSlider ? whatIfGrid(data, rent) : data.grid;
  const activeRent = useSlider ? rent : data.ourRent;
  const wifiAddPerUnit = Math.max(0, Number(data?.opex?.wifiRentAddPerUnit) || 0);
  const opexBreakdown = typeof operatingBreakdownFor === 'function' ? operatingBreakdownFor(data, activeRent) : null;
  const unitsTotalCnt = Math.max(1, Number(data?.units?.length || 10));
  const waterBBUnitMo = opexBreakdown?.waterBillBackMonthly > 0 ? opexBreakdown.waterBillBackMonthly / unitsTotalCnt : 0;
  const rows = [
    ['Units rented', (v) => `${v.rented} of ${v.total}`, (v) => v.rentOverlay],
    ['Rent in /mo', (v) => money(v.rentMo), (v) => (v.rented > 0 && (wifiAddPerUnit > 0 || waterBBUnitMo > 0)
      ? [...(v.rentOverlay || []), `Tenant all-in: ~${money(activeRent + wifiAddPerUnit + waterBBUnitMo)}/unit/mo (${money(activeRent)} base${wifiAddPerUnit > 0 ? ` + ${money(wifiAddPerUnit)} Wi-Fi` : ''}${waterBBUnitMo > 0 ? ` + ${money(waterBBUnitMo)} water bill-back` : ''}).`]
      : v.rentOverlay)],
    ...(views.some((v) => v.waterBillBackMo > 0) ? [
      ['Water bill-back /mo', (v) => money(v.waterBillBackMo ?? 0), (v) => [`Water bill-back: ${money(v.waterBillBackMo ?? 0)}/mo`]],
    ] : []),
    ['Costs /mo', (v) => money(v.costsMo), (v) => v.costsOverlay],
    ['Net /yr', (v) => money(v.netYr), (v) => v.netOverlay],
    ['Value', (v) => money(v.value), (v) => v.valueOverlay],
    ['All in', (v) => money(v.allIn), (v) => v.allInOverlay],
  ];

  const showRangesCard = !hideValueRange && (!hideSlider || Boolean(data.valueRange));
  const unitsTable = (
    <div className="overflow-x-auto rounded-2xl border border-line bg-white" tabIndex={0} role="region" aria-label="Unit by unit rent">
      <table className="w-full min-w-[560px] border-collapse text-right text-sm tabular-nums">
        <thead className="bg-ink text-xs text-white">
          <tr>
            <th scope="col" className="sticky left-0 z-10 bg-ink px-3 py-2.5 text-left">Unit</th>
            <th scope="col" className="px-3 py-2.5">Repairs</th>
            <th scope="col" className="px-3 py-2.5">Rent today</th>
            <th scope="col" className="px-3 py-2.5">Our rent</th>
            {showMarket ? <th scope="col" className="px-3 py-2.5">Market rent</th> : null}
            {showMarket ? <th scope="col" className="px-3 py-2.5">Gap</th> : null}
          </tr>
        </thead>
        <tbody>
          {data.units.map((u) => (
            <tr key={u.id} className="border-t border-line">
              <th scope="row" className="sticky left-0 z-10 bg-white px-3 py-2 text-left">{u.id}</th>
              <td className="px-3 py-2">{money(u.repairs)}</td>
              <td className="px-3 py-2">{editable ? input(u, 'rentToday', 'rent today') : u.rentToday === null && !u.occupied ? 'Empty' : cash(u.rentToday)}</td>
              <td className="px-3 py-2 font-semibold">
                {(wifiAddPerUnit > 0 || waterBBUnitMo > 0) && Number.isFinite(+u.ourRent) && +u.ourRent > 0 ? (
                  <Trigger lines={[
                    `${money(u.ourRent)} base${wifiAddPerUnit > 0 ? ` + ${money(wifiAddPerUnit)} Wi-Fi` : ''}${waterBBUnitMo > 0 ? ` + ${money(waterBBUnitMo)} water bill-back` : ''}`,
                    `Tenant all-in: ~${money(+u.ourRent + wifiAddPerUnit + waterBBUnitMo)}/mo`,
                  ]}>
                    {money(+u.ourRent + wifiAddPerUnit)}
                  </Trigger>
                ) : (
                  money(u.ourRent)
                )}
              </td>
              {showMarket ? <td className="px-3 py-2">{editable ? input(u, 'marketRent', 'market rent') : cash(u.marketRent)}</td> : null}
              {showMarket ? <td className={`px-3 py-2 font-semibold ${u.gap > 0 ? 'text-good' : u.gap < 0 ? 'text-red-700' : 'text-ink'}`}>{signed(u.gap)}</td> : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  const viewsTable = (
    <div className="overflow-x-auto rounded-2xl border border-line bg-white" tabIndex={0} role="region" aria-label="Three views side by side">
      <table className={`w-full ${views.length >= 3 ? 'min-w-[480px] ' : ''}border-collapse text-right text-sm tabular-nums`}>
        <thead className="bg-ink text-xs text-white">
          <tr>
            <th scope="col" className="sticky left-0 z-10 bg-ink px-3 py-2.5 text-left"><span className="sr-only">Line</span></th>
            {views.map((v) => <th key={v.key} scope="col" className="px-3 py-2.5">{v.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, show, overlay]) => (
            <tr key={label} className={`border-t border-line ${label === 'Value' ? 'bg-paper font-semibold' : ''}`}>
              <th scope="row" className={`sticky left-0 z-10 px-3 py-2 text-left ${label === 'Value' ? 'bg-paper' : 'bg-white'}`}>{label}</th>
              {views.map((v) => (
                <td key={v.key} className={`px-3 py-2 ${label === 'Net /yr' && v.netYr < 0 ? 'text-red-700' : ''}`}>
                  <Trigger lines={overlay(v)}>{show(v)}</Trigger>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  const gridTable = (
    <div className="overflow-x-auto rounded-2xl border border-line bg-white" tabIndex={0} role="region" aria-label="Value by rent and cap rate">
      <table className="w-full min-w-[420px] border-collapse text-right text-sm tabular-nums">
        <thead className="bg-ink text-xs text-white">
          <tr>
            <th scope="col" className="sticky left-0 z-10 bg-ink px-3 py-2.5 text-left">Rent / unit</th>
            {data.caps.map((c) => <th key={c} scope="col" className="px-3 py-2.5">{c}% cap</th>)}
          </tr>
        </thead>
        <tbody>
          {grid.map((row) => (
            <tr key={row.rent} className="border-t border-line">
              <th scope="row" className={`sticky left-0 z-10 bg-white px-3 py-2 text-left ${row.rent === activeRent ? 'font-semibold' : 'font-normal'}`}>{money(row.rent)}</th>
              {row.cells.map((c) => (
                <td key={c.cap} className="p-1">
                  <Trigger
                    lines={c.overlay}
                    className={`block w-full rounded-lg px-2 py-1.5 text-right ${c.clears ? 'bg-emerald-50 font-semibold text-good' : 'text-ink-soft'} ${c.stabilized ? 'ring-2 ring-ink' : ''}`}
                  >
                    {moneyK(c.value)}
                  </Trigger>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className={collapseTables ? 'space-y-3.5' : 'space-y-5'}>
      {showRangesCard && (
        <Ranges data={data} showMarket={showMarket && !hideSlider} sourceLines={sourceLines} Trigger={Trigger} rent={rent} setRent={setRent} />
      )}
      {hideSlider && onOpenNumbers && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-paper px-3.5 py-2.5 text-sm">
          <span className="text-ink-soft">Rent &amp; building numbers are edited in Numbers ({money(activeRent)}/unit).</span>
          <button
            type="button"
            onClick={onOpenNumbers}
            className="min-h-[36px] rounded-full border border-ink bg-white px-3 py-1 text-xs font-semibold text-ink hover:bg-ink hover:text-white"
          >
            Change in Numbers
          </button>
        </div>
      )}
      <OperatingBreakdown calc={opexBreakdown} Trigger={Trigger} card />
      {collapseTables ? (
        <Card>
          <div className="divide-y divide-line">
            {!hideUnits && (
              <div className="py-1 first:pt-0 last:pb-0">
                <button
                  type="button"
                  aria-expanded={tablesOpen.units}
                  data-rv-collapse="units"
                  onClick={() => toggleTable('units')}
                  className="flex min-h-[44px] w-full items-center justify-between gap-2 text-left"
                >
                  <span className="font-display text-lg font-semibold text-ink sm:text-xl">Unit by unit</span>
                  <span className="flex items-center gap-2 text-sm text-ink-soft">
                    <span>{data.units.length} units</span>
                    <span aria-hidden="true">{tablesOpen.units ? '▴' : '▾'}</span>
                  </span>
                </button>
                {tablesOpen.units && (
                  <div className="mt-3 space-y-3 border-t border-line pt-3">
                    {editable && <div className="flex justify-end"><Button kind="secondary" onClick={save} disabled={!canSave}>Save</Button></div>}
                    {unitsTable}
                    {editable && state && <p role={saveFailed ? 'alert' : 'status'} className={`text-sm ${saveFailed ? 'text-red-700' : 'text-ink-soft'}`}>{state}</p>}
                  </div>
                )}
              </div>
            )}

            <div className="py-1 first:pt-0 last:pb-0">
              <button
                type="button"
                aria-expanded={tablesOpen.views}
                data-rv-collapse="views"
                onClick={() => toggleTable('views')}
                className="flex min-h-[44px] w-full items-center justify-between gap-2 text-left"
              >
                <span className="font-display text-lg font-semibold text-ink sm:text-xl">As is vs After repairs</span>
                <span className="flex items-center gap-2 text-sm text-ink-soft">
                  <span aria-hidden="true">{tablesOpen.views ? '▴' : '▾'}</span>
                </span>
              </button>
              {tablesOpen.views && <div className="mt-3 border-t border-line pt-3">{viewsTable}</div>}
            </div>

            <div className="py-1 first:pt-0 last:pb-0">
              <button
                type="button"
                aria-expanded={tablesOpen.grid}
                data-rv-collapse="grid"
                onClick={() => toggleTable('grid')}
                className="flex min-h-[44px] w-full items-center justify-between gap-2 text-left"
              >
                <span className="font-display text-lg font-semibold text-ink sm:text-xl">Value by rent and cap rate</span>
                <span className="flex items-center gap-2 text-sm text-ink-soft">
                  <span aria-hidden="true">{tablesOpen.grid ? '▴' : '▾'}</span>
                </span>
              </button>
              {tablesOpen.grid && <div className="mt-3 border-t border-line pt-3">{gridTable}</div>}
            </div>
          </div>
        </Card>
      ) : (
        <>
          {!hideUnits && (
            <Card>
              <CardTitle aside={editable ? <Button kind="secondary" onClick={save} disabled={!canSave}>Save</Button> : null}>Unit by unit</CardTitle>
              {unitsTable}
              {editable && state && <p role={saveFailed ? 'alert' : 'status'} className={`mt-2 text-sm ${saveFailed ? 'text-red-700' : 'text-ink-soft'}`}>{state}</p>}
            </Card>
          )}

          <Card>
            <CardTitle>{views.map((v) => v.label).join(', ')}</CardTitle>
            {viewsTable}
          </Card>

          <Card>
            <CardTitle>Value by rent and cap rate</CardTitle>
            {gridTable}
          </Card>
        </>
      )}
    </div>
  );
}
