/**
 * A simulated household so Home OS can be tried without connecting real accounts.
 * Only offered when DEMO_MODE is "true", and every screen labels it as sample data.
 * Commands take effect after a short delay, so the app's confirmation flow behaves
 * the way it does with real devices.
 */
import type { CommandName, HistoryEvent, Integration, IntegrationContext, NormalizedDevice } from './types';
import { IntegrationError } from './types';

const APPLY_AFTER_MS = 1500;
const MIN = 60_000;

interface DemoDevice extends NormalizedDevice {}

function seed(now: number): Record<string, DemoDevice> {
  const t = (minsAgo: number) => now - minsAgo * MIN;
  const list: DemoDevice[] = [
    { externalId: 'living-lamp', name: 'Floor lamp', room: 'Living room', kind: 'light', online: true, state: { power: 'on', level: 60 }, reported: { power: t(42), level: t(42) }, commands: ['on', 'off', 'setLevel'], meta: {} },
    { externalId: 'kitchen-pendants', name: 'Pendants', room: 'Kitchen', kind: 'light', online: true, state: { power: 'on', level: 85 }, reported: { power: t(95), level: t(95) }, commands: ['on', 'off', 'setLevel'], meta: {} },
    { externalId: 'bedroom-lamp', name: 'Bedside lamp', room: 'Bedroom', kind: 'light', online: true, state: { power: 'off', level: 30 }, reported: { power: t(600), level: t(600) }, commands: ['on', 'off', 'setLevel'], meta: {} },
    { externalId: 'porch-light', name: 'Porch light', room: 'Outdoor', kind: 'switch', online: true, state: { power: 'off' }, reported: { power: t(380) }, commands: ['on', 'off'], meta: {} },
    { externalId: 'hall-light', name: 'Hallway light', room: 'Hallway', kind: 'light', online: false, state: { power: 'off', level: 50 }, reported: { power: t(1440 * 2), level: t(1440 * 2) }, commands: ['on', 'off', 'setLevel'], meta: {} },
    { externalId: 'office-plug', name: 'Desk plug', room: 'Office', kind: 'switch', online: true, state: { power: 'on' }, reported: { power: t(220) }, commands: ['on', 'off'], meta: {} },
    { externalId: 'front-lock', name: 'Front door', room: 'Entry', kind: 'lock', online: true, state: { lock: 'locked', battery: 78 }, reported: { lock: t(180), battery: t(60) }, commands: ['lock', 'unlock'], meta: {} },
    { externalId: 'back-lock', name: 'Back door', room: 'Kitchen', kind: 'lock', online: true, state: { lock: 'unlocked', battery: 64 }, reported: { lock: t(26), battery: t(60) }, commands: ['lock', 'unlock'], meta: {} },
    { externalId: 'garage', name: 'Garage door', room: 'Garage', kind: 'garage', online: true, state: { door: 'closed' }, reported: { door: t(510) }, commands: ['open', 'close'], meta: {} },
    { externalId: 'thermostat', name: 'Thermostat', room: 'Hallway', kind: 'thermostat', online: true, state: { temperature: 19.8, humidity: 41, mode: 'heat', hvac: 'heating', heatSetpoint: 21, coolSetpoint: 25 }, reported: { temperature: t(3), humidity: t(3), mode: t(800), hvac: t(12), heatSetpoint: t(800), coolSetpoint: t(800) }, commands: ['setMode', 'setHeat', 'setCool', 'setRange'], meta: { modes: ['heat', 'cool', 'auto', 'off'], minSetpoint: 9, maxSetpoint: 32 } },
    { externalId: 'bedroom-window', name: 'Bedroom window', room: 'Bedroom', kind: 'contact', online: true, state: { contact: 'open', battery: 90 }, reported: { contact: t(48), battery: t(120) }, commands: [], meta: {} },
    { externalId: 'front-contact', name: 'Front door sensor', room: 'Entry', kind: 'contact', online: true, state: { contact: 'closed', battery: 88 }, reported: { contact: t(181), battery: t(120) }, commands: [], meta: {} },
    { externalId: 'entry-motion', name: 'Entry motion', room: 'Entry', kind: 'motion', online: true, state: { motion: 'inactive', temperature: 20.4, battery: 70 }, reported: { motion: t(17), temperature: t(10), battery: t(120) }, commands: [], meta: {} },
    { externalId: 'laundry-leak', name: 'Laundry leak sensor', room: 'Laundry', kind: 'leak', online: true, state: { water: 'dry', battery: 12 }, reported: { water: t(1440), battery: t(200) }, commands: [], meta: {} },
    { externalId: 'kitchen-smoke', name: 'Smoke & CO alarm', room: 'Kitchen', kind: 'smoke', online: true, state: { smoke: 'clear', co: 'clear', battery: 95 }, reported: { smoke: t(1440 * 3), co: t(1440 * 3), battery: t(300) }, commands: [], meta: {} },
    { externalId: 'nursery-sensor', name: 'Nursery climate', room: 'Nursery', kind: 'sensor', online: true, state: { temperature: 21.6, humidity: 46, battery: 82 }, reported: { temperature: t(5), humidity: t(5), battery: t(300) }, commands: [], meta: {} },
    { externalId: 'doorbell', name: 'Front doorbell', room: 'Entry', kind: 'doorbell', online: null, state: {}, reported: {}, commands: [], meta: { notes: ['Live view is not available with sample data.'] } },
    { externalId: 'backyard-cam', name: 'Backyard camera', room: 'Outdoor', kind: 'camera', online: null, state: {}, reported: {}, commands: [], meta: { notes: ['Live view is not available with sample data.'] } },
  ];
  return Object.fromEntries(list.map((d) => [d.externalId, d]));
}

