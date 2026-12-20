/**
 * Passkeys (WebAuthn). On a phone this is Face ID or a fingerprint; nothing secret is ever
 * stored on the server, only each passkey's public key.
 */
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import type { Env, User } from '../env';
import { b64url, fromB64url, newId } from '../crypto';
import { HttpError } from '../http';

const CHALLENGE_TTL = 5 * 60_000;

export function rp(req: Request) {
  const url = new URL(req.url);
  return { rpID: url.hostname, origin: url.origin };
}

export async function saveChallenge(env: Env, purpose: string, challenge: string, userId: string | null, data: unknown = null): Promise<string> {
  const id = newId();
  await env.DB.prepare('INSERT INTO challenges (id, purpose, challenge, user_id, data, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(id, purpose, challenge, userId, data == null ? null : JSON.stringify(data), Date.now() + CHALLENGE_TTL).run();
  // Housekeeping: drop expired challenges.
  await env.DB.prepare('DELETE FROM challenges WHERE expires_at < ?').bind(Date.now()).run();
  return id;
}

/** Each challenge can be used once. */
export async function takeChallenge(env: Env, id: unknown, purpose: string) {
  if (typeof id !== 'string') throw new HttpError(400, 'Missing challenge', 'invalid');
  const row = await env.DB.prepare('DELETE FROM challenges WHERE id = ? AND purpose = ? RETURNING challenge, user_id, data, expires_at')
    .bind(id, purpose).first<any>();
  if (!row || row.expires_at < Date.now()) throw new HttpError(400, 'That request expired. Please try again.', 'expired');
  return { challenge: row.challenge as string, userId: row.user_id as string | null, data: row.data ? JSON.parse(row.data) : null };
}

export async function registrationOptions(env: Env, req: Request, purpose: string, user: { name: string; webauthnUserId: string; userId: string | null }, data: unknown, householdName: string) {
  const { rpID } = rp(req);
  let exclude: { id: string }[] = [];
  if (user.userId) {
    const { results } = await env.DB.prepare('SELECT id FROM passkeys WHERE user_id = ?').bind(user.userId).all<any>();
    exclude = results.map((r) => ({ id: r.id }));
  }
  const options = await generateRegistrationOptions({
    rpName: `Home OS · ${householdName}`,
    rpID,
    userName: user.name,
    userDisplayName: user.name,
    userID: fromB64url(user.webauthnUserId),
    attestationType: 'none',
    excludeCredentials: exclude,
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  });
  const challengeId = await saveChallenge(env, purpose, options.challenge, user.userId, data);
  return { challengeId, options };
}

export async function verifyRegistration(req: Request, response: any, expectedChallenge: string) {
  const { rpID, origin } = rp(req);
  let result;
  try {
    result = await verifyRegistrationResponse({ response, expectedChallenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true });
  } catch (e: any) {
    throw new HttpError(400, 'The passkey could not be verified.', 'passkey_invalid');
  }
  if (!result.verified) throw new HttpError(400, 'The passkey could not be verified.', 'passkey_invalid');
  const c = result.registrationInfo.credential;
  return { id: c.id, publicKey: b64url(c.publicKey), counter: c.counter, transports: c.transports ?? [] };
}

export async function storePasskey(env: Env, userId: string, cred: { id: string; publicKey: string; counter: number; transports: string[] }, label: string) {
  await env.DB.prepare('INSERT INTO passkeys (id, user_id, public_key, counter, transports, label, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(cred.id, userId, cred.publicKey, cred.counter, JSON.stringify(cred.transports), label.slice(0, 60), Date.now()).run();
}

export async function authenticationOptions(env: Env, req: Request, purpose: string, user: User | null, data: unknown = null) {
  const { rpID } = rp(req);
  let allow: { id: string; transports?: any[] }[] | undefined;
  if (user) {
    const { results } = await env.DB.prepare('SELECT id, transports FROM passkeys WHERE user_id = ?').bind(user.id).all<any>();
    allow = results.map((r) => ({ id: r.id, transports: r.transports ? JSON.parse(r.transports) : undefined }));
    if (!allow.length) throw new HttpError(400, 'You have no passkey on this account.', 'no_passkey');
  }
  const options = await generateAuthenticationOptions({ rpID, userVerification: 'required', allowCredentials: allow });
  const challengeId = await saveChallenge(env, purpose, options.challenge, user?.id ?? null, data);
  return { challengeId, options };
}

/** Verifies an assertion and returns the user it belongs to. */
export async function verifyAuthentication(env: Env, req: Request, response: any, expectedChallenge: string, mustBeUserId: string | null): Promise<string> {
  if (!response || typeof response.id !== 'string') throw new HttpError(400, 'Missing passkey response', 'invalid');
  const row = await env.DB.prepare('SELECT id, user_id, public_key, counter, transports FROM passkeys WHERE id = ?').bind(response.id).first<any>();
  if (!row) throw new HttpError(400, 'This passkey is not registered with this household.', 'passkey_unknown');
  if (mustBeUserId && row.user_id !== mustBeUserId) throw new HttpError(403, 'That passkey belongs to someone else.', 'passkey_mismatch');
  const { rpID, origin } = rp(req);
  let result;
  try {
    result = await verifyAuthenticationResponse({
      response,
      expectedChallenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
      credential: { id: row.id, publicKey: fromB64url(row.public_key) as any, counter: row.counter, transports: row.transports ? JSON.parse(row.transports) : undefined },
    });
  } catch {
    throw new HttpError(400, 'The passkey could not be verified.', 'passkey_invalid');
  }
  if (!result.verified) throw new HttpError(400, 'The passkey could not be verified.', 'passkey_invalid');
  await env.DB.prepare('UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ?').bind(result.authenticationInfo.newCounter, Date.now(), row.id).run();
  return row.user_id as string;
}
