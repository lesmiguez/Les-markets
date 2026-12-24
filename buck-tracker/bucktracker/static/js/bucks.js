// Buck inventory and the individual buck profile.
import { h, fill, api, edit, ask, toast, day, when, time, bname, state, tally, dot, field, select, range, plural, empty, mapSelect, opts, LEVEL } from './lib.js';
import { photo, closeup, openViewer, pane, views } from './photo.js';
import { onLive, queuePanel, scanPanel } from './live.js';
import { archiveNotice } from './manage.js';
import { app, reload } from './main.js';

/** Catalogue card: his latest best photo, then every season he is known from, oldest first. */
function buckCard(b) {
  const now = [...b.gallery].reverse().find((g) => g.photo?.asset), rec = [...b.gallery].reverse().find((g) => vital(g).some((v) => v[1]));
  const link = '#/bucks/' + b.id;
  return h('article', { class: 'buck' },
    h('a', { href: link, class: 'cover', tabIndex: -1, 'aria-hidden': 'true' }, closeup(now?.photo || b.hero, 'deer'), now && h('span', { class: 'what' }, now.label)),
    b.gallery.length > 1 && h('div', { class: 'strip', role: 'group', 'aria-label': 'Seasons' }, b.gallery.map((g) => h('a', { href: `${link}/seasons/${g.season}`, 'aria-label': `${bname(b)}, ${g.label}` }, closeup(g.photo, 'head'), h('span', {}, g.label)))),
    h('div', { class: 'in' }, h('div', { class: 'idline' }, dot(b.color), h('span', { class: 'code' }, b.code), h('span', { class: 'tag' }, b.status !== 'active' ? b.status : IDENTITY[b.identity])),
      h('h2', {}, h('a', { href: link }, bname(b))),
      b.traits && h('p', { class: 'small muted clamp' }, b.traits),
      rec ? h('div', {}, h('p', { class: 'small dim' }, `Recorded for ${rec.label}`), vitals(rec)) : h('p', { class: 'small dim' }, 'Age, points and gross score not recorded yet.'),
      h('div', { class: 'row' }, tally(b)), h('p', { class: 'small muted' }, lastSeen(b))));
}
const IDENTITY = { confirmed: 'Identity confirmed', provisional: 'Provisional identity' };
const lastSeen = (b) => b.confirmed_last ? `Last confirmed ${day(b.confirmed_last)}` : b.probable_last ? `Last probable ${day(b.probable_last)}` : 'No sightings yet';

export async function inventory(root) {
  let all = await api('bucks?gallery=1');
  const view = { q: '', season: '', status: 'active', list: localStorage.bucksList === '1' };
  const out = h('div');
  const draw = () => {
    const q = view.q.toLowerCase();
    const shown = all.filter((b) => b.status === view.status && (!q || [b.code, b.nickname, ...b.cameras].join(' ').toLowerCase().includes(q)) && (!view.season || b.seasons.includes(+view.season)));
    fill(out, !shown.length ? (all.length ? empty('No bucks match those filters.') : empty('No bucks yet. Import photos, then identify a buck to start his profile.', h('a', { class: 'btn primary', href: '#/import' }, 'Import photos'))) : view.list
      ? h('div', { class: 'table-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, ['Buck', 'ID', 'Latest season', 'Confirmed', 'Probable', 'First seen', 'Last seen', 'Confidence'].map((t, i) => h('th', { class: i === 3 || i === 4 ? 'r' : '' }, t)))),
        h('tbody', {}, shown.map((b) => h('tr', { class: 'link', onclick: () => { location.hash = '#/bucks/' + b.id; } }, h('td', {}, h('a', { href: '#/bucks/' + b.id }, bname(b))), h('td', { class: 'code' }, b.code), h('td', {}, b.seasons[0] ? label(b.seasons[0]) : '—'),
          h('td', { class: 'r' }, b.confirmed), h('td', { class: 'r' }, b.probable), h('td', {}, day(first(b))), h('td', {}, day(last(b))), h('td', {}, LEVEL[b.confidence]))))))
      : h('div', { class: 'bucks' }, shown.map(buckCard)));
  };
  const toggle = (list) => h('button', { type: 'button', 'aria-pressed': view.list === list, onclick: (e) => { view.list = list; localStorage.bucksList = list ? '1' : '0'; [...e.target.parentElement.children].forEach((c) => c.setAttribute('aria-pressed', c === e.target)); draw(); } }, list ? 'List' : 'Grid');
  const waiting = h('div'), note = () => { const n = app.sightings.identify + app.proposals; fill(waiting, n ? h('a', { class: 'waiting', href: app.sightings.identify ? '#/review/bucks' : '#/review/matches' }, h('span', { class: 'grow' }, `${[app.sightings.identify && plural(app.sightings.identify, 'buck sighting') + ' to identify', app.proposals && plural(app.proposals, 'possible match', 'possible matches') + ' to compare'].filter(Boolean).join(' and ')}. None of these are counted below.`), h('b', {}, 'Review')) : null); };
  fill(root, h('div', { class: 'head cat' }, h('div', {}, h('h1', {}, 'Bucks'), h('p', {}, `${plural(all.filter((b) => b.status === 'active').length, 'working profile')}. `, h('a', { href: '#/review/unassigned' }, `${plural(app.unassigned, 'unassigned sighting')}`), ' not counted as extra bucks.')),
    h('button', { onclick: newBuck }, 'New profile')), h('div', { class: 'first' }, all.some((b) => b.gallery.some((g) => g.photo)) ? null : archiveNotice()), h('div', { class: 'stack' }, queuePanel(), scanPanel()), waiting,
  h('div', { class: 'filters cat-filters' }, h('input', { type: 'search', placeholder: 'Search name, ID or camera', 'aria-label': 'Search bucks', oninput: (e) => { view.q = e.target.value; draw(); } }),
    mapSelect(opts(app.seasons, 'All seasons'), '', (e) => { view.season = e.target.value; draw(); }, 'Season'),
    select('status', { active: 'Active', archived: 'Archived', merged: 'Merged records' }, 'active', (e) => { view.status = e.target.value; draw(); }), h('span', { class: 'grow' }), h('div', { class: 'seg' }, toggle(false), toggle(true))), out);
  draw(); note();
  onLive(out, async () => { all = await api('bucks?gallery=1'); draw(); note(); });
}
const first = (b) => [b.confirmed_first, b.probable_first].filter(Boolean).sort()[0];
const last = (b) => [b.confirmed_last, b.probable_last].filter(Boolean).sort().pop();
export const label = (s) => `${s}–${String((s + 1) % 100).padStart(2, '0')}`;

