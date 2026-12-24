// Timeline and the single-encounter page.
import { h, fill, api, edit, ask, toast, day, weekday, time, when, span, bname, btag, state, dot, plural, empty, mapSelect, opts, field, LEVEL, STATE } from './lib.js';
import { photo, closeup, openViewer, pickBuck, tagPhotos, pane } from './photo.js';
import { historyList } from './bucks.js';
import { onLive } from './live.js';
import { app, reload } from './main.js';

const ORIGIN = { auto: 'Grouped automatically', prior_window: 'Review window', historical: 'Historical photos', human: 'Grouped by you', tagged: 'From your tags' };

export const datedCard = (e) => encCard(e, true);
export function encCard(e, dated) {
  const names = e.bucks.filter((b) => b.state !== 'rejected');
  return h('a', { class: 'enc', href: '#/encounters/' + e.id }, photo(e.cover), h('div', { class: 'body' }, h('div', { class: 't' }, dated === true ? `${day(e.start_ts)}, ` : '', span(e.start_ts, e.end_ts)),
    h('div', { class: 'row' }, state(e.state), names.map(btag)), h('p', { class: 'small dim' }, `${e.camera} · ${plural(e.frames, 'photo')} · ${e.origin === 'prior_window' ? `window ${e.code.slice(2)}` : e.code}`), e.notes && h('p', { class: 'small muted clamp' }, e.notes)));
}
export function byDay(items, card, key = (e) => e.start_ts) {
  const days = new Map();
  for (const e of items) { const d = key(e).slice(0, 10); days.set(d, [...(days.get(d) || []), e]); }
  return [...days].map(([d, list]) => h('section', { class: 'day' }, h('h2', {}, day(d, false), h('small', {}, `${weekday(d)}, ${d.slice(0, 4)}`)), h('div', { class: 'encs' }, list.map(card))));
}

export async function timeline(root) {
  const f = { camera: '', buck: '', season: '', state: '' }, out = h('div');
  let mode = 'encounters';
  const load = async (offset = 0) => {
    if (mode === 'bursts') {
      const groups = await api('bursts' + (f.camera ? '?camera=' + f.camera : ''));
      return fill(out, h('p', { class: 'muted', style: 'margin-bottom:14px' }, `Photos taken within ${app.settings.encounter_gap_minutes} minutes of each other that aren’t in an encounter yet. These are only suggestions: one group can hold several deer.`),
        groups.length ? byDay(groups, burst) : empty('Every photo is already in an encounter or marked as not a buck.'));
    }
    const r = await api('encounters?' + new URLSearchParams({ ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)), offset }));
    if (!offset) fill(out);
    else out.lastChild.remove();
    if (!r.total) return fill(out, empty('No encounters match those filters.'));
    out.append(...byDay(r.encounters, encCard));
    const next = offset + r.encounters.length;
    out.append(h('div', { class: 'row', style: 'padding-top:16px' }, h('span', { class: 'muted grow' }, `Showing ${next} of ${r.total}`), next < r.total && h('button', { onclick: () => load(next) }, 'Show more')));
  };
  const set = (k) => (e) => { f[k] = e.target.value; load(); };
  const extra = [mapSelect(new Map([['', 'All bucks'], ...app.bucks.map((b) => [String(b.id), bname(b)])]), '', set('buck'), 'Buck'), mapSelect(opts(app.seasons, 'All seasons'), '', set('season'), 'Season'),
    mapSelect(new Map([['', 'Any identity'], ...['confirmed', 'probable', 'unassigned', 'dismissed', 'merged'].map((s) => [s, STATE[s]])]), '', set('state'), 'Identity')];
  const tab = (m, t) => h('button', { type: 'button', 'aria-pressed': m === mode, onclick: (e) => { mode = m; [...e.target.parentElement.children].forEach((c) => c.setAttribute('aria-pressed', c === e.target)); extra.forEach((x) => { x.hidden = m === 'bursts'; }); load(); } }, t);
  fill(root, h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'Timeline'), h('p', {}, 'Encounters by day. The earlier screening’s review windows mark where to look, not how long a deer stayed.')), h('div', { class: 'seg' }, tab('encounters', 'Encounters'), tab('bursts', 'Not grouped yet'))),
    h('div', { class: 'filters' }, mapSelect(opts(app.cameras, 'All cameras'), '', set('camera'), 'Camera'), extra), out);
  await load();
  onLive(out, () => { if (scrollY < 200) return load(); });
}
function burst(g) {
  const open = async () => { const list = await Promise.all(g.ids.slice(0, 200).map((id) => ({ id }))); openViewer(list, 0, reload); };
  return h('div', { class: 'enc' }, photo(g.cover, open), h('div', { class: 'body' }, h('div', { class: 't' }, span(g.start_ts, g.end_ts)), h('p', { class: 'small dim' }, `${g.camera} · ${plural(g.ids.length, 'photo')}`),
    h('div', { class: 'row' }, h('button', { class: 'tight', onclick: open }, 'Look through'), h('button', { class: 'tight', onclick: async () => { const r = await edit('encounters', { captures: g.ids }, 'Encounter created.'); if (r) location.hash = '#/encounters/' + r.id; } }, 'Make encounter'))));
}

