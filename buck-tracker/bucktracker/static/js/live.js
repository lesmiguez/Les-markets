// Keeps every page current: uploads, the import queue, sorting progress and "something changed" notices.
import { h, fill, api, toast, plural } from './lib.js';
import { app, refreshState } from './main.js';

let now = null, timer = null, stamp = null, fresh = 0, busy = false;
const boxes = new Set(), listeners = new Set(), uploads = [];
const WORKING = ['starting', 'running', 'waiting', 'pausing'];

/** Call `fn` whenever photos, sightings or decisions change, for as long as `el` is on the page. */
export function onLive(el, fn) { listeners.add({ el, fn, seen: false }); }
/** Something was just started, so look straight away. */
export const poke = () => poll();

async function poll() {
  clearTimeout(timer);
  if (busy) { timer = setTimeout(poll, 300); return; }
  busy = true;
  try {
    now = await api('progress');
    draw();
    const active = now.imports.some((i) => i.status !== 'failed') || WORKING.includes(now.scan.state);
    if (stamp === null) stamp = now.stamp;
    else if (now.stamp !== stamp && (!active || Date.now() - fresh > 2000)) {
      stamp = now.stamp; fresh = Date.now();
      await refreshState();
      for (const l of [...listeners]) {
        if (l.el.isConnected) { l.seen = true; if (!document.querySelector('dialog[open]')) await l.fn(); } else if (l.seen || Date.now() - (l.at ||= Date.now()) > 10000) listeners.delete(l);
      }
    }
    timer = setTimeout(poll, active || uploads.length ? 1000 : 3000);
  } catch { timer = setTimeout(poll, 6000); } finally { busy = false; }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });

/* ---------- panels ---------- */
function panel(kind) { const el = h('div', { class: kind === 'mini' ? 'scan mini' : 'scan' }), b = { el, kind, was: false }; boxes.add(b); paint(b); if (!now) poll(); return el; }
export const scanPanel = (mini) => panel(mini ? 'mini' : 'scan');
export const queuePanel = () => panel('queue');
function draw() { for (const b of boxes) { if (b.was && !b.el.isConnected) { boxes.delete(b); continue; } b.was = b.el.isConnected; paint(b); } }
function paint(b) { if (b.kind === 'queue') paintQueue(b.el); else if (now) (b.kind === 'mini' ? paintMini : paintScan)(b.el, now.scan); }

