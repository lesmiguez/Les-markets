// One buck through the years: the same view of him every season, with what is known and what changed.
import { el, btn, ico, seg, pl, phone, day, chip } from './ui.js';
import { K, VIEW, nm, mine, seasons, inSeason, shot, clearest, facts, range, sl, when } from './data.js';
import { photo } from './photo.js';
import { pair } from './compare.js';

export const G = { side: 'f', frame: 'rack' };
const SIDES = ['f', 's', 'b'], low = (v) => VIEW[v].toLowerCase(), words = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const HOWP = { counted: 'full count', estimated: 'your estimate', visible_minimum: 'visible so far' };

/** How sure a season is. Confirmed only if a person confirmed photos from that season. */
export function status(b, y) {
  const l = inSeason(b, y), yes = l.filter((a) => a.sure).length, away = K.bucks[b]?.away[y] || [];
  const ai = !yes && l.length > 0 && l.every((a) => a.ai), kind = !l.length ? '' : ai ? 'ai' : yes ? 'yes' : 'maybe';
  return { l, yes, away, ai, kind, maybe: l.length ? !yes : false, cls: l.length && !yes ? ai ? ' maybe ai' : ' maybe' : '', text: !l.length ? (away.length ? 'Seen, no photos here' : '') : !yes ? (l.every((a) => a.ai) ? 'AI-identified' : 'Probably him') : yes === l.length ? 'Confirmed' : `${yes} of ${l.length} confirmed` };
}
/** What changed since the season before that has details. Worked out only from what a person entered, never from the photos. */
export function growth(b, y) {
  const now = K.records[`${b}-${y}`], ys = seasons(b).filter((x) => x < y); if (!ys.length) return null;
  const from = ys.filter((x) => { const r = K.records[`${b}-${x}`]; return r && (r.points_total != null || r.score_low != null); }).at(-1) ?? ys.at(-1), was = K.records[`${b}-${from}`], gap = y - from, out = [], sure = (r) => r.points_certainty !== 'visible_minimum';
  if (now?.points_total != null && was?.points_total != null) {
    const d = now.points_total - was.points_total;
    out.push(!sure(now) || !sure(was) ? 'Points can’t be compared yet' : d ? `${Math.abs(d)} ${d > 0 ? 'more' : 'fewer'} point${Math.abs(d) === 1 ? '' : 's'}` : 'Same number of points');
  }
  if (now?.score_low != null && was?.score_low != null) { const mid = (r) => (r.score_low + (r.score_high ?? r.score_low)) / 2, d = Math.round(mid(now) - mid(was)), firm = now.score_type === 'measured' && was.score_type === 'measured'; out.push(d ? `${firm ? '' : 'About '}${Math.abs(d)}″ ${d > 0 ? 'more' : 'less'} score` : 'About the same score'); }
  const doubt = status(b, y).maybe || status(b, from).maybe;
  return { from, since: `Since ${from}${gap > 1 ? `, ${words[gap] || gap} seasons` : ''}${doubt ? ', if both are him' : ''}`, out };
}
export function pic(b, y) { const a = shot(b, y, G.side); if (a) return [a, VIEW[G.side]]; const o = clearest(inSeason(b, y))[0]; return o ? [o, `No ${low(G.side)} photo, showing ${o.v ? low(o.v) : 'his clearest'}`, true] : [null]; }

export const toggles = (b, again) => [seg(SIDES.map((k) => [k, VIEW[k], !mine(b).some((a) => a.v === k)]), G.side, (k) => { G.side = k; again(); }, 'Angle for every year'), seg([['rack', 'Antlers'], ['deer', 'Whole deer']], G.frame, (k) => { G.frame = k; again(); }, 'How close')];

