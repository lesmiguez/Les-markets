// Rendering helpers, icons, formatting, sheets, toasts and hold-to-confirm.

const RAW = Symbol('raw');
export const raw = (s) => ({ [RAW]: String(s) });
const escape = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const part = (v) => (v == null || v === false || v === true ? '' : Array.isArray(v) ? v.map(part).join('') : v[RAW] !== undefined ? v[RAW] : escape(v));

/** Template tag: interpolated values are escaped unless wrapped with raw() or produced by html``. */
export function html(strings, ...values) {
  let out = '';
  strings.forEach((s, i) => {
    if (i >= values.length) { out += s; return; }
    const v = values[i];
    // Inside an attribute value (aria-checked="${on}") booleans mean "true"/"false"; elsewhere they render nothing.
    out += s + (typeof v === 'boolean' && s.endsWith('="') ? String(v) : part(v));
  });
  return raw(out);
}
export const toString = (v) => part(v);

// ---------- Icons (24px grid, 1.6 stroke) ----------
const P = {
  home: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/>',
  shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8.2-8 9-4.6-.8-8-4.5-8-9V6z"/>',
  shieldCheck: '<path d="M12 3l8 3v6c0 4.5-3.4 8.2-8 9-4.6-.8-8-4.5-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
  shieldAlert: '<path d="M12 3l8 3v6c0 4.5-3.4 8.2-8 9-4.6-.8-8-4.5-8-9V6z"/><path d="M12 8v5M12 16.5v.01"/>',
  thermo: '<path d="M14 14.8V5a2 2 0 0 0-4 0v9.8a4 4 0 1 0 4 0z"/>',
  bulb: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.8.8 1 1.5 1 2.5h6c0-1 .2-1.7 1-2.5A6 6 0 0 0 12 3z"/>',
  camera: '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="M16 10l5-3v10l-5-3"/>',
  doorbell: '<rect x="7" y="2.5" width="10" height="19" rx="5"/><circle cx="12" cy="14" r="2.4"/><path d="M12 7v.01"/>',
  activity: '<path d="M3 12h4l3-7 4 14 3-7h4"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  unlock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-2"/>',
  garage: '<path d="M3 21V9l9-5 9 5v12"/><path d="M7 21v-8h10v8M7 16h10"/>',
  window: '<rect x="5" y="3" width="14" height="18" rx="1"/><path d="M12 3v18M5 12h14"/>',
  door: '<path d="M6 21V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17M4 21h16"/><path d="M14 12v.01"/>',
  motion: '<circle cx="13" cy="4.5" r="1.8"/><path d="M9 21l2.5-6 2.5 2.5V21M7 12l3-4h4l2 3 3 1M10.5 8L9 13"/>',
  drop: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>',
  flame: '<path d="M12 21a6 6 0 0 0 6-6c0-4-3-6-4-10-1.5 2-2 3.5-2 5-1.5-1-2-2.5-2-4C7 8.5 6 11.5 6 15a6 6 0 0 0 6 6z"/>',
  cloud: '<path d="M7 18h10a4 4 0 0 0 .5-8 6 6 0 0 0-11.5 1.5A3.3 3.3 0 0 0 7 18z"/>',
  plug: '<path d="M9 2v5M15 2v5M6 7h12v4a6 6 0 0 1-12 0zM12 17v5"/>',
  sensor: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l2.5 2"/>',
  power: '<path d="M12 3v8M6.3 6.3a8 8 0 1 0 11.4 0"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  chevron: '<path d="M9 6l6 6-6 6"/>',
  back: '<path d="M15 6l-6 6 6 6"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/>',
  sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/>',
  play: '<path d="M7 5l12 7-12 7z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M16 7l3 3"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6.5 6.5 0 0 1 3.5 6"/>',
  battery: '<rect x="3" y="7" width="16" height="10" rx="2"/><path d="M22 11v2M6 10v4"/>',
  wifiOff: '<path d="M3 3l18 18M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 5-2.8M14 10.3A10 10 0 0 1 19 13M2 9.5a15 15 0 0 1 4.5-2.8M11 6a15 15 0 0 1 11 3.5"/>',
  alert: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17v.01"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8v.01"/>',
  check: '<path d="M5 12l5 5 9-10"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.8-4M4 4v4h4M4 13a8 8 0 0 0 14.8 4M20 20v-4h-4"/>',
  routine: '<path d="M4 7h11M4 12h7M4 17h11"/><circle cx="18" cy="12" r="3"/>',
  snooze: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M10 21h4"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  logo: '<path d="M4 11.5L12 5l8 6.5"/><path d="M7 10v9h10v-9"/><circle cx="12" cy="14.5" r="1.6" fill="currentColor" stroke="none"/>',
};
export function icon(name, size = 20, extra = '') {
  return raw(`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${P[name] || P.info}</svg>`);
}

