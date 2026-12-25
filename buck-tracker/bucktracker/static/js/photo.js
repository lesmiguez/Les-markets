// Showing photos. The original picture is only positioned inside a frame: never stretched, sharpened or redrawn.
import { el, add, btn, ico, seg, day, clock, pick, sheet, api, sheetOpen, phone, bytes, chip } from './ui.js';
import { K, VIEW, nm, change, when, mine, deer, how, kind } from './data.js';
import { whoSheet } from './who.js';

export const FRAMES = [['whole', 'Original'], ['deer', 'Whole deer'], ['rack', 'Antlers']];
const STRIP = .945; // the camera prints its date strip along the bottom edge
function place(a, mode, W, H) {
  const [, , pw, ph] = K.photos[a.p], r = W / H, put = (width, height, left, top) => ({ width, height, left, top, css: `width:${width}px;height:${height}px;left:${left}px;top:${top}px` });
  if (mode === 'whole' || !a.b) { const k = Math.min(W / pw, H / ph); return put(pw * k, ph * k, (W - pw * k) / 2, (H - ph * k) / 2); }
  const head = mode === 'rack' && a.h; let [x, y, w, h] = (head || a.b).map((v, i) => v * (i % 2 ? ph : pw));
  if (head) { y -= h * .28; h *= 1.62; }
  const pad = head ? (r > 1.6 ? 1.08 : 1.3) : 1.22; let ch = Math.max(h * pad, w * pad / r), cw = ch * r;
  if (cw > pw || ch > ph * STRIP) { const k = Math.min(pw / cw, ph * STRIP / ch); cw *= k; ch *= k; }
  const cx = Math.max(0, Math.min(pw - cw, x + w / 2 - cw / 2)), cy = Math.max(0, Math.min(ph * STRIP - ch, y + h / 2 - ch / 2 - (head ? 0 : h * .03))), k = W / cw;
  return put(pw * k, ph * k, -cx * k, -cy * k);
}
const ro = new ResizeObserver((es) => { for (const e of es) e.target.fit?.(); });
const dots = () => Math.min(2, devicePixelRatio);
const alt = (a) => a.none ? `Photo from ${when(a)}` : `Deer photographed ${when(a)}`;
export function photo(a, { ratio = '4/3', mode = 'deer', cap, cls = '', small } = {}) {
  const [, sha, pw, , , ok] = K.photos[a.p], f = el('span', { class: 'ph ' + cls });
  if (ratio) f.style.aspectRatio = ratio;
  if (!ok) return add(f, el('span', { class: 'broken' }, 'This photo file is damaged'), cap && el('span', { class: 'cap' }, cap));
  const img = el('img', { alt: alt(a), decoding: 'async', loading: 'lazy', draggable: 'false' });
  let got = 0;
  f.append(img); if (cap) f.append(el('span', { class: 'cap' }, cap));
  f.fit = () => {
    if (!f.clientWidth) return;
    const { width, css } = place(a, mode, f.clientWidth, f.clientHeight), need = width * dots(), size = need <= 620 || pw <= 480 ? 1 : need <= 1500 || pw <= 1280 || small ? 2 : 3;
    img.style.cssText = css;
    if (size > got) { got = size; img.src = `/media/${['small', 'large', 'original'][size - 1]}/${sha}`; }
  };
  f.free = () => ro.unobserve(f);
  ro.observe(f);
  return f;
}

/* ---------- photo frames that stay on screen ---------- */
// Pressing a control on a comparison redraws what is around the photos. The frames, and the pictures decoded inside them, are kept under
// a name and used again, so a press never costs the zoom, a drag in progress, or another copy of every picture in memory.
const kept = new Map();
const keep = (key, make) => kept.get(key) || kept.set(key, make()).get(key);
/** Let go of every kept frame that is no longer on the page, or of all of them when moving to another page. */
export function sweep(every) { for (const [k, f] of kept) if (every || !f.isConnected) { f.free?.(); kept.delete(k); } }
/** A little photo in a strip under a large one. `strip` says which strip, since one photo can be in two. */
export const thumb = (strip, a) => keep(`${strip} ${a.id}`, () => photo(a, { small: true }));
/** A large photo that can be zoomed and dragged. The same `key` gives back the same frame, showing whatever it is told to show now. */
export function stage(key, a, { mode, cap, note, sync, swipe } = {}) { const f = keep(key, frame); Object.assign(f, { sync, swipe }); f.show(a, mode, cap, note); return f; }