export function timeline(b, { edit, all, open, trio }) {
  const known = seasons(b), ys = known.length ? Array.from({ length: known.at(-1) - known[0] + 1 }, (_, i) => known[0] + i) : [], m = phone();
  const score = (y) => K.records[`${b}-${y}`]?.score_low != null ? K.records[`${b}-${y}`] : null, tallest = Math.max(0, ...ys.map((y) => score(y) ? score(y).score_high ?? score(y).score_low : 0)), secs = {};
  const add = (t, y) => el('button', { type: 'button', class: 'fill-in', onclick: () => edit(y) }, t);
  const column = (y) => {
    const s = status(b, y), f = facts(b, y), r = f.r, d = K.bucks[b].ages[y], g = growth(b, y);
    if (!known.includes(y)) return secs[y] = el('section', { class: 's gapyr' }, el('div', { class: 'yr' }, el('h2', {}, y)), el('div', { class: 'hole' }, el('div', {}, el('b', {}, 'No photos'), el('span', { class: 'soft' }, 'Not seen, or not matched yet'))));
    const [a, cap, missing] = pic(b, y), sc = score(y), est = sc && sc.score_type !== 'measured', dates = [...s.l.filter((o) => o.ts).map((o) => o.ts.slice(0, 10)), ...s.away].sort();
    const age = r?.age_low != null ? [(r.age_basis === 'known' ? '' : 'About ') + range(r.age_low, r.age_high), r.age_basis === 'known' ? 'years, known' : 'years, your estimate'] : d ? ['About ' + range(d.low, d.high), `years, counted from ${String(d.from).slice(0, 4)}`] : null, pts = r?.points_total != null ? [(r.points_certainty === 'visible_minimum' ? 'At least ' : r.points_certainty === 'estimated' ? 'About ' : '') + r.points_total, 'points, ' + (HOWP[r.points_certainty] || 'as entered')] : null;
    const cell = (x, t) => el('button', { type: 'button', class: 'cell', onclick: () => edit(y), 'aria-label': `${x ? x.join(' ') : 'Add ' + t} for ${y}` }, x ? [el('b', {}, x[0]), el('small', {}, x[1])] : [el('b', { class: 'none' }, 'Add'), el('small', {}, t)]);
    return secs[y] = el('section', { class: 's' + s.cls }, el('div', { class: 'yr' }, el('h2', { title: `${sl(y)} season` }, y), el('span', {}, s.kind ? chip(s.kind, s.text) : s.text, s.l.length ? ` ${pl(s.l.length, 'photo')}` : '')),
      known.length === 1 && a ? trio(y) : a ? el('button', { type: 'button', class: 'face big', 'aria-label': `Open ${y} beside the season before`, onclick: () => open(y) }, photo(a, { ratio: m ? '1' : '3/4', mode: G.frame, cap: [el('span', { class: missing ? 'missing' : '' }, cap), el('small', {}, when(a))] })) : el('div', { class: 'hole' }, el('div', {}, el('b', {}, 'Photos not on this computer'), el('span', { class: 'soft' }, 'He was seen on the dates below'))),
      tallest ? el('div', { class: 'chart ' + (sc ? est ? 'est' : 'real' : 'blank') }, sc ? [el('button', { type: 'button', onclick: () => edit(y), style: `bottom:${((sc.score_low + (sc.score_high ?? sc.score_low)) / 2) + 6}px` }, el('b', {}, range(sc.score_low, sc.score_high) + '″'), el('small', {}, est ? 'estimated gross' : 'measured gross')), el('i', { style: `height:${(sc.score_low + (sc.score_high ?? sc.score_low)) / 2}px` })] : add('Add his score', y)) : null,
      el('div', { class: 'f duo2' }, cell(age, 'age'), cell(pts, 'points'), tallest ? null : cell(null, 'score')),
      el('div', { class: 'up' }, g ? [el('small', {}, g.since), g.out.length ? g.out.map((t) => el('b', {}, t)) : el('span', { class: 'soft' }, 'Add points or a score to see the change')] : [el('small', {}, 'First season'), el('b', {}, known.length > 1 ? 'Growth is measured from here' : 'His timeline starts here')]),
      el('div', { class: 'f duo2' }, dates.length ? [['First seen', dates[0]], ['Last seen', dates.at(-1)]].map(([k, v]) => el('div', {}, el('small', {}, k), el('div', {}, day(v)))) : el('span', { class: 'soft' }, 'No dates known')),
      el('div', { class: 'f' }, el('small', {}, 'What stood out'), r?.antler_notes || r?.notes ? el('div', {}, [r.antler_notes, r.notes].filter(Boolean).join(' ')) : add('Add a note', y)),
      s.l.length ? el('div', { class: 'f last' }, btn(`All ${pl(s.l.length, 'photo')}`, () => all(y), 'tight')) : el('div'));
  };
  const body = el('div', { class: 'grow years' + (known.length === 1 ? ' single' : ''), style: `--cols:${ys.map((y) => known.includes(y) ? 'minmax(236px,1fr)' : 'minmax(118px,.42fr)').join(' ')};--chart:${tallest + 62}px;--rows:${tallest ? 8 : 7}` }, ys.map(column));
  const strip = m && ys.length > 1 ? el('div', { class: 'ystrip' }, ys.map((y) => { const [a] = known.includes(y) ? pic(b, y) : [null]; return el('button', { type: 'button', class: !known.includes(y) ? 'gapyr' : status(b, y).cls, 'aria-label': `Go to ${y}`, onclick: () => secs[y].scrollIntoView({ behavior: 'smooth' }) }, a ? photo(a, { ratio: '3/4', mode: G.frame }) : el('span', { class: 'hole' }), el('span', {}, y)); })) : null;
  const some = (f) => known.some(f), key = [[tallest && some((y) => score(y)?.score_type === 'measured'), 'yes', 'Measured'], [tallest && some((y) => score(y) && score(y).score_type !== 'measured'), 'maybe', 'Your estimate'], [some((y) => status(b, y).ai), 'aidoubt', 'AI-identified'], [some((y) => status(b, y).maybe && !status(b, y).ai), 'doubt', 'Probably him'], [ys.length > known.length, 'empty', 'No photos of him that season']].filter((k) => k[0]);
  return [strip, body, key.length ? el('div', { class: 'key gap' }, key.map(([, c, t]) => el('span', {}, el('i', { class: c }), t))) : null];
}

