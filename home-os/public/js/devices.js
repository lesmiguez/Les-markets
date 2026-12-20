// How devices are described and controlled. A state is only shown as fact when the service
// reported it; while a command is on its way the device shows what was asked, not the result.
import { api, stepUp } from './api.js';
import { state, emit, loadHome, now } from './store.js';
import { ago, html, icon, temp, toast, confirmSheet } from './ui.js';

export const unit = () => state.home?.household?.temp_unit || 'F';
export const can = (p) => !!state.home?.user?.permissions?.includes(p) || !!state.session?.user?.permissions?.includes(p);
export const devices = () => state.home?.devices || [];
export const byKind = (...kinds) => devices().filter((d) => kinds.includes(d.kind));
export const integrationName = (id) => state.home?.integrations?.find((i) => i.id === id)?.name || id;

const GLYPH = { light: 'bulb', switch: 'plug', lock: 'lock', garage: 'garage', thermostat: 'thermo', camera: 'camera', doorbell: 'doorbell', contact: 'window', motion: 'motion', leak: 'drop', smoke: 'flame', co: 'cloud', sensor: 'sensor' };
export const glyphName = (d) => (d.kind === 'lock' && d.state.lock === 'unlocked' ? 'unlock' : d.kind === 'contact' && /door/i.test(d.name) ? 'door' : GLYPH[d.kind] || 'sensor');

const PENDING_WORDS = { on: 'Turning on', off: 'Turning off', setLevel: 'Dimming', lock: 'Locking', unlock: 'Unlocking', open: 'Opening', close: 'Closing', setMode: 'Changing mode', setHeat: 'Setting heat', setCool: 'Setting cool', setRange: 'Setting temperature' };

/** The latest command for a device: being sent, waiting for confirmation, or not confirmed. */
export function commandState(d) {
  const sending = state.optimistic[d.id];
  if (sending) return { phase: 'sending', command: sending.command, label: `${PENDING_WORDS[sending.command] || 'Sending'}…` };
  const c = state.home?.commands?.[d.id];
  if (!c) return null;
  if (c.status === 'pending') return { phase: 'pending', command: c.command, label: `${PENDING_WORDS[c.command] || 'Waiting'}…` };
  if (c.status === 'unconfirmed') return { phase: 'unconfirmed', command: c.command, label: 'Not confirmed' };
  return null;
}

/** Short status text and tone for a device, from reported values only. */
export function describe(d) {
  const s = d.state;
  if (d.online === false) return { text: 'Offline', tone: 'off' };
  switch (d.kind) {
    case 'light': return s.power === 'on' ? { text: typeof s.level === 'number' ? `On · ${s.level}%` : 'On', tone: 'on' } : s.power === 'off' ? { text: 'Off', tone: 'off' } : { text: 'Not reported', tone: 'off' };
    case 'switch': return s.power ? { text: s.power === 'on' ? 'On' : 'Off', tone: s.power === 'on' ? 'on' : 'off' } : { text: 'Not reported', tone: 'off' };
    case 'lock': return { locked: { text: 'Locked', tone: 'secure' }, unlocked: { text: 'Unlocked', tone: 'attention' }, jammed: { text: 'Jammed', tone: 'alert' }, unknown: { text: 'Unknown', tone: 'off' } }[s.lock] || { text: 'Not reported', tone: 'off' };
    case 'garage': return { closed: { text: 'Closed', tone: 'secure' }, open: { text: 'Open', tone: 'attention' }, opening: { text: 'Opening', tone: 'attention' }, closing: { text: 'Closing', tone: 'attention' }, unknown: { text: 'Unknown', tone: 'off' } }[s.door] || { text: 'Not reported', tone: 'off' };
    case 'contact': return s.contact === 'open' ? { text: 'Open', tone: 'attention' } : s.contact === 'closed' ? { text: 'Closed', tone: 'secure' } : { text: 'Not reported', tone: 'off' };
    case 'motion': return s.motion === 'active' ? { text: 'Motion', tone: 'attention' } : s.motion === 'inactive' ? { text: 'No motion', tone: 'off' } : { text: 'Not reported', tone: 'off' };
    case 'leak': return s.water === 'wet' ? { text: 'Water detected', tone: 'alert' } : s.water === 'dry' ? { text: 'Dry', tone: 'secure' } : { text: 'Not reported', tone: 'off' };
    case 'smoke': case 'co': {
      if (s.smoke === 'detected') return { text: 'Smoke detected', tone: 'alert' };
      if (s.co === 'detected') return { text: 'CO detected', tone: 'alert' };
      if (s.smoke === 'tested' || s.co === 'tested') return { text: 'Testing', tone: 'attention' };
      if (s.smoke === 'clear' || s.co === 'clear') return { text: 'Clear', tone: 'secure' };
      return { text: 'Not reported', tone: 'off' };
    }
    case 'thermostat': return { text: typeof s.temperature === 'number' ? `${temp(s.temperature, unit())} inside` : 'Not reported', tone: s.hvac === 'heating' ? 'warm' : s.hvac === 'cooling' ? 'cool' : 'off' };
    case 'sensor': return { text: [typeof s.temperature === 'number' ? temp(s.temperature, unit()) : null, typeof s.humidity === 'number' ? `${s.humidity}% humidity` : null].filter(Boolean).join(' · ') || 'Not reported', tone: 'off' };
    case 'camera': case 'doorbell': return d.meta.liveStream ? { text: 'Live view available', tone: 'off' } : { text: 'Live view not available', tone: 'off' };
    default: return { text: '', tone: 'off' };
  }
}

