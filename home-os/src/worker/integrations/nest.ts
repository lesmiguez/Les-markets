/**
 * Google Nest, through Google's Smart Device Management (Device Access) API.
 * Thermostats can be read and controlled; cameras and doorbells offer live view only when
 * the device supports WebRTC streams, and report person, motion, sound and chime events
 * through a Pub/Sub push subscription.
 */
import type { DeviceEvent, DeviceKind, Integration, IntegrationContext, NormalizedDevice } from './types';
import { IntegrationError } from './types';

const SDM = 'https://smartdevicemanagement.googleapis.com/v1';
const TOKEN = 'https://www.googleapis.com/oauth2/v4/token';
const SCOPE = 'https://www.googleapis.com/auth/sdm.service';
const T = 'sdm.devices.traits.';
const C = 'sdm.devices.commands.';
export const NEST_MIN_C = 9;
export const NEST_MAX_C = 32;

const MODE_IN: Record<string, string> = { HEAT: 'heat', COOL: 'cool', HEATCOOL: 'auto', OFF: 'off' };
const MODE_OUT: Record<string, string> = { heat: 'HEAT', cool: 'COOL', auto: 'HEATCOOL', off: 'OFF' };

async function token(env: any, body: Record<string, string>) {
  const res = await fetch(TOKEN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, ...body }),
  });
  const t: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (t?.error === 'invalid_grant') throw new IntegrationError('Google ended Home OS’s access to Nest. Please reconnect Nest.', true);
    throw new IntegrationError(`Google sign-in failed (${res.status}).`);
  }
  return { accessToken: t.access_token, refreshToken: t.refresh_token, expiresAt: Date.now() + (t.expires_in ?? 3600) * 1000 };
}

async function refresh(ctx: IntegrationContext) {
  if (!ctx.creds?.refreshToken) throw new IntegrationError('Nest needs to be reconnected.', true);
  const t = await token(ctx.env, { grant_type: 'refresh_token', refresh_token: ctx.creds.refreshToken });
  ctx.creds = { ...ctx.creds, ...t, refreshToken: t.refreshToken || ctx.creds.refreshToken };
  await ctx.saveCreds(ctx.creds);
}

async function api(ctx: IntegrationContext, path: string, init: RequestInit = {}, retried = false): Promise<any> {
  if (!ctx.creds?.accessToken) throw new IntegrationError('Nest is not connected.', true);
  if (Date.now() > ctx.creds.expiresAt - 2 * 60_000) await refresh(ctx);
  await ctx.countCall();
  const res = await fetch(SDM + path, { ...init, headers: { Authorization: `Bearer ${ctx.creds.accessToken}`, 'Content-Type': 'application/json' } });
  if (res.status === 401 && !retried) {
    await refresh(ctx);
    return api(ctx, path, init, true);
  }
  const body: any = await res.json().catch(() => ({}));
  if (res.ok) return body;
  const msg: string = body?.error?.message || '';
  if (res.status === 401 || res.status === 403) throw new IntegrationError('Google no longer allows Home OS to reach your Nest devices. Please reconnect Nest.', true);
  if (res.status === 429) throw new IntegrationError('Google is limiting requests right now. Try again in a minute.', false, 429);
  if (/eco/i.test(msg)) throw new IntegrationError('The thermostat is in Eco mode, so its temperature can’t be changed until Eco is turned off on the thermostat or in the Google Home app.', false, 409);
  if (res.status === 400 && body?.error?.status === 'FAILED_PRECONDITION') throw new IntegrationError(`Nest refused that: ${msg || 'the device is not in a state that allows it.'}`, false, 409);
  throw new IntegrationError(`Nest answered ${res.status}${msg ? `: ${msg}` : ''}.`);
}

const shortId = (name: string) => name.split('/').pop()!;

export function kindOfNest(type: string): DeviceKind | null {
  if (type.endsWith('.THERMOSTAT')) return 'thermostat';
  if (type.endsWith('.DOORBELL')) return 'doorbell';
  if (type.endsWith('.CAMERA') || type.endsWith('.DISPLAY')) return 'camera';
  return null;
}

