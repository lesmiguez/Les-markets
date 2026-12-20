import { describe, expect, it } from 'vitest';
import { normalize, kindOf } from '../src/worker/integrations/smartthings';
import { normalizeNest, parseNestPush } from '../src/worker/integrations/nest';
import { expectationFor, matchesExpectation } from '../src/worker/integrations/types';
import { computeAttention, summarize, type AttentionInput } from '../src/worker/home/attention';
import { describeChange, validateCommand } from '../src/worker/home/devices';
import { can } from '../src/worker/auth/permissions';
import { decryptJson, encryptJson, randomToken } from '../src/worker/crypto';
import type { DeviceRecord } from '../src/worker/home/store';

const st = (caps: string[], category = '') => ({ deviceId: 'd1', label: 'Device', roomId: 'r1', components: [{ id: 'main', categories: category ? [{ name: category }] : [], capabilities: caps.map((id) => ({ id })) }] });

describe('SmartThings normalization', () => {
  it('classifies by capability', () => {
    expect(kindOf(st(['lock', 'battery']))).toBe('lock');
    expect(kindOf(st(['switch', 'switchLevel']))).toBe('light');
    expect(kindOf(st(['switch'], 'SmartPlug'))).toBe('switch');
    expect(kindOf(st(['garageDoorControl']))).toBe('garage');
    expect(kindOf(st(['waterSensor', 'battery']))).toBe('leak');
    expect(kindOf(st(['healthCheck']))).toBeNull();
  });

  it('keeps reported timestamps, converts °F, and offers only supported commands', () => {
    const d = normalize(st(['thermostatHeatingSetpoint', 'temperatureMeasurement', 'thermostatMode']), {
      temperatureMeasurement: { temperature: { value: 68, unit: 'F', timestamp: '2026-12-20T10:00:00Z' } },
      thermostatHeatingSetpoint: { heatingSetpoint: { value: 70, unit: 'F' } },
      thermostatMode: { thermostatMode: { value: 'heat' }, supportedThermostatModes: { value: ['heat', 'off'] } },
    }, { r1: 'Hall' }, 'ONLINE')!;
    expect(d.state.temperature).toBe(20);
    expect(d.state.heatSetpoint).toBeCloseTo(21.1, 1);
    expect(d.reported.temperature).toBe(Date.parse('2026-12-20T10:00:00Z'));
    expect(d.commands).toEqual(['setMode', 'setHeat']);
    expect(d.meta.modes).toEqual(['heat', 'off']);
    expect(d.room).toBe('Hall');
    expect(d.online).toBe(true);
  });

  it('does not invent values that were not reported', () => {
    const d = normalize(st(['lock']), {}, {}, undefined)!;
    expect(d.state.lock).toBeUndefined();
    expect(d.online).toBeNull();
  });
});

describe('Nest normalization', () => {
  const base = { name: 'enterprises/p/devices/abc', type: 'sdm.devices.types.THERMOSTAT', traits: {
    'sdm.devices.traits.Info': { customName: 'Hall' },
    'sdm.devices.traits.Connectivity': { status: 'ONLINE' },
    'sdm.devices.traits.Temperature': { ambientTemperatureCelsius: 19.84 },
    'sdm.devices.traits.ThermostatMode': { mode: 'HEATCOOL', availableModes: ['HEAT', 'COOL', 'HEATCOOL', 'OFF'] },
    'sdm.devices.traits.ThermostatTemperatureSetpoint': { heatCelsius: 19, coolCelsius: 24 },
    'sdm.devices.traits.ThermostatEco': { mode: 'OFF' },
  } };
  it('maps modes and offers a range in heat·cool', () => {
    const d = normalizeNest(base)!;
    expect(d.externalId).toBe('abc');
    expect(d.state.mode).toBe('auto');
    expect(d.commands).toContain('setRange');
    expect(d.reported).toEqual({});
  });
  it('removes setpoint commands while Eco is on', () => {
    const eco = structuredClone(base);
    (eco.traits as any)['sdm.devices.traits.ThermostatEco'] = { mode: 'MANUAL_ECO', heatCelsius: 15, coolCelsius: 28 };
    const d = normalizeNest(eco)!;
    expect(d.commands.some((c) => c.startsWith('set') && c !== 'setMode')).toBe(false);
    expect(d.meta.notes?.[0]).toMatch(/Eco/);
  });
  it('offers live view only for WebRTC cameras', () => {
    const cam = (p: string[]) => normalizeNest({ name: 'x/y', type: 'sdm.devices.types.CAMERA', traits: { 'sdm.devices.traits.CameraLiveStream': { supportedProtocols: p } } })!;
    expect(cam(['WEB_RTC']).commands).toEqual(['liveStream']);
    expect(cam(['RTSP']).commands).toEqual([]);
  });
  it('parses Pub/Sub events', () => {
    const msg = { timestamp: '2026-12-20T10:00:00Z', resourceUpdate: { name: 'enterprises/p/devices/cam1', events: { 'sdm.devices.events.CameraPerson.Person': {} } } };
    const r = parseNestPush({ message: { data: btoa(JSON.stringify(msg)) } });
    expect(r.events).toEqual([{ externalId: 'cam1', ts: Date.parse(msg.timestamp), category: 'camera', title: 'Person' }]);
    expect(parseNestPush({ message: { data: '!!' } }).events).toEqual([]);
  });
});

