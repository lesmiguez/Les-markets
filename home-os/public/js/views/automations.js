// Automations: routines with a time, device or manual trigger. Only commands a device
// supports are offered, and routines never unlock doors or open garages.
import { html, icon, openSheet, closeSheet, refreshSheet, sheetHead, toast, temp, fromC, toC, ago, confirmSheet } from '../ui.js';
import { state, now, emit } from '../store.js';
import { api } from '../api.js';
import { can, devices, unit } from '../devices.js';
import { registerActions, registerInputs } from '../router.js';

let routines = null, loading = false;
const rerender = () => window.dispatchEvent(new Event('hos:rerender'));

async function load() {
  if (loading) return;
  loading = true;
  try { routines = (await api('/api/routines')).routines; } catch (err) { toast(err.message, { error: true }); routines = routines || []; }
  loading = false;
  rerender();
}
export function mount() { routines = null; load(); }

const DAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const FIELD_VALUES = { lock: ['locked', 'unlocked'], door: ['open', 'closed'], contact: ['open', 'closed'], motion: ['active', 'inactive'], water: ['wet', 'dry'], smoke: ['detected', 'clear'], co: ['detected', 'clear'], power: ['on', 'off'] };
const FIELD_LABEL = { lock: 'Lock', door: 'Door', contact: 'Contact', motion: 'Motion', water: 'Water', smoke: 'Smoke', co: 'Carbon monoxide', power: 'Power' };
const VALUE_LABEL = { locked: 'locks', unlocked: 'unlocks', open: 'opens', closed: 'closes', active: 'detects motion', inactive: 'stops detecting motion', wet: 'detects water', dry: 'is dry', detected: 'detects it', clear: 'clears', on: 'turns on', off: 'turns off' };
const CMD_LABEL = { on: 'Turn on', off: 'Turn off', setLevel: 'Set brightness', lock: 'Lock', close: 'Close', setMode: 'Set mode', setHeat: 'Set heat to', setCool: 'Set cool to', setRange: 'Set range' };
const ROUTINE_COMMANDS = Object.keys(CMD_LABEL);
const MODE_LABEL = { heat: 'Heat', cool: 'Cool', auto: 'Auto', off: 'Off', eco: 'Eco' };

const dev = (id) => devices().find((d) => d.id === id);
const dayText = (days) => days.length === 7 ? 'Every day' : days.join() === '1,2,3,4,5' ? 'Weekdays' : days.join() === '0,6' ? 'Weekends' : days.map((d) => DAY_NAMES[d]).join(', ');

function triggerText(t) {
  if (t.type === 'manual') return 'When you run it';
  if (t.type === 'time') return `${dayText(t.days)} at ${t.at}`;
  const d = dev(t.deviceId);
  return `When ${d ? d.name : 'a removed device'} ${VALUE_LABEL[t.value] || t.value}`;
}
function actionText(a) {
  const d = dev(a.deviceId);
  const u = unit();
  const v = a.command === 'setLevel' ? ` ${a.value}%` : a.command === 'setMode' ? ` ${MODE_LABEL[a.value] || a.value}` : a.command === 'setHeat' || a.command === 'setCool' ? ` ${temp(a.value, u)}` : a.command === 'setRange' ? ` ${temp(a.value.heat, u)}–${temp(a.value.cool, u)}` : '';
  return `${CMD_LABEL[a.command] || a.command}${v} · ${d ? d.name : 'removed device'}`;
}

