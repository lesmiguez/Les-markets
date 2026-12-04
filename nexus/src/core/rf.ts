/**
 * Radio-frequency maths. Pure functions, SI units unless the name says otherwise.
 * Formulas are the standard engineering approximations; each states its assumption.
 */

export const C = 299_792_458; // m/s

/** Free-space wavelength in metres. */
export const wavelengthM = (mhz: number) => C / (mhz * 1e6);
export const freqMHz = (metres: number) => C / metres / 1e6;

// ── Antenna element lengths ──────────────────────────────────

/**
 * End effect shortens a thin-wire resonant element by about 5 % (the "468/f feet" rule
 * is 0.5 λ × 0.951). `vf` is an additional velocity factor for insulated wire (≈0.95–0.98)
 * or 1 for bare wire.
 */
export const K_END = 0.951;

export interface AntennaLengths {
  /** Free-space wavelength, m. */
  lambda: number;
  /** Half-wave dipole, tip to tip, m. */
  dipole: number;
  /** One leg of the dipole, m. */
  dipoleLeg: number;
  /** Quarter-wave vertical radiator, m. */
  quarterVertical: number;
  /** Ground-plane radials (≈5 % longer than the radiator), m. */
  radial: number;
  /** 5/8-wave vertical radiator, m (needs a matching coil). */
  fiveEighths: number;
  /** Full-wave loop perimeter (1005/f ft rule), m. */
  loop: number;
  /** J-pole: long (3/4 λ) and short (1/4 λ) elements and spacing, m. */
  jpole: { long: number; short: number; gap: number; feed: number };
  /** 3-element Yagi starting dimensions (NBS-style), m. */
  yagi: { reflector: number; driven: number; director: number; spacingRD: number; spacingDD: number; boom: number };
}

export function antennaLengths(mhz: number, vf = 1): AntennaLengths {
  const lambda = wavelengthM(mhz);
  const k = K_END * vf;
  const dipole = (lambda / 2) * k;
  const quarter = (lambda / 4) * k;
  return {
    lambda,
    dipole,
    dipoleLeg: dipole / 2,
    quarterVertical: quarter,
    radial: quarter * 1.05,
    fiveEighths: lambda * 0.625 * k,
    loop: (306.3 / mhz) * vf,
    jpole: { long: lambda * 0.75 * k, short: quarter, gap: lambda * 0.02, feed: lambda * 0.025 },
    yagi: {
      reflector: lambda * 0.495,
      driven: lambda * 0.473,
      director: lambda * 0.44,
      spacingRD: lambda * 0.2,
      spacingDD: lambda * 0.2,
      boom: lambda * 0.4,
    },
  };
}

// ── Horizon and path geometry ────────────────────────────────

const EARTH_KM = 6371;

/**
 * Distance to the radio horizon in km for an antenna `hM` metres up.
 * k is the effective-earth-radius factor: 4/3 for a standard atmosphere, 1 for the
 * geometric (optical) horizon.
 */
export const horizonKm = (hM: number, k = 4 / 3) => Math.sqrt(2 * k * EARTH_KM * (Math.max(0, hM) / 1000));

/** Maximum line-of-sight path between two antennas, km. */
export const losRangeKm = (h1M: number, h2M: number, k = 4 / 3) => horizonKm(h1M, k) + horizonKm(h2M, k);

/** Radius of the n-th Fresnel zone, metres, at d1/d2 km from each end. */
export function fresnelRadiusM(mhz: number, d1Km: number, d2Km: number, n = 1): number {
  const d = d1Km + d2Km;
  if (d <= 0) return 0;
  return Math.sqrt((n * wavelengthM(mhz) * d1Km * 1000 * d2Km * 1000) / (d * 1000));
}

/** Height the earth's curvature rises into the path, metres, at d1/d2 km from each end. */
export const earthBulgeM = (d1Km: number, d2Km: number, k = 4 / 3) => ((d1Km * d2Km) / (2 * k * EARTH_KM)) * 1000;

// ── Loss and link budget ─────────────────────────────────────

