/**
 * Financial mathematics used by the Markets module. Pure functions, no I/O.
 * Rates are decimals (0.05 = 5 %) unless a name says "Pct".
 */

// ── Time value of money ──────────────────────────────────────

export interface GrowthPoint {
  year: number;
  /** Nominal balance. */
  balance: number;
  /** Cumulative contributions including the starting amount. */
  contributed: number;
  /** Balance in today's money (deflated by inflation). */
  real: number;
}

/** Compound growth with level monthly contributions (end of month), monthly compounding. */
export function compoundGrowth(o: { start: number; monthly: number; annualRate: number; years: number; inflation?: number; contributionGrowth?: number }): GrowthPoint[] {
  const out: GrowthPoint[] = [{ year: 0, balance: o.start, contributed: o.start, real: o.start }];
  const r = o.annualRate / 12;
  let bal = o.start, put = o.start, m = o.monthly;
  for (let y = 1; y <= Math.max(0, Math.round(o.years)); y++) {
    for (let k = 0; k < 12; k++) {
      bal = bal * (1 + r) + m;
      put += m;
    }
    m *= 1 + (o.contributionGrowth ?? 0);
    out.push({ year: y, balance: bal, contributed: put, real: bal / (1 + (o.inflation ?? 0)) ** y });
  }
  return out;
}

export const futureValue = (pv: number, rate: number, years: number) => pv * (1 + rate) ** years;
export const presentValue = (fv: number, rate: number, years: number) => fv / (1 + rate) ** years;
/** Compound annual growth rate between two values. */
export const cagr = (begin: number, end: number, years: number) => (begin > 0 && years > 0 ? (end / begin) ** (1 / years) - 1 : NaN);
/** Exact doubling time in years, and the rule-of-72 approximation. */
export const doublingYears = (rate: number) => ({ exact: rate > 0 ? Math.log(2) / Math.log(1 + rate) : Infinity, rule72: rate > 0 ? 72 / (rate * 100) : Infinity });
/** Fisher relation: real return from nominal return and inflation. */
export const realRate = (nominal: number, inflation: number) => (1 + nominal) / (1 + inflation) - 1;

// ── Loans ────────────────────────────────────────────────────

export interface AmortRow {
  n: number;
  payment: number;
  interest: number;
  principal: number;
  balance: number;
}
export interface Amortization {
  /** Scheduled payment without extras. */
  payment: number;
  rows: AmortRow[];
  totalInterest: number;
  totalPaid: number;
  months: number;
}

export function levelPayment(principal: number, annualRate: number, months: number): number {
  if (months <= 0) return NaN;
  const r = annualRate / 12;
  return r === 0 ? principal / months : (principal * r) / (1 - (1 + r) ** -months);
}

/** Fixed-rate amortisation with an optional extra principal payment each month. */
export function amortize(principal: number, annualRate: number, months: number, extraMonthly = 0): Amortization {
  const payment = levelPayment(principal, annualRate, months);
  const r = annualRate / 12;
  const rows: AmortRow[] = [];
  let bal = principal, totalInterest = 0, totalPaid = 0;
  for (let n = 1; n <= months * 2 && bal > 0.005; n++) {
    const interest = bal * r;
    let pay = payment + extraMonthly;
    if (pay <= interest) break; // never amortises
    if (pay > bal + interest) pay = bal + interest;
    const princ = pay - interest;
    bal = Math.max(0, bal - princ);
    totalInterest += interest;
    totalPaid += pay;
    rows.push({ n, payment: pay, interest, principal: princ, balance: bal });
  }
  return { payment, rows, totalInterest, totalPaid, months: rows.length };
}

// ── Bonds ────────────────────────────────────────────────────

export interface BondResult {
  price: number;
  /** Macaulay duration, years. */
  macaulay: number;
  /** Modified duration, years. */
  modified: number;
  convexity: number;
  /** Price change for +1 bp, per 100 face. */
  dv01: number;
  currentYield: number;
}

/** Price per `face` of a fixed-coupon bond on a coupon date (no accrued interest). */
export function bondPrice(o: { face?: number; coupon: number; ytm: number; years: number; freq?: number }): BondResult {
  const face = o.face ?? 100, f = o.freq ?? 2;
  const n = Math.max(1, Math.round(o.years * f));
  const c = (face * o.coupon) / f, y = o.ytm / f;
  let price = 0, wt = 0, cx = 0;
  for (let k = 1; k <= n; k++) {
    const cf = c + (k === n ? face : 0);
    const pv = cf / (1 + y) ** k;
    price += pv;
    wt += (k / f) * pv;
    cx += (cf * k * (k + 1)) / (1 + y) ** (k + 2);
  }
  const macaulay = wt / price;
  const modified = macaulay / (1 + y);
  return { price, macaulay, modified, convexity: cx / (price * f * f), dv01: (modified * price) / 10000, currentYield: (face * o.coupon) / price };
}

