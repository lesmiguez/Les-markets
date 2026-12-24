// Buck inventory and the individual buck profile.
import { h, fill, api, edit, ask, toast, day, when, time, bname, state, tally, dot, field, select, range, plural, empty, mapSelect, opts, LEVEL } from './lib.js';
import { photo, openViewer, pane } from './photo.js';
import { app, reload } from './main.js';

export function buckCard(b) {
  return h('a', { class: 'buck', href: '#/bucks/' + b.id }, photo(b.hero), h('div', { class: 'in' },
    h('div', { class: 'idline' }, dot(b.color), h('span', { class: 'code' }, b.code), b.status !== 'active' && h('span', { class: 'tag' }, b.status)), h('h3', {}, bname(b)),
    h('div', { class: 'row' }, tally(b)),
    h('p', { class: 'small muted' }, lastSeen(b)), h('p', { class: 'small dim' }, `Confidence: ${LEVEL[b.confidence].toLowerCase()}`)));
}
const lastSeen = (b) => b.confirmed_last ? `Last confirmed ${when(b.confirmed_last)}` : b.probable_last ? `Last probable ${when(b.probable_last)}` : 'No sightings yet';

export async function inventory(root) {
  const all = await api('bucks');
  const view = { q: '', season: '', status: 'active', list: localStorage.bucksList === '1' };
  const out = h('div');
  const draw = () => {
    const q = view.q.toLowerCase();
    const shown = all.filter((b) => b.status === view.status && (!q || [b.code, b.nickname, ...b.cameras].join(' ').toLowerCase().includes(q)) && (!view.season || b.seasons.includes(+view.season)));
    fill(out, !shown.length ? empty(all.length ? 'No bucks match those filters.' : 'No bucks yet. Import photos, then identify a buck to start his profile.') : view.list
      ? h('div', { class: 'table-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, ['Buck', 'ID', 'Latest season', 'Confirmed', 'Probable', 'First seen', 'Last seen', 'Confidence'].map((t, i) => h('th', { class: i === 3 || i === 4 ? 'r' : '' }, t)))),
        h('tbody', {}, shown.map((b) => h('tr', { class: 'link', onclick: () => { location.hash = '#/bucks/' + b.id; } }, h('td', {}, h('a', { href: '#/bucks/' + b.id }, bname(b))), h('td', { class: 'code' }, b.code), h('td', {}, b.seasons[0] ? label(b.seasons[0]) : '—'),
          h('td', { class: 'r' }, b.confirmed), h('td', { class: 'r' }, b.probable), h('td', {}, day(first(b))), h('td', {}, day(last(b))), h('td', {}, LEVEL[b.confidence]))))))
      : h('div', { class: 'bucks' }, shown.map(buckCard)));
  };
  const toggle = (list) => h('button', { type: 'button', 'aria-pressed': view.list === list, onclick: (e) => { view.list = list; localStorage.bucksList = list ? '1' : '0'; [...e.target.parentElement.children].forEach((c) => c.setAttribute('aria-pressed', c === e.target)); draw(); } }, list ? 'List' : 'Grid');
  fill(root, h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'Bucks'), h('p', {}, `${plural(all.filter((b) => b.status === 'active').length, 'working profile')}. `, h('a', { href: '#/review/unassigned' }, `${plural(app.unassigned, 'unassigned sighting')}`), ' not counted as extra bucks.')),
    h('button', { class: 'primary', onclick: newBuck }, 'New profile')),
  h('div', { class: 'filters' }, h('input', { type: 'search', placeholder: 'Search name, ID or camera', 'aria-label': 'Search bucks', oninput: (e) => { view.q = e.target.value; draw(); } }),
    mapSelect(opts(app.seasons, 'All seasons'), '', (e) => { view.season = e.target.value; draw(); }, 'Season'),
    select('status', { active: 'Active', archived: 'Archived', merged: 'Merged records' }, 'active', (e) => { view.status = e.target.value; draw(); }), h('span', { class: 'grow' }), h('div', { class: 'seg' }, toggle(false), toggle(true))), out);
  draw();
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
  const b = await api('bucks/' + id);
  const live = b.status !== 'merged';
  const all = b.season_cards.flatMap((c) => c.photos);
  const open = (p) => openViewer(all.some((x) => x.id === p.id) ? all : [p], Math.max(0, all.findIndex((x) => x.id === p.id)), reload);
  const pct = (n) => plural(n, 'visit');
  fill(root,
    b.merged_target && h('div', { class: 'notice', style: 'margin-bottom:20px' }, h('p', {}, 'This record was merged into ', h('a', { href: '#/bucks/' + b.merged_target.id }, bname(b.merged_target)), '. It is kept for reference. To reverse it, use Undo in the history of that profile.')),
    h('section', { class: 'hero' }, photo(b.hero, b.hero?.asset && (() => open(b.hero)), 'large'), h('div', {},
      h('div', { class: 'idline' }, dot(b.color), h('span', { class: 'code' }, b.code), h('span', { class: 'tag' }, b.identity === 'confirmed' ? 'Identity confirmed' : 'Provisional identity')),
      h('h1', { style: 'margin-top:6px' }, bname(b)), h('p', { class: 'muted', style: 'margin-top:10px' }, b.traits || 'No distinctive features recorded yet.'), b.body_traits && h('p', { class: 'muted', style: 'margin-top:8px' }, b.body_traits),
      h('dl', { class: 'facts' }, h('div', {}, h('dt', {}, 'Confirmed'), h('dd', { class: 'big' }, pct(b.visits.confirmed))), h('div', {}, h('dt', {}, 'Probable'), h('dd', { class: 'big' }, pct(b.visits.probable))),
        h('div', {}, h('dt', {}, 'First seen'), h('dd', {}, seen(b, 'first'))), h('div', {}, h('dt', {}, 'Last seen'), h('dd', {}, seen(b, 'last'))),
        h('div', {}, h('dt', {}, 'Confidence'), h('dd', {}, LEVEL[b.confidence])), h('div', {}, h('dt', {}, 'Cameras'), h('dd', {}, b.cameras.join(', ') || '—'))),
      live && h('div', { class: 'row' }, h('button', { class: 'primary', onclick: () => editBuck(b, all) }, 'Edit profile'), h('button', { onclick: () => merge(b) }, 'Merge'), h('button', { onclick: () => split(b), disabled: b.sightings.length < 2 }, 'Split')),
      b.notes && h('p', { class: 'pre', style: 'margin-top:16px' }, b.notes))),

    h('section', { class: 'section' }, h('header', {}, h('h2', {}, 'Season by season'), h('button', { onclick: () => compare(b), disabled: all.filter((p) => p.asset).length < 2 }, 'Compare side by side'),
      h('p', {}, 'Antlers regrow every year. An empty season means no photos of him here, not that he was gone.')),
    b.season_cards.length ? h('div', { class: 'seasons', tabIndex: 0, 'aria-label': 'Seasons, scroll sideways' }, b.season_cards.map((c) => seasonCard(b, c, open, live))) : empty('No seasons yet. Tag him in a photo to begin.')),

    b.candidates.length ? h('section', { class: 'section' }, h('header', {}, h('h2', {}, 'Possible matches to review'), h('a', { href: '#/review/matches' }, 'Compare them')), h('ul', { class: 'reasons' }, b.candidates.map((c) => h('li', {}, h('a', { href: '#/encounters/' + c.encounter_id }, `${c.encounter.code}, ${when(c.encounter.start_ts)}`), `. ${cap(c.prior_state)}. ${c.rationale}`)))) : null,

    h('section', { class: 'section' }, h('header', {}, h('h2', {}, 'Sightings'), h('a', { href: `#/activity?buck=${b.id}` }, 'See his activity')), b.sightings.length ? h('div', { class: 'table-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, ['Date', 'Time', 'Camera', 'Identity', 'Confidence', 'Reasoning'].map((t) => h('th', {}, t)))),
      h('tbody', {}, [...b.sightings].reverse().map((s) => h('tr', { class: 'link', onclick: () => { location.hash = '#/encounters/' + s.encounter_id; } }, h('td', { style: 'white-space:nowrap' }, h('a', { href: '#/encounters/' + s.encounter_id }, day(s.first_seen))), h('td', { class: 'num', style: 'white-space:nowrap' }, time(s.first_seen), s.last_seen !== s.first_seen ? ` – ${time(s.last_seen)}` : ''),
        h('td', {}, s.camera), h('td', {}, state(s.state)), h('td', {}, s.prior_confidence === 'Anchor' && s.source !== 'human' ? 'Reference sighting' : LEVEL[s.confidence]), h('td', { class: 'muted' }, s.rationale || '—')))))) : empty('No sightings yet.')),

    (b.prior_match || b.prior_cross) && h('section', { class: 'section' }, h('header', {}, h('h2', {}, 'Notes from the first screening')), h('p', { class: 'muted' }, `Match strength: ${b.prior_match}`), h('p', { class: 'muted' }, b.prior_cross)),
    h('section', { class: 'section' }, h('header', {}, h('h2', {}, 'Change history')), historyList(b.history)));
}
const cap = (s) => s ? s[0].toUpperCase() + s.slice(1) : '';
const seen = (b, k) => { const c = b[`confirmed_${k}`], p = b[`probable_${k}`]; return c ? [day(c), p && p !== c && (k === 'first' ? p < c : p > c) ? h('span', { class: 'small dim' }, ` (probable ${day(p)})`) : ''] : p ? `${day(p)} (probable)` : '—'; };

