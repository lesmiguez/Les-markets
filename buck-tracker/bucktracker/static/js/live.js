// Keeps pages current: copying files in, the import queue and photo sorting.
import { $, el, fill, api, btn, toast, oops, pl } from './ui.js';

export let now = null;
let timer = null, stamp = null, busy = false, changed = () => {}; const boxes = new Set(), uploads = [];
const WORKING = ['starting', 'running', 'waiting', 'pausing', 'looking closer', 'filing', 'comparing'], COMPARING = ['looking closer', 'filing', 'comparing'];
export const onNews = (f) => { changed = f; };
export const poke = () => poll();
async function poll() {
  clearTimeout(timer);
  if (busy) { timer = setTimeout(poll, 300); return; }
  busy = true;
  try {
    now = await api('progress'); draw();
    const active = now.imports.some((i) => i.status !== 'failed') || WORKING.includes(now.scan.state);
    if (stamp === null) stamp = now.stamp; else if (now.stamp !== stamp) { stamp = now.stamp; await changed(); }
    timer = setTimeout(poll, active || uploads.length ? 1500 : 4000);
  } catch { timer = setTimeout(poll, 6000); } finally { busy = false; }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });

/** What is being worked on, in one line for the top bar. */
function line() {
  const u = uploads.find((x) => !x.error), jobs = now?.imports.filter((i) => i.status !== 'failed') || [], j = jobs.find((i) => i.status === 'running') || jobs[0], s = now?.scan;
  if (u) return [`Copying ${Math.floor(100 * u.sent / (u.size || 1))}%`, u.sent / (u.size || 1)];
  if (j) return [`Adding ${j.processed.toLocaleString()} of ${j.total.toLocaleString()}`, j.processed / (j.total || 1)];
  if (s && COMPARING.includes(s.state) && !s.left) return ['Comparing antlers', s.state === 'filing' ? 1 : s.compared ?? undefined];
  if (s && WORKING.includes(s.state) && s.left) return [`Looking for bucks: ${s.left.toLocaleString()} left`, s.sorted / (s.sorted + s.left)];
  return null;
}
function draw() {
  const l = line(), w = $('#work');
  if (w) { w.hidden = !l; if (l) fill(w, el('span', {}, l[0]), el('progress', { max: 1, ...(l[1] === undefined ? {} : { value: l[1] }), 'aria-label': l[0] })); }
  for (const b of boxes) { if (b.was && !b.el.isConnected) { boxes.delete(b); continue; } b.was = b.el.isConnected; paint(b.el); }
}
export function progressBox() { const e = el('div', { class: 'jobs' }), b = { el: e, was: false }; boxes.add(b); paint(e); poke(); return e; }
const left = (s) => s < 90 ? 'about a minute left' : s < 5400 ? `about ${Math.round(s / 60)} minutes left` : `about ${(s / 3600).toFixed(1)} hours left`;
export const summary = (i) => [`${i.imported.toLocaleString()} new`, i.duplicate && `${i.duplicate.toLocaleString()} you already had`, i.damaged && `${i.damaged} damaged`, i.rejected && `${i.rejected} not photos`].filter(Boolean).join(', ');
function paint(e) {
  const act = (i, a, t) => btn(t, async () => { try { await api(`imports/${i.id}/${a}`, { method: 'POST' }); } catch (x) { oops(x); } poke(); }, 'tight');
  const job = (name, text, max, value, bad, ...b) => el('div', { class: 'job' }, el('div', { class: 'bar' }, el('b', { class: 'grow' }, name), b), max ? el('progress', { max, value, 'aria-label': name }) : null, el('p', { class: bad ? 'bad' : 'soft' }, text));
  const s = now?.scan, scan = (a, t) => btn(t, async () => { try { await api('scan/' + a, { method: 'POST' }); } catch (x) { oops(x); } poke(); }, 'tight');
  fill(e, uploads.map((u) => job(u.label, u.error || (u.sent ? `Copying, ${Math.floor(100 * u.sent / (u.size || 1))}%. ${u.note || 'Keep this window open until copying finishes.'}` : u.note || 'Waiting to be copied'), u.size, u.sent, !!u.error, u.error && btn('Try again', () => { u.error = ''; carry(); }, 'tight'), btn('Remove', () => { u.gone = true; uploads.splice(uploads.indexOf(u), 1); draw(); }, 'tight'))),
    (now?.imports || []).map((i) => i.status === 'failed' ? job(i.source_name, i.message, i.total, i.processed, true, act(i, 'retry', 'Continue'), act(i, 'remove', 'Remove')) : i.status === 'running' ? job(i.source_name, `${i.processed.toLocaleString()} of ${pl(i.total, 'file')}: ${summary(i)}`, i.total, i.processed, false, act(i, 'remove', 'Stop')) : job(i.source_name, 'Waiting its turn', 0, 0, false, act(i, 'remove', 'Remove'))),
    s && COMPARING.includes(s.state) && !s.left ? job('Comparing antlers', 'All photos are sorted. Matching bucks across visits and filing the ones it is confident about. You can close the app at any time; it carries on where it stopped.', s.compared == null ? 0 : 1, s.compared) : null,
    s?.problem ? job('Automatic sorting is off', s.problem, 0, 0, true) : s && (s.left || s.state === 'failed') ? job(s.state === 'paused' ? 'Sorting is paused' : s.state === 'failed' ? 'Sorting stopped' : 'Looking for bucks', s.message || `${s.sorted.toLocaleString()} of ${pl(s.sorted + s.left, 'photo')}${s.seconds_left != null && s.state === 'running' ? `, ${left(s.seconds_left)}` : ''}. You can close the app at any time; it carries on where it stopped.`, s.sorted + s.left, s.sorted, s.state === 'failed', WORKING.includes(s.state) ? scan('pause', 'Pause') : scan('resume', s.state === 'failed' ? 'Try again' : 'Resume')) : null);
}

