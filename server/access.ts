/**
 * Private access.
 *
 * LES | Markets on the public internet is a personal financial terminal with a
 * URL anyone could guess at. This is the gate in front of it.
 *
 * ## What this is, and what it deliberately is not
 *
 * One passphrase, held in an environment variable, exchanged once for a signed
 * session cookie. That is the whole design. It is not an identity system: there
 * are no users, no accounts, no password database and no recovery flow, because
 * this application has exactly one reader and adding those would be building
 * infrastructure to solve a problem nobody has.
 *
 * It is also not HTTP Basic Auth, which would have been fewer lines. Basic Auth
 * re-sends the credential on every request, cannot be logged out of, and on iOS
 * renders as a system dialog that Safari will not remember for a home-screen
 * app. A signed cookie is sent once, expires, and can be revoked by changing
 * the passphrase.
 *
 * **The intended end state is not this file.** Once the application sits on a
 * custom domain, Cloudflare Access — free, one-time e-mail PIN, no identity
 * provider required — takes over and this gate becomes defence in depth behind
 * it. `docs/DEPLOYMENT.md` says how. Until then a domain is not required, and
 * this is what makes the deployment private on day one.
 *
 * ## Fail closed
 *
 * In production with no passphrase configured, the server does not open: it
 * serves the health check so the platform can see it is alive, and refuses
 * everything else with an explanation. The alternative — starting unprotected
 * because a variable was forgotten — publishes someone's portfolio to the
 * internet on a typo.
 *
 * In development there is no gate at all. `npm run serve` on a laptop is
 * reachable only from that laptop, and a passphrase prompt in front of the
 * thing you are editing would be friction with no security to show for it.
 */

import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'

const COOKIE = 'les_session'
const TOKEN_VERSION = 'v1'

/** Thirty days. Long enough that a phone stays signed in between uses. */
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000

/** Attempts allowed per client, per window, before the gate stops answering. */
const MAX_ATTEMPTS = 10
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000

export interface AccessConfig {
  /** The shared passphrase. Absent means unconfigured. */
  passphrase?: string
  /** Gate only in production; development is already private to one machine. */
  enforced: boolean
}

export type AccessVerdict =
  /** Let the request through. */
  | { allow: true }
  /** The gate handled the response itself — a redirect, a page, a rejection. */
  | { allow: false; handled: true }

// -----------------------------------------------------------------------------
// Token
// -----------------------------------------------------------------------------

/**
 * A session token: version, expiry, and an HMAC over both.
 *
 * Signed with the passphrase itself rather than a separate secret. That is one
 * fewer variable to set, and it means changing the passphrase revokes every
 * existing session immediately — which is exactly what someone changing a
 * passphrase wants to happen, and would not happen with an independent signing
 * key.
 */
function sign(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('base64url')
}

function mint(secret: string, now = Date.now()): string {
  const payload = `${TOKEN_VERSION}.${now + SESSION_TTL_MS}`
  return `${payload}.${sign(payload, secret)}`
}

function valid(token: string | undefined, secret: string, now = Date.now()): boolean {
  if (!token) return false
  const parts = token.split('.')
  if (parts.length !== 3 || parts[0] !== TOKEN_VERSION) return false

  const expiry = Number(parts[1])
  if (!Number.isFinite(expiry) || expiry <= now) return false

  return equal(sign(`${parts[0]}.${parts[1]}`, secret), parts[2] as string)
}

/**
 * Compare without leaking how much of the value matched.
 *
 * `===` on a secret returns as soon as two bytes differ, and the time that
 * takes is a measurement of how many leading characters were right. The
 * difference is microscopic and it is still the reason this function exists.
 */
function equal(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8')
  const right = Buffer.from(b, 'utf8')
  // timingSafeEqual throws on a length mismatch, which would itself be a leak.
  // Hashing first makes both sides a fixed 32 bytes whatever was supplied.
  const ha = createHmac('sha256', 'compare').update(left).digest()
  const hb = createHmac('sha256', 'compare').update(right).digest()
  return timingSafeEqual(ha, hb)
}

