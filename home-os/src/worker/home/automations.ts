/**
 * Routines: a trigger and a list of device commands. Routines run in Home OS's own cloud
 * worker, so they work without anyone's phone. They may lock doors and close the garage,
 * but never unlock or open them: those always need a person.
 */
import type { Env, User } from '../env';
import { newId } from '../crypto';
import { HttpError, str } from '../http';
import { SENSITIVE_COMMANDS } from '../auth/permissions';
import type { CommandName, DeviceState } from '../integrations/types';
import { eventStatement, getDevice, getHousehold } from './store';
import { sendCommand, validateCommand, type FieldChange } from './devices';
import { localParts } from './activity';

export type Trigger =
  | { type: 'manual' }
  | { type: 'time'; at: string; days: number[] }
  | { type: 'device'; deviceId: string; field: keyof DeviceState; value: string };

export interface Action { deviceId: string; command: CommandName; value?: unknown }

export interface Routine {
  id: string;
  name: string;
  enabled: boolean;
  pinned: boolean;
  trigger: Trigger;
  actions: Action[];
  createdAt: number;
  lastRunAt: number | null;
  lastResult: any;
}

const TRIGGER_FIELDS: (keyof DeviceState)[] = ['lock', 'door', 'contact', 'motion', 'water', 'smoke', 'co', 'power'];

function toRoutine(r: any): Routine {
  return { id: r.id, name: r.name, enabled: r.enabled === 1, pinned: r.pinned === 1, trigger: JSON.parse(r.trigger), actions: JSON.parse(r.actions), createdAt: r.created_at, lastRunAt: r.last_run_at, lastResult: r.last_result ? JSON.parse(r.last_result) : null };
}

export async function listRoutines(env: Env): Promise<Routine[]> {
  const { results } = await env.DB.prepare('SELECT * FROM routines ORDER BY pinned DESC, name').all<any>();
  return results.map(toRoutine);
}

export async function getRoutine(env: Env, id: string): Promise<Routine | null> {
  const r = await env.DB.prepare('SELECT * FROM routines WHERE id = ?').bind(id).first<any>();
  return r ? toRoutine(r) : null;
}

/** Checks a routine against the devices as they are now; only commands each device supports are allowed. */
export async function validateRoutine(env: Env, body: any): Promise<Omit<Routine, 'id' | 'createdAt' | 'lastRunAt' | 'lastResult'>> {
  const name = str(body?.name, 'Name', 60);
  const t = body?.trigger || {};
  let trigger: Trigger;
  if (t.type === 'manual') trigger = { type: 'manual' };
  else if (t.type === 'time') {
    if (typeof t.at !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(t.at)) throw new HttpError(400, 'Choose a time for this routine.', 'invalid');
    const days = Array.isArray(t.days) ? [...new Set(t.days.map(Number).filter((d: number) => Number.isInteger(d) && d >= 0 && d <= 6))] as number[] : [];
    if (!days.length) throw new HttpError(400, 'Choose at least one day.', 'invalid');
    trigger = { type: 'time', at: t.at, days: days.sort() };
  } else if (t.type === 'device') {
    const d = await getDevice(env, String(t.deviceId || ''));
    if (!d) throw new HttpError(400, 'Choose a device for the trigger.', 'invalid');
    if (!TRIGGER_FIELDS.includes(t.field) || d.state[t.field as keyof DeviceState] === undefined) throw new HttpError(400, `${d.name} doesn’t report that.`, 'invalid');
    trigger = { type: 'device', deviceId: d.id, field: t.field, value: String(t.value) };
  } else throw new HttpError(400, 'Choose when this routine runs.', 'invalid');

  if (!Array.isArray(body?.actions) || !body.actions.length) throw new HttpError(400, 'Add at least one action.', 'invalid');
  if (body.actions.length > 20) throw new HttpError(400, 'A routine can have up to 20 actions.', 'invalid');
  const actions: Action[] = [];
  for (const a of body.actions) {
    const d = await getDevice(env, String(a?.deviceId || ''));
    if (!d) throw new HttpError(400, 'One of the devices in this routine is no longer available.', 'invalid');
    if (SENSITIVE_COMMANDS.has(a.command)) throw new HttpError(400, 'Routines can’t unlock doors or open the garage. Those always need a person.', 'invalid');
    const value = validateCommand(d, a.command, a.value);
    actions.push({ deviceId: d.id, command: a.command, ...(value === undefined ? {} : { value }) });
  }
  return { name, enabled: body.enabled !== false, pinned: !!body.pinned, trigger, actions };
}