export async function encounter(root, id) {
  const e = await api('encounters/' + id), sel = new Set(), live = e.status === 'active';
  const refs = e.photos.filter((p) => p.is_reference || p.animals.length), evidence = refs.length ? refs : e.photos;
  const strip = h('div', { class: 'tiles', style: '--tile:170px' }), count = h('span', { class: 'muted' }), tagBtn = h('button', { disabled: true, onclick: async () => { if (await tagPhotos(e.photos.filter((p) => sel.has(p.id)))) reload(); } }, 'Tag selected'), splitBtn = h('button', { disabled: true, onclick: async () => { const r = await edit(`encounters/${id}/split`, { capture_id: [...sel][0] }, 'Encounter split.'); if (r) location.hash = '#/encounters/' + r.id; } }, 'Split from selected photo');
  const sync = () => { count.textContent = sel.size ? `${sel.size} selected` : ''; tagBtn.disabled = !sel.size; splitBtn.disabled = sel.size !== 1; };
  e.photos.forEach((p, i) => { const t = h('div', { class: 'tile' }, photo(p, () => openViewer(e.photos, i, reload)), live && h('label', { class: 'pick' }, h('input', { type: 'checkbox', 'aria-label': `Select ${when(p.ts)}`, onchange: (ev) => { ev.target.checked ? sel.add(p.id) : sel.delete(p.id); t.classList.toggle('sel', ev.target.checked); sync(); } })), p.is_reference ? h('span', { class: 'badge' }, 'Evidence') : null, h('div', { class: 'cap' }, h('span', { class: 'num' }, time(p.ts, true)), h('span', { class: 'row', style: 'gap:4px' }, p.animals.map((a) => dot(a.color))))); strip.append(t); });
  const setState = async (b, s) => { if (await edit(`encounters/${id}/buck`, { buck_id: b.buck_id, state: s }, s === 'confirmed' ? 'Sighting confirmed.' : s === 'rejected' ? 'Ruled out.' : 'Marked probable.')) reload(); };
  const assign = async () => { const r = await pickBuck({ title: 'Who was in this encounter?', photos: evidence.filter((p) => p.asset), unknown: false }); if (r && await edit(`encounters/${id}/buck`, r, 'Buck added to encounter.')) reload(); };
  const cands = e.candidates.bucks.filter((c) => c.reasons.length || c.against.length);
  fill(root, h('div', { class: 'head' }, h('div', {}, h('div', { class: 'idline' }, h('span', { class: 'code' }, e.code), h('span', {}, ORIGIN[e.origin] || ''), state(e.state)), h('h1', { style: 'margin-top:6px' }, `${day(e.start_ts)}, ${span(e.start_ts, e.end_ts)}`), h('p', {}, `${e.camera}. ${plural(e.photos.length, 'photo')}${e.origin === 'prior_window' ? ' in this window. Only the ones marked Evidence were linked to a buck.' : '.'}`)),
    live ? h('div', { class: 'row' }, h('button', { class: 'primary', onclick: assign }, 'Add a buck'), h('button', { onclick: () => adjust(e) }, 'Adjust'), h('button', { onclick: () => mergeEnc(e), disabled: !e.neighbours.length }, 'Merge'), h('button', { class: 'quiet', onclick: async () => { if (await edit(`encounters/${id}/dismiss`, { dismissed: true }, 'Encounter dismissed.')) reload(); } }, 'Not a buck'))
      : e.status === 'dismissed' ? h('button', { onclick: async () => { if (await edit(`encounters/${id}/dismiss`, { dismissed: false }, 'Encounter reopened.')) reload(); } }, 'Reopen') : h('a', { class: 'btn', href: '#/encounters/' + e.merged_into }, 'Open the merged encounter')),
  e.notes && h('p', { class: 'pre', style: 'max-width:80ch' }, e.notes),
  h('section', { class: 'section' }, h('header', {}, h('h2', {}, 'Bucks here')), e.bucks.length ? h('div', { class: 'table-wrap' }, h('table', {}, h('tbody', {}, e.bucks.map((b) => h('tr', {}, h('td', {}, h('a', { href: '#/bucks/' + b.buck_id }, btag(b))), h('td', {}, state(b.state)), h('td', { class: 'muted' }, b.source !== 'human' && e.prior_confidence ? `${e.prior_confidence} (first screening)` : LEVEL[b.confidence]), h('td', { class: 'muted' }, b.rationale),
    h('td', {}, live && h('div', { class: 'row' }, b.state !== 'confirmed' && h('button', { class: 'tight', onclick: () => setState(b, 'confirmed') }, 'Confirm'), b.state === 'confirmed' && h('button', { class: 'tight', onclick: () => setState(b, 'probable') }, 'Mark probable'), b.state !== 'rejected' && h('button', { class: 'tight quiet', onclick: () => setState(b, 'rejected') }, 'Rule out')))))))) : h('p', { class: 'muted' }, 'No buck identified. This is not counted as an extra individual.'),
    e.unidentified_tags ? h('p', { class: 'small muted', style: 'margin-top:8px' }, `${plural(e.unidentified_tags, 'unidentified buck tag')} in these photos.`) : null),
  e.deer.length ? h('section', { class: 'section' }, h('header', {}, h('h2', {}, e.deer.length > 1 ? `${e.deer.length} deer followed through this visit` : 'Deer followed through this visit'), h('p', {}, 'One card per animal, showing his clearest photo.')),
    h('div', { class: 'tiles', style: '--tile:230px' }, e.deer.map((d) => h('a', { class: 'deer', href: `#/review/bucks?id=${d.id}` }, closeup(d.best, 'deer'), h('div', { class: 'row small' }, d.buck_id ? btag(d) : h('span', { class: 'tag' }, d.status === 'unsure' ? 'Couldn’t tell' : d.tier === 'possible' ? 'Possible buck' : 'To identify'), h('span', { class: 'dim' }, plural(d.photos_n, 'photo'))))))) : null,
  h('section', { class: 'section' }, h('header', {}, h('h2', {}, 'Photos'), live && h('div', { class: 'row' }, count, tagBtn, splitBtn)), strip),
  live && !e.deer.length && (e.state === 'unassigned' || e.unidentified_tags > 0) && cands.length ? h('section', { class: 'section' }, h('header', {}, h('h2', {}, 'Who could this be?'), h('p', {}, 'Ordered by how useful each comparison is. You decide; nothing is matched automatically.')), cands.map((c) => candidate(e, evidence, c, setState))) : null,
  e.candidates.encounters.length ? h('section', { class: 'section' }, h('header', {}, h('h2', {}, 'Possibly the same deer as')), e.candidates.encounters.map((c) => h('p', {}, h('a', { href: '#/encounters/' + c.encounter.id }, `${c.encounter.code}, ${when(c.encounter.start_ts)}`), `. ${c.rationale} `, h('a', { href: '#/review/matches' }, 'Compare')))) : null,
  h('section', { class: 'section' }, h('header', {}, h('h2', {}, 'Change history')), historyList(e.history)));
}
function candidate(e, evidence, c, setState) {
  const box = h('div', { class: 'match' }), show = h('div');
  return add2(box, h('div', { class: 'row' }, h('div', { class: 'grow' }, h('div', { class: 'idline' }, btag(c), h('span', { class: 'code' }, c.code)), h('ul', { class: 'reasons', style: 'margin-top:8px' }, c.reasons.map((r) => h('li', {}, r)), c.against.map((r) => h('li', { class: 'no' }, `Against: ${r}`)))),
    h('button', { onclick: (ev) => { if (show.children.length) { fill(show); ev.target.textContent = 'Compare photos'; } else { ev.target.textContent = 'Hide photos'; const left = evidence.filter((p) => p.asset); fill(show, h('div', { class: 'duo' }, pane(h('b', {}, 'This encounter'), left.length ? left : evidence.slice(0, 1)).el, pane(h('b', {}, bname(c)), c.photos).el)); } } }, 'Compare photos'),
    h('button', { onclick: () => setState({ buck_id: c.buck_id }, 'probable') }, 'Probably him'), h('button', { class: 'quiet', onclick: () => setState({ buck_id: c.buck_id }, 'rejected') }, 'Not him')), show);
}
const add2 = (el, ...k) => { el.append(...k); return el; };

