// Review inbox: fast photo labelling, match decisions and same-photo checks.
import { h, fill, api, edit, toast, when, time, plural, empty, mapSelect, opts, dot, bname, btag, state, LABEL } from './lib.js';
import { photo, openViewer, tagPhotos, pane, views } from './photo.js';
import { encCard, byDay } from './encounters.js';
import { identify, check, downloads, learning } from './identify.js';
import { onLive } from './live.js';
import { app, reload, refreshState } from './main.js';

const QUEUES = { tray_buck: 'Buck', tray_possible: 'Possible buck', tray_deer: 'No buck seen', tray_other: 'Other animals', tray_empty: 'Nothing seen', tray_unsorted: 'Not sorted yet', new: 'Never screened', prior: 'Screened before, no label', evidence: 'Evidence to check', buck: 'Labelled buck', unidentified: 'Unidentified bucks', unclear: 'Unclear', damaged: 'Damaged files', undated: 'No date', all: 'All photos' };
let teardown = null;

export async function review(root, tab, query = {}) {
  teardown?.();
  let q = app.queues, n = app.sightings;
  const sorted = q.tray_buck + q.tray_possible + q.tray_deer + q.tray_other + q.tray_empty > 0;
  tab ||= n.identify || sorted ? 'bucks' : 'photos';
  if (tab === 'bucks' && query.status === 'unsure') tab = 'unsure';
  const tabs = () => ({ bucks: ['Identify bucks', n.identify], ...(n.unsure || tab === 'unsure' ? { unsure: ['Couldn’t tell', n.unsure] } : {}), check: ['Quick check', n.check], matches: ['Possible matches', app.proposals], versions: ['Same photo?', app.versions], downloads: ['Get full resolution'], photos: ['All photos'], ...(sorted ? {} : { unassigned: ['Unassigned', app.unassigned] }) });
  const chips = h('div', { class: 'chips' }), count = () => { n = app.sightings; const x = chips.scrollLeft; fill(chips, Object.entries(tabs()).map(([k, [t, c]]) => h('button', { 'aria-pressed': k === tab, onclick: () => { location.hash = '#/review/' + k; } }, t, c ? h('span', { class: 'count' }, c.toLocaleString()) : null))); chips.scrollLeft = x; };
  count(); onLive(chips, count);
  const body = h('div');
  fill(root, h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'Review'), h('p', {}, 'Nothing is deleted or named without you.')), chips), body);
  chips.querySelector('[aria-pressed=true]')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  if (tab === 'bucks' || tab === 'unsure') return identify(body, { ...query, status: tab === 'unsure' ? 'unsure' : 'open', count });
  if (tab === 'check') return check(body);
  if (tab === 'downloads') return downloads(body);
  if (tab === 'learning') return learning(body);
  if (tab === 'photos') return grid(body, query.queue || (sorted ? 'tray_buck' : ['new', 'evidence', 'prior'].find((k) => q[k])) || 'all');
  const m = await api('matches');
  if (tab === 'matches') fill(body, m.proposals.length ? m.proposals.map((p) => p.pairs ? change(p) : proposal(p)) : empty('No possible matches waiting.'));
  else if (tab === 'versions') fill(body, h('p', { class: 'muted' }, 'These files came from the same camera within a second of each other. Linking them counts the photo once and keeps both files.'), m.versions.length ? m.versions.map(version) : empty(app.seed.present < app.seed.expected ? 'Nothing to compare yet. Checks appear here once the matching photos are imported.' : 'No pairs waiting.'));
  else fill(body, m.unassigned.length ? byDay(m.unassigned, encCard) : empty('Every encounter has a buck or has been dismissed.'));
}

