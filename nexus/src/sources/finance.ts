import { defineSource, getJSON, Unconfigured, HttpError, type Source } from '../core/data';
import { createStore } from '../core/store';

/**
 * Financial data.
 *
 *  · Crypto            — Coinbase Exchange public market data (real-time, in-browser).
 *  · Indices, yields,
 *    commodities, macro — FRED daily/periodic series, collected by the scheduled
 *                         snapshot job (scripts/snapshot.mjs) because FRED does not
 *                         allow cross-origin reads. End-of-day / as published.
 *  · Equities          — optional, needs the user's own free API key (Finnhub or
 *                         Twelve Data). Without a key the watchlist is shown as
 *                         unavailable rather than filled with placeholder prices.
 */

// ── Snapshot (FRED) ──────────────────────────────────────────

export interface Series {
  id: string;
  name: string;
  unit: string;
  freq: 'D' | 'W' | 'M' | 'Q';
  group: string;
  /** [ISO date, value] ascending. */
  obs: [string, number][];
}
export interface MarketSnapshot {
  generated: number;
  source: string;
  series: Record<string, Series>;
  /** Scheduled releases; present only when the job has a FRED API key. */
  calendar?: { date: string; name: string }[];
  /** U.S. Treasury Fiscal Data, when the job could reach it: [date, total, held by public, intragovernmental] in USD. */
  treasury?: { source: string; debt: [string, number, number, number][] };
  errors?: string[];
}

export const snapshot = defineSource<MarketSnapshot>({
  id: 'fred-snapshot',
  label: 'Indices, yields, commodities, macro',
  provider: 'FRED — Federal Reserve Bank of St. Louis',
  home: 'https://fred.stlouisfed.org/',
  group: 'fin',
  kind: 'snapshot',
  ttl: 30 * 60_000,
  note: 'End-of-day and periodic series collected by the scheduled snapshot job. Values are as published by FRED, typically one business day behind.',
  async load({ signal, settings }) {
    const base = settings.gatewayUrl ? settings.gatewayUrl.replace(/\/$/, '') + '/markets.json' : `${import.meta.env.BASE_URL}data/markets.json`;
    try {
      const j = await getJSON<MarketSnapshot>(`${base}?t=${Math.floor(Date.now() / 300_000)}`, { signal });
      if (!j?.series) throw new Error('Snapshot file is malformed');
      return j;
    } catch (e) {
      if (e instanceof HttpError && e.status === 404) throw new Error('No market snapshot has been published yet — run the snapshot job (see README)');
      throw e;
    }
  },
});

export interface Point {
  date: string;
  value: number;
  prev: number | null;
  chg: number | null;
  pct: number | null;
}
export function latest(s: Series | undefined): Point | null {
  if (!s?.obs.length) return null;
  const [date, value] = s.obs[s.obs.length - 1];
  const prev = s.obs.length > 1 ? s.obs[s.obs.length - 2][1] : null;
  return { date, value, prev, chg: prev === null ? null : value - prev, pct: prev ? ((value - prev) / Math.abs(prev)) * 100 : null };
}
/** Year-over-year % change for index-level series (CPI, PCE). */
export function yoy(s: Series | undefined): { date: string; value: number } | null {
  if (!s || s.obs.length < 13) return null;
  const [date, v] = s.obs[s.obs.length - 1];
  const stepBack = s.freq === 'Q' ? 4 : 12;
  const base = s.obs[s.obs.length - 1 - stepBack]?.[1];
  return base ? { date, value: ((v - base) / base) * 100 } : null;
}
export const seriesValues = (s: Series | undefined, n?: number) => (s ? (n ? s.obs.slice(-n) : s.obs).map((o) => o[1]) : []);

export interface SentimentPart {
  id: string;
  label: string;
  score: number;
  reading: string;
  method: string;
}
export interface Sentiment {
  score: number;
  label: string;
  parts: SentimentPart[];
  asOf: string;
}
const clamp01 = (v: number) => Math.max(0, Math.min(100, v));
function percentile(values: number[], v: number) {
  if (!values.length) return 50;
  return (values.filter((x) => x <= v).length / values.length) * 100;
}

