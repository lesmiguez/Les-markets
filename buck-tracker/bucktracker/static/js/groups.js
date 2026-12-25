// Several visits that look like one buck, put side by side so one answer can cover them all. Nothing is filed until a person says so.
import { el, fill, btn, ico, pl, phone, day, sheet, api } from './ui.js';
import { K, VIEW, all, nm, mine, live, best, clearest, byTime, change, toName, setAside, unnamed, aside, edition } from './data.js';
import { photo, viewer, picker } from './photo.js';
import { nameSheet, face } from './who.js';
import { finished } from './identify.js';
import { draw, go } from './main.js';

let S = { ready: false, share: 0, groups: [], at: -1 }, asking = -1, timer, G = null; // S: the proposals. G: the group being looked at
const SHOWN = () => phone() ? 4 : 5;
export const leaveGroup = () => { G = null; };

const visits = (tracks) => tracks.map((t) => all.filter((a) => a.t === t && unnamed(a) && !aside(a))).filter((l) => l.length).map(byTime);
const list = () => S.groups.map((g) => ({ ...g, v: visits(g.tracks) })).filter((g) => g.v.length >= (g.buck ? 1 : 2) && (!g.buck || K.bucks[g.buck]));
export const grouped = (t) => S.groups.some((g) => g.tracks.includes(t));
export const anyGroups = () => list().length > 0;
const dates = (v) => { const d = v.flat().filter((a) => a.at).sort((x, y) => x.at - y.at), a = d[0], b = d[d.length - 1]; return !a ? 'No date' : day(a.at) === day(b.at) ? day(a.at) : `${day(a.at, a.y !== b.y)} to ${day(b.at)}`; };