/** "Checked 2 min ago · SmartThings" — or the last-known wording when offline. */
export function provenance(d, field) {
  const t = field && d.reported?.[field];
  const src = integrationName(d.integration);
  if (d.online === false) return `Last known${t ? ` ${ago(t, now())}` : ''} · ${src}`;
  return `${t ? `Changed ${ago(t, now())} · ` : ''}Checked ${ago(d.checkedAt, now())} · ${src}`;
}

export function toneGlyph(tone) {
  return { on: 'on', secure: 'secure', attention: 'attention', alert: 'alert', warm: 'warm', cool: 'cool' }[tone] || '';
}

export function glyph(d, tone) {
  return html`<span class="glyph ${toneGlyph(tone ?? describe(d).tone)}">${icon(glyphName(d), 20)}</span>`;
}

export function statusChip(d) {
  const c = commandState(d);
  if (c?.phase === 'sending' || c?.phase === 'pending') return html`<span class="chip pending">${c.label}</span>`;
  if (c?.phase === 'unconfirmed') return html`<span class="chip attention" title="Home OS sent the command, but the device hasn’t reported the change">${c.label}</span>`;
  const { text, tone } = describe(d);
  const chipTone = { secure: 'secure', attention: 'attention', alert: 'alert', off: 'off', on: 'pending' }[tone] || 'off';
  return html`<span class="chip ${chipTone === 'pending' ? '' : chipTone}">${text}</span>`;
}

const SENSITIVE = new Set(['unlock', 'open']);

/** Sends a command, with a passkey check first for unlock/open when the household requires it. */
export async function command(d, cmd, value) {
  if (state.optimistic[d.id]) return;
  let stepup;
  if (SENSITIVE.has(cmd) && state.home?.household?.require_passkey_for_access) {
    try { stepup = await stepUp(); } catch (err) { if (err.code !== 'cancelled') toast(err.message, { error: true }); return; }
  }
  state.optimistic[d.id] = { command: cmd };
  emit();
  try {
    await api(`/api/devices/${encodeURIComponent(d.id)}/commands`, { method: 'POST', body: { command: cmd, value, stepup } });
  } catch (err) {
    delete state.optimistic[d.id];
    emit();
    toast(err.message, { error: true });
    return;
  }
  await loadHome();
  if (state.optimistic[d.id]) { delete state.optimistic[d.id]; emit(); }
}

export async function confirmAccess(d, cmd, { keyboard } = {}) {
  if (keyboard) {
    const ok = await confirmSheet({ title: `${cmd === 'unlock' ? 'Unlock' : 'Open'} ${d.name}?`, body: 'This affects who can get into your home.', confirm: cmd === 'unlock' ? 'Unlock' : 'Open' });
    if (!ok) return;
  }
  return command(d, cmd);
}

export function rooms(list) {
  return [...new Set(list.map((d) => d.room || 'Other'))].sort((a, b) => (a === 'Other') - (b === 'Other') || a.localeCompare(b));
}