/** Free-space path loss in dB (isotropic antennas, far field). */
export const fsplDb = (mhz: number, km: number) => 20 * Math.log10(km) + 20 * Math.log10(mhz) + 32.44778;

export interface LinkBudget {
  eirpDbm: number;
  pathLossDb: number;
  rxDbm: number;
  marginDb: number;
  /** Distance at which the margin reaches zero in free space, km. */
  maxKm: number;
}

/** All gains dBi, losses dB, powers dBm. Free space only — terrain and clutter add loss. */
export function linkBudget(p: { txDbm: number; txGain: number; txLoss: number; rxGain: number; rxLoss: number; mhz: number; km: number; sensDbm: number; extraLoss?: number }): LinkBudget {
  const eirpDbm = p.txDbm + p.txGain - p.txLoss;
  const pathLossDb = fsplDb(p.mhz, p.km) + (p.extraLoss ?? 0);
  const rxDbm = eirpDbm - pathLossDb + p.rxGain - p.rxLoss;
  const marginDb = rxDbm - p.sensDbm;
  const budget = eirpDbm + p.rxGain - p.rxLoss - p.sensDbm - (p.extraLoss ?? 0);
  const maxKm = 10 ** ((budget - 32.44778 - 20 * Math.log10(p.mhz)) / 20);
  return { eirpDbm, pathLossDb, rxDbm, marginDb, maxKm };
}

// ── Power and level conversions ──────────────────────────────

export const wattsToDbm = (w: number) => 10 * Math.log10(w * 1000);
export const dbmToWatts = (dbm: number) => 10 ** (dbm / 10) / 1000;
/** RMS volts across `z` ohms for a power in dBm. */
export const dbmToVolts = (dbm: number, z = 50) => Math.sqrt(dbmToWatts(dbm) * z);
export const dbmToMicrovolts = (dbm: number, z = 50) => dbmToVolts(dbm, z) * 1e6;
export const microvoltsToDbm = (uv: number, z = 50) => wattsToDbm((uv * 1e-6) ** 2 / z);
/** S-unit below 30 MHz (S9 = −73 dBm, 6 dB per unit); VHF convention is S9 = −93 dBm. */
export function sMeter(dbm: number, vhf = false): string {
  const s9 = vhf ? -93 : -73;
  if (dbm >= s9) return dbm - s9 < 0.5 ? 'S9' : `S9+${Math.round(dbm - s9)} dB`;
  return `S${Math.max(0, Math.round(9 - (s9 - dbm) / 6))}`;
}

/** EIRP is referenced to an isotropic radiator, ERP to a half-wave dipole (2.15 dB less). */
export const DIPOLE_DBI = 2.15;
export function radiatedPower(txWatts: number, gainDbi: number, lossDb: number): { eirpW: number; erpW: number; eirpDbm: number } {
  const eirpDbm = wattsToDbm(txWatts) + gainDbi - lossDb;
  return { eirpDbm, eirpW: dbmToWatts(eirpDbm), erpW: dbmToWatts(eirpDbm - DIPOLE_DBI) };
}

// ── Match ────────────────────────────────────────────────────

export interface Match {
  vswr: number;
  /** Reflection coefficient magnitude 0–1. */
  gamma: number;
  returnLossDb: number;
  mismatchLossDb: number;
  reflectedPct: number;
}
export function matchFromVswr(vswr: number): Match {
  const v = Math.max(1, vswr);
  const gamma = (v - 1) / (v + 1);
  return {
    vswr: v,
    gamma,
    returnLossDb: gamma === 0 ? Infinity : -20 * Math.log10(gamma),
    mismatchLossDb: -10 * Math.log10(1 - gamma * gamma),
    reflectedPct: gamma * gamma * 100,
  };
}
export const matchFromReturnLoss = (rlDb: number): Match => {
  const gamma = 10 ** (-Math.abs(rlDb) / 20);
  return matchFromVswr((1 + gamma) / (1 - gamma));
};
export const vswrFromPower = (fwdW: number, refW: number) => {
  const g = Math.sqrt(Math.max(0, refW) / fwdW);
  return g >= 1 ? Infinity : (1 + g) / (1 - g);
};

// ── Coaxial cable ────────────────────────────────────────────

