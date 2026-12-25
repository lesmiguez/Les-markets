// One deer at a time: who is he? Then the photos still to confirm, the ones set aside, and the unlikely ones.
import { el, fill, btn, ico, seg, pl, phone, day, clock, api, chip } from './ui.js';
import { K, VIEW, nm, mine, live, best, clearest, cover, rank, deer, change, toName, setAside, toCheck, byApp, unlikely, unsure, when, how, kind } from './data.js';
import { photo, stage, thumb, viewer, picker, angle } from './photo.js';
import { nameSheet, whoSheet } from './who.js';
import { frames, linker, labelled, mismatch, pair } from './compare.js';
import { grouped, anyGroups, tiny } from './groups.js';
import { draw, go } from './main.js';

let I = {}, near = {}; // I: where the person is with this deer. near: ranking for each deer, asked once per state of the data
export const leave = () => { I = {}; near = {}; };
export const working = () => !!(I.b || I.out?.size || I.set);
const low = (v) => VIEW[v].toLowerCase();

function next(from) { I = {}; near = {}; if (from === 'aside' && !setAside().length) return go('#/aside'); if (from) return go('#/' + from); go('#/identify/next'); }
/** After Undo, return to the deer whose answer was taken back. */
const returnTo = (key) => () => { I = {}; near = {}; const x = [...toName(), ...setAside()].find((q) => q.a.some((a) => a.id === key)); if (x) go(`#/identify/${x.id}`); };

