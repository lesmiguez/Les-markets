/**
 * Second wave of console commands: briefing, system, calculator, preferences,
 * aliases, small utilities and a few discoverable extras. Importing this file
 * registers them.
 */
import { COMMANDS, hooks, find, execute, type Command, type Io } from './commands';
import { createStore } from './store';
import { settings, patchSettings, applyAppearance } from './settings';
import { getActiveLocation } from './location';
import { getActivity, getCounters, sessionStart } from './activity';
import { bookmarks, recents, openDossier } from './dossier';
import { buildBriefing, ranked, headline, lastSeen, snapshotSeen, type BriefInput } from './briefing';
import { evaluate, CALC_FUNCTIONS, CALC_CONSTANTS } from './calc';
import { termHistory } from './userdata';
import { distanceKm, bearingDeg, compassPoint } from './geo';
import { moonPhase, moonPosition } from './astro';
import * as F from './format';
import { toast } from '../ui';
import { weather, localAlerts } from '../sources/weather';
import { spaceWx, launches } from '../sources/space';
import { quakes } from '../sources/intel';
import { snapshot, crypto as cryptoQuotes } from '../sources/finance';
import { linkInfo } from '../sources/net';

const def = (c: Command) => COMMANDS.push(c);
const rows = (io: Io, r: (string | number)[][]) => {
  if (!r.length) return;
  const w = r[0].map((_, i) => Math.max(...r.map((x) => String(x[i] ?? '').length)));
  r.forEach((x) => io.print(x.map((c, i) => String(c ?? '').padEnd(w[i])).join('  ').trimEnd()));
};

// ---- Aliases ---------------------------------------------------------------------
export const aliases = createStore<Record<string, string>>('term-aliases', { wx: 'weather', q: 'quake', b: 'brief', ll: 'location', mkt: 'markets', sat: 'satellites' }, { sync: true });
hooks.expand = (line) => {
  const [head, ...rest] = line.split(/\s+/);
  const a = aliases.get()[head?.toLowerCase() ?? ''];
  return a && !find(head) ? [a, ...rest].join(' ') : line;
};
const lev = (a: string, b: string) => {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
};
hooks.suggest = (name) => {
  const all = [...COMMANDS.flatMap((c) => [c.name, ...(c.aliases ?? [])]), ...Object.keys(aliases.get())];
  const best = all.filter((n) => n.length > 1).map((n) => ({ n, d: lev(name.toLowerCase(), n) })).sort((a, b) => a.d - b.d)[0];
  return best && best.d <= 2 && best.d < name.length ? best.n : null;
};

def({
  name: 'alias', usage: 'alias [name=command]', desc: 'List shortcuts, or create one (alias wx=weather)',
  run(args, io) {
    // Both "alias wx=weather" and "alias wx weather" work.
    const m = /^([a-z0-9_-]+)(?:=|\s+)(.+)$/i.exec(args.join(' '));
    if (!m) {
      io.print('ALIASES', 'head');
      rows(io, Object.entries(aliases.get()).map(([k, v]) => [k, '→', v]));
      return io.print('Create one with: alias name=command', 'dim');
    }
    if (find(m[1])) return io.print(`"${m[1]}" is already a command.`, 'warn');
    aliases.set((a) => ({ ...a, [m[1].toLowerCase()]: m[2].trim() }));
    io.print(`${m[1]} → ${m[2].trim()}`, 'ok');
  },
});
def({
  name: 'unalias', usage: 'unalias <name>', desc: 'Remove a shortcut', args: () => Object.keys(aliases.get()),
  run([n], io) {
    if (!n || !(n in aliases.get())) return io.print('No such alias.', 'warn');
    aliases.set((a) => Object.fromEntries(Object.entries(a).filter(([k]) => k !== n)));
    io.print(`Removed ${n}.`, 'ok');
  },
});

