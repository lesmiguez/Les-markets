// Several visits that look like one buck, put side by side so one answer can cover them all. Nothing is filed until a person says so.
import { el, fill, btn, ico, pl, phone, day, sheet, sure, api } from './ui.js';
import { K, VIEW, all, nm, mine, live, best, clearest, byTime, change, toName, setAside, unnamed, aside, edition, seasons, sl } from './data.js';
import { photo, viewer, picker } from './photo.js';
import { nameSheet, face } from './who.js';
import { finished } from './identify.js';
import { draw, go } from './main.js';

let S = { ready: false, share: 0, groups: [], at: -1 }, asking = -1, timer, G = null; // S: the proposals. G: the group being looked at
const SHOWN = () => phone() ? 4 : 5;
export const leaveGroup = () => { G = null; };

const visits = (tracks) => tracks.map((t) => all.filter((a) => a.t === t && unnamed(a) && !aside(a))).filter((l) => l.length).map(byTime);
const list = () => S.groups.filter((g) => !g.same).map((g) => ({ ...g, v: visits(g.tracks) })).filter((g) => g.v.length >= (g.buck ? 1 : 2) && (!g.buck || K.bucks[g.buck]));
/** Two profiles that may be one buck. */
const twins = () => S.groups.filter((g) => g.same && K.bucks[g.buck] && K.bucks[g.same] && mine(g.buck).length && mine(g.same).length);
export const grouped = (t) => S.groups.some((g) => g.tracks.includes(t));
export const tiny = (t) => (S.small || []).includes(t);
export const anyGroups = () => list().length + twins().length > 0;
export const questions = () => { refresh(); return list().length + twins().length; };
const dates = (v) => { const d = v.flat().filter((a) => a.at).sort((x, y) => x.at - y.at), a = d[0], b = d[d.length - 1]; return !a ? 'No date' : day(a.at) === day(b.at) ? day(a.at) : `${day(a.at, a.y !== b.y)} to ${day(b.at)}`; };