async function newBuck() {
  const r = await ask({ title: 'New buck profile', ok: 'Create profile', body: h('div', { class: 'stack' }, field('Nickname (optional)', h('input', { name: 'nickname', autofocus: true })), field('Distinctive antler features', h('textarea', { name: 'traits' })), h('p', { class: 'small dim' }, 'He gets a permanent ID that never changes, even if you rename him.')) });
  const made = r && await edit('bucks', r, 'Profile created.');
  if (made) location.hash = '#/bucks/' + made.id;
}

export async function profile(root, id) {
  const b = await api('bucks/' + id), live = b.status !== 'merged', all = b.season_cards.flatMap((c) => c.photos);
  const has = (c) => c.photos.length || c.record || c.confirmed || c.probable, his = b.season_cards.filter(has), asked = (c) => possible(b, c.season).length;
  const from = b.season_cards.findIndex((c) => has(c) || asked(c)), to = b.season_cards.findLastIndex((c) => has(c) || asked(c));
  const shown = from < 0 ? [] : b.season_cards.slice(from, to + 1), others = b.season_cards.filter((c) => !shown.includes(c)), shots = shown.filter((c) => c.photos.length);
  let mode = 'deer';
  const strip = h('div', { class: his.length === 1 && shown.length === 1 ? 'life solo' : 'life', tabIndex: 0, role: 'group', 'aria-label': 'His seasons, oldest first. Scroll sideways.' });
  const draw = () => fill(strip, shown.map((c, i) => has(c) ? seasonCard(b, c, shown.slice(0, i).filter((x) => x.record).pop(), mode, live) : gapCard(b, c, live)));
  draw();
  fill(root, mergedNote(b),
    h('div', { class: 'head life-head' }, h('div', {}, h('div', { class: 'idline' }, dot(b.color), h('span', { class: 'code' }, b.code), h('span', { class: 'tag' }, IDENTITY[b.identity]), b.confidence !== 'unrated' && h('span', { class: 'tag' }, `${LEVEL[b.confidence]} confidence`)),
      h('h1', {}, bname(b)), h('p', {}, his.length ? `${plural(his.length, 'season')}, ${plural(all.length, 'photo')}. ` : 'No photos yet. ', b.visits.confirmed ? plural(b.visits.confirmed, 'confirmed visit') : 'No confirmed visits', b.visits.probable ? `, ${b.visits.probable} probable.` : '.'))),

    h('section', {}, shots.length ? h('div', { class: 'life-bar' }, views(mode, (m) => { mode = m; draw(); }), shots.length > 1 && h('a', { class: 'btn primary', href: `#/bucks/${b.id}/compare` }, 'Compare seasons')) : null,
      shown.length ? strip : empty('No seasons yet. Identify him in a photo to begin.'),
      h('div', { class: 'row life-foot' }, h('p', { class: 'small dim grow' }, shots.length === 1 ? 'One season so far. Each new season he is identified in is added here, and any two can then be compared. ' : '', others.some((c) => c.imported_photos) ? `Not identified in your photos from ${others.filter((c) => c.imported_photos).map((c) => c.label).join(' or ')}.` : ''),
        live && others.length ? h('button', { class: 'tight', onclick: () => addSeason(b, others) }, 'Record another season') : null)),

    h('div', { class: 'two section' },
      h('section', { class: 'stack' }, h('h2', {}, 'Distinctive characteristics'), h('dl', { class: 'kv' }, row('Antlers', b.traits), row('Body and face', b.body_traits), b.notes && row('Notes', h('span', { class: 'pre' }, b.notes))), live && h('div', { class: 'row' }, h('button', { onclick: () => editBuck(b, all) }, 'Edit profile'), h('button', { onclick: () => merge(b) }, 'Merge'), h('button', { onclick: () => split(b), disabled: b.sightings.length < 2 }, 'Split'))),
      h('section', { class: 'stack' }, h('h2', {}, 'Sighting history'), h('dl', { class: 'kv' }, row('First seen', seen(b, 'first')), row('Last seen', seen(b, 'last')), row('Cameras', b.cameras.join(', ')),
        his.map((c) => row(c.label, c.confirmed || c.probable ? h('span', { class: 'row' }, tally(c)) : 'No sightings'))))),

    b.candidates.length || b.leaving.length ? h('section', { class: 'section maybe' }, h('header', {}, h('h2', {}, 'Possible matches'), h('a', { class: 'btn', href: '#/review/matches' }, 'Compare and decide'), h('p', {}, 'Suggestions only. Nothing changes until you decide.')),
      h('ul', { class: 'reasons' }, b.candidates.map((c) => h('li', {}, h('a', { href: '#/encounters/' + c.encounter_id }, `${c.encounter.code}, ${when(c.encounter.start_ts)}`), ' may be him, and is not counted here. ', c.rationale)),
        b.leaving.map((q) => h('li', {}, h('a', { href: '#/encounters/' + q.encounter_id }, `${q.encounter}, ${when(q.start_ts)}`), ` is counted here, but ${q.captures ? plural(q.captures.split(',').length, 'photo') : 'it'} may be `, h('a', { href: '#/bucks/' + q.to_id }, q.nickname || q.code), '. ', q.rationale)))) : null,

    h('section', { class: 'section' }, h('header', {}, h('h2', {}, 'Every sighting'), h('a', { href: `#/activity?buck=${b.id}` }, 'See his activity')), sightingTable(b.sightings)),

    (b.prior_match || b.prior_cross) && h('section', { class: 'section' }, h('header', {}, h('h2', {}, 'Notes from the first screening')), h('p', { class: 'muted' }, `Match strength: ${b.prior_match}`), h('p', { class: 'muted' }, b.prior_cross)),
    h('section', { class: 'section' }, h('header', {}, h('h2', {}, 'Change history')), historyList(b.history)));
  requestAnimationFrame(() => { strip.scrollLeft = strip.scrollWidth; });
}
const mergedNote = (b) => b.merged_target && h('div', { class: 'notice', style: 'margin-bottom:20px' }, h('p', {}, 'This record was merged into ', h('a', { href: '#/bucks/' + b.merged_target.id }, bname(b.merged_target)), '. It is kept for reference. To reverse it, use Undo in the history of that profile.'));
const seen = (b, k) => { const c = b[`confirmed_${k}`], p = b[`probable_${k}`]; return c ? [day(c), p && p !== c && (k === 'first' ? p < c : p > c) ? h('span', { class: 'small dim' }, ` (probable ${day(p)})`) : ''] : p ? `${day(p)} (probable)` : null; };
const row = (k, v) => [h('dt', {}, k), h('dd', {}, v || h('span', { class: 'dim' }, 'Not recorded'))];
const possible = (b, season) => b.candidates.filter((c) => c.encounter.season === season);
const seasonLink = (b, c) => `#/bucks/${b.id}/seasons/${c.season}`;
const bestOf = (c) => c.best.map((id) => c.photos.find((p) => p.id === id) || [c.front, c.side].find((p) => p?.id === id)).filter(Boolean);
/** How sure this photo is him. */
const sure = (p) => p?.doubt ? h('span', { class: 'mark doubt' }, `May be ${bname(p.doubt)}`) : p?.identity ? h('span', { class: 'mark' }, state(p.identity)) : null;

