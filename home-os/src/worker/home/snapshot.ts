/** Everything the Home screen needs in one read: devices, what needs attention, and how fresh it is. */
import type { Env } from '../env';
import type { SessionContext } from '../auth/session';
import { can, permissionsFor } from '../auth/permissions';
import { INTEGRATIONS, integrationRows, MONTHLY_QUOTA, usageThisMonth } from '../integrations/registry';
import { computeAttention, summarize } from './attention';
import { getHousehold, listDevices } from './store';
import { listRoutines } from './automations';
import { pollInterval } from './devices';

export async function integrationSummaries(env: Env) {
  const rows = new Map((await integrationRows(env)).map((r) => [r.id, r]));
  const out = [];
  for (const i of INTEGRATIONS) {
    if (!i.isAvailable(env)) continue;
    const row = rows.get(i.id);
    const status = i.connection === 'link' ? 'link' : row?.status ?? 'disconnected';
    const quota = MONTHLY_QUOTA[i.id];
    out.push({
      id: i.id, name: i.name, summary: i.summary, notes: i.notes, connection: i.connection, linkUrl: i.linkUrl ?? null,
      status, lastSyncAt: row?.last_sync_at ?? null, lastError: row?.last_error ?? null,
      pollIntervalMs: Number.isFinite(i.pollIntervalMs) && status === 'connected' ? await pollInterval(env, i) : null,
      usage: quota && status !== 'disconnected' ? { calls: await usageThisMonth(env, i.id), quota } : null,
    });
  }
  return out;
}

export async function homeSnapshot(env: Env, s: SessionContext) {
  const now = Date.now();
  const role = s.user.role;
  const household = await getHousehold(env);
  let devices = await listDevices(env);
  if (!can(role, 'view.cameras')) devices = devices.filter((d) => d.kind !== 'camera' && d.kind !== 'doorbell');
  const integrations = await integrationSummaries(env);

  const [lastChangeRows, pendingRows, snoozeRows] = await Promise.all([
    env.DB.prepare('SELECT device_id, field, value, MAX(ts) AS t FROM events WHERE field IS NOT NULL AND ts > ? GROUP BY device_id, field, value').bind(now - 30 * 86_400_000).all<any>(),
    env.DB.prepare('SELECT id, device_id, command, value, status, created_at, deadline_at, resolved_at, error FROM pending_commands WHERE created_at > ? ORDER BY created_at DESC').bind(now - 60 * 60_000).all<any>(),
    env.DB.prepare('SELECT key, until_at FROM snoozes WHERE until_at > ?').bind(now).all<any>(),
  ]);
  const lastChange: Record<string, number> = {};
  for (const r of lastChangeRows.results) lastChange[`${r.device_id}:${r.field}:${r.value}`] = r.t;

  const attention = computeAttention({
    now,
    timezone: household?.timezone ?? 'UTC',
    devices,
    integrations: integrations.filter((i) => i.status === 'connected' || i.status === 'error').map((i) => ({ id: i.id, name: i.name, status: i.status, lastSyncAt: i.lastSyncAt, lastError: i.lastError, pollIntervalMs: i.pollIntervalMs ?? Infinity })),
    unconfirmed: pendingRows.results.filter((p) => p.status === 'unconfirmed').map((p) => ({ id: p.id, deviceId: p.device_id, command: p.command, resolvedAt: p.resolved_at })),
    lastChange,
    snoozes: Object.fromEntries(snoozeRows.results.map((r) => [r.key, r.until_at])),
  });

  // Only the latest command per device matters to the screen.
  const commands: Record<string, any> = {};
  for (const p of pendingRows.results) {
    if (commands[p.device_id]) continue;
    if (p.status !== 'pending' && now - (p.resolved_at ?? p.created_at) > 2 * 60_000) continue;
    commands[p.device_id] = { id: p.id, command: p.command, value: p.value ? JSON.parse(p.value) : null, status: p.status, createdAt: p.created_at, deadlineAt: p.deadline_at, resolvedAt: p.resolved_at, error: p.error };
  }

  const lastCam = can(role, 'view.cameras')
    ? await env.DB.prepare("SELECT e.ts, e.title, e.device_id, d.name FROM events e LEFT JOIN devices d ON d.id = e.device_id WHERE e.category = 'camera' ORDER BY e.ts DESC LIMIT 1").first<any>()
    : null;

  const scenes = can(role, 'control.basic') ? (await listRoutines(env)).filter((r) => r.pinned && r.enabled).map((r) => ({ id: r.id, name: r.name, actions: r.actions.length })) : [];

  return {
    serverTime: now,
    demo: integrations.some((i) => i.id === 'demo' && i.status === 'connected'),
    household,
    user: { id: s.user.id, name: s.user.name, role, permissions: permissionsFor(role) },
    devices: devices.map(({ hidden, ...d }) => d),
    commands,
    attention,
    summary: summarize(devices),
    integrations: integrations.map(({ id, name, status, lastSyncAt, connection, pollIntervalMs }) => ({ id, name, status, lastSyncAt, connection, pollIntervalMs })),
    scenes,
    lastCameraEvent: lastCam ? { ts: lastCam.ts, title: lastCam.title, deviceId: lastCam.device_id, deviceName: lastCam.name } : null,
  };
}