function applyDue(ctx: IntegrationContext, now: number): boolean {
  const queue: any[] = ctx.state.queue || [];
  const due = queue.filter((q) => q.at <= now);
  if (!due.length) return false;
  for (const q of due) {
    const d: DemoDevice = ctx.state.devices[q.id];
    if (!d) continue;
    for (const [field, value] of Object.entries(q.changes)) {
      (d.state as any)[field] = value;
      (d.reported as any)[field] = q.at;
    }
  }
  ctx.state.queue = queue.filter((q) => q.at > now);
  return true;
}

/** Slow, plausible drift so the climate readings move between visits. */
function drift(ctx: IntegrationContext, now: number): boolean {
  const last = ctx.state.driftAt || 0;
  if (now - last < 5 * MIN) return false;
  ctx.state.driftAt = now;
  const th: DemoDevice = ctx.state.devices.thermostat;
  if (th?.state.temperature !== undefined) {
    const target = th.state.mode === 'heat' ? th.state.heatSetpoint! : th.state.mode === 'cool' ? th.state.coolSetpoint! : th.state.temperature;
    const step = Math.max(-0.2, Math.min(0.2, (target - th.state.temperature) / 4));
    th.state.temperature = Math.round((th.state.temperature + step) * 10) / 10;
    th.reported.temperature = now;
    const hvac = th.state.mode === 'heat' && th.state.temperature < th.state.heatSetpoint! - 0.2 ? 'heating'
      : th.state.mode === 'cool' && th.state.temperature > th.state.coolSetpoint! + 0.2 ? 'cooling' : th.state.mode === 'off' ? 'off' : 'idle';
    if (hvac !== th.state.hvac) { th.state.hvac = hvac; th.reported.hvac = now; }
  }
  return true;
}

async function load(ctx: IntegrationContext): Promise<void> {
  const now = Date.now();
  if (!ctx.state?.devices) {
    ctx.state = { devices: seed(now), queue: [], driftAt: now };
    await ctx.saveState(ctx.state);
    return;
  }
  const a = applyDue(ctx, now);
  const b = drift(ctx, now);
  if (a || b) await ctx.saveState(ctx.state);
}

