// Everything that shows a photograph. Originals are displayed whole and unmodified; zoom and brightness are view-only.
import { h, add, fill, api, edit, toast, day, time, when, bname, state, dot, btag, field, select, ask, release, size, LABEL, LEVEL, STATE } from './lib.js';

export const src = (p, kind = 'small') => p?.asset && p.asset.decode_status !== 'unreadable' ? `/media/${kind}/${p.asset.sha256}` : null;
export function img(p, kind = 'small') {
  const s = src(p, kind);
  if (s) return h('img', { src: s, loading: 'lazy', decoding: 'async', alt: p.ts ? `Trail camera photo, ${when(p.ts)}` : 'Trail camera photo' });
  if (p && !p.asset) return h('span', { class: 'none' }, p.batch_frame_id ? `Frame #${String(p.batch_frame_id).padStart(4, '0')} arrives with your original REVEAL export` : 'Photo not on this computer');
  return h('span', { class: 'none' }, p ? 'This file is damaged and can’t be shown' : 'No photo yet');
}
export const photo = (p, onclick, kind) => onclick && p?.asset
  ? h('button', { type: 'button', class: 'photo', onclick, 'aria-label': `Open photo ${p.ts ? when(p.ts) : ''}` }, img(p, kind)) : h('div', { class: 'photo' }, img(p, kind));

/** A thumbnail framed on the deer. The photo itself is untouched; only the frame moves. */
export function closeup(p, kind = 'body', onclick) {
  const f = p?.focus, s = src(p, 'large');
  if (!f || !s) return photo(p, onclick);
  const [x, y, w, h_] = frame(f, kind, p), im = h('img', { src: s, loading: 'lazy', decoding: 'async', alt: `Deer photographed ${when(p.ts)}`, style: `position:absolute;max-width:none;width:${100 / w}%;height:${100 / h_}%;left:${-100 * x / w}%;top:${-100 * y / h_}%;object-fit:fill` });
  return onclick ? h('button', { type: 'button', class: 'photo', onclick, 'aria-label': `Open photo ${when(p.ts)}` }, im) : h('div', { class: 'photo' }, im);
}
/** A 4:3 view around the deer or his head, as shares of the photo, kept inside the picture where possible. */
function frame(f, kind, p) {
  if (kind === 'head' && f.hw) { const up = Math.min(f.hy, f.hh * .3); f = { ...f, hy: f.hy - up, hh: f.hh + up }; } // tall tines reach above the measured head
  const r = (p.asset.width || 4) / (p.asset.height || 3), head = kind === 'head' && f.hw, pad = head ? 1.15 : 1.25;
  const cx = head ? f.hx + f.hw / 2 : f.x + f.w / 2, cy = head ? f.hy + f.hh / 2 : f.y + f.h / 2;
  let h_ = Math.max(head ? f.hh : f.h, (head ? f.hw : f.w) * r * 3 / 4) * pad; h_ = Math.min(1, h_);
  const w = Math.min(1, h_ * 4 / 3 / r);
  return [Math.min(1 - w, Math.max(0, cx - w / 2)), Math.min(1 - h_, Math.max(0, cy - h_ / 2)), w, h_];
}

