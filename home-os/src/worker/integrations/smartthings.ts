/**
 * Samsung SmartThings, through its official cloud API with OAuth.
 * Needs a SmartThings API Developer Plan and an OAuth app created with the SmartThings CLI.
 */
import type { CommandName, DeviceKind, DeviceState, Integration, IntegrationContext, NormalizedDevice } from './types';
import { IntegrationError } from './types';

const API = 'https://api.smartthings.com/v1';
const AUTHORIZE = 'https://api.smartthings.com/oauth/authorize';
const TOKEN = 'https://auth-global.api.smartthings.com/oauth/token';
const SCOPES = 'r:devices:* x:devices:* r:locations:*';
const HEALTH_EVERY = 30 * 60_000;

const fToC = (f: number) => Math.round(((f - 32) * 5) / 9 * 10) / 10;
const cToF = (c: number) => Math.round((c * 9) / 5 + 32);

async function tokenRequest(env: any, body: Record<string, string>) {
  const res = await fetch(TOKEN, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: 'Basic ' + btoa(`${env.SMARTTHINGS_CLIENT_ID}:${env.SMARTTHINGS_CLIENT_SECRET}`),
    },
    body: new URLSearchParams({ ...body, client_id: env.SMARTTHINGS_CLIENT_ID }),
  });
  if (res.status === 400 || res.status === 401) throw new IntegrationError('SmartThings refused the sign-in. Please reconnect SmartThings.', true);
  if (!res.ok) throw new IntegrationError(`SmartThings sign-in failed (${res.status}).`);
  const t: any = await res.json();
  return { accessToken: t.access_token, refreshToken: t.refresh_token, expiresAt: Date.now() + (t.expires_in ?? 86_400) * 1000 };
}