/** Ask again whenever the answers have changed, or while the photos are still being compared. */
function refresh() {
  if (S.at === edition() && S.ready || asking === edition()) return;
  const v = asking = edition(); clearTimeout(timer);
  api('groups').then((r) => { S = { ...r, at: v }; asking = -1; if (/^#\/(identify|group\/.*)?$/.test(location.hash) && !G?.held) draw(true); if (!r.ready) timer = setTimeout(() => /^#\/(identify$|group)/.test(location.hash) && refresh(), 4000); }).catch(() => { asking = -1; S = { ...S, ready: true, at: v }; });
}

export function overview(root) {
  refresh();
  const l = list(), alone = toName().filter((x) => !grouped(x.a[0].t)).length, late = setAside().length;
  if (!l.length && S.ready && S.at === edition()) return toName().length ? go('#/identify/next') : finished(root);
  const wait = !S.ready && el('div', { class: 'panel' }, el('b', {}, 'Comparing antlers'), el('p', { class: 'soft' }, `Working out which visits show the same buck${S.share > 0 && S.share < 1 ? `, ${Math.round(S.share * 100)}% done` : ''}. You can go one deer at a time meanwhile.`));
  fill(root, el('div', { class: 'head' }, el('div', {}, el('h1', {}, l.length ? 'Which bucks are these?' : 'Identify'), el('p', { class: 'soft sub' }, l.length ? `${pl(l.length, 'group')} of visits that look like one buck. Open one, check it, then name him.` : ''))),
    el('div', { class: 'bar gap2' }, alone ? el('a', { class: 'btn', href: '#/identify/next' }, `One at a time: ${alone} not in a group`) : !l.length && toName().length ? el('a', { class: 'btn go', href: '#/identify/next' }, 'Go one at a time') : null, late ? el('a', { class: 'btn plain', href: '#/aside' }, `Set aside: ${late}`) : null), wait,
    el('div', { class: 'gcards' }, l.map((g) => {
      const faces = g.v.map((v) => best(v)).sort((a, b) => b.q - a.q); for (const a of clearest(g.v.flat())) if (faces.length < 2 && !faces.includes(a)) faces.push(a); const n = faces.length < 4 ? 2 : 4;
      return el('a', { class: 'gcard', href: `#/group/${g.tracks[0]}` }, el('span', { class: 'quad n' + Math.min(n, faces.length) }, faces.slice(0, n).map((a) => photo(a, { mode: 'rack', ratio: '1/1' }))),
        el('span', { class: 'gtext' }, el('b', {}, g.buck ? `Probably more of ${nm(g.buck)}` : 'Probably one buck'), el('span', { class: 'soft' }, `${pl(g.v.length, 'visit')}, ${pl(g.v.flat().length, 'photo')}. ${dates(g.v)}`)));
    })));
}

export function group(root, id) {
  refresh();
  const g = list().find((q) => q.tracks.includes(+id));
  if (!g && (!S.ready || S.at !== edition())) return fill(root, el('p', { class: 'soft' }, 'Comparing antlers…'));
  if (!g) return go('#/identify');
  const key = g.tracks.join();
  if (G?.key !== key) G = { key, set: new Set([...(G?.set || [])]), more: G?.more?.filter((t) => !g.tracks.includes(t)) || [], open: G?.open || new Set(), b: g.buck || G?.b || 0 };
  const added = visits(G.more), v = [...g.v, ...added], photos = v.flat(), b = G.b, again = () => draw(true), here = photos.map((a) => a.id);
  for (const i of G.set) if (!here.includes(i)) G.set.delete(i);
  const back = () => { G = null; go(`#/group/${id}`); };
  const file = async (name, to) => {
    const yes = here.filter((i) => G.set.has(i)), rest = here.filter((i) => !G.set.has(i)), who = name || nm(to);
    G.held = true;
    const ok = await change(`${yes.length ? `${pl(yes.length, 'photo')} confirmed as ${who}${rest.length ? `, ${rest.length} probable` : ''}` : `${pl(rest.length, 'photo')} filed as probably ${who}`}`, 'deer/assign', { ids: yes, maybe: rest, state: 'confirmed', ...(name ? { name } : { buck_id: to }) }, { back });
    if (ok) { G = null; go('#/identify'); } else G.held = false;
  };
  const out = async (l) => {
    if (added.includes(l)) { G.more = G.more.filter((t) => t !== l[0].t); return again(); }
    const others = g.v.filter((o) => o !== l).flat().map((a) => a.id), next = g.v.find((o) => o !== l);
    if (g.v.length > 1) { if (await change('Kept apart. They won’t be put together again.', 'deer/apart', { ids: l.map((a) => a.id), others }, { back })) go(g.buck || g.v.length > 2 ? `#/group/${next[0].t}` : '#/identify'); }
    else if (g.buck && await change(`Noted: not ${nm(g.buck)}`, 'deer/rule-out', { ids: l.map((a) => a.id), buck_id: g.buck }, { back })) go('#/identify');
  };
  const known = async () => {
    const s = sheet(el('h2', {}, 'Which buck is he?'), el('p', { class: 'soft' }, 'The closest come first. You’ll see his photos beside these before anything is filed.'), el('div', { class: 'faces' }));
    const r = await api('deer/closest', { body: { ids: here } }).catch(() => ({ order: live(), ruled_out: [] })), order = r.order.filter((k) => mine(k).length);
    fill(s.querySelector('.faces'), order.length ? order.map((k) => face(k, () => { s.close(); G.b = k; draw(); })) : el('p', { class: 'soft' }, 'There’s no named buck to choose yet.'));
  };
  const pages = v.map((l) => {
    const top = clearest(l), open = G.open.has(l[0].t), n = SHOWN(), show = open || l.length <= n ? l : byTime(top.slice(0, n));
    return { a: show, head: `${day(l[0].at, false)}${added.includes(l) ? ', added by you' : ''}`, more: [l.length > n && btn(open ? 'Fewer' : phone() ? `All ${l.length}` : `All ${l.length} photos`, () => { open ? G.open.delete(l[0].t) : G.open.add(l[0].t); again(); }, 'plain tight'), el('span', { class: 'sp' }), btn(added.includes(l) ? 'Remove' : g.buck && g.v.length === 1 ? 'Not him' : 'Different deer', () => out(l), 'tight')] };
  });
  const yes = btn('', () => b ? file(null, b) : nameSheet('Name this buck', '', (name) => file(name), said()), 'go big'), note = el('span', { class: 'soft' }), every = btn('', () => { const full = pages.flatMap((q) => q.a).every((a) => G.set.has(a.id)); for (const a of pages.flatMap((q) => q.a)) full ? G.set.delete(a.id) : G.set.add(a.id); grid.paint(); });
  const said = () => { const k = G.set.size, n = here.length; return !k ? `None ticked: ${n > 1 ? `all ${n}` : 'it'} will be filed as probable.` : k < n ? `${pl(k, 'ticked photo')} confirmed. The other ${n - k} filed as probable.` : `All ${n} photos confirmed.`; };
  const grid = picker(pages, G.set, () => { const k = G.set.size; yes.textContent = b ? (k ? `Yes, this is ${nm(b)}` : `Probably ${nm(b)}`) : 'Name him'; note.textContent = said(); const s = pages.flatMap((q) => q.a); every.textContent = s.every((a) => G.set.has(a.id)) ? 'Tick none' : `Tick all ${s.length} shown`; }, { word: 'Him', act: false, mode: phone() ? 'rack' : 'deer' });
  const refs = b ? ['f', 's', 'b'].map((k) => best(mine(b), k)).filter(Boolean) : [], near = (g.near || []).map((q) => q.buck ? { ...q, a: best(mine(q.buck)) } : { ...q, v: visits(q.tracks.filter((t) => !G.more.includes(t))) }).filter((q) => q.buck ? q.a && q.buck !== b && !g.buck : q.v.length);
  fill(root, el('div', { class: 'head keep' }, el('div', { class: 'bar title' }, ico('back', 'Back to all groups', () => { G = null; go('#/identify'); }), el('div', {}, el('h1', {}, b ? `Is this ${nm(b)}?` : 'Is this all one buck?'), el('p', { class: 'soft sub' }, `${pl(v.length, 'visit')}, ${pl(photos.length, 'photo')}. Tick the photos you’re sure of.`)))),
    b ? el('div', { class: 'refs' }, el('span', { class: 'soft' }, `${nm(b)}, for reference`), refs.map((a) => el('button', { type: 'button', class: 'face', 'aria-label': `Look closer at ${nm(b)}`, onclick: () => viewer(clearest(mine(b)), clearest(mine(b)).indexOf(a), { act: false }) }, photo(a, { cap: VIEW[a.v], mode: phone() ? 'rack' : 'deer' }))), !g.buck && btn('Not him', () => { G.b = 0; again(); }, 'plain')) : null, grid,
    near.length ? el('div', { class: 'nearby' }, el('h2', {}, 'Could these be him too?'), el('p', { class: 'soft' }, 'Less alike. Tap one to add it to this group.'), el('div', { class: 'faces' }, near.map((q) => el('button', { type: 'button', class: 'pickface', onclick: () => { if (q.buck) G.b = q.buck; else G.more.push(...q.tracks); draw(true); } }, photo(q.a || best(q.v.flat()), { mode: 'rack', cap: q.buck ? `${nm(q.buck)}?` : `${pl(q.v.length, 'visit')}, ${dates(q.v)}` }))))) : null,
    el('div', { class: 'foot' }, yes, every, b ? null : btn(phone() ? 'Already named' : 'He’s a buck I’ve named', known), note));
}
