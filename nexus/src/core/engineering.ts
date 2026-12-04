/** Electrical, power-system and aviation formulas used by the workshop tools. Pure functions, SI units unless noted. */

// ── Resistor colour code ──
export const BAND_COLORS = ['black', 'brown', 'red', 'orange', 'yellow', 'green', 'blue', 'violet', 'grey', 'white', 'gold', 'silver'] as const;
export type Band = (typeof BAND_COLORS)[number];
export const BAND_HEX: Record<Band, string> = { black: '#111111', brown: '#7a4a21', red: '#d02a2a', orange: '#f08020', yellow: '#f0d020', green: '#2a9a40', blue: '#2a50c8', violet: '#8040b0', grey: '#888888', white: '#f4f4f4', gold: '#c9a227', silver: '#b8b8b8' };
const TOL: Partial<Record<Band, number>> = { brown: 1, red: 2, green: 0.5, blue: 0.25, violet: 0.1, grey: 0.05, gold: 5, silver: 10 };
const TEMPCO: Partial<Record<Band, number>> = { black: 250, brown: 100, red: 50, orange: 15, yellow: 25, green: 20, blue: 10, violet: 5, grey: 1 };
export const TOL_BANDS = Object.keys(TOL) as Band[];
export const TEMPCO_BANDS = Object.keys(TEMPCO) as Band[];
/** Decode 4-, 5- or 6-band resistors. Bands: digits…, multiplier, tolerance[, tempco]. */
export function resistorFromBands(bands: Band[]): { ohms: number; tolerance: number; tempco?: number } {
  const nDigits = bands.length === 4 ? 2 : 3;
  if (bands.length < 4 || bands.length > 6) throw new Error('Use 4, 5 or 6 bands');
  let v = 0;
  for (let i = 0; i < nDigits; i++) {
    const d = BAND_COLORS.indexOf(bands[i]);
    if (d > 9) throw new Error('Gold and silver are not digit bands');
    v = v * 10 + d;
  }
  const m = bands[nDigits];
  const mult = m === 'gold' ? 0.1 : m === 'silver' ? 0.01 : 10 ** BAND_COLORS.indexOf(m);
  const tol = TOL[bands[nDigits + 1]];
  if (tol === undefined) throw new Error(`${bands[nDigits + 1]} is not a tolerance band`);
  return { ohms: +(v * mult).toPrecision(6), tolerance: tol, tempco: bands.length === 6 ? TEMPCO[bands[5]] : undefined };
}
const E24 = [10, 11, 12, 13, 15, 16, 18, 20, 22, 24, 27, 30, 33, 36, 39, 43, 47, 51, 56, 62, 68, 75, 82, 91];
const E12 = E24.filter((_, i) => i % 2 === 0);
/** Nearest preferred value in the E12 or E24 series. */
export function nearestE(ohms: number, series: 12 | 24 = 24): number {
  if (!(ohms > 0)) return NaN;
  const list = series === 12 ? E12 : E24;
  const dec = Math.floor(Math.log10(ohms)) - 1;
  let best = NaN, err = Infinity;
  for (const d of [dec - 1, dec, dec + 1]) for (const b of list) {
    const v = b * 10 ** d;
    const e = Math.abs(Math.log(v / ohms));
    if (e < err) { err = e; best = v; }
  }
  return +best.toPrecision(3);
}
/** Smallest E24 value that is not below `ohms` (so an LED never gets more than the design current). */
export function nextEUp(ohms: number): number {
  const dec = Math.floor(Math.log10(ohms)) - 1;
  for (const d of [dec, dec + 1]) for (const b of E24) {
    const v = +(b * 10 ** d).toPrecision(3);
    if (v >= ohms * (1 - 1e-9)) return v;
  }
  return ohms;
}
/** Engineering notation: 4700 → "4.7 k". */
export function eng(v: number, digits = 4): string {
  if (!Number.isFinite(v)) return '—';
  if (v === 0) return '0 ';
  const P = ['f', 'p', 'n', 'µ', 'm', '', 'k', 'M', 'G', 'T'];
  const e = Math.max(-5, Math.min(4, Math.floor(Math.log10(Math.abs(v)) / 3)));
  return `${+(v / 10 ** (e * 3)).toPrecision(digits)} ${P[e + 5]}`;
}

