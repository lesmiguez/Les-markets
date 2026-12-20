// Settings & Integrations: household, people, your passkeys, connected services and devices.
import { html, icon, ago, toast, openSheet, closeSheet, refreshSheet, sheetHead, confirmSheet } from '../ui.js';
import { state, now, loadHome, disconnectLive } from '../store.js';
import { api, createPasskey, stepUp } from '../api.js';
import { can } from '../devices.js';

let data = { integrations: null, members: null, invites: null, account: null, devices: null };
const rerender = () => window.dispatchEvent(new Event('hos:rerender'));
const ROLE_TEXT = { owner: 'Owner · everything, including settings and people', member: 'Member · all devices, cameras, activity and routines', guest: 'Guest · lights, plugs and climate only' };

async function load() {
  const owner = can('household.manage');
  const [integrations, members, account, invites, devs] = await Promise.all([
    api('/api/integrations').catch(() => null),
    api('/api/members').catch(() => null),
    api('/api/account').catch(() => null),
    owner ? api('/api/invites').catch(() => null) : null,
    owner ? api('/api/devices').catch(() => null) : null,
  ]);
  data = { integrations: integrations?.integrations || [], members: members?.members || [], account, invites: invites?.invites || [], devices: devs?.devices || null };
  rerender();
}

export function mount() {
  data = { integrations: null, members: null, invites: null, account: null, devices: null };
  load();
  const q = new URLSearchParams(location.search);
  if (q.get('result')) {
    const name = q.get('integration');
    const r = q.get('result');
    toast(r === 'connected' ? `${name === 'smartthings' ? 'SmartThings' : name === 'nest' ? 'Google Nest' : 'Service'} connected.` : q.get('message') || 'Connection was not completed.', { error: r !== 'connected' });
    history.replaceState(null, '', '/settings');
    loadHome();
  }
}

function integrationCard(i) {
  const owner = can('household.manage');
  const status = i.status === 'connected' ? html`<span class="chip secure">Connected</span>` : i.status === 'error' ? html`<span class="chip attention">Needs reconnecting</span>` : i.status === 'link' ? html`<span class="chip plain">App only</span>` : html`<span class="chip off">Not connected</span>`;
  const pct = i.usage ? Math.min(100, Math.round((i.usage.calls / i.usage.quota) * 100)) : 0;
  return html`<article class="card" style="display:flex;flex-direction:column;gap:12px" data-key="${i.id}">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px"><div><p style="font-weight:600;font-size:16px">${i.name}</p><p class="small muted">${i.summary}</p></div>${status}</div>
    ${i.status === 'connected' || i.status === 'error' ? html`<p class="small faint">${i.devices} device${i.devices === 1 ? '' : 's'} · ${i.lastSyncAt ? `updated ${ago(i.lastSyncAt, now())}` : 'not updated yet'}${i.pollIntervalMs ? ` · checks every ${i.pollIntervalMs >= 60000 ? `${Math.round(i.pollIntervalMs / 60000)} min` : `${Math.round(i.pollIntervalMs / 1000)} s`} while open` : ''}</p>` : ''}
    ${i.lastError && i.status !== 'disconnected' ? html`<p class="small" style="color:var(--attention)">${i.lastError}</p>` : ''}
    ${i.usage ? html`<div style="display:flex;flex-direction:column;gap:6px"><div class="kv small"><span class="k">API calls this month</span><span>${i.usage.calls.toLocaleString()} of ${i.usage.quota.toLocaleString()}</span></div><div class="meter"><i style="width:${pct}%"></i></div>${pct > 80 ? html`<p class="help">Home OS checks less often as the monthly allowance runs low.</p>` : ''}</div>` : ''}
    ${i.notes?.length ? html`<ul class="help" style="margin:0;padding-left:18px">${i.notes.map((n) => html`<li>${n}</li>`)}</ul>` : ''}
    ${i.connection === 'link' ? html`<a class="btn ghost" href="${i.linkUrl}" target="_blank" rel="noopener">Open ${i.name} ${icon('external', 16)}</a>`
      : owner ? html`<div style="display:flex;gap:8px">${i.status === 'disconnected' ? html`<button class="btn primary" style="flex:1" data-action="connect" data-id="${i.id}">Connect</button>` : html`${i.status === 'error' ? html`<button class="btn warn" style="flex:1" data-action="connect" data-id="${i.id}">Reconnect</button>` : ''}<button class="btn ghost" style="flex:1" data-action="disconnect" data-id="${i.id}" data-name="${i.name}">Disconnect</button>`}</div>` : ''}
  </article>`;
}

