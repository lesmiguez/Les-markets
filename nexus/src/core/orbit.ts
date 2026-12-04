import * as sat from './satlib';
import type { Omm } from '../sources/space';
import { sunPosition } from './astro';
import { R_EARTH_KM } from './geo';

/** SGP4 propagation, look angles and pass prediction, all computed on-device. */

export interface Sat {
  id: number;
  name: string;
  rec: sat.SatRec;
  epoch: number;
  inclination: number;
  periodMin: number;
  /** Mean altitude from the mean motion, km. */
  meanAltKm: number;
}

const MU = 398600.4418;

export function makeSat(o: Omm): Sat | null {
  try {
    const rec = sat.json2satrec(o as any);
    const n = (o.MEAN_MOTION * 2 * Math.PI) / 86400;
    const a = Math.cbrt(MU / (n * n));
    return { id: o.NORAD_CAT_ID, name: o.OBJECT_NAME, rec, epoch: Date.parse(o.EPOCH + 'Z'), inclination: o.INCLINATION, periodMin: 1440 / o.MEAN_MOTION, meanAltKm: a - 6378.137 };
  } catch {
    return null;
  }
}

export interface SatPos {
  lat: number;
  lon: number;
  altKm: number;
  /** km/s */
  speed: number;
  eci: { x: number; y: number; z: number };
}

export function positionAt(s: Sat, t: number): SatPos | null {
  const d = new Date(t);
  const pv = sat.propagate(s.rec, d);
  if (!pv || !pv.position || typeof pv.position === 'boolean') return null;
  const p = pv.position as { x: number; y: number; z: number };
  if (!Number.isFinite(p.x)) return null;
  const g = sat.eciToGeodetic(p, sat.gstime(d));
  const v = pv.velocity as { x: number; y: number; z: number };
  return { lat: sat.degreesLat(g.latitude), lon: sat.degreesLong(g.longitude), altKm: g.height, speed: Math.hypot(v.x, v.y, v.z), eci: p };
}

export interface Look {
  az: number;
  el: number;
  rangeKm: number;
}
export interface Observer {
  lat: number;
  lon: number;
  altM?: number;
}

export function lookAt(s: Sat, t: number, obs: Observer): Look | null {
  const d = new Date(t);
  const pv = sat.propagate(s.rec, d);
  if (!pv || !pv.position || typeof pv.position === 'boolean') return null;
  const ecf = sat.eciToEcf(pv.position as any, sat.gstime(d));
  const la = sat.ecfToLookAngles({ latitude: sat.degreesToRadians(obs.lat), longitude: sat.degreesToRadians(obs.lon), height: (obs.altM ?? 0) / 1000 }, ecf);
  return { az: sat.radiansToDegrees(la.azimuth), el: sat.radiansToDegrees(la.elevation), rangeKm: la.rangeSat };
}

/** True when the satellite is in sunlight (outside Earth's umbra). */
export function sunlit(eci: { x: number; y: number; z: number }, t: number): boolean {
  const d = new Date(t);
  const jd = sat.jday(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds());
  return sat.shadowFraction(sat.sunPos(jd).rsun, eci) < 0.5;
}

/** Ground track as [lat, lon] pairs, split wherever the track crosses the antimeridian. */
export function groundTrack(s: Sat, from: number, minutes: number, stepSec = 60): [number, number][][] {
  const segs: [number, number][][] = [[]];
  let prev: number | null = null;
  for (let t = from; t <= from + minutes * 60000; t += stepSec * 1000) {
    const p = positionAt(s, t);
    if (!p) continue;
    if (prev !== null && Math.abs(p.lon - prev) > 180) segs.push([]);
    segs[segs.length - 1].push([p.lat, p.lon]);
    prev = p.lon;
  }
  return segs.filter((x) => x.length > 1);
}

/** Radius of the circle on the ground from which the satellite is above the horizon. */
export const footprintKm = (altKm: number) => R_EARTH_KM * Math.acos(R_EARTH_KM / (R_EARTH_KM + Math.max(1, altKm)));

export interface Pass {
  satId: number;
  name: string;
  start: number;
  peak: number;
  end: number;
  maxEl: number;
  startAz: number;
  peakAz: number;
  endAz: number;
  /** Satellite sunlit while the observer is in darkness (sun below −6°) at the peak. */
  visible: boolean;
}

/** Passes above `minEl` degrees in the next `hours`. 30 s scan with bisection-refined edges. */
export function predictPasses(s: Sat, obs: Observer, from: number, hours = 48, minEl = 10): Pass[] {
  const out: Pass[] = [];
  const step = 30_000;
  const el = (t: number) => lookAt(s, t, obs)?.el ?? -90;
  const edge = (lo: number, hi: number, rising: boolean) => {
    for (let i = 0; i < 12; i++) {
      const mid = (lo + hi) / 2;
      if (el(mid) > 0 === rising) hi = mid; else lo = mid;
    }
    return (lo + hi) / 2;
  };
  const end = from + hours * 3600_000;
  let prevEl = el(from);
  let start: number | null = prevEl > 0 ? from : null;
  let peak = { t: from, el: prevEl };
  for (let t = from + step; t <= end; t += step) {
    const e = el(t);
    if (start === null && e > 0) {
      start = edge(t - step, t, true);
      peak = { t, el: e };
    } else if (start !== null) {
      if (e > peak.el) peak = { t, el: e };
      if (e <= 0) {
        const stop = edge(t - step, t, false);
        if (peak.el >= minEl) {
          const pk = positionAt(s, peak.t);
          const dark = sunPosition(peak.t, obs.lat, obs.lon).altitude < -6;
          out.push({
            satId: s.id, name: s.name, start, peak: peak.t, end: stop, maxEl: peak.el,
            startAz: lookAt(s, start, obs)?.az ?? 0, peakAz: lookAt(s, peak.t, obs)?.az ?? 0, endAz: lookAt(s, stop, obs)?.az ?? 0,
            visible: !!pk && dark && sunlit(pk.eci, peak.t),
          });
        }
        start = null;
        peak = { t, el: -90 };
      }
    }
    prevEl = e;
  }
  return out;
}