function seasonCard(b, c, open, live) {
  const r = c.record, has = c.confirmed || c.probable;
  if (!has && !r) return h('article', { class: 'season gap' }, h('h3', {}, c.label), h('p', { class: 'small muted' }, 'No confirmed sightings in imported data'), h('p', { class: 'small dim' }, c.imported_photos ? `${plural(c.imported_photos, 'photo')} imported from this season` : 'No photos imported from this season'), live && h('button', { class: 'tight', onclick: () => editSeason(b, c) }, 'Add notes'));
  const ready = c.photos.filter((p) => p.asset), hero = c.photos.find((p) => p.id === b.hero_capture_id);
  const front = c.front || (hero?.asset ? hero : ready.find((p) => p.id !== c.side?.id)) || hero || c.photos[0];
  const side = c.side || ready.find((p) => p.id !== front?.id) || c.photos.find((p) => p.id !== front?.id);
  const slot = (p, name, set) => h('div', { class: 'slot' }, photo(p, p?.asset && (() => open(p))), h('span', { class: 'what' }, set ? name : p ? `${name}: not chosen yet` : name), p && h('div', { class: 'cap' }, h('span', {}, when(p.ts))));
  const row = (k, v) => [h('dt', {}, k), h('dd', {}, v || h('span', { class: 'dim' }, 'Not recorded'))];
  return h('article', { class: 'season has' }, h('div', { class: 'row' }, h('h3', { class: 'grow' }, c.label), live && h('button', { class: 'tight', onclick: () => editSeason(b, c) }, r ? 'Edit' : 'Record details')),
    h('div', { class: 'row' }, tally(c)),
    slot(front, 'Front', c.front), slot(side, 'Broadside', c.side),
    h('dl', { class: 'kv' }, row('Age', r?.age_low != null ? [`${range(r.age_low, r.age_high)} years`, h('span', { class: 'dim' }, r.age_basis === 'known' ? ' known' : ` estimated${r.age_confidence !== 'unrated' ? `, ${r.age_confidence} confidence` : ''}`), r.age_baseline ? h('span', { class: 'dim' }, ', baseline') : ''] : c.derived_age && [`${range(c.derived_age.low, c.derived_age.high)} years`, h('span', { class: 'dim' }, ` counted from your ${c.derived_age.from} estimate`)]),
      row('Points', points(r)), row('Score', r?.score_low != null && [`${range(r.score_low, r.score_high)}″`, h('span', { class: 'dim' }, r.score_type === 'measured' ? ' measured' : ' rough estimate'), h('div', { class: 'small muted' }, r.score_reason)]),
      row('Antlers', r?.antler_notes), row('Body', r?.body_notes), r?.notes && row('Notes', r.notes), r && r.confidence !== 'unrated' && row('Confidence', LEVEL[r.confidence])));
}
function points(r) {
  if (!r || (r.points_total == null && r.points_left == null && r.points_right == null)) return null;
  const sides = r.points_left != null || r.points_right != null ? `${r.points_left ?? '?'} left, ${r.points_right ?? '?'} right` : '';
  return [r.points_total != null ? `${r.points_total} total` : '', r.points_total != null && sides ? ` (${sides})` : sides, h('span', { class: 'dim' }, { visible_minimum: ' at least, as visible', estimated: ' estimated', counted: ' counted' }[r.points_certainty]), r.uncertain_side !== 'none' ? h('span', { class: 'dim' }, `, ${r.uncertain_side === 'both' ? 'both sides' : r.uncertain_side + ' side'} uncertain`) : ''];
}

