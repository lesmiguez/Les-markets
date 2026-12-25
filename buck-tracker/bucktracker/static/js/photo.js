// Showing photos. The original picture is only positioned inside a frame: never stretched, sharpened or redrawn.
import { el, add, btn, ico, seg, day, clock, pick, sheet, api, sheetOpen, phone, bytes, chip } from './ui.js';
import { K, VIEW, nm, change, when, mine, deer, how, kind } from './data.js';
import { whoSheet } from './who.js';

export const FRAMES = [['whole', 'Original'], ['deer', 'Whole deer'], ['rack', 'Antlers']];
const STRIP = .945; // the camera prints its date strip along the bottom edge
function place(img, a, mode, W, H) {
  const [, , pw, ph] = K.photos[a.p], r = W / H;
  if (mode === 'whole' || !a.b) { const k = Math.min(W / pw, H / ph); return [pw * k, `width:${pw * k}px;height:${ph * k}px;left:${(W - pw * k) / 2}px;top:${(H - ph * k) / 2}px`]; }
  const head = mode === 'rack' && a.h; let [x, y, w, h] = (head || a.b).map((v, i) => v * (i % 2 ? ph : pw));
  if (head) { y -= h * .28; h *= 1.62; }
  const pad = head ? (r > 1.6 ? 1.08 : 1.3) : 1.22; let ch = Math.max(h * pad, w * pad / r), cw = ch * r;
  if (cw > pw || ch > ph * STRIP) { const k = Math.min(pw / cw, ph * STRIP / ch); cw *= k; ch *= k; }
  const cx = Math.max(0, Math.min(pw - cw, x + w / 2 - cw / 2)), cy = Math.max(0, Math.min(ph * STRIP - ch, y + h / 2 - ch / 2 - (head ? 0 : h * .03))), k = W / cw;
  return [pw * k, `width:${pw * k}px;height:${ph * k}px;left:${-cx * k}px;top:${-cy * k}px`];
}
const ro = new ResizeObserver((es) => { for (const e of es) e.target.fit?.(); });
export function photo(a, { ratio = '4/3', mode = 'deer', cap, cls = '', zoom } = {}) {
  const [, sha, pw, , , ok] = K.photos[a.p], f = el('span', { class: 'ph ' + cls });
  if (ratio) f.style.aspectRatio = ratio;
  if (!ok) return add(f, el('span', { class: 'broken' }, 'This photo file is damaged'), cap && el('span', { class: 'cap' }, cap));
  const img = el('img', { alt: a.none ? `Photo from ${when(a)}` : `Deer photographed ${when(a)}`, decoding: 'async', loading: zoom ? null : 'lazy', draggable: 'false' }), lay = zoom ? el('span', { class: 'lay' }, img) : img;
  let got = 0;
  f.append(lay); if (cap) f.append(el('span', { class: 'cap' }, cap));
  f.fit = () => {
    if (!f.clientWidth) return;
    const [wide, css] = place(img, a, mode, f.clientWidth, f.clientHeight), need = wide * Math.min(2, devicePixelRatio), size = zoom ? 3 : need <= 620 || pw <= 480 ? 1 : need <= 1500 || pw <= 1280 ? 2 : 3;
    img.style.cssText = css;
    if (size > got) { got = size; img.src = `/media/${size === 1 ? 'small' : size === 2 || pw <= 1280 && !zoom ? 'large' : 'original'}/${sha}`; }
  };
  ro.observe(f);
  if (zoom) { f.classList.add('zoomable'); zoomer(f, lay, zoom); }
  return f;
}
function zoomer(f, lay, o) {
  let z = 1, x = 0, y = 0, moved = 0, sx = 0, last = 0; const pts = new Map();
  const put = (tell = true) => { const W = f.clientWidth, H = f.clientHeight; x = Math.min(0, Math.max(W - W * z, x)); y = Math.min(0, Math.max(H - H * z, y)); lay.style.transform = `translate(${x}px,${y}px) scale(${z})`; f.dataset.zoom = z.toFixed(2); if (tell) o.sync?.(z, x / W, y / H); };
  const at = (nz, px, py) => { nz = Math.max(1, Math.min(8, nz)); x = px - (px - x) * nz / z; y = py - (py - y) * nz / z; z = nz; put(); };
  f.setZoom = (nz, rx, ry) => { z = nz; x = rx * f.clientWidth; y = ry * f.clientHeight; put(false); };
  const loc = (e) => { const r = f.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }, far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  f.addEventListener('wheel', (e) => { e.preventDefault(); at(z * Math.exp(-e.deltaY * .002), ...loc(e)); }, { passive: false });
  f.addEventListener('pointerdown', (e) => { if (e.target.closest('button,select')) return; f.setPointerCapture(e.pointerId); pts.set(e.pointerId, loc(e)); if (pts.size === 1) { moved = 0; sx = e.clientX; } });
  f.addEventListener('pointermove', (e) => {
    const was = pts.get(e.pointerId); if (!was) return; const n = loc(e);
    if (pts.size === 2) { const other = [...pts].find(([i]) => i !== e.pointerId)[1]; at(z * far(n, other) / Math.max(1, far(was, other)), (n[0] + other[0]) / 2, (n[1] + other[1]) / 2); moved = 999; } else { moved += Math.abs(n[0] - was[0]) + Math.abs(n[1] - was[1]); if (z > 1) { x += n[0] - was[0]; y += n[1] - was[1]; put(); } }
    pts.set(e.pointerId, n);
  });
  const up = (e) => {
    if (!pts.delete(e.pointerId) || e.type === 'pointercancel') return;
    const dx = e.clientX - sx; if (z === 1 && Math.abs(dx) > 50 && moved < 900 && o.swipe) return o.swipe(dx < 0 ? 1 : -1);
    if (moved < 8) { const t = Date.now(); if (t - last < 320) { at(z > 1 ? 1 : 2.6, ...loc(e)); last = 0; } else last = t; }
  };
  f.addEventListener('pointerup', up); f.addEventListener('pointercancel', up);
}