// ---------- Formatting ----------
export function temp(c, unit, { decimals = false } = {}) {
  if (typeof c !== 'number') return '—';
  if (unit === 'F') return `${Math.round((c * 9) / 5 + 32)}°`;
  return `${decimals ? (Math.round(c * 2) / 2).toFixed(1) : Math.round(c * 2) / 2}°`;
}
export const toC = (v, unit) => (unit === 'F' ? ((v - 32) * 5) / 9 : v);
export const fromC = (c, unit) => (unit === 'F' ? Math.round((c * 9) / 5 + 32) : Math.round(c * 2) / 2);
export const stepFor = (unit) => (unit === 'F' ? 1 : 0.5);

export function ago(ts, now = Date.now()) {
  if (!ts) return 'never';
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}
export function span(ms) {
  const m = Math.round(ms / 60000);
  if (m < 1) return 'under a minute';
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h} h${m % 60 && h < 6 ? ` ${m % 60} min` : ''}` : `${Math.floor(h / 24)} d`;
}
export function clockTime(ts, tz) {
  try { return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', timeZone: tz }).format(ts); } catch { return new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }
}
export function dayKey(ts, tz) {
  try { return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: tz }).format(ts); } catch { return new Date(ts).toISOString().slice(0, 10); }
}
export function dayLabel(ts, tz, now = Date.now()) {
  const k = dayKey(ts, tz);
  if (k === dayKey(now, tz)) return 'Today';
  if (k === dayKey(now - 86400000, tz)) return 'Yesterday';
  try { return new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long', timeZone: tz }).format(ts); } catch { return k; }
}
export function longDate(ts, tz) {
  try { return new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long', timeZone: tz }).format(ts); } catch { return new Date(ts).toDateString(); }
}
export function hourIn(ts, tz) {
  try { return Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: tz }).format(ts)); } catch { return new Date(ts).getHours(); }
}
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const titleCase = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// ---------- DOM morphing (keeps focus, scroll and in-progress input) ----------
function sameNode(a, b) {
  if (a.nodeType !== b.nodeType || a.nodeName !== b.nodeName) return false;
  if (a.nodeType === 1) {
    const ka = a.getAttribute('data-key'), kb = b.getAttribute('data-key');
    if (ka !== kb) return false;
  }
  return true;
}
function morphAttrs(from, to) {
  for (const { name } of [...from.attributes]) if (!to.hasAttribute(name)) from.removeAttribute(name);
  for (const { name, value } of [...to.attributes]) if (from.getAttribute(name) !== value) from.setAttribute(name, value);
}
function morphNode(from, to) {
  if (from.nodeType === 3 || from.nodeType === 8) { if (from.nodeValue !== to.nodeValue) from.nodeValue = to.nodeValue; return; }
  if (from.hasAttribute?.('data-keep')) return; // e.g. a playing <video>
  const busy = from === document.activeElement && (from.tagName === 'INPUT' || from.tagName === 'TEXTAREA' || from.tagName === 'SELECT');
  if (from.tagName === 'INPUT' && from.dataset.dragging === '1') return;
  const oldValue = from.getAttribute('value');
  morphAttrs(from, to);
  // Only overwrite what the person typed when the app's own value changed.
  if (!busy && from.tagName === 'INPUT') {
    if (from.type === 'checkbox') from.checked = to.hasAttribute('checked');
    else if (to.hasAttribute('value') && to.getAttribute('value') !== oldValue) from.value = to.getAttribute('value');
  }
  if (!busy && from.tagName === 'SELECT') {
    const before = from.querySelector('option[selected]')?.value;
    const sel = to.querySelector('option[selected]');
    const current = from.value;
    morphChildren(from, to);
    from.value = sel && sel.value !== before ? sel.value : current;
    if (from.selectedIndex === -1 && from.options.length) from.selectedIndex = 0;
    return;
  }
  if (from.tagName === 'TEXTAREA' || from.tagName === 'SELECT') return;
  morphChildren(from, to);
}
function morphChildren(from, to) {
  const a = [...from.childNodes], b = [...to.childNodes];
  let i = 0;
  for (; i < b.length; i++) {
    const nb = b[i];
    const na = a[i];
    if (!na) { from.appendChild(nb); continue; }
    if (sameNode(na, nb)) morphNode(na, nb);
    else {
      // Look ahead for a keyed match before replacing.
      const key = nb.nodeType === 1 && nb.getAttribute('data-key');
      const match = key ? a.slice(i + 1).find((n) => n.nodeType === 1 && n.getAttribute('data-key') === key && n.nodeName === nb.nodeName) : null;
      if (match) { from.insertBefore(match, na); a.splice(a.indexOf(match), 1); a.splice(i, 0, match); morphNode(match, nb); }
      else { from.replaceChild(nb, na); a[i] = nb; }
    }
  }
  for (let j = a.length - 1; j >= i; j--) if (a[j].parentNode === from) from.removeChild(a[j]);
}
export function render(target, content) {
  const tpl = document.createElement('template');
  tpl.innerHTML = toString(content);
  const next = document.createElement(target.tagName);
  next.append(tpl.content);
  morphChildren(target, next);
}

// ---------- Toasts ----------
let toastHost;
export function toast(message, { error = false, ms = 3600 } = {}) {
  if (!toastHost) { toastHost = document.createElement('div'); toastHost.className = 'toasts'; toastHost.setAttribute('role', 'status'); toastHost.setAttribute('aria-live', 'polite'); document.body.append(toastHost); }
  const el = document.createElement('div');
  el.className = `toast${error ? ' error' : ''}`;
  el.textContent = message;
  toastHost.append(el);
  setTimeout(() => { el.style.transition = 'opacity .3s'; el.style.opacity = '0'; setTimeout(() => el.remove(), 320); }, ms);
}

// ---------- Sheets ----------
let sheetState = null;
/** Opens a bottom sheet. `view()` returns its content and is re-run by refreshSheet(). */
export function openSheet(view, { onClose, label = 'Details' } = {}) {
  closeSheet(true);
  const scrim = document.createElement('div');
  scrim.className = 'scrim';
  scrim.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="${escape(label)}"><div class="grabber"></div><div class="sheet-body" style="display:contents"></div></div>`;
  const prevFocus = document.activeElement;
  scrim.addEventListener('click', (e) => { if (e.target === scrim) closeSheet(); });
  document.body.append(scrim);
  document.body.style.overflow = 'hidden';
  sheetState = { scrim, view, onClose, prevFocus };
  refreshSheet();
  requestAnimationFrame(() => scrim.querySelector('[autofocus]')?.focus() || scrim.querySelector('.sheet')?.focus());
  scrim.querySelector('.sheet').tabIndex = -1;
}
export function refreshSheet() {
  if (!sheetState) return;
  render(sheetState.scrim.querySelector('.sheet-body'), sheetState.view());
}
export function closeSheet(silent = false) {
  if (!sheetState) return;
  const s = sheetState;
  sheetState = null;
  s.scrim.remove();
  document.body.style.overflow = '';
  if (!silent) s.onClose?.();
  if (s.prevFocus?.isConnected) s.prevFocus.focus?.();
}
export const sheetOpen = () => !!sheetState;
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sheetState) closeSheet(); });

