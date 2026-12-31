import { getOpenViewerFacts, normalizeOpenViewerFacts } from '../lib/openViewerFacts.js';
import { Card, CardTitle, OverlayTrigger } from './Shell.jsx';

export default function PropertyFacts({ slug, facts: factsProp = null }) {
  const facts = normalizeOpenViewerFacts(factsProp) || getOpenViewerFacts(slug);
  if (!facts) return null;

  return (
    <>
      {facts.building?.stats?.length > 0 && (
        <dl aria-label="Building facts" className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          {facts.building.stats.map((stat) => (
            <div key={stat.key} className="rounded-xl border border-line bg-white p-2.5 shadow-[0_1px_0_rgba(20,33,61,0.04)] sm:p-3">
              <dt className="text-[11px] font-medium uppercase tracking-[0.1em] text-ink-soft">{stat.label}</dt>
              <dd className="mt-0.5 font-display text-base font-semibold leading-tight text-ink sm:text-lg">
                <OverlayTrigger label={`${stat.label} source`} lines={facts.building.sources}>
                  {stat.value}
                </OverlayTrigger>
              </dd>
            </div>
          ))}
        </dl>
      )}

      {(facts.neighborhood || facts.schools) && (
        <div className="grid gap-3 md:grid-cols-2">
          {facts.neighborhood && (
            <Card className="!p-3 sm:!p-4">
              <CardTitle
                aside={facts.neighborhood.name ? (
                  <OverlayTrigger
                    label="Neighborhood source"
                    lines={facts.neighborhood.sources}
                    className="text-sm font-medium text-ink-soft"
                  >
                    {facts.neighborhood.name}
                  </OverlayTrigger>
                ) : null}
              >
                Neighborhood
              </CardTitle>
              {(facts.neighborhood.walkScore || facts.neighborhood.transitScore) && (
                <div className="flex flex-wrap gap-2">
                  {facts.neighborhood.walkScore && (
                    <OverlayTrigger
                      label="Walk Score source"
                      lines={facts.neighborhood.sources}
                      className="inline-flex items-center rounded-full bg-good/10 px-3 py-1 text-xs font-semibold text-good"
                    >
                      {facts.neighborhood.walkScore.rating
                        ? `${facts.neighborhood.walkScore.label} · ${facts.neighborhood.walkScore.rating}`
                        : facts.neighborhood.walkScore.label}
                    </OverlayTrigger>
                  )}
                  {facts.neighborhood.transitScore && (
                    <OverlayTrigger
                      label="Transit Score source"
                      lines={facts.neighborhood.sources}
                      className="inline-flex items-center rounded-full bg-warm-soft px-3 py-1 text-xs font-semibold text-ink"
                    >
                      {facts.neighborhood.transitScore.label}
                    </OverlayTrigger>
                  )}
                </div>
              )}
              {facts.neighborhood.highlight && (
                <p className="mt-4 text-sm leading-relaxed text-ink">
                  <OverlayTrigger label="Neighborhood details source" lines={facts.neighborhood.sources}>
                    {facts.neighborhood.highlight}
                  </OverlayTrigger>
                </p>
              )}
            </Card>
          )}

          {facts.schools && (
            <Card className="!p-3 sm:!p-4">
              <CardTitle
                aside={facts.schools.district ? (
                  <OverlayTrigger
                    label="School district source"
                    lines={facts.schools.sources}
                    className="rounded-full bg-warm-soft px-2.5 py-0.5 text-xs font-medium text-ink"
                  >
                    {facts.schools.district}
                  </OverlayTrigger>
                ) : null}
              >
                Schools
              </CardTitle>
              <ul className="divide-y divide-line">
                {facts.schools.list.map((school) => (
                  <li key={school} className="py-1.5 text-sm font-medium text-ink first:pt-0 last:pb-0">
                    <OverlayTrigger label="School assignment source" lines={facts.schools.sources}>
                      {school}
                    </OverlayTrigger>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      )}

      {(facts.nearby || facts.map) && (
        <div className="grid gap-3 lg:grid-cols-2">
          {facts.nearby && (
            <Card className="!p-3 sm:!p-4">
              <CardTitle>Nearby</CardTitle>
              <div className="space-y-3">
                {[['Walk', facts.nearby.walk], ['Drive', facts.nearby.drive]].filter(([, places]) => places?.length > 0).map(([groupLabel, places]) => (
                  <div key={groupLabel}>
                    <h3 className="mb-1 text-xs font-medium uppercase tracking-[0.12em] text-ink-soft">
                      {groupLabel}
                    </h3>
                    <ul className="divide-y divide-line">
                      {places.map((place) => (
                        <li key={place.name} className="flex items-baseline justify-between gap-3 py-1.5 text-sm first:pt-0 last:pb-0">
                          <span className="min-w-0 font-medium text-ink">{place.name}</span>
                          <OverlayTrigger
                            label={`${place.name} distance source`}
                            lines={facts.nearby.sources}
                            className="shrink-0 whitespace-nowrap text-right text-ink-soft tabular-nums"
                          >
                            {`${place.distance} · ${place.time}`}
                          </OverlayTrigger>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
              {facts.nearby.transit?.routes?.length > 0 && (
                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-4">
                  <span className="text-xs font-medium uppercase tracking-[0.12em] text-ink-soft">
                    {facts.nearby.transit.label}
                  </span>
                  {facts.nearby.transit.routes.map((route) => (
                    <OverlayTrigger
                      key={route}
                      label={`${route} transit source`}
                      lines={facts.nearby.transit.sources}
                      className="inline-flex items-center rounded-full bg-warm-soft px-3 py-1 text-xs font-semibold text-ink"
                    >
                      {route}
                    </OverlayTrigger>
                  ))}
                </div>
              )}
            </Card>
          )}

          {facts.map && (
            <Card className="flex flex-col !p-3 sm:!p-4">
              <CardTitle
                aside={facts.map.directionsUrl ? (
                  <a
                    href={facts.map.directionsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[36px] items-center justify-center rounded-xl bg-ink px-3 py-1.5 text-xs font-medium text-white transition hover:bg-ink-soft sm:text-sm"
                  >
                    Get directions
                  </a>
                ) : null}
              >
                Map
              </CardTitle>
              {facts.map.embedUrl && (
                <div className="flex-1 overflow-hidden rounded-xl border border-line bg-warm-soft/30">
                  <iframe
                    src={facts.map.embedUrl}
                    title="Map"
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    className="block h-[220px] w-full border-0 sm:h-[260px] lg:h-full lg:min-h-[260px]"
                  />
                </div>
              )}
            </Card>
          )}
        </div>
      )}
    </>
  );
}