/**
 * Composite risk-appetite gauge, 0 (fear) – 100 (greed). Equal-weight mean of
 * whichever components have data; each component's formula is shown in the UI.
 */
export function sentiment(snap: MarketSnapshot | undefined): Sentiment | null {
  if (!snap) return null;
  const parts: SentimentPart[] = [];
  const vix = seriesValues(snap.series.VIXCLS, 252);
  if (vix.length > 60) {
    const v = vix[vix.length - 1];
    const p = percentile(vix, v);
    parts.push({ id: 'vol', label: 'Volatility', score: clamp01(100 - p), reading: `VIX ${v.toFixed(2)} · ${p.toFixed(0)}th pct of 1y`, method: '100 − percentile rank of the latest VIX close within the trailing 252 sessions.' });
  }
  const spx = seriesValues(snap.series.SP500, 252);
  if (spx.length >= 126) {
    const v = spx[spx.length - 1];
    const ma = spx.slice(-125).reduce((a, b) => a + b, 0) / 125;
    const d = ((v - ma) / ma) * 100;
    parts.push({ id: 'mom', label: 'Momentum', score: clamp01(50 + d * 5), reading: `S&P 500 ${d >= 0 ? '+' : ''}${d.toFixed(1)}% vs 125-day mean`, method: '50 + 5 × (% distance of the S&P 500 from its 125-session mean), clamped to 0–100 (±10% maps to the extremes).' });
    const roc = ((v - spx[spx.length - 21]) / spx[spx.length - 21]) * 100;
    parts.push({ id: 'roc', label: '20-day trend', score: clamp01(50 + roc * 6.25), reading: `S&P 500 ${roc >= 0 ? '+' : ''}${roc.toFixed(1)}% over 20 sessions`, method: '50 + 6.25 × (20-session % change of the S&P 500), clamped to 0–100 (±8% maps to the extremes).' });
  }
  const hy = seriesValues(snap.series.BAMLH0A0HYM2, 252);
  if (hy.length > 60) {
    const v = hy[hy.length - 1];
    const p = percentile(hy, v);
    parts.push({ id: 'credit', label: 'Credit stress', score: clamp01(100 - p), reading: `HY spread ${v.toFixed(2)}% · ${p.toFixed(0)}th pct of 1y`, method: '100 − percentile rank of the ICE BofA US High Yield option-adjusted spread within the trailing 252 sessions.' });
  }
  if (!parts.length) return null;
  const score = parts.reduce((a, p) => a + p.score, 0) / parts.length;
  const label = score < 25 ? 'Extreme fear' : score < 45 ? 'Fear' : score <= 55 ? 'Neutral' : score <= 75 ? 'Greed' : 'Extreme greed';
  const asOf = snap.series.SP500?.obs.at(-1)?.[0] ?? snap.series.VIXCLS?.obs.at(-1)?.[0] ?? '';
  return { score, label, parts, asOf };
}

// ── Exchange session (computed) ──────────────────────────────

function easter(y: number): [number, number] {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return [month, day];
}
const key = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
function nthDow(y: number, m: number, dow: number, n: number) {
  const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  return 1 + ((dow - first + 7) % 7) + (n - 1) * 7;
}
function lastDow(y: number, m: number, dow: number) {
  const last = new Date(Date.UTC(y, m, 0));
  return last.getUTCDate() - ((last.getUTCDay() - dow + 7) % 7);
}
function observed(y: number, m: number, d: number): string {
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const dt = new Date(Date.UTC(y, m - 1, d + (dow === 6 ? -1 : dow === 0 ? 1 : 0)));
  return key(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}
/** NYSE full-day holidays by rule. Unscheduled closures are not knowable here. */
export function nyseHolidays(y: number): Map<string, string> {
  const [em, ed] = easter(y);
  const gf = new Date(Date.UTC(y, em - 1, ed - 2));
  const m = new Map<string, string>();
  // New Year's Day on a Saturday is not observed on the preceding Friday.
  if (new Date(Date.UTC(y, 0, 1)).getUTCDay() !== 6) m.set(observed(y, 1, 1), "New Year's Day");
  m.set(key(y, 1, nthDow(y, 1, 1, 3)), 'Martin Luther King Jr. Day');
  m.set(key(y, 2, nthDow(y, 2, 1, 3)), "Washington's Birthday");
  m.set(key(gf.getUTCFullYear(), gf.getUTCMonth() + 1, gf.getUTCDate()), 'Good Friday');
  m.set(key(y, 5, lastDow(y, 5, 1)), 'Memorial Day');
  m.set(observed(y, 6, 19), 'Juneteenth');
  m.set(observed(y, 7, 4), 'Independence Day');
  m.set(key(y, 9, nthDow(y, 9, 1, 1)), 'Labor Day');
  m.set(key(y, 11, nthDow(y, 11, 4, 4)), 'Thanksgiving Day');
  m.set(observed(y, 12, 25), 'Christmas Day');
  return m;
}

export interface Session {
  state: 'open' | 'pre' | 'post' | 'closed';
  label: string;
  /** Next regular-session open or close. */
  next: number;
  nextLabel: string;
  holiday?: string;
}

function etParts(t: number) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', weekday: 'short', hour12: false }).formatToParts(t).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, min: +p.minute, dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) };
}

