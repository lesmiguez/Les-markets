// Home: what needs attention first, then a calm, verified summary.
import { html, icon, temp, ago, longDate, hourIn, plural, toast, openSheet, closeSheet, sheetHead } from '../ui.js';
import { state, now, loadHome } from '../store.js';
import { api } from '../api.js';
import { byKind, can, command, devices, describe, unit } from '../devices.js';

const SEVERITY_ICON = { critical: 'shieldAlert', warning: 'alert', info: 'info' };

function greeting(tz) {
  const h = hourIn(now(), tz);
  return h < 5 ? 'Good night.' : h < 12 ? 'Good morning.' : h < 18 ? 'Good afternoon.' : 'Good evening.';
}

/** One honest sentence about the home, built only from what's reported. */
function sentence(home) {
  const a = home.attention;
  const crit = a.filter((x) => x.severity === 'critical');
  const warn = a.filter((x) => x.severity === 'warning');
  if (!home.devices.length) return 'No devices yet. Connect a service in Settings to get started.';
  if (crit.length) return `${crit[0].title}. ${crit.length > 1 ? `${crit.length - 1} more urgent item${crit.length > 2 ? 's' : ''}.` : 'Check it now.'}`;
  if (warn.length === 1) return `${warn[0].title}. Everything else looks normal.`;
  if (warn.length) return `${warn.length} things need a look. Everything else looks normal.`;
  return 'Nothing needs your attention.';
}

function statusCard(home) {
  const s = home.summary;
  const a = home.attention;
  const level = a.some((x) => x.severity === 'critical') ? 'alert' : a.some((x) => x.severity === 'warning') ? 'attention' : home.devices.length ? '' : 'unknown';
  const title = level === 'alert' ? 'Alert' : level === 'attention' ? 'Needs attention' : level === 'unknown' ? 'No devices' : 'All clear';
  const lines = [];
  if (s.locks.total) lines.push(s.locks.locked === s.locks.total ? `${s.locks.total === 1 ? 'Door' : `All ${s.locks.total} doors`} locked` : `${s.locks.locked} of ${s.locks.total} doors locked`);
  if (s.garages.total) lines.push(s.garages.closed === s.garages.total ? (s.garages.total === 1 ? 'Garage closed' : 'Garages closed') : `${s.garages.total - s.garages.closed} garage${s.garages.total - s.garages.closed === 1 ? '' : 's'} not closed`);
  if (s.hazards.total) lines.push(s.hazards.clear === s.hazards.total ? 'No leaks or smoke reported' : `${s.hazards.clear} of ${s.hazards.total} safety sensors clear`);
  if (!lines.length && home.devices.length) lines.push(plural(home.devices.length, 'device'));
  const ic = level === 'alert' ? 'shieldAlert' : level === 'attention' ? 'shield' : 'shieldCheck';
  return html`<section class="card lg status rise-2" aria-label="Home status">
    <div class="ring ${level}">
      <svg class="breathe" width="96" height="96" viewBox="0 0 96 96" aria-hidden="true"><circle cx="48" cy="48" r="46" fill="none" stroke="currentColor" stroke-width="1"/></svg>
      <svg width="96" height="96" viewBox="0 0 96 96" aria-hidden="true"><circle cx="48" cy="48" r="38" fill="none" stroke="currentColor" stroke-width="2.5"/></svg>
      <span class="ring-icon">${icon(ic, 30)}</span>
    </div>
    <div><p class="status-title">${title}</p><p class="status-lines">${lines.map((l, i) => html`${i ? html`<br>` : ''}${l}`)}</p></div>
  </section>`;
}

function attentionItem(item) {
  const d = item.deviceId ? devices().find((x) => x.id === item.deviceId) : null;
  const act = item.action;
  let primary = '';
  if (act?.kind === 'command' && d && can(['lock', 'unlock', 'open', 'close'].includes(act.command) ? 'control.access' : 'control.basic')) {
    primary = html`<button class="btn ${item.severity === 'critical' ? 'primary' : 'warn'}" data-action="attn-command" data-device="${d.id}" data-command="${act.command}">${act.label}</button>`;
  } else if (act?.kind === 'reconnect' && can('household.manage')) {
    primary = html`<button class="btn warn" data-action="attn-reconnect" data-integration="${act.integration}">${act.label}</button>`;
  } else if (act?.kind === 'open') {
    primary = html`<a class="btn warn" href="${act.target}" data-link>${act.label}</a>`;
  } else if (d) {
    primary = html`<a class="btn ghost" href="${d.kind === 'thermostat' ? '/climate' : ['light', 'switch'].includes(d.kind) ? '/lighting' : ['camera', 'doorbell'].includes(d.kind) ? '/cameras' : '/security'}" data-link>View</a>`;
  }
  const snooze = item.snoozable && can('control.basic') ? html`<button class="btn ghost" data-action="attn-snooze" data-key="${item.key}" aria-label="Snooze ${item.title}">Snooze</button>` : '';
  const meta = item.checkedAt ? `Checked ${ago(item.checkedAt, now())}` : '';
  return html`<article class="attn ${item.severity}" data-key="${item.key}">
    <div class="attn-head"><span class="attn-icon">${icon(SEVERITY_ICON[item.severity], 20)}</span>
      <div><p class="attn-title">${item.title}</p><p class="attn-detail">${item.detail}</p>${meta ? html`<p class="attn-meta">${meta}</p>` : ''}</div></div>
    ${primary || snooze ? html`<div class="attn-actions">${primary}${snooze}</div>` : ''}
  </article>`;
}