/** Yield to maturity for a given clean price, by bisection. */
export function bondYield(o: { face?: number; coupon: number; price: number; years: number; freq?: number }): number {
  let lo = -0.5, hi = 2;
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2;
    if (bondPrice({ ...o, ytm: mid }).price > o.price) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Treasury bill: bank-discount rate ↔ price ↔ bond-equivalent (investment) yield. */
export function tbill(o: { days: number; discount?: number; price?: number; face?: number }): { price: number; discount: number; bey: number } {
  const face = o.face ?? 100;
  const price = o.price ?? face * (1 - ((o.discount ?? 0) * o.days) / 360);
  const discount = ((face - price) / face) * (360 / o.days);
  const bey = ((face - price) / price) * (365 / o.days);
  return { price, discount, bey };
}

// ── Trading ──────────────────────────────────────────────────

/** Position size from account risk and stop distance. */
export function positionSize(o: { account: number; riskPct: number; entry: number; stop: number; target?: number }): { riskAmount: number; perUnit: number; units: number; notional: number; rr: number | null; breakevenWinRate: number | null } {
  const riskAmount = o.account * (o.riskPct / 100);
  const perUnit = Math.abs(o.entry - o.stop);
  const units = perUnit > 0 ? riskAmount / perUnit : 0;
  const rr = o.target !== undefined && perUnit > 0 ? Math.abs(o.target - o.entry) / perUnit : null;
  return { riskAmount, perUnit, units, notional: units * o.entry, rr, breakevenWinRate: rr !== null ? 1 / (1 + rr) : null };
}

/** Standard normal CDF (Abramowitz–Stegun 7.1.26, |error| < 7.5e-8). */
export function normCdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804014327 * Math.exp((-x * x) / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - p : p;
}
const normPdf = (x: number) => 0.3989422804014327 * Math.exp((-x * x) / 2);

export interface OptionResult {
  call: number;
  put: number;
  d1: number;
  d2: number;
  callDelta: number;
  putDelta: number;
  gamma: number;
  /** Per 1 volatility point (0.01). */
  vega: number;
  /** Per calendar day. */
  callTheta: number;
  putTheta: number;
  /** Per 1 rate point (0.01). */
  callRho: number;
  putRho: number;
}

/** Black–Scholes–Merton European option values and Greeks (continuous dividend yield q). */
export function blackScholes(o: { spot: number; strike: number; years: number; vol: number; rate: number; q?: number }): OptionResult {
  const { spot: S, strike: K, years: T, vol: v, rate: r } = o;
  const q = o.q ?? 0;
  if (!(S > 0 && K > 0 && T > 0 && v > 0)) {
    const call = Math.max(0, S - K), put = Math.max(0, K - S);
    return { call, put, d1: NaN, d2: NaN, callDelta: S > K ? 1 : 0, putDelta: S < K ? -1 : 0, gamma: 0, vega: 0, callTheta: 0, putTheta: 0, callRho: 0, putRho: 0 };
  }
  const sq = v * Math.sqrt(T);
  const d1 = (Math.log(S / K) + (r - q + (v * v) / 2) * T) / sq;
  const d2 = d1 - sq;
  const eq = Math.exp(-q * T), er = Math.exp(-r * T);
  const call = S * eq * normCdf(d1) - K * er * normCdf(d2);
  const put = K * er * normCdf(-d2) - S * eq * normCdf(-d1);
  const common = (-S * eq * normPdf(d1) * v) / (2 * Math.sqrt(T));
  return {
    call, put, d1, d2,
    callDelta: eq * normCdf(d1),
    putDelta: -eq * normCdf(-d1),
    gamma: (eq * normPdf(d1)) / (S * sq),
    vega: (S * eq * normPdf(d1) * Math.sqrt(T)) / 100,
    callTheta: (common - r * K * er * normCdf(d2) + q * S * eq * normCdf(d1)) / 365,
    putTheta: (common + r * K * er * normCdf(-d2) - q * S * eq * normCdf(-d1)) / 365,
    callRho: (K * T * er * normCdf(d2)) / 100,
    putRho: (-K * T * er * normCdf(-d2)) / 100,
  };
}

// ── Retirement drawdown ──────────────────────────────────────

export interface DrawdownPoint {
  year: number;
  balance: number;
  withdrawal: number;
}
/** Constant real withdrawals (grown by inflation each year), taken at the start of each year. */
export function retirementDrawdown(o: { start: number; annualWithdrawal: number; annualReturn: number; inflation: number; years: number }): { path: DrawdownPoint[]; depletedYear: number | null } {
  const path: DrawdownPoint[] = [{ year: 0, balance: o.start, withdrawal: 0 }];
  let bal = o.start, w = o.annualWithdrawal, depletedYear: number | null = null;
  for (let y = 1; y <= o.years; y++) {
    const take = Math.min(bal, w);
    bal = (bal - take) * (1 + o.annualReturn);
    path.push({ year: y, balance: bal, withdrawal: take });
    if (bal <= 0 && depletedYear === null) depletedYear = y;
    w *= 1 + o.inflation;
  }
  return { path, depletedYear };
}

// ── Series statistics ────────────────────────────────────────

export type Obs = [string, number];

export function mean(v: number[]): number {
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN;
}
export function stdev(v: number[]): number {
  if (v.length < 2) return NaN;
  const m = mean(v);
  return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (v.length - 1));
}
/** Pearson correlation of two equal-length arrays. */
export function correlation(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (n < 3) return NaN;
  const ma = mean(a.slice(0, n)), mb = mean(b.slice(0, n));
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) {
    const x = a[i] - ma, y = b[i] - mb;
    sab += x * y; saa += x * x; sbb += y * y;
  }
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : NaN;
}

