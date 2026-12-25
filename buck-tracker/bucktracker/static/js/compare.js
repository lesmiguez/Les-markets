// Two photos side by side: any buck, any season, any photo. Also the last look before two profiles are joined.
import { el, fill, btn, ico, seg, pick, phone, clock } from './ui.js';
import { K, VIEW, nm, mine, live, pictured, inSeason, shot, best, clearest, facts, sl, deer, when, change } from './data.js';
import { stage, thumb, sweep, angle, FRAMES } from './photo.js';
import { go } from './main.js';
import { join } from './bucks.js';

export let frame = phone() ? 'rack' : 'deer', linked = true;
const low = (v) => VIEW[v].toLowerCase();
export const frames = (on) => phone() ? pick('How to show the photos', FRAMES, frame, (m) => { frame = m; on(); }) : seg(FRAMES, frame, (m) => { frame = m; on(); }, 'How to show the photos');
export const linker = (on) => btn('', () => { linked = !linked; if (linked) two[1 - lead]?.follow(two[lead].view()); on(); }, 'link', { 'aria-pressed': String(linked), icon: linked ? 'link' : 'unlink', title: linked ? 'Both photos zoom together. Tap to zoom them separately.' : 'Each photo zooms by itself. Tap to zoom them together.', 'aria-label': linked ? 'Zooming together' : 'Zooming separately' });
export function labelled(b) { b.append(el('span', { class: 'donly' }, linked ? 'Zoom together' : 'Zoom separately')); return b; }
/** Two frames that follow each other's zoom while linking is on. */
export function pair(a, b, caps, notes, mode = frame) {
  two = [a, b].map((x, i) => stage(`pair ${i}`, x, { mode, cap: caps[i], note: notes[i], sync: (v) => { lead = i; if (linked) two[1 - i].follow(v); } }));
  const [p, q] = two; if (linked && p.fresh !== q.fresh) p.fresh ? p.follow(q.view()) : q.follow(p.view()); // a new photo on one side joins the other's zoom
  return two;
}
/** Says plainly when the two photos can't be compared like for like. */
export const mismatch = (a, b) => !a.v || !b.v ? 'The angle isn’t clear in one of these, so compare with care.' : a.v !== b.v ? `Different angles, ${low(a.v)} and ${low(b.v)}. Antlers will look different.` : '';