function spaces(home) {
  const u = unit();
  const th = byKind('thermostat').find((d) => d.online !== false && typeof d.state.temperature === 'number');
  const lights = byKind('light', 'switch').filter((d) => d.online !== false && d.state.power === 'on');
  const cams = byKind('camera', 'doorbell');
  const locks = byKind('lock', 'garage');
  const lockText = !locks.length ? '—' : locks.every((d) => d.state.lock === 'locked' || d.state.door === 'closed') ? 'Locked' : locks.some((d) => d.state.lock === 'unlocked' || d.state.door === 'open') ? 'Open' : 'Check';
  const lockTone = lockText === 'Locked' ? 'var(--secure)' : lockText === 'Open' ? 'var(--attention)' : 'var(--text)';
  const hvac = th?.state.hvac;
  const thSub = !th ? (byKind('thermostat').length ? 'Thermostat offline' : 'No thermostat') : th.state.eco ? 'Eco' : hvac === 'heating' ? `Heating to ${temp(th.state.heatSetpoint, u)}` : hvac === 'cooling' ? `Cooling to ${temp(th.state.coolSetpoint, u)}` : th.state.mode === 'off' ? 'System off' : 'Idle';
  const lastCam = home.lastCameraEvent;
  return html`<section aria-label="Spaces" class="grid-2 desk-4 rise-3">
    <a class="space" href="/climate" data-link><span class="label">Climate</span><span><span class="big" style="color:${hvac === 'heating' ? 'var(--warm)' : hvac === 'cooling' ? 'var(--cool)' : 'var(--text)'}">${th ? temp(th.state.temperature, u) : '—'}</span><span class="sub">${thSub}</span></span></a>
    <a class="space" href="/lighting" data-link><span class="label">Lighting</span><span><span class="big">${lights.length ? `${lights.length} on` : 'All off'}</span><span class="sub">${lights.length ? [...new Set(lights.map((d) => d.room || d.name))].slice(0, 3).join(', ') : `${byKind('light', 'switch').length} lights and plugs`}</span></span></a>
    ${can('view.cameras') ? html`<a class="space" href="/cameras" data-link><span class="label">Cameras</span><span><span class="big">${cams.length}</span><span class="sub">${lastCam ? `${lastCam.deviceName || 'Camera'} · ${ago(lastCam.ts, now())}` : cams.length ? 'No recent events' : 'None connected'}</span></span></a>` : ''}
    <a class="space" href="/security" data-link><span class="label">Access</span><span><span class="big" style="color:${lockTone}">${lockText}</span><span class="sub">${locks.length ? locks.map((d) => d.name.replace(/ door$/i, '')).slice(0, 3).join(', ') : 'No locks or garage doors'}</span></span></a>
  </section>`;
}

function scenes(home) {
  if (!home.scenes.length) {
    return can('routines.manage') ? html`<section class="section"><div class="section-head"><h2>Scenes</h2><a href="/automations" data-link>Routines</a></div>
      <a class="card outline row" href="/automations" data-link style="min-height:56px"><span class="glyph">${icon('sparkle', 18)}</span><span class="row-main"><span class="row-title" style="display:block">Pin a routine as a scene</span><span class="row-sub" style="display:block">Run it from here with one tap.</span></span>${icon('chevron', 18)}</a></section>` : '';
  }
  const icons = ['sun', 'door', 'bulb', 'moon', 'sparkle'];
  return html`<section class="section" aria-label="Scenes"><div class="section-head"><h2>Scenes</h2><a href="/automations" data-link>All routines</a></div>
    <div class="scenes">${home.scenes.slice(0, 8).map((s, i) => html`<button class="scene ${state.runningScene === s.id ? 'running' : ''}" data-action="run-scene" data-id="${s.id}" data-key="${s.id}">${icon(/morn/i.test(s.name) ? 'sun' : /night|bed/i.test(s.name) ? 'moon' : /away|leav/i.test(s.name) ? 'door' : /even/i.test(s.name) ? 'bulb' : icons[i % icons.length], 20)}${s.name}</button>`)}</div></section>`;
}