function sightingTable(list) {
  return list.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'cards' }, h('thead', {}, h('tr', {}, ['Date', 'Time', 'Camera', 'Identity', 'Confidence', 'Reasoning'].map((t) => h('th', {}, t)))),
    h('tbody', {}, [...list].reverse().map((s) => h('tr', { class: 'link', onclick: () => { location.hash = '#/encounters/' + s.encounter_id; } }, h('td', { style: 'white-space:nowrap' }, h('a', { href: '#/encounters/' + s.encounter_id }, day(s.first_seen))), h('td', { class: 'num', style: 'white-space:nowrap' }, time(s.first_seen), s.last_seen !== s.first_seen ? ` – ${time(s.last_seen)}` : ''),
      h('td', { class: 'nw' }, s.camera), h('td', {}, state(s.state)), h('td', { class: 'nw' }, s.prior_confidence === 'Anchor' && s.source !== 'human' ? 'Reference sighting' : LEVEL[s.confidence]), h('td', { class: 'muted wide' }, s.rationale || '—')))))) : empty('No sightings yet.');
}

/* ---------- what is recorded for a season ---------- */
/** [name, value, how it is known, kind]. `fact` is measured, counted or known; everything else is an estimate and is drawn differently. */
function vital(c) {
  const r = c.record || {}, sides = r.points_left != null || r.points_right != null, total = r.points_total ?? (r.points_left != null && r.points_right != null ? r.points_left + r.points_right : null);
  const age = r.age_low != null ? ['Age', range(r.age_low, r.age_high), r.age_basis === 'known' ? 'known' : `estimate${r.age_confidence !== 'unrated' ? `, ${r.age_confidence} confidence` : ''}`, r.age_basis === 'known' ? 'fact' : 'est']
    : c.derived_age ? ['Age', range(c.derived_age.low, c.derived_age.high), `estimate, counted from ${c.derived_age.from}`, 'est'] : ['Age', null];
  const points = total != null || sides ? ['Points', total != null ? `${total}${r.points_certainty === 'visible_minimum' ? '+' : ''}` : `${r.points_left ?? '?'} + ${r.points_right ?? '?'}`,
    [{ visible_minimum: 'at least, as visible', estimated: 'estimate', counted: 'counted' }[r.points_certainty], total != null && sides ? `${r.points_left ?? '?'} left, ${r.points_right ?? '?'} right` : '', r.uncertain_side !== 'none' ? `${r.uncertain_side === 'both' ? 'both sides' : r.uncertain_side + ' side'} uncertain` : ''].filter(Boolean).join(', '), r.points_certainty === 'counted' && r.uncertain_side === 'none' ? 'fact' : r.points_certainty === 'visible_minimum' ? 'est min' : 'est', total] : ['Points', null];
  const score = r.score_low != null ? ['Gross score', range(r.score_low, r.score_high, '″'), r.score_type === 'measured' ? 'measured' : 'rough estimate', r.score_type === 'measured' ? 'fact' : 'est'] : ['Gross score', null];
  return [age, points, score];
}
const vitals = (c) => h('dl', { class: 'vitals' }, vital(c).map(([k, v, how, kind]) => h('div', { class: v ? kind : 'none' }, h('dt', {}, k), h('dd', {}, h('b', {}, v || '—'), h('span', {}, v ? how : 'not recorded')))));

