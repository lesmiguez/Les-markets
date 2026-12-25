// Small helpers: building elements, talking to the app, messages and sheets.
const ICONS = {
  bucks: '<path d="M12 21v-6M12 15c-4 0-6-3-6-7M12 15c4 0 6-3 6-7M6 8V3M6 9L2.5 5M18 8V3M18 9l3.500-4M9 13V7M15 13V7"/>', id: '<circle cx="11" cy="11" r="7"/><path d="M16.5 16.500L21 21"/>',
  cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4M8 17v-3M12 17v-4M16 17v-2"/>',
  photos: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 16l5-5 4 4 3-3 6 5"/>', x: '<path d="M5 5l14 14M19 5L5 19"/>', back: '<path d="M15 4l-8 8 8 8"/>', next: '<path d="M9 4l8 8-8 8"/>',
  big: '<path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7"/>', gear: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2.200"/><circle cx="8" cy="17" r="2.200"/>', plus: '<path d="M12 5v14M5 12h14"/>',
  pen: '<path d="M4 20l1-4L16 5l3 3L8 19z"/>', check: '<path d="M5 13l5 5L19 7"/>', link: '<path d="M10 14a4 4 0 0 0 5.700 0l3-3a4 4 0 0 0-5.700-5.700l-1 1M14 10a4 4 0 0 0-5.700 0l-3 3a4 4 0 0 0 5.700 5.700l1-1"/>',
  unlink: '<path d="M8.500 11.500l-3 3a3.500 3.500 0 0 0 5 5l3-3M15.500 12.500l3-3a3.500 3.500 0 0 0-5-5l-3 3M4 4l3 3M17 17l3 3"/>',
};
export const svg = (n) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n]}</svg>`;
export const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
/** Append children, skipping anything empty. Text always goes in as text. */
export function add(e, ...kids) { for (const c of kids.flat(9)) if (c != null && c !== false && c !== '') e.append(c); return e; }
export function el(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [n, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (n.startsWith('on')) e.addEventListener(n.slice(2), v); else if (n === 'icon') e.innerHTML = svg(v); else e.setAttribute(n, v === true ? '' : v);
  }
  return add(e, kids);
}
export const fill = (e, ...kids) => { e.replaceChildren(); return add(e, kids); };
/** How a match is marked everywhere: `yes` a person confirmed it, `ai` the app filed it, `maybe` probable. */
export const chip = (kind, text) => el('span', { class: 'st ' + kind }, text);
export const btn = (text, on, cls = '', more) => el('button', { type: 'button', class: 'btn ' + cls, onclick: on, ...more }, text);
export const ico = (n, label, on, cls = 'icon') => el('button', { type: 'button', class: cls, 'aria-label': label, title: label, onclick: on, icon: n });
export const seg = (options, now, on, label) => el('div', { class: 'seg', role: 'group', 'aria-label': label }, options.map(([k, t, dim]) => el('button', { type: 'button', 'aria-pressed': String(k === now), class: dim ? 'dim-opt' : '', onclick: () => on(k) }, t)));
export function pick(label, options, value, on, cls = 'pill') {
  const s = el('select', { class: cls, 'aria-label': label, onchange: () => on(s.value) }, options.map(([v, t]) => el('option', { value: v }, t)));
  s.value = String(value ?? ''); return s;
}
export const phone = () => innerWidth <= 760;
export const pl = (n, w, many) => `${n.toLocaleString('en-US')} ${n === 1 ? w : many || w + 's'}`;
export const bytes = (b) => b > 1e9 ? (b / 1e9).toFixed(1) + ' GB' : b > 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.ceil(b / 1e3) + ' KB';
const when = (ts) => ts instanceof Date ? ts : new Date(ts.length === 10 ? ts + 'T12:00' : ts);
export const day = (ts, year = true) => ts ? when(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}) }) : 'No date';
export const clock = (ts) => ts ? when(ts).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '';

export async function api(path, { method, body, raw } = {}) {
  let r;
  try {
    r = await fetch('/api/' + path, { method: method || (body || raw ? 'POST' : 'GET'), body: raw || (body ? JSON.stringify(body) : undefined), headers: { 'X-Buck-Tracker': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) } });
  } catch { throw Object.assign(new Error('Buck Tracker isn’t responding. Check that its window is still open, then try again.'), { offline: true }); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'That didn’t work. Please try again.');
  return data;
}

let timer;
/** A short message. `undo` is a function that takes the change back. */
export function toast(text, undo, bad) {
  clearTimeout(timer); $('#toast')?.remove();
  const t = el('div', { id: 'toast', role: bad ? 'alert' : 'status', class: bad ? 'bad' : '' }, el('span', {}, text), undo && btn('Undo', () => { t.remove(); undo(); }));
  document.body.append(t); timer = setTimeout(() => t.remove(), bad ? 9000 : undo ? 7000 : 2800);
}
export const oops = (e) => toast(e.message, null, true);

/** A panel over the page. Escape or a click outside closes it; focus goes back where it was. */
export function sheet(...kids) {
  const pop = $('#pop'), from = document.activeElement;
  $('.sheet')?.close();
  const esc = (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
    if (e.key === 'Tab') { const f = $$('button,input,select,textarea,a[href]', s).filter((x) => !x.disabled && x.offsetParent); if (!f.length) return; const last = f.at(-1); if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); f[0].focus(); } }
  };
  const close = () => { pop.replaceChildren(); document.removeEventListener('keydown', esc, true); s.onclosed?.(); if (from?.isConnected) from.focus({ preventScroll: true }); };
  const s = add(el('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', tabindex: '-1' }), kids);
  document.addEventListener('keydown', esc, true);
  pop.replaceChildren(el('div', { class: 'dim', onpointerdown: (e) => { if (e.target === e.currentTarget) close(); } }, s));
  s.close = close; s.focus({ preventScroll: true }); return s;
}
export const sheetOpen = () => !!$('#pop').firstChild;
/** Ask one plain question. Resolves true or false. */
export const sure = (title, text, yes, cls = 'go') => new Promise((done) => {
  let said = false;
  const s = sheet(el('h2', {}, title), el('p', { class: 'soft gap' }, text), el('div', { class: 'bar' }, btn(yes, () => { said = true; s.close(); }, cls), btn('Cancel', () => s.close(), 'plain')));
  s.onclosed = () => done(said);
});
