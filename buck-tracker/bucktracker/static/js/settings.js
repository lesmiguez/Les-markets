// Everything that isn't about looking at bucks: backup, sorting, cameras, history.
import { el, fill, btn, api, toast, oops, sure, sheet, pl, bytes, day, clock, pick } from './ui.js';
import { K, load } from './data.js';
import { progressBox, summary } from './live.js';
import { hidden } from './bucks.js';
import { draw } from './main.js';

const work = async (b, text, f) => { const old = b.textContent; b.disabled = true; b.textContent = text; try { await f(); } catch (e) { oops(e); } finally { b.disabled = false; b.textContent = old; } };
const section = (title, sub, ...k) => el('section', { class: 'set' }, el('h2', {}, title), sub && el('p', { class: 'soft' }, sub), k);
const fold = (title, load_) => { const box = el('div', {}, el('p', { class: 'soft' }, 'One moment…')), d = el('details', {}, el('summary', {}, title), box); d.addEventListener('toggle', async () => { if (d.open) try { await load_(box); } catch (e) { fill(box, el('p', { class: 'bad' }, e.message)); } }); return d; };

export async function settings(root) {
  const [st, b] = await Promise.all([api('state'), api('backups')]), again = async () => { await load(); draw(true); }, save = async (body) => { try { await api('settings', { method: 'PATCH', body }); toast('Saved'); await again(); } catch (e) { oops(e); } };
  const restore = async (what, run) => { if (!await sure('Restore this backup?', `Your bucks, matches and notes go back to how they were in ${what}. What you have now is saved first, and no photos are deleted.`, 'Restore')) return; toast('Checking the backup and restoring…'); try { const r = await run(); toast(`Restored with ${pl(r.photos, 'photo')}. What you had before is saved as ${r.safety}.`); await again(); } catch (e) { oops(e); } };
  const file = el('input', { type: 'file', accept: '.zip', hidden: true }); file.addEventListener('change', () => { const f = file.files[0]; if (f) restore(f.name, () => api('restore', { raw: f })); file.value = ''; });
  const where = el('input', { class: 'long', value: st.settings.backup_folder, placeholder: b.folder, 'aria-label': 'Backup folder' }), gap = el('input', { type: 'number', min: 1, max: 240, value: st.settings.encounter_gap_minutes, 'aria-label': 'Minutes' }); gap.addEventListener('change', () => save({ encounter_gap_minutes: +gap.value }));
  const last = b.backups[0], gone = el('div'), months = Array.from({ length: 12 }, (_, i) => [i + 1, new Date(2000, i).toLocaleDateString('en-US', { month: 'long' })]); hidden(gone);
  fill(root, el('div', { class: 'head' }, el('h1', {}, 'Settings')), el('div', { class: 'sets' },
    section('Back up', last ? `Last backup ${day(last.at)}. One file holds every photo and every decision.` : 'You haven’t made a backup yet. One file holds every photo and every decision.', el('div', { class: 'bar gap' }, btn('Back up now', (e) => work(e.target, 'Backing up…', async () => { const r = await api('backups', { body: {} }); toast(`Backed up ${pl(r.photos, 'photo')}`); draw(true); }), 'go'), btn('Restore from a file', () => file.click()), file, btn('Check originals', (e) => work(e.target, 'Checking…', async () => { const r = await api('verify', { body: {} }); toast(r.problems.length ? `${pl(r.problems.length, 'original')} missing or changed: ${r.problems.slice(0, 3).map((p) => p.name).join(', ')}` : `All ${pl(r.checked, 'original')} are exactly as they arrived`, null, !!r.problems.length); }))),
      st.upgraded ? el('p', { class: 'soft gap' }, `This version upgraded your data and checked that every value stayed the same. The copy from before is ${st.upgraded}, in the backups folder.`) : null, b.backups.length ? el('details', {}, el('summary', {}, 'Earlier backups'), b.backups.slice(0, 15).map((x) => el('div', { class: 'row' }, el('span', { class: 'grow' }, `${day(x.at)}, ${clock(x.at)}`, el('small', {}, `${x.name}, ${bytes(x.bytes)}`)), el('a', { class: 'btn tight', href: '/api/backups/' + x.name }, 'Save a copy'), btn('Restore', () => restore(`the backup from ${day(x.at)}`, () => api(`backups/${x.name}/restore`, { body: {} })), 'tight')))) : null,
      el('details', {}, el('summary', {}, 'Where backups are saved'), el('div', { class: 'row' }, where, btn('Save', () => save({ backup_folder: where.value }))))),
    section('Finding bucks', null, progressBox(), el('div', { class: 'row' }, el('span', { class: 'grow' }, 'How careful to be', el('small', {}, 'This changes what you’re asked about. No photo is ever removed.')), pick('How careful to be', [['cautious', 'Careful, misses the least'], ['balanced', 'Balanced'], ['likely', 'Only clear antlers']], st.settings.sensitivity, (v) => save({ sensitivity: v }))),
      fold('How well suggestions are doing', learning), fold('Photos worth getting in full resolution', wanted), st.versions ? fold(`${pl(st.versions, 'pair')} that may be the same photo`, twins) : null),
    section('Seasons and visits', null, el('div', { class: 'row' }, el('span', { class: 'grow' }, 'A season starts in', el('small', {}, 'With July, January 2025 belongs to 2024–25.')), pick('Season starts in', months, st.settings.season_start_month, (v) => save({ season_start_month: +v }))), el('div', { class: 'row' }, el('span', { class: 'grow' }, 'Join photos into one visit within this many minutes'), gap)),
    section('Cameras', null, st.cameras.map((c) => el('div', { class: 'row' }, el('span', { class: 'grow' }, c.name, el('small', {}, `${c.location ? c.location + '. ' : ''}${pl(c.photos, 'photo')}${c.first_ts ? `, ${day(c.first_ts)} to ${day(c.last_ts)}` : ''}`)), btn('Edit', () => camera(c, again), 'tight')))),
    section('History', 'Every change you’ve made. Each one can be taken back.', fold('Show changes', (box) => history(box, again)), fold('Photos you’ve added', past)), Object.values(K.bucks).some((x) => x.status === 'archived') ? section('Hidden bucks', null, gone) : null,
    section('Take your data with you', null, el('div', { class: 'bar gap' }, el('a', { class: 'btn', href: '/api/export/sightings.csv' }, 'Sightings for Excel'), el('a', { class: 'btn', href: '/api/export/data.json' }, 'Everything, as JSON'))),
    el('p', { class: 'soft end-note' }, `Buck Tracker ${st.version}. Your photos and decisions are kept only on this computer, in ${st.data_dir}`)));
}
async function history(box, again) {
  const list = await api('history');
  fill(box, list.length ? list.map((x) => el('div', { class: 'row' }, el('span', { class: 'grow' }, x.summary, el('small', {}, `${day(x.at)}, ${clock(x.at)}`)), x.undone_by ? el('span', { class: 'soft' }, 'Undone') : x.action === 'undo' ? null : btn('Undo', async () => { try { await api(`history/${x.id}/undo`, { method: 'POST' }); toast('Undone.'); await history(box, again); await load(); } catch (e) { oops(e); } }, 'tight'))) : el('p', { class: 'soft' }, 'Nothing yet.'));
}
async function past(box) {
  const list = (await api('imports')).filter((i) => !['queued', 'running'].includes(i.status));
  fill(box, list.length ? list.map((i) => el('div', { class: 'row' }, el('span', { class: 'grow' }, i.source_name, el('small', {}, `${day(i.started_at)}: ${i.status === 'failed' ? i.message : summary(i)}`)), el('a', { class: 'btn tight', href: `/api/export/import-${i.id}.csv` }, 'Report'))) : el('p', { class: 'soft' }, 'Nothing yet.'));
}
async function learning(box) {
  const l = await api('learning');
  if (l.problem) return fill(box, el('p', {}, l.problem));
  fill(box, el('p', {}, l.tested ? `Tested on your own confirmed visits, the first suggestion was right ${l.first} times out of ${l.tested}, and the right buck was in the first three ${l.top3} times.` : 'There isn’t enough to test yet. Confirm at least two visits for two different bucks.'), el('p', { class: 'soft gap' }, `Learning from ${pl(l.yes, 'confirmed visit')} and ${pl(l.no, 'rejected match', 'rejected matches')}. ${l.margin != null ? 'A match is called strongest only when the lead is as clear as in tests where it was right 9 times out of 10.' : `Until ${l.needed} visits test at 9 out of 10, suggestions only put the bucks in order and never claim a match.`}`));
}
async function wanted(box) {
  const { photo } = await import('./photo.js'), { best, all } = await import('./data.js'), list = (await api('downloads')).slice(0, 30);
  const mark = async (p, state) => { try { await api('downloads', { body: { ids: [p.id], state } }); await wanted(box); } catch (e) { oops(e); } };
  fill(box, el('p', { class: 'soft gap' }, 'Your copies of these are small. Find each in your camera app by date and time, ask for the full-size photo, then add it here. It joins the small one by itself.'), list.map((p) => { const a = best(all.filter((x) => x.p === p.id)); return el('div', { class: 'row' }, a && el('span', { class: 'mini' }, photo(a)), el('span', { class: 'grow' }, `${day(p.ts)}, ${new Date(p.ts).toLocaleTimeString('en-US')}`, el('small', {}, p.why)), p.requested ? btn('Asked for, undo', () => mark(p, null), 'tight') : [btn('I’ve asked for it', () => mark(p, 'requested'), 'tight'), btn('Not needed', () => mark(p, 'skipped'), 'tight plain')]); }), list.length ? el('a', { class: 'btn gap', href: '/api/export/downloads.csv' }, 'Save as a list') : el('p', {}, 'None right now.'));
}
async function twins(box) {
  const { versions } = await api('matches'), pic = (p) => el('img', { class: 'twin', src: `/media/large/${p.asset.sha256}`, alt: `Photo from ${day(p.ts)}` });
  const say = async (v, accept) => { try { await api('versions/' + v.id, { body: { accept } }); toast(accept ? 'Counted once from now on. Both files are kept.' : 'Kept as two photos.'); await load(); await twins(box); } catch (e) { oops(e); } };
  fill(box, versions.length ? versions.map((v) => el('div', { class: 'gap' }, el('div', { class: 'twins' }, pic(v.a), pic(v.b)), v.scene && el('p', { class: 'soft' }, v.scene), el('div', { class: 'bar gap' }, btn('Same photo', () => say(v, true)), btn('Two photos', () => say(v, false))))) : el('p', { class: 'soft' }, 'All sorted.'));
}
function camera(c, again) {
  const name = el('input', { class: 'long', value: c.name, 'aria-label': 'Name' }), location = el('input', { class: 'long', value: c.location, 'aria-label': 'Location', placeholder: 'Optional' });
  const s = sheet(el('h2', {}, 'Camera'), el('div', { class: 'row' }, el('label', {}, 'Name'), name), el('div', { class: 'row' }, el('label', {}, 'Location'), location), el('div', { class: 'bar gap' }, btn('Save', async () => { try { await api('cameras/' + c.id, { method: 'PATCH', body: { name: name.value, location: location.value } }); s.close(); await again(); } catch (e) { oops(e); } }, 'go'), btn('Cancel', () => s.close(), 'plain')));
}