// ---- Briefing and system ---------------------------------------------------------
async function briefInput(): Promise<BriefInput> {
  const [wx, al, sw, qk, sn, cr, la] = await Promise.all([weather.ensure(), localAlerts.ensure(), spaceWx.ensure(), quakes.ensure(), snapshot.ensure(), cryptoQuotes.ensure(), launches.ensure()]);
  return { now: Date.now(), loc: getActiveLocation(), online: linkInfo().online, wx: wx.data, alerts: al.data, space: sw.data, quakes: qk.data, snap: sn.data, crypto: cr.data, launches: la.data, prev: lastSeen.get() };
}
def({
  name: 'brief', aliases: ['briefing', 'sitrep'], usage: 'brief [all|read]', desc: 'Situation briefing built from loaded data by fixed rules',
  args: () => ['all', 'read'],
  async run([mode], io) {
    const input = await briefInput();
    const items = ranked(buildBriefing(input));
    const h = headline(items);
    io.print(`BRIEFING · ${F.stamp(input.now)} · ${h.text.toUpperCase()}`, 'head');
    const shown = mode === 'all' ? items : items.filter((x) => x.level > 0 || ['wx-now', 'session', 'sun', 'kp'].includes(x.id));
    for (const sec of ['Changes', 'Here', 'Planet', 'Space', 'Markets', 'Sky'] as const) {
      const li = shown.filter((x) => x.section === sec);
      if (!li.length) continue;
      io.print(sec === 'Changes' ? 'SINCE YOU LAST LOOKED' : sec.toUpperCase(), 'dim');
      for (const it of li) io.print(`${['·', '›', '»', '!'][it.level]} ${it.text}`, (['', 'ac', 'warn', 'crit'] as const)[it.level]);
    }
    if (mode === 'read') { lastSeen.set(snapshotSeen(input)); io.print('Marked as read.', 'ok'); }
    else io.print('Fixed rules on loaded data, no AI. "brief all" shows every line; "brief read" marks it read.', 'dim');
  },
});
def({
  name: 'activity', aliases: ['log'], usage: 'activity [count]', desc: 'What NEXUS has actually done this session',
  run([n], io) {
    const log = getActivity().slice(0, Math.min(60, +n || 15));
    if (!log.length) return io.print('Nothing logged yet.', 'dim');
    for (const a of [...log].reverse()) io.print(`${F.clock(a.t, undefined, true)}  ${a.kind.padEnd(6)} ${a.text}${a.ms !== undefined ? `  (${a.ms} ms)` : ''}`, a.kind === 'error' ? 'crit' : '');
  },
});
def({
  name: 'uptime', desc: 'Session length and request counts',
  run(_, io) {
    const c = getCounters();
    io.print(`up ${F.duration(Date.now() - sessionStart)} · ${c.fetches} requests, ${c.errors} failed · ${c.navs} screens opened`);
  },
});
def({
  name: 'storage', aliases: ['df'], desc: 'Space NEXUS uses on this device',
  async run(_, io) {
    const e = await navigator.storage?.estimate?.();
    if (!e?.usage) return io.print('This browser does not report storage use.', 'warn');
    io.print(`${(e.usage / 1048576).toFixed(1)} MB used${e.quota ? ` of ${(e.quota / 1073741824).toFixed(1)} GB allowed` : ''} · on this device only`);
  },
});
def({
  name: 'bookmarks', aliases: ['bm'], usage: 'bookmarks [number]', desc: 'List saved items, or open one by number',
  run([n], io) {
    const list = bookmarks.get();
    if (!list.length) return io.print('No bookmarks yet. Open an event and tap Bookmark.', 'dim');
    if (n && list[+n - 1]) return openDossier(list[+n - 1]);
    rows(io, list.slice(0, 30).map((b, i) => [i + 1, b.kind, b.title.slice(0, 60), F.rel(b.savedAt)]));
  },
});
def({
  name: 'recent', usage: 'recent [number]', desc: 'Things you opened recently, or reopen one by number',
  run([n], io) {
    const list = recents.get();
    if (!list.length) return io.print('Nothing opened yet.', 'dim');
    if (n && list[+n - 1]) return openDossier(list[+n - 1]);
    rows(io, list.slice(0, 15).map((b, i) => [i + 1, b.kind, b.title.slice(0, 60), F.rel(b.openedAt)]));
  },
});
def({
  name: 'quake', aliases: ['quakes'], usage: 'quake [near|big|<min magnitude>]', desc: 'Recent earthquakes; opens the first one with "quake near open"',
  args: () => ['near', 'big'],
  async run([mode = 'big', open], io) {
    const st = await quakes.ensure();
    if (!st.data) return io.print(`Earthquake feed unavailable: ${st.error ?? 'no data'}`, 'crit');
    const l = getActiveLocation();
    let list = st.data.map((q) => ({ q, d: distanceKm(l.lat, l.lon, q.lat, q.lon) }));
    if (mode === 'near') list = list.sort((a, b) => a.d - b.d);
    else list = list.filter((x) => x.q.mag >= (Number(mode) || 4.5)).sort((a, b) => b.q.mag - a.q.mag);
    io.print(`[USGS · ${st.data.length} events loaded]`, 'dim');
    rows(io, [['MAG', 'WHEN', 'DISTANCE', 'WHERE'], ...list.slice(0, 10).map(({ q, d }) => [`M${q.mag.toFixed(1)}`, F.rel(q.time), `${F.qs(F.dist(d))} ${compassPoint(bearingDeg(l.lat, l.lon, q.lat, q.lon))}`, q.place.slice(0, 44)])]);
    const first = list[0]?.q;
    if (open === 'open' && first) openDossier({ id: first.id, kind: 'quake', title: `M${first.mag.toFixed(1)} — ${first.place}`, time: first.time, lat: first.lat, lon: first.lon, source: 'USGS', url: first.url, meta: { mag: first.mag, depthKm: first.depth } });
  },
});
def({
  name: 'moon', desc: 'Moon phase and position for your location',
  run(_, io) {
    const l = getActiveLocation();
    const p = moonPhase(Date.now());
    const pos = moonPosition(Date.now(), l.lat, l.lon);
    io.print(`${p.name} · ${Math.round(p.fraction * 100)}% lit · ${p.ageDays.toFixed(1)} days old`);
    io.print(`azimuth ${Math.round(pos.azimuth)}° · elevation ${pos.altitude.toFixed(1)}° · ${pos.altitude > 0 ? 'above' : 'below'} the horizon · ${F.num(pos.distanceKm)} km away`, 'dim');
  },
});

