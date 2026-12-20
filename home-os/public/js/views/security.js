// Security & Access: locks, garage doors, openings, safety sensors, and an honest ADT+ card.
import { html, icon, openSheet, sheetHead, refreshSheet, ago, temp } from '../ui.js';
import { state, now } from '../store.js';
import { byKind, can, command, commandState, describe, glyph, provenance, statusChip, confirmAccess, devices, unit } from '../devices.js';

function accessRow(d) {
  const c = commandState(d);
  const busy = c && (c.phase === 'sending' || c.phase === 'pending');
  const allowed = can('control.access') && d.online !== false;
  let control = '';
  if (d.kind === 'lock' && allowed) {
    if (d.state.lock === 'locked' && d.commands.includes('unlock')) control = html`<button class="btn sm ghost hold" data-hold="unlock" data-device="${d.id}" ${busy ? 'disabled' : ''} aria-label="Hold to unlock ${d.name}"><i class="hold-fill"></i><span>Hold to unlock</span></button>`;
    else if (d.state.lock !== 'locked' && d.commands.includes('lock')) control = html`<button class="btn sm primary" data-action="cmd" data-device="${d.id}" data-command="lock" ${busy ? 'disabled' : ''}>Lock</button>`;
  }
  if (d.kind === 'garage' && allowed) {
    if (d.state.door === 'closed' && d.commands.includes('open')) control = html`<button class="btn sm ghost hold" data-hold="open" data-device="${d.id}" ${busy ? 'disabled' : ''} aria-label="Hold to open ${d.name}"><i class="hold-fill"></i><span>Hold to open</span></button>`;
    else if (d.state.door !== 'closed' && d.commands.includes('close')) control = html`<button class="btn sm primary" data-action="cmd" data-device="${d.id}" data-command="close" ${busy ? 'disabled' : ''}>Close</button>`;
  }
  return html`<div class="row ${d.online === false ? 'offline' : ''}" data-key="${d.id}">
    ${glyph(d)}
    <button class="row-main" data-action="detail" data-device="${d.id}" style="background:none;border:0;padding:0;text-align:left;color:inherit">
      <span class="row-title" style="display:block">${d.name}</span>
      <span style="display:flex;align-items:center;gap:8px;margin-top:4px;min-width:0">${statusChip(d)}<span class="row-sub">${d.online === false ? 'Last known' : d.reported?.[d.kind === 'lock' ? 'lock' : 'door'] ? ago(d.reported[d.kind === 'lock' ? 'lock' : 'door'], now()) : `checked ${ago(d.checkedAt, now())}`}</span></span>
    </button>
    ${control}
  </div>`;
}

function sensorRow(d) {
  const field = { contact: 'contact', motion: 'motion', leak: 'water', smoke: 'smoke', co: 'co' }[d.kind];
  return html`<button class="row ${d.online === false ? 'offline' : ''}" data-key="${d.id}" data-action="detail" data-device="${d.id}">
    ${glyph(d)}
    <span class="row-main"><span class="row-title" style="display:block">${d.name}</span><span class="row-sub" style="display:block">${[d.room, provenance(d, field)].filter(Boolean).join(' · ')}</span></span>
    ${statusChip(d)}
  </button>`;
}

const group = (title, list, fn, empty) => list.length || empty ? html`<section class="section"><div class="section-head"><h2>${title}</h2></div>${list.length ? html`<div class="list">${list.map(fn)}</div>` : html`<p class="small faint">${empty}</p>`}</section>` : '';

