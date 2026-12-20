/** Household access: first-time setup, sign-in, invitations, members, passkeys and sessions. */
import type { Env, Role } from '../env';
import { b64url, newId, randomToken, safeEqual, sha256 } from '../crypto';
import { HttpError, json, readJson, str } from '../http';
import { authenticationOptions, registrationOptions, storePasskey, takeChallenge, verifyAuthentication, verifyRegistration } from './passkeys';
import { clearSessionCookie, createSession, requireSession, type SessionContext } from './session';
import { require as requirePerm, permissionsFor } from './permissions';
import { getHousehold, logEvent } from '../home/store';

const ROLES: Role[] = ['owner', 'member', 'guest'];
const INVITE_HOURS = 48;

async function userCount(env: Env): Promise<number> {
  const r = await env.DB.prepare('SELECT COUNT(*) AS n FROM users').first<any>();
  return r?.n ?? 0;
}

function deviceLabel(req: Request): string {
  const ua = req.headers.get('User-Agent') || '';
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return 'Android';
  if (/Macintosh/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows PC';
  return 'Passkey';
}

export async function sessionInfo(env: Env, s: SessionContext) {
  const household = await getHousehold(env);
  return { user: { id: s.user.id, name: s.user.name, role: s.user.role, permissions: permissionsFor(s.user.role) }, household };
}

export async function handleAuth(req: Request, env: Env, path: string): Promise<Response | null> {
  const method = req.method;

  // --- First-time setup: only possible while the household has no members, and only with the setup code.
  if (path === '/api/setup/status' && method === 'GET') {
    return json({ setupRequired: (await userCount(env)) === 0, setupCodeConfigured: !!env.SETUP_CODE });
  }
  if (path === '/api/setup/options' && method === 'POST') {
    if ((await userCount(env)) > 0) throw new HttpError(409, 'This household is already set up.', 'already_setup');
    const body = await readJson(req);
    if (!env.SETUP_CODE) throw new HttpError(503, 'Setup is locked: the server has no setup code configured.', 'no_setup_code');
    if (!(await safeEqual(String(body.setupCode || ''), env.SETUP_CODE))) throw new HttpError(403, 'That setup code is not correct.', 'bad_setup_code');
    const name = str(body.name, 'Your name', 60);
    const householdName = str(body.householdName, 'Home name', 60);
    const tempUnit = body.tempUnit === 'C' ? 'C' : 'F';
    const timezone = typeof body.timezone === 'string' && body.timezone.length < 60 ? body.timezone : 'America/New_York';
    const webauthnUserId = b64url(crypto.getRandomValues(new Uint8Array(16)));
    const r = await registrationOptions(env, req, 'setup', { name, webauthnUserId, userId: null }, { name, householdName, tempUnit, timezone, webauthnUserId }, householdName);
    return json(r);
  }
  if (path === '/api/setup/verify' && method === 'POST') {
    const body = await readJson(req);
    const ch = await takeChallenge(env, body.challengeId, 'setup');
    if ((await userCount(env)) > 0) throw new HttpError(409, 'This household is already set up.', 'already_setup');
    const cred = await verifyRegistration(req, body.response, ch.challenge);
    const d = ch.data;
    const userId = newId();
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare('INSERT OR REPLACE INTO household (id, name, temp_unit, timezone, created_at) VALUES (1, ?, ?, ?, ?)').bind(d.householdName, d.tempUnit, d.timezone, now),
      env.DB.prepare('INSERT INTO users (id, name, role, webauthn_user_id, created_at) VALUES (?, ?, ?, ?, ?)').bind(userId, d.name, 'owner', d.webauthnUserId, now),
    ]);
    await storePasskey(env, userId, cred, deviceLabel(req));
    await logEvent(env, { category: 'system', title: `${d.name} set up ${d.householdName}`, userId, source: 'Home OS' });
    const cookie = await createSession(env, req, userId);
    return json({ ok: true }, 200, { 'Set-Cookie': cookie });
  }

  // --- Sign in with a passkey.
  if (path === '/api/login/options' && method === 'POST') {
    return json(await authenticationOptions(env, req, 'login', null));
  }
  if (path === '/api/login/verify' && method === 'POST') {
    const body = await readJson(req);
    const ch = await takeChallenge(env, body.challengeId, 'login');
    const userId = await verifyAuthentication(env, req, body.response, ch.challenge, null);
    const cookie = await createSession(env, req, userId);
    return json({ ok: true }, 200, { 'Set-Cookie': cookie });
  }
  if (path === '/api/logout' && method === 'POST') {
    const s = await requireSession(env, req).catch(() => null);
    if (s) await env.DB.prepare('DELETE FROM sessions WHERE id_hash = ?').bind(s.sessionHash).run();
    return json({ ok: true }, 200, { 'Set-Cookie': clearSessionCookie(req) });
  }

  // --- Joining from an invitation link.
  if (path === '/api/join/check' && method === 'POST') {
    const body = await readJson(req);
    const invite = await findInvite(env, body.token);
    const household = await getHousehold(env);
    return json({ name: invite.name, role: invite.role, household: household?.name });
  }
  if (path === '/api/join/options' && method === 'POST') {
    const body = await readJson(req);
    const invite = await findInvite(env, body.token);
    const household = await getHousehold(env);
    const webauthnUserId = b64url(crypto.getRandomValues(new Uint8Array(16)));
    const r = await registrationOptions(env, req, 'join', { name: invite.name, webauthnUserId, userId: null }, { inviteId: invite.id, webauthnUserId }, household?.name || 'Home');
    return json(r);
  }
  if (path === '/api/join/verify' && method === 'POST') {
    const body = await readJson(req);
    const ch = await takeChallenge(env, body.challengeId, 'join');
    const invite = await env.DB.prepare('SELECT * FROM invites WHERE id = ?').bind(ch.data.inviteId).first<any>();
    if (!invite || invite.used_at || invite.expires_at < Date.now()) throw new HttpError(410, 'This invitation is no longer valid.', 'invite_invalid');
    const cred = await verifyRegistration(req, body.response, ch.challenge);
    const userId = newId();
    const claimed = await env.DB.prepare('UPDATE invites SET used_at = ? WHERE id = ? AND used_at IS NULL').bind(Date.now(), invite.id).run();
    if (!claimed.meta.changes) throw new HttpError(410, 'This invitation was already used.', 'invite_invalid');
    await env.DB.prepare('INSERT INTO users (id, name, role, webauthn_user_id, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(userId, invite.name, invite.role, ch.data.webauthnUserId, Date.now()).run();
    await storePasskey(env, userId, cred, deviceLabel(req));
    await logEvent(env, { category: 'system', title: `${invite.name} joined the household`, userId, source: 'Home OS' });
    const cookie = await createSession(env, req, userId);
    return json({ ok: true }, 200, { 'Set-Cookie': cookie });
  }

  if (!path.startsWith('/api/account') && !path.startsWith('/api/members') && !path.startsWith('/api/invites')) return null;
  const s = await requireSession(env, req);

  // --- Your own account: passkeys and signed-in devices.
  if (path === '/api/account' && method === 'GET') {
    const [passkeys, sessions] = await Promise.all([
      env.DB.prepare('SELECT id, label, created_at, last_used_at FROM passkeys WHERE user_id = ? ORDER BY created_at').bind(s.user.id).all<any>(),
      env.DB.prepare('SELECT id_hash, created_at, last_seen_at, user_agent FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY last_seen_at DESC').bind(s.user.id, Date.now()).all<any>(),
    ]);
    return json({
      passkeys: passkeys.results.map((p) => ({ id: p.id, label: p.label, createdAt: p.created_at, lastUsedAt: p.last_used_at })),
      sessions: sessions.results.map((x) => ({ id: x.id_hash, current: x.id_hash === s.sessionHash, createdAt: x.created_at, lastSeenAt: x.last_seen_at, device: describeAgent(x.user_agent) })),
    });
  }
  if (path === '/api/account/passkeys/options' && method === 'POST') {
    const household = await getHousehold(env);
    return json(await registrationOptions(env, req, 'add-passkey', { name: s.user.name, webauthnUserId: s.user.webauthn_user_id, userId: s.user.id }, null, household?.name || 'Home'));
  }
  if (path === '/api/account/passkeys/verify' && method === 'POST') {
    const body = await readJson(req);
    const ch = await takeChallenge(env, body.challengeId, 'add-passkey');
    if (ch.userId !== s.user.id) throw new HttpError(403, 'That request belongs to someone else.', 'forbidden');
    const cred = await verifyRegistration(req, body.response, ch.challenge);
    await storePasskey(env, s.user.id, cred, deviceLabel(req));
    return json({ ok: true });
  }
  let m = path.match(/^\/api\/account\/passkeys\/([\w-]+)$/);
  if (m && method === 'DELETE') {
    const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ?').bind(s.user.id).first<any>();
    if ((n?.n ?? 0) <= 1) throw new HttpError(409, 'Keep at least one passkey, or you could not sign in again.', 'last_passkey');
    await env.DB.prepare('DELETE FROM passkeys WHERE id = ? AND user_id = ?').bind(m[1], s.user.id).run();
    return json({ ok: true });
  }
  m = path.match(/^\/api\/account\/sessions\/([\w-]+)$/);
  if (m && method === 'DELETE') {
    await env.DB.prepare('DELETE FROM sessions WHERE id_hash = ? AND user_id = ?').bind(m[1], s.user.id).run();
    return json({ ok: true });
  }

  // --- Members and invitations (owners only).
  if (path === '/api/members' && method === 'GET') {
    const { results } = await env.DB.prepare('SELECT id, name, role, created_at FROM users ORDER BY created_at').all<any>();
    return json({ members: results.map((u) => ({ id: u.id, name: u.name, role: u.role, createdAt: u.created_at, you: u.id === s.user.id })) });
  }
  m = path.match(/^\/api\/members\/([\w-]+)$/);
  if (m && (method === 'PATCH' || method === 'DELETE')) {
    requirePerm(s.user.role, 'household.manage');
    const target = await env.DB.prepare('SELECT id, name, role FROM users WHERE id = ?').bind(m[1]).first<any>();
    if (!target) throw new HttpError(404, 'No such member.', 'not_found');
    const owners = (await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'owner'").first<any>())?.n ?? 0;
    if (method === 'PATCH') {
      const body = await readJson(req);
      if (!ROLES.includes(body.role)) throw new HttpError(400, 'Unknown role', 'invalid');
      if (target.role === 'owner' && body.role !== 'owner' && owners <= 1) throw new HttpError(409, 'A household needs at least one owner.', 'last_owner');
      await env.DB.prepare('UPDATE users SET role = ? WHERE id = ?').bind(body.role, target.id).run();
      await logEvent(env, { category: 'system', title: `${target.name} is now ${body.role === 'owner' ? 'an owner' : `a ${body.role}`}`, userId: s.user.id, source: s.user.name });
    } else {
      if (target.role === 'owner' && owners <= 1) throw new HttpError(409, 'A household needs at least one owner.', 'last_owner');
      await env.DB.batch([
        env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(target.id),
        env.DB.prepare('DELETE FROM passkeys WHERE user_id = ?').bind(target.id),
        env.DB.prepare('DELETE FROM users WHERE id = ?').bind(target.id),
      ]);
      await logEvent(env, { category: 'system', title: `${target.name} was removed from the household`, userId: s.user.id, source: s.user.name });
    }
    return json({ ok: true });
  }
  if (path === '/api/invites' && method === 'GET') {
    requirePerm(s.user.role, 'household.manage');
    const { results } = await env.DB.prepare('SELECT id, name, role, created_at, expires_at FROM invites WHERE used_at IS NULL AND expires_at > ? ORDER BY created_at DESC').bind(Date.now()).all<any>();
    return json({ invites: results.map((i) => ({ id: i.id, name: i.name, role: i.role, createdAt: i.created_at, expiresAt: i.expires_at })) });
  }
  if (path === '/api/invites' && method === 'POST') {
    requirePerm(s.user.role, 'household.manage');
    const body = await readJson(req);
    const name = str(body.name, 'Name', 60);
    if (!ROLES.includes(body.role)) throw new HttpError(400, 'Choose a role', 'invalid');
    const token = randomToken(24);
    const id = newId();
    const expiresAt = Date.now() + INVITE_HOURS * 3_600_000;
    await env.DB.prepare('INSERT INTO invites (id, token_hash, name, role, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(id, await sha256(token), name, body.role, s.user.id, Date.now(), expiresAt).run();
    // The token goes in the fragment, so it never appears in server or proxy logs.
    return json({ id, link: `${new URL(req.url).origin}/join#${token}`, expiresAt });
  }
  m = path.match(/^\/api\/invites\/([\w-]+)$/);
  if (m && method === 'DELETE') {
    requirePerm(s.user.role, 'household.manage');
    await env.DB.prepare('DELETE FROM invites WHERE id = ?').bind(m[1]).run();
    return json({ ok: true });
  }
  return null;
}

async function findInvite(env: Env, token: unknown) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 100) throw new HttpError(400, 'This invitation link is not valid.', 'invite_invalid');
  const invite = await env.DB.prepare('SELECT * FROM invites WHERE token_hash = ?').bind(await sha256(token)).first<any>();
  if (!invite || invite.used_at || invite.expires_at < Date.now()) throw new HttpError(410, 'This invitation has expired or was already used. Ask for a new one.', 'invite_invalid');
  return invite;
}

function describeAgent(ua: string | null): string {
  if (!ua) return 'Unknown device';
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'Device';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return `${browser} on ${os}`;
}