export interface Coax {
  id: string;
  name: string;
  /** Velocity factor. */
  vf: number;
  /** Ohms. */
  z: number;
  /** Matched loss model, dB per 100 m: k1·√f + k2·f with f in MHz. */
  k1: number;
  k2: number;
  note: string;
}

/**
 * Coefficients fitted to typical manufacturer attenuation tables (dB/100 ft at 10–1000 MHz,
 * converted to per 100 m). Real cable varies by maker and age; treat results as ±10 %.
 */
export const COAX: Coax[] = [
  { id: 'rg174', name: 'RG-174', vf: 0.66, z: 50, k1: 2.79, k2: 0.0334, note: 'Thin patch cable; short jumpers only' },
  { id: 'rg58', name: 'RG-58', vf: 0.66, z: 50, k1: 1.29, k2: 0.0148, note: 'Light duty HF / mobile' },
  { id: 'rg8x', name: 'RG-8X', vf: 0.78, z: 50, k1: 1.10, k2: 0.0085, note: 'Common HF and short VHF runs' },
  { id: 'rg213', name: 'RG-213 / RG-8', vf: 0.66, z: 50, k1: 0.59, k2: 0.0079, note: 'General purpose, HF through VHF' },
  { id: 'lmr240', name: 'LMR-240', vf: 0.84, z: 50, k1: 0.79, k2: 0.0011, note: 'Low loss, RG-8X size' },
  { id: 'lmr400', name: 'LMR-400', vf: 0.85, z: 50, k1: 0.40, k2: 0.0009, note: 'Low loss; standard for VHF/UHF base stations' },
  { id: 'lmr600', name: 'LMR-600', vf: 0.87, z: 50, k1: 0.25, k2: 0.0005, note: 'Very low loss, stiff' },
  { id: 'hl78', name: '7/8" hardline', vf: 0.89, z: 50, k1: 0.12, k2: 0.0004, note: 'Repeater and tower feedlines' },
  { id: 'rg6', name: 'RG-6 (75 Ω)', vf: 0.83, z: 75, k1: 0.62, k2: 0.0026, note: 'TV / satellite / SDR receive' },
];

/** Matched-line loss in dB for a run of `metres`. */
export const coaxLossDb = (c: Coax, mhz: number, metres: number) => (c.k1 * Math.sqrt(mhz) + c.k2 * mhz) * (metres / 100);

/** Extra loss from standing waves on a lossy line (ARRL Antenna Book form). */
export function totalLineLossDb(matchedDb: number, vswrAtLoad: number): number {
  const g = (Math.max(1, vswrAtLoad) - 1) / (Math.max(1, vswrAtLoad) + 1);
  const a = 10 ** (matchedDb / 10);
  return 10 * Math.log10((a * a - g * g) / (a * (1 - g * g)));
}

/** Physical length of an electrical fraction of a wavelength in a cable, metres. */
export const cableSectionM = (mhz: number, fraction: number, vf: number) => wavelengthM(mhz) * fraction * vf;

// ── Repeater and tone reference ──────────────────────────────

export interface RepeaterBand {
  band: string;
  from: number;
  to: number;
  offsetMHz: number;
  rule: string;
}
/** Conventional US amateur repeater splits. Local band plans override these. */
export const REPEATER_SPLITS: RepeaterBand[] = [
  { band: '10 m', from: 29.5, to: 29.7, offsetMHz: 0.1, rule: 'Output 29.62–29.68, input 100 kHz lower' },
  { band: '6 m', from: 51, to: 54, offsetMHz: 0.5, rule: 'Input 500 kHz lower (1 MHz in some regions)' },
  { band: '2 m', from: 144, to: 148, offsetMHz: 0.6, rule: '+ for 146.01–146.37 and 147.00–147.39; − for 145.1–145.5, 146.61–146.97 and 147.6–147.99' },
  { band: '1.25 m', from: 222, to: 225, offsetMHz: 1.6, rule: 'Input 1.6 MHz lower' },
  { band: '70 cm', from: 420, to: 450, offsetMHz: 5, rule: 'Usually + in 442–445 MHz, − in 447–450 MHz; varies by region' },
  { band: '33 cm', from: 902, to: 928, offsetMHz: 12, rule: 'Input 12 MHz lower (25 MHz in some plans)' },
  { band: '23 cm', from: 1240, to: 1300, offsetMHz: 12, rule: 'Input 12 MHz lower (20 MHz in some plans)' },
  { band: 'GMRS', from: 462.55, to: 462.725, offsetMHz: 5, rule: 'Input exactly 5 MHz higher (467.xxx)' },
];

