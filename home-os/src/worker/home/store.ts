/** Reading and writing the household's facts: household settings, devices and the activity log. */
import type { Env, Household } from '../env';
import { newId } from '../crypto';
import type { DeviceState, NormalizedDevice } from '../integrations/types';

export async function getHousehold(env: Env): Promise<Household | null> {
  return env.DB.prepare('SELECT name, temp_unit, timezone, require_passkey_for_access FROM household WHERE id = 1').first<Household>();
}

export type EventCategory = 'access' | 'alert' | 'camera' | 'climate' | 'device' | 'command' | 'routine' | 'system';

export interface NewEvent {
  ts?: number;
  category: EventCategory;
  deviceId?: string | null;
  field?: string | null;
  value?: string | null;
  title: string;
  detail?: string | null;
  userId?: string | null;
  source: string;
}

export function eventStatement(env: Env, e: NewEvent) {
  return env.DB.prepare('INSERT INTO events (id, ts, category, device_id, field, value, title, detail, user_id, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(newId(), e.ts ?? Date.now(), e.category, e.deviceId ?? null, e.field ?? null, e.value ?? null, e.title.slice(0, 200), e.detail?.slice(0, 500) ?? null, e.userId ?? null, e.source);
}

export async function logEvent(env: Env, e: NewEvent): Promise<void> {
  await eventStatement(env, e).run();
}

export interface DeviceRecord extends NormalizedDevice {
  id: string;
  integration: string;
  checkedAt: number;
  hidden: boolean;
}

export function rowToDevice(r: any): DeviceRecord {
  return {
    id: r.id,
    integration: r.integration,
    externalId: r.id.slice(r.integration.length + 1),
    name: r.name,
    room: r.room,
    kind: r.kind,
    online: r.online === null ? null : r.online === 1,
    state: JSON.parse(r.state) as DeviceState,
    reported: JSON.parse(r.reported),
    commands: JSON.parse(r.commands),
    meta: r.meta ? JSON.parse(r.meta) : {},
    checkedAt: r.checked_at,
    hidden: r.hidden === 1,
  };
}

export async function listDevices(env: Env, opts: { includeHidden?: boolean; integration?: string } = {}): Promise<DeviceRecord[]> {
  let sql = 'SELECT * FROM devices WHERE removed = 0';
  const binds: unknown[] = [];
  if (!opts.includeHidden) sql += ' AND hidden = 0';
  if (opts.integration) { sql += ' AND integration = ?'; binds.push(opts.integration); }
  const { results } = await env.DB.prepare(sql + ' ORDER BY room, name').bind(...binds).all<any>();
  return results.map(rowToDevice);
}

export async function getDevice(env: Env, id: string): Promise<DeviceRecord | null> {
  const r = await env.DB.prepare('SELECT * FROM devices WHERE id = ? AND removed = 0').bind(id).first<any>();
  return r ? rowToDevice(r) : null;
}

export function deviceUpsert(env: Env, integration: string, d: NormalizedDevice, checkedAt: number) {
  return env.DB.prepare(`INSERT INTO devices (id, integration, name, room, kind, online, state, reported, commands, meta, checked_at, removed)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
    ON CONFLICT(id) DO UPDATE SET name = excluded.name, room = excluded.room, kind = excluded.kind, online = excluded.online, state = excluded.state,
      reported = excluded.reported, commands = excluded.commands, meta = excluded.meta, checked_at = excluded.checked_at, removed = 0`)
    .bind(`${integration}:${d.externalId}`, integration, d.name, d.room ?? null, d.kind, d.online === null ? null : d.online ? 1 : 0,
      JSON.stringify(d.state), JSON.stringify(d.reported), JSON.stringify(d.commands), JSON.stringify(d.meta), checkedAt);
}

export function formatTemp(c: number, unit: 'F' | 'C'): string {
  return unit === 'F' ? `${Math.round((c * 9) / 5 + 32)}°F` : `${Math.round(c * 2) / 2}°C`;
}