// ---- Calculator and utilities ----------------------------------------------------
let ans = 0;
def({
  name: 'calc', aliases: ['='], usage: 'calc <expression>', desc: 'Calculator: + - * / ^ % ! functions and "ans" (calc sqrt(2)*10)',
  run(args, io) {
    if (!args.length) return io.print(`functions: ${CALC_FUNCTIONS.join(' ')} · constants: ${CALC_CONSTANTS.join(' ')} ans`, 'dim');
    const v = evaluate(args.join(' '), { ans });
    if (!Number.isFinite(v)) return io.print(Number.isNaN(v) ? 'Not a number' : v > 0 ? '∞' : '-∞', 'warn');
    ans = v;
    io.print(`= ${Number.isInteger(v) ? v.toLocaleString('en-US') : +v.toPrecision(12)}`, 'ac');
  },
});
const SETTABLE: Record<string, { values: string[]; apply: (v: string) => void; get: () => string }> = {
  theme: { values: ['obsidian', 'phantom', 'signal'], apply: (v) => patchSettings({ theme: v as any, accent: 'theme' }), get: () => settings.get().theme },
  accent: { values: ['theme', 'cyan', 'blue', 'emerald', 'violet'], apply: (v) => patchSettings({ accent: v as any }), get: () => settings.get().accent },
  density: { values: ['compact', 'standard', 'comfortable'], apply: (v) => patchSettings({ density: v as any }), get: () => settings.get().density },
  units: { values: ['imperial', 'metric'], apply: (v) => patchSettings({ units: v as any }), get: () => settings.get().units },
  clock: { values: ['12', '24'], apply: (v) => patchSettings({ hour12: v === '12' }), get: () => (settings.get().hour12 ? '12' : '24') },
  motion: { values: ['on', 'off'], apply: (v) => patchSettings({ motion: v === 'on' }), get: () => (settings.get().motion ? 'on' : 'off') },
  refresh: { values: ['1', '2', '4'], apply: (v) => patchSettings({ refreshScale: +v }), get: () => String(settings.get().refreshScale) },
};
def({
  name: 'set', usage: 'set [name] [value]', desc: 'Show or change a preference (set units metric)',
  args: () => Object.keys(SETTABLE),
  run([k, v], io) {
    if (!k) return rows(io, Object.entries(SETTABLE).map(([n, d]) => [n, d.get(), `(${d.values.join(' | ')})`]));
    const d = SETTABLE[k];
    if (!d) return io.print(`Preferences: ${Object.keys(SETTABLE).join(', ')}`, 'warn');
    if (!v) return io.print(`${k} = ${d.get()}  (${d.values.join(' | ')})`);
    if (!d.values.includes(v)) return io.print(`${k} can be: ${d.values.join(', ')}`, 'warn');
    d.apply(v);
    applyAppearance();
    io.print(`${k} = ${v}`, 'ok');
  },
});
def({
  name: 'history', usage: 'history [count|clear]', desc: 'Commands you ran before',
  run([n], io) {
    if (n === 'clear') { termHistory.set([]); return io.print('History cleared.', 'ok'); }
    const h = termHistory.get().slice(0, +n || 20);
    [...h].reverse().forEach((c, i) => io.print(`${String(i + 1).padStart(3)}  ${c}`));
  },
});
def({
  name: 'find-command', aliases: ['apropos'], usage: 'apropos <word>', desc: 'Search commands by what they do',
  run(args, io) {
    const q = args.join(' ').toLowerCase();
    if (!q) return io.print('usage: apropos <word>', 'warn');
    const hit = COMMANDS.filter((c) => `${c.name} ${c.desc} ${c.usage ?? ''} ${(c.aliases ?? []).join(' ')}`.toLowerCase().includes(q));
    if (!hit.length) return io.print('No command mentions that.', 'dim');
    rows(io, hit.map((c) => [c.name, c.desc]));
  },
});
def({ name: 'echo', usage: 'echo <text>', desc: 'Print text', run: (a, io) => io.print(a.join(' ')) });
def({ name: 'date', desc: 'Current date and time, local and UTC', run: (_, io) => { const n = new Date(); io.print(`${n.toString()}`); io.print(`${n.toISOString()} · epoch ${Math.floor(+n / 1000)}`, 'dim'); } });
def({
  name: 'timer', usage: 'timer <minutes|90s|1h30m> [label]', desc: 'Count down and alert you while NEXUS is open',
  run([spec, ...label], io) {
    const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(spec ?? '') ?? [];
    const ms = /^\d+(\.\d+)?$/.test(spec ?? '') ? +spec * 60_000 : ((+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0)) * 1000;
    if (!ms) return io.print('usage: timer 5   ·   timer 90s tea   ·   timer 1h30m', 'warn');
    const name = label.join(' ') || 'Timer';
    const due = Date.now() + ms;
    setTimeout(() => {
      toast(`${name} — time is up`);
      navigator.vibrate?.([200, 100, 200]);
      if ('Notification' in window && Notification.permission === 'granted') new Notification('NEXUS timer', { body: `${name} — time is up` });
    }, ms);
    io.print(`${name} set for ${F.duration(ms)} — rings at ${F.clock(due, undefined, true)}. Keep NEXUS open.`, 'ok');
  },
});
const rnd = (n: number) => { const lim = Math.floor(0x100000000 / n) * n; const b = new Uint32Array(1); do crypto.getRandomValues(b); while (b[0] >= lim); return b[0] % n; };
def({
  name: 'roll', usage: 'roll [NdM]', desc: 'Roll dice with the secure random source (roll 2d6)',
  run([spec = '1d6'], io) {
    const m = /^(\d{1,2})d(\d{1,4})$/i.exec(spec);
    if (!m || !+m[1] || +m[2] < 2) return io.print('usage: roll 2d6', 'warn');
    const r = Array.from({ length: +m[1] }, () => rnd(+m[2]) + 1);
    io.print(`${r.join(' + ')}${r.length > 1 ? ` = ${r.reduce((a, b) => a + b, 0)}` : ''}`, 'ac');
  },
});
def({ name: 'flip', desc: 'Flip a coin', run: (_, io) => io.print(rnd(2) ? 'heads' : 'tails', 'ac') });
def({ name: 'uuid', desc: 'Generate a random UUID', run: (_, io) => io.print(crypto.randomUUID(), 'ac') });
def({
  name: 'hash', usage: 'hash <text>', desc: 'SHA-256 of some text, computed on this device',
  async run(args, io) {
    if (!args.length) return io.print('usage: hash <text>', 'warn');
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(args.join(' ')));
    io.print([...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join(''), 'ac');
  },
});
def({
  name: 'base64', usage: 'base64 <encode|decode> <text>', desc: 'Encode or decode Base64', args: () => ['encode', 'decode'],
  run([mode, ...rest], io) {
    const t = rest.join(' ');
    if (!t || !['encode', 'decode'].includes(mode)) return io.print('usage: base64 encode hello', 'warn');
    if (mode === 'encode') return io.print(btoa(String.fromCharCode(...new TextEncoder().encode(t))), 'ac');
    io.print(new TextDecoder().decode(Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))), 'ac');
  },
});
def({
  name: 'shortcuts', aliases: ['keys'], desc: 'Keyboard and touch shortcuts',
  run(_, io) {
    rows(io, [
      ['Ctrl/⌘ K  or  /', 'search everything and run commands'],
      ['Alt 1 … 0', 'jump to a screen'],
      ['Swipe the top bar', 'next / previous screen'],
      ['Tab', 'complete a command'],
      ['↑ ↓', 'recall earlier commands'],
      ['Ctrl L', 'clear the console'],
      ['a ; b', 'run two commands in a row'],
    ]);
  },
});

