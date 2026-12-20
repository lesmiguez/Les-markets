/**
 * Keeps the stored devices in step with each service, records what changed, and confirms that
 * commands actually took effect by reading the device back. A command is never shown as done
 * until the service reports the new state.
 */
import type { Env, Household, User } from '../env';
import { newId } from '../crypto';
import { HttpError } from '../http';
import type { CommandName, DeviceState, Integration, NormalizedDevice } from '../integrations/types';
import { IntegrationError, expectationFor, matchesExpectation } from '../integrations/types';
import { buildContext, connectedIntegrations, getIntegration, MONTHLY_QUOTA, usageThisMonth, type IntegrationRow } from '../integrations/registry';
import { deviceUpsert, eventStatement, formatTemp, getDevice, getHousehold, listDevices, type DeviceRecord, type NewEvent } from './store';

export interface FieldChange { deviceId: string; field: keyof DeviceState; value: unknown; ts: number }

const MODE_LABEL: Record<string, string> = { heat: 'Heat', cool: 'Cool', auto: 'Auto', off: 'Off', eco: 'Eco' };

/** The activity entry for one changed value, or null for values too noisy to log. */
export function describeChange(name: string, field: keyof DeviceState, value: any, unit: 'F' | 'C'): Pick<NewEvent, 'category' | 'title'> | null {
  switch (field) {
    case 'power': return { category: 'device', title: `${name} turned ${value}` };
    case 'lock':
      if (value === 'locked') return { category: 'access', title: `${name} locked` };
      if (value === 'unlocked') return { category: 'access', title: `${name} unlocked` };
      if (value === 'jammed') return { category: 'alert', title: `${name} lock is jammed` };
      return null;
    case 'door':
      if (value === 'open') return { category: 'access', title: `${name} opened` };
      if (value === 'closed') return { category: 'access', title: `${name} closed` };
      return null;
    case 'contact': return { category: 'device', title: `${name} ${value === 'open' ? 'opened' : 'closed'}` };
    case 'water': return value === 'wet' ? { category: 'alert', title: `Water detected by ${name}` } : { category: 'device', title: `${name} is dry again` };
    case 'smoke': return value === 'detected' ? { category: 'alert', title: `Smoke detected by ${name}` } : value === 'clear' ? { category: 'device', title: `${name}: smoke cleared` } : null;
    case 'co': return value === 'detected' ? { category: 'alert', title: `Carbon monoxide detected by ${name}` } : value === 'clear' ? { category: 'device', title: `${name}: carbon monoxide cleared` } : null;
    case 'mode': return { category: 'climate', title: `${name} set to ${MODE_LABEL[value] || value}` };
    case 'heatSetpoint': return { category: 'climate', title: `${name} heat set to ${formatTemp(value, unit)}` };
    case 'coolSetpoint': return { category: 'climate', title: `${name} cool set to ${formatTemp(value, unit)}` };
    case 'eco': return { category: 'climate', title: `${name} Eco mode ${value ? 'on' : 'off'}` };
    default: return null;
  }
}

const LOGGED: (keyof DeviceState)[] = ['power', 'lock', 'door', 'contact', 'water', 'smoke', 'co', 'mode', 'heatSetpoint', 'coolSetpoint', 'eco'];

/**
 * Stores fresh readings for one integration, logs what changed, settles pending commands, and
 * returns the changes. `complete` means the list is every device the service has, so missing
 * ones are marked removed.
 */
