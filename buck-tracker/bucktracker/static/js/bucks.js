// My Bucks, one buck's life, his season details, and putting profiles right (move, split, merge).
import { el, btn, ico, sheet, pl, phone, day, clock, fill, sure, chip, api, pick, $ } from './ui.js';
import { K, VIEW, nm, mine, live, seasons, pictured, inSeason, shot, best, clearest, cover, byTime, facts, sl, change, toName, setAside, toCheck, byApp, fresh, how, kind, unlikely, when, range, all, ruledOut, unnamed } from './data.js';
import { photo, viewer, picker } from './photo.js';
import { nameSheet, nameFound, whoSheet, face } from './who.js';
import { addSheet } from './photos.js';
import { questions } from './groups.js';
import { G, timeline, toggles } from './growth.js';
import { only } from './activity.js';
import { draw, go } from './main.js';

const uniq = (l) => l.filter((a, n) => a && l.indexOf(a) === n);
const lastSeen = (b) => mine(b).reduce((x, a) => Math.max(x, a.at || 0), 0);

export function home(root) {
  const names = toName(), asks = questions(), check = live().reduce((n, b) => n + toCheck(b).length, 0), aside = setAside().length, maybe = unlikely().length;
  const every = live().sort((a, b) => lastSeen(b) - lastSeen(a) || a - b), list = every.filter((b) => !fresh(b)), found = every.filter(fresh);
  const todo = [aside && [pl(aside, 'deer', 'deer') + ' set aside', '#/aside'], check && [pl(check, 'photo') + ' to confirm', '#/confirm'], maybe && [`${maybe} unlikely deer`, '#/unlikely']].filter(Boolean);
  fill(root, el('div', { class: 'head' }, el('h1', {}, 'My Bucks')),
    asks || (names.length && !every.length) ? el('a', { class: 'ask', href: '#/identify' }, el('span', { class: 'stack' }, names.slice(0, 3).map((x) => photo(best(x.a)))), el('span', {}, el('b', {}, asks ? `${pl(asks, 'question')} about your bucks` : `${pl(names.length, 'buck visit')} to look at`), el('span', { class: 'soft donly' }, 'The matches the app wasn’t sure enough to file by itself')), el('span', { class: 'btn go' }, 'Identify')) : null,
    todo.length ? el('div', { class: 'todo' }, todo.map(([t, to]) => el('a', { class: 'pill', href: to }, t))) : null,
    found.length ? [list.length ? el('div', { class: 'cards' }, list.map(card)) : null, el('h2', { class: 'sec' }, 'New bucks the app found'), el('p', { class: 'soft gapdown' }, 'Visits that match closely enough to be one buck. Name the ones you want to follow.'), el('div', { class: 'cards' }, found.map(card))] : list.length ? el('div', { class: 'cards' }, list.map(card)) : el('div', { class: 'done' }, el('h2', {}, all.length ? 'No bucks named yet' : 'Start with your trail-camera photos'), el('p', { class: 'soft' }, all.length ? 'Open Identify, look at the first deer and give him a name. His life history starts there.' : 'Add the ZIP from your camera. The app finds the deer and puts the bucks in front of you.'), all.length ? el('a', { class: 'btn go big', href: '#/identify' }, 'Identify') : btn('Add photos', addSheet, 'go big')));
}
function card(b) {
  const l = mine(b), ys = pictured(b), c = cover(b), f = facts(b, seasons(b).at(-1)), last = lastSeen(b), rest = l.filter((a) => a !== c);
  const strip = ys.length > 1 ? ys.slice(-3).map((y) => photo(shot(b, y, 'f') || best(inSeason(b, y)), { cap: sl(y) })) : uniq([...['f', 's', 'b'].map((v) => best(rest, v)), ...clearest(rest)]).slice(0, 3).map((a) => photo(a));
  return el('a', { class: 'card', href: '#/buck/' + b }, el('span', { class: 'main' }, c ? photo(c, { ratio: '16/10.5' }) : el('span', { class: 'ph none', style: 'aspect-ratio:16/10.5' }, el('span', { class: 'broken' }, 'No photo of him on this computer yet')), el('span', { class: 'shade' }), el('h2', { class: 'name' }, nm(b))), strip.length ? el('span', { class: 'strip' }, strip) : null,
    el('span', { class: 'facts' }, seasons(b).length ? el('b', {}, seasons(b).length > 1 ? `${seasons(b).length} seasons` : sl(seasons(b)[0])) : null, f.age && el('b', {}, f.age), f.points && el('b', {}, `${f.points} points`), last ? el('span', {}, 'Last seen ', el('b', {}, day(new Date(last)))) : null, l.length && !l.some((a) => a.sure) ? l.every((a) => a.ai) ? chip('ai', 'AI-identified') : chip('maybe', 'Not confirmed yet') : l.length && l.every((a) => a.sure) ? chip('yes', 'Confirmed') : null));
}

