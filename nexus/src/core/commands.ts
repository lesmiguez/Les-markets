import { allSources, freshness, refreshAll, type Source } from './data';
import { getActiveLocation, getGps, startGps } from './location';
import { settings, patchSettings, applyAppearance, type ThemeId } from './settings';
import { go } from './router';
import { MODULES } from './registry';
import { exportAll, uid } from './store';
import { notes, waypoints } from './userdata';
import * as F from './format';
import { bearingDeg, compassPoint, distanceKm, parseCoordinate, toDD, toDMS, toMGRS, toMaidenhead, toUTM, formatUTM } from './geo';
import { moonPhase, sunPosition, sunTimes, moonTimes } from './astro';
import { makeSat, positionAt, predictPasses, lookAt } from './orbit';
import { weather, wxText, localAlerts, pressureTendency } from '../sources/weather';
import { spaceWx, xrayClass, satVisual, launches, ISS_ID } from '../sources/space';
import { quakes, newsWorld, techNews, kev, outages } from '../sources/intel';
import { snapshot, latest, crypto, usSession, sentiment, equities } from '../sources/finance';
import { linkInfo, publicIp, runProbes, gradeLink, logNet } from '../sources/net';

/**
 * NEXUS console commands. This is an application console: every command
 * calls the same adapters and stores the interface uses. Nothing here can
 * reach the host operating system.
 */

export type LineCls = '' | 'dim' | 'ac' | 'ok' | 'warn' | 'crit' | 'head';
export interface Io {
  print(text: string, cls?: LineCls): void;
  clear(): void;
}
export interface Command {
  name: string;
  aliases?: string[];
  usage?: string;
  desc: string;
  /** Completions for the first argument. */
  args?: () => string[];
  run(args: string[], io: Io): Promise<void> | void;
}

const pad = (s: string | number, n: number) => String(s).padEnd(n).slice(0, Math.max(n, String(s).length));
const padL = (s: string | number, n: number) => String(s).padStart(n);

function table(io: Io, rows: (string | number)[][], right: number[] = []) {
  if (!rows.length) return;
  const w = rows[0].map((_, i) => Math.max(...rows.map((r) => String(r[i] ?? '').length)));
  rows.forEach((r, ri) => io.print(r.map((c, i) => (right.includes(i) ? padL(c ?? '', w[i]) : pad(c ?? '', w[i]))).join('  '), ri === 0 ? 'dim' : ''));
}

/** Load a source and print a uniform provenance line; returns data or undefined. */
async function need<T>(src: Source<T>, io: Io): Promise<T | undefined> {
  const st = await src.ensure();
  if (st.data === undefined) {
    io.print(`${src.label}: ${st.status === 'unconfigured' ? 'not configured' : 'unavailable'} — ${st.error ?? 'no data'}`, st.status === 'unconfigured' ? 'warn' : 'crit');
    return undefined;
  }
  const f = freshness(src, st);
  io.print(`[${src.provider} · ${f.label}]`, f.cls === 'stale' || f.cls === 'err' ? 'warn' : 'dim');
  return st.data;
}

const cmds: Command[] = [];
const def = (c: Command) => cmds.push(c);

def({
  name: 'help', aliases: ['?'], usage: 'help [command]', desc: 'List commands or describe one',
  args: () => cmds.map((c) => c.name),
  run([name], io) {
    if (name) {
      const c = find(name);
      if (!c) return io.print(`No such command: ${name}`, 'crit');
      io.print(c.usage ?? c.name, 'ac');
      io.print(c.desc);
      if (c.aliases?.length) io.print(`aliases: ${c.aliases.join(', ')}`, 'dim');
      return;
    }
    io.print('NEXUS CONSOLE — application commands', 'head');
    for (const c of cmds) io.print(`  ${pad(c.usage ?? c.name, 26)} ${c.desc}`);
    io.print('Tab completes · ↑/↓ recalls history · Ctrl+L clears', 'dim');
  },
});