/** One season in his life: the best photo large, two more beneath, then what is known. */
function seasonCard(b, c, before, mode, live) {
  const [one, ...more] = bestOf(c), r = c.record, link = seasonLink(b, c), go = () => { location.hash = link; }, n = possible(b, c.season).length;
  const was = before && vital(before)[1], now = vital(c)[1], diff = was?.[4] != null && now[4] != null && comparable(before, c) ? now[4] - was[4] : 0;
  return h('article', { class: 'year' }, h('header', {}, h('h2', {}, h('a', { href: link }, c.label)), h('div', { class: 'row' }, tally(c))),
    h('div', { class: 'shot' }, closeup(one, mode, one?.asset && go), sure(one), one && h('span', { class: 'date' }, day(one.ts))),
    more.length ? h('div', { class: 'more' }, more.map((p) => h('div', { class: 'shot' }, closeup(p, mode, p.asset && go), p.doubt && sure(p)))) : null,
    vitals(c), diff ? h('p', { class: 'small muted' }, `${diff > 0 ? '+' : '−'}${plural(Math.abs(diff), 'point')} on ${before.label}`) : null,
    r?.antler_notes && h('p', { class: 'small clamp' }, r.antler_notes), r?.body_notes && h('p', { class: 'small muted clamp' }, r.body_notes),
    n ? h('a', { class: 'small maybe-link', href: '#/review/matches' }, `${plural(n, 'possible match', 'possible matches')}, not counted`) : null,
    h('footer', {}, h('a', { class: 'btn', href: link }, c.photos.length ? `See ${c.photos.length > 1 ? `all ${c.photos.length} photos` : 'the photo'}` : 'Open season'), live && h('button', { class: 'quiet', onclick: () => editSeason(b, c) }, r ? 'Edit details' : 'Record details')));
}
const gapCard = (b, c, live) => h('article', { class: 'year gap' }, h('header', {}, h('h2', {}, c.label)), h('p', { class: 'small muted' }, 'Not identified this season'), h('p', { class: 'small dim' }, c.imported_photos ? `${plural(c.imported_photos, 'photo')} imported` : 'No photos imported'),
  possible(b, c.season).length ? h('a', { class: 'small maybe-link', href: '#/review/matches' }, `${plural(possible(b, c.season).length, 'possible match', 'possible matches')}, not counted`) : null, live && h('button', { class: 'tight quiet', onclick: () => editSeason(b, c) }, 'Add details'));
