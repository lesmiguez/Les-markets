/** Home OS worker: the API, service sign-in callbacks, push hooks and the scheduled tick. */
import type { Env } from './env';
import { HttpError, assertSameOrigin, errorResponse, json, readJson, str } from './http';
import { safeEqual, newId } from './crypto';
import { handleAuth, sessionInfo } from './auth/routes';
import { getSession, requireSession, type SessionContext } from './auth/session';
import { ACCESS_COMMANDS, SENSITIVE_COMMANDS, can, require as requirePerm } from './auth/permissions';
import { authenticationOptions, takeChallenge, verifyAuthentication } from './auth/passkeys';
import { buildContext, getIntegration, saveConnection, type IntegrationRow } from './integrations/registry';
import { parseNestPush } from './integrations/nest';
import { IntegrationError, type CommandName } from './integrations/types';
import { eventStatement, getDevice, getHousehold, logEvent } from './home/store';
import { checkPending, sendCommand, syncDue, syncIntegration } from './home/devices';
import { homeSnapshot, integrationSummaries } from './home/snapshot';
import { computeInsights, listActivity } from './home/activity';
import { getRoutine, listRoutines, runForChanges, runRoutine, runScheduled, saveRoutine } from './home/automations';
import { hub, notifyHub } from './realtime';

export { HomeHub } from './realtime';

const COMMANDS: CommandName[] = ['on', 'off', 'setLevel', 'lock', 'unlock', 'open', 'close', 'setMode', 'setHeat', 'setCool', 'setRange'];
const SNOOZE_MINUTES = [60, 240, 1440];
const OAUTH_TTL = 15 * 60_000;

async function verifyStepUp(env: Env, req: Request, s: SessionContext, stepup: any) {
  if (!stepup?.challengeId || !stepup?.response) throw new HttpError(401, 'Confirm with your passkey to continue.', 'stepup_required');
  const c = await takeChallenge(env, stepup.challengeId, 'stepup');
  if (c.userId !== s.user.id) throw new HttpError(403, 'That confirmation belongs to someone else.', 'stepup_invalid');
  await verifyAuthentication(env, req, stepup.response, c.challenge, s.user.id);
}

async function connectedRow(env: Env, id: string) {
  const row = await env.DB.prepare('SELECT * FROM integrations WHERE id = ?').bind(id).first<IntegrationRow>();
  if (!row || row.status === 'disconnected') throw new HttpError(409, 'That service is not connected.', 'not_connected');
  return row;
}

/** Finishes connecting: first read, demo history if any, activity entry. */
async function afterConnect(env: Env, id: string, row: IntegrationRow, userId: string | null) {
  const integration = getIntegration(id)!;
  const ctx = await buildContext(env, row);
  if (integration.onConnected) await integration.onConnected(ctx);
  const household = await getHousehold(env);
  const fresh = (await env.DB.prepare('SELECT * FROM integrations WHERE id = ?').bind(id).first<IntegrationRow>())!;
  const first = await syncIntegration(env, integration, fresh, household);
  if (!first.ok) throw new IntegrationError(first.error || `${integration.name} connected, but its devices could not be read.`);
  const stmts = [eventStatement(env, { category: 'system', title: `${integration.name} connected`, userId, source: 'Home OS' })];
  if (integration.sampleHistory) {
    for (const e of integration.sampleHistory(Date.now())) {
      stmts.push(eventStatement(env, { ts: e.ts, category: e.category, deviceId: e.externalId ? `${id}:${e.externalId}` : null, field: e.field, value: e.value, title: e.title, source: integration.name }));
    }
  }
  for (let i = 0; i < stmts.length; i += 90) await env.DB.batch(stmts.slice(i, i + 90));
}