// ── DC / AC basics ──
export const dividerOut = (vin: number, r1: number, r2: number, rLoad = Infinity) => {
  const lower = Number.isFinite(rLoad) ? (r2 * rLoad) / (r2 + rLoad) : r2;
  const vout = (vin * lower) / (r1 + lower);
  return { vout, current: vin / (r1 + lower), power: (vin * vin) / (r1 + lower), unloaded: (vin * r2) / (r1 + r2) };
};
export function ledResistor(vs: number, vf: number, mA: number, count = 1) {
  const drop = vs - vf * count;
  if (drop <= 0) throw new Error('Supply voltage must exceed the total LED forward voltage');
  const i = mA / 1000;
  const r = drop / i;
  const std = nextEUp(r);
  return { r, standard: +std.toPrecision(3), powerR: drop * i, actualmA: (drop / std) * 1000, powerStd: (drop * drop) / std };
}
export const seriesSum = (v: number[]) => v.reduce((a, b) => a + b, 0);
export const parallelSum = (v: number[]) => (v.some((x) => x === 0) ? 0 : 1 / v.reduce((a, b) => a + 1 / b, 0));
export const rcCutoff = (r: number, c: number) => 1 / (2 * Math.PI * r * c);
export const rlCutoff = (r: number, l: number) => r / (2 * Math.PI * l);
export const xC = (f: number, c: number) => 1 / (2 * Math.PI * f * c);
export const xL = (f: number, l: number) => 2 * Math.PI * f * l;
export const resonance = (l: number, c: number) => 1 / (2 * Math.PI * Math.sqrt(l * c));
/** Fraction of final value reached after t for a first-order RC/RL step response. */
export const chargeFraction = (t: number, tau: number) => 1 - Math.exp(-t / tau);

export const dbmToW = (dbm: number) => 10 ** (dbm / 10) / 1000;
export const wToDbm = (w: number) => 10 * Math.log10(w * 1000);
export const dbPower = (ratio: number) => 10 * Math.log10(ratio);
export const dbVoltage = (ratio: number) => 20 * Math.log10(ratio);
/** RMS volts across `z` ohms for a power in watts. */
export const wToVrms = (w: number, z = 50) => Math.sqrt(w * z);

// ── Wire ──
/** AWG diameter in mm: d = 0.127 · 92^((36−n)/39). 0000 = −3. */
export const awgDiameterMm = (n: number) => 0.127 * 92 ** ((36 - n) / 39);
export const awgAreaMm2 = (n: number) => (Math.PI / 4) * awgDiameterMm(n) ** 2;
/** Copper resistance in ohms per metre at temperature °C (ρ20 = 1.724e-8 Ω·m, α = 0.00393/K). */
export const awgOhmPerM = (n: number, tempC = 20) => ((1.724e-8 * (1 + 0.00393 * (tempC - 20))) / (awgAreaMm2(n) * 1e-6));
/** NEC 310.16 copper, 75 °C column, ≤3 conductors in raceway, 30 °C ambient. Keyed by AWG (0 = 1/0 … −3 = 4/0). */
export const AMPACITY_75C: Record<number, number> = { 14: 20, 12: 25, 10: 35, 8: 50, 6: 65, 4: 85, 3: 100, 2: 115, 1: 130, 0: 150, [-1]: 175, [-2]: 200, [-3]: 230 };
/** Chassis-wiring guide for small gauges (free air, short runs) — conservative common practice, not a code value. */
export const CHASSIS_AMPS: Record<number, number> = { 16: 13, 18: 10, 20: 7, 22: 5, 24: 3.5, 26: 2.2, 28: 1.4, 30: 0.86 };
export const awgLabel = (n: number) => (n > 0 ? String(n) : `${1 - n}/0`);
/** Round-trip DC (or single-phase) voltage drop over a one-way length. */
export function voltageDrop(awg: number, amps: number, oneWayM: number, volts: number, tempC = 20) {
  const r = awgOhmPerM(awg, tempC) * oneWayM * 2;
  const drop = amps * r;
  return { resistance: r, drop, percent: (drop / volts) * 100, loss: amps * amps * r, atLoad: volts - drop };
}
/** Smallest gauge (largest AWG number) in the table that keeps drop within `maxPercent`. */
export function gaugeForDrop(amps: number, oneWayM: number, volts: number, maxPercent: number): number | null {
  const all = [30, 28, 26, 24, 22, 20, 18, 16, 14, 12, 10, 8, 6, 4, 3, 2, 1, 0, -1, -2, -3];
  for (const g of all) {
    const amp = AMPACITY_75C[g] ?? CHASSIS_AMPS[g];
    if (amp >= amps && voltageDrop(g, amps, oneWayM, volts).percent <= maxPercent) return g;
  }
  return null;
}