// ---- Discoverable extras ---------------------------------------------------------
def({ name: 'sudo', desc: 'Not that kind of console', run: (a, io) => { io.print(`Permission denied: "${a.join(' ') || 'sudo'}" would need an operating system.`, 'warn'); io.print('NEXUS is an application console. It can only do what the app itself can do.', 'dim'); } });
def({ name: 'whoami', desc: 'Who is at the console', run: (_, io) => { const l = getActiveLocation(); io.print('operator'); io.print(`${F.duration(Date.now() - sessionStart)} into this session · ${l.source === 'gps' ? 'GPS position' : `position from saved location “${l.name}”`} · no account, nothing leaves this device except data requests`, 'dim'); } });
def({ name: 'hello', aliases: ['hi'], desc: 'Say hello', run: (_, io) => { const h = new Date().getHours(); io.print(`Good ${h < 5 ? 'night' : h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening'}. Try "brief" for what is going on, or "help".`); } });
def({ name: '42', desc: '…', run: (_, io) => io.print('The answer. The question is still being computed; try "calc 6*7" in the meantime.', 'dim') });
def({ name: 'xyzzy', desc: '…', run: (_, io) => io.print('Nothing happens.', 'dim') });
def({ name: 'hal', desc: '…', run: (_, io) => { io.print("I'm sorry, Dave. I'm afraid I can't do that.", 'crit'); io.print('(Also: there is no AI in this console. Every command is ordinary code.)', 'dim'); } });
def({
  name: 'ascend', desc: 'About this build',
  run(_, io) {
    io.print('    ╱╲', 'ac'); io.print('   ╱  ╲   N E X U S', 'ac'); io.print('  ╱ ╱╲ ╲  project ascension', 'ac'); io.print(' ╱_╱  ╲_╲', 'ac');
    io.print(`${COMMANDS.length} commands · ${Object.keys(aliases.get()).length} aliases · up ${F.duration(Date.now() - sessionStart)}`, 'dim');
    io.print('Everything here runs on your device. No account, no keys, no server.', 'dim');
  },
});
def({
  name: 'tour', desc: 'Run a short guided tour of the console',
  async run(_, io) {
    for (const c of ['brief', 'quake near', 'moon', 'calc 2^10', 'uptime']) {
      io.print(`nexus> ${c}`, 'head');
      await execute(c, io, 1);
    }
    io.print('That was: brief · quake near · moon · calc · uptime. Type "help" for everything.', 'dim');
  },
});