/** A pannable, zoomable stage. Pinch, wheel, double-tap or buttons. */
export function stage(fit) {
  const layer = h('div', { class: 'zoom' });
  const el = h('div', { class: 'stage' + (fit ? ' fit' : '') }, layer);
  let base = { w: 1, h: 1 }, k = 1, x = 0, y = 0, cur = null, drawing = null, aim = null;
  const pts = new Map();
  const place = () => {
    const W = el.clientWidth, H = el.clientHeight, w = base.w * k, hh = base.h * k;
    x = w <= W ? (W - w) / 2 : Math.min(0, Math.max(W - w, x));
    y = hh <= H ? (H - hh) / 2 : Math.min(0, Math.max(H - hh, y));
    layer.style.transform = `translate(${x}px,${y}px) scale(${k})`;
  };
  const measure = () => {
    if (!cur?.asset) return;
    const W = el.clientWidth, H = el.clientHeight, r = (cur.asset.width || 4) / (cur.asset.height || 3);
    base = W / H > r ? { w: H * r, h: H } : { w: W, h: W / r };
    layer.style.width = base.w + 'px'; layer.style.height = base.h + 'px';
    if (aim) { const [fx, fy, fw, fh] = aim; k = Math.min(10, Math.max(1, Math.min(W / (fw * base.w), H / (fh * base.h)))); x = W / 2 - (fx + fw / 2) * base.w * k; y = H / 2 - (fy + fh / 2) * base.h * k; }
    place();
  };
  const zoomAt = (f, cx, cy) => { aim = null; const n = Math.min(10, Math.max(1, k * f)); x = cx - (cx - x) * n / k; y = cy - (cy - y) * n / k; k = n; place(); };
  const local = (e) => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const unit = (e) => { const r = layer.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height].map((v) => Math.min(1, Math.max(0, v))); };
  el.addEventListener('wheel', (e) => { e.preventDefault(); zoomAt(e.deltaY < 0 ? 1.25 : 0.8, ...local(e)); }, { passive: false });
  el.addEventListener('dblclick', (e) => k > 1 ? (k = 1, place()) : zoomAt(3, ...local(e)));
  el.addEventListener('pointerdown', (e) => {
    el.setPointerCapture(e.pointerId);
    if (drawing) { drawing.a = unit(e); drawing.el = h('div', { class: 'box' }); layer.append(drawing.el); return; }
    pts.set(e.pointerId, local(e));
  });
  el.addEventListener('pointermove', (e) => {
    if (drawing?.a) { const b = unit(e), a = drawing.a; drawing.box = { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(a[0] - b[0]), h: Math.abs(a[1] - b[1]) }; pos(drawing.el, drawing.box); return; }
    const old = pts.get(e.pointerId); if (!old) return;
    const now = local(e);
    if (pts.size === 2) {
      const other = [...pts].find(([id]) => id !== e.pointerId)[1];
      zoomAt(Math.hypot(now[0] - other[0], now[1] - other[1]) / (Math.hypot(old[0] - other[0], old[1] - other[1]) || 1), (now[0] + other[0]) / 2, (now[1] + other[1]) / 2);
    } else { aim = null; x += now[0] - old[0]; y += now[1] - old[1]; place(); }
    pts.set(e.pointerId, now);
  });
  const up = (e) => {
    pts.delete(e.pointerId);
    if (drawing?.a) { const { box, el: b, done } = drawing; drawing = null; el.classList.remove('draw'); b.remove(); done(box && box.w > .01 && box.h > .01 ? box : null); }
  };
  el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  new ResizeObserver(measure).observe(el);
  return {
    el, zoom: (f) => zoomAt(f, el.clientWidth / 2, el.clientHeight / 2), reset() { aim = null; k = 1; place(); },
    /** Frame the deer or his head. View only. */
    focus(kind) { aim = cur?.focus && kind !== 'whole' ? frame(cur.focus, kind, cur) : null; k = 1; measure(); },
    filter(v) { layer.style.filter = v; },
    draw() { el.classList.add('draw'); return new Promise((done) => { drawing = { done }; }); },
    show(p, boxes = true) {
      cur = p; k = 1; aim = null;
      const s = src(p, 'original');
      fill(layer, s ? h('img', { src: s, alt: p.ts ? `Original photo, ${when(p.ts)}` : 'Original photo', draggable: false }) : img(p));
      if (boxes) for (const a of p?.animals || []) if (a.w) { const b = h('div', { class: 'box', style: `--c:${a.color || '#cfd3c6'}` }, h('span', {}, a.buck_id ? bname(a) : 'Unidentified')); pos(b, a); layer.append(b); }
      if (!p?.asset) { layer.style.width = el.clientWidth + 'px'; layer.style.height = el.clientHeight + 'px'; base = { w: el.clientWidth, h: el.clientHeight }; }
      measure();
    },
  };
}
const pos = (el, b) => { for (const [k, v] of [['left', b.x], ['top', b.y], ['width', b.w], ['height', b.h]]) el.style[k] = v * 100 + '%'; };