/** US equity session state from the exchange calendar (regular 09:30–16:00 ET). Early closes are not modelled. */
export function usSession(now = Date.now()): Session {
  const e = etParts(now);
  const mins = e.h * 60 + e.min;
  const isTrading = (y: number, m: number, d: number, dow: number) => dow !== 0 && dow !== 6 && !nyseHolidays(y).has(key(y, m, d));
  const holiday = nyseHolidays(e.y).get(key(e.y, e.m, e.d));
  const today = isTrading(e.y, e.m, e.d, e.dow);
  const minuteStart = now - (now % 60000);
  if (today && mins >= 570 && mins < 960) return { state: 'open', label: 'Regular session', next: minuteStart + (960 - mins) * 60000, nextLabel: 'closes' };
  let add = today && mins < 570 ? 0 : 1;
  for (; add < 10; add++) {
    const p = etParts(now + add * 86400000);
    if (isTrading(p.y, p.m, p.d, p.dow)) break;
  }
  // Minutes from now until 09:30 ET on the target day (DST-safe: compare ET wall clocks).
  const target = etParts(now + add * 86400000);
  let guess = now + add * 86400000;
  for (let i = 0; i < 3; i++) {
    const g = etParts(guess);
    const dayDiff = Math.round((Date.UTC(target.y, target.m - 1, target.d) - Date.UTC(g.y, g.m - 1, g.d)) / 86400000);
    guess += (dayDiff * 1440 + 570 - (g.h * 60 + g.min)) * 60000;
  }
  const next = guess - (guess % 60000);
  const state: Session['state'] = today && mins >= 240 && mins < 570 ? 'pre' : today && mins >= 960 && mins < 1200 ? 'post' : 'closed';
  return { state, label: state === 'pre' ? 'Pre-market' : state === 'post' ? 'After hours' : holiday ? `Closed — ${holiday}` : 'Closed', next, nextLabel: 'opens', holiday };
}

// ── Crypto (Coinbase Exchange) ───────────────────────────────

export interface CryptoQuote {
  symbol: string;
  price: number;
  open24h: number;
  high24h: number;
  low24h: number;
  volume24h: number;
  pct24h: number;
}

export const crypto = defineSource<CryptoQuote[]>({
  id: 'coinbase',
  label: 'Cryptocurrency spot',
  provider: 'Coinbase Exchange public market data',
  home: 'https://www.coinbase.com/advanced-trade',
  group: 'fin',
  kind: 'live',
  ttl: 60_000,
  variant: (s) => s.cryptos.join(','),
  note: 'Last trade on Coinbase USD pairs; 24-hour rolling statistics.',
  async load({ signal, settings }) {
    const res = await Promise.allSettled(settings.cryptos.map((sym) => getJSON(`https://api.exchange.coinbase.com/products/${sym}-USD/stats`, { signal })));
    const out: CryptoQuote[] = [];
    res.forEach((r, i) => {
      if (r.status !== 'fulfilled') return;
      const price = +r.value.last, open = +r.value.open;
      if (!Number.isFinite(price)) return;
      out.push({ symbol: settings.cryptos[i], price, open24h: open, high24h: +r.value.high, low24h: +r.value.low, volume24h: +r.value.volume, pct24h: open ? ((price - open) / open) * 100 : 0 });
    });
    if (!out.length) throw (res.find((r) => r.status === 'rejected') as PromiseRejectedResult)?.reason ?? new Error('No pairs returned');
    return out;
  },
});