/** Lets a person say which way the deer is facing. The app's own reading is only a starting point. */
export const angle = (a, after) => !a.found ? null : pick('Which way he is facing', [...(a.v ? [] : [['', 'Angle not clear']]), ...Object.entries(VIEW)], a.v, async (v) => { if (await change(`Angle set to ${VIEW[v].toLowerCase()}`, 'deer/view', { id: a.id, view: v })) after(); }, 'pill small');

/* ---------- one photo, full screen ---------- */
let close = null;
export const viewerOpen = () => !!close;
export const shutViewer = () => close?.(true);
export function viewer(list, at, { act = true, closed } = {}) {
  close?.(true);
  const from = document.activeElement, box = el('div', { class: 'view', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Photo', tabindex: '-1' }); let mode = 'whole', ids = list.map((a) => a.id);
  const get = () => ids.map((i) => all().find((a) => a.id === i)).filter(Boolean), all = () => cacheOf(ids), start = list[at].who;
  close = (silent) => { close = null; box.remove(); document.removeEventListener('keydown', key, true); if (from?.isConnected) from.focus({ preventScroll: true }); if (!silent) closed?.(); };
  const go = (d) => { if (ids[at + d] != null) { at += d; show(); } };
  const key = (e) => { if (sheetOpen() || e.target.matches('select,input')) return; if (e.key === 'Escape') { e.stopPropagation(); close(); } if (e.key === 'ArrowRight') go(1); if (e.key === 'ArrowLeft') go(-1); };
  function show() {
    const now = get(); if (!now.length) return close(); at = Math.min(at, now.length - 1); ids = now.map((a) => a.id);
    const a = now[at], w = a.who || null, f = photo(a, { ratio: null, mode, zoom: { swipe: go } });
    if (at) f.append(ico('back', 'Previous photo', () => go(-1), 'arrow left')); if (now[at + 1]) f.append(ico('next', 'Next photo', () => go(1), 'arrow right'));
    // After a change the photo keeps its place in the list, unless it no longer belongs in it.
    const after = () => { if (start) ids = ids.filter((i) => cacheOf([i])[0]?.who === start); ids.length ? show() : close(); };
    box.replaceChildren(el('div', { class: 't' }, el('div', {}, el('b', {}, w ? nm(w) : 'No name yet'), ' ', w ? chip(kind(a), how(a)) : null, el('span', { class: 'soft' }, `  ${a.at ? `${day(a.at)}, ${clock(a.at)}` : 'no date'}`)), el('span', { class: 'soft donly' }, `${at + 1} of ${now.length}`), ico('x', 'Close', () => close())), f,
      el('div', { class: 'b' }, a.b ? seg(FRAMES, mode, (m) => { mode = m; show(); }, 'How to show the photo') : null,
        act && w && !a.sure && btn(phone() ? 'Yes, it’s him' : `Yes, this is ${nm(w)}`, async () => { if (await change(`Confirmed as ${nm(w)}`, 'deer/assign', { ids: [a.id], buck_id: w, state: 'confirmed' })) after(); }, 'go'),
        act && btn(w ? 'Not him' : 'Name this buck', () => whoSheet([a], after)),
        act && w && a.p !== K.bucks[w].hero && btn('Main photo', async () => { if (await change(`Now ${nm(w)}’s main photo`, `bucks/${w}`, { hero_capture_id: a.p }, { method: 'PATCH' })) show(); }),
        act && w && mine(w).length > 1 && btn('Compare', () => { close(true); location.hash = `#/compare/${w}/${a.id}`; }), act && angle(a, show), btn('Details', () => details(a, show), 'plain')));
  }
  document.addEventListener('keydown', key, true); document.body.append(box); show(); box.focus({ preventScroll: true });
}
const cacheOf = (ids) => ids.map((i) => deer[i]).filter(Boolean);

async function details(a, after) {
  const p = await api('photos/' + a.p), date = el('input', { type: 'datetime-local', step: 1, value: (p.ts || '').slice(0, 19), 'aria-label': 'Date and time' }), f = p.asset;
  const s = sheet(el('h2', {}, 'About this photo'), el('p', { class: 'soft gap' }, `${p.camera}. ${f ? `${f.width} × ${f.height}, ${bytes(f.bytes)}. ` : ''}${p.name}`),
    el('div', { class: 'row' }, el('label', {}, 'Date and time'), date, btn('Save', async () => { if (!date.value) return; s.close(); if (await change('Date corrected', 'photos/' + a.p, { ts: date.value }, { method: 'PATCH' })) after(); })),
    p.versions.length > 1 && el('p', { class: 'soft row' }, `${p.versions.length} copies of this photo are kept. The largest is shown.`),
    el('div', { class: 'bar gap' }, f && el('a', { class: 'btn', href: `/media/original/${f.sha256}?download` }, 'Save the original file'), btn('Close', () => s.close(), 'plain')));
}

/* ---------- a grid people pick from ---------- */
/** Tiles that select on tap. Only the touched tile changes, so long lists stay smooth. `set` holds the chosen ids. */
export function picker(groups, set, changed, { word = 'Selected', cap, look, act = true, mode } = {}) {
  const flat = groups.flatMap((g) => g.a), tiles = new Map(), marks = [];
  const paint = () => { for (const [i, t] of tiles) { const on = set.has(i); t.classList.toggle('pick', on); t.firstChild.setAttribute('aria-pressed', String(on)); t.querySelector('.mark').hidden = !on; } for (const m of marks) m(); changed?.(); };
  const tile = (a) => { const t = el('div', { class: 'tile' }, el('button', { type: 'button', class: 'face', onclick: () => { set.has(a.id) ? set.delete(a.id) : set.add(a.id); paint(); }, 'aria-label': `Photo from ${when(a)}, ${clock(a.at)}` }, photo(a, { cap: cap?.(a) ?? `${a.at ? day(a.at, false) : 'No date'}, ${clock(a.at)}`, mode })), el('span', { class: 'mark', hidden: true }, word), ico('big', 'Look closer', () => (look ? look(a) : viewer(flat, flat.indexOf(a), { act })), 'zoom')); tiles.set(a.id, t); return t; };
  const box = el('div', {}, groups.map((g) => { const every = g.head && g.a.length > 1 && btn('', () => { const full = g.a.every((a) => set.has(a.id)); for (const a of g.a) full ? set.delete(a.id) : set.add(a.id); paint(); }, 'plain tight'); if (every) marks.push(() => { every.textContent = g.a.every((a) => set.has(a.id)) ? 'Select none' : `Select these ${g.a.length}`; }); return [g.head && el('div', { class: 'ghead' }, el('h3', {}, g.head), every, g.more), el('div', { class: 'grid' }, g.a.map(tile))]; }));
  box.paint = paint; paint(); return box;
}