// ---- Planet ------------------------------------------------------------------------
import { parseCoordinate, toDD } from './geo';
import { go } from './router';
import { waypoints } from './userdata';
const pointArg = (args: string[]) => {
  const q = args.join(' ').trim();
  if (!q) return getActiveLocation();
  const wp = waypoints.get().find((w) => w.name.toLowerCase() === q.toLowerCase());
  return wp ?? parseCoordinate(q);
};
def({
  name: 'globe', usage: 'globe [lat,lon | waypoint]', desc: 'Fly the 3D globe to a place (your position if none given)',
  args: () => waypoints.get().map((w) => w.name),
  async run(args, io) {
    const p = pointArg(args);
    const { globeRoute } = await import('../dossier/entity');
    go(globeRoute(p.lat, p.lon));
    io.print(`Globe → ${toDD(p.lat, p.lon, 3)}`, 'ok');
  },
});
def({
  name: 'inspect', usage: 'inspect [lat,lon | waypoint]', desc: 'Open the dossier for a place: local time, sun, distance, earthquake history',
  args: () => waypoints.get().map((w) => w.name),
  async run(args, io) {
    const p = pointArg(args);
    const { placeEntity } = await import('../dossier/entity');
    openDossier(placeEntity(p.lat, p.lon));
    io.print(`Dossier opened for ${toDD(p.lat, p.lon, 3)}`, 'ok');
  },
});

// ---- Knowledge ---------------------------------------------------------------------
import { searchLocal, searchStats, SEARCH_KIND_LABEL } from './knowledge';
def({
  name: 'find', aliases: ['search', 'grep'], usage: 'find <words> [--open]', desc: 'Search everything saved on this device (notes, pages, bookmarks, tables, gear)',
  run(args, io) {
    const open = args.includes('--open');
    const q = args.filter((a) => a !== '--open').join(' ');
    if (!q) return io.print('usage: find <words>', 'warn');
    const hits = searchLocal(q, 12);
    if (!hits.length) return io.print('Nothing saved on this device matches.', 'dim');
    if (open) return go(hits[0].route);
    rows(io, hits.map((h, i) => [i + 1, SEARCH_KIND_LABEL[h.kind], h.title.slice(0, 48), h.snippet.slice(0, 40)]));
    io.print('Add --open to jump to the first result.', 'dim');
  },
});
def({
  name: 'kb', usage: 'kb [graph|canvas|notes|bookmarks|db|search]', desc: 'Knowledge system: counts, or open one of its areas',
  args: () => ['graph', 'canvas', 'notes', 'bookmarks', 'db', 'search'],
  run([area], io) {
    if (area) return go(area === 'graph' ? 'graph' : `graph/${area}`);
    const st = searchStats() as Record<string, number>;
    rows(io, Object.entries(st).map(([k, v]) => [(SEARCH_KIND_LABEL as Record<string, string>)[k] ?? k, v]));
  },
});