export interface Candle {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}
export type Range = '1D' | '1W' | '1M' | '1Y';
const CB_GRAN: Record<Range, number> = { '1D': 300, '1W': 3600, '1M': 21600, '1Y': 86400 };

const families = new Map<string, Source<Candle[]>>();
export function cryptoCandles(symbol: string, range: Range): Source<Candle[]> {
  const id = `coinbase-candles-${symbol}-${range}`;
  let s = families.get(id);
  if (!s) {
    s = defineSource<Candle[]>({
      id,
      label: `${symbol}-USD candles (${range})`,
      provider: 'Coinbase Exchange public market data',
      home: 'https://www.coinbase.com/advanced-trade',
      group: 'fin',
      kind: 'live',
      ttl: range === '1D' ? 2 * 60_000 : 15 * 60_000,
      async load({ signal }) {
        const rows: number[][] = await getJSON(`https://api.exchange.coinbase.com/products/${symbol}-USD/candles?granularity=${CB_GRAN[range]}`, { signal });
        const span = { '1D': 86400e3, '1W': 7 * 86400e3, '1M': 31 * 86400e3, '1Y': 366 * 86400e3 }[range];
        const from = Date.now() - span;
        return rows.map((r) => ({ t: r[0] * 1000, l: r[1], h: r[2], o: r[3], c: r[4], v: r[5] })).filter((c) => c.t >= from).reverse();
      },
    });
    families.set(id, s);
  }
  return s;
}

// ── Equities (optional, user key) ────────────────────────────

export interface Watchlist {
  id: string;
  name: string;
  symbols: string[];
}
export const watchlists = createStore<Watchlist[]>('watchlists', [
  { id: 'core', name: 'Core', symbols: ['SPY', 'QQQ', 'IWM', 'AAPL', 'MSFT', 'NVDA'] },
  { id: 'energy', name: 'Energy & Materials', symbols: ['XOM', 'CVX', 'GLD', 'USO'] },
]);

export interface EquityQuote {
  symbol: string;
  price: number;
  chg: number;
  pct: number;
  open: number | null;
  high: number | null;
  low: number | null;
  prevClose: number | null;
  time: number | null;
}
export interface EquityBoard {
  provider: string;
  /** How current the provider says its quotes are. */
  timing: 'real-time' | 'delayed';
  quotes: Record<string, EquityQuote>;
  failed: string[];
}

const NO_KEY = 'Equity quotes need a market-data key. Add a free Finnhub or Twelve Data key in Settings → Data providers.';

async function pool<T, R>(items: T[], size: number, fn: (x: T) => Promise<R>): Promise<PromiseSettledResult<R>[]> {
  const out: PromiseSettledResult<R>[] = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) {
      const k = i++;
      try { out[k] = { status: 'fulfilled', value: await fn(items[k]) }; } catch (reason) { out[k] = { status: 'rejected', reason }; }
    }
  }));
  return out;
}

