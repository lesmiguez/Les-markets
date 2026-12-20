// Home OS app shell: session, routing, navigation and event delegation.
import { html, icon, render, installHold, closeSheet, sheetOpen, toast } from './ui.js';
import { api } from './api.js';
import { state, subscribe, loadHome, connectLive, disconnectLive } from './store.js';
import { globalActions, globalInputs, setNavigateHandler, navigate } from './router.js';
import { can } from './devices.js';
import * as auth from './views/auth.js';
import * as home from './views/home.js';
import * as security from './views/security.js';
import * as climate from './views/climate.js';
import * as lighting from './views/lighting.js';
import * as cameras from './views/cameras.js';
import * as activity from './views/activity.js';
import * as automations from './views/automations.js';
import * as settings from './views/settings.js';

const ROUTES = {
  '/': { view: home, title: 'Home', wide: true },
  '/security': { view: security, title: 'Security' },
  '/climate': { view: climate, title: 'Climate' },
  '/lighting': { view: lighting, title: 'Lighting', wide: true },
  '/cameras': { view: cameras, title: 'Cameras', wide: true, perm: 'view.cameras' },
  '/activity': { view: activity, title: 'Activity', perm: 'view.activity' },
  '/automations': { view: automations, title: 'Automations' },
  '/settings': { view: settings, title: 'Settings' },
};
const TABS = [['/', 'Home', 'home'], ['/security', 'Security', 'shield'], ['/climate', 'Climate', 'thermo'], ['/lighting', 'Lighting', 'bulb'], ['/cameras', 'Cameras', 'camera']];
const MORE = [['/activity', 'Activity', 'activity'], ['/automations', 'Automations', 'routine'], ['/settings', 'Settings', 'settings']];

const root = document.getElementById('app');
let route = null;
let authHandlers = null;

function routeFor(path) {
  if (path.startsWith('/settings')) return ROUTES['/settings'];
  return ROUTES[path] || ROUTES['/'];
}

function chrome(inner, r) {
  const path = location.pathname;
  const active = (p) => (p === '/' ? path === '/' : path.startsWith(p));
  const tabs = TABS.filter(([p]) => p !== '/cameras' || can('view.cameras'));
  const more = MORE.filter(([p]) => p !== '/activity' || can('view.activity'));
  const attn = state.home?.attention?.length || 0;
  return html`
    <nav class="rail" aria-label="Main">
      <a class="rail-brand" href="/" data-link><span class="mark">${icon('logo', 18)}</span>${state.home?.household?.name || 'Home OS'}</a>
      ${tabs.map(([p, l, i]) => html`<a href="${p}" data-link ${active(p) ? html`aria-current="page"` : ''}>${icon(i, 20)}<span style="flex:1">${l}</span>${p === '/' && attn ? html`<span class="chip ${state.home.attention.some((a) => a.severity === 'critical') ? 'alert' : 'attention'}">${attn}</span>` : ''}</a>`)}
      <div class="rail-sep"></div>
      ${more.map(([p, l, i]) => html`<a href="${p}" data-link ${active(p) ? html`aria-current="page"` : ''}>${icon(i, 20)}${l}</a>`)}
      <p class="rail-foot">${state.home?.demo ? 'Sample data · ' : ''}${state.session?.user?.name || ''}</p>
    </nav>
    <main class="main ${r.wide ? 'wide' : ''}" id="main" tabindex="-1">${inner}</main>
    <nav class="tabbar" aria-label="Main">${tabs.map(([p, l, i]) => html`<a class="tab" href="${p}" data-link ${active(p) ? html`aria-current="page"` : ''}>${icon(i, 22)}${l}</a>`)}</nav>
    ${!state.online ? html`<div class="offline-banner" role="status">You’re offline. Showing the last update.</div>` : ''}`;
}