// ---- Sky -----------------------------------------------------------------------------
import { BODIES, bodyState, riseTransitSet, compass16 } from './planets';
import { aurora, auroraAt } from '../sources/sky';
def({
  name: 'sky', aliases: ['planets'], usage: 'sky [all]', desc: 'Sun, Moon and planets: where they are in your sky right now',
  args: () => ['all'],
  run([all], io) {
    const l = getActiveLocation(), t = Date.now();
    const list = BODIES.map((b) => bodyState(b.id, t, l.lat, l.lon)).filter((b) => all === 'all' || b.alt > 0).sort((a, b) => b.alt - a.alt);
    io.print('Computed on this device for your position.', 'dim');
    if (!list.length) return io.print('Nothing in this list is above the horizon right now. Try "sky all".', 'dim');
    rows(io, [['BODY', 'DIRECTION', 'HEIGHT', 'BRIGHTNESS'], ...list.map((b) => [b.name, `${compass16(b.az)} ${Math.round(b.az)}°`, `${b.alt.toFixed(0)}°${b.alt < 0 ? ' (below)' : ''}`, `mag ${b.mag.toFixed(1)}`])]);
  },
});
def({
  name: 'planet', usage: 'planet <name>', desc: 'One body in detail: position, rise and set, distance',
  args: () => BODIES.map((b) => b.id),
  run([name], io) {
    const info = BODIES.find((b) => b.id === name?.toLowerCase() || b.name.toLowerCase() === name?.toLowerCase());
    if (!info) return io.print(`Bodies: ${BODIES.map((b) => b.id).join(', ')}`, 'warn');
    const l = getActiveLocation(), t = Date.now();
    const b = bodyState(info.id, t, l.lat, l.lon);
    const r = riseTransitSet(info.id, t, l.lat, l.lon);
    io.print(b.name.toUpperCase(), 'head');
    io.print(`${b.alt > 0 ? 'Up' : 'Down'} now: ${compass16(b.az)} (${Math.round(b.az)}°), ${b.alt.toFixed(1)}° ${b.alt > 0 ? 'above' : 'below'} the horizon · magnitude ${b.mag.toFixed(1)}`);
    io.print(r.alwaysUp ? 'Does not set in the next 24 h' : r.alwaysDown ? 'Does not rise in the next 24 h' : `rises ${r.rise ? F.clock(r.rise) : '—'} · highest ${F.clock(r.transit)} at ${r.transitAlt.toFixed(0)}° · sets ${r.set ? F.clock(r.set) : '—'}`);
    if (info.id !== 'sun') io.print(`${Math.round(b.elongation)}° from the Sun · light takes ${b.lightSec < 120 ? `${b.lightSec.toFixed(1)} s` : `${(b.lightSec / 60).toFixed(1)} min`} to arrive`, 'dim');
    io.print('Computed on this device (approximate elements).', 'dim');
  },
});
def({
  name: 'aurora', desc: 'Chance of northern or southern lights overhead, from the NOAA forecast',
  async run(_, io) {
    const st = await aurora.ensure();
    if (!st.data) return io.print(`Aurora forecast unavailable: ${st.error ?? 'no data'}`, 'crit');
    const l = getActiveLocation();
    const p = auroraAt(st.data, l.lat, l.lon);
    io.print('[NOAA SWPC OVATION — short-term forecast]', 'dim');
    io.print(`${Math.round(p)}% probability of visible aurora overhead at your position.`, p >= 30 ? 'ok' : p >= 10 ? 'warn' : '');
    io.print(p < 5 ? 'Not expected where you are. It also has to be dark and clear.' : 'Possible if the sky is dark and clear. Look toward the pole.', 'dim');
  },
});

// ---- Money -----------------------------------------------------------------------------
import { levelPayment } from './fin-math';
def({
  name: 'loan', usage: 'loan <amount> <rate %> <years>', desc: 'Monthly payment and total interest for a fixed-rate loan (loan 300000 6.5 30)',
  run([p, r, y], io) {
    const P = +String(p ?? '').replace(/[,$]/g, ''), R = +r, Y = +y;
    if (!(P > 0) || !(R >= 0) || !(Y > 0)) return io.print('usage: loan 300000 6.5 30', 'warn');
    const pay = levelPayment(P, R / 100, Y * 12);
    const money = (v: number) => v.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
    io.print(`${money(pay)} per month`, 'ac');
    io.print(`total paid ${money(pay * Y * 12)} · interest ${money(pay * Y * 12 - P)} · a model, not an offer`, 'dim');
  },
});