export const equities = defineSource<EquityBoard>({
  id: 'equities',
  label: 'Equity watchlist quotes',
  provider: 'Finnhub or Twelve Data (your key)',
  home: 'https://finnhub.io/',
  group: 'fin',
  kind: 'live',
  ttl: 60_000,
  variant: (s) => `${s.equityProvider}:${s.keys[s.equityProvider === 'twelvedata' ? 'twelvedata' : 'finnhub'] ? 'k' : ''}:${[...new Set(watchlists.get().flatMap((w) => w.symbols))].sort().join(',')}`,
  note: 'Requests go straight from this device to the provider with the key you entered; the key is stored only in this browser.',
  async load({ signal, settings }) {
    const symbols = [...new Set(watchlists.get().flatMap((w) => w.symbols))].slice(0, 40);
    const p = settings.equityProvider;
    if (p === 'none' || !settings.keys[p]) throw new Unconfigured(NO_KEY);
    if (!symbols.length) return { provider: p, timing: 'real-time', quotes: {}, failed: [] };
    const quotes: Record<string, EquityQuote> = {};
    const failed: string[] = [];
    if (p === 'finnhub') {
      const res = await pool(symbols, 4, (s) => getJSON(`https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(s)}&token=${settings.keys.finnhub}`, { signal }));
      res.forEach((r, i) => {
        const v = r.status === 'fulfilled' ? r.value : null;
        if (!v || !v.c) return void failed.push(symbols[i]);
        quotes[symbols[i]] = { symbol: symbols[i], price: v.c, chg: v.d ?? 0, pct: v.dp ?? 0, open: v.o ?? null, high: v.h ?? null, low: v.l ?? null, prevClose: v.pc ?? null, time: v.t ? v.t * 1000 : null };
      });
      if (!Object.keys(quotes).length) throw (res.find((r) => r.status === 'rejected') as PromiseRejectedResult)?.reason ?? new Error('Provider returned no quotes — check the key');
      return { provider: 'Finnhub', timing: 'real-time', quotes, failed };
    }
    // Twelve Data free tier: 8 credits per minute, one credit per symbol.
    const batch = symbols.slice(0, 8);
    failed.push(...symbols.slice(8));
    const j = await getJSON(`https://api.twelvedata.com/quote?symbol=${batch.join(',')}&apikey=${settings.keys.twelvedata}`, { signal });
    if (j.status === 'error') throw new Error(j.message ?? 'Twelve Data error');
    const map: Record<string, any> = batch.length === 1 ? { [batch[0]]: j } : j;
    for (const s of batch) {
      const v = map[s];
      if (!v || v.status === 'error' || !Number.isFinite(+v.close)) { failed.push(s); continue; }
      quotes[s] = { symbol: s, price: +v.close, chg: +v.change, pct: +v.percent_change, open: +v.open, high: +v.high, low: +v.low, prevClose: +v.previous_close, time: v.timestamp ? v.timestamp * 1000 : null };
    }
    return { provider: 'Twelve Data', timing: 'delayed', quotes, failed };
  },
});

export function equityHistory(symbol: string): Source<Candle[]> {
  const id = `equity-history-${symbol}`;
  let s = families.get(id);
  if (!s) {
    s = defineSource<Candle[]>({
      id,
      label: `${symbol} daily history`,
      provider: 'Twelve Data (your key)',
      home: 'https://twelvedata.com/',
      group: 'fin',
      kind: 'delayed',
      ttl: 6 * 3600_000,
      variant: (st) => (st.keys.twelvedata ? 'k' : ''),
      async load({ signal, settings }) {
        if (!settings.keys.twelvedata) throw new Unconfigured('Price history for equities needs a Twelve Data key (Finnhub’s free tier does not include candles).');
        const j = await getJSON(`https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(symbol)}&interval=1day&outputsize=260&apikey=${settings.keys.twelvedata}`, { signal });
        if (j.status === 'error') throw new Error(j.message ?? 'Twelve Data error');
        return (j.values ?? []).map((v: any) => ({ t: Date.parse(v.datetime + 'T21:00:00Z'), o: +v.open, h: +v.high, l: +v.low, c: +v.close, v: +v.volume })).reverse();
      },
    });
    families.set(id, s);
  }
  return s;
}

export interface Earnings {
  date: string;
  symbol: string;
  hour: string;
  epsEstimate: number | null;
  epsActual: number | null;
}
export const earnings = defineSource<Earnings[]>({
  id: 'earnings',
  label: 'Earnings calendar (watchlist)',
  provider: 'Finnhub (your key)',
  home: 'https://finnhub.io/',
  group: 'fin',
  kind: 'live',
  ttl: 6 * 3600_000,
  variant: (s) => (s.keys.finnhub ? 'k' : '') + [...new Set(watchlists.get().flatMap((w) => w.symbols))].sort().join(','),
  async load({ signal, settings }) {
    if (!settings.keys.finnhub) throw new Unconfigured('The earnings calendar needs a free Finnhub key (Settings → Data providers).');
    const d = (t: number) => new Date(t).toISOString().slice(0, 10);
    const j = await getJSON(`https://finnhub.io/api/v1/calendar/earnings?from=${d(Date.now())}&to=${d(Date.now() + 30 * 86400_000)}&token=${settings.keys.finnhub}`, { signal });
    const mine = new Set(watchlists.get().flatMap((w) => w.symbols));
    return (j.earningsCalendar ?? []).filter((e: any) => mine.has(e.symbol)).map((e: any) => ({ date: e.date, symbol: e.symbol, hour: e.hour ?? '', epsEstimate: e.epsEstimate ?? null, epsActual: e.epsActual ?? null })).sort((a: Earnings, b: Earnings) => a.date.localeCompare(b.date));
  },
});

