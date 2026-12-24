// Import, activity, settings and backup pages.
import { h, fill, svg, api, edit, ask, toast, day, when, time, bname, plural, size, empty, mapSelect, opts, field, select } from './lib.js';
import { label as seasonLabel, historyList } from './bucks.js';
import { scanPanel, pokeScan } from './identify.js';
import { app, reload, refreshState } from './main.js';

const PHOTO = /\.(jpe?g|webp|png|tiff?|zip)$/i;
let polling = false;

export async function imports(root) {
  const log = h('div'), cam = mapSelect(new Map([['', 'Detect from the photos'], ...app.cameras.map((c) => [String(c.id), c.name]), ['new', 'Add a new camera…']]), '', async (e) => { if (e.target.value === 'new') { e.target.value = ''; await addCamera(); } }, 'Camera');
  const status = h('div'), camera = () => +cam.value || null;
  const send = async (files) => {
    files = [...files].filter((f) => PHOTO.test(f.name));
    if (!files.length) return toast('No photos or ZIP files in that selection.', { bad: true });
    try {
      const { token } = await api('import/begin', { body: {} });
      const bar = h('progress', { max: files.length, value: 0 }), text = h('p');
      fill(status, h('div', { class: 'panel stack' }, text, bar));
      for (const [i, f] of files.entries()) { text.textContent = `Copying ${f.name} (${i + 1} of ${files.length})`; await api(`import/${token}/file?name=${encodeURIComponent(f.webkitRelativePath || f.name)}`, { raw: f }); bar.value = i + 1; }
      await api(`import/${token}/run`, { body: { camera_id: camera() } });
      watch();
    } catch (e) { toast(e.message, { bad: true }); fill(status); }
  };
  const fromPath = async (path) => { try { await api('import/path', { body: { path, camera_id: camera() } }); watch(); } catch (e) { toast(e.message, { bad: true }); } };
  const watch = async () => {
    if (polling) return;
    polling = true;
    try {
      for (;;) {
        const [i] = await api('imports');
        if (!i || i.status !== 'running') { if (status.isConnected) { fill(status); await refreshState(); draw(); pokeScan(); if (i) toast(i.status === 'complete' ? `Import finished: ${summary(i)}.` : i.message, { bad: i.status !== 'complete' }); } break; }
        fill(status, h('div', { class: 'panel stack' }, h('p', {}, `Importing ${i.source_name}: ${i.processed.toLocaleString()} of ${i.total.toLocaleString()}`), h('progress', { max: i.total, value: i.processed }), h('p', { class: 'muted small' }, `${summary(i)}. You can keep using the tracker while this runs.`)));
        await new Promise((r) => setTimeout(r, 500));
      }
    } catch (e) { toast(e.message, { bad: true }); } finally { polling = false; }
  };
  const draw = async () => {
    const all = await api('imports');
    fill(log, all.length ? h('div', { class: 'table-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, ['Imported', 'Source', 'Photos from', 'New', 'Duplicates', 'Damaged', 'Not imported', ''].map((t, n) => h('th', { class: n > 2 && n < 7 ? 'r' : '' }, t)))), h('tbody', {}, all.map((i) => h('tr', {}, h('td', {}, when(i.started_at)),
      h('td', { style: 'overflow-wrap:anywhere' }, i.source_name, i.is_catalogued_archive && h('div', { class: 'small muted' }, 'Verified as your original REVEAL export'), i.catalogue_matched ? h('div', { class: 'small muted' }, `${plural(i.catalogue_matched, 'photo')} matched the earlier catalogue`) : null, i.status !== 'complete' && h('div', { class: 'small danger' }, i.status === 'running' ? 'Running' : i.message)),
      h('td', {}, i.date_min ? `${day(i.date_min)} – ${day(i.date_max)}` : '—'), [i.imported, i.duplicate, i.damaged, i.rejected].map((n) => h('td', { class: 'r' }, n.toLocaleString())),
      h('td', {}, h('div', { class: 'row' }, i.damaged + i.rejected > 0 && h('button', { class: 'tight', onclick: () => problems(i) }, 'Problems'), h('a', { class: 'btn tight', href: `/api/export/import-${i.id}.csv` }, 'Report'))))))) ) : h('p', { class: 'muted' }, 'No imports yet.'));
  };
  const input = (props) => { const i = h('input', { type: 'file', hidden: true, onchange: () => { send(i.files); i.value = ''; }, ...props }); return i; };
  const files = input({ multiple: true, accept: '.zip,.jpg,.jpeg,.webp,.png,.tif,.tiff' }), dir = input({ webkitdirectory: true });
  const drop = h('div', { class: 'drop', ondragover: (e) => { e.preventDefault(); drop.classList.add('over'); }, ondragleave: () => drop.classList.remove('over'), ondrop: (e) => { e.preventDefault(); drop.classList.remove('over'); send(e.dataTransfer.files); } },
    h('h2', {}, 'Drop REVEAL ZIPs or photos here'), h('p', { class: 'muted' }, 'Your original files are copied, never changed. Exact duplicates are skipped.'), h('div', { class: 'row' }, h('button', { class: 'primary', onclick: () => files.click() }, 'Choose files'), h('button', { onclick: () => dir.click() }, 'Choose a folder')), files, dir);
  const path = h('input', { placeholder: 'C:\\Users\\You\\Downloads\\export.zip', class: 'grow', 'aria-label': 'Full path to a ZIP or folder' });
  fill(root, h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'Import photos'))), h('div', { class: 'stack' }, archiveNotice(fromPath), field('Camera', cam), drop,
    h('details', {}, h('summary', {}, 'Import from a path on this computer (fastest for very large exports)'), h('div', { class: 'row', style: 'margin-top:8px' }, path, h('button', { onclick: () => fromPath(path.value) }, 'Import'))), status, scanPanel()),
  h('section', { class: 'section' }, h('header', {}, h('h2', {}, 'Past imports'), app.sightings.identify ? h('a', { href: '#/review/bucks' }, `Identify ${plural(app.sightings.identify, 'buck sighting')}`) : null), log));
  await draw();
  if ((await api('imports'))[0]?.status === 'running') watch();
}
const summary = (i) => `${i.imported.toLocaleString()} new, ${plural(i.duplicate, 'duplicate')}, ${i.damaged} damaged, ${i.rejected} not imported`;
async function problems(i) {
  const list = await api(`imports/${i.id}/problems`);
  await ask({ title: 'Files with problems', ok: 'Done', wide: true, body: h('div', { class: 'stack' }, h('p', { class: 'muted' }, 'Damaged photos are kept exactly as they arrived. Files that weren’t imported were left alone.'), h('div', { class: 'table-wrap' }, h('table', {}, h('tbody', {}, list.map((x) => h('tr', {}, h('td', { style: 'overflow-wrap:anywhere' }, x.name), h('td', {}, x.result === 'damaged' ? 'Damaged, kept' : 'Not imported'), h('td', { class: 'muted' }, x.detail)))))) ) });
}
/** Explains the one thing missing from a fresh install: the 1,000 original photos. */
export function archiveNotice(run) {
  const s = app.seed;
  if (!s.expected || s.present >= s.expected) return null;
  const left = s.expected - s.present;
  return h('div', { class: 'notice' }, h('p', {}, h('b', {}, `${left.toLocaleString()} catalogued photos aren’t on this computer yet. `), app.archive ? 'Your original REVEAL export was found beside the app.' : 'Import your original tactacam-reveal-export.zip and each one will attach to its existing profile and encounter.'),
    run ? app.archive && h('button', { class: 'primary', onclick: () => run(app.archive) }, 'Import it now') : h('a', { class: 'btn primary', href: '#/import' }, 'Go to Import'));
}
async function addCamera() {
  const r = await ask({ title: 'Add a camera', ok: 'Add camera', body: h('div', { class: 'stack' }, field('Name', h('input', { name: 'name', required: true })), field('Location (optional)', h('input', { name: 'location' }))) });
  if (!r) return;
  try { await api('cameras', { body: r }); toast('Camera added.'); await reload(); } catch (e) { toast(e.message, { bad: true }); }
}