/** Conventional offset for a repeater output frequency; null where no convention applies. */
export function repeaterOffset(outMHz: number): { band: string; inputMHz: number; shift: '+' | '−'; rule: string } | null {
  const b = REPEATER_SPLITS.find((x) => outMHz >= x.from && outMHz <= x.to);
  if (!b) return null;
  let plus = false;
  // 2 m: 146.01–146.37 and 147.00–147.39 are +; 145.1–145.5, 146.61–146.97 and 147.6–147.99 are −.
  if (b.band === '2 m') plus = (outMHz >= 146 && outMHz < 146.4) || (outMHz >= 147 && outMHz < 147.4);
  else if (b.band === '70 cm') plus = outMHz < 445;
  else if (b.band === 'GMRS') plus = true;
  return { band: b.band, inputMHz: +(outMHz + (plus ? 1 : -1) * b.offsetMHz).toFixed(4), shift: plus ? '+' : '−', rule: b.rule };
}

/** EIA standard CTCSS tones, Hz. */
export const CTCSS_TONES = [67.0, 69.3, 71.9, 74.4, 77.0, 79.7, 82.5, 85.4, 88.5, 91.5, 94.8, 97.4, 100.0, 103.5, 107.2, 110.9, 114.8, 118.8, 123.0, 127.3, 131.8, 136.5, 141.3, 146.2, 151.4, 156.7, 162.2, 167.9, 173.8, 179.9, 186.2, 192.8, 203.5, 210.7, 218.1, 225.7, 233.6, 241.8, 250.3];

// ── Ionosphere rules of thumb ────────────────────────────────

/**
 * Daytime critical frequency foF2 (MHz) from the 10.7 cm flux and solar zenith angle.
 * A deliberately coarse empirical estimate — real foF2 depends on season, latitude and
 * geomagnetic history. Used only to label bands "likely open / marginal / closed".
 */
export function estimateFoF2(f107: number, solarElevationDeg: number): number {
  const ssn = Math.max(0, (f107 - 63.7) / 0.727); // approximate inversion of the F10.7–SSN relation
  const day = 4.5 + 0.045 * ssn; // overhead-sun value
  const night = 2.6 + 0.012 * ssn;
  const s = Math.max(0, Math.sin((Math.max(0, solarElevationDeg) * Math.PI) / 180));
  // Residual night-time ionisation decays slowly; blend through twilight.
  const tw = Math.max(0, Math.min(1, (solarElevationDeg + 12) / 12));
  return night + (day - night) * Math.max(Math.sqrt(s), tw * 0.35);
}

/** Maximum usable frequency for a single F2 hop of `km` (secant law, 300 km layer height). */
export function mufForPath(foF2: number, km: number, layerKm = 300): number {
  const half = Math.min(km, 4000) / 2;
  const theta = half / EARTH_KM; // central half-angle
  // Angle of incidence at the layer for a curved earth.
  const sinI = (EARTH_KM * Math.sin(theta)) / Math.sqrt(EARTH_KM ** 2 + (EARTH_KM + layerKm) ** 2 - 2 * EARTH_KM * (EARTH_KM + layerKm) * Math.cos(theta));
  const cosI = Math.sqrt(Math.max(1e-6, 1 - sinI * sinI));
  return foF2 / cosI;
}

/**
 * Highest frequency affected by 1 dB of D-layer absorption at the sub-solar point
 * for a GOES long-channel X-ray flux (W/m²) — the relation NOAA's D-RAP model uses.
 */
export const drapHafMHz = (xrayFlux: number) => (xrayFlux > 0 ? Math.max(0, 10 * Math.log10(xrayFlux) + 65) : 0);
