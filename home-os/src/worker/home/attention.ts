/**
 * The exception engine: what in the home needs a person's attention right now. Everything it
 * reports comes from a value a service actually returned, with the time Home OS last checked.
 * When a duration is not known, it does not guess one.
 */
import type { DeviceRecord } from './store';

export type Severity = 'critical' | 'warning' | 'info';

export interface AttentionItem {
  key: string;
  severity: Severity;
  title: string;
  detail: string;
  deviceId?: string;
  integration?: string;
  since?: number | null;
  checkedAt?: number | null;
  action?: { kind: 'command'; command: string; label: string } | { kind: 'reconnect'; integration: string; label: string } | { kind: 'open'; target: string; label: string };
  snoozable: boolean;
}

export interface AttentionInput {
  now: number;
  timezone: string;
  devices: DeviceRecord[];
  integrations: { id: string; name: string; status: string; lastSyncAt: number | null; lastError: string | null; pollIntervalMs: number }[];
  unconfirmed: { id: string; deviceId: string; command: string; resolvedAt: number }[];
  lastChange: Record<string, number>; // `${deviceId}:${field}:${value}` -> time Home OS recorded it
  snoozes: Record<string, number>;
}

const MIN = 60_000;
const COMMAND_WORDS: Record<string, string> = { lock: 'lock', unlock: 'unlock', open: 'open', close: 'close', on: 'turn on', off: 'turn off', setLevel: 'dim', setMode: 'change mode', setHeat: 'change heat', setCool: 'change cool', setRange: 'change temperature' };

export function localHour(ts: number, timezone: string): number {
  try {
    return Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: timezone }).format(ts));
  } catch {
    return new Date(ts).getUTCHours();
  }
}

export const isNight = (ts: number, tz: string) => { const h = localHour(ts, tz); return h >= 22 || h < 6; };

export function duration(ms: number): string {
  const m = Math.round(ms / MIN);
  if (m < 1) return 'less than a minute';
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 && h < 6 ? `${h} h ${m % 60} min` : `${h} h`;
  const d = Math.floor(h / 24);
  return `${d} day${d === 1 ? '' : 's'}`;
}

/**
 * When a value took effect, from the most recent evidence: the service's report time or the time
 * Home OS saw it change. Taking the later one never overstates how long something has lasted.
 */
function since(d: DeviceRecord, field: keyof DeviceRecord['state'], value: string, lastChange: AttentionInput['lastChange']): number | null {
  const a = d.reported[field];
  const b = lastChange[`${d.id}:${field}:${value}`];
  if (a === undefined && b === undefined) return null;
  return Math.max(a ?? 0, b ?? 0);
}