// ---- Workshop --------------------------------------------------------------------------
import { parseSubnet } from './subnet';
import { generatePassword, strength, decodeJwt, encodeText, decodeText } from './codec';
import { pressureAltitudeFt, densityAltitudeFt, inHgToHpa, windComponents, gaugeForDrop, voltageDrop, awgLabel } from './engineering';
def({
  name: 'subnet', aliases: ['cidr'], usage: 'subnet <address/prefix>', desc: 'Work out a network: range, mask and how many devices fit (subnet 192.168.1.10/24)',
  run(args, io) {
    try {
      const s = parseSubnet(args.join(' ')) as unknown as Record<string, unknown>;
      const show: [string, string][] = [['network', 'network'], ['mask', 'mask'], ['firstHost', 'first device'], ['lastHost', 'last device'], ['last', 'broadcast / last address'], ['hosts', 'devices that fit'], ['scope', 'kind']];
      rows(io, show.filter(([k]) => s[k] !== undefined && s[k] !== null).map(([k, l]) => [l, typeof s[k] === 'string' ? (s[k] as string) : Number(s[k]).toLocaleString('en-US')]));
    } catch (e) {
      io.print((e as Error).message, 'warn');
    }
  },
});
def({
  name: 'pw', aliases: ['password'], usage: 'pw [length]', desc: 'Make a random password on this device (pw 20). It is never sent anywhere.',
  run([n], io) {
    try {
      const p = generatePassword({ length: n ? +n : 20, classes: ['lower', 'upper', 'digits', 'symbols'], noAmbiguous: true, requireEach: true });
      io.print(p.value, 'ac');
      io.print(`${Math.round(p.bits)} bits of randomness · ${strength(p.bits).label} · more options: Tools → Password`, 'dim');
    } catch (e) {
      io.print((e as Error).message, 'warn');
    }
  },
});
def({
  name: 'jwt', usage: 'jwt <token>', desc: 'Show what is inside a JSON Web Token. The signature is NOT checked.',
  run([t], io) {
    try {
      const j = decodeJwt(t ?? '');
      io.print('[decoded only — signature not verified]', 'dim');
      io.print(JSON.stringify(j.header, null, 1));
      io.print(JSON.stringify(j.payload, null, 1));
      if (j.expires) io.print(`expires ${new Date(j.expires).toISOString()}${j.expires < Date.now() ? ' — already expired' : ''}`, j.expires < Date.now() ? 'warn' : 'dim');
    } catch (e) {
      io.print((e as Error).message, 'warn');
    }
  },
});
for (const kind of ['rot13', 'morse', 'hex'] as const) {
  def({
    name: kind, usage: `${kind} [-d] <text>`, desc: `${kind === 'hex' ? 'Hex' : kind === 'morse' ? 'Morse code' : 'ROT13'}: encode text, or decode with -d`,
    run(args, io) {
      const dec = args[0] === '-d';
      const t = (dec ? args.slice(1) : args).join(' ');
      if (!t) return io.print(`usage: ${kind} hello   or   ${kind} -d <coded text>`, 'warn');
      try {
        io.print(dec ? decodeText(kind, t) : encodeText(kind, t), 'ac');
      } catch (e) {
        io.print((e as Error).message, 'warn');
      }
    },
  });
}
def({
  name: 'qr', usage: 'qr', desc: 'Open the QR code maker',
  run(_, io) {
    go('field/qr');
    io.print('Opening Tools → QR maker.', 'dim');
  },
});
def({
  name: 'da', usage: 'da <elevation ft> <altimeter inHg> <temp °C>', desc: 'Density altitude from numbers you type (da 5000 30.12 28). A planning aid.',
  run([e, a, t], io) {
    const E = +e, A = +a, T = +t;
    if (![E, A, T].every(Number.isFinite) || !(A > 20)) return io.print('usage: da 5000 30.12 28', 'warn');
    const pa = pressureAltitudeFt(E, inHgToHpa(A));
    const d = densityAltitudeFt(pa, T);
    io.print(`density altitude ${Math.round(d.da).toLocaleString()} ft`, 'ac');
    io.print(`pressure altitude ${Math.round(pa).toLocaleString()} ft · ${d.isaDev >= 0 ? '+' : ''}${d.isaDev.toFixed(1)} °C from standard · computed from your inputs, not measured`, 'dim');
  },
});
def({
  name: 'xwind', usage: 'xwind <runway> <wind from °> <kt>', desc: 'Headwind and crosswind for a runway (xwind 13 170 14)',
  run([r, d, k], io) {
    let R = +r;
    const D = +d, K = +k;
    if (![R, D, K].every(Number.isFinite)) return io.print('usage: xwind 13 170 14', 'warn');
    if (R <= 36) R *= 10;
    const w = windComponents(R, D, K);
    io.print(`${w.headwind >= 0 ? 'headwind' : 'TAILWIND'} ${Math.abs(w.headwind).toFixed(0)} kt · crosswind ${Math.abs(w.crosswind).toFixed(0)} kt from the ${w.crosswind >= 0 ? 'right' : 'left'}`, w.headwind < 0 ? 'warn' : 'ac');
  },
});
def({
  name: 'awg', usage: 'awg <amps> <one-way feet> <volts> [max drop %]', desc: 'Smallest copper wire for a run (awg 20 15 12). Default limit: 3% drop.',
  run([a, f, v, p], io) {
    const A = +a, FT = +f, V = +v, P = p ? +p : 3;
    if (!(A > 0) || !(FT > 0) || !(V > 0) || !(P > 0)) return io.print('usage: awg 20 15 12', 'warn');
    const g = gaugeForDrop(A, FT * 0.3048, V, P);
    if (g === null) return io.print('No wire in the table is big enough. Shorten the run or raise the voltage.', 'warn');
    const d = voltageDrop(g, A, FT * 0.3048, V);
    io.print(`${awgLabel(g)} AWG`, 'ac');
    io.print(`drop ${d.drop.toFixed(2)} V (${d.percent.toFixed(1)}%) · ${d.loss.toFixed(1)} W lost as heat · a guide — follow your local electrical code`, 'dim');
  },
});