async function adjust(e) {
  const r = await ask({ title: `Adjust ${e.code}`, body: h('div', { class: 'stack' }, h('div', { class: 'fields' }, field('Start', h('input', { type: 'datetime-local', step: 1, name: 'start_ts', value: e.start_ts, required: true })), field('End', h('input', { type: 'datetime-local', step: 1, name: 'end_ts', value: e.end_ts, required: true }))), h('p', { class: 'small dim' }, 'Photos from this camera in the new range are included automatically.'), field('Notes', h('textarea', { name: 'notes', value: e.notes }))) });
  if (!r) return;
  const body = { notes: r.notes };
  if (new Date(r.start_ts) - new Date(e.start_ts) || new Date(r.end_ts) - new Date(e.end_ts)) Object.assign(body, { start_ts: r.start_ts, end_ts: r.end_ts });
  if (await edit('encounters/' + e.id, body, 'Encounter updated.', 'PATCH')) reload();
}
async function mergeEnc(e) {
  const r = await ask({ title: `Merge ${e.code} into a nearby encounter`, ok: 'Merge', body: h('div', { class: 'options' }, e.neighbours.map((n, i) => h('label', {}, h('input', { type: 'radio', name: 'into', value: n.id, checked: !i }), `${n.code}, ${day(n.start_ts)}, ${span(n.start_ts, n.end_ts)}`, state(n.state)))) });
  if (r && await edit(`encounters/${e.id}/merge`, { into: +r.into }, 'Encounters merged.')) location.hash = '#/encounters/' + r.into;
}