export function detailSheet(id) {
  return () => {
    const d = devices().find((x) => x.id === id);
    if (!d) return html`${sheetHead('Device unavailable')}<p class="muted">This device is no longer reported by its service.</p>`;
    const s = d.state;
    const facts = [
      ['Status', describe(d).text],
      typeof s.battery === 'number' ? ['Battery', `${s.battery}%`] : null,
      typeof s.temperature === 'number' && d.kind !== 'thermostat' ? ['Temperature', `${temp(s.temperature, unit())}${unit()}`] : null,
      ['Connection', d.online === true ? 'Online' : d.online === false ? 'Offline' : 'Not reported by the service'],
      ['Room', d.room || '—'],
      ['Last checked', ago(d.checkedAt, now())],
      ['Service', provenance(d).split(' · ').pop()],
    ].filter(Boolean);
    const c = commandState(d);
    return html`${sheetHead(d.name, d.room)}
      ${c ? html`<p>${statusChip(d)}</p>` : ''}
      <div class="list">${facts.map(([k, v]) => html`<div class="row" style="min-height:52px"><span class="row-main muted">${k}</span><span>${v}</span></div>`)}</div>
      ${d.meta.notes?.length ? html`<p class="help">${d.meta.notes.join(' ')}</p>` : ''}
      <p class="help">Home OS shows the last values this device’s service reported. ${d.reported && Object.keys(d.reported).length ? '' : 'This service doesn’t report when values changed.'}</p>`;
  };
}

export function view() {
  const home = state.home;
  if (!home) return html`<h1 class="title">Security</h1><div class="skeleton" style="height:200px"></div>`;
  const access = byKind('lock', 'garage');
  const openings = byKind('contact');
  const safety = byKind('leak', 'smoke', 'co');
  const motion = byKind('motion');
  const openCount = openings.filter((d) => d.state.contact === 'open' && d.online !== false).length;
  const unlocked = access.filter((d) => (d.state.lock === 'unlocked' || d.state.door === 'open') && d.online !== false);
  const alarms = safety.filter((d) => d.state.water === 'wet' || d.state.smoke === 'detected' || d.state.co === 'detected');
  const lede = alarms.length ? `${alarms.length} safety sensor${alarms.length === 1 ? ' is' : 's are'} reporting a problem.`
    : unlocked.length ? `${unlocked.map((d) => d.name).join(' and ')} ${unlocked.length === 1 ? 'is' : 'are'} not secured.`
    : access.length ? `Every lock and garage door reports secured.${openCount ? ` ${openCount} opening${openCount === 1 ? ' is' : 's are'} open.` : ''}` : 'No locks or garage doors connected.';
  return html`<header class="rise"><h1 class="title">Security</h1><p class="lede">${lede}</p></header>
    ${group('Access', access, accessRow, 'Connect SmartThings locks or garage doors to control them here.')}
    ${can('control.access') && access.length && home.household?.require_passkey_for_access ? html`<p class="help" style="margin-top:-16px">Unlocking and opening ask for your passkey.</p>` : ''}
    ${!can('control.access') && access.length ? html`<p class="help" style="margin-top:-16px">Your role can see doors but not change them.</p>` : ''}
    ${group('Safety', safety, sensorRow)}
    ${group('Doors & windows', openings, sensorRow)}
    ${group('Motion', motion, sensorRow)}
    <section class="section"><div class="section-head"><h2>Alarm system</h2></div>
      <div class="card" style="display:flex;flex-direction:column;gap:12px">
        <div style="display:flex;gap:14px;align-items:center"><span class="glyph">${icon('shield', 20)}</span>
          <div style="flex:1"><p style="font-weight:600">ADT+</p><p class="small muted">Status not available in Home OS</p></div></div>
        <p class="small muted">ADT doesn’t offer a public connection for home systems, so Home OS can’t see whether your alarm is armed and never guesses. Arm, disarm and check it in the ADT+ app.</p>
        <a class="btn ghost" href="https://www.adt.com/" target="_blank" rel="noopener">Open ADT ${icon('external', 16)}</a>
      </div></section>`;
}

export const actions = {
  async cmd(el) { const d = devices().find((x) => x.id === el.dataset.device); if (d) await command(d, el.dataset.command); },
  detail(el) { openSheet(detailSheet(el.dataset.device), { label: 'Device details' }); },
};

export async function onHold(el, opts) {
  const d = devices().find((x) => x.id === el.dataset.device);
  if (d) await confirmAccess(d, el.dataset.hold, opts);
}

export function onUpdate() { refreshSheet(); }