function draw() {
  if (!state.session?.signedIn) {
    root.className = 'app';
    render(root, auth.view());
    return;
  }
  root.className = 'app signed-in';
  const r = routeFor(location.pathname);
  if (r.perm && !can(r.perm)) { navigate('/', { replace: true }); return; }
  let inner;
  if (!state.home && state.homeError) {
    inner = html`<div class="empty" style="padding-top:20vh"><span class="glyph">${icon('wifiOff', 24)}</span><p style="color:var(--text)">Can’t load your home.</p><p class="small">${state.homeError.message}</p><button class="btn" data-action="retry">Try again</button></div>`;
  } else inner = r.view.view();
  render(root, chrome(inner, r));
  document.title = `${r.title} · Home OS`;
}

function enterRoute() {
  const r = routeFor(location.pathname);
  if (route !== r) {
    route?.view.unmount?.();
    closeSheet(true);
    route = r;
    if (state.session?.signedIn) r.view.mount?.();
  }
  draw();
  if (state.session?.signedIn) document.getElementById('main')?.focus({ preventScroll: true });
}
setNavigateHandler(enterRoute);

subscribe(() => { draw(); route?.view.onUpdate?.(); });
window.addEventListener('hos:rerender', draw);
window.addEventListener('hos:signed-out', () => { if (state.session?.signedIn) location.assign('/'); });

// ---------- Event delegation ----------
function findHandler(name) {
  if (!state.session?.signedIn) return authHandlers?.actions[name];
  return route?.view.actions?.[name] || globalActions[name];
}
document.addEventListener('click', (e) => {
  const link = e.target.closest('a[data-link]');
  if (link && !e.metaKey && !e.ctrlKey && !e.shiftKey && link.origin === location.origin) {
    e.preventDefault();
    if (sheetOpen()) closeSheet(true);
    navigate(link.pathname + link.search);
    return;
  }
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled) return;
  const name = el.dataset.action;
  if (name === 'sheet-close') { closeSheet(); return; }
  if (name === 'retry') { loadHome(); return; }
  if (name === 'reload') { location.reload(); return; }
  const fn = findHandler(name);
  if (fn) { e.preventDefault(); Promise.resolve(fn(el, e)).catch((err) => toast(err.message || 'Something went wrong.', { error: true })); }
});
for (const type of ['input', 'change']) {
  document.addEventListener(type, (e) => {
    const el = e.target.closest?.('[data-input]');
    if (!el) return;
    const fn = route?.view.inputs?.[el.dataset.input] || globalInputs[el.dataset.input];
    if (!fn) return;
    // Text fields update the draft on every keystroke; selects and ranges act on change.
    if (type === 'input' && el.tagName === 'SELECT') return;
    if (type === 'change' && el.tagName === 'INPUT' && el.type !== 'range' && el.type !== 'time' && el.type !== 'number') return;
    fn(el, e);
  });
}
document.addEventListener('submit', (e) => {
  const form = e.target.closest('form[data-form]');
  if (!form) return;
  e.preventDefault();
  const name = form.dataset.form;
  const fn = state.session?.signedIn ? (route?.view.forms?.[name]) : authHandlers?.forms[name];
  fn?.(new FormData(form));
});
installHold((el, opts) => route?.view.onHold?.(el, opts));

// ---------- Boot ----------
async function signedIn() {
  state.session = await api('/api/session');
  if (!state.session.signedIn) return;
  route = null;
  enterRoute();
  await loadHome();
  connectLive();
}

async function boot() {
  auth.auth.mode = 'loading';
  draw();
  authHandlers = auth.makeHandlers(signedIn);
  try {
    state.session = await api('/api/session');
  } catch (err) {
    root.innerHTML = '';
    render(root, html`<div class="auth"><div class="brand"><span class="mark">${icon('logo', 20)}</span>Home OS</div><div><h1 class="title">Can’t reach Home OS.</h1><p class="lede">${err.message}</p></div><button class="btn primary lg" data-action="reload">Try again</button></div>`);
    return;
  }
  if (state.session.signedIn) {
    if (location.pathname === '/join') history.replaceState(null, '', '/');
    enterRoute();
    await loadHome();
    connectLive();
  } else {
    disconnectLive();
    await auth.decideMode().catch((e) => { auth.auth.error = e.message; auth.auth.mode = 'signin'; });
    draw();
  }
}
boot();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