def({
  name: 'status', desc: 'System summary: position, link, sources',
  async run(_, io) {
    const loc = getActiveLocation();
    const l = linkInfo();
    io.print('SYSTEM STATUS', 'head');
    io.print(`time      ${F.utcStamp(Date.now())}  ·  local ${F.clock(Date.now(), undefined, true)}`);
    io.print(`position  ${toDD(loc.lat, loc.lon, 4)}  (${loc.source === 'gps' ? `GPS ±${Math.round(loc.accuracy ?? 0)} m` : `saved: ${loc.name}`})`);
    io.print(`link      ${l.online ? 'ONLINE' : 'OFFLINE'}${l.effectiveType ? ` · ${l.effectiveType}` : ''}${l.downlink ? ` · ~${l.downlink} Mbps (browser estimate)` : ''}`, l.online ? 'ok' : 'crit');
    const all = allSources().filter((s) => s.get().status !== 'idle' || s.get().data !== undefined);
    const bad = all.filter((s) => s.get().status === 'error');
    if (!all.length) io.print('sources   none loaded yet in this session', 'dim');
    else io.print(`sources   ${all.length - bad.length}/${all.length} healthy${bad.length ? ` · failing: ${bad.map((s) => s.id).join(', ')}` : ''}`, bad.length ? 'warn' : 'ok');
    io.print(`theme     ${settings.get().theme} · ${settings.get().density} · ${settings.get().units}`);
  },
});

def({
  name: 'sources', desc: 'Data-source health and freshness',
  run(_, io) {
    const rows: (string | number)[][] = [['ID', 'STATE', 'PROVIDER']];
    for (const s of allSources()) {
      const st = s.get();
      if (st.status === 'idle' && st.data === undefined) continue;
      rows.push([s.id, st.status === 'error' && st.data === undefined ? `ERR ${st.error}` : freshness(s, st).label, s.provider]);
    }
    if (rows.length === 1) return io.print('No sources have been queried yet this session.', 'dim');
    table(io, rows);
  },
});

def({
  name: 'weather', aliases: ['wx'], desc: 'Current conditions and outlook for the active location',
  async run(_, io) {
    const w = await need(weather, io);
    if (!w) return;
    const c = w.current, loc = getActiveLocation();
    const t = pressureTendency(w.pressureTrend3h);
    io.print(`${loc.name.toUpperCase()} — ${wxText(c.code)}`, 'head');
    io.print(`temp ${F.qs(F.temp(c.temp))} (feels ${F.qs(F.temp(c.feels))}) · RH ${c.rh}% · dew ${F.qs(F.temp(c.dew))}`);
    io.print(`wind ${compassPoint(c.dir)} ${F.qs(F.speed(c.wind))} gust ${F.qs(F.speed(c.gust))} · vis ${F.qs(F.visibility(c.vis))}`);
    io.print(`pressure ${F.qs(F.pressure(c.pressure))} ${t.label}${w.pressureTrend3h !== null ? ` (${F.signed(w.pressureTrend3h, 1)} hPa/3h)` : ''}`, t.cls as LineCls);
    table(io, [['DAY', 'HI', 'LO', 'POP', 'SKY'], ...w.daily.slice(0, 6).map((d) => [F.dayName(d.t, w.tz), F.temp(d.tmax).v, F.temp(d.tmin).v, d.pop === null ? '—' : d.pop + '%', wxText(d.code)])], [1, 2, 3]);
  },
});

def({
  name: 'alerts', desc: 'Active NWS alerts for the active location',
  async run(_, io) {
    const a = await need(localAlerts, io);
    if (!a) return;
    if (!a.covered) return io.print('Location is outside National Weather Service coverage.', 'dim');
    if (!a.alerts.length) return io.print('No active alerts for this location.', 'ok');
    for (const x of a.alerts) {
      io.print(`${x.severity.toUpperCase()} · ${x.event}`, x.severity === 'Extreme' || x.severity === 'Severe' ? 'crit' : 'warn');
      io.print(`  ${x.headline}`);
      io.print(`  until ${F.stamp(x.ends)} · ${x.sender}`, 'dim');
    }
  },
});

def({
  name: 'markets', aliases: ['mkt'], desc: 'Session state, indices, yields, commodities, sentiment',
  async run(_, io) {
    const s = usSession();
    io.print(`US EQUITIES: ${s.label.toUpperCase()} — ${s.nextLabel} ${F.rel(s.next)}`, s.state === 'open' ? 'ok' : 'head');
    const snap = await need(snapshot, io);
    if (!snap) return;
    const rows: (string | number)[][] = [['SERIES', 'LAST', 'CHG', 'AS OF']];
    for (const id of ['SP500', 'NASDAQCOM', 'DJIA', 'VIXCLS', 'DGS2', 'DGS10', 'DGS30', 'DCOILWTICO', 'DCOILBRENTEU', 'DHHNGSP']) {
      const p = latest(snap.series[id]);
      if (p) rows.push([snap.series[id].name, F.num(p.value, 2), snap.series[id].unit === '%' ? F.signed(p.chg, 2) : F.pct(p.pct), p.date]);
    }
    table(io, rows, [1, 2]);
    const se = sentiment(snap);
    if (se) io.print(`sentiment ${se.score.toFixed(0)}/100 — ${se.label} (${se.parts.length} components, as of ${se.asOf})`, 'ac');
    io.print('End-of-day values as published by FRED; not real-time.', 'dim');
  },
});