export function view() {
  const h = state.home?.household || state.session?.household;
  const me = state.session?.user;
  const owner = can('household.manage');
  return html`<header class="topbar hide-desktop"><a class="back" href="/" data-link>${icon('back', 18)} Home</a></header>
    <header class="rise"><h1 class="title">Settings</h1><p class="lede">${h?.name || 'Home'} · signed in as ${me?.name}</p></header>

    <section class="section" id="integrations"><div class="section-head"><h2>Services</h2></div>
      ${data.integrations === null ? html`<div class="skeleton" style="height:160px"></div>` : html`<div class="grid-auto">${data.integrations.map(integrationCard)}</div>`}
      ${data.integrations && !data.integrations.some((i) => i.connection === 'oauth') ? html`<p class="help">SmartThings and Google Nest appear here once their app credentials are added to the server. See the deployment guide.</p>` : ''}
    </section>

    <section class="section"><div class="section-head"><h2>Household</h2></div><div class="list">
      ${owner ? html`<button class="row" data-action="edit-household"><span class="glyph">${icon('home', 18)}</span><span class="row-main"><span class="row-title" style="display:block">${h?.name}</span><span class="row-sub" style="display:block">°${h?.temp_unit} · ${h?.timezone}</span></span>${icon('chevron', 18)}</button>
        <div class="row"><span class="glyph">${icon('key', 18)}</span><span class="row-main"><span class="row-title" style="display:block">Passkey to unlock and open</span><span class="row-sub" style="display:block">Ask for a passkey before unlocking doors or opening the garage</span></span><button class="toggle plain" role="switch" aria-checked="${!!h?.require_passkey_for_access}" data-action="toggle-passkey" aria-label="Require passkey to unlock and open"></button></div>`
      : html`<div class="row"><span class="glyph">${icon('home', 18)}</span><span class="row-main"><span class="row-title" style="display:block">${h?.name}</span><span class="row-sub" style="display:block">°${h?.temp_unit} · ${h?.timezone}</span></span></div>`}
    </div></section>

    <section class="section"><div class="section-head"><h2>People</h2>${owner ? html`<button class="link small" data-action="invite">Invite</button>` : ''}</div>
      ${data.members === null ? html`<div class="skeleton" style="height:120px"></div>` : html`<div class="list">${data.members.map((m) => html`<${owner && !m.you ? 'button' : 'div'} class="row" ${owner && !m.you ? html`data-action="member" data-id="${m.id}"` : ''} data-key="${m.id}"><span class="glyph">${icon('user', 18)}</span><span class="row-main"><span class="row-title" style="display:block">${m.name}${m.you ? ' (you)' : ''}</span><span class="row-sub" style="display:block">${ROLE_TEXT[m.role]}</span></span>${owner && !m.you ? icon('chevron', 18) : ''}</${owner && !m.you ? 'button' : 'div'}>`)}
        ${data.invites?.map((i) => html`<div class="row" data-key="inv-${i.id}"><span class="glyph">${icon('link', 18)}</span><span class="row-main"><span class="row-title" style="display:block">${i.name} · invited</span><span class="row-sub" style="display:block">${i.role} · link expires ${ago(i.expiresAt, now()).replace(' ago', '') === 'just now' ? 'soon' : `in ${Math.max(1, Math.round((i.expiresAt - now()) / 3600000))} h`}</span></span><button class="btn sm ghost" data-action="revoke" data-id="${i.id}">Revoke</button></div>`)}</div>`}
    </section>

    <section class="section"><div class="section-head"><h2>Your passkeys</h2><button class="link small" data-action="add-passkey">Add</button></div>
      ${!data.account ? html`<div class="skeleton" style="height:100px"></div>` : html`<div class="list">${data.account.passkeys.map((p) => html`<div class="row" data-key="${p.id}"><span class="glyph">${icon('key', 18)}</span><span class="row-main"><span class="row-title" style="display:block">${p.label || 'Passkey'}</span><span class="row-sub" style="display:block">Added ${ago(p.createdAt, now())}${p.lastUsedAt ? ` · used ${ago(p.lastUsedAt, now())}` : ''}</span></span>${data.account.passkeys.length > 1 ? html`<button class="btn sm ghost" data-action="remove-passkey" data-id="${p.id}">Remove</button>` : ''}</div>`)}</div>
        <div class="section-head" style="margin-top:12px"><h2>Signed in</h2></div>
        <div class="list">${data.account.sessions.map((x) => html`<div class="row" data-key="${x.id}"><span class="glyph">${icon(x.current ? 'check' : 'user', 18)}</span><span class="row-main"><span class="row-title" style="display:block">${x.device}${x.current ? ' · this device' : ''}</span><span class="row-sub" style="display:block">Active ${ago(x.lastSeenAt, now())}</span></span>${x.current ? '' : html`<button class="btn sm ghost" data-action="end-session" data-id="${x.id}">Sign out</button>`}</div>`)}</div>`}
    </section>

    ${owner && data.devices?.length ? html`<section class="section"><div class="section-head"><h2>Devices</h2><span class="small faint">Hidden devices don’t appear anywhere in Home OS</span></div><div class="list">${data.devices.map((d) => html`<div class="row" data-key="${d.id}"><span class="row-main"><span class="row-title" style="display:block">${d.name}</span><span class="row-sub" style="display:block">${[d.room, d.integration === 'demo' ? 'Sample home' : d.integration === 'nest' ? 'Google Nest' : 'SmartThings'].filter(Boolean).join(' · ')}</span></span><button class="toggle plain" role="switch" aria-checked="${!d.hidden}" aria-label="Show ${d.name}" data-action="hide" data-id="${d.id}"></button></div>`)}</div></section>` : ''}

    <button class="btn ghost lg block" data-action="sign-out">Sign out</button>
    <p class="foot">Home OS stores service sign-ins encrypted and never sees your SmartThings, Google or ADT passwords. It shows only what your devices report and labels anything it can’t confirm.</p>`;
}