export async function identify(over, root, want) {
  const alone = toName().filter((q) => !grouped(q.a[0].t) && !tiny(q.a[0].t)), list = alone.length ? alone : want === 'next' && anyGroups() ? [] : toName(), aside = setAside(), every = [...toName(), ...aside], x = (want && every.find((q) => q.id === want)) || (want && I.keys && every.find((q) => q.a.some((a) => I.keys.includes(a.id)))) || list[0];
  if (!x) return anyGroups() ? go('#/identify') : finished(root);
  document.body.classList.add('busy');
  if (I.id !== x.id && !(I.keys && x.a.some((a) => I.keys.includes(a.id)))) { I = { out: new Set() }; near = {}; }
  Object.assign(I, { id: x.id, keys: x.a.map((a) => a.id) }); I.at = x.a.some((a) => a.id === I.at) ? I.at : best(x.a).id;
  const ids = () => x.a.filter((a) => !I.out.has(a.id)).map((a) => a.id), place = list.indexOf(x), from = x.aside ? 'aside' : '', again = () => draw(true), key = x.a[0].id;
  const tell = async (message, path, body) => { if (await change(message, path, body, { back: returnTo(key) })) next(from); };
  const a = deer[I.at], n = ids().length, stamp = I.keys.join();
  const film = x.a.length > 1 && el('div', { class: 'film' }, x.a.map((o, i) => el('div', { class: 'fr' + (I.out.has(o.id) ? ' off' : ''), 'aria-current': String(o === a) }, el('button', { type: 'button', class: 'face', 'aria-label': `Look at photo ${i + 1}`, onclick: () => { I.at = o.id; again(); } }, thumb('film 0', o)), ico(I.out.has(o.id) ? 'plus' : 'x', I.out.has(o.id) ? 'Put this photo back' : 'Leave this photo out', () => { if (I.out.has(o.id)) I.out.delete(o.id); else if (n > 1) I.out.add(o.id); if (I.out.has(I.at)) I.at = x.a.find((z) => !I.out.has(z.id)).id; again(); }, 'x'))));
  const about = x.was ? `Filed under ${nm(x.was)}, but looks closer to ${nm(x.like)}` : x.a.length > 1 ? `${pl(n, 'photo')}${I.out.size ? `, ${I.out.size} left out` : ' of what looks like one deer'}` : '1 photo';
  const head = (...k) => el('div', { class: 'ihead' }, k), shut = ico('x', 'Close', () => { leave(); go(from ? '#/aside' : anyGroups() ? '#/identify' : '#/'); }, 'icon ponly');
  if (I.b) return together(over, x, a, ids, film, about, tell, again, head);

  const r = near.key === stamp ? near : null, order = r ? r.order : (x.like ? [x.like, x.was] : []).filter((b) => K.bucks[b]);
  if (!r) api('deer/closest', { body: { ids: I.keys } }).then((k) => { if (I.id === x.id && I.keys?.join() === stamp) { near = { ...k, key: stamp }; if (!I.b) draw(true); } }).catch(() => { near = { order: live(), ruled_out: [], beside: [], key: stamp }; draw(true); });
  const first = [x.like, x.was].filter(Boolean), known = [...new Set([...first, ...order])].filter((b) => mine(b).length && !(r?.ruled_out || []).includes(b)), show = I.more ? known : known.slice(0, 4), v = VIEW[a.v] && a.v !== 'x' ? a.v : null;
  const tile = (b, i) => {
    const l = mine(b).filter((o) => !I.keys.includes(o.id)), p = (v && best(l, v)) || best(l) || best(mine(b)), miss = v && p.v !== v;
    return el('button', { type: 'button', class: 'c', onclick: () => { I.b = b; I.r = p.id; I.want = ''; again(); } }, photo(p, { ratio: null, mode: phone() ? 'rack' : 'deer', cap: [nm(b), el('small', {}, miss ? `No ${low(v)} photo${p.v ? `, showing ${low(p.v)}` : ''}` : r?.sure && !i ? 'Strongest match so far' : phone() ? '' : `${VIEW[p.v] || 'Angle not clear'}, ${when(p)}`)] }));
  };
  const out = (r?.ruled_out || []).filter((b) => K.bucks[b]);
  const newBuck = () => nameSheet('Name this buck', '', (name) => confirmSome(null, name), n > 1 ? `Next, you’ll pick which of the ${n} photos you’re sure of.` : null);
  const confirmSome = (b, name) => { if (n === 1) return tell(`${name || nm(b)} ${name ? 'added' : 'confirmed'}`, 'deer/assign', { ids: ids(), state: 'confirmed', ...(name ? { name } : { buck_id: b }) }); I.b = b || -1; I.name = name; I.set = new Set([I.at]); again(); };
  const say = (how, message) => () => tell(message, 'deer/aside', { ids: ids(), how });
  over.append(el('div', { class: 'full who-is' }, head(el('h1', {}, 'Who is this?'), el('span', { class: 'soft' }, place < 0 ? 'Set aside' : list.length > 1 ? `${list.length} left` : 'Last one'), el('span', { class: 'sp' }), aside.length && !from ? el('a', { class: 'btn plain', href: '#/aside' }, phone() ? `Aside ${aside.length}` : `Set aside: ${aside.length}`) : null, from ? btn('Close', () => { leave(); go('#/aside'); }, 'plain donly') : btn('Skip', async () => { if (await change('Skipped. He’s waiting under Set aside.', 'deer/aside', { ids: I.keys, how: 'skip' }, { back: returnTo(key) })) next(); }, 'plain', { 'data-k': 's' }), shut),
    el('div', { class: 'duo' }, el('div', { class: 'col' }, el('div', { class: 'lab' }, el('span', {}, about), el('span', { class: 'sp' }), el('span', { class: 'donly' }, angle(a, again))), stage('pair 0', a, { mode: phone() ? 'rack' : 'deer', cap: `${when(a)}${a.at ? ', ' + clock(a.at) : ''}` }), film),
      el('div', { class: 'col' }, el('div', { class: 'lab' }, el('span', {}, known.length ? 'Does he match one of these?' : r ? 'No known buck to compare with' : 'Finding the closest bucks'), el('span', { class: 'sp' }), known.length > 4 && !I.more ? btn(`All ${known.length}`, () => { I.more = 1; again(); }, 'plain tight') : null), el('div', { class: 'who n' + Math.min(4, show.length) + (I.more ? ' wide' : '') }, show.map(tile)),
        out.length ? el('div', { class: 'outs' }, el('span', { class: 'soft' }, 'Ruled out:'), out.map((b) => el('button', { type: 'button', class: 'pill small', title: 'Compare him again', onclick: () => { I.b = b; I.r = (v && best(mine(b), v) || best(mine(b)))?.id; if (I.r) again(); } }, nm(b)))) : null)),
    el('div', { class: 'acts' }, btn(phone() ? 'New buck' : 'He’s a new buck', newBuck, '', { 'data-k': 'b' }), btn('Not sure', say('unsure', 'Set aside. You’ll find him under Set aside.'), '', { 'data-k': 'u' }), btn('Not a buck', say('not_buck', 'Marked not a buck'), '', { 'data-k': 'x' }))));
  I.confirm = confirmSome;
}