def({
  name: 'crypto', desc: 'Spot prices from Coinbase',
  async run(_, io) {
    const c = await need(crypto, io);
    if (!c) return;
    table(io, [['PAIR', 'LAST', '24H', 'HIGH', 'LOW'], ...c.map((q) => [`${q.symbol}-USD`, F.price(q.price), F.pct(q.pct24h), F.price(q.high24h), F.price(q.low24h)])], [1, 2, 3, 4]);
  },
});

def({
  name: 'quote', usage: 'quote <symbol>', desc: 'Equity quote (needs a provider key)',
  async run([sym], io) {
    if (!sym) return io.print('usage: quote <symbol>', 'warn');
    const b = await need(equities, io);
    if (!b) return;
    const q = b.quotes[sym.toUpperCase()];
    if (!q) return io.print(`${sym.toUpperCase()} is not in a watchlist (add it under Markets → Watchlists).`, 'warn');
    io.print(`${q.symbol}  ${F.price(q.price)}  ${F.signed(q.chg)} (${F.pct(q.pct)})  ${b.timing}`, q.chg >= 0 ? 'ok' : 'crit');
  },
});

def({
  name: 'intel', usage: 'intel [quakes|world|tech|cyber|outages]', desc: 'Latest items from an intelligence feed',
  args: () => ['quakes', 'world', 'tech', 'cyber', 'outages'],
  async run([kind = 'world'], io) {
    if (kind === 'quakes') {
      const q = await need(quakes, io);
      if (q) table(io, [['MAG', 'WHEN', 'WHERE'], ...q.filter((x) => x.mag >= 4.5).slice(0, 10).map((x) => [x.mag.toFixed(1), F.rel(x.time), x.place])]);
    } else if (kind === 'tech') {
      const s = await need(techNews, io);
      s?.slice(0, 10).forEach((x) => io.print(`${padL(x.score, 4)}  ${x.title}`));
    } else if (kind === 'cyber') {
      const k = await need(kev, io);
      if (k) {
        io.print(`CISA KEV catalog ${k.version} — ${k.total} entries`, 'head');
        k.recent.slice(0, 10).forEach((x) => io.print(`${x.cve}  ${x.vendor} ${x.product}${x.ransomware ? '  [ransomware]' : ''}`, x.ransomware ? 'warn' : ''));
      }
    } else if (kind === 'outages') {
      const o = await need(outages, io);
      if (o) (o.length ? o.slice(0, 10) : []).forEach((x) => io.print(`${pad(x.name, 28)} score ${Math.round(x.score).toLocaleString()} · ${F.rel(x.start)} · ${x.datasource}`));
      if (o && !o.length) io.print('No country-level outage events in the last 48 hours.', 'ok');
    } else {
      const n = await need(newsWorld, io);
      n?.slice(0, 10).forEach((x) => io.print(`${pad(F.rel(x.time), 8)} ${x.title}  — ${x.domain}`));
    }
    io.print('Open the Intel module for the map, filters and sources.', 'dim');
  },
});

