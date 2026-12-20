// Climate: the thermostat, its mode and setpoints, and every room reading.
import { html, raw, icon, temp, toC, fromC, stepFor, titleCase } from '../ui.js';
import { state, emit } from '../store.js';
import { byKind, can, command, commandState, provenance, statusChip, unit, glyph } from '../devices.js';

const MODE_LABEL = { heat: 'Heat', cool: 'Cool', auto: 'Auto', off: 'Off', eco: 'Eco' };
const draft = {}; // deviceId -> { heat?, cool? } in Celsius, waiting to be sent
let timer = null;
let selected = null;

function current() {
  const list = byKind('thermostat');
  if (!list.length) return null;
  return list.find((d) => d.id === selected) || list[0];
}

function arc(cx, cy, r, a0, a1) {
  const p = (a) => [cx + r * Math.cos((a - 90) * Math.PI / 180), cy + r * Math.sin((a - 90) * Math.PI / 180)];
  const [x0, y0] = p(a0), [x1, y1] = p(a1);
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

function dial(d) {
  const s = d.state;
  const min = d.meta.minSetpoint ?? 9, max = d.meta.maxSetpoint ?? 32;
  const angle = (c) => -135 + 270 * Math.min(1, Math.max(0, (c - min) / (max - min)));
  const dr = draft[d.id] || {};
  const target = s.mode === 'cool' ? (dr.cool ?? s.coolSetpoint) : (dr.heat ?? s.heatSetpoint);
  const color = s.hvac === 'heating' ? 'var(--warm)' : s.hvac === 'cooling' ? 'var(--cool)' : 'var(--accent)';
  const hasTemp = typeof s.temperature === 'number';
  const u = unit();
  const label = d.online === false ? 'Offline · last known' : s.eco ? 'Eco' : s.hvac === 'heating' ? 'Heating' : s.hvac === 'cooling' ? 'Cooling' : s.mode === 'off' ? 'Off' : s.hvac ? 'Idle' : (MODE_LABEL[s.mode] || '');
  const ticks = [];
  for (let i = 0; i <= 54; i++) {
    const a = -135 + i * 5;
    const r0 = i % 9 === 0 ? 112 : 116;
    const rad = (a - 90) * Math.PI / 180;
    ticks.push(`<line x1="${140 + r0 * Math.cos(rad)}" y1="${140 + r0 * Math.sin(rad)}" x2="${140 + 122 * Math.cos(rad)}" y2="${140 + 122 * Math.sin(rad)}" stroke="#2A2A30" stroke-width="1.4"/>`);
  }
  const showTarget = typeof target === 'number' && s.mode !== 'off' && s.mode !== 'auto';
  const len = 2 * Math.PI * 100 * 0.75;
  return html`<div class="dial" role="img" aria-label="${hasTemp ? `Inside ${temp(s.temperature, u)}${u}` : 'Temperature not reported'}${showTarget ? `, set to ${temp(target, u)}${u}` : ''}">
    <svg viewBox="0 0 280 280" aria-hidden="true" style="overflow:visible">${raw(ticks.join(''))}
      <path d="${arc(140, 140, 100, -135, 135)}" fill="none" stroke="#1E1E22" stroke-width="10" stroke-linecap="round"/>
      ${showTarget && hasTemp ? html`<path class="arc-draw" style="--len:${len}" stroke-dasharray="${len}" d="${arc(140, 140, 100, Math.min(angle(s.temperature), angle(target)), Math.max(angle(s.temperature), angle(target)) + 0.01)}" fill="none" stroke="${color}" stroke-width="10" stroke-linecap="round" opacity="${d.online === false ? 0.35 : 1}"/>` : ''}
      ${hasTemp ? html`<circle cx="${140 + 100 * Math.cos((angle(s.temperature) - 90) * Math.PI / 180)}" cy="${140 + 100 * Math.sin((angle(s.temperature) - 90) * Math.PI / 180)}" r="4" fill="#F4F1EC"/>` : ''}
      ${showTarget ? html`<circle cx="${140 + 100 * Math.cos((angle(target) - 90) * Math.PI / 180)}" cy="${140 + 100 * Math.sin((angle(target) - 90) * Math.PI / 180)}" r="9" fill="#0C0C0E" stroke="${color}" stroke-width="3"/>` : ''}
    </svg>
    <div class="dial-center"><span class="dial-temp" style="${d.online === false ? 'opacity:.5' : ''}">${hasTemp ? temp(s.temperature, u) : '—'}</span><span class="dial-label">${label}</span>${typeof s.humidity === 'number' ? html`<span class="dial-sub">${s.humidity}% humidity</span>` : ''}</div>
  </div>`;
}

function setpointControl(d, which) {
  const s = d.state;
  const u = unit();
  const cmd = which === 'heat' ? 'setHeat' : 'setCool';
  const can2 = d.commands.includes(cmd) || (d.commands.includes('setRange') && s.mode === 'auto');
  const dr = draft[d.id]?.[which];
  const value = dr ?? (which === 'heat' ? s.heatSetpoint : s.coolSetpoint);
  if (typeof value !== 'number') return '';
  const disabled = !can('control.basic') || !can2 || d.online === false;
  const c = commandState(d);
  const caption = dr !== undefined ? 'Will send…' : c && c.phase !== 'unconfirmed' && /set/i.test(c.command) ? c.label : which === 'heat' ? 'Heat to' : 'Cool to';
  return html`<div class="setpoint">
    <button class="sp-btn" data-action="nudge" data-which="${which}" data-dir="-1" ${disabled ? 'disabled' : ''} aria-label="Lower ${which} setpoint">${icon('minus', 22)}</button>
    <div class="sp-val" aria-live="polite"><div class="sp-num" style="color:${which === 'heat' ? 'var(--warm)' : 'var(--cool)'}">${temp(value, u)}</div><div class="sp-cap">${caption}</div></div>
    <button class="sp-btn" data-action="nudge" data-which="${which}" data-dir="1" ${disabled ? 'disabled' : ''} aria-label="Raise ${which} setpoint">${icon('plus', 22)}</button>
  </div>`;
}

function sensorList() {
  const list = [...byKind('sensor'), ...byKind('motion', 'contact', 'leak').filter((d) => typeof d.state.temperature === 'number')];
  if (!list.length) return '';
  return html`<section class="section"><div class="section-head"><h2>Rooms</h2></div><div class="list">${list.map((d) => html`<div class="row ${d.online === false ? 'offline' : ''}" data-key="${d.id}">${glyph(d, 'off')}<span class="row-main"><span class="row-title" style="display:block">${d.room || d.name}</span><span class="row-sub" style="display:block">${d.room ? `${d.name} · ` : ''}${provenance(d, 'temperature')}</span></span><span style="text-align:right"><span style="font-size:20px;font-weight:300">${temp(d.state.temperature, unit())}</span>${typeof d.state.humidity === 'number' ? html`<span class="small muted" style="display:block">${d.state.humidity}%</span>` : ''}</span></div>`)}</div></section>`;
}

export function view() {
  if (!state.home) return html`<h1 class="title">Climate</h1><div class="skeleton" style="height:320px"></div>`;
  const all = byKind('thermostat');
  const d = current();
  if (!d) {
    return html`<header class="rise"><h1 class="title">Climate</h1><p class="lede">No thermostat connected. Connect Google Nest or a SmartThings thermostat in Settings.</p></header>${sensorList()}`;
  }
  const s = d.state;
  const modes = d.commands.includes('setMode') ? d.meta.modes || [] : [];
  const u = unit();
  const openWindow = byKind('contact').find((c) => c.state.contact === 'open' && c.online !== false);
  return html`<header class="rise"><h1 class="title">Climate</h1><p class="lede">${d.online === false ? `${d.name} is offline. Showing its last known readings.` : s.eco ? 'Eco mode is on.' : typeof s.temperature === 'number' ? `${temp(s.temperature, u)}${u} inside${s.hvac === 'heating' ? `, heating to ${temp(s.heatSetpoint, u)}` : s.hvac === 'cooling' ? `, cooling to ${temp(s.coolSetpoint, u)}` : ''}.` : 'Temperature not reported.'}</p></header>
    ${all.length > 1 ? html`<div class="seg" role="group" aria-label="Thermostat">${all.map((t) => html`<button aria-pressed="${t.id === d.id}" data-action="select" data-id="${t.id}">${t.name}</button>`)}</div>` : ''}
    <section class="card lg" style="display:flex;flex-direction:column;gap:22px">
      ${dial(d)}
      ${s.mode === 'auto' ? html`<div style="display:grid;gap:12px">${setpointControl(d, 'heat')}${setpointControl(d, 'cool')}</div>` : s.mode === 'heat' ? setpointControl(d, 'heat') : s.mode === 'cool' ? setpointControl(d, 'cool') : ''}
      ${modes.length ? html`<div class="seg fill" role="group" aria-label="Mode">${modes.map((m) => html`<button aria-pressed="${s.mode === m}" data-action="mode" data-mode="${m}" ${!can('control.basic') || d.online === false ? 'disabled' : ''}>${MODE_LABEL[m] || titleCase(m)}</button>`)}</div>` : ''}
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px"><span class="small faint">${provenance(d, 'temperature')}</span>${commandState(d) ? statusChip(d) : ''}</div>
      ${d.meta.notes?.length ? html`<p class="help">${d.meta.notes.join(' ')}</p>` : ''}
    </section>
    ${openWindow && (s.hvac === 'heating' || s.hvac === 'cooling') ? html`<div class="attn"><div class="attn-head"><span class="attn-icon">${icon('window', 20)}</span><div><p class="attn-title">${openWindow.name} is open</p><p class="attn-detail">The system is ${s.hvac}. Close it or turn the system off to save energy.</p></div></div></div>` : ''}
    <div class="stat-row">
      <div class="stat"><div class="stat-v">${typeof s.humidity === 'number' ? `${s.humidity}%` : '—'}</div><div class="stat-k">Humidity</div></div>
      <div class="stat"><div class="stat-v">${MODE_LABEL[s.mode] || '—'}</div><div class="stat-k">Mode</div></div>
      <div class="stat"><div class="stat-v">${s.hvac ? titleCase(s.hvac) : '—'}</div><div class="stat-k">System</div></div>
    </div>
    ${sensorList()}`;
}

function flush(d) {
  const dr = draft[d.id];
  if (!dr) return;
  delete draft[d.id];
  if (d.state.mode === 'auto' && d.commands.includes('setRange')) {
    command(d, 'setRange', { heat: dr.heat ?? d.state.heatSetpoint, cool: dr.cool ?? d.state.coolSetpoint });
  } else if (dr.heat !== undefined) command(d, 'setHeat', dr.heat);
  else if (dr.cool !== undefined) command(d, 'setCool', dr.cool);
}

export const actions = {
  select(el) { selected = el.dataset.id; emit(); },
  nudge(el) {
    const d = current();
    if (!d) return;
    const u = unit();
    const which = el.dataset.which;
    const base = draft[d.id]?.[which] ?? (which === 'heat' ? d.state.heatSetpoint : d.state.coolSetpoint);
    // Step in the household's unit so each press moves one visible degree.
    const shown = fromC(base, u) + Number(el.dataset.dir) * stepFor(u);
    const c = Math.min(d.meta.maxSetpoint ?? 32, Math.max(d.meta.minSetpoint ?? 9, toC(shown, u)));
    draft[d.id] = { ...(draft[d.id] || {}), [which]: Math.round(c * 10) / 10 };
    emit();
    clearTimeout(timer);
    timer = setTimeout(() => flush(d), 1200);
  },
  mode(el) { const d = current(); if (d && d.state.mode !== el.dataset.mode) command(d, 'setMode', el.dataset.mode); },
};
