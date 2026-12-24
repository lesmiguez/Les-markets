// Naming bucks one deer at a time, quick checks of unlikely ones, full-resolution requests and sorting progress.
import { h, fill, api, edit, ask, toast, day, time, when, span, bname, btag, dot, plural, empty, state, field, select, LEVEL } from './lib.js';
import { photo, closeup, openViewer, pane } from './photo.js';
import { app, reload, refreshState } from './main.js';

let keys = null;
export function leaveIdentify() { if (keys) document.removeEventListener('keydown', keys); keys = null; }

/* ---------- who is this? ---------- */
export async function identify(root, query = {}) {
  const status = query.status === 'unsure' ? 'unsure' : 'open', list = await api(`sightings?status=${status}${status === 'open' ? '&tier=buck' : ''}&limit=300`);
  let ids = list.tracks.map((t) => t.id), at = Math.max(0, ids.indexOf(+query.id));
  if (query.id && !ids.includes(+query.id)) { ids = [+query.id, ...ids]; at = 0; }
  const body = h('div'), n = app.sightings;
  const chip = (s, t, c) => h('button', { 'aria-pressed': s === status, onclick: () => { location.hash = '#/review/bucks' + (s === 'open' ? '' : '?status=unsure'); } }, t, h('span', { class: 'count' }, c));
  fill(root, n.unsure ? h('div', { class: 'chips', style: 'margin-bottom:16px' }, chip('open', 'To identify', n.identify), chip('unsure', 'Couldn’t tell', n.unsure)) : null, body);
  let busy = false, t, shown, right;
  const ans = h('div', { class: 'row' });
  const go = (d) => { const to = at + d; if (to < 0 || to >= ids.length) return; at = to; load(); };
  const answer = async (data, message) => {
    if (busy) return;
    busy = true;
    const ok = await edit(`sightings/${t.id}`, data, message);
    busy = false;
    if (!ok) return;
    refreshState();
    if (data.answer === 'not_him' || data.answer === 'separate') return load();
    ids.splice(at, 1); if (at >= ids.length) at = Math.max(0, ids.length - 1);
    load();
  };
  const pick = (c) => {
    shown = c;
    [...right.querySelectorAll('.cand')].forEach((b) => b.setAttribute('aria-pressed', +b.dataset.id === c.buck_id));
    fill(right.querySelector('.ref'), h('ul', { class: 'reasons' }, c.why.map((r) => h('li', {}, r)), c.against.map((r) => h('li', { class: 'no' }, r))), c.photos.length ? pane(null, c.photos, 0, { view: 'deer' }).el : h('div', { class: 'empty' }, 'No photos of him on this computer yet.'),
      c.traits && h('p', { class: 'small muted' }, c.traits));
    fill(ans, h('button', { class: 'primary', onclick: () => yes('confirmed') }, `Yes, ${bname(c)}`, h('kbd', {}, 'Y')), h('button', { onclick: () => yes('probable') }, 'Probably', h('kbd', {}, 'P')), h('button', { onclick: no }, 'Not him', h('kbd', {}, 'N')), h('span', { class: 'sep' }));
  };
  const yes = (s) => shown && answer({ answer: 'buck', buck_id: shown.buck_id, state: s }, s === 'confirmed' ? `Confirmed as ${bname(shown)}.` : `Marked probable: ${bname(shown)}.`);
  const no = () => shown && answer({ answer: 'not_him', buck_id: shown.buck_id }, `Ruled out ${bname(shown)} for this deer.`);
  const fresh = async () => {
    const r = await ask({ title: 'New buck', ok: 'Create and confirm', body: h('div', { class: 'stack' }, field('Nickname (optional)', h('input', { name: 'nickname', autofocus: true })), field('Distinctive antler features', h('textarea', { name: 'traits', placeholder: 'e.g. split brow tine on the left, very wide' })), h('p', { class: 'small dim' }, 'He gets a permanent ID. These photos become his first confirmed sighting.')) });
    const made = r && await edit('bucks', r);
    if (made) answer({ answer: 'buck', buck_id: made.id, state: 'confirmed' }, 'New buck created and confirmed.');
  };
  const other = async () => {
    const r = await ask({ title: 'Choose a buck', ok: 'Compare', body: h('div', { class: 'options' }, t.others.map((b, i) => h('label', {}, h('input', { type: 'radio', name: 'b', value: b.buck_id, checked: !i }), dot(b.color), bname(b), h('span', { class: 'code dim' }, b.nickname ? b.code : '')))) });
    if (!r) return;
    const b = t.others.find((x) => x.buck_id === +r.b);
    pick({ ...b, photos: await api(`bucks/${b.buck_id}/clearest?limit=8`), why: [], against: [], traits: '' });
  };
  const apart = async () => {
    const boxes = t.photos.map((p) => h('label', { class: 'mini' }, closeup(p, 'deer'), h('span', { class: 'row small' }, h('input', { type: 'checkbox', value: p.animal }), time(p.ts, true))));
    const r = await ask({ title: 'Which photos show a different deer?', ok: 'Separate them', wide: true, body: h('div', { class: 'minis' }, boxes) });
    const chosen = boxes.map((b) => b.querySelector('input')).filter((i) => i.checked).map((i) => +i.value);
    if (r && chosen.length) answer({ answer: 'separate', animals: chosen }, 'Separated. The other deer is waiting in this list.');
  };
  async function load() {
    if (!ids.length) return fill(body, empty(status === 'unsure' ? 'Nothing here.' : app.sightings.check ? 'Every likely buck has an answer.' : 'All caught up.', app.sightings.check && h('a', { class: 'btn primary', href: '#/review/check' }, `Quick-check ${plural(app.sightings.check, 'unlikely one')}`)));
    const want = ids[at];
    try { t = await api('sightings/' + want); } catch (e) { return toast(e.message, { bad: true }); }
    if (want !== ids[at]) return;
    shown = null; fill(ans);
    const s = t.suggestions || [], many = t.photos.length;
    right = h('section', { class: 'side' }, h('div', { class: 'verdict' + (t.sure ? ' sure' : '') }, h('h2', {}, t.sure ? `Probably ${bname(s[0])}` : s[0]?.named ? `Listed as ${bname(s[0])}. Is that right?` : 'Not sure who this is'),
      h('p', { class: 'small muted' }, t.sure ? `Suggestions this clear have been right at least 9 times in 10 on your confirmed visits. Please check.` : s.length ? 'These are the closest profiles to compare, not a match.' : 'There is no profile to compare him with yet.')),
    s.length ? h('div', { class: 'cands' }, s.map((c, i) => h('button', { type: 'button', class: 'cand', 'data-id': c.buck_id, onclick: () => pick(c) }, h('kbd', {}, i + 1), dot(c.color), bname(c))), t.others.length ? h('button', { type: 'button', class: 'cand quiet', onclick: other }, 'Others…') : null) : null, h('div', { class: 'ref stack' }));
    const left = pane(null, t.photos, 0, { view: 'deer' });
    fill(body, h('div', { class: 'row', style: 'margin-bottom:12px' }, h('div', { class: 'grow' }, h('h2', {}, `${day(t.start_ts)}, ${span(t.start_ts, t.end_ts)}`), h('p', { class: 'small muted' }, `${t.camera} · ${plural(many, 'photo')}, clearest first`, t.together ? ` · another buck was with him` : '', t.encounter_id ? [' · ', h('a', { href: '#/encounters/' + t.encounter_id }, `Visit ${t.encounter}`)] : '')),
      h('span', { class: 'num muted' }, `${at + 1} of ${ids.length}`), h('button', { class: 'tight', disabled: !at, onclick: () => go(-1) }, '‹ Back'), h('button', { class: 'tight', disabled: at === ids.length - 1, onclick: () => go(1) }, 'Skip ›')),
    h('div', { class: 'who' }, h('section', {}, left.el, h('div', { class: 'row', style: 'margin-top:10px' }, h('button', { class: 'tight', onclick: () => openViewer(t.photos, t.photos.indexOf(left.photo), load) }, 'Open full screen'), many > 1 && t.status !== 'buck' && h('button', { class: 'tight', onclick: apart }, 'Two different deer?'))), right),
    h('div', { class: 'actionbar' }, ans, h('button', { onclick: fresh }, 'New buck', h('kbd', {}, 'B')), h('button', { onclick: () => answer({ answer: 'unsure' }, 'Kept as an unidentified buck.') }, 'Can’t tell', h('kbd', {}, 'U')), h('button', { onclick: () => answer({ answer: 'not_buck' }, 'Marked as not a buck.') }, 'Not a buck', h('kbd', {}, 'X')), h('span', { class: 'grow' }), t.learned && h('a', { class: 'small', href: '#/review/learning' }, learnedLine(t.learned))));
    if (s.length) pick(s[0]);
  }
  leaveIdentify();
  keys = (e) => {
    if (document.querySelector('dialog[open]') || e.target.matches('input,select,textarea') || e.ctrlKey || e.metaKey || e.altKey || !t || !ids.length) return;
    const k = e.key.toLowerCase(), s = t.suggestions || [];
    if (k === 'arrowright') go(1); else if (k === 'arrowleft') go(-1); else if (k >= '1' && k <= '3' && s[k - 1]) pick(s[k - 1]); else if (k === 'y') yes('confirmed'); else if (k === 'p') yes('probable'); else if (k === 'n') no();
    else if (k === 'b') fresh(); else if (k === 'u') answer({ answer: 'unsure' }, 'Kept as an unidentified buck.'); else if (k === 'x') answer({ answer: 'not_buck' }, 'Marked as not a buck.'); else return;
    e.preventDefault();
  };
  document.addEventListener('keydown', keys);
  await load();
}
const learnedLine = (l) => l.tested ? `Suggestions: ${l.first} of ${l.tested} right in testing` : 'How suggestions learn';

