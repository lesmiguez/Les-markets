/**
 * Briefing engine. Deterministic rules over data that has actually loaded:
 * no language model, no invented content. Every line names the value it is
 * based on, and a section with no data says so instead of guessing.
 */
import { createStore } from './store';
import { distanceKm, bearingDeg, compassPoint } from './geo';
import { sunTimes, moonPhase } from './astro';
import * as F from './format';
import type { Weather, LocalAlerts } from '../sources/weather';
import { wxText, sevRank } from '../sources/weather';
import type { SpaceWx, Launch } from '../sources/space';
import { kpToG, xrayClass } from '../sources/space';
import type { Quake } from '../sources/intel';
import type { MarketSnapshot, CryptoQuote } from '../sources/finance';
import { latest, usSession } from '../sources/finance';

/** 0 info · 1 notable · 2 important · 3 urgent */
export type Level = 0 | 1 | 2 | 3;
export interface BriefItem {
  id: string;
  section: 'Here' | 'Sky' | 'Planet' | 'Space' | 'Markets' | 'Changes';
  level: Level;
  text: string;
  /** What the line is derived from, shown on demand. */
  basis: string;
  route: string;
}
export interface BriefInput {
  now: number;
  loc: { lat: number; lon: number; name?: string };
  online: boolean;
  wx?: Weather;
  alerts?: LocalAlerts;
  space?: SpaceWx;
  quakes?: Quake[];
  snap?: MarketSnapshot;
  crypto?: CryptoQuote[];
  launches?: Launch[];
  prev?: Seen | null;
}

/** What was true the last time a briefing was acknowledged; used for "what changed". */
export interface Seen {
  t: number;
  kp: number | null;
  quakeIds: string[];
  alertIds: string[];
  spx: number | null;
  spxDate: string | null;
  btc: number | null;
  pressure: number | null;
}
export const lastSeen = createStore<Seen | null>('briefing-seen', null, { sync: true, exportable: false });

export function snapshotSeen(i: BriefInput): Seen {
  const spx = latest(i.snap?.series.SP500);
  return {
    t: i.now,
    kp: i.space?.kpNow ?? null,
    quakeIds: (i.quakes ?? []).filter((q) => q.mag >= 5.5).map((q) => q.id),
    alertIds: (i.alerts?.alerts ?? []).map((a) => a.id),
    spx: spx?.value ?? null,
    spxDate: spx?.date ?? null,
    btc: i.crypto?.find((c) => c.symbol === 'BTC')?.price ?? null,
    pressure: i.wx?.current.pressure ?? null,
  };
}