// ── Keyless instrument catalogue ─────────────────────────────

export type AssetClass = 'Equity index' | 'Volatility' | 'Rates' | 'Credit' | 'Energy' | 'Materials' | 'FX' | 'Crypto';
export interface Instrument {
  /** FRED series id, or `CB:<symbol>` for a Coinbase USD pair. */
  id: string;
  short: string;
  cls: AssetClass;
  /** 'pct' for price-like series; 'diff' for yields and spreads, whose changes are quoted in points. */
  mode: 'pct' | 'diff';
  /** Whether a paper portfolio may hold it (price-like, positive). */
  investable?: boolean;
}

/** Everything NEXUS can price without a key. FRED rows are end-of-day; Coinbase rows are live. */
export const INSTRUMENTS: Instrument[] = [
  { id: 'SP500', short: 'S&P 500', cls: 'Equity index', mode: 'pct', investable: true },
  { id: 'NASDAQCOM', short: 'Nasdaq Comp', cls: 'Equity index', mode: 'pct', investable: true },
  { id: 'NASDAQ100', short: 'Nasdaq-100', cls: 'Equity index', mode: 'pct', investable: true },
  { id: 'DJIA', short: 'Dow', cls: 'Equity index', mode: 'pct', investable: true },
  { id: 'VIXCLS', short: 'VIX', cls: 'Volatility', mode: 'pct' },
  { id: 'DGS2', short: 'UST 2Y', cls: 'Rates', mode: 'diff' },
  { id: 'DGS10', short: 'UST 10Y', cls: 'Rates', mode: 'diff' },
  { id: 'DGS30', short: 'UST 30Y', cls: 'Rates', mode: 'diff' },
  { id: 'DFII10', short: '10Y real', cls: 'Rates', mode: 'diff' },
  { id: 'T10YIE', short: '10Y breakeven', cls: 'Rates', mode: 'diff' },
  { id: 'SOFR', short: 'SOFR', cls: 'Rates', mode: 'diff' },
  { id: 'BAMLH0A0HYM2', short: 'HY spread', cls: 'Credit', mode: 'diff' },
  { id: 'BAMLC0A0CM', short: 'IG spread', cls: 'Credit', mode: 'diff' },
  { id: 'DCOILWTICO', short: 'WTI crude', cls: 'Energy', mode: 'pct', investable: true },
  { id: 'DCOILBRENTEU', short: 'Brent crude', cls: 'Energy', mode: 'pct', investable: true },
  { id: 'DHHNGSP', short: 'Nat gas', cls: 'Energy', mode: 'pct', investable: true },
  { id: 'DDFUELUSGULF', short: 'Diesel', cls: 'Energy', mode: 'pct' },
  { id: 'DJFUELUSGULF', short: 'Jet fuel', cls: 'Energy', mode: 'pct' },
  { id: 'DPROPANEMBTX', short: 'Propane', cls: 'Energy', mode: 'pct' },
  { id: 'PCOPPUSDM', short: 'Copper', cls: 'Materials', mode: 'pct' },
  { id: 'PALUMUSDM', short: 'Aluminum', cls: 'Materials', mode: 'pct' },
  { id: 'PWHEAMTUSDM', short: 'Wheat', cls: 'Materials', mode: 'pct' },
  { id: 'PMAIZMTUSDM', short: 'Corn', cls: 'Materials', mode: 'pct' },
  { id: 'DTWEXBGS', short: 'Dollar index', cls: 'FX', mode: 'pct' },
  { id: 'DEXUSEU', short: 'EUR/USD', cls: 'FX', mode: 'pct' },
  { id: 'DEXUSUK', short: 'GBP/USD', cls: 'FX', mode: 'pct' },
  { id: 'DEXJPUS', short: 'USD/JPY', cls: 'FX', mode: 'pct' },
  { id: 'DEXCAUS', short: 'USD/CAD', cls: 'FX', mode: 'pct' },
  { id: 'DEXCHUS', short: 'USD/CNY', cls: 'FX', mode: 'pct' },
  { id: 'DEXMXUS', short: 'USD/MXN', cls: 'FX', mode: 'pct' },
  { id: 'DEXSZUS', short: 'USD/CHF', cls: 'FX', mode: 'pct' },
  { id: 'DEXUSAL', short: 'AUD/USD', cls: 'FX', mode: 'pct' },
];
export const instrumentById = (id: string) => INSTRUMENTS.find((i) => i.id === id);