def({
  name: 'satellites', aliases: ['sats', 'iss'], usage: 'satellites [passes]', desc: 'ISS position, or upcoming ISS passes for your location',
  args: () => ['passes'],
  async run([sub], io) {
    const cat = await need(satVisual, io);
    if (!cat) return;
    const omm = cat.find((o) => o.NORAD_CAT_ID === ISS_ID);
    const iss = omm && makeSat(omm);
    if (!iss) return io.print('ISS elements are missing from the catalog.', 'crit');
    const loc = getActiveLocation();
    if (sub === 'passes') {
      const ps = predictPasses(iss, { lat: loc.lat, lon: loc.lon }, Date.now(), 48, 10);
      if (!ps.length) return io.print('No ISS passes above 10° in the next 48 hours.', 'dim');
      table(io, [['RISE', 'MAX EL', 'DIR', 'DURATION', 'NAKED EYE'], ...ps.map((p) => [F.stamp(p.start), `${p.maxEl.toFixed(0)}°`, `${compassPoint(p.startAz)}→${compassPoint(p.endAz)}`, F.duration(p.end - p.start), p.visible ? 'yes' : 'no'])]);
      return;
    }
    const p = positionAt(iss, Date.now());
    if (!p) return io.print('Propagation failed.', 'crit');
    const look = lookAt(iss, Date.now(), { lat: loc.lat, lon: loc.lon });
    io.print('ISS (ZARYA) — SGP4 from CelesTrak elements', 'head');
    io.print(`subpoint ${toDD(p.lat, p.lon, 2)} · alt ${F.num(p.altKm, 0)} km · ${F.num(p.speed * 3600, 0)} km/h`);
    if (look) io.print(`from you: az ${look.az.toFixed(0)}° el ${look.el.toFixed(0)}° range ${F.num(look.rangeKm, 0)} km — ${look.el > 0 ? 'ABOVE HORIZON' : 'below horizon'}`, look.el > 0 ? 'ok' : 'dim');
    io.print(`element age ${F.rel(iss.epoch)} · catalog holds ${cat.length} objects`, 'dim');
  },
});

def({
  name: 'launches', desc: 'Upcoming orbital launches',
  async run(_, io) {
    const l = await need(launches, io);
    if (!l) return;
    table(io, [['NET (UTC)', 'T-', 'VEHICLE | MISSION', 'STATUS'], ...l.filter((x) => x.net > Date.now() - 3600_000).slice(0, 10).map((x) => [F.utcStamp(x.net), F.rel(x.net), x.name, x.statusAbbrev])]);
  },
});

def({
  name: 'solar', aliases: ['spacewx'], desc: 'Space weather: Kp, solar wind, X-ray flux, NOAA scales',
  async run(_, io) {
    const s = await need(spaceWx, io);
    if (!s) return;
    io.print('SPACE WEATHER', 'head');
    io.print(`NOAA scales  R${s.scales.R ?? '—'}  S${s.scales.S ?? '—'}  G${s.scales.G ?? '—'}`, (s.scales.G ?? 0) + (s.scales.R ?? 0) + (s.scales.S ?? 0) > 0 ? 'warn' : 'ok');
    io.print(`Kp ${s.kpNow?.toFixed(2) ?? '—'} · solar wind ${s.wind.speed ?? '—'} km/s · Bz ${s.mag.bz ?? '—'} nT · Bt ${s.mag.bt ?? '—'} nT`);
    io.print(`X-ray ${xrayClass(s.xrayNow)} · F10.7 ${s.f107 ?? '—'} sfu`);
    if (s.flares[0]) io.print(`last flare ${s.flares[0].cls} peaked ${F.rel(s.flares[0].max)}`, 'dim');
    if (s.missing.length) io.print(`partial: ${s.missing.join(', ')} did not load`, 'warn');
  },
});

def({
  name: 'network', aliases: ['net'], desc: 'Link state and public address',
  async run(_, io) {
    const l = linkInfo();
    io.print(`link ${l.online ? 'ONLINE' : 'OFFLINE'}`, l.online ? 'ok' : 'crit');
    if (l.supported) io.print(`browser estimate: ${l.effectiveType ?? '—'} · downlink ~${l.downlink ?? '—'} Mbps · rtt ~${l.rtt ?? '—'} ms${l.type ? ` · ${l.type}` : ''}`);
    else io.print('Network Information API is not available in this browser.', 'dim');
    const ip = await need(publicIp, io);
    if (ip) io.print(`public address ${ip.ip}`);
    io.print('Run "ping" for a latency test.', 'dim');
  },
});

