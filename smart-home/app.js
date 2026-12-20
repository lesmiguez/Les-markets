/* Home — a one-page dashboard for Home Assistant.
 * No build step and no dependencies: it talks to Home Assistant's WebSocket API directly.
 * Everything (SmartThings, Google/Nest, ADT+ where available) comes through Home Assistant.
 */
'use strict';

/* ---------------------------------------------------------------- helpers */

const $ = (sel) => document.querySelector(sel);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const domainOf = (id) => id.split('.')[0];
const nameOf = (s) => s.attributes.friendly_name || s.entity_id;
const KEY_AUTH = 'home.auth';
const KEY_HIDDEN = 'home.hidden';

const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { localStorage.setItem(k, JSON.stringify(v)); },
  del(k) { localStorage.removeItem(k); },
};

function toast(msg, ms = 3500) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, ms);
}

function normalizeUrl(raw) {
  let u = String(raw || '').trim();
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = 'http://' + u;
  return u.replace(/\/+$/, '');
}

/** Ask the user to confirm, optionally collecting a code. Resolves to {ok, code}. */
function ask({ title, text = '', okLabel = 'OK', needCode = false, danger = false }) {
  const dlg = $('#ask-dialog');
  $('#ask-title').textContent = title;
  $('#ask-text').textContent = text;
  $('#ask-text').hidden = !text;
  const code = $('#ask-code');
  code.hidden = !needCode;
  code.required = needCode;
  code.value = '';
  const ok = $('#ask-ok');
  ok.textContent = okLabel;
  ok.className = 'btn ' + (danger ? 'danger' : 'primary');
  dlg.returnValue = '';
  dlg.showModal();
  if (needCode) code.focus();
  return new Promise((resolve) => {
    dlg.addEventListener('close', () => resolve({ ok: dlg.returnValue === 'ok', code: code.value }), { once: true });
  });
}

/* ------------------------------------------------------------------- auth */

class AuthError extends Error {}