// -----------------------------------------------------------------------------
// Request helpers
// -----------------------------------------------------------------------------

function cookieValue(header: string | string[] | undefined, name: string): string | undefined {
  if (!header) return undefined
  if (Array.isArray(header)) return cookieValue(header.join('; '), name)
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq === -1) continue
    if (part.slice(0, eq).trim() === name) return decodeURIComponent(part.slice(eq + 1).trim())
  }
  return undefined
}

/**
 * Who is asking, for rate-limiting purposes only.
 *
 * Behind a platform proxy the socket address is the proxy, so the forwarded
 * header is the only thing that distinguishes one client from another. It is
 * trusted here because the container is not reachable except through that
 * proxy — and because the worst case of a spoofed value is that an attacker
 * rate-limits themselves under a name of their choosing.
 */
function clientKey(req: IncomingMessage): string {
  const forwarded = req.headers['x-forwarded-for']
  const first = Array.isArray(forwarded) ? forwarded[0] : forwarded
  return (first?.split(',')[0] ?? '').trim() || req.socket.remoteAddress || 'unknown'
}

/** Whether the connection reaching the user is HTTPS, through a proxy or not. */
export function isSecureRequest(req: IncomingMessage): boolean {
  const proto = req.headers['x-forwarded-proto']
  const value = Array.isArray(proto) ? proto[0] : proto
  if (value) return value.split(',')[0]?.trim() === 'https'
  return 'encrypted' in req.socket
}

// -----------------------------------------------------------------------------
// Rate limiting
// -----------------------------------------------------------------------------

const attempts = new Map<string, { count: number; resetAt: number }>()

function tooManyAttempts(key: string, now = Date.now()): boolean {
  const entry = attempts.get(key)
  if (!entry || entry.resetAt <= now) return false
  return entry.count >= MAX_ATTEMPTS
}

function recordAttempt(key: string, now = Date.now()): void {
  const entry = attempts.get(key)
  if (!entry || entry.resetAt <= now) {
    attempts.set(key, { count: 1, resetAt: now + ATTEMPT_WINDOW_MS })
    return
  }
  entry.count += 1
}

function clearAttempts(key: string): void {
  attempts.delete(key)
}

/** Drop expired counters. Called on the same sweep as the response cache. */
export function sweepAttempts(now = Date.now()): void {
  for (const [key, entry] of attempts) if (entry.resetAt <= now) attempts.delete(key)
}

// -----------------------------------------------------------------------------
// The gate
// -----------------------------------------------------------------------------

/** Paths that answer before the gate, because the platform needs them. */
const OPEN_PATHS = new Set(['/health'])

export class AccessGate {
  private readonly passphrase: string | undefined
  private readonly enforced: boolean

  constructor(config: AccessConfig) {
    this.passphrase = config.passphrase?.trim() || undefined
    this.enforced = config.enforced
  }

  /** Whether a passphrase is configured. Never reports the value. */
  get configured(): boolean {
    return this.passphrase !== undefined
  }

  /** Whether the gate is actually standing in front of anything. */
  get active(): boolean {
    return this.enforced
  }

  /**
   * Decide what happens to a request.
   *
   * Returns `{ allow: true }` to continue, or handles the response itself.
   */
  check(req: IncomingMessage, res: ServerResponse, pathname: string): AccessVerdict {
    if (!this.enforced) return { allow: true }
    if (OPEN_PATHS.has(pathname)) return { allow: true }

    // Fail closed. A deployment that forgot the variable is not a public one.
    if (!this.passphrase) {
      this.sendUnconfigured(res)
      return { allow: false, handled: true }
    }

    if (pathname === '/login') {
      void this.handleLogin(req, res)
      return { allow: false, handled: true }
    }

    if (pathname === '/logout') {
      this.clearCookie(res, req)
      redirect(res, '/login')
      return { allow: false, handled: true }
    }

    if (valid(cookieValue(req.headers.cookie, COOKIE), this.passphrase)) {
      return { allow: true }
    }

    // An unauthenticated API call gets JSON, not a login page: the client
    // fetches these, and an HTML body would surface as a parse error rather
    // than as "you are signed out".
    if (pathname.startsWith('/api/')) {
      res.writeHead(401, { 'content-type': 'application/json; charset=utf-8', ...noStore() })
      res.end(
        JSON.stringify({
          error: {
            code: 'unauthenticated',
            message: 'This session has expired.',
            impact: 'Reload the page and sign in again.',
          },
        }),
      )
      return { allow: false, handled: true }
    }

    redirect(res, `/login?next=${encodeURIComponent(pathname)}`)
    return { allow: false, handled: true }
  }