let two = [], lead = 0, S = null; // two: the frames in use. lead: the one moved last
export function compare(over, b, first, merging) {
  b = +b; const other = merging ? +first : b;
  if (!mine(b).length || !mine(other).length) return go(K.bucks[b] ? '#/buck/' + b : '#/');
  const key = [b, first, merging].join();
  if (S?.key !== key) {
    const ys = pictured(b); let L, R;
    if (merging) { const v = ['f', 's', 'b'].find((x) => best(mine(b), x) && best(mine(other), x)); L = best(mine(b), v); R = best(mine(other), v); } else {
      L = (first && deer[first]) || shot(b, ys[0], 'f') || best(mine(b)); const rest = mine(b).filter((a) => a !== L);
      R = ys.length > 1 ? (() => { const y = L.y === ys.at(-1) ? ys[0] : ys.at(-1); return shot(b, y, L.v) || best(inSeason(b, y)); })() : best(rest.filter((a) => a.ts?.slice(0, 10) !== L.ts?.slice(0, 10)), L.v || null) || best(rest) || L;
    }
    S = { key, want: '', p: [{ b, id: L.id }, { b: other, id: R.id }] };
  }
  // Built once. A press changes what is inside these parts; the photo frames and the strips are never taken off the page.
  const part = (cls, tag = 'div') => el(tag, { class: cls }), head = part('ihead'), tools = merging && phone() ? part('ihead') : null, warn = part('warn', 'p'), labs = [part('lab'), part('lab')], films = [part('film'), part('film')], drawn = [];
  let cols = null;
  const box = el('div', { class: 'full over' + (merging ? ' joining' : '') }, head, tools, warn); over.append(box);
  const strip = (i, list, now) => {
    const ids = list.map((o) => o.id).join();
    if (drawn[i] !== ids) {
      drawn[i] = ids;
      fill(films[i], list.map((o) => Object.assign(el('button', { type: 'button', class: 'fr', 'aria-label': `Use photo from ${when(o)}`, onclick: () => { S.p[i].id = o.id; S.want = ''; show(); } }, thumb(`film ${i}`, o)), { of: o.id })));
      films[i].scrollLeft = 0;
    }
    for (const t of films[i].children) t.setAttribute('aria-current', String(t.of === now.id));
  };
  const show = () => {
    for (const p of S.p) if (deer[p.id]?.who !== p.b) p.id = best(mine(p.b))?.id;
    if (S.p.some((p) => !p.id)) return go('#/');
    const at = S.p.map((p) => deer[p.id]), [x, y] = at, pool = (i) => (merging ? mine(S.p[i].b) : inSeason(S.p[i].b, at[i].y));
    const lacks = (p, a) => S.want && a.v !== S.want ? `No ${low(S.want)} photo of ${nm(p.b)}${a.y != null ? ` in ${sl(a.y)}` : ''}. ${a.v ? `Showing ${low(a.v)}.` : ''}` : '';
    const fs = pair(x, y, at.map((a) => `${phone() ? nm(a.who) + ', ' : ''}${VIEW[a.v] || 'Angle not clear'}, ${when(a)}${phone() || !a.at ? '' : ', ' + clock(a.at)}`), S.p.map((p, i) => lacks(p, at[i])));
    const both = (v) => { S.want = v; for (const p of S.p) { const y0 = deer[p.id].y; p.id = (shot(p.b, y0, v) || (merging ? best(mine(p.b), v) : null) || deer[p.id]).id; } show(); };
    const has = (v) => S.p.some((p, i) => pool(i).some((a) => a.v === v)), shown = x.v === y.v ? x.v : S.want;
    const options = merging ? null : live().filter((k) => mine(k).length).flatMap((k) => pictured(k).map((s) => [`${k}_${s}`, `${nm(k)}, ${sl(s)}`]));
    if (!cols) box.append(cols = el('div', { class: 'duo' }, fs.map((f, i) => el('div', { class: 'col' }, labs[i], f, films[i]))));
    S.p.forEach((p, i) => {
      const a = at[i], f = facts(p.b, a.y), known = [f.age, f.points && f.points + ' points', f.score].filter(Boolean).join(' · ');
      fill(labs[i], options ? pick(i ? 'Right buck and season' : 'Left buck and season', options, `${p.b}_${a.y}`, (v) => { const [k, s] = v.split('_').map(Number); p.b = k; p.id = (shot(k, s, S.want || a.v) || best(inSeason(k, s))).id; show(); }) : el('b', { class: 'big' }, nm(p.b)), el('span', { class: 'tag donly' }, known), el('span', { class: 'sp' }), !phone() ? angle(a, show) : i || merging ? null : ico('x', 'Close', () => go(`#/buck/${b}`)));
      strip(i, clearest(pool(i)).slice(0, 40), a);
    });
    const bar = [seg(['f', 's', 'b'].map((v) => [v, VIEW[v], !has(v)]), shown, both, 'Same angle for both'), el('span', { class: 'sp' }), frames(show), labelled(linker(show))];
    fill(head, el('h1', { class: merging ? '' : 'donly' }, merging ? (phone() ? 'Same buck?' : `Are ${nm(b)} and ${nm(other)} the same buck?`) : 'Compare'), tools ? el('span', { class: 'sp' }) : bar, phone() && !merging ? null : ico('x', 'Close', () => go(`#/buck/${b}`)));
    if (tools) fill(tools, bar);
    warn.textContent = mismatch(x, y); sweep();
  };
  show();
  if (merging && cols) box.append(el('div', { class: 'acts' }, btn('Same buck, join them', () => join(b, other), 'go big'), btn('Different bucks', async () => { if (await change('Kept apart. You won’t be asked about these two again.', 'deer/apart', { ids: mine(b).map((o) => o.id), others: mine(other).map((o) => o.id) })) go('#/identify'); }, 'big'), el('span', { class: 'soft donly' }, 'Check more than one angle. You can undo this later.')));
}
export const forget = () => { S = null; two = []; };