def({
  name: 'ping', usage: 'ping [count]', desc: 'HTTP round-trip latency to several edges (not ICMP)',
  async run([n], io) {
    const count = Math.min(12, Math.max(3, parseInt(n ?? '5', 10) || 5));
    io.print(`Timing ${count} HTTP round-trips per target…`, 'dim');
    const r = await runProbes(count);
    table(io, [['TARGET', 'MIN', 'MED', 'MAX', 'JITTER', 'LOSS'], ...r.map((x) => [x.label, x.min?.toFixed(0) ?? '—', x.median?.toFixed(0) ?? '—', x.max?.toFixed(0) ?? '—', x.jitter?.toFixed(0) ?? '—', x.lossPct.toFixed(0) + '%'])], [1, 2, 3, 4, 5]);
    const g = gradeLink(r);
    io.print(`${g.grade} — ${g.basis}`, g.cls as LineCls);
    const ok = r.filter((x) => x.median !== null);
    logNet('test', { medianMs: ok.length ? Math.round(ok.map((x) => x.median!).sort((a, b) => a - b)[Math.floor(ok.length / 2)]) : undefined, lossPct: Math.round(r.reduce((a, x) => a + x.lossPct, 0) / r.length), grade: g.grade });
  },
});

def({
  name: 'location', aliases: ['loc', 'pos'], usage: 'location [gps]', desc: 'Active position in every format; "gps" requests a device fix',
  args: () => ['gps'],
  run([sub], io) {
    if (sub === 'gps') {
      patchSettings({ activeLocation: 'gps' });
      startGps();
      return io.print('Requesting device position…', 'dim');
    }
    const l = getActiveLocation();
    const g = getGps();
    io.print(l.source === 'gps' ? `GPS FIX ±${Math.round(l.accuracy ?? 0)} m` : `SAVED LOCATION — ${l.name}${g.status === 'denied' ? ' (GPS permission denied)' : ''}`, 'head');
    io.print(`DD    ${toDD(l.lat, l.lon, 6)}`);
    io.print(`DMS   ${toDMS(l.lat, l.lon)}`);
    try {
      io.print(`UTM   ${formatUTM(toUTM(l.lat, l.lon))}`);
      io.print(`MGRS  ${toMGRS(l.lat, l.lon)}`);
    } catch {
      io.print('UTM/MGRS undefined at this latitude', 'dim');
    }
    io.print(`GRID  ${toMaidenhead(l.lat, l.lon)}`);
    if (l.altitude !== undefined && l.altitude !== null) io.print(`ALT   ${F.qs(F.len(l.altitude))}`);
  },
});

def({
  name: 'convert', usage: 'convert <coordinate>', desc: 'Convert DD, DMS, UTM, MGRS or Maidenhead',
  run(args, io) {
    try {
      const p = parseCoordinate(args.join(' '));
      io.print(`parsed as ${p.format}`, 'dim');
      io.print(`DD    ${toDD(p.lat, p.lon, 6)}`);
      io.print(`DMS   ${toDMS(p.lat, p.lon)}`);
      io.print(`UTM   ${formatUTM(toUTM(p.lat, p.lon))}`);
      io.print(`MGRS  ${toMGRS(p.lat, p.lon)}`);
      io.print(`GRID  ${toMaidenhead(p.lat, p.lon)}`);
    } catch (e: any) {
      io.print(e.message, 'crit');
    }
  },
});

def({
  name: 'bearing', usage: 'bearing <lat,lon | waypoint> | <A> to <B>', desc: 'Distance and bearing from the active position, or between two points',
  args: () => waypoints.get().map((w) => w.name),
  run(args, io) {
    const q = args.join(' ');
    const wp = waypoints.get().find((w) => w.name.toLowerCase() === q.toLowerCase());
    try {
      // "bearing A to B" (or two lat,lon pairs) measures between two points.
      const pair = q.split(/\s+to\s+/i).length === 2 ? q.split(/\s+to\s+/i) : /^\S+,\S+\s+\S+,\S+$/.test(q.trim()) ? q.trim().split(/\s+/) : null;
      const to = wp ?? parseCoordinate(pair ? pair[1] : q);
      const l = pair ? parseCoordinate(pair[0]) : getActiveLocation();
      const d = distanceKm(l.lat, l.lon, to.lat, to.lon);
      const b = bearingDeg(l.lat, l.lon, to.lat, to.lon);
      io.print(`${F.qs(F.dist(d))} at ${b.toFixed(1)}° true (${compassPoint(b)})`, 'ac');
    } catch (e: any) {
      io.print(e.message, 'crit');
    }
  },
});

