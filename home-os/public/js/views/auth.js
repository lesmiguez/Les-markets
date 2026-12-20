// First-time setup, sign-in and joining from an invitation. Passkeys only; no passwords.
import { html, icon } from '../ui.js';
import { api, createPasskey, usePasskey, passkeysSupported } from '../api.js';

export const auth = { mode: 'signin', error: '', busy: false, invite: null, setup: null };

const brand = html`<div class="brand rise"><span class="mark">${icon('logo', 20)}</span>Home OS</div>`;
const unsupported = () => !passkeysSupported() ? html`<p class="error-text">This browser doesn’t support passkeys. Use a current version of Safari, Chrome, Edge or Firefox.</p>` : '';
const err = () => auth.error ? html`<p class="error-text" role="alert">${auth.error}</p>` : '';

export function view() {
  if (auth.mode === 'loading') return html`<div class="auth">${brand}</div>`;
  if (auth.mode === 'setup') {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/New_York';
    const usesF = /^en-US|^en-LR|^my/.test(navigator.language);
    if (auth.setup && !auth.setup.setupCodeConfigured) {
      return html`<div class="auth">${brand}<div class="rise-2"><h1 class="title">Setup is locked.</h1><p class="lede">This server has no setup code yet. Add the <b>SETUP_CODE</b> secret to the deployment, then reload this page.</p></div></div>`;
    }
    return html`<div class="auth">${brand}
      <div class="rise-2"><h1 class="title">Set up your home.</h1><p class="lede">You’ll be the owner. Your passkey replaces passwords.</p></div>
      <form class="form rise-3" data-form="setup">
        <div class="field"><label for="s-code">Setup code</label><input id="s-code" name="setupCode" class="input" autocomplete="off" required><p class="help">The SETUP_CODE you added to the server. It proves you deployed this Home OS.</p></div>
        <div class="field"><label for="s-name">Your name</label><input id="s-name" name="name" class="input" autocomplete="given-name" maxlength="60" required></div>
        <div class="field"><label for="s-home">Home name</label><input id="s-home" name="householdName" class="input" maxlength="60" placeholder="Maple Street" required></div>
        <div class="field"><label for="s-unit">Temperature</label><select id="s-unit" name="tempUnit" class="input"><option value="F" ${usesF ? 'selected' : ''}>Fahrenheit (°F)</option><option value="C" ${usesF ? '' : 'selected'}>Celsius (°C)</option></select></div>
        <input type="hidden" name="timezone" value="${tz}">
        ${unsupported()}${err()}
        <button class="btn primary lg block" type="submit" ${auth.busy ? 'disabled' : ''}>${auth.busy ? 'Waiting for passkey…' : 'Create passkey and finish'}</button>
      </form></div>`;
  }
  if (auth.mode === 'join') {
    const inv = auth.invite;
    if (!inv) return html`<div class="auth">${brand}<div class="rise-2"><h1 class="title">Invitation</h1><p class="lede">${auth.error || 'Checking your invitation…'}</p></div>${auth.error ? html`<a class="btn ghost lg" href="/">Go to sign in</a>` : ''}</div>`;
    return html`<div class="auth">${brand}
      <div class="rise-2"><h1 class="title">Join ${inv.household || 'this home'}.</h1><p class="lede">Hi ${inv.name}. You’re invited as ${inv.role === 'owner' ? 'an owner' : `a ${inv.role}`}. Create a passkey on this device to finish.</p></div>
      <div class="form rise-3">${unsupported()}${err()}<button class="btn primary lg block" data-action="join" ${auth.busy ? 'disabled' : ''}>${auth.busy ? 'Waiting for passkey…' : 'Create passkey and join'}</button>
      <p class="help">Your passkey stays on your device or password manager. Home OS never sees it.</p></div></div>`;
  }
  return html`<div class="auth">${brand}
    <div class="rise-2"><h1 class="title">Welcome home.</h1><p class="lede">Sign in with the passkey you created for this home.</p></div>
    <div class="form rise-3">${unsupported()}${err()}<button class="btn primary lg block" data-action="signin" ${auth.busy ? 'disabled' : ''}>${icon('key', 18)} ${auth.busy ? 'Waiting for passkey…' : 'Sign in with passkey'}</button>
    <p class="help">New here? Ask someone in your household for an invitation link.</p></div></div>`;
}

async function run(fn, done) {
  auth.busy = true; auth.error = '';
  window.dispatchEvent(new Event('hos:rerender'));
  try { await fn(); await done(); } catch (e) { auth.error = e.code === 'cancelled' ? '' : e.message; }
  auth.busy = false;
  window.dispatchEvent(new Event('hos:rerender'));
}

export function makeHandlers(onSignedIn) {
  return {
    actions: {
      signin: () => run(() => usePasskey('/api/login/options', '/api/login/verify'), onSignedIn),
      join: () => run(() => createPasskey('/api/join/options', '/api/join/verify', { token: auth.invite.token }), () => { history.replaceState(null, '', '/'); return onSignedIn(); }),
    },
    forms: {
      setup: (fd) => run(() => createPasskey('/api/setup/options', '/api/setup/verify', Object.fromEntries(fd)), onSignedIn),
    },
  };
}

export async function decideMode() {
  if (location.pathname === '/join') {
    auth.mode = 'join';
    const token = location.hash.slice(1);
    try { auth.invite = { ...(await api('/api/join/check', { method: 'POST', body: { token } })), token }; }
    catch (e) { auth.error = e.message; }
    return;
  }
  const s = await api('/api/setup/status');
  auth.setup = s;
  auth.mode = s.setupRequired ? 'setup' : 'signin';
}