export function computeAttention(input: AttentionInput): AttentionItem[] {
  const { now, devices, timezone } = input;
  const night = isNight(now, timezone);
  const items: AttentionItem[] = [];
  const add = (i: Omit<AttentionItem, 'snoozable'> & { snoozable?: boolean }) => items.push({ snoozable: i.severity !== 'critical', ...i });
  const climateActive = devices.find((d) => d.kind === 'thermostat' && d.online !== false && (d.state.hvac === 'heating' || d.state.hvac === 'cooling'));

  for (const d of devices) {
    const where = d.room ? ` · ${d.room}` : '';
    const offline = d.online === false;
    const base = { deviceId: d.id, integration: d.integration, checkedAt: d.checkedAt };

    // Hazards are shown even when the device is offline, as the last value it reported.
    if (d.state.water === 'wet') add({ ...base, key: `${d.id}:water`, severity: 'critical', title: `Water detected`, detail: `${d.name}${where}${offline ? ' · last reported before it went offline' : ''}`, since: since(d, 'water', 'wet', input.lastChange) });
    if (d.state.smoke === 'detected') add({ ...base, key: `${d.id}:smoke`, severity: 'critical', title: 'Smoke detected', detail: `${d.name}${where}`, since: since(d, 'smoke', 'detected', input.lastChange) });
    if (d.state.co === 'detected') add({ ...base, key: `${d.id}:co`, severity: 'critical', title: 'Carbon monoxide detected', detail: `${d.name}${where}`, since: since(d, 'co', 'detected', input.lastChange) });
    if (d.state.lock === 'jammed') add({ ...base, key: `${d.id}:jammed`, severity: 'critical', title: `${d.name} lock is jammed`, detail: `The lock reported a jam${where}. Check the door.`, since: since(d, 'lock', 'jammed', input.lastChange) });

    if (offline) {
      add({ ...base, key: `${d.id}:offline`, severity: 'warning', title: `${d.name} is offline`, detail: `Its last known state may be out of date${where}.`, since: null });
      continue;
    }

    if (d.state.lock === 'unlocked') {
      const s = since(d, 'lock', 'unlocked', input.lastChange);
      const long = s !== null && now - s > 10 * MIN;
      if (long || night) {
        add({
          ...base, key: `${d.id}:unlocked`, severity: 'warning',
          title: s !== null ? `${d.name} unlocked for ${duration(now - s)}` : `${d.name} is unlocked`,
          detail: night ? `It’s night${where}.` : `Unlocked${where}.`, since: s,
          action: d.commands.includes('lock') ? { kind: 'command', command: 'lock', label: 'Lock' } : undefined,
        });
      }
    }
    if (d.state.door === 'open' && d.kind === 'garage') {
      const s = since(d, 'door', 'open', input.lastChange);
      if ((s !== null && now - s > 10 * MIN) || night) {
        add({
          ...base, key: `${d.id}:open`, severity: 'warning',
          title: s !== null ? `${d.name} open for ${duration(now - s)}` : `${d.name} is open`,
          detail: night ? `It’s night${where}.` : `Open${where}.`, since: s,
          action: d.commands.includes('close') ? { kind: 'command', command: 'close', label: 'Close' } : undefined,
        });
      }
    }
    if (d.state.contact === 'open' && climateActive) {
      const s = since(d, 'contact', 'open', input.lastChange);
      if (s === null || now - s > 5 * MIN) {
        add({ ...base, key: `${d.id}:open-climate`, severity: 'warning', title: `${d.name} is open while ${climateActive.state.hvac}`, detail: s !== null ? `Open for ${duration(now - s)}${where}.` : `Open${where}.`, since: s, action: { kind: 'open', target: '/climate', label: 'Climate' } });
      }
    }
    if (typeof d.state.battery === 'number' && d.state.battery <= 15) {
      add({ ...base, key: `${d.id}:battery`, severity: 'warning', title: `${d.name} battery at ${d.state.battery}%`, detail: `Replace the battery soon${where}.`, since: null });
    }
  }

  for (const i of input.integrations) {
    if (i.status === 'error') {
      add({ key: `integration:${i.id}`, integration: i.id, severity: 'warning', title: `${i.name} needs to be reconnected`, detail: i.lastError || 'Home OS can’t reach your devices on this service.', since: null, checkedAt: i.lastSyncAt, action: { kind: 'reconnect', integration: i.id, label: 'Reconnect' }, snoozable: false });
    } else if (i.status === 'connected' && i.lastSyncAt && now - i.lastSyncAt > Math.max(30 * MIN, i.pollIntervalMs * 4) && Number.isFinite(i.pollIntervalMs)) {
      add({ key: `stale:${i.id}`, integration: i.id, severity: 'info', title: `${i.name} hasn’t updated for ${duration(now - i.lastSyncAt)}`, detail: i.lastError || 'Values from this service may be out of date.', since: i.lastSyncAt, checkedAt: i.lastSyncAt });
    }
  }

  for (const u of input.unconfirmed) {
    const d = devices.find((x) => x.id === u.deviceId);
    if (!d || now - u.resolvedAt > 60 * MIN) continue;
    add({ key: `unconfirmed:${u.id}`, deviceId: d.id, severity: 'warning', title: `${d.name} didn’t confirm`, detail: `Home OS sent “${COMMAND_WORDS[u.command] || u.command}”, but the device hasn’t reported the change.`, since: u.resolvedAt, checkedAt: d.checkedAt });
  }

  const rank: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };
  return items
    .filter((i) => !i.snoozable || !(input.snoozes[i.key] > now))
    .sort((a, b) => rank[a.severity] - rank[b.severity] || (a.since ?? now) - (b.since ?? now));
}

/** A short summary for the calm state, counting only values that were actually reported. */
export function summarize(devices: DeviceRecord[]) {
  const live = devices.filter((d) => d.online !== false);
  const count = (pred: (d: DeviceRecord) => boolean) => live.filter(pred).length;
  return {
    locks: { total: devices.filter((d) => d.kind === 'lock').length, locked: count((d) => d.state.lock === 'locked'), reporting: count((d) => d.kind === 'lock' && d.state.lock !== undefined) },
    garages: { total: devices.filter((d) => d.kind === 'garage').length, closed: count((d) => d.kind === 'garage' && d.state.door === 'closed') },
    openings: { total: devices.filter((d) => d.kind === 'contact').length, closed: count((d) => d.kind === 'contact' && d.state.contact === 'closed') },
    hazards: { total: devices.filter((d) => ['leak', 'smoke', 'co'].includes(d.kind)).length, clear: count((d) => ['leak', 'smoke', 'co'].includes(d.kind) && d.state.water !== 'wet' && d.state.smoke !== 'detected' && d.state.co !== 'detected' && (d.state.water !== undefined || d.state.smoke !== undefined || d.state.co !== undefined)) },
    lightsOn: count((d) => d.kind === 'light' && d.state.power === 'on'),
    online: { total: devices.filter((d) => d.online !== null).length, online: devices.filter((d) => d.online === true).length },
    oldestCheck: devices.length ? Math.min(...devices.map((d) => d.checkedAt)) : null,
  };
}