/** Counts taken only from what a photo happens to show can't be subtracted from one another. */
const comparable = (a, c) => [a, c].every((x) => x.record?.points_certainty !== 'visible_minimum');

async function addSeason(b, list) {
  const r = await ask({ title: 'Record another season', ok: 'Continue', body: h('div', { class: 'stack' }, field('Season', select('season', Object.fromEntries(list.map((c) => [`s${c.season}`, c.label])), `s${list.at(-1).season}`)), h('p', { class: 'muted small' }, 'For seasons you know him from without a photo here.')) });
  if (r) editSeason(b, list.find((c) => `s${c.season}` === r.season));
}

/** Every photo of him from one season, grouped by visit. */
export async function season(root, id, year) {
  const b = await api('bucks/' + id), live = b.status !== 'merged', at = b.season_cards.findIndex((c) => c.season === +year), c = b.season_cards[at];
  const crumb = h('div', { class: 'idline' }, dot(b.color), h('a', { href: '#/bucks/' + b.id }, bname(b)), h('span', { class: 'code dim' }, b.code));
  if (!c) return fill(root, h('div', { class: 'head' }, h('div', {}, crumb, h('h1', {}, 'Season'))), empty('Nothing is recorded for that season.'));
  const mine = b.season_cards.filter((x) => x.photos.length || x.record), i = mine.indexOf(c), shots = mine.filter((x) => x.photos.length), list = b.sightings.filter((s) => s.season === c.season);
  const step = (x, t) => x ? h('a', { class: 'btn', href: seasonLink(b, x), 'aria-label': `${t} season, ${x.label}` }, t === 'Earlier' ? `‹ ${x.label}` : `${x.label} ›`) : null;
  const visits = new Map(); for (const p of c.photos) { const k = p.encounter_id || 0; visits.has(k) ? visits.get(k).push(p) : visits.set(k, [p]); }
  const best = bestOf(c), grid = h('div'); let mode = 'whole', only = '';
  const kinds = [['', 'All', c.photos.length], ['confirmed', 'Confirmed', c.photos.filter((p) => p.identity === 'confirmed').length], ['probable', 'Probable', c.photos.filter((p) => p.identity === 'probable').length]];
  const draw = () => {
    const seenHere = c.photos.filter((p) => !only || p.identity === only);
    fill(grid, [...visits].map(([k, photos]) => {
      const some = photos.filter((p) => seenHere.includes(p)), s = list.find((x) => x.encounter_id === k); if (!some.length) return null;
      return h('section', { class: 'visit' }, h('header', {}, h('h3', {}, day(some[0].ts)), h('span', { class: 'muted small num' }, `${time(some[0].ts)}${some.length > 1 ? ` – ${time(some.at(-1).ts)}` : ''}, ${some[0].camera}`), s && state(s.state), k ? h('a', { class: 'small', href: '#/encounters/' + k }, 'Open visit') : null),
        h('div', { class: 'shots' }, some.map((p) => h('div', { class: 'shot' }, mode === 'whole' ? photo(p, () => open(p, seenHere)) : closeup(p, mode, p.asset && (() => open(p, seenHere))), (p.doubt || p.identity !== s?.state) && sure(p), h('span', { class: 'date' }, time(p.ts))))));
    }));
  };
  const open = (p, from) => openViewer(from, from.indexOf(p), reload);
  draw();
  const r = c.record;
  fill(root, h('div', { class: 'head' }, h('div', {}, crumb, h('h1', {}, c.label), h('p', {}, c.photos.length ? `${plural(c.photos.length, 'photo')} over ${plural(visits.size, 'visit')}.` : 'No photos of him from this season.')),
      h('div', { class: 'row' }, step(mine[i - 1], 'Earlier'), step(i < 0 ? null : mine[i + 1], 'Later'), shots.length > 1 && c.photos.length ? h('a', { class: 'btn primary', href: `#/bucks/${b.id}/compare/${(shots.find((x) => x !== c)).season}/${c.season}` }, 'Compare with another season') : null)),
    h('div', { class: 'hero' }, best.length ? pane(null, best, 0, { view: 'deer' }).el : h('div', { class: 'photo' }, h('span', { class: 'none' }, 'No photo yet')),
      h('div', { class: 'stack' }, vitals(c), h('dl', { class: 'kv' }, row('Antlers', r?.antler_notes), row('Body', r?.body_notes), r?.score_reason && row('Score basis', r.score_reason), r?.notes && row('Notes', r.notes), r && r.confidence !== 'unrated' && row('Confidence', LEVEL[r.confidence]), row('Sightings', c.confirmed || c.probable ? h('span', { class: 'row' }, tally(c)) : 'None')),
        live && h('div', {}, h('button', { onclick: () => editSeason(b, c) }, r ? 'Edit details' : 'Record details')))),
    possible(b, c.season).length ? h('section', { class: 'section maybe' }, h('header', {}, h('h2', {}, 'Possible matches this season'), h('a', { class: 'btn', href: '#/review/matches' }, 'Compare and decide')), h('ul', { class: 'reasons' }, possible(b, c.season).map((x) => h('li', {}, h('a', { href: '#/encounters/' + x.encounter_id }, `${x.encounter.code}, ${when(x.encounter.start_ts)}`), ' may be him, and is not counted here. ', x.rationale)))) : null,
    c.photos.length ? h('section', { class: 'section' }, h('header', {}, h('h2', {}, 'All photos'), h('div', { class: 'row' }, kinds[1][2] && kinds[2][2] ? select('identity', Object.fromEntries(kinds.map(([k, t, n]) => [k, `${t} (${n})`])), '', (e) => { only = e.target.value; draw(); }) : null, views(mode, (m) => { mode = m; draw(); }))), grid) : null);
}