export function view() {
  const manage = can('routines.manage');
  return html`<header class="topbar hide-desktop"><a class="back" href="/" data-link>${icon('back', 18)} Home</a></header>
    <header class="rise" style="display:flex;justify-content:space-between;align-items:flex-end;gap:16px"><div><h1 class="title">Automations</h1><p class="lede">Routines run in the cloud, even when no one has Home OS open.</p></div></header>
    ${manage ? html`<button class="btn primary lg block" data-action="new-routine">${icon('plus', 18)} New routine</button>` : ''}
    ${routines === null ? html`<div class="skeleton" style="height:200px"></div>` : routines.length ? html`<div class="list">${routines.map((r) => html`<div class="row" data-key="${r.id}" style="align-items:flex-start;padding-top:16px;padding-bottom:16px">
        <span class="glyph ${r.enabled ? 'secure' : ''}">${icon(r.trigger.type === 'time' ? 'clock' : r.trigger.type === 'device' ? 'sensor' : 'play', 18)}</span>
        <div class="row-main"><p class="row-title">${r.name}${r.pinned ? html` <span class="chip plain" style="margin-left:6px">Scene</span>` : ''}</p>
          <p class="small muted">${triggerText(r.trigger)}</p>
          <p class="small faint">${r.actions.map(actionText).join(' · ')}</p>
          ${r.lastRunAt ? html`<p class="tiny faint" style="margin-top:4px">Last ran ${ago(r.lastRunAt, now())}${r.lastResult?.results?.some((x) => !x.ok) ? ' · some actions failed' : ''}</p>` : ''}
          <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">
            ${can('control.basic') ? html`<button class="btn sm" data-action="run" data-id="${r.id}">${icon('play', 14)} Run</button>` : ''}
            ${manage ? html`<button class="btn sm ghost" data-action="edit" data-id="${r.id}">Edit</button>` : ''}
          </div></div>
        ${manage ? html`<button class="toggle plain" role="switch" aria-checked="${r.enabled}" aria-label="${r.name} enabled" data-action="enable" data-id="${r.id}"></button>` : ''}
      </div>`)}</div>` : html`<div class="empty"><span class="glyph">${icon('routine', 24)}</span><p>No routines yet.</p><p class="small faint">Try “Lock the doors at 23:00” or “Turn the porch light off when the front door locks”.</p></div>`}
    <p class="foot">Device triggers run when Home OS sees the change: within about 30 seconds while someone has Home OS open, otherwise within 15 minutes. Routines can lock doors and close the garage, but never unlock or open them.</p>`;
}

// ---------- Editor ----------
let draft = null, editorError = '', onSaved = null;

function deviceOptions(filter, selected) {
  return devices().filter(filter).map((d) => html`<option value="${d.id}" ${d.id === selected ? 'selected' : ''}>${d.name}${d.room ? ` · ${d.room}` : ''}</option>`);
}
const triggerDevices = (d) => Object.keys(FIELD_VALUES).some((f) => d.state[f] !== undefined);
const actionDevices = (d) => d.commands.some((c) => ROUTINE_COMMANDS.includes(c));

function actionEditor(a, i) {
  const d = dev(a.deviceId);
  const cmds = d ? d.commands.filter((c) => ROUTINE_COMMANDS.includes(c)) : [];
  const u = unit();
  let valueField = '';
  if (a.command === 'setLevel') valueField = html`<input class="input" type="number" min="1" max="100" value="${a.value ?? 50}" data-input="action-value" data-i="${i}" aria-label="Brightness percent">`;
  if (a.command === 'setMode') valueField = html`<select class="input" data-input="action-value" data-i="${i}" aria-label="Mode">${(d?.meta.modes || []).map((m) => html`<option value="${m}" ${m === a.value ? 'selected' : ''}>${MODE_LABEL[m] || m}</option>`)}</select>`;
  if (a.command === 'setHeat' || a.command === 'setCool') valueField = html`<input class="input" type="number" step="${u === 'F' ? 1 : 0.5}" value="${fromC(a.value ?? 20, u)}" data-input="action-temp" data-i="${i}" aria-label="Temperature in °${u}">`;
  if (a.command === 'setRange') valueField = html`<div style="display:flex;gap:8px"><input class="input" type="number" value="${fromC(a.value?.heat ?? 20, u)}" data-input="action-range" data-part="heat" data-i="${i}" aria-label="Heat to °${u}"><input class="input" type="number" value="${fromC(a.value?.cool ?? 25, u)}" data-input="action-range" data-part="cool" data-i="${i}" aria-label="Cool to °${u}"></div>`;
  return html`<div class="card" style="background:var(--surface-2);display:flex;flex-direction:column;gap:10px" data-key="action-${i}">
    <div style="display:flex;gap:8px"><select class="input" data-input="action-device" data-i="${i}" aria-label="Device"><option value="">Choose a device</option>${deviceOptions(actionDevices, a.deviceId)}</select>
      <button class="icon-btn" data-action="remove-action" data-i="${i}" aria-label="Remove action">${icon('close', 16)}</button></div>
    ${d ? html`<select class="input" data-input="action-command" data-i="${i}" aria-label="Command">${cmds.map((c) => html`<option value="${c}" ${c === a.command ? 'selected' : ''}>${CMD_LABEL[c]}</option>`)}</select>` : ''}
    ${valueField}
  </div>`;
}

