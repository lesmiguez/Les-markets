import { feature, mesh } from 'topojson-client';
import type { Topology } from 'topojson-specification';
import topo from 'world-atlas/countries-110m.json';

/**
 * Bundled world geometry (Natural Earth 1:110m via world-atlas). Shipping it
 * with the app keeps every map available offline — no tile server involved.
 */

export type Ring = [number, number][]; // [lon, lat]

export interface Country {
  name: string;
  rings: Ring[];
  /** [lat, lon] of the largest polygon. */
  centroid: [number, number];
}

const t = topo as unknown as Topology;
const fc = feature(t, t.objects.countries) as unknown as GeoJSON.FeatureCollection<GeoJSON.Polygon | GeoJSON.MultiPolygon, { name: string }>;

function ringCentroid(r: Ring): [number, number] {
  let x = 0, y = 0;
  for (const p of r) { x += p[0]; y += p[1]; }
  return [y / r.length, x / r.length];
}

export const countries: Country[] = fc.features.map((f) => {
  const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
  const rings = polys.map((p) => p[0] as Ring);
  const biggest = rings.reduce((a, b) => (b.length > a.length ? b : a), rings[0]);
  return { name: f.properties.name, rings, centroid: ringCentroid(biggest) };
});

/** Every land outline ring, for filling. */
export const landRings: Ring[] = countries.flatMap((c) => c.rings);

/** Shared interior borders as polylines, for stroking once (no doubled lines). */
export const borderLines: Ring[] = (mesh(t, t.objects.countries as any, (a, b) => a !== b) as GeoJSON.MultiLineString).coordinates as Ring[];

const ALIAS: Record<string, string> = {
  'united states': 'united states of america',
  'congo - kinshasa': 'dem. rep. congo',
  'congo - brazzaville': 'congo',
  'democratic republic of the congo': 'dem. rep. congo',
  'côte d’ivoire': "côte d'ivoire",
  'bosnia & herzegovina': 'bosnia and herz.',
  'bosnia and herzegovina': 'bosnia and herz.',
  'central african republic': 'central african rep.',
  'dominican republic': 'dominican rep.',
  'equatorial guinea': 'eq. guinea',
  'south sudan': 's. sudan',
  'myanmar (burma)': 'myanmar',
  'north macedonia': 'macedonia',
  eswatini: 'eswatini',
  'western sahara': 'w. sahara',
  'solomon islands': 'solomon is.',
  'falkland islands': 'falkland is.',
  'trinidad & tobago': 'trinidad and tobago',
  'palestinian territories': 'palestine',
  'state of palestine': 'palestine',
  türkiye: 'turkey',
  turkiye: 'turkey',
  'syrian arab republic': 'syria',
  'russian federation': 'russia',
  'iran (islamic republic of)': 'iran',
  'viet nam': 'vietnam',
  "lao people's democratic republic": 'laos',
  'korea, republic of': 'south korea',
  "korea (democratic people's republic of)": 'north korea',
  'united republic of tanzania': 'tanzania',
  'republic of moldova': 'moldova',
  'brunei darussalam': 'brunei',
  'venezuela (bolivarian republic of)': 'venezuela',
  'bolivia (plurinational state of)': 'bolivia',
  'hong kong sar china': 'china',
  'united kingdom of great britain and northern ireland': 'united kingdom',
};

const byName = new Map(countries.map((c) => [c.name.toLowerCase(), c]));
let regionNames: Intl.DisplayNames | null = null;

/** Approximate centre of a country from an ISO 3166-1 alpha-2 code and/or a name. */
export function countryCentroid(iso2: string, name?: string): [number, number] | undefined {
  const tryName = (n?: string) => {
    if (!n) return undefined;
    const k = n.toLowerCase().trim();
    return byName.get(ALIAS[k] ?? k);
  };
  let hit = tryName(name);
  if (!hit && /^[A-Za-z]{2}$/.test(iso2)) {
    try {
      regionNames ??= new Intl.DisplayNames(['en'], { type: 'region' });
      hit = tryName(regionNames.of(iso2.toUpperCase()));
    } catch {
      /* unknown code */
    }
  }
  return hit?.centroid;
}

/** Country whose outline contains the point, if any (ray casting on the 110m outlines). */
export function countryAt(lat: number, lon: number): string | undefined {
  for (const c of countries) {
    for (const r of c.rings) {
      let inside = false;
      for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
        const xi = r[i][0], yi = r[i][1], xj = r[j][0], yj = r[j][1];
        if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
      }
      if (inside) return c.name;
    }
  }
  return undefined;
}
