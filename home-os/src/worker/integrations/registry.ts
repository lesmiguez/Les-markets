/** The list of integrations, and the context each one runs with. */
import type { Env } from '../env';
import { decryptJson, encryptJson } from '../crypto';
import type { Integration, IntegrationContext } from './types';
import { smartthings } from './smartthings';
import { nest } from './nest';
import { adt } from './adt';
import { demo } from './demo';

export const INTEGRATIONS: Integration[] = [smartthings, nest, demo, adt];

export function getIntegration(id: string): Integration | undefined {
  return INTEGRATIONS.find((i) => i.id === id);
}

export function monthKey(ts = Date.now()) {
  return new Date(ts).toISOString().slice(0, 7);
}

export interface IntegrationRow {
  id: string;
  status: 'connected' | 'error' | 'disconnected';
  credentials: string | null;
  state: string | null;
  last_sync_at: number | null;
  last_error: string | null;
  updated_at: number;
}

export async function integrationRows(env: Env): Promise<IntegrationRow[]> {
  const { results } = await env.DB.prepare('SELECT * FROM integrations').all<IntegrationRow>();
  return results;
}

export async function connectedIntegrations(env: Env): Promise<{ integration: Integration; row: IntegrationRow }[]> {
  const rows = await integrationRows(env);
  return rows
    .filter((r) => r.status !== 'disconnected')
    .map((row) => ({ integration: getIntegration(row.id)!, row }))
    .filter((x) => x.integration && x.integration.isAvailable(env) && x.integration.connection !== 'link');
}

export async function buildContext(env: Env, row: IntegrationRow): Promise<IntegrationContext> {
  const ctx: IntegrationContext = {
    env,
    creds: row.credentials ? await decryptJson(env.ENCRYPTION_KEY, row.credentials) : null,
    state: row.state ? JSON.parse(row.state) : null,
    async saveCreds(creds) {
      ctx.creds = creds;
      await env.DB.prepare('UPDATE integrations SET credentials = ?, updated_at = ? WHERE id = ?')
        .bind(await encryptJson(env.ENCRYPTION_KEY, creds), Date.now(), row.id).run();
    },
    async saveState(state) {
      ctx.state = state;
      await env.DB.prepare('UPDATE integrations SET state = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(state), Date.now(), row.id).run();
    },
    async countCall(n = 1) {
      await env.DB.prepare('INSERT INTO api_usage (integration, month, calls) VALUES (?, ?, ?) ON CONFLICT(integration, month) DO UPDATE SET calls = calls + excluded.calls')
        .bind(row.id, monthKey(), n).run();
    },
  };
  return ctx;
}

export async function saveConnection(env: Env, id: string, creds: unknown): Promise<IntegrationRow> {
  const now = Date.now();
  const enc = creds ? await encryptJson(env.ENCRYPTION_KEY, creds) : null;
  await env.DB.prepare(`INSERT INTO integrations (id, status, credentials, state, last_error, updated_at) VALUES (?, 'connected', ?, NULL, NULL, ?)
    ON CONFLICT(id) DO UPDATE SET status = 'connected', credentials = excluded.credentials, state = NULL, last_error = NULL, updated_at = excluded.updated_at`)
    .bind(id, enc, now).run();
  return (await env.DB.prepare('SELECT * FROM integrations WHERE id = ?').bind(id).first<IntegrationRow>())!;
}

export async function usageThisMonth(env: Env, id: string): Promise<number> {
  const r = await env.DB.prepare('SELECT calls FROM api_usage WHERE integration = ? AND month = ?').bind(id, monthKey()).first<any>();
  return r?.calls ?? 0;
}

/** SmartThings' developer plan includes 100,000 calls a month. */
export const MONTHLY_QUOTA: Record<string, number> = { smartthings: 100_000 };