async function handleApi(req: Request, env: Env, url: URL): Promise<Response> {
  const path = url.pathname;
  const method = req.method;

  const authResponse = await handleAuth(req, env, path);
  if (authResponse) return authResponse;

  if (path === '/api/session' && method === 'GET') {
    const s = await getSession(env, req);
    if (!s) return json({ signedIn: false });
    return json({ signedIn: true, ...(await sessionInfo(env, s)) });
  }

  const s = await requireSession(env, req);
  const role = s.user.role;

  if (path === '/api/home' && method === 'GET') {
    requirePerm(role, 'view');
    return json(await homeSnapshot(env, s));
  }

  if (path === '/api/live' && method === 'GET') {
    requirePerm(role, 'view');
    if (req.headers.get('Upgrade') !== 'websocket') throw new HttpError(426, 'Expected a WebSocket', 'upgrade');
    const origin = req.headers.get('Origin');
    if (origin && origin !== url.origin) throw new HttpError(403, 'Cross-site request refused', 'csrf');
    return hub(env).fetch('https://hub/live', { headers: { Upgrade: 'websocket' } });
  }

  if (path === '/api/refresh' && method === 'POST') {
    requirePerm(role, 'view');
    const results = await syncDue(env, { force: true });
    for (const r of results) await runForChanges(env, r.changes);
    await notifyHub(env, '/changed');
    return json({ results: results.map(({ integration, ok, error }) => ({ integration, ok, error })) });
  }

  if (path === '/api/stepup/options' && method === 'POST') {
    const { challengeId, options } = await authenticationOptions(env, req, 'stepup', s.user);
    return json({ challengeId, options });
  }

  let m = path.match(/^\/api\/devices\/([^/]+)\/commands$/);
  if (m && method === 'POST') {
    const deviceId = decodeURIComponent(m[1]);
    const body = await readJson(req);
    const command = body.command as CommandName;
    if (!COMMANDS.includes(command)) throw new HttpError(400, 'Unknown command.', 'invalid');
    requirePerm(role, ACCESS_COMMANDS.has(command) ? 'control.access' : 'control.basic');
    if (SENSITIVE_COMMANDS.has(command)) {
      const household = await getHousehold(env);
      if (household?.require_passkey_for_access) await verifyStepUp(env, req, s, body.stepup);
    }
    const pending = await sendCommand(env, { user: s.user, source: s.user.name, deviceId, command, value: body.value });
    await notifyHub(env, '/command');
    return json({ pending }, 202);
  }

  m = path.match(/^\/api\/devices\/([^/]+)$/);
  if (m && method === 'PATCH') {
    requirePerm(role, 'household.manage');
    const body = await readJson(req);
    const id = decodeURIComponent(m[1]);
    const res = await env.DB.prepare('UPDATE devices SET hidden = ? WHERE id = ?').bind(body.hidden ? 1 : 0, id).run();
    if (!res.meta.changes) throw new HttpError(404, 'That device is no longer available.', 'not_found');
    await notifyHub(env, '/changed');
    return json({ ok: true });
  }
  if (path === '/api/devices' && method === 'GET') {
    requirePerm(role, 'household.manage');
    const { results } = await env.DB.prepare('SELECT id, integration, name, room, kind, hidden FROM devices WHERE removed = 0 ORDER BY room, name').all<any>();
    return json({ devices: results.map((r) => ({ ...r, hidden: r.hidden === 1 })) });
  }

  m = path.match(/^\/api\/devices\/([^/]+)\/stream(\/extend|\/stop)?$/);
  if (m && method === 'POST') {
    requirePerm(role, 'view.cameras');
    const device = await getDevice(env, decodeURIComponent(m[1]));
    if (!device || !device.commands.includes('liveStream') || device.meta.liveStream !== 'webrtc') throw new HttpError(400, 'Live view is not available for this camera.', 'unsupported');
    const integration = getIntegration(device.integration)!;
    const ctx = await buildContext(env, await connectedRow(env, device.integration));
    const body = await readJson(req, 32 * 1024);
    try {
      if (!m[2]) {
        if (typeof body.offerSdp !== 'string' || !body.offerSdp.startsWith('v=0')) throw new HttpError(400, 'Invalid stream offer.', 'invalid');
        return json(await integration.startStream!(ctx, device.externalId, body.offerSdp));
      }
      const session = str(body.mediaSessionId, 'Session', 400);
      if (m[2] === '/extend') return json(await integration.extendStream!(ctx, device.externalId, session));
      await integration.stopStream!(ctx, device.externalId, session);
      return json({ ok: true });
    } catch (err) {
      if (err instanceof IntegrationError) throw new HttpError(err.status >= 400 && err.status < 600 ? err.status : 502, err.message, 'stream_error');
      throw err;
    }
  }

  m = path.match(/^\/api\/attention\/(.+)\/snooze$/);
  if (m && method === 'POST') {
    requirePerm(role, 'control.basic');
    const body = await readJson(req);
    const minutes = Number(body.minutes);
    if (!SNOOZE_MINUTES.includes(minutes)) throw new HttpError(400, 'Choose how long to snooze.', 'invalid');
    const key = decodeURIComponent(m[1]).slice(0, 200);
    await env.DB.prepare('INSERT INTO snoozes (key, until_at) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET until_at = excluded.until_at').bind(key, Date.now() + minutes * 60_000).run();
    await notifyHub(env, '/changed');
    return json({ ok: true });
  }

  if (path === '/api/activity' && method === 'GET') {
    requirePerm(role, 'view.activity');
    return json(await listActivity(env, {
      category: url.searchParams.get('category') || undefined,
      deviceId: url.searchParams.get('device') || undefined,
      before: Number(url.searchParams.get('before')) || undefined,
      limit: Number(url.searchParams.get('limit')) || undefined,
    }));
  }
  if (path === '/api/insights' && method === 'GET') {
    requirePerm(role, 'view.activity');
    const h = await getHousehold(env);
    return json(await computeInsights(env, h?.timezone ?? 'UTC', h?.temp_unit ?? 'F'));
  }

  if (path === '/api/routines' && method === 'GET') {
    requirePerm(role, 'view');
    return json({ routines: await listRoutines(env), canManage: can(role, 'routines.manage') });
  }
  if (path === '/api/routines' && method === 'POST') {
    requirePerm(role, 'routines.manage');
    const r = await saveRoutine(env, s.user, await readJson(req));
    await logEvent(env, { category: 'routine', title: `${s.user.name} created “${r.name}”`, userId: s.user.id, source: s.user.name });
    return json({ routine: r }, 201);
  }
  m = path.match(/^\/api\/routines\/([^/]+)(\/run)?$/);
  if (m) {
    const id = decodeURIComponent(m[1]);
    if (m[2] && method === 'POST') {
      const r = await getRoutine(env, id);
      if (!r) throw new HttpError(404, 'That routine no longer exists.', 'not_found');
      requirePerm(role, 'control.basic');
      if (r.actions.some((a) => ACCESS_COMMANDS.has(a.command))) requirePerm(role, 'control.access');
      const results = await runRoutine(env, r, s.user, `Run by ${s.user.name}`);
      await notifyHub(env, '/command');
      return json({ results });
    }
    if (method === 'PUT') {
      requirePerm(role, 'routines.manage');
      return json({ routine: await saveRoutine(env, s.user, await readJson(req), id) });
    }
    if (method === 'DELETE') {
      requirePerm(role, 'routines.manage');
      const r = await getRoutine(env, id);
      if (!r) throw new HttpError(404, 'That routine no longer exists.', 'not_found');
      await env.DB.batch([
        env.DB.prepare('DELETE FROM routines WHERE id = ?').bind(id),
        eventStatement(env, { category: 'routine', title: `${s.user.name} deleted “${r.name}”`, userId: s.user.id, source: s.user.name }),
      ]);
      return json({ ok: true });
    }
  }

  if (path === '/api/household' && method === 'PATCH') {
    requirePerm(role, 'household.manage');
    const body = await readJson(req);
    const h = await getHousehold(env);
    if (!h) throw new HttpError(409, 'Household is not set up.', 'not_setup');
    const name = body.name !== undefined ? str(body.name, 'Household name', 60) : h.name;
    const unit = body.tempUnit !== undefined ? (body.tempUnit === 'C' ? 'C' : body.tempUnit === 'F' ? 'F' : null) : h.temp_unit;
    if (!unit) throw new HttpError(400, 'Choose °F or °C.', 'invalid');
    let tz = h.timezone;
    if (body.timezone !== undefined) {
      tz = str(body.timezone, 'Time zone', 64);
      try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); } catch { throw new HttpError(400, 'Unknown time zone.', 'invalid'); }
    }
    const reqPasskey = body.requirePasskeyForAccess !== undefined ? (body.requirePasskeyForAccess ? 1 : 0) : h.require_passkey_for_access;
    if (reqPasskey !== h.require_passkey_for_access) await verifyStepUp(env, req, s, body.stepup);
    await env.DB.prepare('UPDATE household SET name = ?, temp_unit = ?, timezone = ?, require_passkey_for_access = ? WHERE id = 1').bind(name, unit, tz, reqPasskey).run();
    if (reqPasskey !== h.require_passkey_for_access) {
      await logEvent(env, { category: 'system', title: reqPasskey ? 'Passkey now required to unlock and open' : 'Passkey no longer required to unlock and open', userId: s.user.id, source: s.user.name });
    }
    return json({ household: await getHousehold(env) });
  }

  if (path === '/api/integrations' && method === 'GET') {
    requirePerm(role, 'view');
    const list = await integrationSummaries(env);
    const counts = await env.DB.prepare('SELECT integration, COUNT(*) AS n FROM devices WHERE removed = 0 GROUP BY integration').all<any>();
    const n = Object.fromEntries(counts.results.map((r) => [r.integration, r.n]));
    return json({ integrations: list.map((i) => ({ ...i, devices: n[i.id] ?? 0 })), canManage: can(role, 'household.manage') });
  }

  m = path.match(/^\/api\/integrations\/([a-z]+)\/(connect|disconnect)$/);
  if (m && method === 'POST') {
    requirePerm(role, 'household.manage');
    const integration = getIntegration(m[1]);
    if (!integration || !integration.isAvailable(env) || integration.connection === 'link') throw new HttpError(404, 'That service is not available.', 'not_found');
    if (m[2] === 'disconnect') {
      await env.DB.batch([
        env.DB.prepare("UPDATE integrations SET status = 'disconnected', credentials = NULL, state = NULL, last_error = NULL, updated_at = ? WHERE id = ?").bind(Date.now(), integration.id),
        env.DB.prepare('UPDATE devices SET removed = 1 WHERE integration = ?').bind(integration.id),
        env.DB.prepare("UPDATE pending_commands SET status = 'failed', resolved_at = ?, error = 'Service disconnected' WHERE status = 'pending' AND device_id LIKE ?").bind(Date.now(), `${integration.id}:%`),
        eventStatement(env, { category: 'system', title: `${integration.name} disconnected`, userId: s.user.id, source: s.user.name }),
      ]);
      await notifyHub(env, '/changed');
      return json({ ok: true });
    }
    if (integration.connection === 'builtin') {
      const row = await saveConnection(env, integration.id, null);
      await afterConnect(env, integration.id, row, s.user.id);
      await notifyHub(env, '/changed');
      return json({ connected: true });
    }
    if (!env.ENCRYPTION_KEY) throw new HttpError(500, 'This server is missing its encryption key, so it cannot store service sign-ins.', 'config');
    const state = newId();
    await env.DB.prepare('INSERT INTO challenges (id, purpose, challenge, user_id, data, expires_at) VALUES (?, ?, ?, ?, NULL, ?)')
      .bind(state, `oauth:${integration.id}`, state, s.user.id, Date.now() + OAUTH_TTL).run();
    return json({ url: integration.authorizeUrl!(env, `${url.origin}/oauth/${integration.id}/callback`, state) });
  }

  throw new HttpError(404, 'Not found', 'not_found');
}