const left = (s) => s < 90 ? 'about a minute left' : s < 5400 ? `about ${Math.round(s / 60)} minutes left` : `about ${(s / 3600).toFixed(1)} hours left`;
function paintMini(el, s) {
  const jobs = now.imports.filter((i) => i.status !== 'failed'), going = WORKING.includes(s.state), total = s.sorted + s.left, j = jobs.find((i) => i.status === 'running') || jobs[0];
  const bar = (t, max, value) => [h('span', {}, t), h('progress', { max, value }), h('span', { class: 'dim num' }, `${value.toLocaleString()} of ${max.toLocaleString()}`)];
  fill(el, j ? bar(jobs.length > 1 ? `Importing, ${jobs.length - 1} waiting` : 'Importing photos', j.total, j.processed) : going || s.state === 'paused' ? bar(s.state === 'paused' ? 'Sorting paused' : 'Sorting photos', total, s.sorted) : null);
}
function paintScan(el, s) {
  const going = WORKING.includes(s.state), total = s.sorted + s.left;
  if (s.problem) return fill(el, h('div', { class: 'notice warn' }, h('p', {}, h('b', {}, 'Automatic sorting is off. '), s.problem)));
  if (!going && !s.left && s.state !== 'failed') return fill(el);
  const act = (a, t) => h('button', { class: 'tight', onclick: async () => { try { await api('scan/' + a, { method: 'POST' }); } catch (e) { toast(e.message, { bad: true }); } poke(); } }, t);
  fill(el, h('div', { class: 'panel stack', style: 'gap:10px' }, h('div', { class: 'row' }, h('h3', { class: 'grow' }, s.state === 'failed' ? 'Sorting stopped' : s.state === 'paused' ? 'Sorting is paused' : s.state === 'waiting' ? 'Sorting continues after this import' : 'Sorting your photos'), going ? act('pause', 'Pause') : act('resume', s.state === 'failed' ? 'Try again' : 'Resume')),
    h('progress', { max: total, value: s.sorted, 'aria-label': 'Photos sorted' }), h('p', { class: 'small muted num' }, s.message || `${s.sorted.toLocaleString()} of ${plural(total, 'photo')} sorted${s.seconds_left != null && s.state === 'running' ? `, ${left(s.seconds_left)}` : ''}. Each photo is sorted once, and you can close the app at any time.`)));
}
export const summary = (i) => `${i.imported.toLocaleString()} new, ${plural(i.duplicate, 'duplicate')}, ${i.damaged} damaged, ${i.rejected} not imported`;
function paintQueue(el) {
  const act = (i, a, t, said) => h('button', { class: 'tight', onclick: async () => { try { await api(`imports/${i.id}/${a}`, { method: 'POST' }); if (said) toast(said); } catch (e) { toast(e.message, { bad: true }); } poke(); } }, t);
  const line = (name, text, max, value, bad, ...buttons) => h('li', {}, h('div', { class: 'row' }, h('b', { class: 'grow name' }, name), buttons), max ? h('progress', { max, value, 'aria-label': name }) : null, h('p', { class: 'small num ' + (bad ? 'danger' : 'muted') }, text));
  const items = [...(now?.imports || []).map((i) => i.status === 'failed' ? line(i.source_name, i.message, i.total, i.processed, true, act(i, 'retry', 'Continue'), act(i, 'remove', 'Remove', 'Removed. Photos already imported were kept.'))
    : i.status === 'running' ? line(i.source_name, `${i.processed.toLocaleString()} of ${plural(i.total, 'file')}: ${summary(i)}`, i.total, i.processed, false, act(i, 'remove', 'Stop', 'Stopped. Photos already imported were kept.'))
      : line(i.source_name, `Waiting its turn, ${i.processed ? `${i.processed.toLocaleString()} of ${plural(i.total, 'file')} already done` : plural(i.total, 'file')}`, 0, 0, false, act(i, 'remove', 'Remove', 'Removed from the queue.'))),
  ...uploads.map((u) => line(u.label, u.error || (u.sent ? `Copying, ${Math.floor(100 * u.sent / (u.size || 1))}%${u.note ? `. ${u.note}` : ''}` : u.note || 'Waiting to be copied'), u.size, u.sent, !!u.error, u.error && h('button', { class: 'tight', onclick: () => { u.error = ''; carry(); } }, 'Try again'), h('button', { class: 'tight', onclick: () => { u.gone = true; uploads.splice(uploads.indexOf(u), 1); draw(); } }, 'Remove')))];
  fill(el, items.length ? h('div', { class: 'panel stack', style: 'gap:10px' }, h('h3', {}, 'Import queue'), h('ul', { class: 'queue' }, items), uploads.length ? h('p', { class: 'small muted' }, 'Keep this window open until copying finishes. After that you can close it.') : null) : null);
}

/* ---------- uploads: each ZIP is its own import, loose photos go together ---------- */
const PHOTO = /\.(jpe?g|webp|png|tiff?|zip)$/i, PIECE = 8 << 20;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export function send(files, camera) {
  files = [...files].filter((f) => PHOTO.test(f.name));
  if (!files.length) return toast('No photos or ZIP files in that selection.', { bad: true });
  const zips = files.filter((f) => /\.zip$/i.test(f.name)), loose = files.filter((f) => !zips.includes(f));
  const add = (label, list, key) => key && uploads.some((u) => u.key === key) ? toast(`${label} is already in the queue.`) : uploads.push({ label, files: list, key, camera, sent: 0, size: list.reduce((n, f) => n + f.size, 0), note: '', error: '' });
  zips.forEach((f) => add(f.name, [f], `${f.name}|${f.size}|${f.lastModified}`));
  if (loose.length) add(loose.length === 1 ? loose[0].name : plural(loose.length, 'photo'), loose, null);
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
    const name = encodeURIComponent(f.webkitRelativePath || f.name);
    let at = 0;
    do {
      if (u.gone) return;
      const end = Math.min(f.size, at + PIECE);
      const { have } = await again(() => api(`import/${u.token}/file?name=${name}&index=${index}&offset=${at}`, { raw: f.slice(at, end) }));
      if (have > f.size) throw new Error('This file changed while it was being copied. Remove it and add it again.');
      at = have; u.sent = before + at; draw();
    } while (at < f.size);
    before += f.size;
  }
  if (u.gone) return;
  try { await api(`import/${u.token}/run`, { body: { camera_id: u.camera, bytes: u.size } }); } catch (e) { if (e.offline) throw e; toast(`${u.label}: ${e.message}`, { bad: true }); }
  uploads.splice(uploads.indexOf(u), 1);
}
addEventListener('beforeunload', (e) => { if (uploads.some((u) => !u.error)) e.preventDefault(); });
poll();