/** FX pairs on FRED, as units of `ccy` per 1 USD (inverted where FRED quotes USD per unit). */
export const FX_PAIRS: { ccy: string; name: string; id: string; invert: boolean }[] = [
  { ccy: 'EUR', name: 'Euro', id: 'DEXUSEU', invert: true },
  { ccy: 'GBP', name: 'British pound', id: 'DEXUSUK', invert: true },
  { ccy: 'JPY', name: 'Japanese yen', id: 'DEXJPUS', invert: false },
  { ccy: 'CAD', name: 'Canadian dollar', id: 'DEXCAUS', invert: false },
  { ccy: 'CNY', name: 'Chinese yuan', id: 'DEXCHUS', invert: false },
  { ccy: 'MXN', name: 'Mexican peso', id: 'DEXMXUS', invert: false },
  { ccy: 'CHF', name: 'Swiss franc', id: 'DEXSZUS', invert: false },
  { ccy: 'AUD', name: 'Australian dollar', id: 'DEXUSAL', invert: true },
];
/** Units of each currency per 1 USD from the snapshot, with the observation date. */
export function fxPerUsd(snap: MarketSnapshot | undefined): Record<string, { rate: number; date: string }> {
  const out: Record<string, { rate: number; date: string }> = { USD: { rate: 1, date: '' } };
  if (!snap) return out;
  for (const p of FX_PAIRS) {
    const o = snap.series[p.id]?.obs.at(-1);
    if (o && o[1] > 0) out[p.ccy] = { rate: p.invert ? 1 / o[1] : o[1], date: o[0] };
  }
  return out;
}

// ── Coinbase order book, tape and candles by granularity ─────

export interface BookLevel {
  price: number;
  size: number;
  /** Cumulative size from the inside of the book out to this price. */
  cum: number;
}
export interface OrderBook {
  bids: BookLevel[];
  asks: BookLevel[];
  mid: number;
  spread: number;
  time: number;
}
export interface Trade {
  id: number;
  time: number;
  price: number;
  size: number;
  /** Taker side: 'buy' lifted the offer, 'sell' hit the bid. */
  side: 'buy' | 'sell';
}

const cbHome = 'https://www.coinbase.com/advanced-trade';
export function orderBook(symbol: string): Source<OrderBook> {
  const id = `coinbase-book-${symbol}`;
  let s = families.get(id) as unknown as Source<OrderBook> | undefined;
  if (!s) {
    s = defineSource<OrderBook>({
      id,
      label: `${symbol}-USD order book`,
      provider: 'Coinbase Exchange public market data',
      home: cbHome,
      group: 'fin',
      kind: 'live',
      ttl: 60_000,
      note: 'Full aggregated book (level 2), bucketed on-device to ±2% around the mid price. A polled snapshot once a minute (about 0.3 MB per refresh), not a streaming feed.',
      async load({ signal }) {
        const j = await getJSON(`https://api.exchange.coinbase.com/products/${symbol}-USD/book?level=2`, { signal, timeout: 30000 });
        const b0 = +j.bids?.[0]?.[0], a0 = +j.asks?.[0]?.[0];
        if (!(b0 > 0 && a0 > 0)) throw new Error('Empty order book');
        const mid = (b0 + a0) / 2, band = mid * 0.02, N = 48, step = band / N;
        const side = (rows: string[][], dir: 1 | -1): BookLevel[] => {
          const sizes = new Array<number>(N).fill(0);
          for (const r of rows) {
            const d = (+r[0] - mid) * dir;
            if (d > band) break; // rows are sorted from the inside out
            sizes[Math.min(N - 1, Math.max(0, Math.floor(d / step)))] += +r[1];
          }
          let cum = 0;
          return sizes.map((size, k) => ({ price: mid + dir * (k + 1) * step, size, cum: (cum += size) }));
        };
        return { bids: side(j.bids, -1), asks: side(j.asks, 1), mid, spread: a0 - b0, time: Date.parse(j.time) || Date.now() };
      },
    });
    families.set(id, s as unknown as Source<Candle[]>);
  }
  return s;
}

