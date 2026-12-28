// Which screen is showing, and keeping it current.
import { $, $$, el, fill, btn, sheetOpen, svg } from './ui.js';
import { load, onChange } from './data.js';
import { home, buck, fix, addTo, leaveAdd } from './bucks.js';
import { compare, forget } from './compare.js';
import { identify, check, asideList, unlikelyList, leave, working } from './identify.js';
import { overview, group, leaveGroup } from './groups.js';
import { library, addSheet, leavePhotos } from './photos.js';
import { grow } from './growth.js';
import { activity, visit, hideTip } from './activity.js';
import { settings } from './settings.js';
import { shutViewer, viewerOpen, sweep } from './photo.js';
import { onNews, poke, send } from './live.js';

const main = $('#main'), over = $('#over'), TABS = [['', 'My Bucks', 'bucks', ['', 'buck', 'grow', 'compare', 'fix', 'add', 'split', 'merge', 'check', 'confirm', 'unlikely']], ['identify', 'Identify', 'id', ['identify', 'group', 'aside']], ['activity', 'Activity', 'cal', ['activity', 'visit']], ['photos', 'Photos', 'photos', ['photos']]];
let shown = null, late = false;
export const go = (hash) => { if (location.hash === hash || (hash === '#/' && !location.hash)) draw(); else location.hash = hash; };
export function draw(keep) {
  const path = location.hash.replace(/^#\/?/, ''), [name = '', x, y] = path.split('/'), same = path === shown, top = scrollY, films = [...over.querySelectorAll('.film')].map((f) => f.scrollLeft), life = $('.grow')?.scrollLeft;
  if (!same) { sweep(true); if (name !== 'identify') leave(); if (name !== 'group') leaveGroup(); if (name !== 'add') leaveAdd(); if (!['compare', 'merge'].includes(name)) forget(); leavePhotos(); }
  shown = path; over.replaceChildren(); document.body.classList.toggle('busy', ['compare', 'merge', 'grow'].includes(name));
  $('#nav').replaceChildren(...TABS.map(([k, t, i, in_]) => el('a', { href: '#/' + k, 'aria-current': in_.includes(name) ? 'page' : null }, el('span', { icon: i, class: 'ni' }), t)));
  const root = el('div', { class: 'page' }), page = { '': () => home(root), buck: () => buck(root, x), grow: () => grow(over, x, y, { go, draw: () => draw(true) }), fix: () => fix(root, x, y), add: () => addTo(root, x), split: () => fix(root, x, null, true), check: () => check(root, x), confirm: () => check(root, null, true), compare: () => compare(over, x, y), merge: () => compare(over, x, y, true), identify: () => x ? identify(over, root, x) : overview(root), group: () => group(root, x), aside: () => asideList(root), unlikely: () => unlikelyList(root), activity: () => activity(root, x), visit: () => visit(root, x), photos: () => library(root), settings: () => settings(root) }[name];
  if (!page) return go('#/');
  hideTip(); const ready = page(), slow = ready instanceof Promise && ['activity', 'visit'].includes(name); Promise.resolve(ready).catch(failed);
  if (slow && same) return void ready.then(() => { if (shown === path) { main.replaceChildren(root); scrollTo(0, top); } }, () => {}); // keep the page in place until the new one is ready
  if (shown !== path) return; // the page sent the person somewhere else
  if (!same) for (const e of [root, ...over.children]) e.classList.add('enter'); // only on arriving somewhere, never on a refresh
  main.replaceChildren(root); sweep();
  if (same || keep) { [...over.querySelectorAll('.film')].forEach((f, i) => { f.scrollLeft = films[i] || 0; }); if (life && $('.grow')) $('.grow').scrollLeft = life; }
  scrollTo(0, keep || same ? top : 0);
  document.title = `${($('h1', over) || $('h1', root))?.textContent || 'Buck Tracker'} · Buck Tracker`;
  if (!same) main.focus({ preventScroll: true });
}
function failed(e) { console.error(e); fill(main, el('div', { class: 'done' }, el('h1', {}, 'That didn’t open'), el('p', { class: 'soft' }, e.message), btn('Try again', start, 'go'))); }
async function start() { try { await load(); draw(); poke(); } catch (e) { failed(e); } }

onChange(() => { if (!viewerOpen()) draw(true); });
// New photos arrived or sorting moved on. Never redraw under someone's hands; catch up when they finish.
const calm = () => !sheetOpen() && !viewerOpen() && !working() && !document.querySelector('.tile.pick,.zoomable:not([data-zoom="1.00"])[data-zoom]') && !['settings', 'compare', 'merge', 'grow'].includes(shown?.split('/')[0]) && !document.activeElement?.matches('input,select,textarea');
// A press that straddles a redraw is lost, so hold off while a button or finger is down, and don't redraw more than every few seconds.
let held = false, last = 0;
addEventListener('pointerdown', () => { held = true; }, true);
for (const t of ['pointerup', 'pointercancel']) addEventListener(t, () => setTimeout(() => { held = false; }), true); // after the click has landed
addEventListener('blur', () => { held = false; });
const free = () => !held && calm();
// One at a time: on a busy computer the whole catalogue can take longer to arrive than the wait between two tries.
let loading = false;
const catchUp = async () => {
  late = true; if (loading || !free() || Date.now() - last < 8000) return;
  loading = true; try { await load(); } finally { loading = false; }
  if (free()) { late = false; last = Date.now(); draw(true); } // someone may have started choosing while it loaded
};
onNews(catchUp);
setInterval(() => late && catchUp().catch(() => {}), 3000);

// Go there at once with what is already known. News that came in meanwhile follows by itself; waiting for it made presses look ignored.
addEventListener('hashchange', () => { $('.sheet')?.close(); shutViewer(); draw(); });
addEventListener('keydown', (e) => { if (e.key === 'Escape' && !sheetOpen() && !viewerOpen()) $('[aria-label^="Back"],[aria-label="Close"]', over)?.click(); });
// Identify by keyboard: 1-4 choose a buck, then Y, P or N. B new buck, U not sure, X not a buck, S skip.
addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || sheetOpen() || viewerOpen() || e.target.matches('input,select,textarea')) return;
  const k = e.key.toLowerCase(), b = /^[1-9]$/.test(k) ? $$('.who .c', over)[k - 1] : /^[ypnbuxs]$/.test(k) ? $(`[data-k="${k}"]`, over) : null;
  if (b && !document.body.classList.contains('saving')) { e.preventDefault(); b.click(); }
});
let wide = innerWidth <= 760;
addEventListener('resize', () => { const p = innerWidth <= 760; if (p !== wide) { wide = p; if (!sheetOpen() && !viewerOpen()) draw(true); } });
const files = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
addEventListener('dragover', (e) => { if (files(e)) { e.preventDefault(); document.body.classList.add('dropping'); } });
addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('dropping'); });
addEventListener('drop', (e) => { if (files(e)) { e.preventDefault(); document.body.classList.remove('dropping'); send(e.dataTransfer.files); addSheet(); } });
$('#gear').innerHTML = svg('gear'); $('#add').insertAdjacentHTML('afterbegin', svg('plus')); $('#add').onclick = addSheet;
start();