// ---- Radio -----------------------------------------------------------------------------
import { antennaLengths, losRangeKm, fsplDb, matchFromVswr } from './rf';
const ftIn = (m: number) => `${m.toFixed(2)} m (${(m * 3.28084).toFixed(2)} ft)`;
def({
  name: 'antenna', usage: 'antenna <MHz>', desc: 'Starting lengths for a simple antenna at a frequency (antenna 146.52)',
  run([f], io) {
    const F0 = +f;
    if (!(F0 > 0)) return io.print('usage: antenna 146.52', 'warn');
    const a = antennaLengths(F0);
    rows(io, [['wavelength', ftIn(a.lambda)], ['half-wave dipole, total', ftIn(a.dipole)], ['each dipole leg', ftIn(a.dipoleLeg)], ['quarter-wave vertical', ftIn(a.quarterVertical)], ['5/8-wave vertical', ftIn(a.fiveEighths)]]);
    io.print('Starting points. Cut a little long and trim while measuring. More in Network → Calculators.', 'dim');
  },
});
def({
  name: 'horizon', usage: 'horizon <height m> [other height m]', desc: 'How far radio line-of-sight reaches from an antenna height (horizon 10 2)',
  run([a, b], io) {
    const A = +a, B = b ? +b : 0;
    if (!(A >= 0) || !(B >= 0) || a === undefined) return io.print('usage: horizon 10 2', 'warn');
    const km = losRangeKm(A, B);
    io.print(`${km.toFixed(1)} km (${(km * 0.621371).toFixed(1)} mi)`, 'ac');
    io.print('Over smooth ground with a standard atmosphere. Hills, trees and buildings shorten it.', 'dim');
  },
});
def({
  name: 'fspl', usage: 'fspl <MHz> <km>', desc: 'Signal loss over open space between two antennas (fspl 915 5)',
  run([f, k], io) {
    const F0 = +f, K = +k;
    if (!(F0 > 0) || !(K > 0)) return io.print('usage: fspl 915 5', 'warn');
    io.print(`${fsplDb(F0, K).toFixed(1)} dB free-space path loss`, 'ac');
  },
});
def({
  name: 'swr', usage: 'swr <value>', desc: 'What an SWR reading means: power reflected and lost (swr 1.5)',
  run([v], io) {
    const V = +v;
    if (!(V >= 1)) return io.print('usage: swr 1.5', 'warn');
    const m = matchFromVswr(V);
    io.print(`${m.reflectedPct.toFixed(1)}% of power reflected · return loss ${Number.isFinite(m.returnLossDb) ? m.returnLossDb.toFixed(1) + ' dB' : 'perfect'} · mismatch loss ${m.mismatchLossDb.toFixed(2)} dB`, V <= 1.5 ? 'ok' : V <= 2 ? 'warn' : 'crit');
  },
});

// ---- Simulation lab --------------------------------------------------------------------
const SIMS: [string, string][] = [
  ['orbit', 'Orbital mechanics'], ['nbody', 'N-body gravity'], ['radio', 'Radio link over terrain'], ['solar', 'Solar energy'], ['growth', 'Compound growth'],
  ['flight', 'Gliding flight'], ['pendulum', 'Double pendulum'], ['waves', 'Wave interference'], ['lorenz', 'Lorenz attractor'], ['network', 'Network resilience'],
];
def({
  name: 'lab', aliases: ['sim'], usage: 'lab [name]', desc: 'Open a simulation (lab orbit). Type lab list to see them all.', args: () => ['list', ...SIMS.map((s) => s[0])],
  run([n], io) {
    if (n === 'list') return rows(io, SIMS);
    if (n && !SIMS.some((s) => s[0] === n)) return io.print(`No simulation called "${n}". Try: ${SIMS.map((s) => s[0]).join(', ')}`, 'warn');
    go(n ? `lab/${n}` : 'lab');
    io.print(n ? `Opening the ${n} simulation. It is a model, not live data.` : 'Opening the Simulation Laboratory.', 'dim');
  },
});

// ---- Nuclear awareness -----------------------------------------------------------------
import { nuclearSites } from '../sources/nuclear';
import { zoneOf } from './nuclear';
def({
  name: 'nuclear', aliases: ['nuke', 'reactors'], desc: 'Nearest nuclear power plants and whether you are inside an emergency zone',
  async run(_, io) {
    const st = await nuclearSites.ensure();
    if (!st.data) return io.print(`Reactor list unavailable: ${st.error ?? 'no data'}`, 'crit');
    const l = getActiveLocation();
    const seen = new Set<string>();
    const near = st.data.plants
      .filter((p) => p.s === 'op')
      .map((p) => ({ p, km: distanceKm(l.lat, l.lon, p.la, p.lo) }))
      .sort((a, b) => a.km - b.km)
      .filter(({ p }) => { const k = `${p.la.toFixed(1)},${p.lo.toFixed(1)}`; return seen.has(k) ? false : (seen.add(k), true); })
      .slice(0, 5);
    io.print(`[reference list, last edited ${st.data.datasetUpdated} — not a live feed]`, 'dim');
    rows(io, near.map(({ p, km }) => {
      const z = zoneOf(km);
      return [p.n.replace(/\s*\(.*?\)\s*$/, '').replace(/[-\s]\d+[A-Z]?$/, ''), `${F.qs(F.dist(km))} ${compassPoint(bearingDeg(l.lat, l.lon, p.la, p.lo))}`, z === 'plume' ? 'inside 10-mile zone' : z === 'ingestion' ? 'inside 50-mile zone' : 'outside both zones'];
    }));
    io.print('A nearby plant is normal and is not a warning. Full picture: World → Nuclear near me.', 'dim');
  },
});