// ── Generator ──
export interface Load { name: string; watts: number; surge: number; qty: number; on: boolean }
/** Running watts = sum of loads; starting watts = running + the single largest extra surge (motors rarely start together). */
export function generatorSizing(loads: Load[], headroom = 0.2) {
  const act = loads.filter((l) => l.on && l.qty > 0 && l.watts > 0);
  const running = act.reduce((a, l) => a + l.watts * l.qty, 0);
  const extra = Math.max(0, ...act.map((l) => Math.max(0, l.surge - l.watts)));
  const starting = running + extra;
  return { running, starting, recommendedRunning: running * (1 + headroom), recommended: Math.max(running * (1 + headroom), starting) };
}
export const FUELS = {
  gasoline: { l: 'Gasoline', kWhPerL: 8.9, eff: 0.18 },
  diesel: { l: 'Diesel', kWhPerL: 10.0, eff: 0.28 },
  propane: { l: 'Propane (liquid)', kWhPerL: 7.1, eff: 0.2 },
} as const;
export type FuelKind = keyof typeof FUELS;
/**
 * Fuel burn in litres/hour at a given electrical load. Model: consumption is linear in load with a
 * no-load floor of 30 % of the full-load rate (typical of small fixed-speed sets);
 * full-load rate = rated kW / (energy density × full-load efficiency).
 */
export function generatorBurn(ratedW: number, loadW: number, fuel: FuelKind, effFull: number = FUELS[fuel].eff) {
  const full = ratedW / 1000 / (FUELS[fuel].kWhPerL * effFull);
  const frac = Math.max(0, Math.min(1.1, loadW / ratedW));
  const lph = full * (0.3 + 0.7 * frac);
  return { lph, fullLph: full, loadFraction: loadW / ratedW, kWhPerL: loadW / 1000 / lph };
}

// ── Battery bank simulation ──
export interface BankSim { hours: number[]; soc: number[]; solarW: number[]; loadW: number[]; firstEmpty: number | null; minSoc: number; endSoc: number; solarWh: number; loadWh: number; wastedWh: number; unservedWh: number }
/**
 * Hour-by-hour energy balance. Solar follows a half-sine between sunrise and sunset scaled so the daily
 * total equals panelW × peakSunHours × derate. Charging and discharging each lose (1 − efficiency).
 */
export function simulateBank(o: { capacityWh: number; startSoc: number; minSocPct: number; hoursTotal: number; startHour: number; loadByHour: number[]; panelW: number; peakSunHours: number; derate: number; sunrise: number; sunset: number; chargeEff: number; dischargeEff: number }): BankSim {
  const steps = o.hoursTotal * 4, dt = 0.25;
  const floor = (o.capacityWh * o.minSocPct) / 100;
  let e = (o.capacityWh * o.startSoc) / 100;
  const out: BankSim = { hours: [], soc: [], solarW: [], loadW: [], firstEmpty: null, minSoc: o.startSoc, endSoc: o.startSoc, solarWh: 0, loadWh: 0, wastedWh: 0, unservedWh: 0 };
  const dayLen = Math.max(0.1, o.sunset - o.sunrise);
  const peak = (o.panelW * o.peakSunHours * o.derate * Math.PI) / (2 * dayLen);
  for (let s = 0; s <= steps; s++) {
    const t = s * dt;
    const clock = (o.startHour + t) % 24;
    const sun = clock > o.sunrise && clock < o.sunset ? peak * Math.sin((Math.PI * (clock - o.sunrise)) / dayLen) : 0;
    const load = o.loadByHour[Math.floor(clock) % 24] ?? 0;
    out.hours.push(t); out.soc.push((e / o.capacityWh) * 100); out.solarW.push(sun); out.loadW.push(load);
    if (s === steps) break;
    const net = sun - load;
    if (net >= 0) {
      const room = o.capacityWh - e;
      const add = Math.min(room, net * dt * o.chargeEff);
      e += add;
      out.wastedWh += net * dt - add / o.chargeEff;
    } else {
      const need = (-net * dt) / o.dischargeEff;
      const take = Math.min(e - floor, need);
      e -= Math.max(0, take);
      if (take < need - 1e-9) {
        out.unservedWh += (need - Math.max(0, take)) * o.dischargeEff;
        if (out.firstEmpty === null) out.firstEmpty = t;
      }
    }
    out.solarWh += sun * dt; out.loadWh += load * dt;
    out.minSoc = Math.min(out.minSoc, (e / o.capacityWh) * 100);
  }
  out.endSoc = (e / o.capacityWh) * 100;
  return out;
}
/** Inverter input for an AC load, including idle draw. */
export function inverterDraw(acW: number, effPct: number, idleW: number, battV: number) {
  const dcW = acW / (effPct / 100) + idleW;
  return { dcW, amps: dcW / battV, lossW: dcW - acW, overallEff: acW > 0 ? (acW / dcW) * 100 : 0 };
}