def({
  name: 'sun', desc: 'Sun and moon for the active location',
  run(_, io) {
    const l = getActiveLocation(), now = Date.now();
    const st = sunTimes(now, l.lat, l.lon), sp = sunPosition(now, l.lat, l.lon), mp = moonPhase(now);
    const day0 = new Date(now); day0.setHours(0, 0, 0, 0);
    const mt = moonTimes(+day0, l.lat, l.lon);
    io.print(`sun   az ${sp.azimuth.toFixed(0)}° el ${sp.altitude.toFixed(1)}°`);
    io.print(`      rise ${st.sunrise ? F.clock(st.sunrise) : '—'} · noon ${F.clock(st.solarNoon)} · set ${st.sunset ? F.clock(st.sunset) : '—'} · day ${F.duration(st.dayLength)}`);
    io.print(`moon  ${mp.name} · ${(mp.fraction * 100).toFixed(0)}% lit · age ${mp.ageDays.toFixed(1)} d`);
    io.print(`      rise ${mt.rise ? F.clock(mt.rise) : '—'} · set ${mt.set ? F.clock(mt.set) : '—'}`);
    io.print('Computed on-device.', 'dim');
  },
});

def({
  name: 'waypoint', aliases: ['wp'], usage: 'waypoint [add <name> [coordinate]]', desc: 'List waypoints or mark one (defaults to the active position)',
  args: () => ['add'],
  run(args, io) {
    if (args[0] === 'add') {
      const name = args[1];
      if (!name) return io.print('usage: waypoint add <name> [coordinate]', 'warn');
      try {
        const l = args.length > 2 ? parseCoordinate(args.slice(2).join(' ')) : getActiveLocation();
        waypoints.set((w) => [{ id: uid(), name, lat: l.lat, lon: l.lon, created: Date.now() }, ...w]);
        io.print(`Marked ${name} at ${toDD(l.lat, l.lon)}`, 'ok');
      } catch (e: any) {
        io.print(e.message, 'crit');
      }
      return;
    }
    const l = getActiveLocation();
    const list = waypoints.get();
    if (!list.length) return io.print('No waypoints saved. Try: waypoint add camp', 'dim');
    table(io, [['NAME', 'POSITION', 'RANGE', 'BRG'], ...list.map((w) => [w.name, toDD(w.lat, w.lon, 4), F.qs(F.dist(distanceKm(l.lat, l.lon, w.lat, w.lon))), bearingDeg(l.lat, l.lon, w.lat, w.lon).toFixed(0) + '°'])], [2, 3]);
  },
});

def({
  name: 'note', usage: 'note <text>', desc: 'Save a quick note (or list recent notes)',
  run(args, io) {
    if (!args.length) {
      const list = notes.get().slice(0, 8);
      if (!list.length) return io.print('No notes yet.', 'dim');
      return list.forEach((n) => io.print(`${pad(F.rel(n.updated), 9)} ${n.title}`));
    }
    const text = args.join(' ');
    const t = Date.now();
    notes.set((n) => [{ id: uid(), title: text.slice(0, 48), body: text, tags: ['console'], created: t, updated: t }, ...n]);
    io.print('Note saved.', 'ok');
  },
});

def({
  name: 'open', aliases: ['goto', 'cd'], usage: 'open <module>', desc: 'Switch module',
  args: () => MODULES.map((m) => m.id),
  run([id], io) {
    const m = MODULES.find((x) => x.id === id || x.short.toLowerCase() === id?.toLowerCase());
    if (!m) return io.print(`Modules: ${MODULES.map((x) => x.id).join(', ')}`, 'warn');
    go(m.id);
  },
});

def({
  name: 'theme', usage: 'theme <obsidian|phantom|signal>', desc: 'Switch visual theme',
  args: () => ['obsidian', 'phantom', 'signal'],
  run([t], io) {
    if (!['obsidian', 'phantom', 'signal'].includes(t)) return io.print('usage: theme <obsidian|phantom|signal>', 'warn');
    patchSettings({ theme: t as ThemeId, accent: 'theme' });
    applyAppearance();
    io.print(`Theme set to ${t}.`, 'ok');
  },
});

def({
  name: 'refresh', desc: 'Reload every active data source now',
  async run(_, io) {
    io.print('Refreshing active sources…', 'dim');
    const res = await refreshAll();
    const bad = res.filter((r) => r.status === 'error').length;
    io.print(`${res.length - bad}/${res.length} sources refreshed${bad ? `, ${bad} failed (see "sources")` : ''}.`, bad ? 'warn' : 'ok');
  },
});

def({
  name: 'time', desc: 'UTC and configured time zones',
  run(_, io) {
    const now = Date.now();
    for (const z of settings.get().zones) io.print(`${pad(z, 22)} ${F.dateShort(now, z)} ${F.clock(now, z, true)}  ${F.tzOffsetLabel(z, now)}`);
  },
});