export function sheetHead(title, sub) {
  return html`<div class="sheet-head"><div><h2 class="sheet-title">${title}</h2>${sub ? html`<p class="small muted" style="margin-top:6px">${sub}</p>` : ''}</div>
    <button class="icon-btn" data-action="sheet-close" aria-label="Close">${icon('close', 18)}</button></div>`;
}

/** A confirm dialog that resolves true or false. */
export function confirmSheet({ title, body, confirm = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; closeSheet(true); resolve(v); };
    openSheet(() => html`${sheetHead(title)}<p class="muted">${body}</p>
      <div style="display:flex;gap:8px"><button class="btn ghost lg" style="flex:1" data-confirm="0">Cancel</button><button class="btn ${danger ? 'danger' : 'primary'} lg" style="flex:1" data-confirm="1">${confirm}</button></div>`,
      { onClose: () => finish(false), label: title });
    sheetState.scrim.addEventListener('click', (e) => {
      const b = e.target.closest('[data-confirm]');
      if (b) finish(b.dataset.confirm === '1');
      else if (e.target.closest('[data-action="sheet-close"]')) finish(false);
    });
  });
}

// ---------- Hold to confirm ----------
/** Buttons with data-hold run their action only after a one-second press. */
export function installHold(onComplete) {
  let timer = null, el = null;
  const cancel = () => { clearTimeout(timer); timer = null; el?.classList.remove('holding'); el = null; };
  document.addEventListener('pointerdown', (e) => {
    const b = e.target.closest('[data-hold]');
    if (!b || b.disabled) return;
    e.preventDefault();
    el = b;
    b.classList.add('holding');
    try { b.setPointerCapture(e.pointerId); } catch {}
    timer = setTimeout(() => { const t = el; cancel(); navigator.vibrate?.(20); onComplete(t); }, 1000);
  });
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) document.addEventListener(ev, (e) => { if (el && (ev !== 'pointerleave' || e.target === el)) cancel(); });
  // Keyboard: Enter/Space held is awkward, so keyboard users confirm in a dialog instead.
  document.addEventListener('keydown', (e) => {
    const b = e.target.closest?.('[data-hold]');
    if (b && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onComplete(b, { keyboard: true }); }
  });
}
