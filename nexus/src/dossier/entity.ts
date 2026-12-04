/** Builders that turn feed records into dossier entities, so every module opens things the same way. */
import type { Entity, EntityKind } from '../core/dossier';
import type { IntelEvent } from '../sources/intel';
import type { HistoricQuake } from '../sources/planet';
import { countryAt } from '../viz/world';
import { regionOf } from '../core/geo';

export const KIND_LABEL: Record<EntityKind, string> = {
  quake: 'Earthquake', event: 'Natural event', alert: 'Weather alert', storm: 'Storm', launch: 'Launch', satellite: 'Satellite',
  place: 'Place', outage: 'Internet outage signal', vuln: 'Vulnerability', article: 'Article', body: 'Celestial body', instrument: 'Instrument',
};
const SIG = ['', 'Routine', 'Notable', 'Significant', 'Critical'];

const CAT_KIND: Record<IntelEvent['cat'], EntityKind> = {
  quake: 'quake', weather: 'alert', maritime: 'alert', disaster: 'event', cyber: 'vuln', outage: 'outage', world: 'article', economy: 'article', tech: 'article', space: 'event',
};

/** Dossier entity for any item in the intelligence stream. */
export function entityFromIntel(e: IntelEvent): Entity {
  const kind: EntityKind = e.id.startsWith('l-') ? 'launch' : e.cat === 'disaster' && /storm|cyclone|hurricane|typhoon/i.test(`${e.title} ${e.detail ?? ''}`) ? 'storm' : CAT_KIND[e.cat];
  const facts: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(e.meta ?? {})) facts[k.replace(/_/g, ' ')] = v;
  facts.significance = `${e.sig}/4 · ${SIG[e.sig]}`;
  const meta: Record<string, string | number | boolean> = { cat: e.cat, sig: e.sig };
  if (typeof e.meta?.magnitude === 'number') meta.mag = e.meta.magnitude;
  if (typeof e.meta?.depth_km === 'number') meta.depthKm = e.meta.depth_km;
  return { id: e.id, kind, title: e.title, subtitle: e.cat === 'quake' ? undefined : e.detail?.split('\n')[0].slice(0, 140), time: e.time, lat: e.lat, lon: e.lon, source: e.source, url: e.url, facts, body: e.detail, meta };
}

/** A catalogued earthquake from the USGS archive. */
export function entityFromHistoric(q: HistoricQuake): Entity {
  return {
    id: `q-${q.id}`, kind: 'quake', title: `M${q.mag.toFixed(1)} — ${q.place}`, time: q.time, lat: q.lat, lon: q.lon, source: 'USGS', url: q.url,
    facts: { magnitude: q.mag, 'depth km': +q.depth.toFixed(1), record: 'USGS ComCat archive' }, meta: { cat: 'quake', mag: q.mag, depthKm: q.depth, historic: true },
  };
}

const ll = (lat: number, lon: number) => `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? 'N' : 'S'} ${Math.abs(lon).toFixed(2)}°${lon >= 0 ? 'E' : 'W'}`;

/** Any point on the Earth's surface, for geographic exploration. */
export function placeEntity(lat: number, lon: number): Entity {
  const country = countryAt(lat, lon);
  return {
    id: `${lat.toFixed(2)},${lon.toFixed(2)}`, kind: 'place', title: country ? `${country} · ${ll(lat, lon)}` : `Open water · ${ll(lat, lon)}`,
    subtitle: country ? `${regionOf(lat, lon)} — picked on the globe` : `${regionOf(lat, lon)} — no land at this point in the 1:110m outline`, lat, lon, source: 'NEXUS (on-device geometry)',
  };
}

/** Deep link that opens Global Intelligence with the globe centred on a point. */
export const globeRoute = (lat: number, lon: number) => `intel/@${lat.toFixed(3)},${lon.toFixed(3)}`;
export function parseGlobeRoute(sub: string): { lat: number; lon: number } | null {
  const m = /^@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(decodeURIComponent(sub));
  if (!m) return null;
  const lat = +m[1], lon = +m[2];
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}