/* beside one known buck, then photo by photo */
function together(over, x, a, ids, film, about, tell, again, head) {
  const b = I.b, name = I.name || nm(b), n = ids().length, list = ids().map((i) => deer[i]).sort((x1, x2) => (x2.id === I.at) - (x1.id === I.at));
  if (I.set) {
    const count = btn('', () => { const yes = [...I.set].filter((i) => ids().includes(i)), rest = ids().filter((i) => !I.set.has(i)); tell(`${pl(yes.length, 'photo')} confirmed as ${name}${rest.length ? `, ${rest.length} probable` : ''}`, 'deer/assign', { ids: yes, maybe: rest, state: 'confirmed', ...(I.name ? { name: I.name } : { buck_id: b }) }); }, 'go big'), note = el('span', { class: 'soft' }), every = btn('', () => { const full = I.set.size === n; I.set.clear(); if (!full) ids().forEach((i) => I.set.add(i)); grid.paint(); });
    const grid = picker([{ a: list }], I.set, () => { const k = I.set.size; count.textContent = k ? `Confirm ${pl(k, 'photo')}` : 'Confirm'; count.disabled = !k; note.textContent = k && k < n ? `The other ${n - k} will be filed as probable.` : ''; every.textContent = k === n ? 'Select none' : `All ${n} are him`; }, { word: 'Him', act: false });
    return over.append(el('div', { class: 'full' }, head(ico('back', 'Back', () => { I.set = null; if (I.name) { I.b = null; I.name = null; } again(); }), el('div', {}, el('h1', {}, `Which of these are ${name}?`), el('p', { class: 'soft' }, 'Tap each photo you’re sure of.'))), el('div', { class: 'wide' }, grid), el('div', { class: 'acts' }, count, every, note)));
  }
  const l = mine(b).filter((o) => !I.keys.includes(o.id)), r = deer[I.r] || best(l) || best(mine(b)), pool = l.length ? l : mine(b);
  const both = (v) => { I.want = v; const mineToo = x.a.find((o) => o.v === v && !I.out.has(o.id)); if (mineToo) I.at = mineToo.id; I.r = (best(pool, v) || r).id; again(); };
  const miss = I.want && r.v !== I.want ? `No ${low(I.want)} photo of ${nm(b)}. ${r.v ? `Showing ${low(r.v)}.` : ''}` : '', missA = I.want && a.v !== I.want ? `No ${low(I.want)} photo of this deer.` : '';
  const fs = pair(a, r, [`${phone() ? 'This deer, ' : ''}${VIEW[a.v] || 'Angle not clear'}, ${when(a)}`, `${phone() ? nm(b) + ', ' : ''}${VIEW[r.v] || 'Angle not clear'}, ${when(r)}`], [missA, miss]);
  const angles = seg(['f', 's', 'b'].map((v) => [v, VIEW[v], !pool.some((o) => o.v === v)]), I.want || (a.v === r.v ? a.v : ''), both, 'Same angle for both'), bar = [angles, el('span', { class: 'sp' }), frames(again), labelled(linker(again))];
  const no = async () => { const keep = ids(); if (await change(`Noted: not ${nm(b)}`, 'deer/rule-out', { ids: keep, buck_id: b }, { back: returnTo(keep[0]) })) { near = {}; I = { out: new Set(), id: null, keys: keep, at: I.at }; const q = [...toName(), ...setAside()].find((z) => z.a.some((o) => o.id === keep[0])); if (q) { I.id = q.id; go(`#/identify/${q.id}`); } else next(); } };
  over.append(el('div', { class: 'full pair' }, head(ico('back', 'Back to all bucks', () => { I.b = null; again(); }), el('h1', {}, `Is this ${nm(b)}?`), el('span', { class: 'sp' }), phone() ? null : bar), phone() ? el('div', { class: 'ihead' }, bar) : null, el('p', { class: 'warn' }, mismatch(a, r)),
    el('div', { class: 'duo' }, el('div', { class: 'col' }, el('div', { class: 'lab' }, about, el('span', { class: 'sp' }), angle(a, again)), fs[0], film || (phone() ? null : el('div', { class: 'film empty' }))), el('div', { class: 'col' }, el('div', { class: 'lab' }, nm(b), el('span', { class: 'sp' }), angle(r, again)), fs[1], el('div', { class: 'film' }, pool.slice().sort((p, q) => (q.v === a.v) - (p.v === a.v) || rank(q) - rank(p)).slice(0, 24).map((o) => el('button', { type: 'button', class: 'fr', 'aria-current': String(o === r), 'aria-label': `Compare with photo from ${when(o)}`, onclick: () => { I.r = o.id; I.want = ''; again(); } }, thumb('film 1', o)))))),
    el('div', { class: 'acts' }, btn(`Yes, ${phone() ? 'it’s him' : `this is ${nm(b)}`}`, () => I.confirm(b), 'go big', { 'data-k': 'y' }), btn('Probably', () => tell(`${pl(n, 'photo')} filed as probably ${nm(b)}`, 'deer/assign', { maybe: ids(), buck_id: b }), 'big', { 'data-k': 'p' }), btn(phone() ? 'Not him' : `No, not ${nm(b)}`, no, 'big', { 'data-k': 'n' }))));
}
export function finished(root) {
  const c = live().map(cover).filter(Boolean)[0], check = live().find((b) => toCheck(b).length), aside = setAside().length;
  fill(root, el('div', { class: 'done' }, c && photo(c), el('h1', {}, 'Every buck has been looked at'), el('p', { class: 'soft' }, 'New ones appear here after you add photos.'), el('div', { class: 'bar mid' }, aside ? el('a', { class: 'btn', href: '#/aside' }, `${pl(aside, 'deer', 'deer')} set aside`) : null, check ? el('a', { class: 'btn', href: '#/confirm' }, 'Photos to confirm') : null, el('a', { class: 'btn go', href: '#/' }, 'See my bucks'))));
}