function editorView() {
  const t = draft.trigger;
  const td = t.type === 'device' ? dev(t.deviceId) : null;
  const fields = td ? Object.keys(FIELD_VALUES).filter((f) => td.state[f] !== undefined) : [];
  return html`${sheetHead(draft.id ? 'Edit routine' : 'New routine')}
    <div class="form">
      <div class="field"><label for="r-name">Name</label><input id="r-name" class="input" maxlength="60" value="${draft.name}" data-input="name" placeholder="Evening"></div>
      <div class="field"><span class="label">When</span>
        <div class="seg fill" role="group" aria-label="Trigger">${[['time', 'Time'], ['device', 'Device'], ['manual', 'Manually']].map(([v, l]) => html`<button aria-pressed="${t.type === v}" data-action="trigger-type" data-type="${v}">${l}</button>`)}</div>
        ${t.type === 'time' ? html`<input class="input" type="time" value="${t.at}" data-input="time" aria-label="Time">
          <div class="days" role="group" aria-label="Days">${DAYS.map((l, i) => html`<button aria-pressed="${t.days.includes(i)}" data-action="day" data-day="${i}" aria-label="${DAY_NAMES[i]}">${l}</button>`)}</div>` : ''}
        ${t.type === 'device' ? html`<select class="input" data-input="trigger-device" aria-label="Device"><option value="">Choose a device</option>${deviceOptions(triggerDevices, t.deviceId)}</select>
          ${td ? html`<div style="display:flex;gap:8px"><select class="input" data-input="trigger-field" aria-label="Reading">${fields.map((f) => html`<option value="${f}" ${f === t.field ? 'selected' : ''}>${FIELD_LABEL[f]}</option>`)}</select>
            <select class="input" data-input="trigger-value" aria-label="Value">${(FIELD_VALUES[t.field] || []).map((v) => html`<option value="${v}" ${v === t.value ? 'selected' : ''}>${VALUE_LABEL[v]}</option>`)}</select></div>` : ''}
          <p class="help">Runs when Home OS sees the change — within about 30 seconds while the app is open, otherwise within 15 minutes.</p>` : ''}
      </div>
      <div class="field"><span class="label">Do</span>${draft.actions.map(actionEditor)}
        <button class="btn ghost" data-action="add-action">${icon('plus', 16)} Add action</button>
        <p class="help">Only actions each device supports are listed. Unlocking and opening always need a person.</p></div>
      <div class="row" style="padding:0;min-height:44px"><span class="row-main"><span class="row-title" style="display:block">Show as a scene on Home</span></span><button class="toggle plain" role="switch" aria-checked="${draft.pinned}" data-action="pin" aria-label="Show as a scene"></button></div>
      ${editorError ? html`<p class="error-text" role="alert">${editorError}</p>` : ''}
      <button class="btn primary lg block" data-action="save-routine">Save</button>
      ${draft.id ? html`<button class="btn danger block" data-action="delete-routine">Delete routine</button>` : ''}
    </div>`;
}

export function openRoutineEditor(r, saved) {
  draft = JSON.parse(JSON.stringify(r || { name: '', enabled: true, pinned: false, trigger: { type: 'time', at: '22:00', days: [0, 1, 2, 3, 4, 5, 6] }, actions: [{ deviceId: '', command: '' }] }));
  if (draft.trigger.type === 'time' && !draft.trigger.days) draft.trigger.days = [0, 1, 2, 3, 4, 5, 6];
  editorError = '';
  onSaved = saved || null;
  openSheet(editorView, { label: 'Routine' });
}

const upd = () => refreshSheet();