/** Maps an SDM device to the shared model. SDM gives no per-value timestamps, so none are claimed. */
export function normalizeNest(d: any): NormalizedDevice | null {
  const kind = kindOfNest(d.type || '');
  if (!kind) return null;
  const tr = d.traits || {};
  const state: NormalizedDevice['state'] = {};
  const meta: NormalizedDevice['meta'] = {};
  const commands: NormalizedDevice['commands'] = [];
  const conn = tr[T + 'Connectivity']?.status;

  if (kind === 'thermostat') {
    const amb = tr[T + 'Temperature']?.ambientTemperatureCelsius;
    if (typeof amb === 'number') state.temperature = Math.round(amb * 10) / 10;
    const hum = tr[T + 'Humidity']?.ambientHumidityPercent;
    if (typeof hum === 'number') state.humidity = Math.round(hum);
    const mode = tr[T + 'ThermostatMode'];
    if (mode?.mode) state.mode = MODE_IN[mode.mode] || mode.mode.toLowerCase();
    const hvac = tr[T + 'ThermostatHvac']?.status;
    if (hvac) state.hvac = hvac === 'HEATING' ? 'heating' : hvac === 'COOLING' ? 'cooling' : state.mode === 'off' ? 'off' : 'idle';
    const eco = tr[T + 'ThermostatEco'];
    state.eco = eco?.mode === 'MANUAL_ECO';
    const sp = tr[T + 'ThermostatTemperatureSetpoint'] || {};
    if (state.eco) {
      if (typeof eco.heatCelsius === 'number') state.heatSetpoint = eco.heatCelsius;
      if (typeof eco.coolCelsius === 'number') state.coolSetpoint = eco.coolCelsius;
    } else {
      if (typeof sp.heatCelsius === 'number') state.heatSetpoint = Math.round(sp.heatCelsius * 10) / 10;
      if (typeof sp.coolCelsius === 'number') state.coolSetpoint = Math.round(sp.coolCelsius * 10) / 10;
    }
    if (Array.isArray(mode?.availableModes)) {
      meta.modes = mode.availableModes.map((m: string) => MODE_IN[m]).filter(Boolean);
      if (meta.modes!.length) commands.push('setMode');
    }
    meta.minSetpoint = NEST_MIN_C;
    meta.maxSetpoint = NEST_MAX_C;
    if (state.eco) {
      meta.notes = ['Eco mode is on. Turn it off on the thermostat or in the Google Home app to change the temperature.'];
    } else if (state.mode === 'heat') commands.push('setHeat');
    else if (state.mode === 'cool') commands.push('setCool');
    else if (state.mode === 'auto') commands.push('setRange');
  } else {
    const protocols: string[] = tr[T + 'CameraLiveStream']?.supportedProtocols || [];
    if (protocols.includes('WEB_RTC')) {
      meta.liveStream = 'webrtc';
      commands.push('liveStream');
    } else {
      meta.notes = [protocols.length ? 'This camera only offers a stream format browsers can’t play. Use the Google Home app for live view.' : 'Google does not offer live view for this camera.'];
    }
  }

  return {
    externalId: shortId(d.name),
    name: tr[T + 'Info']?.customName || d.parentRelations?.[0]?.displayName || (kind === 'thermostat' ? 'Thermostat' : kind === 'doorbell' ? 'Doorbell' : 'Camera'),
    room: d.parentRelations?.[0]?.displayName ?? null,
    kind,
    online: conn === 'ONLINE' ? true : conn === 'OFFLINE' ? false : null,
    state,
    reported: {},
    commands,
    meta,
  };
}

const EVENT_TITLES: Record<string, string> = {
  'sdm.devices.events.CameraPerson.Person': 'Person',
  'sdm.devices.events.CameraMotion.Motion': 'Motion',
  'sdm.devices.events.CameraSound.Sound': 'Sound',
  'sdm.devices.events.DoorbellChime.Chime': 'Doorbell pressed',
};

/** Reads a Pub/Sub push body into camera events and trait updates. Unknown messages are ignored. */
export function parseNestPush(body: any): { events: DeviceEvent[]; updates: { externalId: string; traits: any }[] } {
  const out = { events: [] as DeviceEvent[], updates: [] as { externalId: string; traits: any }[] };
  const data = body?.message?.data;
  if (typeof data !== 'string') return out;
  let msg: any;
  try { msg = JSON.parse(atob(data)); } catch { return out; }
  const name: string | undefined = msg?.resourceUpdate?.name;
  if (!name) return out;
  const externalId = shortId(name);
  const ts = Date.parse(msg.timestamp) || Date.now();
  for (const key of Object.keys(msg.resourceUpdate.events || {})) {
    const label = EVENT_TITLES[key];
    if (label) out.events.push({ externalId, ts, category: 'camera', title: label });
  }
  if (msg.resourceUpdate.traits) out.updates.push({ externalId, traits: msg.resourceUpdate.traits });
  return out;
}