export async function learning(root) {
  const l = await api('learning');
  if (l.problem) return fill(root, empty(l.problem));
  const row = (k, v) => [h('dt', {}, k), h('dd', {}, v)];
  fill(root, h('section', { class: 'stack', style: 'max-width:70ch' }, h('h2', {}, l.margin != null ? 'Suggestions are now good enough to recommend a name' : 'Suggestions are still learning'),
    h('p', { class: 'muted' }, 'Each time you answer Yes or Not him, the evidence is weighed again. The tracker then hides one whole visit at a time and checks whether it would have named that buck correctly from his other visits. Photos from the same visit never count towards their own answer.'),
    h('dl', { class: 'facts' }, h('div', {}, h('dt', {}, 'First suggestion right'), h('dd', { class: 'big' }, l.tested ? `${l.first} of ${l.tested}` : '—')), h('div', {}, h('dt', {}, 'Right buck in the top three'), h('dd', { class: 'big' }, l.tested ? `${l.top3} of ${l.tested}` : '—'))),
    h('dl', { class: 'kv wide' }, row('Confirmed visits', `${l.yes}, of ${plural(l.bucks, 'buck')}`), row('Rejected matches', l.no), row('Recommends a name', l.margin != null ? 'Only when the lead is as clear as in tests where it was right 9 times in 10' : `Not yet. It needs at least ${l.needed} tested visits with 9 in 10 right; until then it only orders the profiles to compare.`)),
    h('p', { class: 'muted' }, 'To test a buck, he needs two confirmed visits, and there must be at least two such bucks. Confirming a few clear visits of each regular buck helps most.')));
}

