// Two photos side by side: any buck, any season, any photo. Also the last look before two profiles are joined.
import { el, fill, btn, ico, seg, pick, phone, clock } from './ui.js';
import { K, VIEW, nm, mine, live, pictured, inSeason, shot, best, clearest, facts, sl, deer, when, change } from './data.js';
import { photo, angle, FRAMES } from './photo.js';
import { go } from './main.js';
import { join } from './bucks.js';

export let frame = phone() ? 'rack' : 'deer', linked = true;
const low = (v) => VIEW[v].toLowerCase();
export const frames = (on) => phone() ? pick('How to show the photos', FRAMES, frame, (m) => { frame = m; on(); }) : seg(FRAMES, frame, (m) => { frame = m; on(); }, 'How to show the photos');
export const linker = (on) => btn('', () => { linked = !linked; on(); }, 'link', { 'aria-pressed': String(linked), icon: linked ? 'link' : 'unlink', title: linked ? 'Both photos zoom together. Tap to zoom them separately.' : 'Each photo zooms by itself. Tap to zoom them together.', 'aria-label': linked ? 'Zooming together' : 'Zooming separately' });
export function labelled(b) { b.append(el('span', { class: 'donly' }, linked ? 'Zoom together' : 'Zoom separately')); return b; }
/** Two frames that follow each other's zoom while linking is on. */
export function pair(a, b, caps, notes, mode = frame) {
  const f = []; const one = (x, i) => { f[i] = photo(x, { ratio: null, mode, cls: 'fill', cap: caps[i], zoom: { sync: (z, X, Y) => { if (linked) f[1 - i]?.setZoom(z, X, Y); } } }); if (notes[i]) f[i].append(el('span', { class: 'miss', role: 'status' }, notes[i])); return f[i]; };
  return [one(a, 0), one(b, 1)];
}
/** Says plainly when the two photos can't be compared like for like. */
export const mismatch = (a, b) => !a.v || !b.v ? 'The angle isn’t clear in one of these, so compare with care.' : a.v !== b.v ? `Different angles, ${low(a.v)} and ${low(b.v)}. Antlers will look different.` : '';

let S = null;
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
  const box = el('div', { class: 'full over' + (merging ? ' joining' : '') }); over.append(box);
  const show = () => {
    for (const p of S.p) if (deer[p.id]?.who !== p.b) p.id = best(mine(p.b))?.id;
    if (S.p.some((p) => !p.id)) return go('#/');
    const [x, y] = S.p.map((p) => deer[p.id]), pool = (p) => (p.b === (p === S.p[0] ? x : y).who ? inSeason(p.b, deer[p.id].y) : []), low2 = (p, a) => S.want && a.v !== S.want ? `No ${low(S.want)} photo of ${nm(p.b)}${a.y != null ? ` in ${sl(a.y)}` : ''}. ${a.v ? `Showing ${low(a.v)}.` : ''}` : '';
    const fs = pair(x, y, [x, y].map((a) => `${phone() ? nm(a.who) + ', ' : ''}${VIEW[a.v] || 'Angle not clear'}, ${when(a)}${phone() || !a.at ? '' : ', ' + clock(a.at)}`), S.p.map((p, i) => low2(p, i ? y : x)));
    const both = (v) => { S.want = v; for (const p of S.p) { const y0 = deer[p.id].y; p.id = (shot(p.b, y0, v) || (merging ? best(mine(p.b), v) : null) || deer[p.id]).id; } show(); };
    const has = (v) => S.p.some((p) => (merging ? mine(p.b) : pool(p)).some((a) => a.v === v)), shown = x.v === y.v ? x.v : S.want;
    const options = (merging ? null : live().filter((k) => mine(k).length).flatMap((k) => pictured(k).map((s) => [`${k}_${s}`, `${nm(k)}, ${sl(s)}`])));
    const column = (p, i) => {
      const a = deer[p.id], f = facts(p.b, a.y), known = [f.age, f.points && f.points + ' points', f.score].filter(Boolean).join(' · ');
      return el('div', { class: 'col' }, el('div', { class: 'lab' }, options ? pick(i ? 'Right buck and season' : 'Left buck and season', options, `${p.b}_${a.y}`, (v) => { const [k, s] = v.split('_').map(Number); p.b = k; p.id = (shot(k, s, S.want || a.v) || best(inSeason(k, s))).id; show(); }) : el('b', { class: 'big' }, nm(p.b)), el('span', { class: 'tag donly' }, known), el('span', { class: 'sp' }), !phone() ? angle(a, show) : i || merging ? null : ico('x', 'Close', () => go(`#/buck/${b}`))), fs[i],
        el('div', { class: 'film' }, clearest(merging ? mine(p.b) : pool(p)).slice(0, 40).map((o) => el('button', { type: 'button', class: 'fr', 'aria-current': String(o === a), 'aria-label': `Use photo from ${when(o)}`, onclick: () => { p.id = o.id; S.want = ''; show(); } }, photo(o)))));
    };
    const films = [...box.querySelectorAll('.film')].map((f) => f.scrollLeft), warn = mismatch(x, y), bar = [seg(['f', 's', 'b'].map((v) => [v, VIEW[v], !has(v)]), shown, both, 'Same angle for both'), el('span', { class: 'sp' }), frames(show), labelled(linker(show))];
    fill(box, el('div', { class: 'ihead' }, el('h1', { class: merging ? '' : 'donly' }, merging ? (phone() ? 'Same buck?' : `Are ${nm(b)} and ${nm(other)} the same buck?`) : 'Compare'), merging && phone() ? null : bar, merging && phone() ? el('span', { class: 'sp' }) : null, phone() && !merging ? null : ico('x', 'Close', () => go(`#/buck/${b}`))), merging && phone() ? el('div', { class: 'ihead' }, bar) : null, el('p', { class: 'warn' }, warn), el('div', { class: 'duo' }, S.p.map(column)),
      merging ? el('div', { class: 'acts' }, btn('Same buck, join them', () => join(b, other), 'go big'), btn('Different bucks', async () => { if (await change('Kept apart. You won’t be asked about these two again.', 'deer/apart', { ids: mine(b).map((o) => o.id), others: mine(other).map((o) => o.id) })) go('#/identify'); }, 'big'), el('span', { class: 'soft donly' }, 'Check more than one angle. You can undo this later.')) : null);
    [...box.querySelectorAll('.film')].forEach((f, i) => { f.scrollLeft = films[i] || 0; });
  };
  show();
}
export const forget = () => { S = null; };
