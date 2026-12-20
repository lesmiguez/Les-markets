// App state, kept current by a live connection to the server.
import { api } from './api.js';

const listeners = new Set();
export const state = {
  session: null,       // { signedIn, user, household }
  home: null,          // /api/home snapshot
  homeError: null,
  loadedAt: 0,
  online: navigator.onLine,
  live: 'idle',        // idle | connecting | open | closed
  clockSkew: 0,        // server time - local time
  optimistic: {},      // deviceId -> { field: value } while a command is being sent
};

export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function emit() { for (const fn of listeners) fn(state); }
export const now = () => Date.now() + state.clockSkew;

let inflight = null;
let again = false;
export async function loadHome() {
  if (inflight) { again = true; return inflight; }
  inflight = (async () => {
    try {
      const h = await api('/api/home');
      state.home = h;
      state.homeError = null;
      state.loadedAt = Date.now();
      state.clockSkew = h.serverTime - Date.now();
      // Drop optimistic values once the server has a command record for that device.
      for (const id of Object.keys(state.optimistic)) if (h.commands[id]) delete state.optimistic[id];
    } catch (err) {
      state.homeError = err;
    } finally {
      inflight = null;
      emit();
      if (again) { again = false; loadHome(); }
    }
  })();
  return inflight;
}

let debounce = null;
const scheduleLoad = (ms = 150) => { clearTimeout(debounce); debounce = setTimeout(loadHome, ms); };

// ---------- Live updates ----------
let ws = null, retry = 0, pingTimer = null, retryTimer = null;
export function connectLive() {
  if (ws || !state.session?.signedIn) return;
  state.live = 'connecting';
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}/api/live`);
  ws.onopen = () => {
    retry = 0;
    state.live = 'open';
    clearInterval(pingTimer);
    pingTimer = setInterval(() => { try { ws?.send('ping'); } catch {} }, 25000);
    scheduleLoad(0);
  };
  ws.onmessage = (e) => {
    if (e.data === 'pong') return;
    try { if (JSON.parse(e.data).type === 'update') scheduleLoad(); } catch {}
  };
  ws.onclose = () => {
    ws = null;
    clearInterval(pingTimer);
    state.live = 'closed';
    emit();
    if (!state.session?.signedIn || document.hidden) return;
    clearTimeout(retryTimer);
    retryTimer = setTimeout(connectLive, Math.min(30000, 1000 * 2 ** retry++));
  };
}
export function disconnectLive() {
  clearTimeout(retryTimer);
  clearInterval(pingTimer);
  if (ws) { ws.onclose = null; ws.close(); ws = null; }
  state.live = 'idle';
}

document.addEventListener('visibilitychange', () => {
  if (!state.session?.signedIn) return;
  if (document.hidden) { disconnectLive(); return; }
  connectLive();
  scheduleLoad(0);
});
window.addEventListener('online', () => { state.online = true; emit(); connectLive(); scheduleLoad(0); });
window.addEventListener('offline', () => { state.online = false; emit(); });
// A slow safety net in case the live connection is blocked by a network.
setInterval(() => { if (state.session?.signedIn && !document.hidden && state.live !== 'open') loadHome(); }, 60000);
// Keep relative times ("2 min ago") fresh.
setInterval(() => { if (!document.hidden) emit(); }, 30000);