/** One season, large, beside the season before it. */
export function grow(over, id, year, { go, draw }) {
  const b = +id, y = +year, ys = seasons(b).filter((x) => inSeason(b, x).length), at = ys.indexOf(y); if (at < 0) return go('#/buck/' + b);
  document.body.classList.add('busy');
  const was = ys[at - 1], two = was == null ? [y] : [was, y], g = growth(b, y), shown = two.map((x) => pic(b, x)), cap = (x, i) => `${x}. ${shown[i][1]}, ${when(shown[i][0])}`, step = (d) => btn(d < 0 ? 'Earlier' : 'Later', () => go(`#/grow/${b}/${ys[at + d]}`), 'tight', { disabled: ys[at + d] == null });
  const fs = two.length === 2 ? pair(shown[0][0], shown[1][0], two.map(cap), ['', ''], G.frame) : [photo(shown[0][0], { ratio: null, mode: G.frame, cls: 'fill', zoom: {}, cap: cap(y, 0) })];
  over.append(el('div', { class: 'full over growing' }, el('div', { class: 'ihead' }, el('h1', {}, two.length === 2 ? `${was} and ${y}` : `${y}`), el('span', { class: 'sp' }), phone() ? null : toggles(b, draw), step(-1), step(1), ico('x', 'Close', () => go('#/buck/' + b))), phone() ? el('div', { class: 'ihead' }, toggles(b, draw)) : null,
    el('div', { class: 'duo' + (two.length === 1 ? ' solo' : '') }, two.map((x, i) => el('div', { class: 'col' + status(b, x).cls }, el('div', { class: 'lab' }, String(x), status(b, x).kind ? chip(status(b, x).kind, status(b, x).text) : el('span', { class: 'tag' }, status(b, x).text)), fs[i]))),
    el('div', { class: 'sum' }, g ? [el('span', { class: 'soft' }, g.since), g.out.length ? g.out.map((t) => el('b', {}, t)) : el('span', {}, 'Nothing to compare yet. Add points or a score for both seasons.')] : el('span', {}, 'His first season with photos'), el('span', { class: 'sp' }), two.length === 2 ? el('a', { class: 'btn tight', href: '#/compare/' + b }, 'Choose other photos') : null)));
}