/* ---------- one buck ---------- */
let open = null, last = 0;
export function buck(root, id) {
  const b = +id;
  if (!K.bucks[b]) return fill(root, el('div', { class: 'done' }, el('h1', {}, 'That buck isn’t here any more'), el('p', { class: 'soft' }, 'He may have been merged into another one.'), el('a', { class: 'btn go', href: '#/' }, 'My Bucks')));
  if (last !== b) { G.side = 'f'; open = null; last = b; }
  const l = mine(b), ys = seasons(b), one = ys.length <= 1, un = toCheck(b), auto = byApp(b), asked = l.filter((a) => a.ask), yes = l.filter((a) => a.sure).length, dated = l.filter((a) => a.at);
  const inOrder = byTime(l), view = (a) => { const z = inOrder.filter((o) => o.y === a.y); viewer(z, z.indexOf(a), { closed: draw }); };
  const tap = (a, cap, ratio = '4/3', mode) => el('button', { type: 'button', class: 'face' + (ratio ? '' : ' tall'), onclick: () => view(a), 'aria-label': `Open photo, ${when(a)}` }, photo(a, { cap, ratio, mode }));
  const trio = (y) => { const z = l.filter((a) => a.y === y), c = z.includes(cover(b)) ? cover(b) : best(z), o = uniq([...['s', 'b', 'f'].map((v) => best(z.filter((a) => a !== c), v)), ...clearest(z.filter((a) => a !== c))]).slice(0, 2); return el('div', { class: 'three n' + (o.length + 1) }, tap(c, VIEW[c.v] || '', phone() || !o.length ? '4/3' : null, G.frame), o.map((a) => tap(a, VIEW[a.v] || '', '4/3', G.frame))); };
  const again = () => draw(true), every = (y) => { open = open === y ? null : y; again(); if (open === y) $('.all')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, loose = l.filter((a) => a.y == null);
  const days = new Set(dated.map((a) => a.ts.slice(0, 10))).size, parts = {};
  for (const a of dated) { const h = a.at.getHours(), k = h < 5 ? 'overnight' : h < 9 ? 'in the early morning' : h < 16 ? 'around midday' : h < 20 ? 'in the early evening' : 'late in the evening'; parts[k] = (parts[k] || 0) + 1; }
  const usual = Object.entries(parts).sort((x, y) => y[1] - x[1])[0], here = byTime(dated);
  fill(root, el('div', { class: 'head' }, el('div', { class: 'bar title' }, ico('back', 'My Bucks', () => go('#/')), el('div', {}, el('h1', {}, nm(b)), l.length ? el('p', { class: 'states' }, yes === l.length ? chip('yes', 'Confirmed') : auto.length === l.length ? [chip('ai', 'AI-identified'), el('span', { class: 'soft' }, 'Nobody has confirmed him yet.')] : [yes ? chip('yes', `${yes} confirmed`) : null, un.length + asked.length ? chip('maybe', `${un.length + asked.length} probable`) : null, auto.length ? chip('ai', `${auto.length} AI-identified`) : null]) : null), fresh(b) && l.length ? btn('Name him', () => nameFound(b, () => draw()), 'go') : ico('pen', 'Rename', () => nameSheet('Rename', nm(b), (v) => change('Renamed', `bucks/${b}/name`, { name: v }).then((r) => r && draw())))),
    el('div', { class: 'bar' }, l.length ? el('div', { class: 'tog' }, one ? toggles(b, again)[1] : toggles(b, again)) : null, l.length > 1 ? el('a', { class: 'btn', href: '#/compare/' + b }, phone() ? 'Compare' : one ? 'Compare photos' : 'Compare seasons') : null, l.length ? el('a', { class: 'btn', href: '#/fix/' + b }, 'Remove wrong photos') : null, el('a', { class: 'btn', href: '#/add/' + b }, 'Add his photos'), btn('More', () => fixSheet(b)))),
  asked.length ? el('div', { class: 'sure is-maybe' }, el('span', {}, el('b', {}, `${pl(asked.length, 'photo')} here may be ${nm(asked[0].ask)}. `), el('span', { class: 'soft' }, 'They look closer to him.')), el('a', { class: 'btn', href: `#/identify/o${b}-${asked[0].ask}` }, 'Look')) : null,
  ys.length ? timeline(b, { edit: (y) => seasonSheet(b, y), all: every, open: (y) => go(`#/grow/${b}/${y}`), trio }) : el('p', { class: 'soft gap' }, 'No photos are filed under him.'),
  loose.length ? el('div', { class: 'sure' }, el('span', {}, `${pl(loose.length, 'photo')} of him ${loose.length === 1 ? 'has' : 'have'} no date, so ${loose.length === 1 ? 'it isn’t' : 'they aren’t'} on the timeline.`), btn('Open', () => viewer(loose, 0, { closed: draw }))) : null,
  open != null && l.some((a) => a.y === open) ? el('section', { class: 'all' }, el('div', { class: 'head' }, el('h2', {}, `All photos, ${sl(open)}`), el('a', { class: 'btn', href: `#/fix/${b}/${open}` }, 'Remove wrong photos')), el('div', { class: 'grid' }, inOrder.filter((a) => a.y === open).map((a) => el('div', { class: 'tile' }, tap(a, [`${day(a.at, false)}, ${clock(a.at)}`, a.sure || !yes ? null : chip(kind(a), how(a))]))))) : null,
  un.length ? el('div', { class: 'sure is-maybe' }, el('span', {}, el('b', {}, un.length === l.length ? `These ${l.length > 1 ? `${l.length} photos are` : 'photo is'} probably ${nm(b)}. ` : `${pl(un.length, 'photo')} still to confirm. `), un.length === l.length ? el('span', { class: 'soft' }, 'You haven’t confirmed him yet.') : null), el('a', { class: 'btn go', href: '#/check/' + b }, 'Check his photos')) : null,
  auto.length ? el('div', { class: 'sure is-ai' }, el('span', {}, el('b', {}, `${pl(auto.length, 'photo')} filed by the app. `), el('span', { class: 'soft' }, 'Confirm the ones that are him, or take out any that aren’t. It learns from both.')), el('a', { class: 'btn', href: `#/check/${b}` }, 'Check them')) : null,
  el('div', { class: 'about' }, el('div', {}, el('h3', {}, 'How to know him'), el('p', { class: K.bucks[b].traits ? 'pre' : 'soft' }, K.bucks[b].traits || 'Nothing written down yet.'), btn(K.bucks[b].traits ? 'Edit' : 'Write something', () => traitsSheet(b), 'tight')),
    usual ? el('div', {}, el('h3', {}, 'When he shows up'), el('p', {}, `Seen on ${pl(days, 'day')}, mostly ${usual[0]}. First ${day(here[0].at)}, last ${day(here.at(-1).at)}.`), btn('See his activity', () => { only(b); go('#/activity'); }, 'tight')) : null));
}
function traitsSheet(b) {
  const t = el('textarea', { class: 'namein', rows: 6, 'aria-label': 'How to know him', placeholder: 'Split brow tine, scar on left shoulder, wide frame…' }); t.value = K.bucks[b].traits;
  const s = sheet(el('h2', {}, `How to know ${nm(b)}`), t, el('div', { class: 'bar' }, btn('Save', async () => { s.close(); if (await change('Saved', 'bucks/' + b, { traits: t.value.trim() }, { method: 'PATCH' })) draw(true); }, 'go'), btn('Cancel', () => s.close(), 'plain'))); t.focus();
}

/* ---------- season details: only what the person knows ---------- */
function seasonSheet(b, y) {
  const r = K.records[`${b}-${y}`] || {}, f = facts(b, y), inputs = {}, note = el('p', { class: 'bad', role: 'alert' });
  const text = (k, value, ph, mode = 'decimal') => (inputs[k] = el('input', { value: value ?? '', placeholder: ph, inputmode: mode, autocomplete: 'off' })), choose = (k, value, o) => { inputs[k] = el('select', {}, o.map(([v, t]) => el('option', { value: v }, t))); inputs[k].value = value || o[0][0]; return inputs[k]; };
  const row = (label, ...c) => { const id = 'f' + Math.random().toString(36).slice(2); c[0].id = id; return el('div', { class: 'row' }, el('label', { for: id }, label), c); };
  const base = el('input', { type: 'checkbox' }); base.checked = !!r.age_baseline;
  const was = {}, s = sheet(el('h2', {}, `${nm(b)}, ${sl(y)}`), el('p', { class: 'soft gap' }, 'Fill in only what you know. Anything blank stays blank, and the app never fills it in for you.'),
    row('Age that fall', text('age', range(r.age_low, r.age_high), f.from ? `${range(K.bucks[b].ages[y].low, K.bucks[b].ages[y].high)} counted` : '4.5 or 4.5–5.5'), choose('age_basis', r.age_basis, [['estimated', 'My estimate'], ['known', 'Known age']])),
    row('Antler points', text('points_total', r.points_total, '8', 'numeric'), choose('points_certainty', r.points_certainty, [['visible_minimum', 'Visible so far'], ['estimated', 'My estimate'], ['counted', 'Full count']])),
    row('Gross score, inches', text('score', range(r.score_low, r.score_high), '120 or 115–125'), choose('score_type', r.score_type, [['rough', 'My estimate'], ['measured', 'Measured']])),
    row('How you judged the score', Object.assign(text('score_reason', r.score_reason, 'Needed with a score', 'text'), { className: 'long' })), row('What stood out', Object.assign(text('antler_notes', r.antler_notes, 'Split brow, kicker on left G2…', 'text'), { className: 'long' })),
    el('label', { class: 'tick' }, base, 'Count his age in other confirmed seasons from this one'), note,
    el('div', { class: 'bar gap' }, btn('Save', save, 'go'), btn('Cancel', () => s.close(), 'plain')));
  for (const k in inputs) was[k] = inputs[k].value;
  async function save() {
    const d = {}, moved = (k) => inputs[k].value.trim() !== was[k].trim();
    for (const k of ['age', 'score']) if (moved(k)) { const v = inputs[k].value.trim().replace(/["″]/g, ''), m = v.match(/^(\d+(?:\.\d+)?)(?:\s*[-–—]\s*(\d+(?:\.\d+)?))?$/); if (v && !m) { note.textContent = `${k === 'age' ? 'Age' : 'Score'} should be a number, or two with a dash between them.`; return inputs[k].focus(); } d[k + '_low'] = v ? +m[1] : null; d[k + '_high'] = v ? +(m[2] ?? m[1]) : null; }
    for (const k of ['age_basis', 'points_total', 'points_certainty', 'score_type', 'score_reason', 'antler_notes']) if (moved(k)) d[k] = inputs[k].value.trim();
    if (d.points_total === '') d.points_total = null;
    if (base.checked !== !!r.age_baseline) d.age_baseline = base.checked;
    if (!Object.keys(d).length) return s.close();
    if ((d.score_low ?? r.score_low) != null && d.score_low !== null && !inputs.score_reason.value.trim()) { note.textContent = 'Add a few words on how you judged the score, so it still means something next year.'; return inputs.score_reason.focus(); }
    if (await change(`${sl(y)} saved`, `bucks/${b}/seasons/${y}`, d, { method: 'PUT' })) { s.close(); draw(true); }
  }
  inputs.age.focus();
}

/* ---------- putting matches right ---------- */
function fixSheet(b) {
  const n = mine(b).length, others = live().filter((x) => x !== b), opt = (t, sub, on, off) => el('button', { type: 'button', class: 'choice', disabled: off, onclick: () => { s.close(); on(); } }, el('b', {}, t), el('span', { class: 'soft' }, sub));
  const s = sheet(el('h2', {}, nm(b)), el('div', { class: 'choices' },
    opt('This is two different bucks', 'Tap the photos of the second one and give him his own profile', () => go(`#/split/${b}`), n < 2),
    opt('He’s the same as another buck', 'See them side by side, then join them into one', () => pickOther(b), !others.length), opt('Hide him from My Bucks', 'Nothing is deleted. Settings can bring him back', async () => { if (await change(`${nm(b)} hidden`, 'bucks/' + b, { status: 'archived' }, { method: 'PATCH' })) go('#/'); })),
  btn('Cancel', () => s.close(), 'plain'));
}
function pickOther(b) { const s = sheet(el('h2', {}, `Which buck is ${nm(b)} the same as?`), el('p', { class: 'soft' }, 'You’ll see them side by side before anything changes.'), el('div', { class: 'faces' }, live().filter((x) => x !== b).map((x) => face(x, () => { s.close(); go(`#/merge/${b}/${x}`); }))), btn('Cancel', () => s.close(), 'plain')); }

/** Every photo of one buck, one visit after another: tap the ones to move. Used for wrong photos and for splitting. */
export function fix(root, id, season, split) {
  const b = +id, list = byTime(mine(b)).filter((a) => !season || a.y === +season), chosen = new Set(), by = new Map();
  if (!list.length) return go(K.bucks[b] ? '#/buck/' + b : '#/');
  const picked = () => list.filter((a) => chosen.has(a.id)), then = () => (mine(b).length && !split ? draw() : go(mine(b).length ? '#/buck/' + b : '#/'));
  for (const a of list) { const k = a.t || a.id; (by.get(k) || by.set(k, []).get(k)).push(a); }
  const groups = [...by.values()].map((a) => ({ head: `${when(a[0])}${a[0].at ? `, ${clock(a[0].at)}` : ''}`, a })), count = el('b', {}), move = btn('', () => whoSheet(picked(), then, { split }), split ? 'go big' : '');
  const off = split ? null : btn('', async () => { if (await change(`${pl(chosen.size, 'photo')} taken off ${nm(b)}`, 'deer/rule-out', { ids: [...chosen], buck_id: b })) then(); }, 'go big');
  const foot = el('div', { class: 'foot' }, count, el('span', { class: 'sp' }), off, move, btn('Done', () => go('#/buck/' + b), 'plain'));
  fill(root, el('div', { class: 'head keep' }, el('div', { class: 'bar title' }, ico('back', 'Back to ' + nm(b), () => go('#/buck/' + b)), el('div', {}, el('h1', {}, split ? `Split ${nm(b)}` : `Which photos aren’t ${nm(b)}?`), el('p', { class: 'soft sub' }, split ? 'Tap every photo of the second buck.' : 'Tap the wrong ones, then take them off. Nothing is deleted, and he won’t be matched to them again.')))),
    picker(groups, chosen, () => { const n = chosen.size; count.textContent = n ? `${n} selected` : 'Nothing selected yet'; move.disabled = !n || (split && n === list.length); move.textContent = split ? (n ? `Make a new buck from ${n}` : 'Make a new buck') : 'Move to another buck'; if (off) { off.disabled = !n; off.textContent = n ? `Take ${n} off ${nm(b)}` : `Take off ${nm(b)}`; } }, { word: split ? 'Second buck' : 'Not him', act: false }), foot);
}

/** Photos that could be his but aren't filed under him: the most alike first, tap the ones that are him. */
let A = null;
export function addTo(root, id) {
  const b = +id; if (!K.bucks[b]) return go('#/');
  if (A?.b !== b) { A = { b, from: 'none', y: '', lim: 10, order: null }; api(`bucks/${b}/lookalikes`).then((r) => r.order, () => []).then((o) => { if (A?.b !== b) return; A.order = o; if (location.hash === '#/add/' + b && !root.querySelector('.pick')) draw(true); }); }
  const set = (k) => (v) => { A[k] = v; A.lim = 10; draw(); }, his = new Set(mine(b).map((a) => a.p)), chosen = new Set(), by = new Map();
  const could = all.filter((a) => !a.none && a.who !== b && !his.has(a.p) && !ruledOut(a).includes(b) && (A.from === 'none' ? unnamed(a) : a.who && K.bucks[a.who]?.status === 'active')), ys = [...new Set(could.map((a) => a.y))].filter((y) => y != null).sort((x, y) => y - x);
  for (const a of byTime(could.filter((a) => A.y === '' || a.y === +A.y))) { const k = `${a.t || a.id} ${a.who}`; (by.get(k) || by.set(k, []).get(k)).push(a); }
  const place = new Map((A.order || []).map((t, i) => [t, i])), at = (l) => place.get(l[0].t) ?? 1e9, visits = [...by.values()].sort((x, y) => at(x) - at(y) || (y[0].at || 0) - (x[0].at || 0));
  const groups = visits.slice(0, A.lim).map((a) => ({ head: `${when(a[0])}${a[0].at ? `, ${clock(a[0].at)}` : ''}${a[0].who ? `, now ${nm(a[0].who)}` : ''}`, a })), refs = ['f', 's', 'b'].map((v) => best(mine(b), v)).filter(Boolean);
  const file = (state) => async () => { const n = pl(chosen.size, 'photo'); if (await change(state === 'confirmed' ? `${n} confirmed as ${nm(b)}` : `${n} added to ${nm(b)} as probable`, 'deer/assign', { ids: [...chosen], buck_id: b, state })) draw(true); };
  const count = el('b', {}), yes = btn('', file('confirmed'), 'go big'), maybe = btn(`Probably ${nm(b)}`, file('probable'));
  const more = visits.length > A.lim ? btn(`Show more of ${pl(visits.length, 'visit')}`, () => { const keep = [...chosen]; A.lim += 10; A.keep = keep; draw(true); }, 'big') : null;
  for (const i of A.keep || []) if (groups.some((g) => g.a.some((a) => a.id === i))) chosen.add(i); A.keep = null;
  fill(root, el('div', { class: 'head keep' }, el('div', { class: 'bar title' }, ico('back', 'Back to ' + nm(b), () => go('#/buck/' + b)), el('div', {}, el('h1', {}, `Which of these are ${nm(b)}?`), el('p', { class: 'soft sub' }, A.order?.length ? 'Tap every photo of him. The deer most like him come first.' : A.order ? 'Tap every photo of him. The newest come first.' : 'Tap every photo of him. Finding the deer most like him…')))),
    el('div', { class: 'filters' }, [['none', 'No name yet'], ['named', 'Under another buck']].map(([k, t]) => el('button', { type: 'button', class: 'pill', 'aria-pressed': String(A.from === k), onclick: () => set('from')(k) }, t)), pick('Season', [['', 'Any season'], ...ys.map((y) => [y, sl(y)])], A.y, set('y'))),
    refs.length ? el('div', { class: 'refs' }, el('span', { class: 'soft' }, `${nm(b)}, for reference`), refs.map((a) => el('button', { type: 'button', class: 'face', 'aria-label': `Look closer at ${nm(b)}`, onclick: () => viewer(refs, refs.indexOf(a), { act: false }) }, photo(a, { cap: VIEW[a.v] })))) : null,
    groups.length ? picker(groups, chosen, () => { const n = chosen.size; count.textContent = n ? `${n} selected` : 'Nothing selected yet'; yes.disabled = maybe.disabled = !n; yes.textContent = n ? `Yes, ${n === 1 ? 'this is' : `these ${n} are`} ${nm(b)}` : `Yes, this is ${nm(b)}`; }, { word: nm(b), act: false }) : el('p', { class: 'soft gap' }, 'No photos here.'),
    more && el('div', { class: 'more' }, more), el('div', { class: 'foot' }, count, el('span', { class: 'sp' }), yes, maybe, btn('Done', () => go('#/buck/' + b), 'plain')));
}
export const leaveAdd = () => { A = null; };

/** Join two profiles, once both have been looked at. */
export async function join(a, b) {
  const both = mine(a).find((x) => mine(b).some((y) => y.p === x.p));
  if (both) { const s = sheet(el('h2', {}, 'These two are in the same photo'), el('p', { class: 'soft gap' }, `On ${when(both)} one deer is filed as ${nm(a)} and another as ${nm(b)}, so they can’t be one buck. If one of them is wrong, correct that photo first.`), photo(both, { mode: 'whole' }), el('div', { class: 'bar gap' }, btn('Open that photo', () => { s.close(); viewer([both], 0, { closed: draw }); }, 'go'), btn('Cancel', () => s.close(), 'plain'))); return; }
  const s = sheet(el('h2', {}, 'Which name should he keep?'), el('p', { class: 'soft gap' }, `All ${mine(a).length + mine(b).length} photos will be under one name. Confirmed photos stay confirmed. The others count as probable.`), el('div', { class: 'faces' }, [[a, b], [b, a]].map(([keep, drop]) => face(keep, async () => {
    s.close(); const clash = Object.values(K.records).some((r) => r.buck_id === drop && K.records[`${keep}-${r.season}`]);
    if (clash && !(await sure('Both have details for the same season', `${nm(keep)}’s age, points and score are kept for that season. ${nm(drop)}’s are stored with his old profile and come back if you undo.`, 'Merge them'))) return;
    if (await change(`${nm(drop)} is now part of ${nm(keep)}`, `bucks/${drop}/merge`, { into: keep }, { back: () => go('#/buck/' + drop) })) go('#/buck/' + keep);
  }))), btn('Cancel', () => s.close(), 'plain'));
}
export async function hidden(box) { const l = Object.values(K.bucks).filter((b) => b.status === 'archived'); fill(box, l.length ? l.map((b) => el('div', { class: 'row' }, el('b', { class: 'grow' }, b.name), btn('Show again', async () => { if (await change(`${b.name} is back in My Bucks`, 'bucks/' + b.id, { status: 'active' }, { method: 'PATCH' })) draw(true); }, 'tight'))) : null); }
