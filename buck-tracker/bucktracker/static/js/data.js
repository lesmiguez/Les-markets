// What the app knows, read once and kept current. One item is one deer in one photo.
import { api, toast, oops, day } from './ui.js';

export const VIEW = { f: 'Front', s: 'Side', b: 'Rear', x: 'Head down' };
export let K = { photos: {}, bucks: {}, tracks: {}, cams: [], records: {} }, all = [], deer = {};
let byBuck = new Map(), version = 0, cache = {};

let asked = 0, have = 0;
export async function load() {
  const n = ++asked, k = await api('catalog'), bucks = {}, records = {}, seen = new Set();
  if (n < have) return; have = n; // a newer copy is already here
  for (const b of k.bucks) bucks[b.id] = b;
  for (const r of k.records) records[`${r.buck_id}-${r.season}`] = r;
  all = k.deer.map(([id, p, b, h, q, v, hand, t, who, sure, ask]) => { seen.add(p); return { id, p, b, h, q, v, hand, t, who, sure: sure === 1, ai: sure === 2, ask, found: typeof id === 'number' }; });
  for (const p of Object.keys(k.photos)) if (!seen.has(+p)) all.push({ id: 'p' + p, p: +p, b: 0, h: 0, q: -5, v: '', t: 0, who: 0, sure: false, ask: 0, found: false, none: true });
  K = { ...k, bucks, records, cams: k.cameras };
  for (const a of all) { const ts = K.photos[a.p][0]; a.ts = ts; a.at = ts ? new Date(ts) : null; a.y = a.at ? a.at.getFullYear() - (a.at.getMonth() + 1 < K.start ? 1 : 0) : null; }
  deer = Object.fromEntries(all.map((a) => [a.id, a])); byBuck = new Map();
  for (const a of all) if (a.who) (byBuck.get(a.who) || byBuck.set(a.who, []).get(a.who)).push(a);
  version++; cache = {};
}
const once = (name, f) => () => cache[name] ??= f();

export const edition = () => version;
export const sl = (y) => y == null ? 'No date' : `${y}–${String((y + 1) % 100).padStart(2, '0')}`;
export const nm = (b) => K.bucks[b]?.name || 'Unknown';
export const mine = (b) => byBuck.get(b) || [];
export const live = once('live', () => Object.values(K.bucks).filter((b) => b.status === 'active').map((b) => b.id));
/** Seasons he is known in, whether or not a photo of that season is on this computer. */
export const seasons = (b) => [...new Set([...mine(b).map((a) => a.y).filter((y) => y != null), ...Object.keys(K.bucks[b]?.away || {}).map(Number), ...Object.values(K.records).filter((r) => r.buck_id === b).map((r) => r.season)])].sort((x, y) => x - y);
export const pictured = (b) => [...new Set(mine(b).map((a) => a.y))].filter((y) => y != null).sort((x, y) => x - y);
// The clearest view: photos cut off at the edge, or with the head hidden, come later. Questioned photos come last.
export const rank = (a) => a.q - (a.v === 'x' ? 3 : 0) - (a.b && (a.b[0] < .01 || a.b[0] + a.b[2] > .99) ? 1.5 : 0) - (a.ask ? 6 : 0) + (a.sure ? 1.5 : 0);
export const clearest = (list) => list.slice().sort((x, y) => rank(y) - rank(x));
export const best = (list, v) => clearest(v ? list.filter((a) => a.v === v) : list)[0];
export const inSeason = (b, y) => mine(b).filter((a) => a.y === y);
export const byTime = (l) => l.slice().sort((x, y) => (x.at || 0) - (y.at || 0) || x.p - y.p);
const chosen = (b, y, v) => { const r = K.records[`${b}-${y}`], p = r && (v === 'f' ? r.front_capture_id : v === 's' ? r.side_capture_id : 0); return p && mine(b).find((a) => a.p === p); };
/** His best photo of a season from one side; `null` when there is none from that side. */
export const shot = (b, y, v) => chosen(b, y, v) || best(inSeason(b, y), v) || null;
export const cover = (b) => { const l = mine(b); return l.find((a) => a.p === K.bucks[b]?.hero) || best(l, 'f') || best(l); };
export const range = (lo, hi) => lo == null ? '' : lo === hi || hi == null ? `${lo}` : `${lo}–${hi}`;
export function facts(b, y) {
  const r = K.records[`${b}-${y}`], d = K.bucks[b]?.ages[y], out = { r, age: '', points: '', score: '' };
  if (r?.age_low != null) out.age = (r.age_basis === 'known' ? '' : 'About ') + range(r.age_low, r.age_high) + ' yrs'; else if (d) { out.age = `About ${range(d.low, d.high)} yrs`; out.from = d.from; }
  if (r?.points_total != null) out.points = (r.points_certainty === 'counted' ? '' : r.points_certainty === 'estimated' ? 'About ' : 'At least ') + r.points_total;
  if (r?.score_low != null) out.score = (r.score_type === 'measured' ? '' : 'About ') + range(r.score_low, r.score_high) + '″';
  return out;
}