  private async handleLogin(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const secret = this.passphrase as string

    if (req.method === 'GET') {
      // Already signed in: no reason to ask again.
      if (valid(cookieValue(req.headers.cookie, COOKIE), secret)) return redirect(res, '/')
      return this.sendLoginPage(res, null)
    }

    if (req.method !== 'POST') {
      res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8', ...noStore() })
      res.end('Method not allowed')
      return
    }

    const key = clientKey(req)
    if (tooManyAttempts(key)) {
      res.writeHead(429, {
        'content-type': 'text/html; charset=utf-8',
        'retry-after': String(Math.ceil(ATTEMPT_WINDOW_MS / 1000)),
        ...noStore(),
      })
      res.end(loginPage('Too many attempts. Wait fifteen minutes and try again.', ''))
      return
    }

    const body = await readForm(req)
    const supplied = body.get('passphrase') ?? ''
    const next = safeNext(body.get('next'))

    if (!equal(supplied, secret)) {
      recordAttempt(key)
      // The same message whether the passphrase was wrong or empty, and the
      // same timing: nothing here confirms that a guess was close.
      console.warn(`[les:access] failed sign-in attempt`)
      this.sendLoginPage(res, 'That passphrase was not recognised.', 401)
      return
    }

    clearAttempts(key)
    res.writeHead(303, {
      location: next,
      'set-cookie': this.cookie(mint(secret), req),
      ...noStore(),
    })
    res.end()
  }

  private cookie(token: string, req: IncomingMessage): string {
    const attrs = [
      `${COOKIE}=${encodeURIComponent(token)}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
    ]
    // `Secure` on an http:// origin makes the cookie unsettable, which would
    // lock someone out of a plain-HTTP test deployment with no way to see why.
    if (isSecureRequest(req)) attrs.push('Secure')
    return attrs.join('; ')
  }

  private clearCookie(res: ServerResponse, req: IncomingMessage): void {
    const attrs = [`${COOKIE}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0']
    if (isSecureRequest(req)) attrs.push('Secure')
    res.setHeader('set-cookie', attrs.join('; '))
  }

  private sendLoginPage(res: ServerResponse, error: string | null, status = 200): void {
    const html = loginPage(error, '')
    res.writeHead(status, {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': LOGIN_CSP,
      'referrer-policy': 'same-origin',
      'x-content-type-options': 'nosniff',
      ...noStore(),
    })
    res.end(html)
  }

  private sendUnconfigured(res: ServerResponse): void {
    res.writeHead(503, {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': LOGIN_CSP,
      ...noStore(),
    })
    res.end(
      shell(
        'Access is not configured',
        `<p>This deployment has no access passphrase set, so it is refusing to serve
         anything rather than opening to the internet.</p>
         <p class="hint">Set <code>LES_ACCESS_PASSPHRASE</code> in the hosting
         platform's environment variables and redeploy. See
         <code>docs/DEPLOYMENT.md</code>.</p>`,
      ),
    )
  }
}

// -----------------------------------------------------------------------------
// Pages
// -----------------------------------------------------------------------------

function redirect(res: ServerResponse, location: string): void {
  res.writeHead(303, { location, ...noStore() })
  res.end()
}

const noStore = (): Record<string, string> => ({
  'cache-control': 'no-store, no-cache, must-revalidate',
  pragma: 'no-cache',
})

/**
 * Where to go after signing in.
 *
 * Only a same-site absolute path is accepted. Without this check the `next`
 * parameter is an open redirect: a link to our own login page that bounces the
 * reader somewhere else afterwards, wearing our domain in the address bar.
 */
function safeNext(raw: string | undefined): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//')) return '/'
  return raw
}

