// The photo library, and adding photos to it.
import { el, fill, btn, pick, sheet, pl, clock, phone, api, oops } from './ui.js';
import { K, all, nm, live, mine, sl, unnamed, whole } from './data.js';
import { photo, viewer, picker } from './photo.js';
import { whoSheet } from './who.js';
import { send, progressBox, poke } from './live.js';
import { draw } from './main.js';

const clean = () => ({ n: 'bucks', b: '', y: '', m: '', c: '', lim: 48 });
let F = clean(), chosen = null;
export const leavePhotos = () => { chosen = null; };
const PER = 48;
export function library(root) {
  const set = (k) => (v) => { F = { ...F, [k]: v, lim: PER, ...(k === 'y' ? { m: '' } : {}) }; draw(); };
  let z = F.n === 'bucks' ? all.filter((a) => a.who || unnamed(a)) : F.n === 'none' ? all.filter(unnamed) : whole();
  if (F.b && F.n !== 'none') z = z.filter((a) => (F.n === 'all' ? mine(+F.b).some((o) => o.p === a.p) : a.who === +F.b));
  if (F.y) z = z.filter((a) => (F.y === 'none' ? !a.at : a.y === +F.y)); if (F.c) z = z.filter((a) => K.photos[a.p][4] === +F.c);
  const months = [...new Set(z.filter((a) => a.ts).map((a) => a.ts.slice(0, 7)))].sort().reverse(); if (F.m) z = z.filter((a) => a.ts?.startsWith(F.m));
  z = z.slice().sort((x, y) => (y.at || 0) - (x.at || 0) || x.p - y.p); const total = z.length, page = z.slice(0, F.lim), by = new Map();
  for (const a of page) { const d = a.ts?.slice(0, 10) || ''; (by.get(d) || by.set(d, []).get(d)).push(a); }
  const ys = [...new Set(all.map((a) => a.y))].filter((y) => y != null).sort((a, b) => b - a), undated = all.some((a) => !a.at);
  const title = (d) => d ? new Date(d + 'T12:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) : 'No date', cap = (a) => `${clock(a.at)}${a.who ? ` · ${nm(a.who)}` : unnamed(a) && F.n !== 'none' ? ' · Unnamed' : ''}`, mode = F.n === 'all' ? 'whole' : 'deer';
  const count = el('b', {}), who = btn('Who is this?', () => whoSheet(z.filter((a) => chosen.has(a.id)), () => { chosen = null; draw(); }), 'go');
  const groups = [...by].map(([d, a]) => ({ head: title(d), a }));
  const more = total > F.lim ? btn(`Show more of ${total.toLocaleString()}`, () => { F.lim += PER; draw(true); }, 'big') : null;
  fill(root, el('div', { class: 'head' }, el('h1', {}, 'Photos'), el('div', { class: 'bar' }, el('span', { class: 'soft' }, F.n === 'all' ? pl(total, 'photo') : `${total.toLocaleString()} of bucks`), total ? btn(chosen ? 'Done' : 'Select', () => { chosen = chosen ? null : new Set(); draw(true); }) : null)),
    el('div', { class: 'filters' }, [['bucks', 'Bucks'], ['none', 'No name yet'], ['all', 'Everything']].map(([k, t]) => el('button', { type: 'button', class: 'pill', 'aria-pressed': String(F.n === k), onclick: () => set('n')(k) }, t)), F.n !== 'none' && pick('Buck', [['', 'Any buck'], ...live().map((b) => [b, nm(b)])], F.b, set('b')), pick('Season', [['', 'Any season'], ...ys.map((y) => [y, sl(y)]), ...(undated ? [['none', 'No date']] : [])], F.y, set('y')),
      pick('Month', [['', 'Any month'], ...months.map((m) => [m, new Date(m + '-15T12:00').toLocaleDateString('en-US', { month: 'long', year: 'numeric' })])], months.includes(F.m) ? F.m : '', set('m')), K.cams.length > 1 && pick('Camera', [['', 'Any camera'], ...K.cams.map((c) => [c.id, c.name])], F.c, set('c'))),
    !total ? el('div', { class: 'done' }, el('p', { class: 'soft' }, all.length ? 'No photos match those filters.' : 'No photos yet.'), all.length ? btn('Clear filters', () => { F = clean(); draw(); }) : btn('Add photos', addSheet, 'go big'))
      : chosen ? picker(groups, chosen, () => { count.textContent = chosen.size ? `${chosen.size} selected` : 'Tap photos to select'; who.disabled = !chosen.size; }, { cap, mode }) : groups.map((g) => [el('h2', { class: 'day' }, g.head), el('div', { class: 'grid' }, g.a.map((a) => el('button', { type: 'button', class: 'tile face', onclick: () => viewer(z, z.indexOf(a), { closed: () => draw(true) }), 'aria-label': `Open photo, ${cap(a)}` }, photo(a, { cap: cap(a), mode }))))]),
    more && el('div', { class: 'more' }, more), chosen ? el('div', { class: 'foot' }, count, el('span', { class: 'sp' }), who, btn('Cancel', () => { chosen = null; draw(true); }, 'plain')) : null);
  if (more) new IntersectionObserver((es, o) => { if (es.some((e) => e.isIntersecting)) { o.disconnect(); if (more.isConnected) more.click(); } }, { rootMargin: '600px' }).observe(more);
}

export async function addSheet() {
  const input = (props) => { const i = el('input', { type: 'file', hidden: true, ...props }); i.addEventListener('change', () => { send(i.files); i.value = ''; }); return i; };
  const files = input({ multiple: true, accept: '.zip,.jpg,.jpeg,.webp,.png,.tif,.tiff' }), folder = input({ webkitdirectory: true }), path = el('input', { class: 'long', placeholder: 'C:\\Users\\You\\Downloads\\export.zip', 'aria-label': 'Path to a ZIP or folder' }), extra = el('div');
  const run = async (p) => { if (!p) return path.focus(); try { await api('import/path', { body: { path: p } }); path.value = ''; poke(); } catch (e) { oops(e); } };
  const s = sheet(el('h2', {}, 'Add photos'), el('p', { class: 'soft' }, 'Add the ZIP from your camera app, or pick photos or a folder. Camera, date and duplicates are worked out for you.'), extra,
    el('div', { class: 'drop' }, el('div', { class: 'bar mid' }, btn('Choose photos or ZIP', () => files.click(), 'go big'), phone() ? null : btn('Choose a folder', () => folder.click(), 'big')), phone() ? null : el('p', { class: 'soft gap' }, 'Or drag them anywhere onto the app.'), files, folder), progressBox(), phone() ? null : el('details', {}, el('summary', {}, 'Very large export? Give its location instead'), el('div', { class: 'row' }, path, btn('Add', () => run(path.value.trim())))),
    el('div', { class: 'bar gap' }, btn('Close', () => s.close(), 'plain'), el('span', { class: 'soft' }, 'You can close this and carry on.')));
  try { const st = await api('state'), n = st.seed.expected - st.seed.present; if (n > 0) fill(extra, el('div', { class: 'sure' }, el('span', {}, `${n.toLocaleString()} photos from your earlier catalogue aren’t on this computer. ${st.archive ? 'Their original export was found.' : 'Add the original export ZIP and each one goes back to its buck.'}`), st.archive ? btn('Add them', () => run(st.archive), 'go') : null)); } catch { /* the sheet works without it */ }
}
