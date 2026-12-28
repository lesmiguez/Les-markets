// Saying who a deer is: the one panel used everywhere photos are moved, named or set aside.
import { el, btn, sheet, seg, pl } from './ui.js';
import { nm, live, mine, cover, change, byTime } from './data.js';
import { photo } from './photo.js';

export function nameSheet(title, value, ok, note, pic) {
  const i = el('input', { class: 'namein', value: value || '', placeholder: 'Tall Ten, Splitbrow…', autocomplete: 'off', maxlength: 60, 'aria-label': 'Name' });
  const go = () => { const v = i.value.trim(); if (!v) return i.focus(); s.close(); ok(v); };
  i.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  const s = sheet(el('h2', {}, title), pic, note && el('p', { class: 'soft' }, note), i, el('div', { class: 'bar' }, btn('Save', go, 'go'), btn('Cancel', () => s.close(), 'plain'))); i.focus(); i.select();
}
/** The first name for a buck the app found. The photo beside the name is him by definition, so that one is confirmed and no other. */
export function nameFound(b, after) {
  const a = cover(b), rest = mine(b).length - 1;
  nameSheet('Name this buck', '', async (name) => { const r = await change(`He’s ${name} now`, `bucks/${b}/name`, { name, key: a.id }); if (r) after?.(); }, `This photo is confirmed as him.${rest ? ` The other ${rest === 1 ? 'one stays' : `${rest} stay`} AI-identified until you check ${rest === 1 ? 'it' : 'them'}.` : ''}`, el('div', { class: 'namepic' }, photo(a, { mode: 'deer' })));
}
export const face = (b, on) => el('button', { type: 'button', class: 'pickface', onclick: on }, cover(b) ? photo(cover(b), { cap: nm(b) }) : el('span', { class: 'ph none', style: 'aspect-ratio:4/3' }, el('span', { class: 'cap' }, nm(b))));

/** "Who is he really?" Moving photos away from a buck also records that they are not him. */
export function whoSheet(list, after, { title, split } = {}) {
  const was = [...new Set(list.map((a) => a.who).filter(Boolean))], from = was.length === 1 ? was[0] : 0, one = list.length === 1 && from && !split ? list[0] : null;
  const visit = one?.t ? byTime(mine(from).filter((a) => a.t === one.t)) : [];
  let ids, n, state, whole = false;
  const said = el('div', { class: 'bar gap' }), look = el('div', { class: 'burst' }), about = el('p', { class: 'soft' });
  // One wrong photo often means the whole visit is wrong. That is offered, never assumed, and the photos are shown first.
  const take = (w) => { whole = w; const l = w ? visit : list; ids = l.map((a) => a.id); n = pl(ids.length, 'photo'); state = ids.length > 1 ? 'probable' : 'confirmed'; draw(); };
  const draw = () => {
    about.textContent = `${n}${from ? `, now filed under ${nm(from)}` : ''}. The original photos are never changed.`;
    offText.textContent = `Just take ${ids.length > 1 ? `these ${ids.length}` : 'it'} off ${nm(from)}`;
    look.replaceChildren(...(whole ? visit.map((a) => photo(a, { small: true })) : [])); look.hidden = !whole;
    said.replaceChildren(...[visit.length > 1 && seg([[false, 'Just this photo'], [true, `All ${visit.length} from this visit`]], whole, take, 'Which photos')].filter(Boolean));
    sure.replaceChildren(seg([['confirmed', 'I’m sure'], ['probable', 'Probably']], state, (v) => { state = v; draw(); }, 'How sure you are'));
  };
  const sure = el('div'), offText = el('b'); take(false);
  const go = async (message, path, body) => { s.close(); if (await change(message, path, body)) after(); };
  const fresh = () => nameSheet('Name the new buck', '', (v) => go(`${v} added with ${n}`, 'deer/assign', { ids, name: v, state }), from ? `${n} will move from ${nm(from)} to him.` : null);
  const off = from ? el('button', { type: 'button', class: 'choice', onclick: () => go(`${n} taken off ${nm(from)}`, 'deer/rule-out', { ids, buck_id: from }) }, offText, el('span', { class: 'soft' }, 'You don’t need to know who he is')) : null;
  const s = sheet(el('h2', {}, title || (from ? `Not ${nm(from)}` : 'Who is this?')), about, said, look, off ? el('div', { class: 'choices' }, off) : null,
    el('div', { class: 'bar gap' }, from ? el('h3', { class: 'grow' }, 'Or say who he is') : null, sure),
    el('div', { class: 'faces' }, el('button', { type: 'button', class: 'pickface', onclick: fresh }, el('span', { class: 'ph none new', style: 'aspect-ratio:4/3' }, el('span', { class: 'cap' }, 'A new buck'))), live().filter((b) => b !== from).sort((x, y) => mine(y).length - mine(x).length).map((b) => face(b, () => go(`${n} moved to ${nm(b)}`, 'deer/assign', { ids, buck_id: b, state })))),
    el('div', { class: 'bar' }, from ? null : btn('Not sure', () => go(`${n} set aside`, 'deer/aside', { ids, how: 'unsure' })), btn('Not a buck', () => go(`${n} marked not a buck`, 'deer/aside', { ids, how: 'not_buck' })), btn('Cancel', () => s.close(), 'plain')));
  if (split) { s.close(); fresh(); }
}