/** One side of a comparison: big photo, caption and a filmstrip of alternatives. `view` frames the deer or his head when the app knows where he is. */
export function pane(title, photos, start = 0, { view, small, onshow, extra } = {}) {
  const s = stage(true), cap = h('div', { class: 'cap' }), film = h('div', { class: 'film' });
  let i = Math.max(0, start), mode = view || 'whole';
  const known = photos.some((p) => p?.focus), bar = known && !small ? views(mode, (m) => { mode = m; s.focus(m); }) : null;
  const show = (n) => {
    i = n; s.show(photos[i], false); if (known) s.focus(mode);
    const p = photos[i];
    fill(cap, h('span', {}, p ? when(p.ts) : 'No photo'), h('span', { class: 'dim' }, p?.asset ? `${p.batch_frame_id ? `#${p.batch_frame_id} · ` : ''}${p.asset.width}×${p.asset.height}` : ''));
    [...film.children].forEach((b, j) => b.setAttribute('aria-current', j === i));
    onshow?.(p);
  };
  photos.forEach((p, j) => film.append(h('button', { type: 'button', onclick: () => show(j), 'aria-label': when(p.ts) }, img(p))));
  const el = h('div', { class: 'pane' }, title, s.el, bar && h('div', { class: 'over' }, bar), extra, cap, photos.length > 1 && film);
  requestAnimationFrame(() => show(i));
  return { el, get photo() { return photos[i]; }, view(m) { mode = m; s.focus(m); }, step(n) { if (photos[i + n]) show(i + n); } };
}
export const VIEWS = { whole: 'Whole photo', deer: 'Deer', head: 'Antlers' };
export function views(now, onpick) {
  const el = h('div', { class: 'seg small', role: 'group', 'aria-label': 'View' }, Object.entries(VIEWS).map(([k, t]) => h('button', { type: 'button', class: 'tight', 'aria-pressed': k === now, onclick: () => { [...el.children].forEach((c, j) => c.setAttribute('aria-pressed', Object.keys(VIEWS)[j] === k)); onpick(k); } }, t)));
  return el;
}

/** Choose a buck with his photos beside the photo being identified. */
export async function pickBuck({ title = 'Who is this?', photos = [], ok = 'Save', unknown = true, current, only }) {
  const bucks = (await api('bucks')).filter((b) => b.status === 'active' && (!only || only(b)));
  const right = h('div', { class: 'pane' });
  const chosen = async (id) => {
    const b = bucks.find((x) => x.id === +id);
    if (!b) return fill(right, h('div', { class: 'empty' }, id === 'new' ? 'A new provisional profile will be created with a permanent ID.' : 'Recorded as a buck, but not counted as a new individual.'));
    const { photos: all } = await api(`photos?buck=${b.id}&limit=40&sort=newest`);
    all.sort((x, y) => (y.id === b.hero_capture_id) - (x.id === b.hero_capture_id));
    fill(right, pane(h('div', { class: 'idline' }, dot(b.color), h('b', {}, bname(b)), h('span', { class: 'code dim' }, b.code)), all.length ? all : [b.hero].filter(Boolean)).el, h('p', { class: 'small muted' }, b.traits));
  };
  const name = h('input', { name: 'nickname', placeholder: 'Nickname (optional)', 'aria-label': 'Nickname for the new profile', hidden: true });
  const radio = (value, ...label) => h('label', {}, h('input', { type: 'radio', name: 'who', value, required: true, checked: String(current ?? '') === value, onchange: () => { name.hidden = value !== 'new'; chosen(value); } }), label);
  const body = h('div', { class: 'picker' },
    h('div', { class: 'stack' }, photos.length ? pane(h('b', {}, photos.length > 1 ? `${photos.length} photos to identify` : 'Photo to identify'), photos).el : null),
    h('div', { class: 'stack' }, right));
  const p = ask({ title, ok, wide: true, body: h('div', { class: 'stack' }, body,
    h('div', { class: 'options' }, bucks.map((b) => radio(String(b.id), dot(b.color), h('b', {}, bname(b)), h('span', { class: 'code dim' }, b.nickname ? b.code : ''))),
      radio('new', 'New buck'), unknown && radio('unknown', 'A buck, but I can’t tell which')), name,
    h('div', { class: 'fields' }, field('How sure are you he’s in the photo?', select('state', { probable: 'Probable', confirmed: 'Confirmed' })),
      field('Confidence', select('confidence', LEVEL)), field('Points you can see', h('input', { name: 'points', type: 'number', min: 0, max: 60, inputMode: 'numeric' }))),
    field('What makes you think so? (optional)', h('input', { name: 'rationale', placeholder: 'e.g. split G2 on the left, notch in right ear' }))) });
  if (current) chosen(String(current)); else fill(right, h('div', { class: 'empty' }, 'Choose a buck below to compare his photos.'));
  const r = await p;
  if (!r) return null;
  let buck_id = +r.who || null;
  if (r.who === 'new') { const made = await edit('bucks', { nickname: r.nickname.trim() }); if (!made) return null; buck_id = made.id; }
  return { buck_id, state: r.state, confidence: r.confidence === 'unrated' ? undefined : r.confidence, rationale: r.rationale.trim() || undefined, points: r.points ? +r.points : undefined };
}
export async function tagPhotos(photos, extra = {}) {
  const r = await pickBuck({ photos, title: photos.length > 1 ? `Identify the buck in ${photos.length} photos` : 'Identify the buck', current: extra.current });
  if (!r) return false;
  delete extra.current;
  return edit('photos/tag', { ids: photos.map((p) => p.id), ...r, ...extra }, photos.length > 1 ? `Tagged ${photos.length} photos.` : 'Photo tagged.');
}

/** Full-screen viewer over an ordered list of photos. */
export function openViewer(list, index = 0, onclose) {
  let i = index, p, changed = false, bright = 1;
  const s = stage(), side = h('aside'), pos = h('span', { class: 'num muted' });
  const slider = h('input', { type: 'range', min: .6, max: 3, step: .1, value: 1, 'aria-label': 'Brightness, view only', oninput: () => { bright = +slider.value; look(); } });
  const look = () => s.filter(bright === 1 ? '' : `brightness(${bright}) contrast(${1 + (bright - 1) * .15})`);
  const tool = (text, f, label) => h('button', { type: 'button', class: 'tight', onclick: f, 'aria-label': label }, text);
  const d = h('dialog', { class: 'viewer', 'aria-label': 'Photo viewer' }, h('div', { class: 'lay' },
    h('div', { class: 'left' }, s.el, h('div', { class: 'tools' },
      tool('‹ Previous', () => go(-1)), tool('Next ›', () => go(1)), pos, h('span', { class: 'grow' }),
      h('label', { class: 'row small muted' }, 'Brightness (view only)', slider), tool('−', () => s.zoom(.7), 'Zoom out'), tool('+', () => s.zoom(1.5), 'Zoom in'), tool('Whole photo', () => s.reset()))), side));
  const go = (n) => { if (list[i + n]) { i += n; load(); if (i > list.length - 15) onclose?.more?.(); } };
  const save = async (promise) => { if (await promise) { changed = true; await load(true); } };
  const label = (k) => save(edit('photos/label', { ids: [p.id], label: p.triage === k ? null : k }, p.triage === k ? 'Label removed.' : `Marked ${LABEL[k].toLowerCase()}.`));
  const mark = async () => {
    if (!p?.asset) return;
    toast('Drag a box around the deer.');
    const box = await s.draw();
    if (box) save(tagPhotos([p], { box })); else toast('No box drawn. Drag across the deer to mark it.');
  };
  async function load(keep) {
    pos.textContent = `${i + 1} of ${list.length}`;
    let next;
    try { next = await api('photos/' + list[i].id); } catch (e) { toast(e.message, { bad: true }); return; }
    if (next.id !== list[i].id) return;
    p = list[i] = { ...list[i], ...next };
    s.show(p); look();
    if (!keep) side.scrollTop = 0;
    const ups = p.versions || [];
    fill(side,
      h('div', { class: 'row' }, h('div', { class: 'grow' }, h('h2', {}, p.ts ? time(p.ts, true) : 'No date'), h('p', { class: 'muted' }, p.ts ? day(p.ts) : 'Add a date below')),
        h('button', { type: 'button', class: 'icon', onclick: () => d.close(), 'aria-label': 'Close viewer' }, '✕')),
      h('section', {}, h('h3', { style: 'margin-bottom:8px' }, 'What’s in this photo?'),
        h('div', { class: 'labels' }, Object.entries(LABEL).map(([k, t], n) => h('button', { type: 'button', 'aria-pressed': p.triage === k, onclick: () => label(k) }, t, h('kbd', {}, n + 1)))),
        !p.triage && p.screening !== 'never' && h('p', { class: 'small dim', style: 'margin-top:8px' }, p.screening === 'prior_evidence' ? 'Picked as evidence in the earlier screening. Not yet checked by you.' : 'Looked at in the earlier screening, but no label was recorded for it.')),
      h('section', {}, h('h3', {}, 'Bucks in this photo'),
        p.animals.map((a) => h('div', { class: 'animal' }, h('div', { class: 'row' }, a.buck_id ? h('a', { href: '#/bucks/' + a.buck_id, onclick: () => d.close() }, btag(a)) : h('span', { class: 'tag' }, 'Unidentified buck'), a.buck_id && state(a.state)),
          a.note && h('p', { class: 'small muted' }, a.note), a.points_visible != null && h('p', { class: 'small muted' }, `${a.points_visible} points visible`),
          h('div', { class: 'row' }, h('button', { type: 'button', class: 'tight', onclick: () => save(tagPhotos([p], { animal_id: a.id, current: a.buck_id })) }, a.buck_id ? 'Change' : 'Identify'),
            h('button', { type: 'button', class: 'tight quiet', onclick: () => save(edit('animals/' + a.id, null, 'Tag removed.', 'DELETE')) }, 'Remove')))),
        h('div', { class: 'row', style: 'margin-top:10px' }, h('button', { type: 'button', class: p.animals.length ? '' : 'primary', onclick: () => save(tagPhotos([p])) }, p.animals.length ? 'Add another buck' : 'Identify a buck', h('kbd', {}, 'B')),
          h('button', { type: 'button', onclick: mark }, 'Mark with a box'))),
      p.encounters?.length ? h('section', {}, h('h3', {}, 'Encounter'), p.encounters.map((e) => h('p', {}, h('a', { href: '#/encounters/' + e.id, onclick: () => d.close() }, `${e.code}, ${when(e.start_ts)}`)))) : null,
      h('section', {}, h('h3', { style: 'margin-bottom:8px' }, 'Details'), h('dl', { class: 'kv' },
        h('dt', {}, 'Camera'), h('dd', {}, p.camera), h('dt', {}, 'Time from'), h('dd', {}, p.ts_source, p.ts_original ? ` (was ${p.ts_original === 'unknown' ? 'undated' : when(p.ts_original)})` : ''),
        p.temperature_f != null && [h('dt', {}, 'Temperature'), h('dd', {}, p.temperature_f + '°F')], p.moon && [h('dt', {}, 'Moon'), h('dd', {}, p.moon)],
        p.asset && [h('dt', {}, 'Lighting'), h('dd', {}, { colour: 'Colour (daylight)', infrared: 'Infrared (low light)', unknown: 'Unknown' }[p.asset.light])],
        p.notes && [h('dt', {}, 'Notes'), h('dd', { class: 'pre' }, p.notes)]),
        h('button', { type: 'button', class: 'tight', style: 'margin-top:10px', onclick: () => save(editDetails(p)) }, 'Edit details')),
      h('section', {}, h('h3', { style: 'margin-bottom:8px' }, ups.length > 1 ? 'Original files (same photo)' : 'Original file'), ups.map((a) => h('p', { class: 'small', style: 'overflow-wrap:anywhere' },
        h('a', { href: `/media/original/${a.sha256}?download` }, 'Download'), ` ${a.original_name} · ${a.width ? `${a.width}×${a.height}, ` : ''}${size(a.bytes)}`, a.decode_status !== 'ok' && h('span', { class: 'danger' }, a.decode_status === 'truncated' ? ' · file is cut short' : ' · file is unreadable')))));
  }
  d.addEventListener('keydown', (e) => {
    if (e.target.matches('input:not([type=range]),textarea,select') || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]:not(.viewer)')) return;
    if (e.key === 'ArrowRight') go(1); else if (e.key === 'ArrowLeft') go(-1);
    else if (e.key >= '1' && e.key <= '5' && p) label(Object.keys(LABEL)[e.key - 1]); else if (e.key.toLowerCase() === 'b' && p) save(tagPhotos([p])); else return;
    e.preventDefault(); e.stopPropagation();
  });
  d.addEventListener('close', () => { release(d); if (changed || onclose?.always) onclose?.(); });
  document.body.append(d); d.showModal(); load();
}

async function editDetails(p) {
  const r = await ask({ title: 'Photo details', body: h('div', { class: 'stack' },
    field('Date and time shown on the photo', h('input', { type: 'datetime-local', step: 1, name: 'ts', value: p.ts || '' })),
    h('div', { class: 'fields' }, field('Temperature (°F)', h('input', { type: 'number', name: 'temperature_f', value: p.temperature_f ?? '' })), field('Moon', h('input', { name: 'moon', value: p.moon }))),
    field('Notes', h('textarea', { name: 'notes', value: p.notes })), h('p', { class: 'small dim' }, 'The original file and its original time are always kept.')) });
  if (!r) return false;
  const body = { notes: r.notes, moon: r.moon, temperature_f: r.temperature_f === '' ? null : +r.temperature_f };
  if (r.ts && r.ts !== p.ts) body.ts = r.ts;
  return edit('photos/' + p.id, body, 'Details saved.', 'PATCH');
}