/**
 * Period-over-period changes on the dates two series share.
 * `mode` per series: 'pct' for price-like series, 'diff' for rates and spreads.
 */
export function alignedChanges(a: Obs[], b: Obs[], modeA: 'pct' | 'diff', modeB: 'pct' | 'diff', window: number): { x: number[]; y: number[] } {
  const mb = new Map(b);
  const pairs: [number, number][] = [];
  for (const [d, v] of a) {
    const w = mb.get(d);
    if (w !== undefined) pairs.push([v, w]);
  }
  const tail = pairs.slice(-(window + 1));
  const x: number[] = [], y: number[] = [];
  for (let i = 1; i < tail.length; i++) {
    const [a0, b0] = tail[i - 1], [a1, b1] = tail[i];
    const dx = modeA === 'pct' ? (a0 ? a1 / a0 - 1 : NaN) : a1 - a0;
    const dy = modeB === 'pct' ? (b0 ? b1 / b0 - 1 : NaN) : b1 - b0;
    if (Number.isFinite(dx) && Number.isFinite(dy)) { x.push(dx); y.push(dy); }
  }
  return { x, y };
}

/** Running drawdown from the prior peak, as negative fractions. */
export function drawdowns(obs: Obs[]): { series: Obs[]; max: number; maxDate: string; current: number; peakDate: string } {
  let peak = -Infinity, peakDate = '', max = 0, maxDate = '';
  const series: Obs[] = [];
  for (const [d, v] of obs) {
    if (v > peak) { peak = v; peakDate = d; }
    const dd = peak > 0 ? v / peak - 1 : 0;
    if (dd < max) { max = dd; maxDate = d; }
    series.push([d, dd]);
  }
  return { series, max, maxDate, current: series.length ? series[series.length - 1][1] : 0, peakDate };
}

/** Rebase a series to 100 at the first observation on or after `from`. */
export function rebase(obs: Obs[], from: string): Obs[] {
  const cut = obs.filter((o) => o[0] >= from);
  const base = cut[0]?.[1];
  return base ? cut.map(([d, v]) => [d, (v / base) * 100]) : [];
}

/** Last observation on or before an ISO date. */
export function valueOnOrBefore(obs: Obs[], date: string): Obs | null {
  for (let i = obs.length - 1; i >= 0; i--) if (obs[i][0] <= date) return obs[i];
  return null;
}

export type PerfPeriod = '1D' | '1W' | '1M' | '3M' | 'YTD' | '1Y';
const PERIOD_DAYS: Record<Exclude<PerfPeriod, '1D' | 'YTD'>, number> = { '1W': 7, '1M': 30, '3M': 91, '1Y': 365 };
/** Change over a period ending at the last observation. Returns a fraction ('pct') or a difference ('diff'). */
export function periodChange(obs: Obs[], period: PerfPeriod, mode: 'pct' | 'diff' = 'pct'): number | null {
  if (obs.length < 2) return null;
  const [lastDate, last] = obs[obs.length - 1];
  let base: Obs | null;
  if (period === '1D') base = obs[obs.length - 2];
  else if (period === 'YTD') base = valueOnOrBefore(obs, `${+lastDate.slice(0, 4) - 1}-12-31`);
  else base = valueOnOrBefore(obs, new Date(Date.parse(lastDate + 'T00:00:00Z') - PERIOD_DAYS[period] * 86400_000).toISOString().slice(0, 10));
  if (!base || base[0] === lastDate) return null;
  if (mode === 'diff') return last - base[1];
  return base[1] ? last / base[1] - 1 : null;
}

