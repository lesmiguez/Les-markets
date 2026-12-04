import { useEffect, useState } from 'react';
import { feature, mesh } from 'topojson-client';
import type { Topology } from 'topojson-specification';
import usTopo from 'us-atlas/states-10m.json';
import type { Ring } from '../../viz/world';

/** Shared vector outlines for the Environmental maps. All bundled; nothing here needs the network. */

const us = usTopo as unknown as Topology;
export const stateLines = (mesh(us, us.objects.states as any, (a, b) => a !== b) as GeoJSON.MultiLineString).coordinates as Ring[];
export const usCoast = (mesh(us, us.objects.states as any, (a, b) => a === b) as GeoJSON.MultiLineString).coordinates as Ring[];

let fine: Ring[] | null = null;
let pending: Promise<Ring[]> | null = null;

/**
 * Natural Earth 1:50m land, loaded on demand as its own chunk. The always-loaded 1:110m
 * outline is fine for a world view but visibly angular at regional zoom.
 */
export function loadFineLand(): Promise<Ring[]> {
  if (fine) return Promise.resolve(fine);
  pending ??= import('world-atlas/land-50m.json').then((m) => {
    const t = (m.default ?? m) as unknown as Topology;
    const f = feature(t, t.objects.land) as unknown as GeoJSON.FeatureCollection<GeoJSON.Polygon | GeoJSON.MultiPolygon> | GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>;
    const feats = 'features' in f ? f.features : [f];
    const rings: Ring[] = [];
    for (const ft of feats) {
      const polys = ft.geometry.type === 'Polygon' ? [ft.geometry.coordinates] : ft.geometry.coordinates;
      for (const p of polys) rings.push(p[0] as Ring);
    }
    fine = rings;
    return rings;
  });
  return pending;
}

/** Fine land rings once loaded, otherwise null (callers fall back to the coarse outline). */
export function useFineLand(): Ring[] | null {
  const [r, setR] = useState<Ring[] | null>(fine);
  useEffect(() => {
    let live = true;
    if (!fine) void loadFineLand().then((x) => live && setR(x), () => undefined);
    return () => {
      live = false;
    };
  }, []);
  return r;
}