export function recentTrades(symbol: string): Source<Trade[]> {
  const id = `coinbase-trades-${symbol}`;
  let s = families.get(id) as unknown as Source<Trade[]> | undefined;
  if (!s) {
    s = defineSource<Trade[]>({
      id,
      label: `${symbol}-USD recent trades`,
      provider: 'Coinbase Exchange public market data',
      home: cbHome,
      group: 'fin',
      kind: 'live',
      ttl: 15_000,
      async load({ signal }) {
        const rows: any[] = await getJSON(`https://api.exchange.coinbase.com/products/${symbol}-USD/trades?limit=60`, { signal });
        // Coinbase reports the maker side; the taker did the opposite.
        return rows.map((r) => ({ id: +r.trade_id, time: Date.parse(r.time), price: +r.price, size: +r.size, side: r.side === 'sell' ? ('buy' as const) : ('sell' as const) }));
      },
    });
    families.set(id, s as unknown as Source<Candle[]>);
  }
  return s;
}

export const GRANULARITIES = [
  { v: '1m', sec: 60 }, { v: '5m', sec: 300 }, { v: '15m', sec: 900 }, { v: '1h', sec: 3600 }, { v: '6h', sec: 21600 }, { v: '1d', sec: 86400 },
] as const;
export type Granularity = (typeof GRANULARITIES)[number]['v'];
/** Up to 300 candles at an exchange-native granularity (oldest first). */
export function cryptoBars(symbol: string, g: Granularity): Source<Candle[]> {
  const id = `coinbase-candles-${symbol}-g${g}`;
  let s = families.get(id);
  if (!s) {
    const sec = GRANULARITIES.find((x) => x.v === g)!.sec;
    s = defineSource<Candle[]>({
      id,
      label: `${symbol}-USD candles (${g})`,
      provider: 'Coinbase Exchange public market data',
      home: cbHome,
      group: 'fin',
      kind: 'live',
      ttl: Math.min(15 * 60_000, Math.max(30_000, (sec * 1000) / 2)),
      async load({ signal }) {
        const rows: number[][] = await getJSON(`https://api.exchange.coinbase.com/products/${symbol}-USD/candles?granularity=${sec}`, { signal });
        return rows.map((r) => ({ t: r[0] * 1000, l: r[1], h: r[2], o: r[3], c: r[4], v: r[5] })).reverse();
      },
    });
    families.set(id, s);
  }
  return s;
}

// ── Paper portfolio (local only) ─────────────────────────────

export interface Holding {
  /** Instrument id: FRED series id or `CB:<symbol>`. */
  id: string;
  units: number;
  /** Price paid per unit, USD. */
  cost: number;
  added: number;
}
export interface PaperPortfolio {
  cash: number;
  holdings: Holding[];
  /** Target weights by instrument id (percent), for the rebalance what-if. */
  targets: Record<string, number>;
}
/** A paper portfolio. Nothing here is connected to a broker or an exchange. */
export const portfolio = createStore<PaperPortfolio>('paper-portfolio', { cash: 10000, holdings: [], targets: {} });
/** Symbols pinned to the keyless board, in order. */
export const board = createStore<string[]>('fin-board', ['SP500', 'NASDAQ100', 'VIXCLS', 'DGS10', 'DCOILWTICO', 'DEXUSEU', 'CB:BTC', 'CB:ETH']);