/** A proposed change of identity, with the same pose from both profiles beside the photo in question. */
function change(p) {
  const act = async (accept) => { if (await edit('proposals/' + p.id, { accept }, accept ? `Moved to ${bname(p.buck)} as probable.` : 'Left as it was.')) reload(); };
  const rows = h('div', { class: 'stack' }), panes = [];
  const head = (t, b) => h('div', { class: 'idline small' }, t, b && btag(b));
  p.pairs.forEach((set, i) => { const trio = [[i ? null : head('In question'), set[0]], [i ? null : head('Proposed:', p.buck), set[1]], [i ? null : head('Now:', p.from_buck), set[2]]].map(([t, x]) => { const v = pane(t, [x], 0, { view: 'head', small: true }); panes.push(v); return v.el; }); rows.append(h('div', { class: 'trio' }, trio)); });
  return h('article', { class: 'match' }, h('div', { class: 'row' }, h('div', { class: 'grow' }, h('h2', {}, p.prior_state), h('p', { class: 'muted', style: 'max-width:80ch' }, p.rationale)), h('button', { class: 'primary', onclick: () => act(true) }, `Move to ${bname(p.buck)}`), h('button', { onclick: () => act(false) }, `Keep in ${bname(p.from_buck)}`)),
    h('div', { class: 'row' }, views('head', (m) => panes.forEach((v) => v.view(m))), h('span', { class: 'small dim' }, 'Your original photographs. Only the zoom changes.')), rows);
}