/** Any two seasons side by side: same view, same rows, and what changed. */
export async function compare(root, id, left, right) {
  const b = await api('bucks/' + id), cards = b.season_cards.filter((c) => c.photos.length), find = (y) => cards.find((c) => c.season === +y);
  const crumb = h('div', { class: 'idline' }, dot(b.color), h('a', { href: '#/bucks/' + b.id }, bname(b)), h('span', { class: 'code dim' }, b.code)), head = h('div', {}, crumb, h('h1', {}, 'Compare two seasons'));
  if (cards.length < 2) return fill(root, h('div', { class: 'head' }, head), empty(cards.length ? `He has only been identified in ${cards[0].label}. Once he has photos from a second season you can compare them here.` : 'He has no photos yet.', h('a', { class: 'btn', href: '#/bucks/' + b.id }, 'Back to his profile')));
  let pair = [find(left) || cards[0], find(right) || cards.at(-1)], mode = 'head', panes = [];
  if (pair[0] === pair[1]) pair[0] = cards.find((c) => c !== pair[1]);
  const body = h('div');
  const pick = (i) => select('season', Object.fromEntries(cards.map((c) => [`s${c.season}`, c.label])), `s${pair[i].season}`, (e) => {
    const c = cards.find((x) => `s${x.season}` === e.target.value); if (c === pair[1 - i]) pair.reverse(); else pair[i] = c;
    history.replaceState(null, '', `#/bucks/${b.id}/compare/${pair[0].season}/${pair[1].season}`); draw();
  });
  const line = (name, f, change) => { const [x, y] = pair.map(f), d = change?.(); return h('div', { class: 'vs' }, h('h3', {}, name), h('div', {}, x || none()), h('div', {}, y || none(), d ? h('p', { class: 'small muted' }, d) : null)); };
  const none = () => h('span', { class: 'dim' }, 'Not recorded');
  const fact = (k) => (c) => { const [, v, how, kind] = vital(c)[k]; return v && h('div', { class: 'fact ' + kind }, h('b', {}, v), h('span', {}, how)); };
  const draw = () => {
    panes = pair.map((c) => { const best = bestOf(c).filter((p) => p.asset), list = [...best, ...clearest(c.photos).filter((p) => !best.some((x) => x.id === p.id))], who = h('div', { class: 'who-is' }); return pane(null, list, 0, { view: mode, small: true, onshow: (p) => { who.replaceChildren(...[sure(p)].filter(Boolean)); }, extra: who }); });
    const [a, z] = pair, p = pair.map((c) => vital(c)[1][4]);
    fill(body, h('div', { class: 'vs top' }, pair.map((c, i) => h('div', { class: 'stack' }, h('div', { class: 'row' }, field(i ? 'Right' : 'Left', pick(i)), h('a', { class: 'small', href: seasonLink(b, c) }, 'All photos')), panes[i].el))),
      h('p', { class: 'small dim' }, 'Compare similar angles where you can. Distance and angle change how big antlers and bodies look.'),
      line('Age', fact(0)), line('Points', fact(1), () => p[0] == null || p[1] == null ? null : !comparable(a, z) ? 'One count is only what the photos show, so the difference isn’t reliable.' : p[1] === p[0] ? 'Same count' : `${p[1] > p[0] ? '+' : '−'}${Math.abs(p[1] - p[0])} compared with ${a.label}`),
      line('Gross score', fact(2)), line('Antlers', (c) => c.record?.antler_notes), line('Body', (c) => c.record?.body_notes), line('Sightings', (c) => c.confirmed || c.probable ? h('div', { class: 'row' }, tally(c)) : 'None'));
  };
  draw();
  fill(root, h('div', { class: 'head' }, head, views(mode, (m) => { mode = m; panes.forEach((p) => p.view(m)); })), body);
}