export async function applyDevices(env: Env, integration: Integration, fresh: NormalizedDevice[], complete: boolean, household: Household | null): Promise<FieldChange[]> {
  const now = Date.now();
  const unit = household?.temp_unit ?? 'F';
  const existing = new Map((await listDevices(env, { includeHidden: true, integration: integration.id })).map((d) => [d.id, d]));
  const { results: pendingRows } = await env.DB.prepare("SELECT p.*, u.name AS user_name FROM pending_commands p LEFT JOIN users u ON u.id = p.user_id WHERE p.status = 'pending'").all<any>();
  const stmts: D1PreparedStatement[] = [];
  const changes: FieldChange[] = [];

  for (const d of fresh) {
    const id = `${integration.id}:${d.externalId}`;
    const old = existing.get(id);
    stmts.push(deviceUpsert(env, integration.id, d, now));
    const pending = pendingRows.filter((p) => p.device_id === id);

    if (old) {
      for (const field of Object.keys(d.state) as (keyof DeviceState)[]) {
        const before = old.state[field];
        const after = d.state[field];
        if (before === undefined || after === undefined || before === after) continue;
        const ts = d.reported[field] && d.reported[field]! > old.checkedAt - 60_000 ? d.reported[field]! : now;
        changes.push({ deviceId: id, field, value: after, ts });
        if (!LOGGED.includes(field)) continue;
        const desc = describeChange(d.name, field, after, unit);
        if (!desc) continue;
        const by = pending.find((p) => JSON.parse(p.expect).field === field);
        stmts.push(eventStatement(env, {
          ts, ...desc, deviceId: id, field, value: String(after),
          userId: by?.user_id ?? null,
          detail: by ? `Requested by ${by.source || by.user_name || 'Home OS'} · confirmed by ${integration.name}` : null,
          source: integration.name,
        }));
      }
      if (old.online !== null && d.online !== null && old.online !== d.online) {
        stmts.push(eventStatement(env, { ts: now, category: 'device', deviceId: id, field: 'online', value: String(d.online), title: d.online ? `${d.name} is back online` : `${d.name} went offline`, source: integration.name }));
      }
    }

    for (const p of pending) {
      if (matchesExpectation(d.state, JSON.parse(p.expect))) {
        stmts.push(env.DB.prepare("UPDATE pending_commands SET status = 'confirmed', resolved_at = ? WHERE id = ? AND status = 'pending'").bind(now, p.id));
      }
    }
  }

  if (complete) {
    const seen = new Set(fresh.map((d) => `${integration.id}:${d.externalId}`));
    for (const id of existing.keys()) if (!seen.has(id)) stmts.push(env.DB.prepare('UPDATE devices SET removed = 1 WHERE id = ?').bind(id));
  }
  // D1 batches run as one transaction.
  for (let i = 0; i < stmts.length; i += 90) await env.DB.batch(stmts.slice(i, i + 90));
  return changes;
}

async function markIntegration(env: Env, row: IntegrationRow, integration: Integration, err: unknown) {
  const now = Date.now();
  if (err instanceof IntegrationError && err.reconnect) {
    if (row.status !== 'error') {
      await env.DB.batch([
        env.DB.prepare("UPDATE integrations SET status = 'error', last_error = ?, updated_at = ? WHERE id = ?").bind(err.message, now, row.id),
        eventStatement(env, { category: 'system', title: `${integration.name} needs to be reconnected`, detail: err.message, source: 'Home OS' }),
      ]);
    }
  } else {
    const message = err instanceof Error ? err.message : 'Unknown error';
    await env.DB.prepare('UPDATE integrations SET last_error = ?, updated_at = ? WHERE id = ?').bind(message.slice(0, 300), now, row.id).run();
  }
}

/** How often an integration may be read right now, slowing down as its monthly quota is used. */
export async function pollInterval(env: Env, integration: Integration): Promise<number> {
  const base = integration.pollIntervalMs;
  const quota = MONTHLY_QUOTA[integration.id];
  if (!quota || !Number.isFinite(base)) return base;
  const used = await usageThisMonth(env, integration.id);
  if (used >= quota * 0.98) return Infinity;
  const d = new Date();
  const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  const end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
  const elapsed = Math.max(0.02, (Date.now() - start) / (end - start));
  const pace = used / (quota * elapsed); // 1 = on track to use the whole quota
  return Math.min(10 * 60_000, base * Math.max(1, pace * pace * 1.5));
}

export interface SyncResult { integration: string; ok: boolean; changes: FieldChange[]; error?: string }