async function grid(root, queue) {
  const f = { queue, sort: 'time' }, tiles = h('div', { class: 'tiles' }), more = h('div', { style: 'height:1px' }), total = h('span', { class: 'muted' });
  onLive(tiles, () => { [...chips.children].forEach((c) => { c.querySelector('.count').textContent = (app.queues[c.dataset.q] || 0).toLocaleString(); }); });
  let items = [], sel = new Set(), focus = 0, count = 0, loading = false, stamp = 0, anchor = 0;
  const chips = h('div', { class: 'chips' }, Object.entries(QUEUES).filter(([k]) => !(k === 'prior' || k === 'evidence' || k === 'new') || !app.queues.tray_buck).filter(([k]) => app.queues[k] || k === queue || k === 'all').map(([k, t]) => h('button', { 'aria-pressed': k === queue, 'data-q': k, onclick: () => { f.queue = k; [...chips.children].forEach((c) => c.setAttribute('aria-pressed', c.dataset.q === k)); start(); } }, t, h('span', { class: 'count' }, (app.queues[k] || 0).toLocaleString()))));
  const selected = h('span', { class: 'num' }), clear = h('button', { class: 'tight quiet', onclick: () => { sel.clear(); paint(); } }, 'Clear');
  const targets = () => sel.size ? items.filter((p) => sel.has(p.id)) : items[focus] ? [items[focus]] : [];
  const paint = () => {
    [...tiles.children].forEach((t, i) => { const p = items[i]; t.classList.toggle('sel', sel.has(p.id)); t.classList.toggle('focus', i === focus); t.classList.toggle('done', !!p.triage && f.queue !== 'buck' && f.queue !== 'all'); t.querySelector('.pick input').checked = sel.has(p.id); t.querySelector('.badge').textContent = badge(p); t.querySelector('.badge').hidden = !badge(p); });
    selected.textContent = sel.size ? `${sel.size} selected` : items.length ? 'Outlined photo' : ''; clear.hidden = !sel.size;
    total.textContent = `${plural(count, 'photo')}`;
  };
  const badge = (p) => p.triage ? LABEL[p.triage] : p.asset?.decode_status !== 'ok' ? 'Damaged' : f.sort === 'quiet' && p.scene_change != null && p.scene_change < 0.35 ? 'Little changed' : '';
  const move = (n, extend) => { const to = Math.max(0, Math.min(items.length - 1, focus + n)); focus = to; if (extend) { sel = new Set(items.slice(Math.min(anchor, to), Math.max(anchor, to) + 1).map((p) => p.id)); } else anchor = to; paint(); tiles.children[to]?.scrollIntoView({ block: 'nearest' }); if (to > items.length - 30) load(); };
  const pick = (i, on, shift) => { if (shift) items.slice(Math.min(anchor, i), Math.max(anchor, i) + 1).forEach((p) => sel.add(p.id)); else { on ? sel.add(items[i].id) : sel.delete(items[i].id); anchor = i; } focus = i; paint(); };
  const label = async (k) => {
    const t = targets(); if (!t.length) return;
    if (!await edit('photos/label', { ids: t.map((p) => p.id), label: k }, `${plural(t.length, 'photo')} marked ${LABEL[k].toLowerCase()}.`)) return;
    t.forEach((p) => { p.triage = k; });
    const end = Math.max(...t.map((p) => items.indexOf(p))); sel.clear(); focus = Math.min(items.length - 1, end + 1); anchor = focus; paint(); tiles.children[focus]?.scrollIntoView({ block: 'nearest' }); refreshState();
    if (focus > items.length - 30) load();
  };
  const tag = async () => { const t = targets(); if (t.length && await tagPhotos(t)) { t.forEach((p) => { p.triage = 'buck'; }); sel.clear(); paint(); refreshState(); } };
  const view = (i) => { focus = anchor = i; paint(); openViewer(items, i, Object.assign(() => { items.forEach((p, j) => { if (p.triage && tiles.children[j]) tiles.children[j].classList.add('done'); }); paint(); refreshState(); }, { more: load })); };
  async function load() {
    if (loading || (items.length && items.length >= count)) return;
    loading = true; const mine = stamp;
    try {
      // Labelled photos leave their queue on the server, so the offset counts only those still in it.
      const inQueue = ['new', 'prior', 'evidence'].includes(f.queue) ? items.filter((p) => !p.triage).length : items.length;
      const r = await api('photos?' + new URLSearchParams({ ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)), offset: inQueue }));
      if (mine !== stamp) return;
      const known = new Set(items.map((p) => p.id)), fresh = r.photos.filter((p) => !known.has(p.id));
      count = r.total + (items.length - inQueue);
      for (const p of fresh) { const i = items.push(p) - 1; tiles.append(h('div', { class: 'tile' }, photo(p, () => view(i)), h('label', { class: 'pick', onclick: (e) => { if (e.shiftKey) { e.preventDefault(); pick(i, true, true); } } }, h('input', { type: 'checkbox', tabIndex: -1, 'aria-label': `Select ${when(p.ts)}`, onchange: (e) => pick(i, e.target.checked) })), h('span', { class: 'badge', hidden: true }), h('div', { class: 'cap' }, h('span', { class: 'num' }, p.ts ? when(p.ts) : p.name), h('span', { class: 'row', style: 'gap:4px' }, p.animals.map((a) => dot(a.color)))))); }
      if (!fresh.length && items.length < count) count = items.length;
      if (!items.length) tiles.replaceWith(none); else if (none.isConnected) none.replaceWith(tiles);
      paint();
    } catch (e) { toast(e.message, { bad: true }); } finally { if (mine === stamp) { loading = false; if (items.length < count && more.isConnected && more.getBoundingClientRect().top < innerHeight + 900) requestAnimationFrame(load); } }
  }
  const none = empty('Nothing waiting in this list.');
  const start = () => { stamp++; loading = false; items = []; sel.clear(); focus = anchor = count = 0; fill(tiles); if (none.isConnected) none.replaceWith(tiles); load(); };
  const set = (k) => (e) => { f[k] = e.target.value; start(); };
  const keys = (e) => {
    if (document.querySelector('dialog[open]') || e.target.matches('input:not([type=checkbox]),select,textarea') || e.ctrlKey && e.key !== 'a' || e.altKey || e.metaKey) return;
    if (!items.length) return;
    const cols = getComputedStyle(tiles).gridTemplateColumns.split(' ').length, k = e.key;
    if (k === 'ArrowRight') move(1, e.shiftKey); else if (k === 'ArrowLeft') move(-1, e.shiftKey); else if (k === 'ArrowDown') move(cols, e.shiftKey); else if (k === 'ArrowUp') move(-cols, e.shiftKey);
    else if (k === 's' || k === 'S') move(1); else if (k >= '1' && k <= '5') label(Object.keys(LABEL)[k - 1]); else if (k === 'b' || k === 'B') tag();
    else if (k === 'Enter' && !e.target.closest('button,a')) view(focus); else if (k === ' ' && !e.target.closest('button:not(.photo),a')) pick(focus, !sel.has(items[focus].id)); else if (k === 'Escape') { sel.clear(); paint(); } else if (e.ctrlKey && k === 'a') { items.forEach((p) => sel.add(p.id)); paint(); } else return;
    e.preventDefault();
  };
  document.addEventListener('keydown', keys);
  const seen = new IntersectionObserver((x) => x[0].isIntersecting && load(), { rootMargin: '900px' });
  teardown = () => { document.removeEventListener('keydown', keys); seen.disconnect(); stamp++; teardown = null; };
  fill(root, chips, h('div', { class: 'filters' }, mapSelect(opts(app.cameras, 'All cameras'), '', set('camera'), 'Camera'), mapSelect(new Map([['', 'Any light'], ['colour', 'Daylight colour'], ['infrared', 'Infrared']]), '', set('light'), 'Light'),
    mapSelect(new Map([['time', 'Oldest first'], ['newest', 'Newest first'], ['active', 'Most changed first'], ['quiet', 'Least changed first (often empty)']]), 'time', set('sort'), 'Order'), total),
  tiles, more, h('div', { class: 'actionbar' }, selected, clear, h('span', { class: 'grow' }), Object.entries(LABEL).map(([k, t], i) => h('button', { onclick: () => label(k) }, t, h('kbd', {}, i + 1))), h('button', { onclick: () => move(1) }, 'Skip', h('kbd', {}, 'S')), h('button', { class: 'primary', onclick: tag }, 'Identify buck', h('kbd', {}, 'B'))),
  h('p', { class: 'small dim', style: 'margin-top:10px' }, 'Arrow keys move, Space selects, Shift extends the selection, Enter opens. “Most changed” compares each photo with its neighbours; it is a sorting hint and can miss a still deer.'));
  await load(); seen.observe(more);
}
export const leaveReview = () => teardown?.();