/* ---------- quick check of unlikely ones ---------- */
export async function check(root) {
  const r = await api('sightings?tier=possible&limit=60');
  if (!r.total) return fill(root, empty('Nothing to quick-check.'));
  const picked = new Set(), bar = h('button', { class: 'primary', onclick: async () => {
    const rest = r.tracks.filter((t) => !picked.has(t.id)).map((t) => t.id);
    for (const id of picked) if (!await edit(`sightings/${id}`, { answer: 'promote' })) return;
    if (rest.length && !await edit('sightings/not-bucks', { ids: rest }, `${plural(rest.length, 'deer', 'deer')} set aside${picked.size ? `, ${picked.size} moved to identify` : ''}.`)) return;
    reload();
  } });
  const label = () => { bar.textContent = picked.size ? `${picked.size} ${picked.size === 1 ? 'is a buck' : 'are bucks'}, set aside the other ${r.tracks.length - picked.size}` : `None of these ${r.tracks.length} are bucks`; };
  label();
  fill(root, h('p', { class: 'muted', style: 'margin:0 0 14px' }, 'Cautious mode keeps deer whose heads are hidden or unclear, so most of these have no antlers. Click any that do. Each picture is the best one from its visit.'),
    h('div', { class: 'tiles', style: '--tile:240px' }, r.tracks.map((t) => { const tile = h('div', { class: 'tile' }, closeup(t.best, 'deer', () => { picked.has(t.id) ? picked.delete(t.id) : picked.add(t.id); tile.classList.toggle('sel', picked.has(t.id)); tag.hidden = !picked.has(t.id); label(); })), tag = h('span', { class: 'badge', hidden: true }, 'Buck'); tile.append(tag, h('div', { class: 'cap' }, h('span', { class: 'num' }, when(t.start_ts)), h('button', { class: 'tight quiet', style: 'min-height:24px', onclick: () => openSighting(t) }, plural(t.photos_n, 'photo')))); return tile; })),
    h('div', { class: 'actionbar' }, h('span', { class: 'muted grow' }, `Showing ${r.tracks.length} of ${r.total}`), bar));
}
async function openSighting(t) { const d = await api('sightings/' + t.id); openViewer(d.photos, 0, reload); }