/** The service sends the person back here after they approve access. */
async function handleOAuthCallback(req: Request, env: Env, url: URL): Promise<Response> {
  const m = url.pathname.match(/^\/oauth\/([a-z]+)\/callback$/);
  const back = (result: string, message?: string) => {
    const q = new URLSearchParams({ integration: m?.[1] || '', result, ...(message ? { message } : {}) });
    return Response.redirect(`${url.origin}/settings/integrations?${q}`, 303);
  };
  const integration = m && getIntegration(m[1]);
  if (!integration || !integration.exchangeCode) return back('error', 'Unknown service.');
  const state = url.searchParams.get('state');
  let userId: string | null;
  try {
    ({ userId } = await takeChallenge(env, state, `oauth:${integration.id}`));
  } catch {
    return back('error', 'That sign-in link expired. Please try again.');
  }
  if (url.searchParams.get('error')) return back('cancelled', 'Access was not granted.');
  const code = url.searchParams.get('code');
  if (!code) return back('error', 'The service did not return a sign-in code.');
  try {
    const creds = await integration.exchangeCode(env, code, `${url.origin}/oauth/${integration.id}/callback`);
    const row = await saveConnection(env, integration.id, creds);
    await afterConnect(env, integration.id, row, userId);
    await notifyHub(env, '/changed');
    return back('connected');
  } catch (err) {
    console.error('OAuth callback failed', err);
    return back('error', err instanceof IntegrationError ? err.message : `Could not finish connecting ${integration.name}.`);
  }
}