export function view() {
  const home = state.home;
  const tz = home?.household?.timezone;
  const attentionDot = home?.attention?.some((a) => a.severity === 'critical') ? 'alert' : home?.attention?.length ? 'on' : '';
  const header = html`<header class="topbar"><p class="eyebrow">${longDate(now(), tz)}</p>
    <div style="display:flex;gap:8px" class="hide-desktop">
      ${can('view.activity') ? html`<a class="icon-btn" href="/activity" data-link aria-label="Activity">${icon('activity', 20)}${attentionDot ? html`<span class="dot ${attentionDot === 'alert' ? 'alert' : ''}"></span>` : ''}</a>` : ''}
      <a class="icon-btn" href="/settings" data-link aria-label="Settings">${icon('settings', 20)}</a>
    </div></header>`;
  if (!home) return html`${header}<div class="skeleton" style="height:120px"></div><div class="skeleton" style="height:144px"></div><div class="grid-2"><div class="skeleton" style="height:132px"></div><div class="skeleton" style="height:132px"></div></div>`;

  const items = home.attention;
  const sources = home.integrations.filter((i) => i.status === 'connected');
  const freshest = sources.length ? Math.max(...sources.map((i) => i.lastSyncAt || 0)) : null;
  return html`${header}
    <div class="rise"><h1 class="title">${greeting(tz)}</h1><p class="lede">${sentence(home)}</p></div>
    ${statusCard(home)}
    ${items.length ? html`<section class="section" aria-label="Needs attention"><div class="section-head"><h2>To review</h2><span class="small faint">${items.length}</span></div><div class="attn-grid">${items.map(attentionItem)}</div></section>` : ''}
    ${scenes(home)}
    ${spaces(home)}
    <footer class="foot">
      ${home.demo ? html`<p style="margin-bottom:8px"><span class="sample">${icon('info', 14)} Sample data — not your real home</span></p>` : ''}
      ${sources.length ? html`<p>${freshest ? `Updated ${ago(freshest, now())}` : 'Not updated yet'} from ${sources.map((s) => s.name).join(', ')}. ${state.live === 'open' ? 'Live.' : ''}</p>` : html`<p>No services connected.</p>`}
      <p>Home OS shows only what your devices report. ADT+ alarm status is in the ADT+ app.</p>
      <p><button class="link small" data-action="refresh">Check now</button></p>
    </footer>`;
}

export const actions = {
  async 'attn-command'(el) {
    const d = devices().find((x) => x.id === el.dataset.device);
    if (d) await command(d, el.dataset.command);
  },
  async 'attn-snooze'(el) {
    const key = el.dataset.key;
    openSheet(() => html`${sheetHead('Snooze this', 'It comes back if it’s still true afterwards. Urgent alerts can’t be snoozed.')}
      <div style="display:flex;flex-direction:column;gap:8px">${[[60, '1 hour'], [240, '4 hours'], [1440, 'Until tomorrow']].map(([m, l]) => html`<button class="btn lg block" data-action="do-snooze" data-key="${key}" data-minutes="${m}">${l}</button>`)}</div>`, { label: 'Snooze' });
  },
  async 'do-snooze'(el) {
    try {
      await api(`/api/attention/${encodeURIComponent(el.dataset.key)}/snooze`, { method: 'POST', body: { minutes: Number(el.dataset.minutes) } });
      closeSheet(true);
      await loadHome();
    } catch (err) { toast(err.message, { error: true }); }
  },
  async 'attn-reconnect'(el) {
    try {
      const r = await api(`/api/integrations/${el.dataset.integration}/connect`, { method: 'POST', body: {} });
      if (r.url) location.assign(r.url); else await loadHome();
    } catch (err) { toast(err.message, { error: true }); }
  },
  async 'run-scene'(el) {
    state.runningScene = el.dataset.id;
    try {
      const r = await api(`/api/routines/${el.dataset.id}/run`, { method: 'POST', body: {} });
      const failed = r.results.filter((x) => !x.ok);
      toast(failed.length ? `${failed.length} action${failed.length === 1 ? '' : 's'} failed: ${failed[0].error}` : 'Sent. Each device confirms when it reports back.', { error: !!failed.length });
    } catch (err) { toast(err.message, { error: true }); }
    state.runningScene = null;
    await loadHome();
  },
  async refresh() {
    try {
      const r = await api('/api/refresh', { method: 'POST', body: {} });
      const bad = r.results.filter((x) => !x.ok);
      if (bad.length) toast(bad[0].error, { error: true }); else toast('Up to date.');
    } catch (err) { toast(err.message, { error: true }); }
    await loadHome();
  },
};
