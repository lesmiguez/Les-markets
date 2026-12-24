// Small helpers: DOM building, API calls, formatting, dialogs.
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v != null && k.startsWith('aria-')) { el.setAttribute(k, String(v)); continue; }
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k in el && !['list', 'form', 'href', 'width', 'height'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  add(el, kids);
  return el;
}
export function add(el, ...kids) { for (const k of kids.flat(Infinity)) if (k != null && k !== false) el.append(k); return el; }
export function fill(el, ...kids) { el.replaceChildren(); return add(el, kids); }
export function svg(tag, props, ...kids) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(props || {})) k.startsWith('on') ? el.addEventListener(k.slice(2), v) : el.setAttribute(k, v);
  return add(el, kids);
}

export async function api(path, { method, body, raw } = {}) {
  let r;
  try {
    r = await fetch('/api/' + path, { method: method || (body || raw ? 'POST' : 'GET'), body: raw || (body ? JSON.stringify(body) : undefined),
      headers: { 'X-Buck-Tracker': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) } });
  } catch { throw Object.assign(new Error('Buck Tracker isn’t responding. Check that its window is still open, then try again.'), { offline: true }); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'That didn’t work. Please try again.');
  return data;
}
/** Make an edit, then offer Undo. Returns the response, or null if it was refused (the reason is shown). */
export async function edit(path, body, message, method = 'POST') {
  try {
    const r = await api(path, { method, body });
    if (message) toast(message, { undo: true });
    return r;
  } catch (e) { toast(e.message, { bad: true }); return null; }
}
let onUndo = () => {};
export const setUndoHandler = (f) => { onUndo = f; };
export function toast(text, { bad, undo } = {}) {
  const box = document.getElementById('toasts');
  const top = [...document.querySelectorAll('dialog[open]')].pop() || document.body;
  if (box.parentElement !== top) top.append(box); // stay visible above an open dialog
  const t = h('div', { class: 'toast' + (bad ? ' bad' : '') }, h('span', {}, text));
  // Undo always reverses the newest change, so only the newest message may offer it.
  if (undo) box.querySelectorAll('button').forEach((old) => old.remove());
  if (undo) t.append(h('button', { type: 'button', onclick: async () => {
    t.remove();
    try { const [last] = await api('history'); await api(`history/${last.id}/undo`, { body: {} }); toast('Undone.'); onUndo(); } catch (e) { toast(e.message, { bad: true }); }
  } }, 'Undo'));
  box.append(t);
  while (box.children.length > 3) box.firstChild.remove();
  setTimeout(() => t.remove(), bad ? 9000 : 6000);
}

const D = (ts) => new Date(ts.length === 10 ? ts + 'T00:00:00' : ts);
export const day = (ts, year = true) => ts ? D(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}) }) : 'No date';
export const weekday = (ts) => D(ts).toLocaleDateString('en-US', { weekday: 'long' });
export const time = (ts, sec) => ts ? D(ts).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', ...(sec ? { second: '2-digit' } : {}) }) : '';
export const when = (ts) => ts ? `${day(ts)}, ${time(ts)}` : 'No date';
export const span = (a, b) => time(a) === time(b) ? time(a) : `${time(a)} – ${time(b)}`;
export const plural = (n, word, many) => `${n.toLocaleString('en-US')} ${n === 1 ? word : many || word + 's'}`;
export const size = (b) => b > 1e9 ? (b / 1e9).toFixed(1) + ' GB' : b > 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.ceil(b / 1e3) + ' KB';
export const range = (a, b, unit = '') => a == null ? null : (a === b ? `${a}` : `${a}–${b}`) + unit;
export const bname = (b) => b.nickname || b.code;

export const STATE = { confirmed: 'Confirmed', probable: 'Probable', unassigned: 'Unassigned', rejected: 'Ruled out', dismissed: 'Dismissed', merged: 'Merged' };
export const LABEL = { empty: 'Empty', non_deer: 'Not a deer', antlerless: 'Antlerless', buck: 'Buck', unclear: 'Unclear' };
export const LEVEL = { unrated: 'Not rated', low: 'Low', moderate: 'Moderate', high: 'High' };
export const state = (s, text) => h('span', { class: 'state ' + s }, text || STATE[s]);
export const dot = (color) => h('span', { class: 'dot', style: `--c:${/^#[0-9a-f]{6}$/i.test(color) ? color : '#8d9483'}` });
export const tally = (b) => [b.confirmed ? state('confirmed', `${b.confirmed} confirmed`) : h('span', { class: 'small muted' }, 'None confirmed'), b.probable ? state('probable', `${b.probable} probable`) : null];
export const btag = (b) => h('span', { class: 'tag' }, dot(b.color), bname(b));

export const field = (label, control) => h('label', { class: 'field' }, label, control);
export const select = (name, options, value, onchange) => {
  const el = h('select', { name, onchange }, Object.entries(options).map(([v, t]) => h('option', { value: v }, t)));
  el.value = value ?? Object.keys(options)[0];
  return el;
};
export const opts = (items, all) => new Map([['', all], ...items.map((i) => [String(i.id), i.label || i.name])]);
export function mapSelect(map, value, onchange, label) {
  const el = h('select', { onchange, 'aria-label': label }, [...map].map(([v, t]) => h('option', { value: v }, t)));
  el.value = value ?? '';
  return el;
}

/** Modal form. Resolves with the form's values, or null if cancelled. */
export function ask({ title, body, ok = 'Save', danger, wide, extra }) {
  return new Promise((done) => {
    let result = null;
    const form = h('form', { method: 'dialog' }, h('h2', {}, title), body,
      h('div', { class: 'foot' }, extra, h('button', { type: 'button', class: 'quiet', onclick: () => d.close() }, 'Cancel'),
        h('button', { class: danger ? 'danger' : 'primary' }, ok)));
    const d = h('dialog', { class: wide ? 'wide' : '' }, form);
    form.addEventListener('submit', () => { result = Object.fromEntries(new FormData(form)); });
    d.addEventListener('close', () => { release(d); done(result); });
    document.body.append(d);
    d.showModal();
  });
}
/** Remove a dialog, moving the message area out first so messages survive. */
export function release(d) { const t = document.getElementById('toasts'); if (d.contains(t)) document.body.append(t); d.remove(); }
export const empty = (text, ...action) => h('div', { class: 'empty' }, h('p', {}, text), action);