export async function syncIntegration(env: Env, integration: Integration, row: IntegrationRow, household: Household | null): Promise<SyncResult> {
  try {
    const ctx = await buildContext(env, row);
    const devices = await integration.listDevices(ctx);
    const changes = await applyDevices(env, integration, devices, true, household);
    await env.DB.prepare("UPDATE integrations SET status = 'connected', last_sync_at = ?, last_error = NULL WHERE id = ?").bind(Date.now(), row.id).run();
    if (row.status === 'error') await eventStatement(env, { category: 'system', title: `${integration.name} is connected again`, source: 'Home OS' }).run();
    return { integration: integration.id, ok: true, changes };
  } catch (err) {
    await markIntegration(env, row, integration, err);
    return { integration: integration.id, ok: false, changes: [], error: err instanceof Error ? err.message : String(err) };
  }
}

/** Syncs every connected integration that is due (or all of them with force). */
export async function syncDue(env: Env, opts: { force?: boolean; backgroundEveryMs?: number } = {}): Promise<SyncResult[]> {
  const household = await getHousehold(env);
  const out: SyncResult[] = [];
  for (const { integration, row } of await connectedIntegrations(env)) {
    const interval = opts.backgroundEveryMs ? Math.max(opts.backgroundEveryMs, await pollInterval(env, integration)) : await pollInterval(env, integration);
    if (!opts.force && row.last_sync_at && Date.now() - row.last_sync_at < interval - 500) continue;
    if (!Number.isFinite(interval) && !opts.force) continue;
    out.push(await syncIntegration(env, integration, row, household));
  }
  return out;
}

const DEADLINES: Partial<Record<CommandName, number>> = { open: 60_000, close: 60_000, lock: 45_000, unlock: 45_000, setMode: 45_000, setHeat: 45_000, setCool: 45_000, setRange: 45_000 };

export function validateCommand(device: DeviceRecord, command: CommandName, value: unknown): unknown {
  if (!device.commands.includes(command) || command === 'liveStream') throw new HttpError(400, `${device.name} doesn’t support that.`, 'unsupported');
  const min = device.meta.minSetpoint ?? 4;
  const max = device.meta.maxSetpoint ?? 37;
  const temp = (v: unknown) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < min || n > max) throw new HttpError(400, 'That temperature is outside what this thermostat accepts.', 'invalid');
    return Math.round(n * 10) / 10;
  };
  switch (command) {
    case 'setLevel': {
      const n = Number(value);
      if (!Number.isFinite(n) || n < 1 || n > 100) throw new HttpError(400, 'Brightness must be between 1 and 100.', 'invalid');
      return Math.round(n);
    }
    case 'setMode':
      if (!device.meta.modes?.includes(String(value))) throw new HttpError(400, 'That mode is not available on this thermostat.', 'invalid');
      return String(value);
    case 'setHeat': case 'setCool': return temp(value);
    case 'setRange': {
      const v = (value || {}) as any;
      const heat = temp(v.heat), cool = temp(v.cool);
      if (cool - heat < 1.5) throw new HttpError(400, 'Keep at least 1.5 °C (3 °F) between heat and cool.', 'invalid');
      return { heat, cool };
    }
    default: return undefined;
  }
}

export interface CommandRequest { user: User | null; source: string; deviceId: string; command: CommandName; value?: unknown }