/* ---------- photos filed as probable, a dozen at a time ---------- */
let C = null;
export function check(root, id, all) {
  const b = id ? +id : live().filter((k) => toCheck(k).length && !(C?.all && C.seen.has('b' + k)))[0];
  if (!b || !K.bucks[b]) { C = null; return go('#/'); }
  const waiting = (k) => id ? [...toCheck(k), ...byApp(k)] : toCheck(k); // asked for by name: what the app filed is there to check too
  if (C?.b !== b) C = { b, all, seen: new Set(all && C?.all ? C.seen : []) };
  const list = waiting(b).sort((x, y) => (x.at || 0) - (y.at || 0)).filter((a) => !C.seen.has(a.id)), size = phone() ? 8 : 12, set = new Set(), page = list.slice(0, size), done = waiting(b).length;
  if (!page.length) { const left = done; C.seen.add('b' + b); if (all) { const rest = live().filter((k) => toCheck(k).length && !C.seen.has('b' + k)); if (rest.length) return draw(); } C = null; return go(all ? '#/' : '#/buck/' + b), left; }
  const refs = ['f', 's', 'b'].map((v) => best(mine(b).filter((a) => !page.includes(a)), v)).filter(Boolean), pass = () => page.forEach((a) => C.seen.add(a.id));
  const yes = btn('', async () => { const n = set.size; if (await change(`${pl(n, 'photo')} confirmed as ${nm(b)}`, 'deer/assign', { ids: [...set], buck_id: b, state: 'confirmed' }, { back: () => { C = null; } })) { pass(); draw(); } }, 'go big');
  const no = btn('Not him', () => whoSheet(page.filter((a) => set.has(a.id)), () => draw())), every = btn('', () => { const full = set.size === page.length; set.clear(); if (!full) page.forEach((a) => set.add(a.id)); grid.paint(); }), skip = btn(list.length > size ? 'Next' : 'Finish', () => { pass(); draw(); }, 'plain');
  const grid = picker([{ a: page }], set, () => { const n = set.size; yes.textContent = n ? `Confirm ${pl(n, 'photo')}` : 'Confirm'; yes.disabled = no.disabled = !n; every.textContent = n === page.length ? 'Select none' : `Select all ${page.length}`; }, { word: 'Selected', cap: (a) => [`${a.at ? day(a.at, false) : 'No date'}, ${clock(a.at)}`, chip(kind(a), how(a))] });
  fill(root, el('div', { class: 'head keep' }, el('div', { class: 'bar title' }, ico('back', 'Back', () => { C = null; go(all ? '#/' : '#/buck/' + b); }), el('div', {}, el('h1', {}, `Is each of these ${nm(b)}?`), el('p', { class: 'soft sub' }, `Tap the ones that are him, then confirm. ${pl(list.length, 'photo')} left.`)))),
    refs.length ? el('div', { class: 'refs' }, el('span', { class: 'soft' }, `${nm(b)}, for reference`), refs.map((a) => el('button', { type: 'button', class: 'face', 'aria-label': `Look closer at ${nm(b)}`, onclick: () => viewer(clearest(mine(b)), clearest(mine(b)).indexOf(a), { act: false }) }, photo(a, { cap: VIEW[a.v] })))) : null, grid, el('div', { class: 'foot' }, yes, no, every, el('span', { class: 'sp' }), skip));
}

