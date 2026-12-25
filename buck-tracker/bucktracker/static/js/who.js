// Saying who a deer is: the one panel used everywhere photos are moved, named or set aside.
import { el, btn, sheet, seg, pl, phone } from './ui.js';
import { nm, live, mine, cover, change } from './data.js';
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
  const ids = list.map((a) => a.id), was = [...new Set(list.map((a) => a.who).filter(Boolean))], from = was.length === 1 ? was[0] : 0, n = pl(ids.length, 'photo');
  let state = ids.length > 1 ? 'probable' : 'confirmed';
  const said = el('div', {}), draw = () => said.replaceChildren(seg([['confirmed', 'I’m sure'], ['probable', 'Probably']], state, (v) => { state = v; draw(); }, 'How sure you are'));
  draw();
  const go = async (message, path, body) => { s.close(); if (await change(message, path, body)) after(); };
  const fresh = () => nameSheet('Name the new buck', '', (v) => go(`${v} added with ${n}`, 'deer/assign', { ids, name: v, state }), from ? `${n} will move from ${nm(from)} to him.` : null);
  const s = sheet(el('h2', {}, title || (from ? 'Who is he really?' : 'Who is this?')), el('p', { class: 'soft' }, `${n}${from ? `, now filed under ${nm(from)}` : ''}. The original photos are never changed.`), el('div', { class: 'bar gap' }, said),
    el('div', { class: 'faces' }, el('button', { type: 'button', class: 'pickface', onclick: fresh }, el('span', { class: 'ph none new', style: 'aspect-ratio:4/3' }, el('span', { class: 'cap' }, 'A new buck'))), live().filter((b) => b !== from).sort((x, y) => mine(y).length - mine(x).length).map((b) => face(b, () => go(`${n} moved to ${nm(b)}`, 'deer/assign', { ids, buck_id: b, state })))),
    el('div', { class: 'bar' }, from ? btn(phone() ? 'Not him, unknown' : `Not ${nm(from)}, and I don’t know who`, () => go(`${n} taken off ${nm(from)}`, 'deer/rule-out', { ids, buck_id: from })) : btn('Not sure', () => go(`${n} set aside`, 'deer/aside', { ids, how: 'unsure' })), btn('Not a buck', () => go(`${n} marked not a buck`, 'deer/aside', { ids, how: 'not_buck' })), btn('Cancel', () => s.close(), 'plain')));
  if (split) { s.close(); fresh(); }
}