export async function saveRoutine(env: Env, user: User, body: any, id?: string): Promise<Routine> {
  const r = await validateRoutine(env, body);
  if (id) {
    const res = await env.DB.prepare('UPDATE routines SET name = ?, enabled = ?, pinned = ?, trigger = ?, actions = ? WHERE id = ?')
      .bind(r.name, r.enabled ? 1 : 0, r.pinned ? 1 : 0, JSON.stringify(r.trigger), JSON.stringify(r.actions), id).run();
    if (!res.meta.changes) throw new HttpError(404, 'That routine no longer exists.', 'not_found');
  } else {
    id = newId();
    await env.DB.prepare('INSERT INTO routines (id, name, enabled, pinned, trigger, actions, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, r.name, r.enabled ? 1 : 0, r.pinned ? 1 : 0, JSON.stringify(r.trigger), JSON.stringify(r.actions), user.id, Date.now()).run();
  }
  return (await getRoutine(env, id))!;
}

/** Runs each action; failures are recorded per action and do not stop the rest. */
export async function runRoutine(env: Env, routine: Routine, by: User | null, reason: string) {
  const results: { deviceId: string; command: string; ok: boolean; pendingId?: string; error?: string }[] = [];
  for (const a of routine.actions) {
    try {
      const p = await sendCommand(env, { user: by, source: `Routine “${routine.name}”`, deviceId: a.deviceId, command: a.command, value: a.value });
      results.push({ deviceId: a.deviceId, command: a.command, ok: true, pendingId: p.id });
    } catch (err) {
      results.push({ deviceId: a.deviceId, command: a.command, ok: false, error: err instanceof Error ? err.message : 'Failed' });
    }
  }
  const failed = results.filter((r) => !r.ok).length;
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('UPDATE routines SET last_run_at = ?, last_result = ? WHERE id = ?').bind(now, JSON.stringify({ reason, results }), routine.id),
    eventStatement(env, {
      category: 'routine', title: `${routine.name} ran`, userId: by?.id,
      detail: `${reason}. ${failed ? `${failed} of ${results.length} actions failed.` : `${results.length} action${results.length === 1 ? '' : 's'} sent; each is confirmed when the device reports back.`}`,
      source: by ? by.name : 'Home OS',
    }),
  ]);
  return results;
}

/** Called every minute: runs time routines due in this local minute, once. */
export async function runScheduled(env: Env, now = Date.now()) {
  const household = await getHousehold(env);
  if (!household) return;
  const local = localParts(now, household.timezone);
  const at = `${String(Math.floor(local.minutes / 60)).padStart(2, '0')}:${String(local.minutes % 60).padStart(2, '0')}`;
  for (const r of await listRoutines(env)) {
    if (!r.enabled || r.trigger.type !== 'time') continue;
    if (r.trigger.at !== at || !r.trigger.days.includes(local.weekday)) continue;
    if (r.lastRunAt && now - r.lastRunAt < 90_000) continue;
    await runRoutine(env, r, null, `Scheduled for ${at}`);
  }
}

/** Runs routines whose device trigger matches one of the changes just recorded. */
export async function runForChanges(env: Env, changes: FieldChange[]) {
  if (!changes.length) return;
  const routines = (await listRoutines(env)).filter((r) => r.enabled && r.trigger.type === 'device');
  for (const r of routines) {
    const t = r.trigger as Extract<Trigger, { type: 'device' }>;
    const hit = changes.find((c) => c.deviceId === t.deviceId && c.field === t.field && String(c.value) === t.value);
    if (!hit) continue;
    if (r.lastRunAt && Date.now() - r.lastRunAt < 60_000) continue;
    const d = await getDevice(env, t.deviceId);
    await runRoutine(env, r, null, `${d?.name || 'A device'} changed`);
  }
}
