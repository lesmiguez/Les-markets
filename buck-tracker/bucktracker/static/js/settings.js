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
      filing(), enhancedBox(),
      fold('How accurate is it on my bucks?', accuracy), fold('How well suggestions are doing', learning), fold('Photos worth getting in full resolution', wanted), st.versions ? fold(`${pl(st.versions, 'pair')} that may be the same photo`, twins) : null),
    section('Seasons and visits', null, el('div', { class: 'row' }, el('span', { class: 'grow' }, 'A season starts in', el('small', {}, 'With July, January 2025 belongs to 2024–25.')), pick('Season starts in', months, st.settings.season_start_month, (v) => save({ season_start_month: +v }))), el('div', { class: 'row' }, el('span', { class: 'grow' }, 'Join photos into one visit within this many minutes'), gap)),
    section('Cameras', null, weatherBox(), st.cameras.map((c) => el('div', { class: 'row' }, el('span', { class: 'grow' }, c.name, el('small', {}, `${c.location ? c.location + '. ' : ''}${pl(c.photos, 'photo')}${c.first_ts ? `, ${day(c.first_ts)} to ${day(c.last_ts)}` : ''}`)), btn('Edit', () => camera(c, again), 'tight')))),
    section('History', 'Every change you’ve made. Each one can be taken back.', fold('Show changes', (box) => history(box, again)), fold('Photos you’ve added', past)), Object.values(K.bucks).some((x) => x.status === 'archived') ? section('Hidden bucks', null, gone) : null,
    section('Take your data with you', null, el('div', { class: 'bar gap' }, el('a', { class: 'btn', href: '/api/export/sightings.csv' }, 'Sightings for Excel'), el('a', { class: 'btn', href: '/api/export/data.json' }, 'Everything, as JSON'))),
    st.windowless ? section('Close Buck Tracker', 'It keeps running quietly after you shut its window, so sorting can finish. Everything is saved as you go.', el('div', { class: 'bar gap' }, btn('Close Buck Tracker', async () => { if (!await sure('Close Buck Tracker?', 'Sorting stops and picks up where it left off next time.', 'Close it')) return; await api('quit', { body: {} }).catch(() => {}); fill(document.body, el('p', { class: 'soft', style: 'padding:40px 24px;font-size:18px' }, 'Buck Tracker is closed. You can shut this window.')); setTimeout(() => window.close(), 600); }))) : null,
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

/** Filing by itself: on, off, and taking it back. */
function filing() {
  const box = el('div', {}), say = async (to, message) => { try { await api('filing/' + to, { body: {} }); toast(message); await load(); await show(); } catch (e) { oops(e); } };
  const show = async () => {
    const f = await api('filing');
    fill(box, el('div', { class: 'row' }, el('span', { class: 'grow' }, 'File confident matches by itself', el('small', {}, f.on ? `${pl(f.photos, 'photo')} filed so far, always marked AI-identified.${f.held ? ` ${pl(f.held, 'visit')} you took back ${f.held === 1 ? 'is' : 'are'} left alone.` : ''}` : 'Off. Every match waits for you.')),
      pick('File confident matches by itself', [['on', 'On'], ['off', 'Off']], f.on ? 'on' : 'off', (v) => say(v, v === 'on' ? 'On. It looks again in a moment.' : 'Off. What’s already filed stays until you take it back.')), f.on && f.held ? btn('File those too', () => say('on', 'It looks again in a moment.'), 'tight') : null,
      f.photos ? btn('Take it all back', async () => { if (await sure('Take back everything the app filed?', 'Your own answers stay. These visits then wait for you.', 'Take it back')) say('take-back', 'Taken back'); }, 'tight') : null));
  };
  show().catch(() => {}); return box;
}
/** A test on this person's own confirmed bucks. */
async function accuracy(box) {
  const f = await api('filing'), r = f.accuracy;
  if (f.problem) return fill(box, el('p', {}, f.problem));
  if (f.testing != null) { fill(box, el('p', {}, `Testing, ${Math.round(f.testing * 100)}% done. You can leave this page.`)); return void setTimeout(() => box.isConnected && accuracy(box), 3000); }
  const n = r && r.right + r.wrong;
  fill(box, el('p', { class: 'soft' }, 'The app forgets one of your confirmed bucks completely, then sorts all his visits again as if it had never seen him. It does that for each buck and compares the result with your answers. Nothing you’ve filed is changed.'),
    r ? (r.visits ? [el('div', { class: 'nums' }, [[n ? `${Math.floor(r.right / n * 100)}%` : 'None', 'of its matches were right', n ? `${r.right} of ${n} checkable pairs` : 'It filed too few to check'], [`${Math.round(r.filed / r.visits * 100)}%`, 'filed without asking', `${r.filed} of ${pl(r.visits, 'visit')}`], [r.mixed, 'groups mixing two bucks', `${pl(r.bucks, 'buck')} tested, ${day(r.at)}`]].map(([a, b, c]) => el('div', {}, el('b', {}, a), el('span', {}, b), el('small', {}, c)))), n < 60 ? el('p', { class: 'soft gap' }, 'That’s still a small test. It gets more reliable with every buck you confirm in several visits.') : null] : el('p', { class: 'gap' }, 'There isn’t enough to test yet. Confirm a buck with a good rack in at least two visits of the same season.')) : null,
    el('div', { class: 'bar gap' }, btn(r ? 'Test again' : 'Run the test', async () => { try { await api('filing/test', { body: {} }); await accuracy(box); } catch (e) { oops(e); } }), el('span', { class: 'soft' }, 'Takes a few minutes.')));
}