// ── Indicators ───────────────────────────────────────────────

export function sma(v: number[], n: number): (number | null)[] {
  const out: (number | null)[] = [];
  let sum = 0;
  for (let i = 0; i < v.length; i++) {
    sum += v[i];
    if (i >= n) sum -= v[i - n];
    out.push(i >= n - 1 ? sum / n : null);
  }
  return out;
}
export function ema(v: number[], n: number): (number | null)[] {
  const out: (number | null)[] = [];
  const k = 2 / (n + 1);
  let e: number | null = null;
  for (let i = 0; i < v.length; i++) {
    if (i < n - 1) out.push(null);
    else if (e === null) { e = mean(v.slice(0, n)); out.push(e); }
    else { e = v[i] * k + e * (1 - k); out.push(e); }
  }
  return out;
}
/** Wilder's RSI. */
export function rsi(v: number[], n = 14): (number | null)[] {
  const out: (number | null)[] = [null];
  let up = 0, down = 0;
  for (let i = 1; i < v.length; i++) {
    const ch = v[i] - v[i - 1];
    const g = Math.max(0, ch), l = Math.max(0, -ch);
    if (i <= n) {
      up += g; down += l;
      if (i === n) { up /= n; down /= n; out.push(down === 0 ? 100 : 100 - 100 / (1 + up / down)); }
      else out.push(null);
    } else {
      up = (up * (n - 1) + g) / n;
      down = (down * (n - 1) + l) / n;
      out.push(down === 0 ? 100 : 100 - 100 / (1 + up / down));
    }
  }
  return out;
}

// ── Portfolio backtest ───────────────────────────────────────

export interface BacktestResult {
  dates: string[];
  /** Portfolio value, starting at 100. */
  value: number[];
  totalReturn: number;
  cagr: number;
  /** Annualised volatility of period returns. */
  vol: number;
  maxDrawdown: number;
  rebalances: number;
}

/**
 * Fixed-weight portfolio over the dates all assets share, rebalanced every
 * `rebalanceEvery` observations (0 = never). No costs, taxes or dividends.
 */
export function backtest(assets: { obs: Obs[]; weight: number }[], rebalanceEvery = 0): BacktestResult | null {
  const live = assets.filter((a) => a.weight > 0 && a.obs.length > 2);
  if (!live.length) return null;
  const wsum = live.reduce((a, b) => a + b.weight, 0);
  const maps = live.map((a) => new Map(a.obs));
  const dates = live[0].obs.map((o) => o[0]).filter((d) => maps.every((m) => m.has(d)));
  if (dates.length < 3) return null;
  const px = (i: number, d: string) => maps[i].get(d)!;
  let units = live.map((a, i) => ((a.weight / wsum) * 100) / px(i, dates[0]));
  const value: number[] = [];
  let rebalances = 0;
  dates.forEach((d, k) => {
    const total = units.reduce((s, u, i) => s + u * px(i, d), 0);
    value.push(total);
    if (rebalanceEvery > 0 && k > 0 && k % rebalanceEvery === 0 && k < dates.length - 1) {
      units = live.map((a, i) => ((a.weight / wsum) * total) / px(i, d));
      rebalances++;
    }
  });
  const rets = value.slice(1).map((v, i) => v / value[i] - 1);
  const years = (Date.parse(dates[dates.length - 1]) - Date.parse(dates[0])) / (365.25 * 86400_000);
  const perYear = years > 0 ? rets.length / years : 252;
  const dd = drawdowns(dates.map((d, i) => [d, value[i]] as Obs));
  return { dates, value, totalReturn: value[value.length - 1] / 100 - 1, cagr: cagr(100, value[value.length - 1], years), vol: stdev(rets) * Math.sqrt(perYear), maxDrawdown: dd.max, rebalances };
}

// ── Scheduled events (rules) ─────────────────────────────────

/** First Friday of a month (the usual Employment Situation release day; BLS moves it around holidays). */
export function firstFriday(year: number, month1: number): string {
  const dow = new Date(Date.UTC(year, month1 - 1, 1)).getUTCDay();
  const day = 1 + ((5 - dow + 7) % 7);
  return `${year}-${String(month1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
/** Every Thursday in a date range (weekly jobless claims; shifts when Thursday is a federal holiday). */
export function thursdays(fromIso: string, count: number): string[] {
  const out: string[] = [];
  let t = Date.parse(fromIso + 'T00:00:00Z');
  while (new Date(t).getUTCDay() !== 4) t += 86400_000;
  for (let i = 0; i < count; i++, t += 7 * 86400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}