const MOST = 8, LARGE = 1280; // how far a photo zooms in, and how wide the lighter copy is
function frame() {
  const lay = el('span', { class: 'lay' }), text = el('span', { class: 'cap' }), miss = el('span', { class: 'miss', role: 'status' }), bad = el('span', { class: 'broken', role: 'status', hidden: true });
  const f = el('span', { class: 'ph fill zoomable' }, lay, text, miss, bad), pts = new Map();
  let a = null, file, mode, W = 0, H = 0, at = null, z = 1, x = 0, y = 0; // at: where the photo sits in the frame before any zoom
  let img = null, got = 0, turn = 0, busy = false, wait, rest, moved = 0, sx = 0, tapped = 0, wheeled = 0; // got: 1 the lighter copy is showing, 2 the original

  /* the picture: the lighter copy first, the original as soon as the frame needs more detail than that has */
  const need = () => K.photos[a.p][2] <= LARGE || at.width * z * dots() > LARGE ? 2 : 1;
  async function load() {
    if (busy || !a || !W || !K.photos[a.p][5]) return;
    const n = turn, [, sha, pw] = K.photos[a.p]; busy = true;
    for (let want = got; want < need();) {
      want = pw <= LARGE ? 2 : want + 1;
      const next = el('img', { alt: alt(a), decoding: 'sync', draggable: 'false' }); next.src = `/media/${want === 1 ? 'large' : 'original'}/${sha}`;
      const ok = await next.decode().then(() => true, () => next.complete && next.naturalWidth > 0);
      if (n !== turn) return; // something else was chosen while this one was loading
      clearTimeout(wait);
      if (!ok) { if (!got) { clear(); say('This photo couldn’t be opened'); } break; }
      next.style.cssText = at.css; lay.replaceChildren(next); img = next; got = want; paint();
    }
    busy = false;
  }
  const say = (t) => { bad.textContent = t; bad.hidden = !t; }; // hidden while empty: anything lying over the photo is drawn again with every movement
  const clear = () => { lay.replaceChildren(); img = null; paint(); };

  f.show = (b, m, cap, note) => {
    const now = K.photos[b.p][1], other = b.id !== a?.id || now !== file, again = other || m !== mode; // a sharper copy of the same photo counts as another
    a = b; file = now; mode = m; text.replaceChildren(); add(text, cap); text.hidden = !cap; miss.textContent = note || ''; miss.hidden = !note;
    if (other) {
      say(K.photos[a.p][5] ? '' : 'This photo file is damaged'); got = 0; turn++; busy = false;
      clearTimeout(wait); wait = setTimeout(clear, K.photos[a.p][5] ? 150 : 0); // the last photo never stands under the new one's name for long
    } else if (img) img.alt = alt(a);
    f.fresh = again;
    if (again) { z = 1; x = y = 0; if (W) { set(); if (!other) paint(); load(); } } // a new photo takes its place together with its picture
  };
  const set = () => { at = place(a, mode, W, H); if (img && got) img.style.cssText = at.css; };
  f.fit = () => {
    const w = f.clientWidth, h = f.clientHeight; if (!w || !h || !K.photos[a?.p] || (w === W && h === H)) return;
    const was = at, mx = was && ((W / 2 - x) / z - was.left) / was.width, my = was && ((H / 2 - y) / z - was.top) / was.height;
    W = w; H = h; set();
    if (z > 1 && was) { x = W / 2 - z * (at.left + mx * at.width); y = H / 2 - z * (at.top + my * at.height); } // the same spot stays in the middle
    hold(); paint(); load();
  };
  f.free = () => { turn++; clearTimeout(wait); clearTimeout(rest); ro.unobserve(f); clear(); a = null; };

  /* zooming and dragging: nothing here measures the page while a finger moves, so two linked photos cost one update of the screen */
  const hold = () => { x = Math.min(0, Math.max(W - W * z, x)); y = Math.min(0, Math.max(H - H * z, y)); };
  const paint = () => { lay.style.transform = z === 1 ? '' : `translate(${x}px,${y}px) scale(${z})`; const s = z.toFixed(2); if (f.dataset.zoom !== s) f.dataset.zoom = s; };
  const settle = () => { if (K.photos[a?.p] && got < need()) load(); };
  const move = (mine = true) => { hold(); paint(); clearTimeout(rest); rest = setTimeout(settle, 160); if (mine) f.sync?.(f.view()); };
  const zoom = (nz, px, py) => { nz = Math.max(1, Math.min(MOST, nz)); x = px - (px - x) * nz / z; y = py - (py - y) * nz / z; z = nz; move(); };
  f.view = () => [z, x / (W || 1), y / (H || 1)];
  f.follow = ([nz, rx, ry]) => { if (!W) return; z = nz; x = rx * W; y = ry * H; move(false); };

  let box; const loc = (e) => [e.clientX - box.left, e.clientY - box.top], far = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  f.addEventListener('wheel', (e) => { e.preventDefault(); if (e.timeStamp - wheeled > 250) box = f.getBoundingClientRect(); wheeled = e.timeStamp; zoom(z * Math.exp(-e.deltaY * (e.deltaMode ? 33 : 1) * (e.ctrlKey ? .01 : .002)), ...loc(e)); }, { passive: false }); // a touchpad pinch arrives as Ctrl and small steps
  f.addEventListener('pointerdown', (e) => {
    if (e.button || pts.size > 1 || e.target.closest('button,select')) return;
    box = f.getBoundingClientRect(); f.setPointerCapture(e.pointerId); pts.set(e.pointerId, loc(e)); if (pts.size === 1) { moved = 0; sx = e.clientX; }
  });
  f.addEventListener('pointermove', (e) => {
    const was = pts.get(e.pointerId); if (!was) return; const n = loc(e), o = pts.size === 2 && [...pts].find(([i]) => i !== e.pointerId)[1]; pts.set(e.pointerId, n);
    if (o) { const mx = (n[0] + o[0]) / 2, my = (n[1] + o[1]) / 2; x += mx - (was[0] + o[0]) / 2; y += my - (was[1] + o[1]) / 2; moved = 999; return zoom(z * far(n, o) / Math.max(1, far(was, o)), mx, my); }
    moved += far(n, was); if (z > 1) { x += n[0] - was[0]; y += n[1] - was[1]; move(); }
  });
  const up = (e) => {
    if (!pts.delete(e.pointerId) || e.type !== 'pointerup') return;
    const dx = e.clientX - sx; if (z === 1 && Math.abs(dx) > 50 && moved < 900 && f.swipe) return f.swipe(dx < 0 ? 1 : -1);
    if (moved < 8) { const t = Date.now(); if (t - tapped < 320) { zoom(z > 1 ? 1 : 2.6, ...loc(e)); tapped = 0; } else tapped = t; }
  };
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) f.addEventListener(t, up); // a finger the browser takes away must not count as still down
  ro.observe(f);
  return f;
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
  close = (silent) => { close = null; box.remove(); sweep(); document.removeEventListener('keydown', key, true); if (from?.isConnected) from.focus({ preventScroll: true }); if (!silent) closed?.(); };
  const go = (d) => { if (ids[at + d] != null) { at += d; show(); } };
  const key = (e) => { if (sheetOpen() || e.target.matches('select,input')) return; if (e.key === 'Escape') { e.stopPropagation(); close(); } if (e.key === 'ArrowRight') go(1); if (e.key === 'ArrowLeft') go(-1); };
  function show() {
    const now = get(); if (!now.length) return close(); at = Math.min(at, now.length - 1); ids = now.map((a) => a.id);
    const a = now[at], w = a.who || null, f = stage('viewer', a, { mode, swipe: go });
    f.querySelectorAll('.arrow').forEach((b) => b.remove());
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