/** Enhanced recognition: what it sends, what it costs, and the switch. Off until the person agrees. */
function weatherBox() {
  const box = el('div');
  const show = async () => {
    const w = await api('weather'), busy = w.state === 'fetching', placed = w.cameras.some((c) => c.latitude != null);
    const line = !placed ? 'Not set up. Say where the camera is to see sun and moon times, and weather if you want it.' : !w.on ? 'Sun and moon are worked out on this computer. Weather history is off, and nothing is sent anywhere.'
      : busy ? 'Fetching weather history…' : `On. ${pl(w.days, 'day')} of weather saved${w.waiting ? `, ${w.waiting} still to fetch` : ''}.`;
    fill(box, el('div', { class: 'row' }, el('span', { class: 'grow' }, 'Weather, pressure and moon', el('small', {}, line), w.on && w.message ? el('small', { class: 'bad' }, w.message) : null), btn(placed ? 'Change' : 'Set up', () => weatherSetup(show), 'tight')));
    if (busy) setTimeout(() => box.isConnected && show().catch(() => {}), 3000);
  };
  show().catch(() => {}); return box;
}
export async function weatherSetup(again) {
  const w = await api('weather'), note = el('p', { class: 'bad', role: 'alert' }), num = (v) => v == null ? '' : String(v);
  const ins = w.cameras.map((c) => ({ id: c.id, lat: el('input', { class: 'coord', inputmode: 'text', value: num(c.latitude), placeholder: '38.5731', 'aria-label': `${c.name}: latitude` }), lon: el('input', { class: 'coord', inputmode: 'text', value: num(c.longitude), placeholder: '-92.1735', 'aria-label': `${c.name}: longitude` }) }));
  const send = async (on, message) => { try { await api('weather', { body: { cameras: ins.map((c) => ({ id: c.id, latitude: c.lat.value.trim(), longitude: c.lon.value.trim() })), ...(on == null ? {} : { on }) } }); s.close(); toast(message); await again(); setTimeout(() => again().catch(() => {}), 2500); } catch (x) { note.textContent = x.message; } };
  const s = sheet(el('h2', {}, 'Weather, pressure and moon'),
    el('p', { class: 'gap' }, 'Sunrise, sunset, moonrise, moonset and the moon’s phase are worked out on this computer from the camera’s place. Hourly temperature, humidity, rain, wind, cloud and barometric pressure for the days your camera was working come from Open-Meteo, a free weather archive.'),
    el('h3', { class: 'gap' }, 'What is sent'), el('p', { class: 'soft gap' }, 'Only with weather history on: the camera’s place rounded to about a kilometre, and the dates. No photos, bucks, camera names or the exact spot. Each day is fetched once and kept on this computer.'),
    el('h3', { class: 'gap' }, 'Where the camera is'), w.cameras.map((c, i) => el('div', { class: 'row' }, el('label', { class: 'grow' }, c.name), ins[i].lat, ins[i].lon)),
    el('p', { class: 'soft gap' }, 'Latitude, then longitude. In a maps app, press and hold on the spot to see the two numbers. The exact place stays on this computer.'), note,
    el('div', { class: 'bar gap' }, w.on ? btn('Save', () => send(null, 'Saved'), 'go') : btn('Save and turn on weather history', () => send(true, 'On. Weather history is being fetched.'), 'go'),
      w.on ? btn('Turn off weather history', () => send(false, 'Off. Nothing more is fetched.')) : btn('Save the place only', () => send(null, 'Saved')), btn('Cancel', () => s.close(), 'plain')));
}
function enhancedBox() {
  const box = el('div', {}), money = (v) => '$' + (+v).toFixed(2);
  const show = async () => {
    const e = await api('enhanced'), busy = e.state === 'comparing';
    const line = !e.on ? 'Off. Bucks are matched on this computer only, and nothing is sent anywhere.'
      : busy ? `Comparing: ${e.done} done, ${e.left} to go. ${money(e.spent)} of ${money(e.limit)} used this month.`
        : `On. ${money(e.spent)} of ${money(e.limit)} used this month. ${pl(e.answers, 'answer')} saved${e.waiting ? `, ${e.waiting} still to ask` : ''}.`;
    fill(box, el('div', { class: 'row' }, el('span', { class: 'grow' }, 'Enhanced recognition', el('small', {}, line), e.on && e.message ? el('small', { class: 'bad' }, e.message) : null), btn(e.on ? 'Change' : 'Set up', () => setup(e, show), 'tight')));
    if (busy) setTimeout(() => box.isConnected && show().catch(() => {}), 4000);
  };
  show().catch(() => {}); return box;
}
function setup(e, again) {
  const money = (v) => '$' + (+v).toFixed(2), note = el('p', { class: 'bad', role: 'alert' });
  if (!e.installed) note.textContent = 'The add-on this needs isn’t installed yet. Close Buck Tracker, connect to the internet, and start it again.';
  const key = el('input', { class: 'long', type: 'password', autocomplete: 'off', placeholder: e.key ? 'A key is saved. Paste a new one to replace it.' : 'sk-ant-…', 'aria-label': 'Anthropic API key' });
  const limit = el('input', { type: 'number', min: 0, max: 500, step: 1, value: e.limit, 'aria-label': 'Monthly limit in dollars' }), agree = el('input', { type: 'checkbox' }); agree.checked = e.on;
  const send = async (body, message) => { try { await api('enhanced', { body }); s.close(); toast(message); await again(); } catch (x) { note.textContent = x.message; } };
  const common = () => ({ limit: limit.value, ...(key.value.trim() ? { key: key.value.trim() } : {}) });
  const s = sheet(el('h2', {}, 'Enhanced recognition'),
    el('p', { class: 'gap' }, 'The app finds the deer, groups the visits and shortlists who each buck could be, all on this computer. With this on, the matches it can’t settle by itself are also compared by Claude, an AI model from Anthropic. Each buck’s whole profile is checked, not one look-alike at a time.'),
    el('h3', { class: 'gap' }, 'What is sent'), el('p', { class: 'soft gap' }, 'Small black-and-white close-ups of antlers, over the internet to Anthropic. No whole photos, file names, camera names, places, dates or times. Anthropic’s terms for its API apply to them.'),
    el('h3', { class: 'gap' }, 'What it costs'), el('p', { class: 'soft gap' }, `Anthropic bills your own account for each comparison, about ${money(e.each)} each. ${e.waiting == null ? 'The first estimate appears once your photos are sorted.' : e.waiting ? `Right now ${pl(e.waiting, 'comparison')} would be asked first: roughly ${money(e.estimate)} in all, including the follow-up checks they usually lead to.` : 'Nothing is waiting to be asked right now.'} After that, a new buck visit usually costs 30 to 50 cents. Every answer is saved, so nothing is paid for twice.${e.total ? ` Spent so far: ${money(e.total)}.` : ''}`),
    el('div', { class: 'row' }, el('label', {}, 'Most to spend in a month, $'), limit),
    el('p', { class: 'soft gap' }, 'At the limit it stops asking until next month. Without a connection, a key or budget, the app carries on with its own matching.'),
    el('div', { class: 'row' }, el('label', {}, 'API key'), key),
    el('p', { class: 'soft gap' }, 'From console.anthropic.com, under API keys. It’s kept in a file in your data folder and is never put in a backup.'),
    el('label', { class: 'tick' }, agree, 'I agree to send antler close-ups to Anthropic, billed to my Anthropic account'), note,
    el('div', { class: 'bar gap' }, e.on ? btn('Save', () => send(common(), 'Saved'), 'go') : btn('Turn on', () => send({ ...common(), on: true, agree: agree.checked }, 'On. It starts comparing in a moment.'), 'go'),
      e.on ? btn('Turn off', () => send({ on: false }, 'Off. Matching is done on this computer only.')) : null,
      e.key ? btn('Forget the key', () => send({ key: '', on: false }, 'Key removed')) : null, btn('Cancel', () => s.close(), 'plain')));
}
