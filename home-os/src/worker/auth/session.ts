import type { Env, User } from '../env';
import { randomToken, sha256 } from '../crypto';
import { getCookie, HttpError, sessionCookie } from '../http';

const SESSION_DAYS = 30;
const DAY = 86_400_000;

export interface SessionContext {
  user: User;
  sessionHash: string;
}

export async function createSession(env: Env, req: Request, userId: string): Promise<string> {
  const token = randomToken(32);
  const now = Date.now();
  await env.DB.prepare(
    'INSERT INTO sessions (id_hash, user_id, created_at, last_seen_at, expires_at, user_agent) VALUES (?, ?, ?, ?, ?, ?)',
  ).bind(await sha256(token), userId, now, now, now + SESSION_DAYS * DAY, (req.headers.get('User-Agent') || '').slice(0, 200)).run();
  const secure = new URL(req.url).protocol === 'https:';
  return sessionCookie(token, SESSION_DAYS * 86_400, secure);
}

export function clearSessionCookie(req: Request): string {
  return sessionCookie('', 0, new URL(req.url).protocol === 'https:');
}

export async function getSession(env: Env, req: Request): Promise<SessionContext | null> {
  const token = getCookie(req, 'hos_session');
  if (!token || token.length > 100) return null;
  const hash = await sha256(token);
  const row = await env.DB.prepare(
    `SELECT s.expires_at, s.last_seen_at, u.id, u.name, u.role, u.webauthn_user_id, u.created_at
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id_hash = ?`,
  ).bind(hash).first<any>();
  if (!row) return null;
  const now = Date.now();
  if (row.expires_at < now) {
    await env.DB.prepare('DELETE FROM sessions WHERE id_hash = ?').bind(hash).run();
    return null;
  }
  // Sliding expiry, written at most every few minutes.
  if (now - row.last_seen_at > 5 * 60_000) {
    await env.DB.prepare('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id_hash = ?')
      .bind(now, now + SESSION_DAYS * DAY, hash).run();
  }
  return {
    sessionHash: hash,
    user: { id: row.id, name: row.name, role: row.role, webauthn_user_id: row.webauthn_user_id, created_at: row.created_at },
  };
}

export async function requireSession(env: Env, req: Request): Promise<SessionContext> {
  const s = await getSession(env, req);
  if (!s) throw new HttpError(401, 'Please sign in.', 'signed_out');
  return s;
}
