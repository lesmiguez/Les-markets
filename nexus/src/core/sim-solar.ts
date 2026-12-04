/**
 * Clear-sky photovoltaic production model.
 * Sun position: core/astro. Air mass: Kasten & Young (1989). Direct beam: Meinel (1976)
 * DNI = S·0.7^(AM^0.678). Diffuse: 10 % of DNI, isotropic sky. Ground albedo 0.2.
 * No clouds, no shading, no temperature derating beyond the single system factor.
 */
import { sunPosition } from './astro';

const RAD = Math.PI / 180;
export const SOLAR_CONSTANT = 1361; // W/m²

/** Epoch ms for local solar noon-ish reference: day-of-year (1–366) of a non-leap reference year, UTC hours. */
export const dayToMs = (doy: number, hours = 0, year = 2025) => Date.UTC(year, 0, 1) + (doy - 1) * 86400_000 + hours * 3600_000;
export const extraterrestrial = (doy: number) => SOLAR_CONSTANT * (1 + 0.033 * Math.cos((2 * Math.PI * doy) / 365));
export function airMass(altDeg: number): number {
  if (altDeg <= 0) return Infinity;
  const z = 90 - altDeg;
  return 1 / (Math.cos(z * RAD) + 0.50572 * (96.07995 - z) ** -1.6364);
}
/** Direct normal irradiance under a clear sky, W/m². */
export const clearSkyDni = (altDeg: number, doy: number) => (altDeg <= 0 ? 0 : extraterrestrial(doy) * 0.7 ** (airMass(altDeg) ** 0.678));

export interface Panel {
  /** Degrees from horizontal (0 flat, 90 vertical). */
  tilt: number;
  /** Degrees clockwise from north that the panel faces (180 = south). */
  azimuth: number;
}
export interface Irradiance {
  dni: number;
  /** Global horizontal. */
  ghi: number;
  /** Plane of array (what the panel receives). */
  poa: number;
  beam: number;
  diffuse: number;
  /** Cosine of the angle between sun and panel normal (≤ 0: sun behind the panel). */
  cosInc: number;
}
export function irradiance(altDeg: number, azDeg: number, doy: number, panel: Panel): Irradiance {
  if (altDeg <= 0) return { dni: 0, ghi: 0, poa: 0, beam: 0, diffuse: 0, cosInc: 0 };
  const dni = clearSkyDni(altDeg, doy);
  const dhi = 0.1 * dni;
  const ghi = dni * Math.sin(altDeg * RAD) + dhi;
  const t = panel.tilt * RAD;
  const cosInc = Math.sin(altDeg * RAD) * Math.cos(t) + Math.cos(altDeg * RAD) * Math.sin(t) * Math.cos((azDeg - panel.azimuth) * RAD);
  const beam = dni * Math.max(0, cosInc);
  const diffuse = (dhi * (1 + Math.cos(t))) / 2 + (0.2 * ghi * (1 - Math.cos(t))) / 2;
  return { dni, ghi, poa: beam + diffuse, beam, diffuse, cosInc };
}

export interface DayCurve {
  /** Local solar hour (0–24) samples. */
  hours: number[];
  alt: number[];
  az: number[];
  poa: number[];
  ghi: number[];
  /** kWh per m² on the panel over the day ("peak sun hours"). */
  insolation: number;
  ghiDay: number;
  dayLength: number;
  noonAlt: number;
}
/** Sun path and irradiance through one day at a latitude. Longitude 0 is used so UTC ≈ local solar time. */
export function dayCurve(lat: number, doy: number, panel: Panel, stepMin = 10): DayCurve {
  const hours: number[] = [], alt: number[] = [], az: number[] = [], poa: number[] = [], ghi: number[] = [];
  let ins = 0, g = 0, up = 0, noonAlt = -90;
  const dt = stepMin / 60;
  for (let h = 0; h <= 24 + 1e-9; h += dt) {
    const p = sunPosition(dayToMs(doy, h), lat, 0);
    const ir = irradiance(p.altitude, p.azimuth, doy, panel);
    hours.push(h); alt.push(p.altitude); az.push(p.azimuth); poa.push(ir.poa); ghi.push(ir.ghi);
    if (h < 24) { ins += (ir.poa * dt) / 1000; g += (ir.ghi * dt) / 1000; if (p.altitude > 0) up += dt; }
    noonAlt = Math.max(noonAlt, p.altitude);
  }
  return { hours, alt, az, poa, ghi, insolation: ins, ghiDay: g, dayLength: up, noonAlt };
}

/** Daily energy (kWh) for each sampled day of the year. */
export function yearCurve(lat: number, panel: Panel, kWp: number, derate: number, stepDays = 5): { doy: number[]; kwh: number[]; total: number } {
  const doy: number[] = [], kwh: number[] = [];
  let total = 0;
  for (let d = 1; d <= 365; d += stepDays) {
    const e = dayCurve(lat, d, panel, 20).insolation * kWp * derate;
    doy.push(d); kwh.push(e);
    total += e * Math.min(stepDays, 366 - d);
  }
  return { doy, kwh, total };
}

/** Tilt that maximises annual clear-sky energy for an equator-facing panel (coarse search). */
export function bestTilt(lat: number): number {
  let best = 0, bestE = -1;
  const az = lat >= 0 ? 180 : 0;
  for (let t = 0; t <= 90; t += 2) {
    const e = yearCurve(lat, { tilt: t, azimuth: az }, 1, 1, 15).total;
    if (e > bestE) { bestE = e; best = t; }
  }
  return best;
}

export interface BatteryRun {
  /** Hour index from the start. */
  t: number[];
  soc: number[];
  pv: number[];
  /** Hours with an empty battery and unmet load. */
  shortfallHours: number;
  wasted: number;
  minSoc: number;
}
/** Hour-by-hour battery state over several days. `sky` is a 0–1 multiplier per day (1 = clear). */
export function batteryRun(o: { lat: number; doy: number; panel: Panel; kWp: number; derate: number; capacityWh: number; loadW: number; startSoc: number; sky: number[]; minSocFrac?: number }): BatteryRun {
  const t: number[] = [], soc: number[] = [], pv: number[] = [];
  let e = o.capacityWh * o.startSoc, short = 0, wasted = 0, minSoc = 1;
  const floor = o.capacityWh * (o.minSocFrac ?? 0);
  o.sky.forEach((clear, d) => {
    const c = dayCurve(o.lat, ((o.doy - 1 + d) % 365) + 1, o.panel, 60);
    for (let h = 0; h < 24; h++) {
      const p = c.poa[h] * o.kWp * o.derate * clear; // W (POA W/m² × kWp/1 kW/m²)
      e += p - o.loadW;
      if (e > o.capacityWh) { wasted += e - o.capacityWh; e = o.capacityWh; }
      if (e < floor) { short++; e = floor; }
      t.push(d * 24 + h); soc.push(e / o.capacityWh); pv.push(p);
      minSoc = Math.min(minSoc, e / o.capacityWh);
    }
  });
  return { t, soc, pv, shortfallHours: short, wasted, minSoc };
}