// ── Aviation (ISA model; planning aid only) ──
export const inHgToHpa = (v: number) => v * 33.8638866667;
/** Pressure altitude in feet from field elevation and altimeter setting (hPa). */
export const pressureAltitudeFt = (elevFt: number, qnhHpa: number) => elevFt + 145366.45 * (1 - (qnhHpa / 1013.25) ** 0.190284);
export const isaTempC = (paFt: number) => 15 - 1.9812 * (paFt / 1000);
/** Station pressure (hPa) at a pressure altitude in the ISA troposphere. */
const pressureAt = (paFt: number) => 1013.25 * (1 - 6.8755856e-6 * paFt) ** 5.2558797;
/** Saturation vapour pressure (hPa), Tetens. */
const satVp = (tC: number) => 6.1078 * 10 ** ((7.5 * tC) / (237.3 + tC));
/** Density altitude in feet. With a dew point the air is treated as moist (virtual temperature). */
export function densityAltitudeFt(paFt: number, oatC: number, dewC?: number) {
  const p = pressureAt(paFt);
  const tK = oatC + 273.15;
  const e = dewC === undefined ? 0 : satVp(dewC);
  const rho = ((p - e) * 100) / (287.05 * tK) + (e * 100) / (461.495 * tK);
  const da = (1 - (rho / 1.225) ** 0.234969) / 6.8755856e-6;
  return { da, rho, sigma: rho / 1.225, isaDev: oatC - isaTempC(paFt), rule: paFt + 118.8 * (oatC - isaTempC(paFt)) };
}
/** True airspeed (kt) from calibrated airspeed (kt), pressure altitude and OAT; compressible-flow relation. */
export function trueAirspeedKt(casKt: number, paFt: number, oatC: number) {
  const a0 = 661.4786;
  const delta = pressureAt(paFt) / 1013.25;
  const qc = (1 + 0.2 * (casKt / a0) ** 2) ** 3.5 - 1;
  const mach = Math.sqrt(5 * ((qc / delta + 1) ** (2 / 7) - 1));
  const a = a0 * Math.sqrt((oatC + 273.15) / 288.15);
  return { tas: mach * a, mach, eas: a0 * mach * Math.sqrt(delta) };
}
/** Wind components for a runway heading. Positive headwind is on the nose; positive crosswind is from the right. */
export function windComponents(runwayDeg: number, windFromDeg: number, windKt: number) {
  const a = ((windFromDeg - runwayDeg) * Math.PI) / 180;
  return { headwind: windKt * Math.cos(a), crosswind: windKt * Math.sin(a), angle: ((((windFromDeg - runwayDeg) % 360) + 540) % 360) - 180 };
}
/** Wind triangle: heading and groundspeed to fly a true course. Null when the wind exceeds what TAS can correct. */
export function windTriangle(courseDeg: number, tasKt: number, windFromDeg: number, windKt: number) {
  const rel = ((windFromDeg - courseDeg) * Math.PI) / 180;
  const sinWca = (windKt * Math.sin(rel)) / tasKt;
  if (Math.abs(sinWca) > 1) return null;
  const wca = Math.asin(sinWca);
  const gs = tasKt * Math.cos(wca) - windKt * Math.cos(rel);
  if (gs <= 0) return null;
  return { wca: (wca * 180) / Math.PI, heading: (((courseDeg + (wca * 180) / Math.PI) % 360) + 360) % 360, groundspeed: gs };
}
/** Top of descent: distance and time before the fix to start down. */
export function topOfDescent(altToLoseFt: number, gsKt: number, o: { angleDeg?: number; fpm?: number }) {
  if (o.fpm) {
    const min = altToLoseFt / o.fpm;
    return { nm: (gsKt * min) / 60, minutes: min, fpm: o.fpm, angle: (Math.atan(o.fpm / (gsKt * 101.2686)) * 180) / Math.PI };
  }
  const angle = o.angleDeg ?? 3;
  const nm = altToLoseFt / (Math.tan((angle * Math.PI) / 180) * 6076.115);
  return { nm, minutes: (nm / gsKt) * 60, fpm: gsKt * 101.2686 * Math.tan((angle * Math.PI) / 180), angle };
}
export function endurance(usableFuel: number, burnPerHour: number, reserveMin: number, gsKt: number) {
  const total = usableFuel / burnPerHour;
  const avail = Math.max(0, total - reserveMin / 60);
  return { totalH: total, availH: avail, rangeNm: avail * gsKt, reserveFuel: (burnPerHour * reserveMin) / 60 };
}