function project(env: any) {
  if (!env.NEST_PROJECT_ID) throw new IntegrationError('Nest is not set up on this server.', false, 500);
  return `/enterprises/${env.NEST_PROJECT_ID}`;
}

async function command(ctx: IntegrationContext, externalId: string, name: string, params: Record<string, unknown>) {
  return api(ctx, `${project(ctx.env)}/devices/${externalId}:executeCommand`, { method: 'POST', body: JSON.stringify({ command: C + name, params }) });
}

const clamp = (c: number) => Math.round(Math.max(NEST_MIN_C, Math.min(NEST_MAX_C, c)) * 2) / 2;

export const nest: Integration = {
  id: 'nest',
  name: 'Google Nest',
  summary: 'Nest thermostats, and live view and alerts from Nest cameras and doorbells that support it.',
  connection: 'oauth',
  notes: ['Needs a Google Device Access account ($5, once).', 'Cameras on the older Nest app may not offer live view in a browser.'],
  pollIntervalMs: 5 * 60_000,
  isAvailable: (env) => !!(env.NEST_PROJECT_ID && env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),

  authorizeUrl(env, redirectUri, state) {
    const q = new URLSearchParams({ redirect_uri: redirectUri, access_type: 'offline', prompt: 'consent', client_id: env.GOOGLE_CLIENT_ID!, response_type: 'code', scope: SCOPE, state });
    return `https://nestservices.google.com/partnerconnections/${env.NEST_PROJECT_ID}/auth?${q}`;
  },
  async exchangeCode(env, code, redirectUri) {
    const t = await token(env, { grant_type: 'authorization_code', code, redirect_uri: redirectUri });
    if (!t.refreshToken) throw new IntegrationError('Google did not grant lasting access. Please try connecting again.');
    return t;
  },

  async listDevices(ctx) {
    const r = await api(ctx, `${project(ctx.env)}/devices`);
    return (r?.devices || []).map(normalizeNest).filter(Boolean) as NormalizedDevice[];
  },
  async readDevice(ctx, externalId) {
    return normalizeNest(await api(ctx, `${project(ctx.env)}/devices/${externalId}`));
  },

  async execute(ctx, device, cmd, value) {
    switch (cmd) {
      case 'setMode': {
        const m = MODE_OUT[String(value)];
        if (!m) throw new IntegrationError('That mode is not available on this thermostat.', false, 400);
        await command(ctx, device.externalId, 'ThermostatMode.SetMode', { mode: m });
        return;
      }
      case 'setHeat': await command(ctx, device.externalId, 'ThermostatTemperatureSetpoint.SetHeat', { heatCelsius: clamp(Number(value)) }); return;
      case 'setCool': await command(ctx, device.externalId, 'ThermostatTemperatureSetpoint.SetCool', { coolCelsius: clamp(Number(value)) }); return;
      case 'setRange': {
        const v = value as any;
        await command(ctx, device.externalId, 'ThermostatTemperatureSetpoint.SetRange', { heatCelsius: clamp(Number(v.heat)), coolCelsius: clamp(Number(v.cool)) });
        return;
      }
      default: throw new IntegrationError('Nest does not support that command for this device.', false, 400);
    }
  },

  async startStream(ctx, externalId, offerSdp) {
    const r = await command(ctx, externalId, 'CameraLiveStream.GenerateWebRtcStream', { offerSdp });
    const res = r?.results || {};
    if (!res.answerSdp) throw new IntegrationError('The camera did not start a live view.');
    return { answerSdp: res.answerSdp, mediaSessionId: res.mediaSessionId, expiresAt: Date.parse(res.expiresAt) || Date.now() + 5 * 60_000 };
  },
  async extendStream(ctx, externalId, mediaSessionId) {
    const r = await command(ctx, externalId, 'CameraLiveStream.ExtendWebRtcStream', { mediaSessionId });
    return { expiresAt: Date.parse(r?.results?.expiresAt) || Date.now() + 5 * 60_000 };
  },
  async stopStream(ctx, externalId, mediaSessionId) {
    await command(ctx, externalId, 'CameraLiveStream.StopWebRtcStream', { mediaSessionId });
  },
};
