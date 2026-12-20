// Lighting & Devices: lights and plugs by room.
import { html, icon } from '../ui.js';
import { state, emit } from '../store.js';
import { byKind, can, command, commandState, provenance, rooms, glyph, devices } from '../devices.js';

let room = 'All';

function tile(d) {
  const c = commandState(d);
  const busy = c && (c.phase === 'sending' || c.phase === 'pending');
  const on = d.state.power === 'on';
  const level = typeof d.state.level === 'number' ? d.state.level : null;
  const off = d.online === false;
  const ok = can('control.basic') && !off;
  const sub = off ? provenance(d, 'power') : c?.phase === 'unconfirmed' ? 'Not confirmed — the device hasn’t reported the change' : busy ? c.label : `${d.state.power === undefined ? 'Not reported' : on ? (level !== null ? `On · ${level}%` : 'On') : 'Off'} · ${d.room || 'No room'}`;
  return html`<div class="light ${on && !off ? 'is-on' : ''} ${off ? 'offline' : ''}" data-key="${d.id}">
    <div class="light-head">${glyph(d, on && !off ? 'on' : 'off')}
      <div class="row-main" style="flex:1;min-width:0"><p class="row-title" style="font-weight:600">${d.name}</p><p class="row-sub small ${c?.phase === 'unconfirmed' ? '' : 'muted'}" style="${c?.phase === 'unconfirmed' ? 'color:var(--attention)' : ''}">${sub}</p></div>
      ${d.commands.includes('on') ? html`<button class="toggle ${busy ? 'pending' : ''}" role="switch" aria-checked="${on}" aria-label="${d.name}" data-action="toggle" data-device="${d.id}" ${!ok || busy ? 'disabled' : ''}></button>` : ''}
    </div>
    ${level !== null && d.commands.includes('setLevel') ? html`<input type="range" min="1" max="100" value="${level}" style="--pct:${level}%" aria-label="${d.name} brightness" data-input="level" data-device="${d.id}" ${!ok || busy ? 'disabled' : ''}>` : ''}
  </div>`;
}

export function view() {
  if (!state.home) return html`<h1 class="title">Lighting</h1><div class="skeleton" style="height:300px"></div>`;
  const list = byKind('light', 'switch');
  const allRooms = rooms(list);
  if (!allRooms.includes(room)) room = 'All';
  const shown = room === 'All' ? list : list.filter((d) => (d.room || 'Other') === room);
  const onCount = list.filter((d) => d.state.power === 'on' && d.online !== false).length;
  const shownOn = shown.filter((d) => d.state.power === 'on' && d.online !== false && d.commands.includes('off'));
  return html`<header class="rise"><h1 class="title">Lighting</h1><p class="lede">${list.length ? (onCount ? `${onCount} of ${list.length} on.` : 'Everything is off.') : 'No lights or plugs connected yet.'}</p></header>
    ${allRooms.length > 1 ? html`<div class="seg" role="group" aria-label="Room">${['All', ...allRooms].map((r) => html`<button aria-pressed="${r === room}" data-action="room" data-room="${r}">${r}</button>`)}</div>` : ''}
    ${shown.length ? html`<div class="grid-auto">${shown.map(tile)}</div>` : ''}
    ${shownOn.length > 1 && can('control.basic') ? html`<button class="btn ghost block" data-action="all-off">${icon('power', 18)} Turn off ${room === 'All' ? 'all' : room} (${shownOn.length})</button>` : ''}`;
}

export const actions = {
  room(el) { room = el.dataset.room; emit(); },
  toggle(el) {
    const d = devices().find((x) => x.id === el.dataset.device);
    if (d) command(d, d.state.power === 'on' ? 'off' : 'on');
  },
  async 'all-off'() {
    const list = byKind('light', 'switch').filter((d) => (room === 'All' || (d.room || 'Other') === room) && d.state.power === 'on' && d.online !== false && d.commands.includes('off'));
    await Promise.all(list.map((d) => command(d, 'off')));
  },
};

export const inputs = {
  level(el, e) {
    el.style.setProperty('--pct', `${el.value}%`);
    if (e.type === 'input') { el.dataset.dragging = '1'; return; }
    delete el.dataset.dragging;
    const d = devices().find((x) => x.id === el.dataset.device);
    if (d && Number(el.value) !== d.state.level) command(d, 'setLevel', Number(el.value));
  },
};