async function editSeason(b, c) {
  const r = c.record || {}, n = (name, max, step = 1) => h('input', { type: 'number', name, min: 0, max, step, value: r[name] ?? '' });
  const pick = (name) => { const s = h('select', { name }, h('option', { value: '' }, 'Not chosen'), c.photos.map((p) => h('option', { value: p.id }, `${when(p.ts)}${p.batch_frame_id ? ` (#${p.batch_frame_id})` : ''}`))); s.value = r[name] ?? ''; const view = h('div'); const show = () => fill(view, photo(c.photos.find((p) => p.id === +s.value) || null)); s.addEventListener('change', show); show(); return h('div', { class: 'stack' }, field(name.startsWith('front') ? 'Best front view' : 'Best broadside view', s), view); };
  const v = await ask({ title: `${bname(b)}, ${c.label}`, wide: true, body: h('div', { class: 'stack', style: 'gap:24px' },
    h('div', { class: 'duo' }, pick('front_capture_id'), pick('side_capture_id')),
    h('fieldset', {}, h('legend', {}, 'Age'), h('div', { class: 'fields' }, field('Youngest (years)', n('age_low', 25, .5)), field('Oldest (years)', n('age_high', 25, .5)), field('Based on', select('age_basis', { estimated: 'Estimate from photos', known: 'Known age' }, r.age_basis)), field('Confidence', select('age_confidence', LEVEL, r.age_confidence))),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'age_baseline', checked: !!r.age_baseline }), 'Use this as his baseline age. Other confirmed seasons count forward or back from it.')),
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

async function compare(b) {
  const cards = b.season_cards.filter((c) => c.photos.some((p) => p.asset));
  const side = (start, view) => {
    const box = h('div');
    const draw = (season) => { const c = cards.find((x) => x.season === +season), list = c.photos.filter((p) => p.asset), want = c[view]?.id; fill(box, pane(null, list, want ? list.findIndex((p) => p.id === want) : cards.length === 1 && view === 'side' ? 1 : 0).el); };
    draw(start);
    return h('div', { class: 'stack' }, select('season', Object.fromEntries(cards.map((c) => [c.season, c.label])), String(start), (e) => draw(e.target.value)), box);
  };
  const d = h('dialog', { class: 'wide', onclose: () => d.remove() }, h('div', { class: 'in' }, h('div', { class: 'row' }, h('div', { class: 'grow' }, h('h2', {}, `Compare ${bname(b)}`), h('p', { class: 'small muted' }, 'Whole original photos. Scroll or pinch to zoom. Distance from the camera affects apparent size.')), h('button', { class: 'icon', onclick: () => d.close(), 'aria-label': 'Close' }, '✕')),
    h('div', { class: 'duo' }, side(cards[0].season, 'front'), side(cards[cards.length - 1].season, cards.length > 1 ? 'front' : 'side'))));
  document.body.append(d); d.showModal();
}

export function historyList(items) {
  if (!items.length) return h('p', { class: 'muted' }, 'No changes yet.');
  return h('div', { class: 'table-wrap' }, h('table', {}, h('tbody', {}, items.map((x) => h('tr', {}, h('td', { class: 'dim num', style: 'white-space:nowrap;width:1%' }, when(x.at)), h('td', {}, x.summary), h('td', { class: 'r' }, x.undone_by ? h('span', { class: 'dim' }, 'Undone') : h('button', { class: 'tight', onclick: async () => { if (await edit(`history/${x.id}/undo`, {})) { toast('Undone.'); reload(); } } }, 'Undo')))))));
}