describe('command confirmation', () => {
  it('matches the expected state', () => {
    expect(matchesExpectation({ lock: 'locked' }, expectationFor('lock', undefined)!)).toBe(true);
    expect(matchesExpectation({ lock: 'unlocked' }, expectationFor('lock', undefined)!)).toBe(false);
    expect(matchesExpectation({ level: 49 }, expectationFor('setLevel', 50)!)).toBe(true);
    expect(matchesExpectation({ heatSetpoint: 21.1 }, expectationFor('setHeat', 21)!)).toBe(true);
    expect(matchesExpectation({ heatSetpoint: 22 }, expectationFor('setHeat', 21)!)).toBe(false);
  });
});

const dev = (o: Partial<DeviceRecord>): DeviceRecord => ({ id: 'x:1', integration: 'x', externalId: '1', name: 'Back door', room: 'Kitchen', kind: 'lock', online: true, state: {}, reported: {}, commands: ['lock', 'unlock'], meta: {}, checkedAt: 0, hidden: false, ...o });
const input = (devices: DeviceRecord[], o: Partial<AttentionInput> = {}): AttentionInput => ({ now: Date.parse('2026-12-20T15:00:00Z'), timezone: 'UTC', devices, integrations: [], unconfirmed: [], lastChange: {}, snoozes: {}, ...o });

describe('attention engine', () => {
  const now = Date.parse('2026-12-20T15:00:00Z');
  it('flags a long-unlocked door with a lock action and a verified duration', () => {
    const items = computeAttention(input([dev({ state: { lock: 'unlocked' }, reported: { lock: now - 25 * 60_000 } })]));
    expect(items[0].title).toBe('Back door unlocked for 25 min');
    expect(items[0].action).toEqual({ kind: 'command', command: 'lock', label: 'Lock' });
  });
  it('does not flag a recent daytime unlock, or guess a duration it does not know', () => {
    expect(computeAttention(input([dev({ state: { lock: 'unlocked' }, reported: { lock: now - 2 * 60_000 } })]))).toEqual([]);
    expect(computeAttention(input([dev({ state: { lock: 'unlocked' } })]))).toEqual([]);
    const night = computeAttention(input([dev({ state: { lock: 'unlocked' } })], { now: Date.parse('2026-12-20T23:30:00Z') }));
    expect(night[0].title).toBe('Back door is unlocked');
  });
  it('uses the most recent evidence for durations', () => {
    const items = computeAttention(input([dev({ state: { lock: 'unlocked' }, reported: { lock: now - 60 * 60_000 } })], { lastChange: { 'x:1:lock:unlocked': now - 12 * 60_000 } }));
    expect(items[0].title).toBe('Back door unlocked for 12 min');
  });
  it('ranks hazards first, never snoozable, and shows them even when offline', () => {
    const items = computeAttention(input([
      dev({ id: 'a', kind: 'leak', name: 'Leak', state: { water: 'wet' }, online: false, commands: [] }),
      dev({ id: 'b', kind: 'contact', name: 'Window', state: { battery: 9 }, commands: [] }),
    ], { snoozes: { 'a:water': now + 1e6, 'b:battery': now + 1e6 } }));
    expect(items.map((i) => i.key)).toEqual(['a:water', 'a:offline']);
    expect(items[0].severity).toBe('critical');
  });
  it('flags integrations that need reconnecting', () => {
    const items = computeAttention(input([], { integrations: [{ id: 'nest', name: 'Google Nest', status: 'error', lastSyncAt: null, lastError: 'Token expired', pollIntervalMs: 300000 }] }));
    expect(items[0].action).toEqual({ kind: 'reconnect', integration: 'nest', label: 'Reconnect' });
  });
  it('summarizes only reported values', () => {
    const s = summarize([dev({ state: { lock: 'locked' } }), dev({ id: 'y', state: {} })]);
    expect(s.locks).toEqual({ total: 2, locked: 1, reporting: 1 });
  });
});

describe('validation and roles', () => {
  it('refuses commands the device does not report and out-of-range values', () => {
    const light = dev({ kind: 'light', name: 'Lamp', commands: ['on', 'off'] });
    expect(() => validateCommand(light, 'setLevel', 50)).toThrow(/doesn’t support/);
    const th = dev({ kind: 'thermostat', commands: ['setHeat', 'setRange'], meta: { minSetpoint: 9, maxSetpoint: 32 } });
    expect(() => validateCommand(th, 'setHeat', 40)).toThrow(/outside/);
    expect(() => validateCommand(th, 'setRange', { heat: 21, cool: 22 })).toThrow(/1.5/);
    expect(validateCommand(th, 'setHeat', 21.04)).toBe(21);
  });
  it('limits guests', () => {
    expect(can('guest', 'control.basic')).toBe(true);
    expect(can('guest', 'control.access')).toBe(false);
    expect(can('guest', 'view.cameras')).toBe(false);
    expect(can('member', 'household.manage')).toBe(false);
    expect(can('owner', 'household.manage')).toBe(true);
  });
  it('describes changes for the activity log', () => {
    expect(describeChange('Front door', 'lock', 'unlocked', 'F')).toEqual({ category: 'access', title: 'Front door unlocked' });
    expect(describeChange('Hall', 'heatSetpoint', 21, 'F')).toEqual({ category: 'climate', title: 'Hall heat set to 70°F' });
    expect(describeChange('Hall', 'temperature', 21, 'F')).toBeNull();
  });
});

describe('credential encryption', () => {
  it('round-trips and rejects the wrong key', async () => {
    const key = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
    const other = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
    const secret = { refreshToken: randomToken() };
    const enc = await encryptJson(key, secret);
    expect(enc).not.toContain(secret.refreshToken);
    expect(await decryptJson(key, enc)).toEqual(secret);
    await expect(decryptJson(other, enc)).rejects.toThrow();
  });
});