def({
  name: 'export', desc: 'Size of the local data bundle (download it from Config → Backup)',
  run(_, io) {
    const data = exportAll();
    io.print(`${Object.keys(data).length} stores · ${(JSON.stringify(data).length / 1024).toFixed(1)} KB`, 'ac');
    go('settings/backup');
  },
});

def({ name: 'clear', aliases: ['cls'], desc: 'Clear the console', run: (_, io) => io.clear() });

export const COMMANDS = cmds;
export function find(name: string): Command | undefined {
  const n = name.toLowerCase();
  return cmds.find((c) => c.name === n || c.aliases?.includes(n));
}

/** Set by commands-extra: user aliases and near-miss suggestions. */
export const hooks: { expand: (line: string) => string; suggest: (name: string) => string | null } = { expand: (l) => l, suggest: () => null };

export async function execute(line: string, io: Io, depth = 0): Promise<void> {
  // "a ; b" runs commands in sequence.
  const chain = line.split(/\s*;\s*/).filter(Boolean);
  if (chain.length > 1 && depth === 0) {
    for (const part of chain) await execute(part, io, 1);
    return;
  }
  const parts = hooks.expand(line.trim()).split(/\s+/).filter(Boolean);
  if (!parts.length) return;
  const c = find(parts[0]);
  if (!c) {
    const near = hooks.suggest(parts[0]);
    io.print(`Unknown command: ${parts[0]}${near ? ` — did you mean "${near}"?` : ''} — type "help"`, 'crit');
    return;
  }
  try {
    await c.run(parts.slice(1), io);
  } catch (e: any) {
    io.print(`Command failed: ${e?.message ?? e}`, 'crit');
  }
}

/** Completions for the text before the cursor. */
export function complete(line: string): string[] {
  const parts = line.split(/\s+/);
  if (parts.length <= 1) {
    const p = parts[0].toLowerCase();
    return cmds.flatMap((c) => [c.name, ...(c.aliases ?? [])]).filter((n) => n.startsWith(p)).sort();
  }
  const c = find(parts[0]);
  if (!c?.args || parts.length > 2) return [];
  const p = parts[1].toLowerCase();
  return c.args().filter((a) => a.toLowerCase().startsWith(p)).map((a) => `${parts[0]} ${a}`);
}

/**
 * Deterministic keyword router used by the assistant panel when no AI backend
 * is connected. It maps a plain-language request to a console command; it is
 * not a language model and says so in the UI.
 */
export function routeIntent(text: string): string | null {
  const t = text.toLowerCase();
  const rules: [RegExp, string][] = [
    [/\b(pass|passes|overhead|visible tonight)\b/, 'satellites passes'],
    [/\b(iss|space station|satellite)/, 'satellites'],
    [/\b(launch|rocket|spacex|falcon|starship)/, 'launches'],
    [/\b(aurora|kp|solar|flare|geomagnetic|space weather)/, 'solar'],
    [/\b(alert|warning|watch|advisory)/, 'alerts'],
    [/\b(weather|forecast|temperature|rain|wind|pressure|humid)/, 'weather'],
    [/\b(earthquake|quake|seismic)/, 'intel quakes'],
    [/\b(cve|vulnerab|exploit|cyber|kev)/, 'intel cyber'],
    [/\b(outage|internet down|disruption)/, 'intel outages'],
    [/\b(tech|hacker news)/, 'intel tech'],
    [/\b(news|headline|world)/, 'intel world'],
    [/\b(bitcoin|btc|eth|crypto)/, 'crypto'],
    [/\b(market|stock|index|indices|yield|treasury|oil|gas|sentiment|s&p|nasdaq|dow)/, 'markets'],
    [/\b(ping|latency|lag|speed)/, 'ping'],
    [/\b(network|connection|ip address|online|wifi)/, 'network'],
    [/\b(where am i|location|position|coordinates|gps|grid)/, 'location'],
    [/\b(sun|sunrise|sunset|moon)/, 'sun'],
    [/\b(time|utc|zulu)/, 'time'],
    [/\b(status|health|system)/, 'status'],
    [/\b(waypoint)/, 'waypoint'],
    [/\b(refresh|reload|update)/, 'refresh'],
  ];
  return rules.find(([re]) => re.test(t))?.[1] ?? null;
}