const H = 3600_000;
/** "in 9 h 34 min" — plain wording for a future time. */
const inTime = (t: number, now: number) => {
  const m = Math.max(0, Math.round((t - now) / 60_000));
  return m < 1 ? 'now' : m < 60 ? `in ${m} min` : m < 48 * 60 ? `in ${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `in ${Math.round(m / 1440)} days`;
};

export function buildBriefing(i: BriefInput): BriefItem[] {
  const out: BriefItem[] = [];
  const add = (section: BriefItem['section'], level: Level, id: string, text: string, basis: string, route: string) => out.push({ id, section, level, text, basis, route });
  const { now, loc } = i;

  // ---- Here: weather and warnings -------------------------------------------------
  if (i.alerts?.covered && i.alerts.alerts.length) {
    const sorted = [...i.alerts.alerts].sort((a, b) => sevRank(b.severity) - sevRank(a.severity));
    for (const a of sorted.slice(0, 3)) {
      const lvl: Level = sevRank(a.severity) >= 4 ? 3 : sevRank(a.severity) >= 3 ? 2 : 1;
      add('Here', lvl, `al-${a.id}`, `${a.event} in effect${a.ends ? ` until ${F.clock(a.ends)}` : ''}.`, `NWS alert, severity ${a.severity}, ${a.sender}`, 'enviro');
    }
    if (sorted.length > 3) add('Here', 1, 'al-more', `${sorted.length - 3} more active weather alerts for your area.`, 'NWS active alerts for the point', 'enviro');
  } else if (i.alerts?.covered) {
    add('Here', 0, 'al-none', 'No official weather warnings for your location.', 'NWS active alerts for the point: none', 'enviro');
  }
  if (i.wx) {
    const c = i.wx.current;
    const t = F.temp(c.temp), feels = F.temp(c.feels);
    add('Here', 0, 'wx-now', `${wxText(c.code)}, ${t.v}${t.u}${Math.abs(c.feels - c.temp) >= 3 ? ` (feels ${feels.v}${feels.u})` : ''}, wind ${compassPoint(c.dir)} ${F.qs(F.speed(c.wind))}.`, 'Open-Meteo current conditions', 'enviro');
    const d3 = i.wx.pressureTrend3h;
    if (d3 !== null && Math.abs(d3) >= 3) add('Here', d3 <= -6 ? 2 : 1, 'wx-pressure', `Pressure ${d3 < 0 ? 'falling' : 'rising'} quickly (${F.signed(d3, 1)} hPa in 3 h)${d3 < 0 ? ' — weather is likely to deteriorate' : ' — clearing is likely'}.`, 'Open-Meteo sea-level pressure, 3-hour change; rule: |Δ| ≥ 3 hPa', 'enviro');
    const next = i.wx.hourly.filter((h) => h.t > now && h.t <= now + 12 * H);
    const rain = next.find((h) => (h.pop ?? 0) >= 60);
    if (rain && c.precip === 0) add('Here', 1, 'wx-rain', `Rain likely around ${F.clock(rain.t, i.wx.tz)} (${rain.pop}% chance).`, 'Open-Meteo hourly precipitation probability ≥ 60% in the next 12 h', 'enviro');
    const gust = next.reduce((m, h) => Math.max(m, h.gust), 0);
    if (gust >= 62) add('Here', gust >= 90 ? 2 : 1, 'wx-gust', `Strong gusts expected, up to ${F.qs(F.speed(gust))} in the next 12 hours.`, 'Open-Meteo hourly gusts; rule: ≥ 62 km/h', 'enviro');
    const today = i.wx.daily.find((d) => d.t <= now && d.t + 24 * H > now) ?? i.wx.daily[0];
    const tomorrow = today && i.wx.daily[i.wx.daily.indexOf(today) + 1];
    if (today && tomorrow && Math.abs(tomorrow.tmax - today.tmax) >= 6) {
      const d = tomorrow.tmax - today.tmax;
      add('Here', 1, 'wx-swing', `Tomorrow will be much ${d > 0 ? 'warmer' : 'colder'}: high of ${F.qs(F.temp(tomorrow.tmax))} versus ${F.qs(F.temp(today.tmax))} today.`, 'Open-Meteo daily maximum; rule: change ≥ 6 °C', 'enviro');
    }
    if ((c.uv ?? 0) >= 8) add('Here', 1, 'wx-uv', `UV index is very high (${Math.round(c.uv!)}).`, 'Open-Meteo UV index ≥ 8', 'enviro');
    const freeze = next.find((h) => h.temp <= 0);
    if (freeze && c.temp > 0) add('Here', 1, 'wx-freeze', `Freezing temperatures expected around ${F.clock(freeze.t, i.wx.tz)}.`, 'Open-Meteo hourly temperature ≤ 0 °C in the next 12 h', 'enviro');
  }

  // ---- Sky ------------------------------------------------------------------------
  const st = sunTimes(now, loc.lat, loc.lon);
  const ev = [
    { t: st.sunrise, n: 'Sunrise' },
    { t: st.sunset, n: 'Sunset' },
  ].filter((x): x is { t: number; n: string } => typeof x.t === 'number' && x.t > now).sort((x, y) => x.t - y.t)[0];
  if (ev) add('Sky', 0, 'sun', `${ev.n} at ${F.clock(ev.t, i.wx?.tz)} (${inTime(ev.t, now)}).`, 'Computed on-device from position and date', 'aero');
  const mp = moonPhase(now);
  add('Sky', 0, 'moon', `Moon: ${mp.name.toLowerCase()}, ${Math.round(mp.fraction * 100)}% lit.`, 'Computed on-device', 'aero');

  // ---- Planet ---------------------------------------------------------------------
  if (i.quakes) {
    const day = i.quakes.filter((q) => q.time > now - 24 * H);
    const near = day.map((q) => ({ q, d: distanceKm(loc.lat, loc.lon, q.lat, q.lon) })).filter((x) => x.d <= 500 && x.q.mag >= 2.5).sort((a, b) => b.q.mag - a.q.mag)[0];
    if (near) add('Planet', near.q.mag >= 5 ? 3 : near.q.mag >= 4 ? 2 : 1, `q-${near.q.id}`, `Magnitude ${near.q.mag.toFixed(1)} earthquake ${F.qs(F.dist(near.d))} ${compassPoint(bearingDeg(loc.lat, loc.lon, near.q.lat, near.q.lon))} of you, ${F.rel(near.q.time, now)}.`, 'USGS, last 24 h within 500 km', 'intel');
    const big = [...day].sort((a, b) => b.mag - a.mag)[0];
    if (big && big.mag >= 6 && big.id !== near?.q.id) add('Planet', big.mag >= 7 ? 2 : 1, `q-${big.id}`, `Magnitude ${big.mag.toFixed(1)} earthquake, ${big.place}, ${F.rel(big.time, now)}${big.tsunami ? ' — tsunami flag set by USGS' : ''}.`, 'USGS, largest event in the last 24 h; rule: M ≥ 6', 'intel');
    const m45 = day.filter((q) => q.mag >= 4.5).length;
    add('Planet', 0, 'q-count', `${m45} earthquake${m45 === 1 ? '' : 's'} of magnitude 4.5 or greater worldwide in the last 24 hours.`, 'USGS feed count', 'intel');
  }

  // ---- Space ----------------------------------------------------------------------
  if (i.space) {
    const kp = i.space.kpNow;
    if (kp !== null && kp >= 5) add('Space', kp >= 7 ? 3 : 2, 'kp', `Geomagnetic storm in progress: Kp ${kp.toFixed(1)} (G${kpToG(kp)}). HF radio and GPS accuracy may be degraded; aurora possible at lower latitudes than usual.`, 'NOAA SWPC planetary K index; rule: Kp ≥ 5', 'aero/weather');
    else if (kp !== null) add('Space', 0, 'kp', `Geomagnetic field ${kp >= 4 ? 'unsettled' : 'quiet'} (Kp ${kp.toFixed(1)}).`, 'NOAA SWPC planetary K index', 'aero/weather');
    const maxKp = i.space.kpForecast.filter((k) => k.t > now && k.t < now + 48 * H).reduce((m, k) => Math.max(m, k.kp), 0);
    if (maxKp >= 5 && (kp ?? 0) < 5) add('Space', 1, 'kp-fc', `Geomagnetic storm forecast within 48 hours (Kp up to ${maxKp.toFixed(0)}).`, 'NOAA SWPC 3-day Kp forecast; rule: Kp ≥ 5', 'aero/weather');
    const cls = xrayClass(i.space.xrayNow);
    if (/^[MX]/.test(cls)) add('Space', cls.startsWith('X') ? 3 : 2, 'xray', `Solar flare in progress: ${cls} class. Short-wave radio fade-outs possible on the sunlit side of Earth.`, 'GOES X-ray flux; rule: ≥ M1', 'aero/weather');
    const flare = i.space.flares.filter((f) => f.max > now - 24 * H && /^[MX]/.test(f.cls)).sort((a, b) => b.max - a.max)[0];
    if (flare && !/^[MX]/.test(cls)) add('Space', 1, 'flare', `${flare.cls} solar flare peaked ${F.rel(flare.max, now)}.`, 'GOES flare list, last 24 h; rule: ≥ M1', 'aero/weather');
  }
  if (i.launches) {
    const l = i.launches.filter((x) => x.net > now && x.net < now + 24 * H).sort((a, b) => a.net - b.net)[0];
    if (l) add('Space', 0, `l-${l.id}`, `Launch ${inTime(l.net, now)}: ${l.name} from ${l.location || l.pad}.`, 'Launch Library 2, next 24 h', 'aero/launches');
  }

  // ---- Markets --------------------------------------------------------------------
  const ses = usSession(now);
  add('Markets', 0, 'session', `US stock market is ${ses.state === 'open' ? 'open' : ses.state === 'pre' ? 'in pre-market' : ses.state === 'post' ? 'in after-hours' : 'closed'}${ses.holiday ? ` (${ses.holiday})` : ''}; ${ses.nextLabel.toLowerCase()} ${inTime(ses.next, now)}.`, 'Exchange calendar, computed on-device', 'finance');
  if (i.snap) {
    const spx = latest(i.snap.series.SP500);
    if (spx && spx.pct !== null && spx.pct !== undefined) add('Markets', Math.abs(spx.pct) >= 2 ? 2 : Math.abs(spx.pct) >= 1 ? 1 : 0, 'spx', `S&P 500 closed ${spx.pct >= 0 ? 'up' : 'down'} ${Math.abs(spx.pct).toFixed(2)}% at ${F.num(spx.value, 2)} on ${spx.date}.`, 'FRED series SP500, last daily close (not live)', 'finance');
    const vix = latest(i.snap.series.VIXCLS);
    if (vix && vix.value >= 25) add('Markets', vix.value >= 35 ? 2 : 1, 'vix', `Market volatility is elevated: VIX ${vix.value.toFixed(1)} on ${vix.date}.`, 'FRED series VIXCLS; rule: ≥ 25', 'finance');
    const t10 = latest(i.snap.series.DGS10), t2 = latest(i.snap.series.DGS2);
    if (t10 && t2) {
      const sp = t10.value - t2.value;
      add('Markets', sp < 0 ? 1 : 0, 'curve', `Treasury 10-year at ${t10.value.toFixed(2)}%, 2-year at ${t2.value.toFixed(2)}%${sp < 0 ? ' — the yield curve is inverted' : ''}.`, `FRED DGS10 and DGS2, ${t10.date}`, 'finance/rates');
    }
  }
  if (i.crypto) {
    const mover = [...i.crypto].sort((a, b) => Math.abs(b.pct24h) - Math.abs(a.pct24h))[0];
    const btc = i.crypto.find((c) => c.symbol === 'BTC');
    if (btc) add('Markets', Math.abs(btc.pct24h) >= 7 ? 2 : Math.abs(btc.pct24h) >= 4 ? 1 : 0, 'btc', `Bitcoin ${F.price(btc.price)}, ${btc.pct24h >= 0 ? 'up' : 'down'} ${Math.abs(btc.pct24h).toFixed(1)}% in 24 hours.`, 'Coinbase Exchange 24 h stats (live)', 'finance/crypto');
    if (mover && mover.symbol !== 'BTC' && Math.abs(mover.pct24h) >= 8) add('Markets', 1, `mv-${mover.symbol}`, `${mover.symbol} moved ${F.signed(mover.pct24h, 1)}% in 24 hours.`, 'Coinbase Exchange 24 h stats; rule: |move| ≥ 8%', 'finance/crypto');
  }

  // ---- Changes since the last acknowledged briefing --------------------------------
  const p = i.prev;
  if (p && now - p.t > 20 * 60_000) {
    const since = `since ${F.rel(p.t, now)}`;
    const base = `Compared with values stored when you last marked the briefing as read (${F.stamp(p.t)})`;
    const cur = snapshotSeen(i);
    if (i.alerts) {
      const fresh = (i.alerts.alerts ?? []).filter((a) => !p.alertIds.includes(a.id));
      if (fresh.length) add('Changes', 2, 'd-alerts', `${fresh.length} new weather alert${fresh.length === 1 ? '' : 's'} ${since}: ${fresh.slice(0, 2).map((a) => a.event).join(', ')}.`, base, 'enviro');
      const gone = p.alertIds.filter((id) => !cur.alertIds.includes(id)).length;
      if (gone && !fresh.length) add('Changes', 0, 'd-alerts-gone', `${gone} weather alert${gone === 1 ? ' has' : 's have'} ended ${since}.`, base, 'enviro');
    }
    if (i.quakes) {
      const n = cur.quakeIds.filter((id) => !p.quakeIds.includes(id)).length;
      if (n) add('Changes', 1, 'd-quakes', `${n} new magnitude 5.5+ earthquake${n === 1 ? '' : 's'} ${since}.`, base, 'intel');
    }
    if (cur.kp !== null && p.kp !== null && Math.abs(cur.kp - p.kp) >= 2) add('Changes', cur.kp >= 5 ? 2 : 1, 'd-kp', `Kp index ${cur.kp > p.kp ? 'rose' : 'fell'} from ${p.kp.toFixed(1)} to ${cur.kp.toFixed(1)} ${since}.`, base, 'aero/weather');
    if (cur.spx !== null && p.spx !== null && cur.spxDate !== p.spxDate) {
      const d = ((cur.spx - p.spx) / p.spx) * 100;
      add('Changes', Math.abs(d) >= 2 ? 1 : 0, 'd-spx', `S&P 500 is ${d >= 0 ? 'up' : 'down'} ${Math.abs(d).toFixed(2)}% from the close you last saw (${p.spxDate} → ${cur.spxDate}).`, base, 'finance');
    }
    if (cur.btc !== null && p.btc !== null) {
      const d = ((cur.btc - p.btc) / p.btc) * 100;
      if (Math.abs(d) >= 3) add('Changes', 1, 'd-btc', `Bitcoin is ${d >= 0 ? 'up' : 'down'} ${Math.abs(d).toFixed(1)}% ${since}.`, base, 'finance/crypto');
    }
    if (cur.pressure !== null && p.pressure !== null && now - p.t < 12 * H && Math.abs(cur.pressure - p.pressure) >= 4) add('Changes', 1, 'd-pressure', `Pressure has ${cur.pressure > p.pressure ? 'risen' : 'fallen'} ${Math.abs(cur.pressure - p.pressure).toFixed(1)} hPa ${since}.`, base, 'enviro');
  }

  if (!i.online) add('Here', 1, 'offline', 'You are offline. Everything shown is the last copy saved on this device.', 'Browser connectivity state', 'comms');
  return out;
}

/** Highest-priority lines first; stable within a level. */
export function ranked(items: BriefItem[]): BriefItem[] {
  return [...items].sort((a, b) => b.level - a.level || (a.section === 'Changes' ? -1 : 0) - (b.section === 'Changes' ? -1 : 0));
}

export function headline(items: BriefItem[]): { level: Level; text: string } {
  const top = ranked(items)[0];
  const max = (top?.level ?? 0) as Level;
  const n = items.filter((x) => x.level >= 2).length;
  if (max >= 3) return { level: 3, text: n > 1 ? `${n} items need your attention` : 'One item needs your attention' };
  if (max === 2) return { level: 2, text: n > 1 ? `${n} important developments` : 'One important development' };
  if (max === 1) return { level: 1, text: 'Nothing urgent. A few things worth knowing' };
  return { level: 0, text: 'All quiet' };
}
