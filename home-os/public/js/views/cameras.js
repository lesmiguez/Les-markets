// Cameras: live view where the camera's API offers a browser stream, and recent events.
import { html, icon, ago, clockTime, openSheet, closeSheet, sheetHead, toast, dayLabel } from '../ui.js';
import { state, now } from '../store.js';
import { api } from '../api.js';
import { byKind, can, devices } from '../devices.js';

let events = null, loadingEvents = false;

async function loadEvents() {
  if (loadingEvents || !can('view.activity')) return;
  loadingEvents = true;
  try { events = (await api('/api/activity?category=camera&limit=30')).events; } catch { events = []; }
  loadingEvents = false;
  window.dispatchEvent(new Event('hos:rerender'));
}

export function mount() { events = null; loadEvents(); }
export function onUpdate() { if (state.home?.lastCameraEvent && events && events[0]?.ts !== state.home.lastCameraEvent.ts) loadEvents(); }

function card(d) {
  const live = d.meta.liveStream === 'webrtc' && d.online !== false;
  const last = events?.find((e) => e.deviceId === d.id);
  return html`<button class="cam" data-key="${d.id}" data-action="open" data-device="${d.id}" aria-label="${d.name}${live ? ', open live view' : ''}">
    <div class="cam-frame">${icon(d.kind === 'doorbell' ? 'doorbell' : 'camera', 34)}
      ${live ? html`<span class="cam-badge chip plain">${icon('play', 12)} Live view</span>` : ''}</div>
    <div class="cam-body"><div style="min-width:0"><p style="font-weight:600">${d.name}</p><p class="small muted">${last ? `${last.title} · ${ago(last.ts, now())}` : live ? 'Tap for live view' : 'Live view not available'}</p></div>${icon('chevron', 18)}</div>
  </button>`;
}

export function view() {
  if (!state.home) return html`<h1 class="title">Cameras</h1><div class="skeleton" style="height:220px"></div>`;
  const cams = byKind('camera', 'doorbell');
  const tz = state.home.household?.timezone;
  return html`<header class="rise"><h1 class="title">Cameras</h1><p class="lede">${cams.length ? `${cams.length} camera${cams.length === 1 ? '' : 's'}. Live view opens on demand and stops when you close it.` : 'No cameras connected. Nest cameras and doorbells appear here once Google Nest is connected.'}</p></header>
    ${cams.length ? html`<div class="grid-auto">${cams.map(card)}</div>` : ''}
    ${can('view.activity') ? html`<section class="section"><div class="section-head"><h2>Recent events</h2><a href="/activity?category=camera" data-link>All</a></div>
      ${events === null ? html`<div class="skeleton" style="height:120px"></div>` : events.length ? html`<div class="list">${events.slice(0, 12).map((e) => html`<div class="row" data-key="${e.id}"><span class="glyph cool">${icon(/doorbell/i.test(e.title) ? 'doorbell' : /person/i.test(e.title) ? 'user' : 'motion', 18)}</span><span class="row-main"><span class="row-title" style="display:block">${e.title}</span><span class="row-sub" style="display:block">${dayLabel(e.ts, tz, now())}, ${clockTime(e.ts, tz)} · ${e.source}</span></span></div>`)}</div>` : html`<p class="small faint">No camera events yet. Nest sends person, motion, sound and doorbell events when they happen.</p>`}</section>` : ''}
    <p class="foot">Recorded clips and history stay in the Google Home app; Google doesn’t make them available to other apps.</p>`;
}

// ---------- Live view (WebRTC) ----------
let session = null;

async function stopLive() {
  const s = session;
  session = null;
  if (!s) return;
  clearInterval(s.extend);
  try { s.pc.close(); } catch {}
  if (s.mediaSessionId) api(`/api/devices/${encodeURIComponent(s.deviceId)}/stream/stop`, { method: 'POST', body: { mediaSessionId: s.mediaSessionId } }).catch(() => {});
}

async function startLive(d, video, statusEl) {
  const pc = new RTCPeerConnection();
  session = { pc, deviceId: d.id, mediaSessionId: null, extend: null };
  const mine = session;
  pc.addTransceiver('audio', { direction: 'recvonly' });
  pc.addTransceiver('video', { direction: 'recvonly' });
  pc.createDataChannel('dataSendChannel');
  pc.ontrack = (e) => { if (e.streams[0]) video.srcObject = e.streams[0]; };
  pc.onconnectionstatechange = () => {
    if (session !== mine) return;
    if (pc.connectionState === 'connected') statusEl.textContent = 'Live';
    if (pc.connectionState === 'failed') statusEl.textContent = 'The stream dropped. Close and try again.';
  };
  try {
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    const r = await api(`/api/devices/${encodeURIComponent(d.id)}/stream`, { method: 'POST', body: { offerSdp: offer.sdp } });
    if (session !== mine) { api(`/api/devices/${encodeURIComponent(d.id)}/stream/stop`, { method: 'POST', body: { mediaSessionId: r.mediaSessionId } }).catch(() => {}); return; }
    mine.mediaSessionId = r.mediaSessionId;
    await pc.setRemoteDescription({ type: 'answer', sdp: r.answerSdp });
    statusEl.textContent = 'Connecting…';
    // Google ends streams after five minutes unless extended.
    mine.extend = setInterval(async () => {
      try { await api(`/api/devices/${encodeURIComponent(d.id)}/stream/extend`, { method: 'POST', body: { mediaSessionId: mine.mediaSessionId } }); } catch { statusEl.textContent = 'The stream could not be extended.'; }
    }, 4 * 60 * 1000);
  } catch (err) {
    statusEl.textContent = err.message;
    stopLive();
  }
}

export const actions = {
  open(el) {
    const d = devices().find((x) => x.id === el.dataset.device);
    if (!d) return;
    const live = d.meta.liveStream === 'webrtc' && d.online !== false;
    openSheet(() => html`${sheetHead(d.name, d.room)}
      ${live ? html`<div class="cam-frame" style="border-radius:18px;overflow:hidden" data-keep><video autoplay playsinline muted></video></div>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px"><p class="small muted" data-live-status aria-live="polite">Starting…</p><button class="btn sm ghost" data-action="unmute">Sound on</button></div>`
      : html`<div class="cam-frame" style="border-radius:18px">${icon('camera', 34)}</div><p class="muted">${d.meta.notes?.join(' ') || 'Live view is not available for this camera.'}</p>`}
      <p class="help">Recordings stay in the Google Home app.</p>`, { onClose: stopLive, label: d.name });
    if (live) {
      const sheet = document.querySelector('.sheet');
      startLive(d, sheet.querySelector('video'), sheet.querySelector('[data-live-status]'));
    }
  },
  unmute(el) {
    const v = document.querySelector('.sheet video');
    if (!v) return;
    v.muted = !v.muted;
    el.textContent = v.muted ? 'Sound on' : 'Sound off';
  },
};

export function unmount() { if (session) { stopLive(); closeSheet(true); } }