/* ---------- photos worth downloading ---------- */
export async function downloads(root) {
  const all = await api('downloads'), todo = all.filter((p) => !p.requested), asked = all.filter((p) => p.requested);
  const mark = async (ids, s, m) => { try { await api('downloads', { body: { ids, state: s } }); toast(m); reload(); } catch (e) { toast(e.message, { bad: true }); } };
  const card = (p) => h('article', { class: 'want' }, closeup(p, 'deer', () => openViewer([p], 0, reload)), h('div', { class: 'stack', style: 'gap:6px;align-content:start' }, h('h3', { class: 'num' }, `${day(p.ts)}, ${time(p.ts, true)}`), h('p', { class: 'small muted' }, `${p.camera}${p.batch_frame_id ? ` · #${p.batch_frame_id}` : ''} · ${p.asset.width}×${p.asset.height}`), h('p', { class: 'small' }, p.why),
    h('div', { class: 'row' }, p.requested ? h('button', { class: 'tight', onclick: () => mark([p.id], null, 'Put back in the list.') }, 'Not requested after all') : [h('button', { class: 'tight', onclick: () => mark([p.id], 'requested', 'Marked as requested.') }, 'I’ve requested it'), h('button', { class: 'tight quiet', onclick: () => mark([p.id], 'skipped', 'Skipped.') }, 'Skip')])));
  fill(root, h('div', { class: 'row', style: 'margin-bottom:16px' }, h('p', { class: 'muted grow', style: 'max-width:72ch' }, 'Your archive copies are small. These are the ones where the full-resolution original would help most, best first. Find each in REVEAL by its date and time, request the HD photo, then import the downloaded file here. It joins its small copy and leaves this list.'), all.length ? h('a', { class: 'btn', href: '/api/export/downloads.csv' }, 'Save as a list') : null),
    todo.length ? h('div', { class: 'wants' }, todo.slice(0, 40).map(card)) : empty('No full-resolution photos needed right now.'), todo.length > 40 ? h('p', { class: 'muted', style: 'margin-top:12px' }, `${todo.length - 40} more after these.`) : null,
    asked.length ? h('section', { class: 'section' }, h('header', {}, h('h2', {}, 'Waiting for the download')), h('div', { class: 'wants' }, asked.map(card))) : null);
}

/* ---------- sorting progress ---------- */
let live = null, timer = null;
const boxes = new Set();
const minutes = (s) => s == null ? '' : s < 90 ? 'about a minute left' : s < 5400 ? `about ${Math.round(s / 60)} minutes left` : `about ${(s / 3600).toFixed(1)} hours left`;
/** A live panel. `small` is the sidebar version. Panels disappear when there is nothing to report. */
export function scanPanel(small) {
  const el = h('div', { class: small ? 'scan mini' : 'scan' }); boxes.add({ el, small }); draw(); poll(); return el;
}
function draw() {
  const s = live;
  for (const b of boxes) {
    const { el, small } = b;
    if (!s || !el.isConnected && b.was) { if (s) boxes.delete(b); continue; }
    b.was = el.isConnected;
    const going = ['starting', 'running', 'waiting', 'pausing'].includes(s.state), total = s.sorted + s.left, act = (a) => h('button', { class: 'tight', onclick: async () => { try { await api('scan/' + a, { method: 'POST' }); } catch (e) { toast(e.message, { bad: true }); } poll(true); } }, { pause: 'Pause', resume: s.state === 'failed' ? 'Try again' : 'Resume' }[a]);
    if (small) { fill(el, going || s.state === 'paused' ? [h('span', {}, s.state === 'paused' ? 'Sorting paused' : 'Sorting photos'), h('progress', { max: total, value: s.sorted }), h('span', { class: 'dim num' }, `${s.sorted.toLocaleString()} of ${total.toLocaleString()}`)] : null); continue; }
    if (s.problem) fill(el, h('div', { class: 'notice warn' }, h('p', {}, h('b', {}, 'Automatic sorting is off. '), s.problem)));
    else if (going || s.left || s.state === 'failed') fill(el, h('div', { class: 'panel stack', style: 'gap:10px' }, h('div', { class: 'row' }, h('h3', { class: 'grow' }, s.state === 'failed' ? 'Sorting stopped' : s.state === 'paused' ? 'Sorting is paused' : s.state === 'waiting' ? 'Sorting continues after this import or backup' : 'Sorting your photos'), going ? act('pause') : act('resume')),
      h('progress', { max: total, value: s.sorted, 'aria-label': 'Photos sorted' }), h('p', { class: 'small muted num' }, s.message || `${s.sorted.toLocaleString()} of ${plural(total, 'photo')} sorted${s.seconds_left != null && s.state === 'running' ? `, ${minutes(s.seconds_left)}` : ''}. Each photo is sorted once, and you can close the app at any time.`)));
    else fill(el);
  }
}
async function poll(now) {
  clearTimeout(timer);
  const before = live;
  try { live = await api('scan'); } catch { timer = setTimeout(poll, 8000); return; }
  draw();
  const going = ['starting', 'running', 'waiting', 'pausing'].includes(live.state);
  if (before && going && live.sorted !== before.sorted && Math.floor(live.sorted / 50) !== Math.floor(before.sorted / 50)) refreshState();
  if (before && ['running', 'pausing'].includes(before.state) && !going) { await refreshState(); if (!location.hash.startsWith('#/review') && !document.querySelector('dialog[open]')) reload(); }
  if (going || now) timer = setTimeout(poll, 1500);
}
export const pokeScan = () => poll(true);
