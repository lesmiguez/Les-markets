import type { Live } from '../../core/data';
import * as F from '../../core/format';
import { compassPoint, distanceKm } from '../../core/geo';
import { sunTimes, moonPhase } from '../../core/astro';
import type { Loc } from '../../core/location';
import type { Weather, LocalAlerts } from '../../sources/weather';
import { pressureTendency, wxText } from '../../sources/weather';
import { type SpaceWx, xrayClass, kpClass, type Launch } from '../../sources/space';
import type { Quake } from '../../sources/intel';
import { type MarketSnapshot, type CryptoQuote, latest, usSession } from '../../sources/finance';
import type { LinkInfo } from '../../sources/net';
import type { Pass } from '../../core/orbit';

/** Everything an indicator may read. Feeds a tile does not need are simply undefined. */
export interface Ctx {
  now: number;
  loc: Loc;
  link: LinkInfo;
  wx: Live<Weather>;
  alerts: Live<LocalAlerts>;
  space: Live<SpaceWx>;
  quakes: Live<Quake[]>;
  snap: Live<MarketSnapshot>;
  crypto: Live<CryptoQuote[]>;
  launches: Live<Launch[]>;
  nextPass: Pass | null | undefined;
}

export interface Reading {
  value: string;
  unit?: string;
  sub?: string;
  tone?: string;
  /** Feed backing the tile, for the stale/error marker. */
  feed?: Live<any>;
}

export type Need = 'wx' | 'alerts' | 'space' | 'quakes' | 'snap' | 'crypto' | 'launches' | 'sats';

export interface Indicator {
  id: string;
  label: string;
  group: string;
  route: string;
  needs: Need[];
  read(c: Ctx): Reading;
}

const NA: Reading = { value: F.DASH };
const fred = (id: string, label: string, group: string, dp = 2, unit?: string): Indicator => ({
  id: id.toLowerCase(), label, group, route: 'finance', needs: ['snap'],
  read(c) {
    const s = c.snap.data?.series[id];
    const p = latest(s);
    if (!p || !s) return { ...NA, feed: c.snap };
    const pctUnit = s.unit === '%';
    return { value: F.num(p.value, dp), unit: unit ?? (pctUnit ? '%' : undefined), sub: `${pctUnit ? F.signed(p.chg, 2) : F.pct(p.pct)} · EOD ${p.date.slice(5)}`, tone: F.dirClass(pctUnit ? null : p.pct), feed: c.snap };
  },
});
const coin = (sym: string): Indicator => ({
  id: sym.toLowerCase(), label: `${sym}-USD`, group: 'Markets', route: 'finance/crypto', needs: ['crypto'],
  read(c) {
    const q = c.crypto.data?.find((x) => x.symbol === sym);
    return q ? { value: F.price(q.price), sub: `${F.pct(q.pct24h)} 24h`, tone: F.dirClass(q.pct24h), feed: c.crypto } : { ...NA, sub: c.crypto.data ? 'not in crypto list' : undefined, feed: c.crypto };
  },
});

