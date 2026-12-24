// Navigation, shared state and the overview page.
import { h, fill, api, when, day, plural, empty, setUndoHandler } from './lib.js';
import { inventory, profile, season, compare } from './bucks.js';
import { timeline, encounter, datedCard } from './encounters.js';
import { review, leaveReview } from './review.js';
import { leaveIdentify } from './identify.js';
import { scanPanel, queuePanel, onLive } from './live.js';
import { imports, activity, settings, archiveNotice, coverageGrid, hideTip } from './manage.js';

export let app = {};
const main = document.getElementById('main'), nav = document.getElementById('nav');
const NAV = [['', 'Bucks'], ['timeline', 'Timeline'], ['activity', 'Activity'], ['review', 'Review'], ['import', 'Import'], ['overview', 'Overview'], ['settings', 'Settings']];

export async function refreshState() { app = await api('state'); drawNav(); }
function drawNav() {
  const here = page(), at = here === 'encounters' ? 'timeline' : here === 'bucks' ? '' : here;
  const todo = app.sightings.identify + app.proposals + app.versions;
  fill(nav, h('a', { class: 'brand', href: '#/' }, h('img', { src: '/static/icon.svg', alt: '' }), 'Buck Tracker'), NAV.map(([k, t]) => h('a', { class: 'item', href: '#/' + k, 'aria-current': k === at ? 'page' : null }, t, k === 'review' && todo ? h('span', { class: 'count', 'aria-label': `${todo} waiting` }, todo.toLocaleString()) : null)), mini);
}
let mini = '';

async function overview(root) {
  const o = await api('overview'), stale = !o.last_backup || (Date.now() - new Date(o.last_backup.at)) / 864e5 > 14;
  const n = app.sightings, todo = [[n.identify, 'buck sighting', 'bucks', 'to identify'], [n.check, 'unlikely deer', 'check', 'to quick-check'], [app.proposals, 'possible match', 'matches', 'to compare'], [app.versions, 'pair', 'versions', 'that may be the same photo'], [app.queues.tray_unsorted && app.queues.new, 'new photo', 'photos?queue=new', 'to look through']].filter(([n]) => n);
  fill(root, h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'Overview'), h('p', {}, `${plural(o.bucks.length, 'working buck profile')} from ${plural(o.photos, 'imported photo')}.`)), h('a', { class: 'btn', href: '#/import' }, 'Import photos')),
    app.seed_problems?.length ? h('div', { class: 'notice warn', style: 'margin-bottom:16px' }, h('p', {}, `Some starter files need attention: ${app.seed_problems.join('; ')}`)) : null, archiveNotice(), h('div', { class: 'stack', style: 'margin-top:16px' }, queuePanel(), scanPanel()),
    h('div', { class: 'two section' }, h('section', { class: 'stack' }, h('h2', {}, 'Waiting for you'), todo.length ? h('table', {}, h('tbody', {}, todo.map(([n, w, to, rest]) => h('tr', { class: 'link', onclick: () => { location.hash = '#/review/' + to; } }, h('td', {}, h('a', { href: '#/review/' + to }, plural(n, w, w.endsWith('match') ? w + 'es' : w.endsWith('deer') ? w : null)), ` ${rest}`))))) : h('p', { class: 'muted' }, 'All caught up.'),
      o.photos ? h('p', { class: stale ? '' : 'muted' }, o.last_backup ? `Last backup ${day(o.last_backup.at)}. ` : 'You haven’t made a backup yet. ', h('a', { href: '#/settings' }, stale ? 'Back up now' : 'Backups')) : null),
    h('section', { class: 'stack' }, h('h2', {}, 'Photos imported by month'), coverageGrid(o.coverage))),
    h('section', { class: 'section' }, h('header', {}, h('h2', {}, 'Latest encounters'), h('a', { href: '#/timeline' }, 'Full timeline')), h('div', { class: 'encs' }, o.recent.map(datedCard))));
  onLive(root, () => { if (page() === 'overview') return route(true); });
}
const page = () => location.hash.replace(/^#\/?/, '').split(/[/?]/)[0];

let token = 0;
async function route(keepScroll) {
  const mine = ++token, [path, qs] = location.hash.replace(/^#\/?/, '').split('?'), [name = '', arg, sub, x, y2] = path.split('/'), query = Object.fromEntries(new URLSearchParams(qs)), y = scrollY;
  leaveReview(); leaveIdentify(); hideTip();
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  try {
    await refreshState();
    if (mine !== token) return;
    const root = h('div');
    if (!name || name === 'bucks') await (!arg ? inventory(root) : sub === 'seasons' && x ? season(root, arg, x) : sub === 'compare' || sub === 'seasons' ? compare(root, arg, x, y2) : profile(root, arg));
    else if (name === 'overview') await overview(root);
    else if (name === 'encounters' && arg) await encounter(root, arg);
    else if (name === 'timeline') await timeline(root);
    else if (name === 'review') { fill(main, root); await review(root, arg, query); }
    else if (name === 'activity') await activity(root, query);
    else if (name === 'import') await imports(root);
    else if (name === 'settings') await settings(root);
    else fill(root, empty('That page doesn’t exist.', h('a', { class: 'btn', href: '#/' }, 'Go to Bucks')));
    if (mine !== token) return;
    if (!root.isConnected) fill(main, root);
    document.title = `${root.querySelector('h1')?.textContent || 'Buck Tracker'} · Buck Tracker`;
    scrollTo(0, keepScroll ? y : 0);
    if (!keepScroll) main.focus({ preventScroll: true });
  } catch (e) { if (mine === token) fill(main, empty(e.message, h('button', { class: 'primary', onclick: () => route() }, 'Try again'))); }
}
export const reload = () => route(true);
setUndoHandler(reload);
mini = scanPanel(true);
addEventListener('hashchange', () => route());
route();