/* ---------- skipped and not sure ---------- */
export function asideList(root) {
  const list = setAside();
  fill(root, el('div', { class: 'head' }, el('div', {}, el('h1', {}, 'Set aside'), el('p', { class: 'soft sub' }, list.length ? 'Deer you skipped or weren’t sure about. They wait here until you decide.' : 'Nothing is set aside. Deer you skip or aren’t sure about wait here.'))),
    el('div', { class: 'grid big' }, list.map((x) => { const a = best(x.a); return el('a', { class: 'tile', href: '#/identify/' + x.id }, photo(a, { cap: `${when(a)}${x.a.length > 1 ? `, ${x.a.length} photos` : ''}` }), el('span', { class: 'mark' }, unsure(a) ? 'Not sure' : 'Skipped')); })), list.length ? null : el('a', { class: 'btn go', href: '#/identify' }, 'Go to Identify'));
}

/* ---------- deer that are probably does ---------- */
export function unlikelyList(root) {
  const list = unlikely(), page = list.slice(0, phone() ? 12 : 24), set = new Set(), flat = page.map((l) => best(l));
  if (!page.length) return go('#/');
  const ok = btn('', async () => { const yes = page.filter((l, i) => set.has(flat[i].id)).flat(), rest = page.filter((l, i) => !set.has(flat[i].id)).flat(); if (await change(`${pl(page.length, 'deer', 'deer')} looked at`, 'deer/promote', { ids: yes.map((a) => a.id), rest: rest.map((a) => a.id) })) draw(); }, 'go big');
  fill(root, el('div', { class: 'head keep' }, el('div', { class: 'bar title' }, ico('back', 'My Bucks', () => go('#/')), el('div', {}, el('h1', {}, 'Any bucks in here?'), el('p', { class: 'soft sub' }, `These look like does. Tap any with antlers. ${list.length} left.`)))),
    picker([{ a: flat }], set, () => { ok.textContent = set.size ? `${pl(set.size, 'buck')}, the rest aren’t` : `No bucks in these ${page.length}`; }, { word: 'Buck', look: (a) => { const l = page.find((g) => g.includes(a)); viewer(l, l.indexOf(a), { act: false }); } }), el('div', { class: 'foot' }, ok, btn('Later', () => go('#/'), 'plain')));
}