/* ---------- activity ---------- */
const COLOR = { confirmed: 'var(--confirmed)', probable: 'var(--probable)' };
let tip;
function hover(text) { return { onpointermove: (e) => { tip ||= document.body.appendChild(h('div', { class: 'tip' })); tip.hidden = false; tip.textContent = text; const w = tip.offsetWidth; tip.style.left = Math.min(innerWidth - w - 8, e.clientX + 14) + 'px'; tip.style.top = e.clientY - tip.offsetHeight - 10 + 'px'; }, onpointerleave: () => { if (tip) tip.hidden = true; } }; }
export const hideTip = () => { if (tip) tip.hidden = true; };

function columns(data, name) {
  const W = 640, H = 220, L = 30, B = 26, T = 14, max = Math.max(1, ...data.map((d) => d.confirmed + d.probable)), step = Math.max(1, Math.ceil(max / 4)), top = Math.ceil(max / step) * step;
  const y = (v) => T + (H - T - B) * (1 - v / top), slot = (W - L) / data.length, w = Math.min(24, slot * .7), g = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': name });
  for (let v = 0; v <= top; v += step) g.append(svg('line', { x1: L, x2: W, y1: y(v), y2: y(v), stroke: 'var(--line)' }), svg('text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end' }, String(v)));
  const every = Math.ceil(data.length / 8);
  data.forEach((d, i) => {
    const x = L + slot * i + (slot - w) / 2; let at = 0;
    const parts = ['confirmed', 'probable'].filter((k) => d[k]);
    parts.forEach((k, n) => { const y1 = y(at) - (n ? 2 : 0), y0 = y(at += d[k]), hh = Math.max(1, y1 - y0), r = n === parts.length - 1 ? Math.min(4, hh, w / 2) : 0; g.append(svg('path', { d: `M${x},${y1}V${y0 + r}q0,${-r} ${r},${-r}H${x + w - r}q${r},0 ${r},${r}V${y1}Z`, fill: COLOR[k] })); });
    if (i % every === 0) g.append(svg('text', { x: L + slot * i + slot / 2, y: H - 8, 'text-anchor': 'middle' }, d.short));
    g.append(svg('rect', { class: 'hit', x: L + slot * i, y: T, width: slot, height: H - T - B, ...hover(`${d.name}\n${d.confirmed} confirmed, ${d.probable} probable${d.note ? '\n' + d.note : ''}`) }));
  });
  return h('div', { class: 'stack', style: 'gap:10px' }, h('div', { class: 'legend' }, ['confirmed', 'probable'].map((k) => h('span', {}, h('i', { style: `background:${COLOR[k]}` }), k[0].toUpperCase() + k.slice(1)))), h('div', { class: 'chart' }, g),
    h('details', {}, h('summary', {}, 'Show as a table'), h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'When'), h('th', { class: 'r' }, 'Confirmed'), h('th', { class: 'r' }, 'Probable'))), h('tbody', {}, data.filter((d) => d.confirmed || d.probable).map((d) => h('tr', {}, h('td', {}, d.name), h('td', { class: 'r' }, d.confirmed), h('td', { class: 'r' }, d.probable)))))));
}
export function coverageGrid(cov) {
  if (!cov.length) return empty('No dated photos imported yet.');
  const start = +app.settings.season_start_month, key = {}, cams = [...new Set(cov.map((c) => c.camera))];
  for (const c of cov) { const [y, m] = c.day.split('-').map(Number), s = m >= start ? y : y - 1; const k = `${c.camera}|${s}|${m}`; (key[k] ||= { n: 0, d: 0 }); key[k].n += c.photos; key[k].d++; }
  const years = cov.map((c) => { const [y, m] = c.day.split('-').map(Number); return m >= start ? y : y - 1; }), lo = Math.min(...years), hi = Math.max(...years), months = Array.from({ length: 12 }, (_, i) => (start - 1 + i) % 12 + 1);
  const mname = (m) => new Date(2000, m - 1).toLocaleDateString('en-US', { month: 'short' });
  return h('div', { class: 'stack' }, cams.map((cam) => h('div', { class: 'table-wrap' }, h('div', { class: 'months' }, h('span', {}, h('b', {}, cam)), months.map((m) => h('span', {}, mname(m))), Array.from({ length: hi - lo + 1 }, (_, i) => hi - i).map((s) => [h('span', { class: 'lab' }, seasonLabel(s)), months.map((m) => { const v = key[`${cam}|${s}|${m}`], t = `${mname(m)} ${m >= start ? s : s + 1}: ${v ? `${plural(v.n, 'photo')} on ${plural(v.d, 'day')}` : 'no photos imported'}`; return h('i', { class: v ? 'on' : '', role: 'img', 'aria-label': t, ...hover(t) }); })])))));
}
export async function activity(root, query) {
  const f = { camera: '', buck: query.buck || '', from: '', to: '' }, out = h('div');
  const load = async () => {
    const r = await api('activity?' + new URLSearchParams(Object.fromEntries(Object.entries(f).filter(([, v]) => v)))), v = r.visits, n = (s) => v.filter((x) => x.state === s).length;
    const hours = Array.from({ length: 24 }, (_, i) => { const t = (x) => `${(x + 11) % 12 + 1} ${x % 24 < 12 ? 'AM' : 'PM'}`; return { name: `${t(i)} to ${t((i + 1) % 24)}`, short: t(i).replace(' ', '').toLowerCase(), confirmed: 0, probable: 0 }; });
    v.forEach((x) => { hours[+x.at.slice(11, 13)][x.state]++; });
    const covered = {}; r.coverage.forEach((c) => { covered[c.day] = (covered[c.day] || 0) + c.photos; });
    const daily = [...new Set([...v.map((x) => x.at.slice(0, 10)), ...Object.keys(covered)])].sort().map((d) => ({ name: day(d), short: day(d, false), confirmed: v.filter((x) => x.state === 'confirmed' && x.at.startsWith(d)).length, probable: v.filter((x) => x.state === 'probable' && x.at.startsWith(d)).length, note: covered[d] ? `${plural(covered[d], 'photo')} imported` : 'Catalogued, photos not imported yet' }));
    const light = { colour: 'Daylight (colour)', infrared: 'Low light (infrared)', both: 'Both', unknown: 'lighting unknown' };
    fill(out, v.length ? [h('div', { class: 'stats' }, h('div', {}, h('b', {}, n('confirmed')), h('span', {}, 'confirmed visits')), h('div', {}, h('b', {}, n('probable')), h('span', {}, 'probable visits')), Object.entries(light).map(([k, t]) => { const c = v.filter((x) => x.light === k).length; return c ? h('div', {}, h('b', {}, c), h('span', {}, t)) : null; })),
      h('div', { class: 'two section' }, h('section', { class: 'stack' }, h('h2', {}, 'Time of day'), columns(hours, 'Visits by hour of day')), h('section', { class: 'stack' }, h('h2', {}, 'Visits on days with photos'), columns(daily.slice(-31), 'Visits by day'), daily.length > 31 && h('p', { class: 'small dim' }, 'Showing the latest 31 days with photos. Use the dates above for others.')))] : empty('No identified visits match those filters.'),
    h('section', { class: 'section' }, h('header', {}, h('h2', {}, 'When this camera data exists'), h('p', {}, 'Filled months have imported photos. In empty months there is simply no data, so nothing can be said about where a buck was.')), coverageGrid(r.coverage)));
  };
  const set = (k) => (e) => { f[k] = e.target.value; load().catch((x) => toast(x.message, { bad: true })); };
  fill(root, h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'Activity'), h('p', {}, `One visit is one buck at one camera, with gaps under ${app.settings.encounter_gap_minutes} minutes joined. A burst of photos counts once.`))),
    h('div', { class: 'filters' }, mapSelect(new Map([['', 'All bucks'], ...app.bucks.map((b) => [String(b.id), bname(b)])]), f.buck, set('buck'), 'Buck'), mapSelect(opts(app.cameras, 'All cameras'), '', set('camera'), 'Camera'), h('label', { class: 'row muted small' }, 'From', h('input', { type: 'date', onchange: set('from') })), h('label', { class: 'row muted small' }, 'To', h('input', { type: 'date', onchange: set('to') }))), out);
  await load();
}