/** Ask again whenever the answers have changed, or while the photos are still being compared. */
function refresh() {
  if (S.at === edition() && S.ready || asking === edition()) return;
  const v = asking = edition(); clearTimeout(timer);
  api('groups').then((r) => { S = { ...r, at: v }; asking = -1; if (!location.hash || /^#\/(identify|group\/.*)?$/.test(location.hash) && !G?.held) draw(true); if (!r.ready) timer = setTimeout(() => (!location.hash || /^#\/($|identify$|group)/.test(location.hash)) && refresh(), 4000); }).catch(() => { asking = -1; S = { ...S, ready: true, at: v }; });
}

const FIRST = 6; // the most useful questions come first, and that many are plenty at once
export async function overview(root) {
  refresh();
  const l = list(), two = twins(), order = S.groups.map((g) => two.includes(g) ? { g, two: true } : { g: l.find((q) => q.tracks === g.tracks) }).filter((q) => q.g), names = toName(), late = setAside().length;
  const single = names.filter((x) => x.k === 'who' && !grouped(x.a[0].t) && !tiny(x.a[0].t)), small = names.filter((x) => tiny(x.a[0].t));
  const grown = (S.years || []).filter((g) => mine(g.buck).length && mine(g.same).length).slice(0, 4);
  if (!names.length && !order.length && S.ready && S.at === edition() && !live().some((b) => mine(b).some((a) => a.ai))) return finished(root);
  const wait = !S.ready && el('div', { class: 'panel' }, el('b', {}, 'Comparing antlers'), el('p', { class: 'soft' }, `Working out which visits show the same buck${S.share > 0 && S.share < 1 ? `, ${Math.round(S.share * 100)}% done` : ''}. You can close this and come back.`));
  const done = el('div', {}), show = G2.all ? order : order.slice(0, FIRST);
  const question = ({ g, two: pair }) => pair
    ? el('a', { class: 'gcard', href: `#/merge/${g.buck}/${g.same}` }, el('span', { class: 'quad n2' }, [g.buck, g.same].map((b) => photo(best(mine(b)), { mode: 'rack', ratio: '1/1' }))), el('span', { class: 'gtext' }, el('b', {}, 'One buck or two?'), el('span', { class: 'soft' }, `${nm(g.buck)} and ${nm(g.same)}. ${pl(g.photos, 'photo')} depend on it.`)))
    : card(g);
  const strip = (items) => el('div', { class: 'grid big' }, items.map((x) => { const a = best(x.a); return el('a', { class: 'tile', href: '#/identify/' + x.id }, photo(a, { mode: 'rack', cap: `${a.at ? day(a.at) : 'No date'}${x.a.length > 1 ? `, ${x.a.length} photos` : ''}` })); }));
  fill(root, el('div', { class: 'head' }, el('div', {}, el('h1', {}, order.length ? 'Help with these' : 'Identify'), el('p', { class: 'soft sub' }, order.length ? `${order.length > FIRST ? `The ${FIRST} answers that help most come first.` : 'The matches the app wasn’t sure enough to file by itself.'} Skip any you can’t tell.` : S.ready ? 'No questions right now.' : ''))),
    done, wait, el('div', { class: 'gcards' }, show.map(question)), order.length > FIRST && !G2.all ? el('div', { class: 'bar gap' }, btn(`Show all ${order.length}`, () => { G2.all = true; draw(true); })) : null,
    grown.length ? el('section', {}, el('h2', { class: 'sec' }, 'Same buck, another year?'), el('p', { class: 'soft gapdown' }, 'Antlers change every season, so the app can’t tell and never joins these. Ears, face, scars and body are what to look at.'), el('div', { class: 'gcards' }, grown.map((g) => el('a', { class: 'gcard', href: `#/merge/${g.buck}/${g.same}` }, el('span', { class: 'quad n2' }, [g.buck, g.same].map((b) => photo(best(mine(b)), { mode: 'deer', ratio: '1/1' }))), el('span', { class: 'gtext' }, el('b', {}, `Could ${nm(g.same)} be ${nm(g.buck)}?`), el('span', { class: 'soft' }, `${sl(seasons(g.buck).at(-1))} and ${sl(seasons(g.same)[0])}`)))))) : null,
    single.length ? el('section', {}, el('h2', { class: 'sec' }, `No match yet: ${single.length}`), el('p', { class: 'soft gapdown' }, 'Good antlers, but nothing close enough to put them with. They’re checked again whenever you add photos, so you can leave them.'), strip(single.slice(0, 12)), el('div', { class: 'bar gap' }, el('a', { class: 'btn', href: '#/identify/next' }, 'Go through them one at a time'))) : null,
    small.length ? el('details', { class: 'gap2' }, el('summary', {}, `Small racks: ${pl(small.length, 'visit')}`), el('p', { class: 'soft gapdown' }, 'Spikes, small forks and distant deer look too alike to tell apart from the photos, so the app neither files them nor asks about them. Name one yourself if you know him.'), strip(small)) : null,
    late ? el('div', { class: 'bar gap' }, el('a', { class: 'btn plain', href: '#/aside' }, `Set aside: ${late}`)) : null);
  const f = await api('filing').catch(() => null);
  if (f) fill(done, f.photos ? el('div', { class: 'panel filed' }, el('div', {}, el('b', {}, `${pl(f.photos, 'photo')} filed by the app`), el('p', { class: 'soft' }, `${[f.visits && `${pl(f.visits, 'whole visit')} of ${pl(f.bucks, 'buck')}`, f.finished && `the other photos of ${pl(f.finished, 'visit')} that already had a name`].filter(Boolean).join(', and ')}. Marked AI-identified until you confirm them.`)), btn('Take it all back', async () => { if (await sure('Take back everything the app filed?', 'Your own answers stay. These visits then wait for you, and the app won’t file them again unless you turn filing back on in Settings.', 'Take it back')) { if (await change('Taken back', 'filing/take-back', {})) draw(true); } }, 'plain')) : !f.on ? el('div', { class: 'panel' }, el('b', {}, 'Filing by itself is off'), el('p', { class: 'soft' }, 'Turn it on in Settings, under Finding bucks.')) : null);
}
const G2 = { all: false };
function card(g) {
  const faces = g.v.map((v) => best(v)).sort((a, b) => b.q - a.q); for (const a of clearest(g.v.flat())) if (faces.length < 2 && !faces.includes(a)) faces.push(a); const n = faces.length < 4 ? 2 : 4;
  return el('a', { class: 'gcard', href: `#/group/${g.tracks[0]}` }, el('span', { class: 'quad n' + Math.min(n, faces.length) }, faces.slice(0, n).map((a) => photo(a, { mode: 'rack', ratio: '1/1' }))),
    el('span', { class: 'gtext' }, el('b', {}, g.buck ? `Is this ${nm(g.buck)}?` : 'One new buck?'), el('span', { class: 'soft' }, `${pl(g.v.length, 'visit')}, ${pl(g.v.flat().length, 'photo')}. ${dates(g.v)}`)));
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
    return { a: show, head: `${day(l[0].at, false)}${added.includes(l) ? ', added by you' : ''}`, more: [l.length > n && btn(open ? 'Fewer' : phone() ? `All ${l.length}` : `All ${l.length} photos`, () => { open ? G.open.delete(l[0].t) : G.open.add(l[0].t); again(); }, 'plain tight'), el('span', { class: 'sp' }), g.buck && v.length === 1 ? null : btn(added.includes(l) ? 'Remove' : 'Different deer', () => out(l), 'tight')] };
  });
  const yes = btn('', () => b ? file(null, b) : nameSheet('Name this buck', '', (name) => file(name), said()), 'go big'), note = el('span', { class: 'soft' }), every = btn('', () => { const full = pages.flatMap((q) => q.a).every((a) => G.set.has(a.id)); for (const a of pages.flatMap((q) => q.a)) full ? G.set.delete(a.id) : G.set.add(a.id); grid.paint(); });
  const said = () => { const k = G.set.size, n = here.length; return !k ? `None ticked: ${n > 1 ? `all ${n}` : 'it'} will be filed as probable.` : k < n ? `${pl(k, 'ticked photo')} confirmed. The other ${n - k} filed as probable.` : `All ${n} photos confirmed.`; };
  const grid = picker(pages, G.set, () => { const k = G.set.size; yes.textContent = b ? (k ? `Yes, this is ${nm(b)}` : `Probably ${nm(b)}`) : 'Name him'; note.textContent = said(); const s = pages.flatMap((q) => q.a); every.textContent = s.every((a) => G.set.has(a.id)) ? 'Tick none' : `Tick all ${s.length} shown`; }, { word: 'Him', act: false, mode: phone() ? 'rack' : 'deer' });
  const refs = b ? ['f', 's', 'b'].map((k) => best(mine(b), k)).filter(Boolean) : [], near = (g.near || []).map((q) => q.buck ? { ...q, a: best(mine(q.buck)) } : { ...q, v: visits(q.tracks.filter((t) => !G.more.includes(t))) }).filter((q) => q.buck ? q.a && q.buck !== b && !g.buck : q.v.length);
  fill(root, el('div', { class: 'head keep' }, el('div', { class: 'bar title' }, ico('back', 'Back to all groups', () => { G = null; go('#/identify'); }), el('div', {}, el('h1', {}, b ? `Is this ${nm(b)}?` : 'Is this all one buck?'), el('p', { class: 'soft sub' }, `${pl(v.length, 'visit')}, ${pl(photos.length, 'photo')}. Tick the photos you’re sure of.`)))),
    b ? el('div', { class: 'refs' }, el('span', { class: 'soft' }, `${nm(b)}, for reference`), refs.map((a) => el('button', { type: 'button', class: 'face', 'aria-label': `Look closer at ${nm(b)}`, onclick: () => viewer(clearest(mine(b)), clearest(mine(b)).indexOf(a), { act: false }) }, photo(a, { cap: VIEW[a.v], mode: phone() ? 'rack' : 'deer' }))), !g.buck && btn('Not him', () => { G.b = 0; again(); }, 'plain')) : null, grid,
    near.length ? el('div', { class: 'nearby' }, el('h2', {}, 'Could these be him too?'), el('p', { class: 'soft' }, 'Less alike. Tap one to add it to this group.'), el('div', { class: 'faces' }, near.map((q) => el('button', { type: 'button', class: 'pickface', onclick: () => { if (q.buck) G.b = q.buck; else G.more.push(...q.tracks); draw(true); } }, photo(q.a || best(q.v.flat()), { mode: 'rack', cap: q.buck ? `${nm(q.buck)}?` : `${pl(q.v.length, 'visit')}, ${dates(q.v)}` }))))) : null,
    el('div', { class: 'foot' }, yes, every, g.buck ? btn('Not him', async () => { if (await change(`Noted: not ${nm(g.buck)}`, 'deer/rule-out', { ids: g.v.flat().map((a) => a.id), buck_id: g.buck }, { back })) go('#/identify'); }) : null, b ? null : btn(phone() ? 'Already named' : 'He’s a buck I’ve named', known), note));
}