registerActions({
  'new-routine'() { openRoutineEditor(null); },
  edit(el) { const r = routines?.find((x) => x.id === el.dataset.id); if (r) openRoutineEditor(r); },
  async run(el) {
    try {
      const r = await api(`/api/routines/${el.dataset.id}/run`, { method: 'POST', body: {} });
      const bad = r.results.filter((x) => !x.ok);
      toast(bad.length ? bad[0].error : 'Sent. Each device confirms when it reports back.', { error: !!bad.length });
      load();
    } catch (err) { toast(err.message, { error: true }); }
  },
  async enable(el) {
    const r = routines?.find((x) => x.id === el.dataset.id);
    if (!r) return;
    try { await api(`/api/routines/${r.id}`, { method: 'PUT', body: { ...r, enabled: !r.enabled } }); load(); } catch (err) { toast(err.message, { error: true }); }
  },
  'trigger-type'(el) {
    const type = el.dataset.type;
    draft.trigger = type === 'time' ? { type, at: '22:00', days: [0, 1, 2, 3, 4, 5, 6] } : type === 'device' ? { type, deviceId: '', field: '', value: '' } : { type };
    upd();
  },
  day(el) {
    const d = Number(el.dataset.day);
    const days = draft.trigger.days;
    draft.trigger.days = days.includes(d) ? days.filter((x) => x !== d) : [...days, d].sort();
    upd();
  },
  'add-action'() { draft.actions.push({ deviceId: '', command: '' }); upd(); },
  'remove-action'(el) { draft.actions.splice(Number(el.dataset.i), 1); upd(); },
  pin() { draft.pinned = !draft.pinned; upd(); },
  async 'save-routine'() {
    editorError = '';
    const body = { ...draft, actions: draft.actions.filter((a) => a.deviceId && a.command) };
    try {
      await api(draft.id ? `/api/routines/${draft.id}` : '/api/routines', { method: draft.id ? 'PUT' : 'POST', body });
      closeSheet(true);
      toast('Routine saved.');
      const cb = onSaved; onSaved = null;
      cb?.();
      load();
      import('../store.js').then((m) => m.loadHome());
    } catch (err) { editorError = err.message; upd(); }
  },
  async 'delete-routine'() {
    const id = draft.id, name = draft.name;
    closeSheet(true);
    if (!(await confirmSheet({ title: `Delete “${name}”?`, body: 'This can’t be undone.', confirm: 'Delete', danger: true }))) return;
    try { await api(`/api/routines/${id}`, { method: 'DELETE' }); load(); import('../store.js').then((m) => m.loadHome()); } catch (err) { toast(err.message, { error: true }); }
  },
});

registerInputs({
  name(el) { draft.name = el.value; },
  time(el) { draft.trigger.at = el.value; },
  'trigger-device'(el) {
    const d = dev(el.value);
    const field = d ? Object.keys(FIELD_VALUES).find((f) => d.state[f] !== undefined) : '';
    draft.trigger = { type: 'device', deviceId: el.value, field, value: field ? FIELD_VALUES[field][0] : '' };
    upd();
  },
  'trigger-field'(el) { draft.trigger.field = el.value; draft.trigger.value = FIELD_VALUES[el.value][0]; upd(); },
  'trigger-value'(el) { draft.trigger.value = el.value; },
  'action-device'(el) {
    const a = draft.actions[Number(el.dataset.i)];
    const d = dev(el.value);
    a.deviceId = el.value;
    a.command = d ? d.commands.find((c) => ROUTINE_COMMANDS.includes(c)) || '' : '';
    a.value = defaultValue(d, a.command);
    upd();
  },
  'action-command'(el) {
    const a = draft.actions[Number(el.dataset.i)];
    a.command = el.value;
    a.value = defaultValue(dev(a.deviceId), a.command);
    upd();
  },
  'action-value'(el) { const a = draft.actions[Number(el.dataset.i)]; a.value = a.command === 'setLevel' ? Number(el.value) : el.value; },
  'action-temp'(el) { draft.actions[Number(el.dataset.i)].value = Math.round(toC(Number(el.value), unit()) * 10) / 10; },
  'action-range'(el) { const a = draft.actions[Number(el.dataset.i)]; a.value = { ...(a.value || {}), [el.dataset.part]: Math.round(toC(Number(el.value), unit()) * 10) / 10 }; },
});

function defaultValue(d, cmd) {
  if (!d) return undefined;
  if (cmd === 'setLevel') return d.state.level ?? 50;
  if (cmd === 'setMode') return d.meta.modes?.[0];
  if (cmd === 'setHeat') return d.state.heatSetpoint ?? 20;
  if (cmd === 'setCool') return d.state.coolSetpoint ?? 24;
  if (cmd === 'setRange') return { heat: d.state.heatSetpoint ?? 20, cool: d.state.coolSetpoint ?? 24 };
  return undefined;
}