export const actions = {
  async connect(el) {
    try {
      const r = await api(`/api/integrations/${el.dataset.id}/connect`, { method: 'POST', body: {} });
      if (r.url) { location.assign(r.url); return; }
      toast('Connected.');
      await Promise.all([load(), loadHome()]);
    } catch (err) { toast(err.message, { error: true }); }
  },
  async disconnect(el) {
    if (!(await confirmSheet({ title: `Disconnect ${el.dataset.name}?`, body: 'Its devices disappear from Home OS and routines that use them stop working. History is kept.', confirm: 'Disconnect', danger: true }))) return;
    try { await api(`/api/integrations/${el.dataset.id}/disconnect`, { method: 'POST', body: {} }); await Promise.all([load(), loadHome()]); } catch (err) { toast(err.message, { error: true }); }
  },
  'edit-household'() {
    const h = state.home?.household || state.session?.household;
    let zones = [];
    try { zones = Intl.supportedValuesOf('timeZone'); } catch { zones = [h.timezone]; }
    openSheet(() => html`${sheetHead('Household')}
      <form class="form" data-form="household">
        <div class="field"><label for="h-name">Name</label><input id="h-name" name="name" class="input" maxlength="60" value="${h.name}" required></div>
        <div class="field"><label for="h-unit">Temperature</label><select id="h-unit" name="tempUnit" class="input"><option value="F" ${h.temp_unit === 'F' ? 'selected' : ''}>Fahrenheit (°F)</option><option value="C" ${h.temp_unit === 'C' ? 'selected' : ''}>Celsius (°C)</option></select></div>
        <div class="field"><label for="h-tz">Time zone</label><select id="h-tz" name="timezone" class="input">${zones.map((z) => html`<option ${z === h.timezone ? 'selected' : ''}>${z}</option>`)}</select><p class="help">Used for routines, night-time checks and the activity timeline.</p></div>
        <button class="btn primary lg block" type="submit">Save</button>
      </form>`, { label: 'Household' });
  },
  async 'toggle-passkey'() {
    const h = state.home?.household;
    try {
      const proof = await stepUp();
      await api('/api/household', { method: 'PATCH', body: { requirePasskeyForAccess: !h.require_passkey_for_access, stepup: proof } });
      await loadHome();
    } catch (err) { if (err.code !== 'cancelled') toast(err.message, { error: true }); }
  },
  invite() {
    let link = null, error = '';
    openSheet(() => link
      ? html`${sheetHead('Invitation ready', 'Send this link privately. It works once and expires in 48 hours.')}
        <div class="copy-field"><input class="input" readonly value="${link}" aria-label="Invitation link"><button class="btn primary" data-action="copy-invite" data-link="${link}">Copy</button></div>
        <button class="btn ghost block" data-action="sheet-close">Done</button>`
      : html`${sheetHead('Invite someone', 'They create their own passkey. No passwords.')}
        <form class="form" data-form="invite">
          <div class="field"><label for="i-name">Name</label><input id="i-name" name="name" class="input" maxlength="60" required autofocus></div>
          <div class="field"><label for="i-role">Role</label><select id="i-role" name="role" class="input"><option value="member">Member</option><option value="guest">Guest</option><option value="owner">Owner</option></select><p class="help">Members: all devices, cameras, activity and routines. Guests: lights, plugs and climate only. Owners also manage settings and people.</p></div>
          ${error ? html`<p class="error-text">${error}</p>` : ''}
          <button class="btn primary lg block" type="submit">Create invitation link</button>
        </form>`, { label: 'Invite', onClose: load });
    forms.invite = async (fd) => {
      try { link = (await api('/api/invites', { method: 'POST', body: { name: fd.get('name'), role: fd.get('role') } })).link; } catch (err) { error = err.message; }
      refreshSheet();
    };
  },
  async 'copy-invite'(el) {
    try { await navigator.clipboard.writeText(el.dataset.link); toast('Link copied.'); } catch { toast('Select the link and copy it.'); }
  },
  async revoke(el) {
    try { await api(`/api/invites/${el.dataset.id}`, { method: 'DELETE' }); load(); } catch (err) { toast(err.message, { error: true }); }
  },
  member(el) {
    const m = data.members.find((x) => x.id === el.dataset.id);
    if (!m) return;
    openSheet(() => html`${sheetHead(m.name)}
      <div class="field"><span class="label">Role</span><div class="seg fill" role="group" aria-label="Role">${['owner', 'member', 'guest'].map((r) => html`<button aria-pressed="${m.role === r}" data-action="set-role" data-id="${m.id}" data-role="${r}">${r[0].toUpperCase() + r.slice(1)}</button>`)}</div><p class="help">${ROLE_TEXT[m.role]}</p></div>
      <button class="btn danger block" data-action="remove-member" data-id="${m.id}" data-name="${m.name}">Remove from household</button>`, { label: m.name });
  },
  async 'set-role'(el) {
    try { await api(`/api/members/${el.dataset.id}`, { method: 'PATCH', body: { role: el.dataset.role } }); await load(); const m = data.members.find((x) => x.id === el.dataset.id); if (m) refreshSheet(); } catch (err) { toast(err.message, { error: true }); }
  },
  async 'remove-member'(el) {
    closeSheet(true);
    if (!(await confirmSheet({ title: `Remove ${el.dataset.name}?`, body: 'They are signed out everywhere and their passkeys stop working for this home.', confirm: 'Remove', danger: true }))) return;
    try { await api(`/api/members/${el.dataset.id}`, { method: 'DELETE' }); load(); } catch (err) { toast(err.message, { error: true }); }
  },
  async 'add-passkey'() {
    try { await createPasskey('/api/account/passkeys/options', '/api/account/passkeys/verify'); toast('Passkey added.'); load(); } catch (err) { if (err.code !== 'cancelled') toast(err.message, { error: true }); }
  },
  async 'remove-passkey'(el) {
    if (!(await confirmSheet({ title: 'Remove this passkey?', body: 'You won’t be able to sign in with it again.', confirm: 'Remove', danger: true }))) return;
    try { await api(`/api/account/passkeys/${el.dataset.id}`, { method: 'DELETE' }); load(); } catch (err) { toast(err.message, { error: true }); }
  },
  async 'end-session'(el) {
    try { await api(`/api/account/sessions/${el.dataset.id}`, { method: 'DELETE' }); load(); } catch (err) { toast(err.message, { error: true }); }
  },
  async hide(el) {
    const d = data.devices.find((x) => x.id === el.dataset.id);
    try { await api(`/api/devices/${encodeURIComponent(d.id)}`, { method: 'PATCH', body: { hidden: !d.hidden } }); d.hidden = !d.hidden; rerender(); loadHome(); } catch (err) { toast(err.message, { error: true }); }
  },
  async 'sign-out'() {
    try { await api('/api/logout', { method: 'POST', body: {} }); } catch {}
    disconnectLive();
    location.assign('/');
  },
};

export const forms = {
  async household(fd) {
    try {
      await api('/api/household', { method: 'PATCH', body: { name: fd.get('name'), tempUnit: fd.get('tempUnit'), timezone: fd.get('timezone') } });
      closeSheet(true);
      toast('Saved.');
      await loadHome();
    } catch (err) { toast(err.message, { error: true }); }
  },
};