async function editSeason(b, c) {
  const r = c.record || {}, n = (name, max, step = 1) => h('input', { type: 'number', name, min: 0, max, step, value: r[name] ?? '' });
  const pick = (name) => { const s = h('select', { name }, h('option', { value: '' }, 'Not chosen'), c.photos.map((p) => h('option', { value: p.id }, `${when(p.ts)}${p.batch_frame_id ? ` (#${p.batch_frame_id})` : ''}`))); s.value = r[name] ?? ''; const view = h('div'); const show = () => fill(view, photo(c.photos.find((p) => p.id === +s.value) || null)); s.addEventListener('change', show); show(); return h('div', { class: 'stack' }, field(name.startsWith('front') ? 'Best front view' : 'Best broadside view', s), view); };
  const v = await ask({ title: `${bname(b)}, ${c.label}`, wide: true, body: h('div', { class: 'stack', style: 'gap:24px' },
    h('div', { class: 'duo' }, pick('front_capture_id'), pick('side_capture_id')),
    h('fieldset', {}, h('legend', {}, 'Age'), h('div', { class: 'fields' }, field('Youngest (years)', n('age_low', 25, .5)), field('Oldest (years)', n('age_high', 25, .5)), field('Based on', select('age_basis', { estimated: 'Estimate from photos', known: 'Known age' }, r.age_basis)), field('Confidence', select('age_confidence', LEVEL, r.age_confidence))),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'age_baseline', checked: !!r.age_baseline }), 'Use this as his baseline age. Other confirmed seasons count forward or back from it.'), h('details', {}, h('summary', {}, 'What to look for when estimating age'), h('ul', { class: 'reasons' }, ['1½: thin neck, long legs, looks like a doe with antlers', '2½: neck a little thicker in the rut, still slim and leggy', '3½: deep chest and thick neck in the rut, but a clear line between neck and shoulder', '4½: neck blends into the shoulder, legs start to look short', '5½ and older: full chest and belly, sagging back or skin'].map((t) => h('li', {}, t))), h('p', { class: 'small dim' }, 'Judge on body, not antlers, and give a range. The rut and the season change how he looks.'))),
    h('fieldset', {}, h('legend', {}, 'Points'), h('div', { class: 'fields' }, field('Left', n('points_left', 40)), field('Right', n('points_right', 40)), field('Total', n('points_total', 80)), field('How counted', select('points_certainty', { visible_minimum: 'Visible in photos', estimated: 'Estimated', counted: 'Fully counted' }, r.points_certainty)), field('Uncertain side', select('uncertain_side', { none: 'Neither', left: 'Left', right: 'Right', both: 'Both' }, r.uncertain_side)))),
    h('fieldset', {}, h('legend', {}, 'Score (optional)'), h('div', { class: 'fields' }, field('Low (inches)', n('score_low', 400, .125)), field('High (inches)', n('score_high', 400, .125)), field('Type', select('score_type', { rough: 'Rough estimate', measured: 'Physically measured' }, r.score_type)), field('Reason for the score', h('input', { name: 'score_reason', value: r.score_reason || '' })))),
    h('fieldset', {}, h('legend', {}, 'What you see'), h('div', { class: 'duo' }, field('Antlers: shape, spread, mass, odd points', h('textarea', { name: 'antler_notes', value: r.antler_notes || '' })), field('Body: neck, chest, belly, back, legs, scars', h('textarea', { name: 'body_notes', value: r.body_notes || '' })), field('Other notes', h('textarea', { name: 'notes', value: r.notes || '' })), field('Overall confidence', select('confidence', LEVEL, r.confidence))))) });
  if (!v) return;
  v.age_baseline = 'age_baseline' in v;
  for (const k of ['front_capture_id', 'side_capture_id']) v[k] = +v[k] || null;
  if (await edit(`bucks/${b.id}/seasons/${c.season}`, v, 'Season saved.', 'PUT')) reload();
}

async function editBuck(b, all) {
  const cover = h('select', { name: 'hero_capture_id' }, h('option', { value: '' }, 'Choose automatically'), all.map((p) => h('option', { value: p.id }, `${when(p.ts)}${p.batch_frame_id ? ` (#${p.batch_frame_id})` : ''}`)));
  cover.value = b.hero_capture_id ?? '';
  const r = await ask({ title: `Edit ${b.code}`, body: h('div', { class: 'stack' }, h('div', { class: 'fields' }, field('Nickname', h('input', { name: 'nickname', value: b.nickname })), field('Colour tag', h('input', { type: 'color', name: 'color', value: b.color }))),
    field('Distinctive antler features', h('textarea', { name: 'traits', value: b.traits })), field('Body and face features (scars, ears, throat patch)', h('textarea', { name: 'body_traits', value: b.body_traits })), field('Notes', h('textarea', { name: 'notes', value: b.notes })),
    h('div', { class: 'fields' }, field('Identity', select('identity', { provisional: 'Provisional', confirmed: 'Confirmed by me' }, b.identity)), field('Confidence', select('confidence', LEVEL, b.confidence)), field('Status', select('status', { active: 'Active', archived: 'Archived' }, b.status))), field('Cover photo', cover)) });
  if (!r) return;
  r.hero_capture_id = +r.hero_capture_id || null;
  if (await edit('bucks/' + b.id, r, 'Profile saved.', 'PATCH')) reload();
}

async function merge(b) {
  const others = (await api('bucks')).filter((x) => x.status !== 'merged' && x.id !== b.id);
  if (!others.length) return toast('There is no other profile to merge with.');
  const r = await ask({ title: `Merge ${bname(b)} into another profile`, ok: 'Merge profiles', body: h('div', { class: 'stack' }, field('He is the same buck as', select('into', Object.fromEntries(others.map((o) => [o.id, `${bname(o)} (${o.code})`])))), h('p', { class: 'muted' }, `His sightings and photos move to that profile. ${b.code} is kept as a merged record, and you can undo this from the history.`)) });
  if (r && await edit(`bucks/${b.id}/merge`, { into: +r.into }, 'Profiles merged.')) location.hash = '#/bucks/' + r.into;
}
async function split(b) {
  const boxes = b.sightings.map((s) => h('label', {}, h('input', { type: 'checkbox', value: s.encounter_id }), `${when(s.first_seen)}, ${s.camera}`, state(s.state)));
  const name = h('input', { name: 'nickname' });
  const r = await ask({ title: `Split sightings out of ${bname(b)}`, ok: 'Move to a new profile', body: h('div', { class: 'stack' }, h('p', { class: 'muted' }, 'Choose the sightings that belong to a different buck.'), h('div', { class: 'options' }, boxes), field('Nickname for the new profile (optional)', name)) });
  const ids = boxes.map((x) => x.querySelector('input')).filter((i) => i.checked).map((i) => +i.value);
  if (!r) return;
  const made = await edit(`bucks/${b.id}/split`, { encounters: ids, nickname: r.nickname }, 'New profile created.');
  if (made) location.hash = '#/bucks/' + made.id;
}

const clearest = (list) => list.filter((p) => p.asset).sort((x, y) => (y.focus?.quality ?? -50) - (x.focus?.quality ?? -50));

export function historyList(items) {
  if (!items.length) return h('p', { class: 'muted' }, 'No changes yet.');
  return h('div', { class: 'table-wrap' }, h('table', {}, h('tbody', {}, items.map((x) => h('tr', {}, h('td', { class: 'dim num', style: 'white-space:nowrap;width:1%' }, when(x.at)), h('td', {}, x.summary), h('td', { class: 'r' }, x.undone_by ? h('span', { class: 'dim' }, 'Undone') : h('button', { class: 'tight', onclick: async () => { if (await edit(`history/${x.id}/undo`, {})) { toast('Undone.'); reload(); } } }, 'Undo')))))));
}