const auth = {
  data: store.get(KEY_AUTH),

  clientId() { return location.origin + '/'; },
  redirectUri() { return location.origin + location.pathname; },

  /** Send the browser to Home Assistant's own login page. */
  startLogin(url) {
    const state = btoa(JSON.stringify({ url }));
    const q = new URLSearchParams({
      response_type: 'code',
      client_id: this.clientId(),
      redirect_uri: this.redirectUri(),
      state,
    });
    location.href = `${url}/auth/authorize?${q}`;
  },

  /** Back from Home Assistant's login page with ?code=…&state=… */
  async finishLogin() {
    const params = new URLSearchParams(location.search);
    const code = params.get('code');
    const state = params.get('state');
    if (!code || !state) return false;
    history.replaceState(null, '', location.pathname);
    let url;
    try { url = JSON.parse(atob(state)).url; } catch { throw new Error('Sign-in came back garbled. Please try again.'); }
    const tok = await this.tokenRequest(url, { grant_type: 'authorization_code', code, client_id: this.clientId() });
    this.save({ type: 'oauth', url, access_token: tok.access_token, refresh_token: tok.refresh_token, expires: Date.now() + tok.expires_in * 1000 });
    return true;
  },

  async tokenRequest(url, body) {
    let res;
    try {
      res = await fetch(`${url}/auth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(body),
      });
    } catch {
      throw new Error(`Could not reach ${url}. Is the address right, and are you on your home network (or using your remote address)?`);
    }
    if (res.status === 400 || res.status === 403) throw new AuthError('Your sign-in expired. Please sign in again.');
    if (!res.ok) throw new Error(`Home Assistant answered ${res.status} during sign-in.`);
    return res.json();
  },

  useToken(url, token) { this.save({ type: 'token', url, access_token: token }); },
  useDemo() { this.save({ type: 'demo', url: 'demo' }); },

  save(d) { this.data = d; store.set(KEY_AUTH, d); },
  clear() { this.data = null; store.del(KEY_AUTH); },

  /** A valid access token, refreshing it first if it is about to expire. */
  async accessToken(force = false) {
    const d = this.data;
    if (!d) throw new AuthError('Not signed in.');
    if (d.type !== 'oauth') return d.access_token;
    if (force || Date.now() > d.expires - 60_000) {
      const tok = await this.tokenRequest(d.url, { grant_type: 'refresh_token', refresh_token: d.refresh_token, client_id: this.clientId() });
      this.save({ ...d, access_token: tok.access_token, expires: Date.now() + tok.expires_in * 1000 });
    }
    return this.data.access_token;
  },
};

/* ------------------------------------------------------- HA connection */

class HAConnection {
  constructor(url) {
    this.url = url;
    this.id = 1;
    this.pending = new Map();
    this.subs = new Map();
    this.onclose = null;
  }

  async open(token) {
    const wsUrl = this.url.replace(/^http/i, 'ws') + '/api/websocket';
    await new Promise((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(wsUrl);
      this.ws = ws;
      ws.onmessage = (e) => {
        const msg = JSON.parse(e.data);
        for (const m of Array.isArray(msg) ? msg : [msg]) {
          if (m.type === 'auth_required') ws.send(JSON.stringify({ type: 'auth', access_token: token }));
          else if (m.type === 'auth_ok') { settled = true; resolve(); }
          else if (m.type === 'auth_invalid') { settled = true; reject(new AuthError(m.message || 'Invalid token')); ws.close(); }
          else if (m.type === 'result') {
            const p = this.pending.get(m.id);
            if (p) {
              this.pending.delete(m.id);
              m.success ? p.resolve(m.result) : p.reject(new Error(m.error?.message || 'Request failed'));
            }
          } else if (m.type === 'event') this.subs.get(m.id)?.(m.event);
        }
      };
      ws.onerror = () => {};
      ws.onclose = () => {
        for (const p of this.pending.values()) p.reject(new Error('Connection lost'));
        this.pending.clear();
        if (!settled) { settled = true; reject(new Error('Could not connect')); }
        else this.onclose?.();
      };
    });
  }

  send(msg) {
    const id = this.id++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ ...msg, id }));
    });
  }

  async subscribe(eventType, cb) {
    const id = this.id;
    this.subs.set(id, cb);
    await this.send({ type: 'subscribe_events', event_type: eventType });
  }

  getStates() { return this.send({ type: 'get_states' }); }
  getConfig() { return this.send({ type: 'get_config' }); }
  async getDisplayRegistry() {
    try { return (await this.send({ type: 'config/entity_registry/list_for_display' })).entities; } catch { return []; }
  }
  callService(domain, service, entityId, data = {}) {
    return this.send({ type: 'call_service', domain, service, service_data: data, target: { entity_id: entityId } });
  }
  cameraUrl(s, live = false) {
    const pic = s.attributes.entity_picture;
    if (!pic) return '';
    const p = live ? pic.replace('/api/camera_proxy/', '/api/camera_proxy_stream/') : pic;
    return `${this.url}${p}${p.includes('?') ? '&' : '?'}t=${Date.now()}`;
  }
  close() { this.onclose = null; this.ws?.close(); }
}

/* ------------------------------------------------------------ demo home */

function demoCamera(label, hue) {
  const time = new Date().toLocaleTimeString();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360">
    <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="hsl(${hue},45%,38%)"/><stop offset="1" stop-color="hsl(${hue},35%,14%)"/></linearGradient></defs>
    <rect width="640" height="360" fill="url(#g)"/><rect y="250" width="640" height="110" fill="hsl(${hue},20%,10%)"/>
    <rect x="250" y="140" width="140" height="110" fill="hsl(${hue},15%,22%)"/><rect x="300" y="185" width="40" height="65" fill="hsl(40,60%,55%)"/>
    <text x="16" y="30" fill="#fff" font-family="monospace" font-size="18">${label.toUpperCase()}  ${time}</text>
    <text x="16" y="345" fill="#ffffff99" font-family="sans-serif" font-size="14">Demo camera</text></svg>`;
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

class DemoConnection {
  constructor() {
    this.url = 'demo';
    const st = (entity_id, state, attributes) => ({ entity_id, state, attributes });
    this.states = [
      st('alarm_control_panel.adt_plus', 'armed_home', { friendly_name: 'ADT+ Security', code_format: 'number', code_arm_required: false, supported_features: 7 }),
      st('lock.front_door', 'locked', { friendly_name: 'Front Door' }),
      st('lock.back_door', 'unlocked', { friendly_name: 'Back Door' }),
      st('cover.garage_door', 'closed', { friendly_name: 'Garage Door', device_class: 'garage' }),
      st('climate.living_room', 'heat', { friendly_name: 'Living Room', current_temperature: 68, temperature: 70, hvac_modes: ['off', 'heat', 'cool', 'heat_cool'], hvac_action: 'heating', min_temp: 50, max_temp: 90, target_temp_step: 1 }),
      st('climate.upstairs', 'cool', { friendly_name: 'Upstairs', current_temperature: 74, temperature: 72, hvac_modes: ['off', 'heat', 'cool'], hvac_action: 'idle', min_temp: 50, max_temp: 90, target_temp_step: 1 }),
      st('light.kitchen', 'on', { friendly_name: 'Kitchen', brightness: 204, supported_color_modes: ['brightness'] }),
      st('light.living_room_lamp', 'off', { friendly_name: 'Living Room Lamp', supported_color_modes: ['color_temp'] }),
      st('light.porch', 'on', { friendly_name: 'Porch', brightness: 255, supported_color_modes: ['brightness'] }),
      st('light.bedroom', 'off', { friendly_name: 'Bedroom', supported_color_modes: ['brightness'] }),
      st('switch.coffee_maker', 'off', { friendly_name: 'Coffee Maker' }),
      st('camera.front_porch', 'idle', { friendly_name: 'Front Porch', entity_picture: 'demo:Front Porch:210' }),
      st('camera.driveway', 'idle', { friendly_name: 'Driveway', entity_picture: 'demo:Driveway:30' }),
      st('camera.backyard', 'idle', { friendly_name: 'Backyard', entity_picture: 'demo:Backyard:120' }),
      st('binary_sensor.front_door_contact', 'off', { friendly_name: 'Front Door Sensor', device_class: 'door' }),
      st('binary_sensor.kitchen_window', 'on', { friendly_name: 'Kitchen Window', device_class: 'window' }),
      st('binary_sensor.hallway_motion', 'off', { friendly_name: 'Hallway Motion', device_class: 'motion' }),
      st('binary_sensor.basement_leak', 'off', { friendly_name: 'Basement Leak', device_class: 'moisture' }),
    ];
    this.listener = null;
  }
  async open() {}
  async getStates() { return structuredClone(this.states); }
  async getConfig() { return { location_name: 'Demo Home', unit_system: { temperature: '°F' } }; }
  async getDisplayRegistry() { return []; }
  async subscribe(_type, cb) { this.listener = cb; }
  cameraUrl(s) { const [, label, hue] = s.attributes.entity_picture.split(':'); return demoCamera(label, hue); }
  close() {}

  set(id, state, attrs = {}) {
    const s = this.states.find((x) => x.entity_id === id);
    const old = structuredClone(s);
    if (state != null) s.state = state;
    Object.assign(s.attributes, attrs);
    setTimeout(() => this.listener?.({ event_type: 'state_changed', data: { entity_id: id, old_state: old, new_state: structuredClone(s) } }), 250);
  }

  async callService(domain, service, id, data = {}) {
    const s = this.states.find((x) => x.entity_id === id);
    if (!s) throw new Error('Unknown device');
    const needsCode = domain === 'alarm_control_panel' && service === 'alarm_disarm';
    if (needsCode && data.code !== '1234') throw new Error('Wrong code (the demo code is 1234)');
    const map = {
      'light.toggle': () => this.set(id, s.state === 'on' ? 'off' : 'on', s.state === 'on' ? {} : { brightness: s.attributes.brightness || 255 }),
      'light.turn_on': () => this.set(id, 'on', data.brightness_pct ? { brightness: Math.round(data.brightness_pct * 2.55) } : {}),
      'switch.toggle': () => this.set(id, s.state === 'on' ? 'off' : 'on'),
      'lock.lock': () => this.set(id, 'locked'),
      'lock.unlock': () => this.set(id, 'unlocked'),
      'cover.open_cover': () => this.set(id, 'open'),
      'cover.close_cover': () => this.set(id, 'closed'),
      'alarm_control_panel.alarm_disarm': () => this.set(id, 'disarmed'),
      'alarm_control_panel.alarm_arm_home': () => this.set(id, 'armed_home'),
      'alarm_control_panel.alarm_arm_away': () => this.set(id, 'armed_away'),
      'alarm_control_panel.alarm_arm_night': () => this.set(id, 'armed_night'),
      'climate.set_temperature': () => this.set(id, null, data),
      'climate.set_hvac_mode': () => this.set(id, data.hvac_mode),
    };
    const fn = map[`${domain}.${service}`];
    if (!fn) throw new Error(`Demo can't do ${domain}.${service}`);
    fn();
  }
}

/* ---------------------------------------------------------- categories */

const SECTIONS = [
  { key: 'security', title: 'Security', wide: true },
  { key: 'locks', title: 'Doors & Locks' },
  { key: 'climate', title: 'Climate', wide: true },
  { key: 'lights', title: 'Lights & Plugs' },
  { key: 'cameras', title: 'Cameras', wide: true },
  { key: 'sensors', title: 'Sensors' },
];

const SENSOR_CLASSES = {
  door: ['Open', 'Closed', '🚪'], garage_door: ['Open', 'Closed', '🚗'], opening: ['Open', 'Closed', '🚪'],
  window: ['Open', 'Closed', '🪟'], motion: ['Motion', 'Clear', '🏃'], occupancy: ['Occupied', 'Clear', '🏃'],
  presence: ['Home', 'Away', '🏠'], moisture: ['Wet!', 'Dry', '💧'], smoke: ['Smoke!', 'Clear', '🔥'],
  gas: ['Gas!', 'Clear', '⚠️'], carbon_monoxide: ['CO!', 'Clear', '⚠️'], safety: ['Unsafe!', 'Safe', '⚠️'],
};
const ALERT_CLASSES = new Set(['moisture', 'smoke', 'gas', 'carbon_monoxide', 'safety']);

function categoryOf(s) {
  const d = domainOf(s.entity_id);
  const dc = s.attributes.device_class;
  if (d === 'alarm_control_panel') return 'security';
  if (d === 'lock') return 'locks';
  if (d === 'cover' && ['garage', 'gate', 'door'].includes(dc)) return 'locks';
  if (d === 'climate') return 'climate';
  if (d === 'light' || d === 'switch') return 'lights';
  if (d === 'camera') return 'cameras';
  if (d === 'binary_sensor' && SENSOR_CLASSES[dc]) return 'sensors';
  return null;
}

/* ------------------------------------------------------------------ app */

const app = {
  conn: null,
  states: new Map(),
  registry: new Map(),
  hidden: new Set(store.get(KEY_HIDDEN) || []),
  config: {},
  pendingTemp: new Map(),
  dirty: new Set(),
  retry: 0,

  visible(s) {
    const cat = categoryOf(s);
    if (!cat) return null;
    const reg = this.registry.get(s.entity_id);
    if (reg && (reg.ec !== undefined || reg.hb)) return null; // config/diagnostic or hidden in HA
    if (this.hidden.has(s.entity_id)) return null;
    return cat;
  },

  candidates() {
    return [...this.states.values()].filter((s) => {
      if (!categoryOf(s)) return false;
      const reg = this.registry.get(s.entity_id);
      return !(reg && (reg.ec !== undefined || reg.hb));
    });
  },

  /* ---------- connect */

  async connect() {
    const d = auth.data;
    setConn('wait', 'Connecting…');
    if (d.type === 'demo') {
      this.conn = new DemoConnection();
    } else {
      if (location.protocol === 'https:' && d.url.startsWith('http:')) {
        throw new Error('This page is on https but your Home Assistant address is http, and browsers block that mix. Open the app from Home Assistant itself (see the README) or use your https address.');
      }
      this.conn = new HAConnection(d.url);
      try {
        await this.conn.open(await auth.accessToken());
      } catch (e) {
        if (!(e instanceof AuthError) || d.type !== 'oauth') throw e;
        await this.conn.open(await auth.accessToken(true)); // token went stale: refresh once
      }
      this.conn.onclose = () => this.reconnect();
    }
    const [states, config, registry] = await Promise.all([this.conn.getStates(), this.conn.getConfig(), this.conn.getDisplayRegistry()]);
    this.states = new Map(states.map((s) => [s.entity_id, s]));
    this.registry = new Map(registry.map((r) => [r.ei, r]));
    this.config = config;
    await this.conn.subscribe('state_changed', (ev) => this.onStateChanged(ev.data));
    this.retry = 0;
    $('#home-name').textContent = config.location_name || 'Home';
    setConn('ok', d.type === 'demo' ? 'Demo data — nothing is real' : 'Live');
    this.renderAll();
  },

  async reconnect() {
    const delays = [1, 2, 5, 10, 30];
    const wait = delays[Math.min(this.retry++, delays.length - 1)];
    setConn('bad', `Offline — retrying in ${wait}s`);
    await new Promise((r) => setTimeout(r, wait * 1000));
    try { await this.connect(); } catch (e) {
      if (e instanceof AuthError) return signOut(e.message);
      this.reconnect();
    }
  },

  onStateChanged({ entity_id, new_state }) {
    const before = this.states.get(entity_id);
    if (new_state) this.states.set(entity_id, new_state); else this.states.delete(entity_id);
    if (!categoryOf(new_state || before || { entity_id, attributes: {} })) return;
    this.dirty.add(entity_id);
    if (!this.frame) this.frame = requestAnimationFrame(() => this.flush());
  },

  flush() {
    this.frame = null;
    let full = false;
    for (const id of this.dirty) {
      const el = document.querySelector(`[data-id="${CSS.escape(id)}"]`);
      const s = this.states.get(id);
      if (!el || !s || !this.visible(s)) { full = true; break; }
      if (el.contains(document.activeElement) && document.activeElement.type === 'range') continue; // don't yank a slider mid-drag
      el.outerHTML = tile(s);
    }
    this.dirty.clear();
    full ? this.renderAll() : renderSummary();
  },

  renderAll() {
    const groups = Object.fromEntries(SECTIONS.map((x) => [x.key, []]));
    for (const s of this.states.values()) {
      const cat = this.visible(s);
      if (cat) groups[cat].push(s);
    }
    for (const list of Object.values(groups)) list.sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
    let html = '';
    for (const sec of SECTIONS) {
      const list = groups[sec.key];
      if (sec.key === 'security' && !list.length) {
        html += `<section class="section"><h2>Security</h2><div class="tile alarm"><div class="muted">No alarm panel is connected to Home Assistant. Use the ADT+ app to arm and disarm — your door, window and motion sensors still show below if they're shared to Home Assistant.</div></div></section>`;
        continue;
      }
      if (!list.length) continue;
      html += `<section class="section"><h2>${sec.title}</h2><div class="grid${sec.wide ? ' wide' : ''}">${list.map(tile).join('')}</div></section>`;
    }
    $('#sections').innerHTML = html;
    $('#empty').hidden = this.states.size > 0;
    renderSummary();
  },

  async call(domain, service, id, data) {
    try { await this.conn.callService(domain, service, id, data); } catch (e) { toast(e.message || 'That didn’t work'); }
  },
};

function setConn(kind, text) {
  $('#conn').className = 'conn ' + (kind === 'ok' ? 'ok' : kind === 'bad' ? 'bad' : '');
  $('#conn-text').textContent = text;
}

/* ---------------------------------------------------------------- tiles */

const tempUnit = () => app.config.unit_system?.temperature || '°';
const fmtTemp = (t) => (t == null ? '–' : `${Math.round(t * 10) / 10}°`);
const pretty = (s) => String(s).replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

function tile(s) {
  const d = domainOf(s.entity_id);
  if (s.state === 'unavailable' || s.state === 'unknown') {
    return `<div class="tile unavailable" data-id="${esc(s.entity_id)}"><div class="name">${esc(nameOf(s))}</div><div class="state">Unavailable</div></div>`;
  }
  switch (d) {
    case 'alarm_control_panel': return alarmTile(s);
    case 'lock': return lockTile(s);
    case 'cover': return coverTile(s);
    case 'climate': return climateTile(s);
    case 'light': case 'switch': return lightTile(s);
    case 'camera': return cameraTile(s);
    case 'binary_sensor': return sensorTile(s);
  }
  return '';
}

const ALARM_LABEL = {
  disarmed: 'Disarmed', armed_home: 'Armed — Home', armed_away: 'Armed — Away', armed_night: 'Armed — Night',
  armed_vacation: 'Armed — Vacation', armed_custom_bypass: 'Armed — Custom', pending: 'Entry delay…', arming: 'Arming…',
  disarming: 'Disarming…', triggered: 'ALARM TRIGGERED',
};

function alarmTile(s) {
  const st = s.state;
  const cls = st === 'triggered' ? 'triggered' : st === 'disarmed' ? 'disarmed' : st.startsWith('armed') ? 'armed' : 'pending';
  const f = s.attributes.supported_features ?? 3;
  const btn = (svc, label, on) => `<button class="btn${on ? ' sel' : ''}" data-act="alarm" data-svc="${svc}">${label}</button>`;
  return `<div class="tile alarm ${cls}" data-id="${esc(s.entity_id)}">
    <div class="name">🛡️ ${esc(nameOf(s))}</div>
    <div class="big">${esc(ALARM_LABEL[st] || pretty(st))}</div>
    <div class="actions">
      ${btn('alarm_disarm', 'Disarm', st === 'disarmed')}
      ${f & 1 ? btn('alarm_arm_home', 'Home', st === 'armed_home') : ''}
      ${f & 2 ? btn('alarm_arm_away', 'Away', st === 'armed_away') : ''}
      ${f & 4 ? btn('alarm_arm_night', 'Night', st === 'armed_night') : ''}
    </div></div>`;
}

function lockTile(s) {
  const st = s.state;
  const cls = st === 'locked' ? 'locked' : st === 'jammed' ? 'alert' : 'unlocked';
  const label = { locked: 'Locked', unlocked: 'Unlocked', locking: 'Locking…', unlocking: 'Unlocking…', jammed: 'Jammed!', open: 'Open', opening: 'Opening…' }[st] || pretty(st);
  return `<div class="tile tap ${cls}" data-id="${esc(s.entity_id)}" data-act="lock">
    <div class="ico">${st === 'locked' ? '🔒' : '🔓'}</div><div class="spacer"></div>
    <div class="name">${esc(nameOf(s))}</div><div class="state">${label} · tap to ${st === 'locked' ? 'unlock' : 'lock'}</div></div>`;
}

function coverTile(s) {
  const open = s.state !== 'closed';
  return `<div class="tile tap ${open ? 'open' : 'locked'}" data-id="${esc(s.entity_id)}" data-act="cover">
    <div class="ico">🚗</div><div class="spacer"></div>
    <div class="name">${esc(nameOf(s))}</div><div class="state">${pretty(s.state)} · tap to ${open ? 'close' : 'open'}</div></div>`;
}

function climateTile(s) {
  const a = s.attributes;
  const pending = app.pendingTemp.get(s.entity_id) || {};
  const range = a.temperature == null && a.target_temp_low != null;
  const stepper = (key, val, label) => `
    <div class="stepper"><button class="icon-btn" data-act="temp" data-key="${key}" data-dir="-1" aria-label="Lower">−</button>
    <div class="target">${fmtTemp(val)}<div class="state">${label}</div></div>
    <button class="icon-btn" data-act="temp" data-key="${key}" data-dir="1" aria-label="Raise">+</button></div>`;
  let targets = '';
  if (s.state !== 'off') {
    targets = range
      ? stepper('target_temp_low', pending.target_temp_low ?? a.target_temp_low, 'Heat to') + stepper('target_temp_high', pending.target_temp_high ?? a.target_temp_high, 'Cool to')
      : a.temperature != null ? stepper('temperature', pending.temperature ?? a.temperature, 'Target') : '';
  }
  const action = a.hvac_action ? pretty(a.hvac_action) : pretty(s.state);
  const modes = (a.hvac_modes || []).map((m) => `<button class="btn${m === s.state ? ' sel' : ''}" data-act="mode" data-mode="${esc(m)}">${m === 'heat_cool' ? 'Heat/Cool' : pretty(m)}</button>`).join('');
  return `<div class="tile climate ${esc(s.state)}" data-id="${esc(s.entity_id)}">
    <div class="name">🌡️ ${esc(nameOf(s))}</div>
    <div class="temps"><div class="now">${fmtTemp(a.current_temperature)}</div><div class="state">Inside now · ${esc(action)}</div></div>
    <div class="row" style="margin-top:0;gap:16px">${targets}</div>
    <div class="modes">${modes}</div></div>`;
}

function lightTile(s) {
  const on = s.state === 'on';
  const isLight = domainOf(s.entity_id) === 'light';
  const modes = s.attributes.supported_color_modes || [];
  const dimmable = isLight && modes.some((m) => m !== 'onoff');
  const pct = s.attributes.brightness != null ? Math.round(s.attributes.brightness / 2.55) : null;
  const state = on ? (pct != null && dimmable ? `On · ${pct}%` : 'On') : 'Off';
  return `<div class="tile tap ${on ? 'on' : ''}" data-id="${esc(s.entity_id)}" data-act="toggle">
    <div class="ico">${isLight ? '💡' : '🔌'}</div><div class="spacer"></div>
    <div class="name">${esc(nameOf(s))}</div><div class="state">${state}</div>
    ${on && dimmable ? `<input type="range" min="1" max="100" value="${pct ?? 100}" data-act="bright" aria-label="Brightness">` : ''}
  </div>`;
}

function cameraTile(s) {
  const src = app.conn.cameraUrl(s);
  return `<div class="tile cam" data-id="${esc(s.entity_id)}" data-act="cam">
    ${src ? `<img src="${esc(src)}" alt="${esc(nameOf(s))}" loading="lazy" onerror="this.outerHTML='<div class=noimg>No picture</div>'">` : '<div class="noimg">No picture</div>'}
    <div class="label">${esc(nameOf(s))}</div></div>`;
}

function sensorTile(s) {
  const dc = s.attributes.device_class;
  const [onLabel, offLabel, icon] = SENSOR_CLASSES[dc];
  const on = s.state === 'on';
  const cls = on ? (ALERT_CLASSES.has(dc) ? 'alert' : ['door', 'window', 'garage_door', 'opening'].includes(dc) ? 'open' : 'on') : '';
  return `<div class="tile ${cls}" data-id="${esc(s.entity_id)}"><div class="ico">${icon}</div><div class="spacer"></div>
    <div class="name">${esc(nameOf(s))}</div><div class="state">${on ? onLabel : offLabel}</div></div>`;
}

/* ------------------------------------------------------------- summary */

function renderSummary() {
  const vis = [...app.states.values()].filter((s) => app.visible(s));
  const chips = [];
  const alarm = vis.find((s) => domainOf(s.entity_id) === 'alarm_control_panel');
  if (alarm) {
    const st = alarm.state;
    chips.push([st === 'triggered' ? 'bad' : st.startsWith('armed') ? 'good' : '', `🛡️ ${ALARM_LABEL[st] || pretty(st)}`]);
  }
  const locks = vis.filter((s) => domainOf(s.entity_id) === 'lock');
  if (locks.length) {
    const open = locks.filter((s) => s.state !== 'locked').length;
    chips.push(open ? ['warn', `🔓 ${open} unlocked`] : ['good', '🔒 All locked']);
  }
  const openings = vis.filter((s) => s.state === 'on' && ['door', 'window', 'garage_door', 'opening'].includes(s.attributes.device_class)).length
    + vis.filter((s) => domainOf(s.entity_id) === 'cover' && s.state !== 'closed').length;
  chips.push(openings ? ['warn', `🚪 ${openings} open`] : ['good', '🚪 All closed']);
  const alerts = vis.filter((s) => s.state === 'on' && ALERT_CLASSES.has(s.attributes.device_class));
  for (const a of alerts) chips.unshift(['bad', `⚠️ ${nameOf(a)}`]);
  const lightsOn = vis.filter((s) => domainOf(s.entity_id) === 'light' && s.state === 'on').length;
  chips.push(['', `💡 ${lightsOn ? `${lightsOn} on` : 'All off'}`]);
  const clim = vis.find((s) => domainOf(s.entity_id) === 'climate' && s.attributes.current_temperature != null);
  if (clim) chips.push(['', `🌡️ ${fmtTemp(clim.attributes.current_temperature)} inside`]);
  $('#summary').innerHTML = chips.map(([c, t]) => `<div class="chip ${c}">${esc(t)}</div>`).join('');
}

/* --------------------------------------------------------------- actions */

async function onClick(e) {
  const actEl = e.target.closest('[data-act]');
  if (!actEl || actEl.dataset.act === 'bright') return;
  const tileEl = actEl.closest('[data-id]');
  if (!tileEl) return;
  const id = tileEl.dataset.id;
  const s = app.states.get(id);
  if (!s) return;
  const a = s.attributes;

  switch (actEl.dataset.act) {
    case 'toggle':
      return app.call(domainOf(id), 'toggle', id);

    case 'lock': {
      const locking = s.state !== 'locked';
      const needCode = !!a.code_format;
      if (!locking || needCode) {
        const r = await ask({ title: `${locking ? 'Lock' : 'Unlock'} ${nameOf(s)}?`, okLabel: locking ? 'Lock' : 'Unlock', needCode, danger: !locking });
        if (!r.ok) return;
        return app.call('lock', locking ? 'lock' : 'unlock', id, r.code ? { code: r.code } : {});
      }
      return app.call('lock', 'lock', id);
    }

    case 'cover': {
      const opening = s.state === 'closed';
      if (opening) {
        const r = await ask({ title: `Open ${nameOf(s)}?`, okLabel: 'Open', danger: true });
        if (!r.ok) return;
      }
      return app.call('cover', opening ? 'open_cover' : 'close_cover', id);
    }

    case 'alarm': {
      const svc = actEl.dataset.svc;
      const disarm = svc === 'alarm_disarm';
      const needCode = !!a.code_format && (disarm || a.code_arm_required !== false);
      const label = actEl.textContent.trim();
      let code;
      if (needCode || disarm) {
        const r = await ask({ title: disarm ? `Disarm ${nameOf(s)}?` : `Arm ${nameOf(s)} (${label})?`, okLabel: label, needCode, danger: disarm });
        if (!r.ok) return;
        code = r.code;
      }
      return app.call('alarm_control_panel', svc, id, code ? { code } : {});
    }

    case 'temp': {
      const key = actEl.dataset.key;
      const step = a.target_temp_step || (tempUnit().includes('F') ? 1 : 0.5);
      const pending = app.pendingTemp.get(id) || {};
      const cur = pending[key] ?? a[key];
      if (cur == null) return;
      const next = Math.min(a.max_temp ?? 100, Math.max(a.min_temp ?? 0, cur + step * Number(actEl.dataset.dir)));
      pending[key] = next;
      app.pendingTemp.set(id, pending);
      tileEl.outerHTML = climateTile(s);
      clearTimeout(pending.timer);
      // Wait for taps to settle, then send one change.
      pending.timer = setTimeout(async () => {
        const data = {};
        if ('temperature' in pending) data.temperature = pending.temperature;
        if ('target_temp_low' in pending || 'target_temp_high' in pending) {
          data.target_temp_low = pending.target_temp_low ?? a.target_temp_low;
          data.target_temp_high = pending.target_temp_high ?? a.target_temp_high;
        }
        await app.call('climate', 'set_temperature', id, data);
        app.pendingTemp.delete(id);
      }, 900);
      return;
    }

    case 'mode':
      return app.call('climate', 'set_hvac_mode', id, { hvac_mode: actEl.dataset.mode });

    case 'cam':
      return openCamera(s);
  }
}

function onChange(e) {
  if (e.target.dataset.act !== 'bright') return;
  const id = e.target.closest('[data-id]').dataset.id;
  app.call('light', 'turn_on', id, { brightness_pct: Number(e.target.value) });
}

/* --------------------------------------------------------------- cameras */

let camTimer;
function openCamera(s) {
  const dlg = $('#cam-dialog');
  const img = $('#cam-big');
  $('#cam-title').textContent = nameOf(s);
  const isDemo = app.conn instanceof DemoConnection;
  img.src = app.conn.cameraUrl(s, !isDemo); // live stream from HA; snapshots for the demo
  if (isDemo) camTimer = setInterval(() => { img.src = app.conn.cameraUrl(app.states.get(s.entity_id)); }, 1000);
  img.onerror = () => { img.onerror = null; img.src = app.conn.cameraUrl(app.states.get(s.entity_id)); }; // no stream? fall back to a snapshot
  dlg.showModal();
}
$('#cam-dialog').addEventListener('close', () => { clearInterval(camTimer); $('#cam-big').src = ''; });

// Refresh camera snapshots every 10 seconds while the page is visible.
setInterval(() => {
  if (document.hidden || !app.conn) return;
  document.querySelectorAll('.cam[data-id] img').forEach((img) => {
    const s = app.states.get(img.closest('[data-id]').dataset.id);
    if (s) img.src = app.conn.cameraUrl(s);
  });
}, 10_000);

/* -------------------------------------------------------------- settings */

function openSettings() {
  const d = auth.data;
  $('#settings-where').textContent = d.type === 'demo' ? 'Showing demo data.' : `Connected to ${d.url}`;
  const items = app.candidates().sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
  $('#visibility-list').innerHTML = SECTIONS.map((sec) => {
    const list = items.filter((s) => categoryOf(s) === sec.key);
    if (!list.length) return '';
    return `<h3>${sec.title}</h3>` + list.map((s) => `<label><input type="checkbox" data-vis="${esc(s.entity_id)}" ${app.hidden.has(s.entity_id) ? '' : 'checked'}>${esc(nameOf(s))}<span class="eid">${esc(s.entity_id)}</span></label>`).join('');
  }).join('') || '<p class="muted">No devices yet.</p>';
  $('#settings-dialog').showModal();
}

$('#visibility-list').addEventListener('change', (e) => {
  const id = e.target.dataset.vis;
  if (!id) return;
  e.target.checked ? app.hidden.delete(id) : app.hidden.add(id);
  store.set(KEY_HIDDEN, [...app.hidden]);
  app.renderAll();
});

function signOut(message) {
  app.conn?.close();
  app.conn = null;
  auth.clear();
  $('#settings-dialog').close();
  showLogin(message);
}

/* ---------------------------------------------------------------- screens */

function showLogin(message) {
  $('#app').hidden = true;
  $('#login').hidden = false;
  const err = $('#login-error');
  err.textContent = message || '';
  err.hidden = !message;
  const urlInput = $('#ha-url');
  if (!urlInput.value) {
    // Served from Home Assistant's /local/ folder? Then we already know where it is.
    urlInput.value = location.pathname.startsWith('/local/') ? location.origin : (store.get('home.lastUrl') || '');
  }
}

async function showApp() {
  $('#login').hidden = true;
  $('#app').hidden = false;
  try {
    await app.connect();
  } catch (e) {
    if (e instanceof AuthError) return signOut(e.message);
    if (auth.data?.type === 'token' && !app.states.size) return signOut(e.message === 'Could not connect' ? `Could not connect to ${auth.data.url}. Check the address and token.` : e.message);
    setConn('bad', e.message);
    app.reconnect();
  }
}

$('#login-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const url = normalizeUrl($('#ha-url').value);
  store.set('home.lastUrl', url);
  auth.startLogin(url);
});

$('#token-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const url = normalizeUrl($('#ha-url').value);
  const token = $('#ha-token').value.trim();
  if (!url || !token) { showLogin('Enter your Home Assistant address above and paste a token.'); return; }
  store.set('home.lastUrl', url);
  auth.useToken(url, token);
  showApp();
});

$('#demo-btn').addEventListener('click', () => { auth.useDemo(); showApp(); });
$('#settings-btn').addEventListener('click', openSettings);
$('#signout-btn').addEventListener('click', () => signOut());
document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));
$('#sections').addEventListener('click', onClick);
$('#sections').addEventListener('change', onChange);

(async function start() {
  // Hosted preview: there is no Home Assistant to reach, so go straight to the demo.
  if (window.HOME_PREVIEW) { auth.useDemo(); $('#signout-btn').hidden = true; return showApp(); }
  try {
    if (await auth.finishLogin()) return showApp();
  } catch (e) {
    return showLogin(e.message);
  }
  auth.data ? showApp() : showLogin();
})();