/* ---------- settings ---------- */
export async function settings(root) {
  const [b, history] = await Promise.all([api('backups'), api('history')]), busy = async (btn, text, f) => { const old = btn.textContent; btn.disabled = true; btn.textContent = text; try { await f(); } catch (e) { toast(e.message, { bad: true }); } finally { btn.disabled = false; btn.textContent = old; } };
  const restore = async (what, go) => { const r = await ask({ title: 'Restore this backup?', ok: 'Restore', danger: true, body: h('p', {}, `Your profiles, tags and notes will go back to how they were in ${what}. A safety backup of what you have now is made first, and no photos are deleted.`) }); if (!r) return; toast('Checking and restoring…'); try { const x = await go(); toast(`Restored with ${plural(x.photos, 'photo')}. Your previous data is saved as ${x.safety}.`); reload(); } catch (e) { toast(e.message, { bad: true }); } };
  const file = h('input', { type: 'file', accept: '.zip', hidden: true, onchange: () => { const f = file.files[0]; if (f) restore(f.name, () => api('restore', { raw: f })); file.value = ''; } });
  const save = async (body) => { try { await api('settings', { method: 'PATCH', body }); toast('Setting saved.'); reload(); } catch (e) { toast(e.message, { bad: true }); } };
  const folder = h('input', { value: app.settings.backup_folder, placeholder: b.folder, class: 'grow', 'aria-label': 'Backup folder' });
  const months = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i + 1, new Date(2000, i).toLocaleDateString('en-US', { month: 'long' })]));
  fill(root, h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'Settings and backup'))),
    h('section', {}, h('div', { class: 'section', style: 'margin:0' }, h('header', {}, h('h2', {}, 'Backup'), h('p', {}, 'Each backup is one ZIP with every original photo and all your work, checked after it is written. Copy one to a USB drive to be safe, or restore it on another Surface.')),
      h('div', { class: 'row' }, h('button', { class: 'primary', onclick: (e) => busy(e.target, 'Backing up…', async () => { const r = await api('backups', { body: {} }); toast(`Backup saved with ${plural(r.photos, 'photo')}.`); reload(); }) }, 'Back up now'), h('button', { onclick: () => file.click() }, 'Restore from a file'), file, h('button', { onclick: (e) => busy(e.target, 'Checking…', async () => { const r = await api('verify', { body: {} }); toast(r.problems.length ? `${plural(r.problems.length, 'original')} missing or changed: ${r.problems.slice(0, 3).map((p) => p.name).join(', ')}` : `All ${plural(r.checked, 'original')} intact.`, { bad: r.problems.length }); }) }, 'Check originals')),
      b.backups.length ? h('div', { class: 'table-wrap', style: 'margin-top:14px' }, h('table', {}, h('tbody', {}, b.backups.slice(0, 12).map((x) => h('tr', {}, h('td', {}, when(x.at)), h('td', { class: 'muted' }, x.name), h('td', { class: 'r' }, size(x.bytes)), h('td', {}, h('div', { class: 'row' }, h('a', { class: 'btn tight', href: '/api/backups/' + x.name }, 'Save a copy'), h('button', { class: 'tight', onclick: () => restore(x.name, () => api(`backups/${x.name}/restore`, { body: {} })) }, 'Restore')))))))) : h('p', { class: 'muted', style: 'margin-top:14px' }, 'No backups yet.'),
      h('div', { class: 'row', style: 'margin-top:14px' }, h('span', { class: 'muted' }, 'Save backups to'), folder, h('button', { onclick: () => save({ backup_folder: folder.value }) }, 'Save folder')))),
    h('section', { class: 'section' }, h('header', {}, h('h2', {}, 'Cameras'), h('button', { onclick: addCamera }, 'Add camera')), h('div', { class: 'table-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, ['Name', 'Location', 'Camera ID', 'Photos', 'First to last', ''].map((t, i) => h('th', { class: i === 3 ? 'r' : '' }, t)))), h('tbody', {}, app.cameras.map((c) => h('tr', {}, h('td', {}, c.name), h('td', {}, c.location || '—'), h('td', { class: 'num muted' }, c.source_id || '—'), h('td', { class: 'r' }, c.photos.toLocaleString()), h('td', {}, c.first_ts ? `${day(c.first_ts)} – ${day(c.last_ts)}` : '—'), h('td', {}, h('button', { class: 'tight', onclick: () => editCamera(c) }, 'Edit')))))))),
    h('section', { class: 'section' }, h('header', {}, h('h2', {}, 'Seasons and grouping')), h('div', { class: 'fields', style: 'max-width:560px' }, field('Season starts in', select('m', months, app.settings.season_start_month, (e) => save({ season_start_month: +e.target.value }))), field('Join photos within (minutes)', h('input', { type: 'number', min: 1, max: 240, value: app.settings.encounter_gap_minutes, onchange: (e) => save({ encounter_gap_minutes: +e.target.value }) }))), h('p', { class: 'small dim', style: 'margin-top:8px' }, 'With July, January 2025 belongs to the 2024–25 season. Exact dates never change.')),
    h('section', { class: 'section' }, h('header', {}, h('h2', {}, 'Finding bucks'), h('a', { href: '#/review/learning' }, 'How well suggestions are doing')), scanPanel(), h('div', { style: 'max-width:560px;margin-top:12px' }, field('How careful to be', select('sensitivity', { cautious: 'Cautious: keep anything that could be a buck (recommended)', balanced: 'Balanced: fewer photos to check, may miss a few bucks', likely: 'Strict: only clear antlers' }, app.settings.sensitivity, (e) => save({ sensitivity: e.target.value })))), h('p', { class: 'small dim', style: 'margin-top:8px' }, 'This changes which list a photo appears in. Every photo stays in All photos whatever you choose, and your own answers are kept.')),
    h('section', { class: 'section' }, h('header', {}, h('h2', {}, 'Export')), h('div', { class: 'row' }, h('a', { class: 'btn', href: '/api/export/sightings.csv' }, 'Sightings for Excel (CSV)'), h('a', { class: 'btn', href: '/api/export/data.json' }, 'All data (JSON)'))),
    h('section', { class: 'section' }, h('header', {}, h('h2', {}, 'Change history'), h('p', {}, 'Every identity decision, newest first.')), historyList(history)),
    h('section', { class: 'section' }, h('p', { class: 'small dim', style: 'overflow-wrap:anywhere' }, `Buck Tracker ${app.version}. Data is stored only on this computer in ${app.data_dir}`)));
}
async function editCamera(c) {
  const r = await ask({ title: 'Edit camera', body: h('div', { class: 'stack' }, field('Name', h('input', { name: 'name', value: c.name, required: true })), field('Location', h('input', { name: 'location', value: c.location })), field('Time zone, if you know it', h('input', { name: 'timezone', value: c.timezone })), field('Notes', h('textarea', { name: 'notes', value: c.notes }))) });
  if (!r) return;
  try { await api('cameras/' + c.id, { method: 'PATCH', body: r }); toast('Camera saved.'); reload(); } catch (e) { toast(e.message, { bad: true }); }
}
