// Activity & Intelligence: the household's timeline and patterns drawn from it.
import { html, icon, clockTime, dayKey, dayLabel, toast } from '../ui.js';
import { state, now } from '../store.js';
import { api } from '../api.js';
import { can } from '../devices.js';
import { navigate } from '../router.js';
import { openRoutineEditor } from './automations.js';

const FILTERS = [['', 'All'], ['alert', 'Alerts'], ['access', 'Access'], ['camera', 'Cameras'], ['climate', 'Climate'], ['device', 'Devices'], ['command', 'Commands'], ['routine', 'Routines'], ['system', 'Household']];
let category = '', events = null, next = null, insights = null, loading = false, lastLoad = Date.now();

const rerender = () => window.dispatchEvent(new Event('hos:rerender'));

async function load(reset = true) {
  if (loading) return;
  loading = true;
  try {
    const q = new URLSearchParams({ limit: '60' });
    if (category) q.set('category', category);
    if (!reset && next) q.set('before', String(next));
    const r = await api(`/api/activity?${q}`);
    events = reset ? r.events : [...(events || []), ...r.events];
    next = r.next;
  } catch (err) { toast(err.message, { error: true }); events = events || []; }
  loading = false;
  rerender();
}
async function loadInsights() {
  try { insights = await api('/api/insights'); } catch { insights = { ready: false, daysOfHistory: 0, insights: [] }; }
  rerender();
}

export function mount() {
  category = new URLSearchParams(location.search).get('category') || '';
  events = null; next = null; insights = null;
  load();
  loadInsights();
}
/** Live updates refresh the newest page, at most every 15 seconds and only when unfiltered by paging. */
export function onUpdate() {
  if (!events || next && events.length > 60) return;
  if (Date.now() - lastLoad < 15000) return;
  lastLoad = Date.now();
  load();
}

function insightCard(i) {
  return html`<article class="card insight" data-key="${i.id}">
    <p class="insight-title">${i.title}</p><p class="small muted">${i.detail}</p><p class="insight-basis">${i.basis}</p>
    ${i.suggestion && can('routines.manage') ? html`<div><button class="btn sm ghost" data-action="suggest" data-id="${i.id}">${icon('sparkle', 16)} Create routine</button></div>` : ''}
  </article>`;
}

export function view() {
  if (!can('view.activity')) return html`<h1 class="title">Activity</h1><p class="lede">Your role in this household doesn’t include the activity history.</p>`;
  const tz = state.home?.household?.timezone;
  const groups = [];
  for (const e of events || []) {
    const k = dayKey(e.ts, tz);
    if (!groups.length || groups[groups.length - 1].k !== k) groups.push({ k, ts: e.ts, items: [] });
    groups[groups.length - 1].items.push(e);
  }
  return html`<header class="topbar hide-desktop"><a class="back" href="/" data-link>${icon('back', 18)} Home</a></header>
    <header class="rise"><h1 class="title">Activity</h1><p class="lede">Everything that happened at home, and who or what did it.</p></header>
    ${insights === null ? html`<div class="skeleton" style="height:96px"></div>` : insights.ready
      ? (insights.insights.length ? html`<section class="section"><div class="section-head"><h2>Patterns</h2><span class="small faint">From ${insights.daysOfHistory} days of history</span></div><div class="grid-auto">${insights.insights.map(insightCard)}</div></section>` : html`<p class="small faint">No clear patterns in the last two weeks yet.</p>`)
      : html`<div class="card outline" style="display:flex;gap:14px;align-items:center"><span class="glyph">${icon('sparkle', 18)}</span><p class="small muted">Patterns appear after 7 days of history. ${insights.daysOfHistory ? `${insights.daysOfHistory} day${insights.daysOfHistory === 1 ? '' : 's'} so far.` : ''}</p></div>`}
    <div class="seg" role="group" aria-label="Filter">${FILTERS.map(([v, l]) => html`<button aria-pressed="${v === category}" data-action="filter" data-category="${v}">${l}</button>`)}</div>
    <section class="timeline" aria-label="Timeline">
      ${events === null ? html`<div class="skeleton" style="height:240px"></div>` : !events.length ? html`<div class="empty"><span class="glyph">${icon('activity', 24)}</span><p>Nothing here yet.</p></div>` : groups.map((g) => html`<div data-key="${g.k}"><h2 class="day-head">${dayLabel(g.ts, tz, now())}</h2>${g.items.map((e) => html`<div class="event ${e.category}" data-key="${e.id}">
          <span class="ev-time">${clockTime(e.ts, tz)}</span><span class="ev-dot" aria-hidden="true"></span>
          <div><p class="ev-title">${e.title}</p><p class="ev-sub">${[e.detail, e.user && !String(e.detail || '').includes(e.user) ? `by ${e.user}` : null, e.source && e.source !== e.user && !String(e.detail || '').includes(e.source) ? e.source : null].filter(Boolean).join(' · ')}</p></div></div>`)}</div>`)}
    </section>
    ${next ? html`<button class="btn ghost block" data-action="more" ${loading ? 'disabled' : ''}>Show earlier</button>` : ''}`;
}

export const actions = {
  filter(el) {
    category = el.dataset.category;
    history.replaceState(null, '', category ? `/activity?category=${category}` : '/activity');
    events = null; rerender(); load();
  },
  more() { load(false); },
  suggest(el) {
    const i = insights?.insights.find((x) => x.id === el.dataset.id);
    if (i?.suggestion) openRoutineEditor({ name: i.suggestion.name, trigger: i.suggestion.trigger, actions: i.suggestion.actions, enabled: true, pinned: false }, () => navigate('/automations'));
  },
};