/** Sends a command and records what Home OS expects to see, so it can be confirmed or flagged. */
export async function sendCommand(env: Env, req: CommandRequest): Promise<{ id: string; status: string; deadlineAt: number }> {
  const device = await getDevice(env, req.deviceId);
  if (!device) throw new HttpError(404, 'That device is no longer available.', 'not_found');
  const value = validateCommand(device, req.command, req.value);
  if (device.online === false) throw new HttpError(409, `${device.name} is offline, so it can’t receive commands right now.`, 'offline');
  const integration = getIntegration(device.integration);
  const row = await env.DB.prepare("SELECT * FROM integrations WHERE id = ? AND status != 'disconnected'").bind(device.integration).first<IntegrationRow>();
  if (!integration || !row) throw new HttpError(409, 'The service for this device is not connected.', 'not_connected');

  const expect = expectationFor(req.command, value);
  const now = Date.now();
  const id = newId();
  // Replace any earlier pending command for the same value on this device.
  await env.DB.prepare("UPDATE pending_commands SET status = 'failed', resolved_at = ?, error = 'Replaced by a newer command' WHERE device_id = ? AND status = 'pending'").bind(now, device.id).run();
  try {
    const ctx = await buildContext(env, row);
    await integration.execute(ctx, device, req.command, value);
  } catch (err) {
    await markIntegration(env, row, integration, err);
    await eventStatement(env, { category: 'command', deviceId: device.id, title: `${device.name}: command failed`, detail: err instanceof Error ? err.message : null, userId: req.user?.id, source: req.source }).run();
    if (err instanceof IntegrationError) throw new HttpError(err.status >= 400 && err.status < 600 ? err.status : 502, err.message, err.reconnect ? 'reconnect' : 'device_error');
    throw new HttpError(502, `${integration.name} did not accept the command.`, 'device_error');
  }
  const deadline = now + (DEADLINES[req.command] ?? 20_000);
  await env.DB.prepare("INSERT INTO pending_commands (id, device_id, user_id, source, command, value, expect, status, created_at, deadline_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)")
    .bind(id, device.id, req.user?.id ?? null, req.source, req.command, value === undefined ? null : JSON.stringify(value), JSON.stringify(expect), now, deadline).run();
  return { id, status: 'pending', deadlineAt: deadline };
}

/**
 * Reads back the devices with pending commands, then marks any command past its deadline as
 * not confirmed. Returns true when something was settled.
 */
export async function checkPending(env: Env): Promise<{ settled: boolean; remaining: number }> {
  const { results } = await env.DB.prepare("SELECT * FROM pending_commands WHERE status = 'pending'").all<any>();
  if (!results.length) return { settled: false, remaining: 0 };
  const household = await getHousehold(env);
  const byIntegration = new Map<string, Set<string>>();
  for (const p of results) {
    const integ = p.device_id.split(':')[0];
    if (!byIntegration.has(integ)) byIntegration.set(integ, new Set());
    byIntegration.get(integ)!.add(p.device_id.slice(integ.length + 1));
  }
  for (const [integId, ids] of byIntegration) {
    const integration = getIntegration(integId);
    const row = await env.DB.prepare('SELECT * FROM integrations WHERE id = ?').bind(integId).first<IntegrationRow>();
    if (!integration || !row) continue;
    try {
      const ctx = await buildContext(env, row);
      if (integration.readDevice) {
        const fresh = (await Promise.all([...ids].map((x) => integration.readDevice!(ctx, x)))).filter(Boolean) as NormalizedDevice[];
        await applyDevices(env, integration, fresh, false, household);
      } else {
        await applyDevices(env, integration, await integration.listDevices(ctx), true, household);
      }
    } catch (err) {
      await markIntegration(env, row, integration, err);
    }
  }
  const now = Date.now();
  const { results: overdue } = await env.DB.prepare("SELECT p.*, d.name AS device_name FROM pending_commands p LEFT JOIN devices d ON d.id = p.device_id WHERE p.status = 'pending' AND p.deadline_at < ?").bind(now).all<any>();
  const stmts: D1PreparedStatement[] = [];
  for (const p of overdue) {
    stmts.push(env.DB.prepare("UPDATE pending_commands SET status = 'unconfirmed', resolved_at = ? WHERE id = ?").bind(now, p.id));
    stmts.push(eventStatement(env, { category: 'command', deviceId: p.device_id, title: `${p.device_name || 'A device'} did not confirm “${p.command}”`, detail: 'The command was sent, but the device has not reported the change.', userId: p.user_id, source: 'Home OS' }));
  }
  if (stmts.length) await env.DB.batch(stmts);
  const left = await env.DB.prepare("SELECT COUNT(*) AS n FROM pending_commands WHERE status = 'pending'").first<any>();
  return { settled: (left?.n ?? 0) < results.length, remaining: left?.n ?? 0 };
}

export async function recentCommands(env: Env, since: number) {
  const { results } = await env.DB.prepare('SELECT id, device_id, command, value, status, created_at, deadline_at, resolved_at, error FROM pending_commands WHERE created_at > ? ORDER BY created_at DESC').bind(since).all<any>();
  return results.map((r) => ({ ...r, value: r.value ? JSON.parse(r.value) : null }));
}