export const demo: Integration = {
  id: 'demo',
  name: 'Sample home',
  summary: 'A simulated household for trying Home OS. Nothing here is a real device.',
  connection: 'builtin',
  notes: ['Sample data only. Turn off DEMO_MODE in production.'],
  pollIntervalMs: 4000,
  isAvailable: (env) => env.DEMO_MODE === 'true',

  async onConnected(ctx) {
    ctx.state = null;
    await load(ctx);
  },

  async listDevices(ctx) {
    await load(ctx);
    return Object.values(ctx.state.devices as Record<string, DemoDevice>).map((d) => structuredClone(d));
  },

  async readDevice(ctx, externalId) {
    await load(ctx);
    const d = ctx.state.devices[externalId];
    return d ? structuredClone(d) : null;
  },

  async execute(ctx, device, command: CommandName, value) {
    await load(ctx);
    const d: DemoDevice | undefined = ctx.state.devices[device.externalId];
    if (!d) throw new IntegrationError('That device is no longer in the sample home.', false, 404);
    if (d.online === false) throw new IntegrationError(`${d.name} is offline and did not respond.`, false, 504);
    const changes: Record<string, unknown> = {};
    switch (command) {
      case 'on': case 'off': changes.power = command; break;
      case 'setLevel': changes.level = Math.max(1, Math.min(100, Math.round(Number(value)))); changes.power = 'on'; break;
      case 'lock': changes.lock = 'locked'; break;
      case 'unlock': changes.lock = 'unlocked'; break;
      case 'open': changes.door = 'open'; break;
      case 'close': changes.door = 'closed'; break;
      case 'setMode': changes.mode = String(value); changes.hvac = value === 'off' ? 'off' : 'idle'; break;
      case 'setHeat': changes.heatSetpoint = Math.round(Number(value) * 2) / 2; break;
      case 'setCool': changes.coolSetpoint = Math.round(Number(value) * 2) / 2; break;
      case 'setRange': changes.heatSetpoint = Math.round(Number((value as any).heat) * 2) / 2; changes.coolSetpoint = Math.round(Number((value as any).cool) * 2) / 2; break;
      default: throw new IntegrationError('The sample home does not support that.', false, 400);
    }
    ctx.state.queue = [...(ctx.state.queue || []), { id: d.externalId, at: Date.now() + APPLY_AFTER_MS, changes }];
    await ctx.saveState(ctx.state);
  },

  sampleHistory(now) {
    const ev: HistoryEvent[] = [];
    const day = 1440 * MIN;
    const at = (daysAgo: number, h: number, m: number) => {
      const d = new Date(now - daysAgo * day);
      d.setHours(h, m, 0, 0);
      return d.getTime();
    };
    for (let i = 9; i >= 1; i--) {
      ev.push({ externalId: 'front-lock', ts: at(i, 7, 40 + (i % 3) * 5), category: 'access', field: 'lock', value: 'unlocked', title: 'Front door unlocked' });
      ev.push({ externalId: 'front-lock', ts: at(i, 7, 52 + (i % 3) * 3), category: 'access', field: 'lock', value: 'locked', title: 'Front door locked' });
      ev.push({ externalId: 'garage', ts: at(i, 8, 5), category: 'access', field: 'door', value: 'open', title: 'Garage door opened' });
      ev.push({ externalId: 'garage', ts: at(i, 8, 7), category: 'access', field: 'door', value: 'closed', title: 'Garage door closed' });
      ev.push({ externalId: 'doorbell', ts: at(i, 13, 10 + i), category: 'camera', title: i % 2 ? 'Person at Front doorbell' : 'Motion at Front doorbell' });
      ev.push({ externalId: 'garage', ts: at(i, 18, 20 + i), category: 'access', field: 'door', value: 'open', title: 'Garage door opened' });
      ev.push({ externalId: 'garage', ts: at(i, 18, 23 + i), category: 'access', field: 'door', value: 'closed', title: 'Garage door closed' });
      ev.push({ externalId: 'thermostat', ts: at(i, 22, 30), category: 'climate', field: 'heatSetpoint', value: '19', title: 'Heat set to 19 °C' });
      ev.push({ externalId: 'living-lamp', ts: at(i, 23, 5), category: 'device', field: 'power', value: 'off', title: 'Floor lamp turned off' });
    }
    ev.push({ externalId: 'hall-light', ts: now - 2 * day, category: 'device', title: 'Hallway light went offline' });
    ev.push({ externalId: 'back-lock', ts: now - 26 * MIN, category: 'access', field: 'lock', value: 'unlocked', title: 'Back door unlocked' });
    ev.push({ externalId: 'bedroom-window', ts: now - 48 * MIN, category: 'device', field: 'contact', value: 'open', title: 'Bedroom window opened' });
    ev.push({ externalId: 'doorbell', ts: now - 95 * MIN, category: 'camera', title: 'Doorbell pressed' });
    return ev;
  },
};