export const INDICATORS: Indicator[] = [
  {
    id: 'wx-temp', label: 'Temperature', group: 'Environment', route: 'enviro', needs: ['wx'],
    read: (c) => (c.wx.data ? { value: F.temp(c.wx.data.current.temp).v, unit: F.temp(0).u, sub: wxText(c.wx.data.current.code), feed: c.wx } : { ...NA, feed: c.wx }),
  },
  {
    id: 'wx-wind', label: 'Wind', group: 'Environment', route: 'enviro', needs: ['wx'],
    read: (c) => (c.wx.data ? { value: F.speed(c.wx.data.current.wind).v, unit: F.speed(0).u, sub: `${compassPoint(c.wx.data.current.dir)} · gust ${F.speed(c.wx.data.current.gust).v}`, feed: c.wx } : { ...NA, feed: c.wx }),
  },
  {
    id: 'wx-pressure', label: 'Pressure', group: 'Environment', route: 'enviro', needs: ['wx'],
    read(c) {
      if (!c.wx.data) return { ...NA, feed: c.wx };
      const t = pressureTendency(c.wx.data.pressureTrend3h);
      return { value: F.pressure(c.wx.data.current.pressure).v, unit: F.pressure(0).u, sub: t.label, tone: t.cls === 'dim' ? undefined : t.cls, feed: c.wx };
    },
  },
  {
    id: 'wx-alerts', label: 'Wx alerts', group: 'Environment', route: 'enviro', needs: ['alerts'],
    read(c) {
      const a = c.alerts.data;
      if (!a) return { ...NA, feed: c.alerts };
      if (!a.covered) return { value: 'N/A', sub: 'outside NWS coverage', feed: c.alerts };
      const top = a.alerts[0];
      return { value: String(a.alerts.length), sub: top ? top.event : 'none active', tone: top ? (top.severity === 'Extreme' || top.severity === 'Severe' ? 'crit' : 'warn') : 'ok', feed: c.alerts };
    },
  },
  {
    id: 'sun', label: 'Sun', group: 'Environment', route: 'enviro', needs: [],
    read(c) {
      const t = sunTimes(c.now, c.loc.lat, c.loc.lon);
      if (!t.sunrise || !t.sunset) return { value: t.dayLength ? 'UP' : 'DOWN', sub: t.dayLength ? 'polar day' : 'polar night' };
      const up = c.now > t.sunrise && c.now < t.sunset;
      const next = up ? t.sunset : c.now < t.sunrise ? t.sunrise : sunTimes(c.now + 86400_000, c.loc.lat, c.loc.lon).sunrise ?? t.sunrise;
      return { value: F.clock(next), sub: `${up ? 'sunset' : 'sunrise'} ${F.rel(next, c.now)}` };
    },
  },
  {
    id: 'moon', label: 'Moon', group: 'Environment', route: 'enviro', needs: [],
    read(c) {
      const m = moonPhase(c.now);
      return { value: `${(m.fraction * 100).toFixed(0)}`, unit: '%', sub: m.name };
    },
  },
  {
    id: 'kp', label: 'Kp index', group: 'Space', route: 'aero', needs: ['space'],
    read: (c) => (c.space.data?.kpNow !== null && c.space.data?.kpNow !== undefined ? { value: c.space.data.kpNow.toFixed(1), sub: `G${c.space.data.scales.G ?? 0} geomagnetic`, tone: kpClass(c.space.data.kpNow), feed: c.space } : { ...NA, feed: c.space }),
  },
  {
    id: 'xray', label: 'X-ray flux', group: 'Space', route: 'aero', needs: ['space'],
    read(c) {
      const x = c.space.data?.xrayNow;
      if (!x) return { ...NA, feed: c.space };
      const cls = xrayClass(x);
      return { value: cls, sub: `R${c.space.data!.scales.R ?? 0} radio blackout`, tone: cls[0] === 'X' ? 'crit' : cls[0] === 'M' ? 'warn' : undefined, feed: c.space };
    },
  },
  {
    id: 'solar-wind', label: 'Solar wind', group: 'Space', route: 'aero', needs: ['space'],
    read: (c) => (c.space.data?.wind.speed ? { value: F.num(c.space.data.wind.speed), unit: 'km/s', sub: `Bz ${c.space.data.mag.bz ?? F.DASH} nT`, tone: (c.space.data.mag.bz ?? 0) <= -10 ? 'warn' : undefined, feed: c.space } : { ...NA, feed: c.space }),
  },
  {
    id: 'iss', label: 'ISS pass', group: 'Space', route: 'aero', needs: ['sats'],
    read(c) {
      if (c.nextPass === undefined) return { ...NA, sub: 'computing' };
      if (c.nextPass === null) return { value: 'NONE', sub: 'no pass >10° in 48 h' };
      const p = c.nextPass;
      const up = c.now >= p.start && c.now <= p.end;
      return { value: up ? 'NOW' : F.clock(p.start), sub: `max ${p.maxEl.toFixed(0)}° · ${p.visible ? 'visible' : 'not visible'}`, tone: up ? 'ok' : p.visible ? 'ac' : undefined };
    },
  },
  {
    id: 'launch', label: 'Next launch', group: 'Space', route: 'aero', needs: ['launches'],
    read(c) {
      const l = c.launches.data?.find((x) => x.net > c.now - 600_000);
      return l ? { value: F.rel(l.net, c.now).replace('in ', 'T-'), sub: l.name, feed: c.launches } : { ...NA, feed: c.launches };
    },
  },
  {
    id: 'quake', label: 'Largest quake 24h', group: 'Intel', route: 'intel', needs: ['quakes'],
    read(c) {
      const q = c.quakes.data?.filter((x) => c.now - x.time < 86400_000).sort((a, b) => b.mag - a.mag)[0];
      if (!c.quakes.data) return { ...NA, feed: c.quakes };
      return q ? { value: `M${q.mag.toFixed(1)}`, sub: q.place, tone: q.mag >= 6.5 ? 'crit' : q.mag >= 5.5 ? 'warn' : undefined, feed: c.quakes } : { value: 'NONE', sub: 'no M2.5+ in 24 h', feed: c.quakes };
    },
  },
  {
    id: 'quake-near', label: 'Nearest quake', group: 'Intel', route: 'intel', needs: ['quakes'],
    read(c) {
      const q = c.quakes.data?.map((x) => ({ x, d: distanceKm(c.loc.lat, c.loc.lon, x.lat, x.lon) })).sort((a, b) => a.d - b.d)[0];
      return q ? { value: F.dist(q.d).v, unit: F.dist(q.d).u, sub: `M${q.x.mag.toFixed(1)} · ${F.rel(q.x.time, c.now)}`, feed: c.quakes } : { ...NA, feed: c.quakes };
    },
  },
  {
    id: 'net', label: 'Link', group: 'System', route: 'comms', needs: [],
    read: (c) => ({ value: c.link.online ? 'ONLINE' : 'OFFLINE', sub: c.link.effectiveType ? `${c.link.effectiveType} · ~${c.link.downlink ?? '?'} Mbps est.` : c.link.online ? 'connected' : 'using cached data', tone: c.link.online ? 'ok' : 'crit' }),
  },
  {
    id: 'session', label: 'US session', group: 'Markets', route: 'finance', needs: [],
    read(c) {
      const s = usSession(c.now);
      return { value: s.state.toUpperCase(), sub: `${s.nextLabel} ${F.rel(s.next, c.now)}`, tone: s.state === 'open' ? 'ok' : undefined };
    },
  },
  coin('BTC'),
  coin('ETH'),
  fred('SP500', 'S&P 500', 'Markets'),
  fred('NASDAQCOM', 'Nasdaq Comp.', 'Markets'),
  fred('VIXCLS', 'VIX', 'Markets'),
  { ...fred('DGS10', 'UST 10Y', 'Markets'), id: 'ust10' },
  { ...fred('DGS2', 'UST 2Y', 'Markets'), id: 'ust2' },
  { ...fred('T10Y2Y', '10Y–2Y spread', 'Markets'), id: 'curve' },
  { ...fred('DCOILWTICO', 'WTI crude', 'Markets', 2, '$/bbl'), id: 'wti' },
  { ...fred('DHHNGSP', 'Natural gas', 'Markets', 2, '$/MMBtu'), id: 'natgas' },
];

export const indicatorById = (id: string) => INDICATORS.find((i) => i.id === id);