/** Google Pub/Sub pushes Nest events here; the shared token in the URL proves it came from our subscription. */
async function handleNestPush(req: Request, env: Env, url: URL): Promise<Response> {
  const token = url.searchParams.get('token') || '';
  if (!env.NEST_PUBSUB_TOKEN || !(await safeEqual(token, env.NEST_PUBSUB_TOKEN))) return new Response('Forbidden', { status: 403 });
  const row = await env.DB.prepare("SELECT * FROM integrations WHERE id = 'nest' AND status != 'disconnected'").first<IntegrationRow>();
  if (!row) return new Response('ok'); // Acknowledge so Pub/Sub stops retrying.
  const { events, updates } = parseNestPush(await readJson(req, 256 * 1024));
  const stmts = [];
  for (const e of events) {
    const id = `nest:${e.externalId}`;
    const d = await getDevice(env, id);
    if (!d) continue;
    stmts.push(eventStatement(env, { ts: e.ts, category: e.category, deviceId: id, title: `${e.title === 'Doorbell pressed' ? e.title : `${e.title} at ${d.name}`}`, source: 'Google Nest' }));
  }
  if (stmts.length) await env.DB.batch(stmts);
  if (updates.length) {
    const integration = getIntegration('nest')!;
    const r = await syncIntegration(env, integration, row, await getHousehold(env));
    await runForChanges(env, r.changes);
  }
  if (stmts.length || updates.length) await notifyHub(env, '/changed');
  return new Response('ok');
}

