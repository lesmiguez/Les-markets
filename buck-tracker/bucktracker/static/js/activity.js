// When and where the deer show up: charts, a calendar, every visit, and what each camera has seen.
import { el, fill, btn, ico, seg, pick, sheet, pl, day, clock, api, phone, sure, chip, $ } from './ui.js';
import { K, all, nm, live, sl, whole, change, best, mark, kind } from './data.js';
import { photo, viewer, picker } from './photo.js';
import { whoSheet, face } from './who.js';
import { draw, go } from './main.js';
import { weatherSetup } from './settings.js';

let F = { b: '', c: '', y: '', s: '' }, month = null, dayAt = null, lim = 60, got = null, stamp = null;
const VIEWS = [['', 'Charts'], ['conditions', 'Conditions'], ['calendar', 'Calendar'], ['visits', 'Sightings'], ['cameras', 'Cameras']];
const HOW = { confirmed: 'Confirmed', probable: 'Probable or AI-identified', unassigned: 'No name yet', dismissed: 'Not a buck', merged: 'Joined to another visit' };
const long = (d) => new Date(d + 'T12:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
const mname = (m, w = 'short') => new Date(2000, m - 1).toLocaleDateString('en-US', { month: w });
const season = (d) => { const [y, m] = d.split('-').map(Number); return m >= K.start ? y : y - 1; };
const hour = (h) => `${(h + 11) % 12 + 1} ${h % 24 < 12 ? 'AM' : 'PM'}`;
const span = (a, b) => a.slice(0, 16) === b.slice(0, 16) ? clock(a) : `${clock(a)} to ${clock(b)}`;
const count = (l, f) => { const m = new Map(); for (const x of l) { const k = f(x); m.set(k, (m.get(k) || 0) + 1); } return m; };
const top = (m) => [...m].sort((x, y) => y[1] - x[1])[0];
const item = (p) => whole().find((a) => a.p === p);
const shotOf = (p, o) => { const a = p && item(p); return a ? photo(a, o) : el('span', { class: 'ph none', style: 'aspect-ratio:4/3' }, el('span', { class: 'broken' }, 'Photo not on this computer')); };

/** Every visit and every day with photos. Asked again only after something changed. */
async function data() { if (stamp !== K) { const mine = K; got = await api('activity'); stamp = mine; } return got; }

export async function activity(root, view = '') {
  const change_ = (k) => (v) => { F = { ...F, [k]: v }; lim = 60; dayAt = null; if (k !== 's') month = null; draw(true); }, r = await data();
  const years = [...new Set([...r.visits.map((v) => v.season), ...r.coverage.map((c) => season(c.day))])].sort((a, b) => b - a);
  const cam = r.coverage.find((c) => c.camera_id === +F.c)?.camera || K.cams.find((c) => c.id === +F.c)?.name;
  const v = r.visits.filter((x) => (!F.b || x.buck_id === +F.b) && (!F.c || x.camera === cam) && (F.y === '' || x.season === +F.y)), cov = r.coverage.filter((c) => (!F.c || c.camera_id === +F.c) && (F.y === '' || season(c.day) === +F.y));
  const out = el('div');
  fill(root, el('div', { class: 'head' }, el('h1', {}, 'Activity'), seg(VIEWS, view, (k) => go('#/activity' + (k ? '/' + k : '')), 'What to show')),
    view === 'cameras' ? null : el('div', { class: 'filters' }, pick('Buck', [['', 'All bucks'], ...live().map((b) => [b, nm(b)])], F.b, change_('b')), pick('Season', [['', 'All seasons'], ...years.map((y) => [y, sl(y)])], F.y, change_('y')), K.cams.length > 1 ? pick('Camera', [['', 'All cameras'], ...K.cams.map((c) => [c.id, c.name])], F.c, change_('c')) : null,
      view === 'conditions' ? pick('Count', [['', 'Confirmed and AI-identified'], ['confirmed', 'Confirmed only']], F.s === 'confirmed' ? 'confirmed' : '', change_('s')) : null,
      view === 'visits' ? pick('Who', [['', 'Any visit'], ...['confirmed', 'probable', 'unassigned', 'dismissed'].map((k) => [k, HOW[k]]), ['loose', 'Photos in no visit yet']], F.s, change_('s')) : null), out);
  if (view === 'conditions') await conditions(out); else if (view === 'visits') await visits(out); else if (view === 'cameras') cameras(out, r); else if (view === 'calendar') calendar(out, v, cov); else charts(out, v, cov);
}

/* ---------- charts ---------- */
export const only = (b) => { F = { b: String(b), c: '', y: '', s: '' }; month = dayAt = null; };
let tip;
const say = (text) => { const put = (e) => { tip ||= document.body.appendChild(el('div', { class: 'tip', role: 'status' })); tip.hidden = false; tip.textContent = text; const r = e.currentTarget.getBoundingClientRect(); tip.style.left = Math.max(8, Math.min(innerWidth - tip.offsetWidth - 8, r.left + r.width / 2 - tip.offsetWidth / 2)) + 'px'; tip.style.top = Math.max(8, r.top - tip.offsetHeight - 8) + 'px'; }, off = () => { if (tip) tip.hidden = true; }; return { onpointerenter: put, onfocus: put, onpointerleave: off, onblur: off }; };
export const hideTip = () => { if (tip) tip.hidden = true; };
/** Upright bars. Solid is confirmed, dashed is probable, so the difference never rests on colour. */
function bars(rows, label) {
  const max = Math.max(1, ...rows.map((x) => x.sure + x.maybe)), every = Math.ceil(rows.length * Math.max(...rows.map((x) => x.short.length)) / (phone() ? 34 : 62));
  return el('figure', { class: 'bars', 'aria-label': label }, el('div', { class: 'plot', style: `grid-template-columns:repeat(${rows.length},minmax(0,1fr))` }, el('span', { class: 'max' }, pl(max, 'visit')),
    rows.map((x) => el('button', { type: 'button', class: x.on ? '' : 'flat', 'aria-label': `${x.name}: ${told(x)}`, onclick: x.on, ...say(`${x.name}\n${told(x)}`) }, x.maybe ? el('i', { class: 'maybe', style: `height:${x.maybe / max * 100}%` }) : null, x.sure ? el('i', { class: 'yes', style: `height:${x.sure / max * 100}%` }) : null))),
  el('div', { class: 'ax', style: `grid-template-columns:repeat(${rows.length},minmax(0,1fr))` }, rows.map((x, i) => el('span', {}, i % every || (i && i > rows.length - every * .5 && every > 1) ? '' : x.short))));
}
const told = (x) => [x.sure && `${x.sure} confirmed`, x.maybe && `${x.maybe} not confirmed`].filter(Boolean).join(', ') || x.none || 'No visits';
const tally = (l) => ({ sure: l.filter((x) => x.state === 'confirmed').length, maybe: l.filter((x) => x.state !== 'confirmed').length });
const key = () => el('div', { class: 'key' }, el('span', {}, el('i', { class: 'yes' }), 'Confirmed'), el('span', {}, el('i', { class: 'maybe' }), 'Probable or AI-identified'));
const marks = () => el('div', { class: 'key' }, [['yes', 'Confirmed'], ['ai', 'AI-identified'], ['prob', 'Probable']].map(([c, t]) => el('span', {}, el('i', { class: c }), t)));
const numbers = (rows, what) => el('details', {}, el('summary', {}, 'Show the numbers'), el('div', { class: 'scroll' }, el('table', {}, el('tr', {}, [what, 'Confirmed', 'Not confirmed'].map((t) => el('th', {}, t))), rows.filter((x) => x.sure || x.maybe).map((x) => el('tr', {}, el('td', {}, x.name), el('td', {}, x.sure), el('td', {}, x.maybe))))));

function charts(out, v, cov) {
  if (!v.length) return fill(out, el('p', { class: 'soft gap' }, 'No visits by a named buck here yet.'), cov.length ? [el('h2', { class: 'sec' }, 'Photos through the year'), coverage(cov)] : null);
  const hours = Array.from({ length: 24 }, (_, i) => ({ name: `${hour(i)} to ${hour(i + 1)}`, short: hour(i).replace(' ', '').toLowerCase(), ...tally(v.filter((x) => +x.at.slice(11, 13) === i)) }));
  const seen = {}; for (const c of cov) seen[c.day] = (seen[c.day] || 0) + c.photos;
  const days = [...new Set([...v.map((x) => x.at.slice(0, 10)), ...Object.keys(seen)])].sort(), last = days.slice(phone() ? -21 : -42), yrs = new Set(last.map((d) => d.slice(0, 4))).size > 1;
  const daily = last.map((d) => ({ name: day(d), short: day(d, yrs), ...tally(v.filter((x) => x.at.startsWith(d))), none: seen[d] ? `${pl(seen[d], 'photo')}, no named buck` : '', on: () => { dayAt = d; month = d.slice(0, 7); go('#/activity/calendar'); } }));
  const months = Array.from({ length: 12 }, (_, i) => (K.start - 1 + i) % 12 + 1).map((m) => ({ name: mname(m, 'long'), short: mname(m), ...tally(v.filter((x) => +x.at.slice(5, 7) === m)), none: cov.some((c) => +c.day.slice(5, 7) === m) ? 'Photos, but no named buck' : 'No photos from this month' }));
  const who = live().map((b) => ({ b, name: nm(b), ...tally(v.filter((x) => x.buck_id === b)) })).filter((x) => x.sure + x.maybe).sort((x, y) => y.sure + y.maybe - x.sure - x.maybe), most = Math.max(1, ...who.map((x) => x.sure + x.maybe));
  const dark = v.filter((x) => x.light === 'infrared').length, known = v.filter((x) => x.light !== 'unknown').length, busy = top(count(v, (x) => +x.at.slice(11, 13))), n = tally(v);
  fill(out, el('div', { class: 'nums' }, [[v.length, v.length === 1 ? 'visit' : 'visits', `${n.sure} confirmed, ${n.maybe} not confirmed`], [new Set(v.map((x) => x.at.slice(0, 10))).size, 'days seen', `${day(v[0].at)} to ${day(v.at(-1).at)}`], [hour(busy[0]), 'busiest hour', `${pl(busy[1], 'visit')} between ${hour(busy[0])} and ${hour(busy[0] + 1)}`], known ? [Math.round((known - dark) / known * 100) + '%', 'in daylight', `${known - dark} of ${pl(known, 'visit')}`] : null].filter(Boolean).map(([a, b, c]) => el('div', {}, el('b', {}, a), el('span', {}, b), el('small', {}, c)))), key(),
    el('div', { class: 'two' }, el('section', {}, el('h2', { class: 'sec' }, 'Time of day'), bars(hours, 'Visits by hour'), numbers(hours, 'Hour')), el('section', {}, el('h2', { class: 'sec' }, days.length > last.length ? `Latest ${last.length} days with photos` : 'Day by day'), bars(daily, 'Visits by day'), numbers(daily, 'Day')),
      el('section', {}, el('h2', { class: 'sec' }, 'Month by month'), bars(months, 'Visits by month'), numbers(months, 'Month')),
      !F.b && who.length > 1 ? el('section', {}, el('h2', { class: 'sec' }, 'Visits by buck'), el('div', { class: 'rows' }, who.map((x) => el('a', { href: '#/buck/' + x.b }, el('span', {}, x.name), el('span', { class: 'track' }, x.sure ? el('i', { class: 'yes', style: `width:${x.sure / most * 100}%` }) : null, x.maybe ? el('i', { class: 'maybe', style: `width:${x.maybe / most * 100}%` }) : null), el('b', {}, x.sure + x.maybe))))) : null),
    el('p', { class: 'soft gap' }, 'One visit is one buck at one camera. A burst of photos counts once.'), el('h2', { class: 'sec' }, 'Photos through the year'), coverage(cov));
}
/* ---------- conditions: weather, pressure and moon against visits ---------- */
const TELL = { more: 'More than usual', less: 'Less than usual', usual: 'About as usual', few: 'Too few hours to say' };
const hm = (t) => { if (!t) return 'none'; const [h, m] = t.split(':').map(Number); return `${(h + 11) % 12 + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const signed = (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(2)}`;
/** The weather, sun and moon at one sighting, in a sentence or two. */
export function sky(c) {
  if (!c) return null; const w = c.weather;
  return el('p', { class: 'soft sky' }, w ? `${w.temp}°F, ${w.wind < 3 ? 'calm' : `wind ${w.wind_from} ${w.wind} mph`}, ${w.cloud < 25 ? 'clear' : w.cloud < 75 ? 'partly cloudy' : 'overcast'}${w.precip >= .005 ? `, ${w.precip.toFixed(2)} in of rain or snow` : ''}, humidity ${w.humidity}%. Pressure ${w.pressure.toFixed(2)} in${w.d3 == null ? '' : `, ${signed(w.d3)} in 3 hours`}${w.d24 == null ? '' : `, ${signed(w.d24)} in 24 hours`}. ` : '',
    `${c.moon}, ${c.lit}% lit${c.moon_up == null ? '' : c.moon_up ? ', up' : ', down'}. Sunrise ${hm(c.sunrise)}, sunset ${hm(c.sunset)}, moonrise ${hm(c.moonrise)}, moonset ${hm(c.moonset)}.`);
}
async function conditions(out) {
  const q = new URLSearchParams({ ...(F.b && { buck: F.b }), ...(F.c && { camera: F.c }), ...(F.y !== '' && { season: F.y }), ...(F.s === 'confirmed' && { who: 'confirmed' }) });
  const [p, w] = await Promise.all([api('patterns?' + q), api('weather')]), set = btn(w.on ? 'Weather settings' : 'Set up weather and moon', () => weatherSetup(() => draw(true)), w.on ? '' : 'go');
  if (!p.factors.length) return fill(out, el('p', { class: 'soft gap' }, !w.cameras.some((c) => c.latitude != null) ? 'To see how temperature, pressure, wind and the moon line up with buck visits, say where the camera is.' : !w.on ? 'Weather history is off. Turn it on to see how conditions line up with buck visits.'
    : w.message || (w.state === 'fetching' || w.waiting ? 'Fetching weather history. This page fills in when it’s done.' : 'No weather for these days yet.')), el('div', { class: 'bar gap' }, set));
  const stand = p.factors.flatMap((f) => f.bins.filter((b) => b.tell === 'more' || b.tell === 'less').map((b) => ({ f, b }))).sort((x, y) => Math.abs(Math.log(y.b.index || .01)) - Math.abs(Math.log(x.b.index || .01)));
  const row = (f, b, max) => { const n = b.confirmed + b.ai + b.probable, wide = b.rate / max * 100;
    return el('div', { class: 'cond ' + b.tell, tabindex: 0, ...say(`${f.title}: ${b.label}\n${pl(n, 'visit')} in ${b.hours.toLocaleString('en-US')} camera-hours\n${b.confirmed} confirmed, ${b.ai} AI-identified, ${b.probable} probable\n${f.by_hour ? 'The time of day alone predicts' : 'The average predicts'} ${b.expected}`) },
      el('span', {}, b.label, el('small', {}, TELL[b.tell])), el('span', { class: 'track' }, [['yes', b.confirmed], ['ai', b.ai], ['prob', b.probable]].map(([c, k]) => k ? el('i', { class: c, style: `width:${wide * k / n}%` }) : null)), el('b', {}, b.rate.toFixed(1))); };
  const table = (f) => el('details', {}, el('summary', {}, 'Show the numbers'), el('div', { class: 'scroll' }, el('table', { class: 'wide' }, el('tr', {}, ['', 'Camera-hours', 'Confirmed', 'AI-identified', 'Probable', 'Per 100 hours', 'Against usual'].map((t) => el('th', {}, t))),
    f.bins.filter((b) => b.hours).map((b) => el('tr', {}, el('td', {}, b.label), [b.hours.toLocaleString('en-US'), b.confirmed, b.ai, b.probable, b.rate.toFixed(2), b.index == null ? '' : b.index.toFixed(2) + '×'].map((t) => el('td', {}, String(t))))))));
  fill(out, el('div', { class: 'nums' }, [[p.visits, p.visits === 1 ? 'visit counted' : 'visits counted', `${p.confirmed} confirmed, ${p.ai} AI-identified, ${p.probable} probable`], [p.hours.toLocaleString('en-US'), 'camera-hours', `${day(p.first)} to ${day(p.last)}, while the camera was working`], [p.rate.toFixed(1), 'visits per 100 hours', 'Across all conditions']].map(([n, t, d]) => el('div', {}, el('b', {}, String(n)), el('span', {}, t), el('small', {}, d)))),
    el('h2', { class: 'sec' }, 'What stands out'), stand.length ? el('ul', { class: 'stand' }, stand.slice(0, 6).map(({ f, b }) => el('li', {}, el('b', {}, `${f.title}: ${b.label.toLowerCase()}. `), `${b.index.toFixed(1)} times the usual number of visits (${b.confirmed + b.ai + b.probable} seen, ${b.expected} expected).`)))
      : el('p', { class: 'soft' }, p.visits < 30 ? `Nothing yet. ${pl(p.visits, 'visit')} is too few to tell a pattern from chance.` : 'Nothing is further from usual than chance would make it.'),
    marks(), el('div', { class: 'two' }, p.factors.map((f) => { const live_ = f.bins.filter((b) => b.hours), max = Math.max(.01, ...live_.map((b) => b.rate)); return el('section', {}, el('h2', { class: 'sec' }, f.title), el('div', { class: 'conds' }, live_.map((b) => row(f, b, max))), table(f)); })),
    el('p', { class: 'soft gap' }, 'Each bar is visits per 100 hours the camera was working in that condition, so common weather doesn’t win by being common. “More” and “less than usual” compare with what the time of day alone predicts, and are said only when the gap is bigger than chance. One visit is one buck at one camera; a burst of photos counts once. These describe what has been seen. They aren’t a forecast.'),
    p.left_out ? el('p', { class: 'soft gap' }, `${pl(p.left_out, 'visit')} ${p.left_out === 1 ? 'isn’t' : 'aren’t'} counted because the weather for ${p.left_out === 1 ? 'that hour' : 'those hours'} hasn’t been fetched yet.`) : null,
    p.unplaced.length ? el('p', { class: 'soft gap' }, `Not included, because no place is set: ${p.unplaced.join(', ')}.`) : null, w.message ? el('p', { class: 'soft gap' }, w.message) : null,
    el('p', { class: 'soft gap' }, 'Weather data by Open-Meteo.com.'), el('div', { class: 'bar gap' }, set));
}

/** One row for each season, one box for each month. An empty box means there are no photos, not that no deer came. */
function coverage(cov) {
  const by = {}; for (const c of cov) { const k = c.day.slice(0, 7); by[k] = by[k] || { n: 0, d: new Set() }; by[k].n += c.photos; by[k].d.add(c.day); }
  const ys = [...new Set(cov.map((c) => season(c.day)))], ms = Array.from({ length: 12 }, (_, i) => (K.start - 1 + i) % 12 + 1); if (!ys.length) return el('p', { class: 'soft' }, 'No dated photos yet.');
  const all_ = Array.from({ length: Math.max(...ys) - Math.min(...ys) + 1 }, (_, i) => Math.max(...ys) - i), most = Math.max(...Object.values(by).map((x) => x.n));
  return el('div', {}, el('div', { class: 'cov' }, el('span'), ms.map((m) => el('span', {}, phone() ? mname(m)[0] : mname(m))), all_.map((y) => [el('span', { class: 'lab' }, sl(y)), ms.map((m) => { const k = `${m >= K.start ? y : y + 1}-${String(m).padStart(2, '0')}`, x = by[k], t = `${mname(m, 'long')} ${k.slice(0, 4)}: ${x ? `${pl(x.n, 'photo')} on ${pl(x.d.size, 'day')}` : 'no photos'}`; return el('button', { type: 'button', class: x ? 'on' : '', disabled: !x, style: x ? `--a:${(.3 + .7 * x.n / most).toFixed(2)}` : null, 'aria-label': t, onclick: () => { month = k; dayAt = null; go('#/activity/calendar'); }, ...say(t) }); })])), el('p', { class: 'soft gap' }, 'Empty months have no photos in the app, so they say nothing about where a buck was.'));
}

/* ---------- calendar ---------- */
function calendar(out, v, cov) {
  const seen = {}; for (const c of cov) seen[c.day] = (seen[c.day] || 0) + c.photos;
  const full = [...new Set([...Object.keys(seen), ...v.map((x) => x.at.slice(0, 10))].map((d) => d.slice(0, 7)))].sort(); if (!full.length) return fill(out, el('p', { class: 'soft gap' }, 'No dated photos here yet.'));
  if (!month || !full.includes(month)) { month = v.at(-1)?.at.slice(0, 7) || full.at(-1); dayAt = null; }
  const at = full.indexOf(month), [y, m] = month.split('-').map(Number), first = new Date(y, m - 1, 1).getDay(), n = new Date(y, m, 0).getDate(), on = {};
  for (const x of v) (on[x.at.slice(0, 10)] ||= []).push(x);
  const move = (d) => () => { month = full[at + d]; dayAt = null; draw(true); };
  const cell = (i) => { const d = `${month}-${String(i).padStart(2, '0')}`, l = on[d] || [], who = [...count(l, (x) => x.buck_id)].map(([b, k]) => { const z = l.filter((x) => x.buck_id === b), m = z.map((x) => mark(b, x.state, x.at, x.until)); return { b, k, kind: m.includes('yes') ? 'yes' : m.every((t) => t === 'ai') ? 'ai' : 'maybe' }; }), any = seen[d] || l.length;
    return el('button', { type: 'button', class: 'dayc' + (any ? '' : ' none') + (l.length ? ' has' : ''), disabled: !any, 'aria-pressed': String(d === dayAt), 'aria-label': `${long(d)}: ${any ? `${pl(seen[d] || 0, 'photo')}${who.length ? ', ' + who.map((x) => nm(x.b)).join(', ') : ''}` : 'no photos'}`, onclick: () => { dayAt = dayAt === d ? null : d; draw(true); if (dayAt) $('.onday')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } }, el('b', {}, i), who.slice(0, 3).map((x) => el('span', { class: x.kind }, el('em', {}, nm(x.b)), x.k > 1 ? ` ×${x.k}` : '')), who.length > 3 ? el('span', { class: 'plus' }, `+${who.length - 3}`) : null, seen[d] ? el('small', {}, phone() ? seen[d] : pl(seen[d], 'photo')) : null); };
  const mine = dayAt ? all.filter((a) => a.ts?.startsWith(dayAt) && (!F.b || a.who === +F.b) && (!F.c || K.photos[a.p][4] === +F.c) && (a.who || !F.b)) : [], pics = [...new Map(mine.map((a) => [a.p, item(a.p)])).values()].sort((a, b) => a.at - b.at);
  fill(out, el('div', { class: 'calhead' }, ico('back', 'Earlier month', move(-1), 'icon' + (at ? '' : ' dead')), el('h2', {}, `${mname(m, 'long')} ${y}`), ico('next', 'Later month', move(1), 'icon' + (full[at + 1] ? '' : ' dead')), full.length > 1 ? pick('Month', full.slice().reverse().map((k) => [k, `${mname(+k.slice(5))} ${k.slice(0, 4)}`]), month, (k) => { month = k; dayAt = null; draw(true); }) : null, el('span', { class: 'sp' }), marks()),
    el('div', { class: 'cal' }, ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => el('span', { class: 'wd' }, d)), Array.from({ length: first }, () => el('span')), Array.from({ length: n }, (_, i) => cell(i + 1))),
    dayAt ? el('section', { class: 'onday' }, el('h2', { class: 'sec' }, long(dayAt)), (on[dayAt] || []).length ? el('div', { class: 'cardsv' }, on[dayAt].map((x) => el('a', { class: 'vline', href: '#/visit/' + x.encounter_id }, el('i', { class: mark(x.buck_id, x.state, x.at, x.until) }), el('b', {}, nm(x.buck_id)), el('span', { class: 'soft' }, `${span(x.at, x.until)}, ${x.camera}`)))) : el('p', { class: 'soft' }, 'No named buck that day.'), pics.length ? el('div', { class: 'grid gap' }, pics.map((a, i) => el('button', { type: 'button', class: 'face', 'aria-label': `Open photo from ${clock(a.at)}`, onclick: () => viewer(pics, i, { closed: draw }) }, photo(a, { cap: `${clock(a.at)}${a.who ? ', ' + nm(a.who) : ''}` })))) : null) : el('p', { class: 'soft gap' }, 'Tap a day to see who came and every photo from it.'));
}

/* ---------- every visit ---------- */
const names = (e) => e.bucks.filter((b) => b.state !== 'rejected');
function visitCard(e) { const w = names(e); return el('a', { class: 'vcard', href: '#/visit/' + e.id }, shotOf(e.cover?.id), el('span', {}, el('b', {}, span(e.start_ts, e.end_ts)), el('span', { class: 'whos' }, w.length ? w.map((b) => { const m = mark(b.buck_id, b.state, e.start_ts, e.end_ts); return el('span', { class: m }, nm(b.buck_id), m === 'yes' ? '' : m === 'ai' ? ', AI-identified' : ', probable'); }) : el('span', { class: 'soft' }, HOW[e.state])), el('small', {}, `${e.camera}, ${pl(e.frames, 'photo')}`), e.notes ? el('small', { class: 'cut' }, e.notes) : null)); }
const byDay = (list, at, card) => { const m = new Map(); for (const e of list) { const d = at(e).slice(0, 10); (m.get(d) || m.set(d, []).get(d)).push(e); } return [...m].map(([d, l]) => el('section', {}, el('h3', { class: 'day' }, long(d)), el('div', { class: 'cardsv' }, l.map(card)))); };
async function visits(out) {
  if (F.s === 'loose') {
    const g = (await api('bursts' + (F.c ? '?camera=' + F.c : ''))).filter((x) => F.y === '' || season(x.start_ts) === +F.y);
    return fill(out, el('p', { class: 'soft gap' }, g.length ? 'Photos taken close together that aren’t part of a visit yet. One group can hold several deer.' : 'Every photo belongs to a visit, or shows no buck.'), byDay(g.slice(0, lim), (x) => x.start_ts, (x) => el('div', { class: 'vcard' }, shotOf(x.cover?.id), el('span', {}, el('b', {}, span(x.start_ts, x.end_ts)), el('small', {}, `${x.camera}, ${pl(x.ids.length, 'photo')}`), el('span', { class: 'bar' }, btn('Look', () => { const l = x.ids.map(item).filter(Boolean); viewer(l, 0, { closed: draw }); }, 'tight'), btn('Make a visit', async () => { const r = await change('Visit made', 'encounters', { captures: x.ids }); if (r) go('#/visit/' + r.id); }, 'tight'))))),
      g.length > lim ? el('div', { class: 'more' }, btn('Show more', () => { lim += 60; draw(true); })) : null);
  }
  const q = { ...(F.b && { buck: F.b }), ...(F.c && { camera: F.c }), ...(F.y !== '' && { season: F.y }), ...(F.s && { state: F.s }) }; let list = [], r;
  do { r = await api('encounters?' + new URLSearchParams({ ...q, offset: list.length })); list.push(...r.encounters); } while (list.length < Math.min(lim, r.total) && r.encounters.length);
  fill(out, el('p', { class: 'soft gap' }, r.total ? pl(r.total, 'visit') : 'No visits match.'), byDay(list, (e) => e.start_ts, visitCard), r.total > list.length ? el('div', { class: 'more' }, btn('Show more', () => { lim += 60; draw(true); })) : null);
}

/* ---------- cameras ---------- */
function cameras(out, r) {
  fill(out, el('div', { class: 'cams' }, K.cams.map((c) => {
    const cov = r.coverage.filter((x) => x.camera_id === c.id), v = r.visits.filter((x) => x.camera === c.name), n = cov.reduce((a, x) => a + x.photos, 0), who = [...count(v, (x) => x.buck_id)].sort((x, y) => y[1] - x[1]), busy = v.length && top(count(v, (x) => +x.at.slice(11, 13))), mine = whole().filter((a) => K.photos[a.p][4] === c.id), known = v.filter((x) => x.light !== 'unknown'), light = known.filter((x) => x.light !== 'infrared').length, pic = best(mine);
    const big = cov.slice().sort((x, y) => y.photos - x.photos)[0], line = (k, t) => el('div', {}, el('small', {}, k), el('b', {}, t));
    return el('section', { class: 'cam' }, pic ? photo(pic, { mode: 'whole', ratio: '4/3' }) : null, el('div', {}, el('h2', {}, c.name), c.location ? el('p', { class: 'soft' }, c.location) : null, n ? el('div', { class: 'camn' }, line('Photos', n.toLocaleString('en-US')), line('Days with photos', cov.length), line('First photo', day(cov[0].day)), line('Latest photo', day(cov.at(-1).day)), line('Buck visits', v.length), busy ? line('Busiest hour', `${hour(busy[0])}`) : null, line('Busiest day', `${day(big.day)}, ${pl(big.photos, 'photo')}`), known.length ? line('Visits in daylight', `${light} of ${known.length}`) : null) : el('p', { class: 'soft gap' }, 'No photos from this camera yet.'),
      who.length ? el('div', { class: 'outs gap' }, who.map(([b, k]) => el('a', { class: 'pill small', href: '#/buck/' + b }, `${nm(b)}, ${k}`))) : null, n ? el('div', { class: 'gap' }, coverage(cov)) : null, n ? btn('See its visits', () => { F = { b: '', y: '', s: '', c: K.cams.length > 1 ? String(c.id) : '' }; go('#/activity/visits'); }) : null));
  })), el('a', { class: 'btn plain gap', href: '#/settings' }, 'Rename or add a camera in Settings'));
}

/* ---------- one visit ---------- */
let set = new Set(), was = null;
export async function visit(root, id) {
  if (was !== id) { set = new Set(); was = id; }
  const e = await api('encounters/' + id), on = e.status === 'active', pics = e.photos.map((p) => item(p.id)).filter(Boolean), gone = e.photos.length - pics.length, ids = new Set(pics.map((a) => a.p)), here = all.filter((a) => ids.has(a.p));
  const act = (message, path, body, how) => change(message, `encounters/${id}${path}`, body, how).then((r) => { if (r) draw(true); return r; });
  const bucks = names(e), out = e.bucks.filter((b) => b.state === 'rejected');
  const line = (b) => { const mine = here.filter((a) => a.who === b.buck_id), yes = mine.filter((a) => a.sure).length; return el('div', { class: 'row' }, el('a', { class: 'grow', href: '#/buck/' + b.buck_id }, el('b', {}, nm(b.buck_id)), el('small', {}, [mine.length ? `In ${pl(mine.length, 'photo')}, ${yes === mine.length ? 'all confirmed' : yes ? `${yes} confirmed` : 'not confirmed yet'}` : HOW[b.state], b.rationale].filter(Boolean).join('. '))),
    on && !mine.length && b.state !== 'confirmed' ? btn('Yes, he was here', () => act('Visit confirmed', '/buck', { buck_id: b.buck_id, state: 'confirmed' }), 'tight') : null, on ? btn('Wasn’t him', async () => { if (await sure(`${nm(b.buck_id)} wasn’t here?`, mine.length ? `${pl(mine.length, 'photo')} from this visit will lose his name. You can undo this.` : 'This visit will no longer count for him.', 'Not him')) act(`${nm(b.buck_id)} taken off this visit`, '/buck', { buck_id: b.buck_id, state: 'rejected' }); }, 'tight plain') : null); };
  const chosen = () => here.filter((a) => set.has(a.id)), one = pics.map((a) => a), name = btn('', () => whoSheet(chosen(), () => { set.clear(); draw(true); }), 'go big'), cut = btn('Start a new visit here', async () => { const r = await change('Visit split in two', `encounters/${id}/split`, { capture_id: chosen()[0].p }); if (r) { set.clear(); go('#/visit/' + r.id); } });
  const foot = el('div', { class: 'foot' }, name, cut, el('span', { class: 'sp' }), btn('Clear', () => { set.clear(); grid.paint(); }, 'plain'));
  const grid = picker([{ a: one }], set, () => { foot.hidden = !set.size; name.textContent = `Say who ${set.size === 1 ? 'this is' : 'these are'}`; cut.hidden = set.size !== 1 || chosen()[0]?.p === pics[0]?.p; }, { cap: (a) => [`${clock(a.at)}${a.who ? `, ${nm(a.who)}` : ''}`, a.who && !a.sure ? chip(kind(a), a.ai ? 'AI-identified' : 'probable') : null] });
  const maybe = e.candidates.bucks.filter((c) => (c.reasons.length || c.against.length) && K.bucks[c.buck_id]).slice(0, 4);
  fill(root, el('div', { class: 'head' }, el('div', { class: 'bar title' }, ico('back', 'Back to Activity', () => history.length > 1 ? history.back() : go('#/activity/visits')), el('div', {}, el('h1', {}, day(e.start_ts)), el('p', { class: 'soft sub' }, `${span(e.start_ts, e.end_ts)}, ${e.camera}, ${pl(e.photos.length, 'photo')}${on ? '' : `. ${HOW[e.status]}`}`))), el('div', { class: 'bar' }, on ? [btn('Add a buck', () => add_(e, act)), btn('Change this visit', () => edit(e, act))] : e.status === 'dismissed' ? btn('Bring it back', () => act('Visit is back', '/dismiss', { dismissed: false }), 'go') : el('a', { class: 'btn', href: '#/visit/' + e.merged_into }, 'Open the joined visit'))),
    sky(e.conditions), e.notes ? el('p', { class: 'pre notes' }, e.notes) : null, el('h2', { class: 'sec' }, 'Who was here'), bucks.length ? el('div', { class: 'list' }, bucks.map(line)) : el('p', { class: 'soft' }, 'No buck is named for this visit.'), out.length ? el('p', { class: 'soft gap' }, `Ruled out: ${out.map((b) => nm(b.buck_id)).join(', ')}`) : null,
    pics.length ? [el('h2', { class: 'sec' }, 'Photos'), el('p', { class: 'soft' }, 'Tap photos to say who they show, or tap one to start a new visit from it.'), el('div', { class: 'gap' }, grid)] : null, gone ? el('p', { class: 'soft gap' }, `${pl(gone, 'photo')} from this visit ${gone === 1 ? 'isn’t' : 'aren’t'} on this computer.`) : null, pics.length && on ? foot : null,
    on && !bucks.length && maybe.length ? [el('h2', { class: 'sec' }, 'Who it could be'), el('div', { class: 'list' }, maybe.map((c) => el('div', { class: 'row' }, el('a', { class: 'grow', href: '#/buck/' + c.buck_id }, el('b', {}, nm(c.buck_id)), el('small', {}, [...c.reasons, ...c.against.map((t) => 'Against: ' + t)].join(' '))), btn('Probably him', () => act(`${nm(c.buck_id)} added as probable`, '/buck', { buck_id: c.buck_id, state: 'probable' }), 'tight'))))] : null,
    e.neighbours.length ? [el('h2', { class: 'sec' }, 'Visits around the same time'), el('div', { class: 'list' }, e.neighbours.map((n) => el('div', { class: 'row' }, el('a', { class: 'grow', href: '#/visit/' + n.id }, el('b', {}, span(n.start_ts, n.end_ts)), el('small', {}, `${day(n.start_ts)}, ${HOW[n.state]?.toLowerCase()}`)), on ? btn('Join to this visit', async () => { if (await sure('Join these two visits?', 'Their photos will be under one visit. You can undo this.', 'Join them')) change('Visits joined', `encounters/${n.id}/merge`, { into: +id }).then((r) => r && draw(true)); }, 'tight') : null)))] : null,
    e.history.length ? el('details', { class: 'gap' }, el('summary', {}, 'What was changed'), el('div', { class: 'list' }, e.history.map((h) => el('div', { class: 'row' }, el('span', { class: 'grow' }, h.summary, el('small', {}, `${day(h.at)}, ${clock(h.at)}${h.undone_by ? '. Undone' : ''}`)), h.undone_by || h.action === 'undo' ? null : btn('Undo', () => change('Undone.', `history/${h.id}/undo`, {}, { quiet: true }).then((r) => r && draw(true)), 'tight'))))) : null);
}
function add_(e, act) { const s = sheet(el('h2', {}, 'Who else was here?'), el('p', { class: 'soft' }, 'He’s added as probable. If he’s in the photos, tap them on this page and name them there instead.'), el('div', { class: 'faces' }, live().filter((b) => !names(e).some((x) => x.buck_id === b)).map((b) => face(b, () => { s.close(); act(`${nm(b)} added as probable`, '/buck', { buck_id: b, state: 'probable' }); }))), btn('Cancel', () => s.close(), 'plain')); }
function edit(e, act) {
  const a = el('input', { type: 'datetime-local', step: 1, value: e.start_ts, id: 'v1' }), z = el('input', { type: 'datetime-local', step: 1, value: e.end_ts, id: 'v2' }), t = el('textarea', { class: 'namein', rows: 4, 'aria-label': 'Notes', placeholder: 'Wind, feed, anything worth remembering…' }); t.value = e.notes || '';
  const s = sheet(el('h2', {}, 'Change this visit'), el('div', { class: 'row' }, el('label', { for: 'v1' }, 'Starts'), a), el('div', { class: 'row' }, el('label', { for: 'v2' }, 'Ends'), z), el('p', { class: 'soft' }, 'Photos from this camera between those times are included.'), t,
    el('div', { class: 'bar' }, btn('Save', async () => { s.close(); const d = { notes: t.value }; if (new Date(a.value) - new Date(e.start_ts) || new Date(z.value) - new Date(e.end_ts)) Object.assign(d, { start_ts: a.value, end_ts: z.value }); act('Visit saved', '', d, { method: 'PATCH' }); }, 'go'), btn('Not a buck visit', () => { s.close(); act('Visit put away', '/dismiss', { dismissed: true }); }), btn('Cancel', () => s.close(), 'plain')));
}