/* ---------- what is waiting for a person ---------- */
const state = (a) => K.tracks[a.t] || ['', '', 0, []];
export const ruledOut = (a) => state(a)[3];
export const aside = (a) => !a.who && (a.t ? state(a)[0] === 'unsure' || (state(a)[0] === 'open' && state(a)[1] === 'buck' && !!state(a)[2]) : !!K.later[a.id]);
export const unsure = (a) => state(a)[0] === 'unsure';
export const unnamed = (a) => !a.who && !a.none && (a.t ? (state(a)[0] === 'open' && state(a)[1] === 'buck') || state(a)[0] === 'unsure' : !a.found);
const groups = (list, key) => { const m = new Map(); for (const a of list) (m.get(key(a)) || m.set(key(a), []).get(key(a))).push(a); return [...m.values()].map(byTime); };
const item = (l) => ({ k: 'who', id: 'w' + (l[0].t || l[0].id), a: l });
/** Deer to name, one entry for each followed deer. The clearest come first. */
export const toName = once('toName', () => [
  ...groups(all.filter((a) => a.ask && !state(a)[2]), (a) => `${a.who}-${a.ask}`).map((l) => ({ k: 'who', id: 'o' + l[0].who + '-' + l[0].ask, was: l[0].who, like: l[0].ask, a: l })),
  ...groups(all.filter((a) => unnamed(a) && !aside(a)), (a) => a.t || a.id).map(item).sort((x, y) => rank(best(y.a)) - rank(best(x.a)))]);
export const setAside = once('setAside', () => [...groups(all.filter(aside), (a) => a.t || a.id).map((l) => ({ ...item(l), aside: true })),
  ...groups(all.filter((a) => a.ask && state(a)[2]), (a) => `${a.who}-${a.ask}`).map((l) => ({ k: 'who', id: 'o' + l[0].who + '-' + l[0].ask, was: l[0].who, like: l[0].ask, a: l, aside: true }))].sort((x, y) => (y.a[0].at || 0) - (x.a[0].at || 0)));
export const toCheck = (b) => mine(b).filter((a) => !a.sure && !a.ai && !a.ask);
/** Photos the app filed by itself. Never called confirmed, and never counted as work for a person. */
export const byApp = (b) => mine(b).filter((a) => a.ai);
export const fresh = (b) => !!K.bucks[b]?.new;
export const how = (a) => a.sure ? 'Confirmed' : a.ai ? 'AI-identified' : 'Probably him';
export const kind = (a) => a.sure ? 'yes' : a.ai ? 'ai' : 'maybe';
/** How to mark a named visit. Not confirmed, and every photo of him in it filed by the app, means AI-identified. */
export function mark(b, state, from, until) {
  if (state === 'confirmed') return 'yes';
  const z = mine(b).filter((a) => a.ts && a.ts >= from && a.ts <= until);
  return z.length && z.every((a) => a.ai) ? 'ai' : 'maybe';
}
export const unlikely = once('unlikely', () => groups(all.filter((a) => a.t && !a.who && state(a)[0] === 'open' && state(a)[1] === 'possible'), (a) => a.t).sort((x, y) => rank(best(y)) - rank(best(x))));

/* ---------- making a change ---------- */
let busy = false, redraw = () => {};
export const onChange = (f) => { redraw = f; };
/** Send one change, bring everything up to date, and offer Undo. Returns the answer, or null if it was refused. */
export async function change(message, path, body, { method = 'POST', quiet, back } = {}) {
  if (busy) return null;
  busy = true; document.body.classList.add('saving');
  try {
    const r = await api(path, { method, body });
    await load();
    if (!quiet) toast(message, r.undo && (async () => { try { await api(`history/${r.undo}/undo`, { method: 'POST' }); await load(); back?.(); redraw(); toast('Undone.'); } catch (e) { oops(e); } }));
    return r;
  } catch (e) { oops(e); return null; } finally { busy = false; document.body.classList.remove('saving'); }
}
export const when = (a) => a.at ? day(a.at) : 'No date';
/** One entry for each photo: the named deer if there is one, otherwise the clearest. */
export const whole = once('whole', () => { const m = new Map(); for (const a of all) { const o = m.get(a.p); if (!o || (!!a.who - !!o.who || rank(a) - rank(o)) > 0) m.set(a.p, a); } return [...m.values()]; });