const encPane = async (title, e) => { const d = await api('encounters/' + e.id), ev = d.photos.filter((p) => p.animals.length), list = (ev.length ? ev : d.photos).filter((p) => p.asset); return pane(title, list.length ? list : d.photos.slice(0, 1)).el; };
function proposal(p) {
  const duo = h('div', { class: 'duo' }, h('p', { class: 'muted' }, 'Loading photos…'));
  const act = async (accept) => { if (await edit('proposals/' + p.id, { accept }, accept ? 'Recorded as a probable match.' : 'Kept separate.')) reload(); };
  const link = (e) => h('a', { href: '#/encounters/' + e.id }, `${e.code}, ${when(e.start_ts)}`);
  (async () => {
    const right = p.other ? await encPane(link(p.other), p.other) : pane(h('div', { class: 'idline' }, h('a', { href: '#/bucks/' + p.buck.id }, btag(p.buck)), h('span', { class: 'code' }, p.buck.code)), await buckPhotos(p.buck)).el;
    fill(duo, await encPane(link(p.encounter), p.encounter), right);
  })().catch((e) => toast(e.message, { bad: true }));
  return h('article', { class: 'match' }, h('div', { class: 'row' }, h('div', { class: 'grow' }, h('h2', {}, p.prior_state ? p.prior_state[0].toUpperCase() + p.prior_state.slice(1) : 'Possible match'), h('p', { class: 'muted' }, p.rationale)),
    h('button', { class: 'primary', onclick: () => act(true) }, 'Probably the same'), h('button', { onclick: () => act(false) }, 'Not the same')), duo,
  p.other && !p.encounter.bucks.length && !p.other.bucks.length ? h('p', { class: 'small dim' }, 'Accepting creates one new provisional profile holding both encounters.') : null);
}
async function buckPhotos(b) { const { photos } = await api(`photos?buck=${b.id}&limit=40`); return photos.length ? photos : [b.hero]; }
function version(v) {
  const act = async (accept) => { if (await edit('versions/' + v.id, { accept }, accept ? 'Linked as one photo.' : 'Kept as two photos.')) reload(); };
  return h('article', { class: 'match' }, h('div', { class: 'row' }, h('div', { class: 'grow' }, h('p', {}, v.rationale), v.scene && h('p', { class: 'muted' }, v.scene)), h('button', { class: 'primary', onclick: () => act(true) }, 'Same photo'), h('button', { onclick: () => act(false) }, 'Different photos')), h('div', { class: 'duo' }, pane(null, [v.a]).el, pane(null, [v.b]).el));
}
