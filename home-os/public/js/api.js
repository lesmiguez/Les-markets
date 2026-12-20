// Talking to the Home OS server, and passkey ceremonies.

export class ApiError extends Error {
  constructor(message, status, code) { super(message); this.status = status; this.code = code; }
}

export async function api(path, { method = 'GET', body, signal } = {}) {
  let res;
  try {
    res = await fetch(path, {
      method,
      signal,
      credentials: 'same-origin',
      headers: { 'X-Home-OS': '1', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new ApiError('Can’t reach Home OS. Check your connection.', 0, 'network');
  }
  let data = null;
  try { data = await res.json(); } catch {}
  if (!res.ok) {
    if (res.status === 401 && data?.code === 'signed_out') window.dispatchEvent(new CustomEvent('hos:signed-out'));
    throw new ApiError(data?.error || `Something went wrong (${res.status}).`, res.status, data?.code || 'error');
  }
  return data;
}

const W = () => window.SimpleWebAuthnBrowser;

export function passkeysSupported() {
  return !!(window.PublicKeyCredential && W()?.browserSupportsWebAuthn?.());
}

function passkeyError(err) {
  if (err instanceof ApiError) return err;
  const name = err?.name || '';
  if (name === 'NotAllowedError' || name === 'AbortError') return new ApiError('The passkey request was cancelled.', 0, 'cancelled');
  if (name === 'InvalidStateError') return new ApiError('This device already has a passkey for Home OS.', 0, 'exists');
  return new ApiError(err?.message || 'The passkey could not be used.', 0, 'passkey');
}

/** Registration: options endpoint, browser prompt, verify endpoint. */
export async function createPasskey(optionsPath, verifyPath, payload = {}) {
  const { challengeId, options } = await api(optionsPath, { method: 'POST', body: payload });
  let response;
  try { response = await W().startRegistration({ optionsJSON: options }); } catch (err) { throw passkeyError(err); }
  return api(verifyPath, { method: 'POST', body: { challengeId, response } });
}

export async function usePasskey(optionsPath, verifyPath, payload = {}) {
  const { challengeId, options } = await api(optionsPath, { method: 'POST', body: payload });
  let response;
  try { response = await W().startAuthentication({ optionsJSON: options }); } catch (err) { throw passkeyError(err); }
  return api(verifyPath, { method: 'POST', body: { challengeId, response } });
}

/** A fresh passkey check for sensitive actions; returns proof to send with the action. */
export async function stepUp() {
  const { challengeId, options } = await api('/api/stepup/options', { method: 'POST', body: {} });
  try {
    const response = await W().startAuthentication({ optionsJSON: options });
    return { challengeId, response };
  } catch (err) { throw passkeyError(err); }
}