async function readForm(req: IncomingMessage, limitBytes = 4096): Promise<Map<string, string>> {
  const body = await new Promise<string>((resolve, reject) => {
    let size = 0
    const chunks: Uint8Array[] = []
    req.on('data', (chunk: Uint8Array) => {
      size += chunk.length
      if (size > limitBytes) {
        reject(new Error('Body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  }).catch(() => '')

  const params = new URLSearchParams(body)
  return new Map(params.entries())
}

const STYLE = `
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100dvh; display: grid; place-items: center;
    padding: 24px;
    font: 400 15px/1.55 -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, system-ui, sans-serif;
    background: #f4f7fb; color: #16191f;
  }
  main { width: 100%; max-width: 27rem; }
  .brand { display: flex; align-items: baseline; gap: 8px; margin-bottom: 4px; }
  .brand b { font-weight: 700; letter-spacing: 0.08em; font-size: 19px; }
  .brand span { font-weight: 400; font-size: 19px; color: #565e6d; }
  .tag { font-size: 10.5px; letter-spacing: 0.16em; text-transform: uppercase; color: #838b99; margin-bottom: 32px; }
  h1 { font-size: 17px; font-weight: 600; margin: 0 0 6px; }
  p { margin: 0 0 20px; color: #565e6d; font-size: 13.5px; }
  p.hint { font-size: 12.5px; color: #838b99; }
  label { display: block; font-size: 11px; letter-spacing: 0.06em; text-transform: uppercase; color: #838b99; margin-bottom: 7px; }
  input {
    width: 100%; height: 42px; padding: 0 13px; font-size: 15px; font-family: inherit;
    border: 0; border-radius: 9px; background: #fff; color: #16191f;
    box-shadow: 0 0 0 1px rgb(16 24 40 / 0.09), 0 1px 2px rgb(16 24 40 / 0.05);
  }
  input:focus { outline: 2px solid #0b6bd6; outline-offset: 1px; }
  button {
    width: 100%; height: 42px; margin-top: 14px; font: 500 15px inherit; font-family: inherit;
    border: 0; border-radius: 9px; background: #0b6bd6; color: #fff; cursor: pointer;
  }
  button:hover { background: #0957b3; }
  .error { color: #c93a31; font-size: 13px; margin: 14px 0 0; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px; }
  @media (prefers-color-scheme: dark) {
    body { background: #0b0e14; color: #e7ebf2; }
    .brand span, p { color: #a0a8b6; }
    input { background: #171b25; color: #e7ebf2; box-shadow: 0 0 0 1px rgb(255 255 255 / 0.09); }
  }
`

/** The policy for the gate's own pages, matching the one style block above. */
const LOGIN_CSP = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  "img-src 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
].join('; ')

function shell(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<title>LES | Markets</title>
<style>${STYLE}</style>
</head>
<body>
<main>
  <div class="brand"><b>LES</b><span>| Markets</span></div>
  <div class="tag">Clarity. Context. Capital.</div>
  <h1>${title}</h1>
  ${body}
</main>
</body>
</html>`
}

function loginPage(error: string | null, next: string): string {
  return shell(
    'Private access',
    `<p>This terminal is private. Enter the access passphrase to continue.</p>
     <form method="POST" action="/login">
       <input type="hidden" name="next" value="${escapeHtml(next)}">
       <label for="passphrase">Passphrase</label>
       <input id="passphrase" name="passphrase" type="password" autocomplete="current-password"
              autofocus required spellcheck="false" autocapitalize="off">
       <button type="submit">Sign in</button>
     </form>
     ${error ? `<p class="error">${escapeHtml(error)}</p>` : ''}`,
  )
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** Exported for tests: mint and verify without standing up a server. */
export const __testing = { mint, valid, sign, safeNext, equal, randomId: randomUUID }