const ASSET_HEADERS: Record<string, string> = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), publickey-credentials-get=(self), publickey-credentials-create=(self)',
};

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    try {
      if (url.pathname.startsWith('/api/')) {
        if (url.pathname !== '/api/live') assertSameOrigin(req);
        return await handleApi(req, env, url);
      }
      if (url.pathname.startsWith('/oauth/') && req.method === 'GET') return await handleOAuthCallback(req, env, url);
      if (url.pathname === '/hooks/nest' && req.method === 'POST') return await handleNestPush(req, env, url);
      if (url.pathname.startsWith('/oauth/') || url.pathname.startsWith('/hooks/')) throw new HttpError(404, 'Not found', 'not_found');
      const res = await env.ASSETS.fetch(req);
      const out = new Response(res.body, res);
      for (const [k, v] of Object.entries(ASSET_HEADERS)) out.headers.set(k, v);
      return out;
    } catch (err) {
      return errorResponse(err);
    }
  },

  /** Every minute: scheduled routines, command deadlines, a slow background read, housekeeping. */
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil((async () => {
      const household = await getHousehold(env);
      if (!household) return;
      await runScheduled(env);
      const pending = await checkPending(env);
      const results = await syncDue(env, { backgroundEveryMs: 15 * 60_000 });
      for (const r of results) await runForChanges(env, r.changes);
      if (pending.settled || results.some((r) => r.changes.length)) await notifyHub(env, '/changed');
      const now = Date.now();
      if (new Date(now).getUTCMinutes() === 7) {
        await env.DB.batch([
          env.DB.prepare('DELETE FROM challenges WHERE expires_at < ?').bind(now),
          env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now),
          env.DB.prepare('DELETE FROM snoozes WHERE until_at < ?').bind(now),
          env.DB.prepare('DELETE FROM pending_commands WHERE created_at < ?').bind(now - 7 * 86_400_000),
          env.DB.prepare('DELETE FROM events WHERE ts < ?').bind(now - 400 * 86_400_000),
          env.DB.prepare('DELETE FROM invites WHERE expires_at < ? AND used_at IS NULL').bind(now - 7 * 86_400_000),
        ]);
      }
    })());
  },
} satisfies ExportedHandler<Env>;