async function api(ctx: IntegrationContext, path: string, init: RequestInit = {}, retried = false): Promise<any> {
  if (!ctx.creds?.accessToken) throw new IntegrationError('SmartThings is not connected.', true);
  if (Date.now() > ctx.creds.expiresAt - 5 * 60_000) await refresh(ctx);
  await ctx.countCall();
  const res = await fetch(API + path, {
    ...init,
    headers: { Authorization: `Bearer ${ctx.creds.accessToken}`, Accept: 'application/json', 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  if (res.status === 401 && !retried) {
    await refresh(ctx);
    return api(ctx, path, init, true);
  }
  if (res.status === 401 || res.status === 403) throw new IntegrationError('SmartThings no longer accepts Home OS. Check your Developer Plan, then reconnect.', true);
  if (res.status === 429) throw new IntegrationError('SmartThings is limiting requests right now. Try again in a minute.', false, 429);
  if (!res.ok) {
    let msg = '';
    try { msg = (await res.json() as any)?.error?.message || ''; } catch {}
    throw new IntegrationError(`SmartThings answered ${res.status}${msg ? `: ${msg}` : ''}.`);
  }
  return res.status === 204 ? null : res.json();
}

async function refresh(ctx: IntegrationContext) {
  if (!ctx.creds?.refreshToken) throw new IntegrationError('SmartThings needs to be reconnected.', true);
  const t = await tokenRequest(ctx.env, { grant_type: 'refresh_token', refresh_token: ctx.creds.refreshToken });
  ctx.creds = { ...ctx.creds, ...t, refreshToken: t.refreshToken || ctx.creds.refreshToken };
  await ctx.saveCreds(ctx.creds);
}

type Status = Record<string, Record<string, { value: any; unit?: string; timestamp?: string }>>;

function categoryOf(d: any): string {
  return d?.components?.find((c: any) => c.id === 'main')?.categories?.[0]?.name || '';
}

function capabilities(d: any): Set<string> {
  const main = d?.components?.find((c: any) => c.id === 'main');
  return new Set((main?.capabilities || []).map((c: any) => c.id));
}

/** Decide what kind of device this is from its category, then its capabilities. */
export function kindOf(d: any): DeviceKind | null {
  const cat = categoryOf(d);
  const caps = capabilities(d);
  if (caps.has('lock')) return 'lock';
  if (caps.has('doorControl') || caps.has('garageDoorControl')) return 'garage';
  if (caps.has('thermostatMode') || caps.has('thermostatHeatingSetpoint') || caps.has('thermostatCoolingSetpoint')) return 'thermostat';
  if (caps.has('switch')) return cat === 'Light' || caps.has('switchLevel') || caps.has('colorControl') || caps.has('colorTemperature') ? 'light' : 'switch';
  if (caps.has('waterSensor')) return 'leak';
  if (caps.has('smokeDetector')) return 'smoke';
  if (caps.has('carbonMonoxideDetector')) return 'co';
  if (caps.has('contactSensor')) return 'contact';
  if (caps.has('motionSensor')) return 'motion';
  if (caps.has('temperatureMeasurement') || caps.has('relativeHumidityMeasurement')) return 'sensor';
  return null; // A device Home OS has nothing reliable to show for.
}

const MODE_MAP: Record<string, string> = { heat: 'heat', cool: 'cool', auto: 'auto', off: 'off', emergencyheat: 'heat', eco: 'eco' };

/** Turns a device and its status into the shared model, keeping each value's report time. */
export function normalize(d: any, status: Status, rooms: Record<string, string>, health?: string): NormalizedDevice | null {
  const kind = kindOf(d);
  if (!kind) return null;
  const caps = capabilities(d);
  const state: DeviceState = {};
  const reported: NormalizedDevice['reported'] = {};
  const commands: CommandName[] = [];
  const meta: NormalizedDevice['meta'] = {};
  const take = (cap: string, attr: string) => status?.[cap]?.[attr];
  const set = <K extends keyof DeviceState>(field: K, a: { value: any; timestamp?: string } | undefined, value: DeviceState[K] | undefined) => {
    if (!a || value === undefined || value === null) return;
    state[field] = value;
    if (a.timestamp) reported[field] = Date.parse(a.timestamp);
  };
  const temp = (a: any) => (a && typeof a.value === 'number' ? (a.unit === 'F' ? fToC(a.value) : a.value) : undefined);

  if (caps.has('switch')) {
    const a = take('switch', 'switch');
    set('power', a, a?.value === 'on' ? 'on' : a?.value === 'off' ? 'off' : undefined);
    commands.push('on', 'off');
  }
  if (caps.has('switchLevel')) {
    const a = take('switchLevel', 'level');
    set('level', a, typeof a?.value === 'number' ? a.value : undefined);
    commands.push('setLevel');
  }
  if (caps.has('lock')) {
    const a = take('lock', 'lock');
    const v = String(a?.value || '');
    set('lock', a, v === 'locked' ? 'locked' : v.startsWith('unlocked') ? 'unlocked' : v === 'unknown' ? 'unknown' : v ? 'jammed' : undefined);
    commands.push('lock', 'unlock');
  }
  for (const cap of ['doorControl', 'garageDoorControl']) {
    if (!caps.has(cap)) continue;
    const a = take(cap, 'door');
    const v = a?.value;
    set('door', a, ['open', 'closed', 'opening', 'closing'].includes(v) ? v : v ? 'unknown' : undefined);
    commands.push('open', 'close');
    break;
  }
  if (caps.has('contactSensor')) { const a = take('contactSensor', 'contact'); set('contact', a, a?.value === 'open' ? 'open' : a?.value === 'closed' ? 'closed' : undefined); }
  if (caps.has('motionSensor')) { const a = take('motionSensor', 'motion'); set('motion', a, a?.value === 'active' ? 'active' : a?.value === 'inactive' ? 'inactive' : undefined); }
  if (caps.has('waterSensor')) { const a = take('waterSensor', 'water'); set('water', a, a?.value === 'wet' ? 'wet' : a?.value === 'dry' ? 'dry' : undefined); }
  if (caps.has('smokeDetector')) { const a = take('smokeDetector', 'smoke'); set('smoke', a, ['detected', 'clear', 'tested'].includes(a?.value) ? a.value : undefined); }
  if (caps.has('carbonMonoxideDetector')) { const a = take('carbonMonoxideDetector', 'carbonMonoxide'); set('co', a, ['detected', 'clear', 'tested'].includes(a?.value) ? a.value : undefined); }
  if (caps.has('temperatureMeasurement')) { const a = take('temperatureMeasurement', 'temperature'); set('temperature', a, temp(a)); }
  if (caps.has('relativeHumidityMeasurement')) { const a = take('relativeHumidityMeasurement', 'humidity'); set('humidity', a, typeof a?.value === 'number' ? a.value : undefined); }
  if (caps.has('battery')) { const a = take('battery', 'battery'); set('battery', a, typeof a?.value === 'number' ? a.value : undefined); }
  if (caps.has('thermostatMode')) {
    const a = take('thermostatMode', 'thermostatMode');
    set('mode', a, a?.value ? MODE_MAP[String(a.value).toLowerCase()] || String(a.value) : undefined);
    const supported = take('thermostatMode', 'supportedThermostatModes')?.value;
    if (Array.isArray(supported) && supported.length) {
      meta.modes = [...new Set(supported.map((m: string) => MODE_MAP[m.toLowerCase()]).filter(Boolean))];
      commands.push('setMode');
    }
  }
  if (caps.has('thermostatOperatingState')) {
    const a = take('thermostatOperatingState', 'thermostatOperatingState');
    const v = String(a?.value || '');
    set('hvac', a, v.includes('heat') ? 'heating' : v.includes('cool') ? 'cooling' : v === 'idle' ? 'idle' : v.includes('fan') ? 'fan' : v ? 'off' : undefined);
  }
  if (caps.has('thermostatHeatingSetpoint')) {
    const a = take('thermostatHeatingSetpoint', 'heatingSetpoint');
    set('heatSetpoint', a, temp(a));
    commands.push('setHeat');
    if (a?.unit) (meta as any).deviceUnit = a.unit;
  }
  if (caps.has('thermostatCoolingSetpoint')) {
    const a = take('thermostatCoolingSetpoint', 'coolingSetpoint');
    set('coolSetpoint', a, temp(a));
    commands.push('setCool');
    if (a?.unit) (meta as any).deviceUnit = a.unit;
  }

  return {
    externalId: d.deviceId,
    name: d.label || d.name || 'Device',
    room: d.roomId ? rooms[d.roomId] ?? null : null,
    kind,
    online: health === 'ONLINE' ? true : health === 'OFFLINE' ? false : null,
    state,
    reported,
    commands,
    meta,
  };
}

async function listAll(ctx: IntegrationContext, path: string): Promise<any[]> {
  const items: any[] = [];
  let next: string | null = path;
  for (let page = 0; next && page < 10; page++) {
    const r: any = await api(ctx, next);
    items.push(...(r?.items || []));
    const href: string | undefined = r?._links?.next?.href;
    next = href ? href.replace(API, '') : null;
  }
  return items;
}

function stripStatus(d: any) {
  return { ...d, components: (d.components || []).map((c: any) => ({ id: c.id, categories: c.categories, capabilities: c.capabilities })) };
}

async function refreshHealth(ctx: IntegrationContext, ids: string[], force = false) {
  const health = ctx.state.health || {};
  const now = Date.now();
  const due = ids.filter((id) => force || !health[id] || now - health[id].at > HEALTH_EVERY);
  for (const id of due) {
    try {
      const h = await api(ctx, `/devices/${id}/health`);
      health[id] = { state: h?.state || 'UNKNOWN', at: now };
    } catch (e) {
      if (e instanceof IntegrationError && e.reconnect) throw e;
    }
  }
  if (due.length) {
    ctx.state.health = health;
    await ctx.saveState(ctx.state);
  }
  return health;
}

export const smartthings: Integration = {
  id: 'smartthings',
  name: 'SmartThings',
  summary: 'Lights, plugs, locks, garage doors, thermostats and sensors connected to SmartThings.',
  connection: 'oauth',
  notes: ['Needs a SmartThings API Developer Plan ($4.99 a month, 100,000 calls).', 'Updates arrive about every 30 seconds while Home OS is open.'],
  pollIntervalMs: 30_000,
  isAvailable: (env) => !!(env.SMARTTHINGS_CLIENT_ID && env.SMARTTHINGS_CLIENT_SECRET),

  authorizeUrl(env, redirectUri, state) {
    const q = new URLSearchParams({ client_id: env.SMARTTHINGS_CLIENT_ID!, response_type: 'code', redirect_uri: redirectUri, scope: SCOPES, state });
    return `${AUTHORIZE}?${q}`;
  },
  async exchangeCode(env, code, redirectUri) {
    return tokenRequest(env, { grant_type: 'authorization_code', code, redirect_uri: redirectUri });
  },
  async onConnected(ctx) {
    const locations = await listAll(ctx, '/locations');
    if (!locations.length) throw new IntegrationError('Your SmartThings account has no locations.');
    ctx.state = { locationId: locations[0].locationId, locationName: locations[0].name, health: {} };
    await ctx.saveState(ctx.state);
  },

  async listDevices(ctx) {
    const loc = ctx.state?.locationId;
    if (!loc) throw new IntegrationError('SmartThings needs to be reconnected.', true);
    // One call returns every device with its status; rooms change rarely, so they are cached for an hour.
    const devices = await listAll(ctx, `/devices?locationId=${encodeURIComponent(loc)}&includeStatus=true`);
    if (!ctx.state.rooms || Date.now() - (ctx.state.roomsAt || 0) > 60 * 60_000) {
      const roomList = await listAll(ctx, `/locations/${loc}/rooms`);
      ctx.state.rooms = Object.fromEntries(roomList.map((r) => [r.roomId, r.name]));
      ctx.state.roomsAt = Date.now();
    }
    const rooms = ctx.state.rooms;
    const relevant = devices.filter((d) => kindOf(d));
    const health = await refreshHealth(ctx, relevant.map((d) => d.deviceId));
    const out: NormalizedDevice[] = [];
    for (const d of relevant) {
      const main = d.components?.find((c: any) => c.id === 'main');
      // includeStatus puts the status on each component; read it separately only if it is missing.
      const status: Status = main?.status ?? (await api(ctx, `/devices/${d.deviceId}/status`))?.components?.main ?? {};
      const n = normalize(d, status, rooms, health[d.deviceId]?.state);
      if (n) out.push(n);
    }
    ctx.state.devices = Object.fromEntries(relevant.map((d) => [d.deviceId, stripStatus(d)]));
    await ctx.saveState(ctx.state);
    return out;
  },

  async readDevice(ctx, externalId) {
    const d = ctx.state?.devices?.[externalId] || (await api(ctx, `/devices/${externalId}`));
    const status = await api(ctx, `/devices/${externalId}/status`);
    const health = ctx.state?.health?.[externalId]?.state;
    return normalize(d, status?.components?.main || {}, ctx.state?.rooms || {}, health);
  },

  async execute(ctx, device, command, value) {
    const unit = (device.meta as any).deviceUnit === 'F' ? 'F' : 'C';
    const toDevice = (c: number) => (unit === 'F' ? cToF(c) : Math.round(c * 2) / 2);
    const one = (capability: string, cmd: string, args: unknown[] = []) => ({ component: 'main', capability, command: cmd, arguments: args });
    let commands: any[];
    switch (command) {
      case 'on': case 'off': commands = [one('switch', command)]; break;
      case 'setLevel': commands = [one('switchLevel', 'setLevel', [Math.max(1, Math.min(100, Math.round(Number(value))))])]; break;
      case 'lock': case 'unlock': commands = [one('lock', command)]; break;
      case 'open': case 'close': {
        const cap = (ctx.state?.devices?.[device.externalId] && capabilities(ctx.state.devices[device.externalId]).has('garageDoorControl')) ? 'garageDoorControl' : 'doorControl';
        commands = [one(cap, command)];
        break;
      }
      case 'setMode': commands = [one('thermostatMode', 'setThermostatMode', [String(value) === 'auto' ? 'auto' : String(value)])]; break;
      case 'setHeat': commands = [one('thermostatHeatingSetpoint', 'setHeatingSetpoint', [toDevice(Number(value))])]; break;
      case 'setCool': commands = [one('thermostatCoolingSetpoint', 'setCoolingSetpoint', [toDevice(Number(value))])]; break;
      case 'setRange': {
        const v = value as any;
        commands = [one('thermostatHeatingSetpoint', 'setHeatingSetpoint', [toDevice(Number(v.heat))]), one('thermostatCoolingSetpoint', 'setCoolingSetpoint', [toDevice(Number(v.cool))])];
        break;
      }
      default: throw new IntegrationError('SmartThings does not support that command for this device.', false, 400);
    }
    await api(ctx, `/devices/${device.externalId}/commands`, { method: 'POST', body: JSON.stringify({ commands }) });
  },
};