/* ---------- copying files in: each ZIP is its own import, loose photos go together ---------- */
const PHOTO = /\.(jpe?g|webp|png|tiff?|zip)$/i, PIECE = 8 << 20, wait = (ms) => new Promise((r) => setTimeout(r, ms));
export function send(files) {
  files = [...files].filter((f) => PHOTO.test(f.name));
  if (!files.length) return toast('No photos or ZIP files in that selection.', null, true);
  const zips = files.filter((f) => /\.zip$/i.test(f.name)), loose = files.filter((f) => !zips.includes(f));
  const add = (label, list, key) => key && uploads.some((u) => u.key === key) ? toast(`${label} is already being added.`) : uploads.push({ label, files: list, key, sent: 0, size: list.reduce((n, f) => n + f.size, 0), note: '', error: '' });
  zips.forEach((f) => add(f.name, [f], `${f.name}|${f.size}|${f.lastModified}`));
  if (loose.length) add(loose.length === 1 ? loose[0].name : pl(loose.length, 'photo'), loose, null);
  draw(); carry();
}
let carrying = false;
async function carry() {
  if (carrying) return;
  carrying = true;
  try { for (let u; (u = uploads.find((x) => !x.error));) { try { await copy(u); } catch (e) { u.error = e.message; } draw(); poke(); } } finally { carrying = false; }
}
async function copy(u) {
  // A dropped connection is waited out; only a real refusal stops this file, and the others still go ahead.
  const again = async (f) => { for (let n = 0; ; n++) { try { const r = await f(); u.note = ''; return r; } catch (e) { if (!e.offline || n >= 12) throw e; u.note = 'Connection lost, trying again'; draw(); await wait(Math.min(15000, 1000 * 2 ** n)); } } };
  if (!u.token) u.token = (await again(() => api('import/begin', { body: { key: u.key } }))).token;
  let before = 0;
  for (const [index, f] of u.files.entries()) {
    const name = encodeURIComponent(f.webkitRelativePath || f.name); let at = 0;
    do {
      if (u.gone) return;
      const { have } = await again(() => api(`import/${u.token}/file?name=${name}&index=${index}&offset=${at}`, { raw: f.slice(at, Math.min(f.size, at + PIECE)) }));
      if (have > f.size) throw new Error('This file changed while it was being copied. Remove it and add it again.');
      at = have; u.sent = before + at; draw();
    } while (at < f.size);
    before += f.size;
  }
  if (u.gone) return;
  try { await api(`import/${u.token}/run`, { body: { bytes: u.size } }); } catch (e) { if (e.offline) throw e; toast(`${u.label}: ${e.message}`, null, true); }
  uploads.splice(uploads.indexOf(u), 1);
}
addEventListener('beforeunload', (e) => { if (uploads.some((u) => !u.error)) e.preventDefault(); });
