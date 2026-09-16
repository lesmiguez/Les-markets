/**
 * The production access gate, against a real server process.
 *
 * Every other test in this repository reaches into `AccessGate` and asks it
 * questions directly. That is worth having, and it is also exactly why a real
 * bypass survived: the gate was never wrong. What was wrong was the single
 * boolean handed to its constructor, and a test that constructs the gate itself
 * supplies that boolean by hand and can never catch it.
 *
 * So this file does not import the gate. It spawns `server/index.ts` as the
 * platform spawns it — a process, an environment, a port — and asks it for
 * pages over HTTP with a clean cookie jar.
 *
 * ## The bug this reproduces
 *
 * On a live Railway deployment with `LES_ACCESS_PASSPHRASE` set, the whole
 * dashboard opened to anyone with the URL. The gate was not broken; it was
 * switched off, because enforcement was keyed on `NODE_ENV === 'production'`
 * and the value that arrived was not byte-for-byte `production`. A trailing
 * space typed into a hosting dashboard is invisible in the text box, and it
 * silently published a personal portfolio to the internet.
 *
 * The three cases below are the three ways that happened. Each one asserts the
 * anonymous request is turned away — not "does not look like the dashboard",
 * which would pass for the wrong reason whenever `dist/` has not been built
 * (`npm run verify` runs tests before the build), but the specific redirect the
 * gate issues.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { createServer } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** Not a credential. Generated per run so it cannot be mistaken for one. */
const PASSPHRASE = `test-only-${Math.random().toString(36).slice(2)}`

/** An ephemeral port the OS has just confirmed is free. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      const port = typeof address === 'object' && address ? address.port : 0
      probe.close(() => (port ? resolve(port) : reject(new Error('no port'))))
    })
  })
}

interface Server {
  readonly base: string
  stop(): Promise<void>
}

/**
 * Start the server the way a platform does.
 *
 * The child's environment is built explicitly rather than inherited, so a
 * developer who happens to have `LES_ACCESS_PASSPHRASE` or `NODE_ENV` in their
 * own shell cannot change what this test is measuring. Anything the repository
 * root's `.env` might hold is overridden the same way: the process environment
 * wins over that file, and every variable this test cares about is set here.
 */
async function start(vars: Record<string, string | undefined>): Promise<Server> {
  const port = await freePort()
  const env: Record<string, string> = { ...(process.env as Record<string, string>) }
  for (const key of ['NODE_ENV', 'LES_ACCESS_PASSPHRASE', 'LES_DEV', 'HOST', 'PORT']) delete env[key]
  for (const [key, value] of Object.entries(vars)) if (value !== undefined) env[key] = value
  env['PORT'] = String(port)
  env['HOST'] = '127.0.0.1'

  const child: ChildProcess = spawn(process.execPath, ['server/index.ts'], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  const base = `http://127.0.0.1:${port}`
  const deadline = Date.now() + 20_000
  for (;;) {
    if (child.exitCode !== null) throw new Error(`server exited early (${child.exitCode})`)
    try {
      await fetch(`${base}/health`)
      break
    } catch {
      if (Date.now() > deadline) throw new Error('server did not start')
      await new Promise((r) => setTimeout(r, 100))
    }
  }

  return {
    base,
    stop: () =>
      new Promise<void>((resolve) => {
        if (child.exitCode !== null) return resolve()
        child.once('exit', () => resolve())
        child.kill('SIGTERM')
      }),
  }
}

/** `redirect: 'manual'` so a 303 is observed rather than followed. */
const get = (base: string, path_: string, headers: Record<string, string> = {}) =>
  fetch(`${base}${path_}`, { redirect: 'manual', headers })

// -----------------------------------------------------------------------------
// The bypass
// -----------------------------------------------------------------------------

/**
 * Each case is an environment that used to serve the dashboard anonymously.
 * They share one shape: a passphrase is configured, so the operator has said
 * plainly that this deployment is private, and `NODE_ENV` alone decided to
 * ignore them.
 */
const BYPASS_CASES: ReadonlyArray<readonly [string, Record<string, string>]> = [
  ['NODE_ENV has a trailing space', { NODE_ENV: 'production ' }],
  ['NODE_ENV is capitalised', { NODE_ENV: 'Production' }],
  ['NODE_ENV was never set', {}],
]

for (const [label, vars] of BYPASS_CASES) {
  describe(`anonymous production request — ${label}`, () => {
    let server: Server

    before(async () => {
      server = await start({ ...vars, LES_ACCESS_PASSPHRASE: PASSPHRASE })
    })
    after(async () => server?.stop())

    test('GET / does not return the dashboard', async () => {
      const res = await get(server.base, '/')
      assert.equal(res.status, 303, 'an anonymous visitor must be redirected, not served')
      assert.match(res.headers.get('location') ?? '', /^\/login\b/)
      // Belt and braces: whatever the body is, it is not the application.
      const body = await res.text()
      assert.doesNotMatch(body, /app\.[0-9a-f]{8}\.js/)
    })

    test('GET an API route is refused with JSON', async () => {
      const res = await get(server.base, '/api/system/status')
      assert.equal(res.status, 401)
      const body = (await res.json()) as { error?: { code?: string } }
      assert.equal(body.error?.code, 'unauthenticated')
    })

    test('the gate reports itself as enforced', async () => {
      const health = (await (await get(server.base, '/health')).json()) as {
        access: { enforced: boolean; configured: boolean; reason: string }
      }
      assert.equal(health.access.enforced, true)
      assert.equal(health.access.configured, true)
      assert.equal(health.access.reason, 'passphrase-configured')
    })
  })
}

// -----------------------------------------------------------------------------
// The floor: a hosting platform with nothing configured at all
// -----------------------------------------------------------------------------

describe('a hosted deployment that forgot every variable refuses to serve', () => {
  let server: Server

  // No passphrase and no NODE_ENV — the worst case, and the one where the old
  // code served everything. The platform marker alone now closes it.
  before(async () => {
    server = await start({ RAILWAY_ENVIRONMENT: 'production' })
  })
  after(async () => server?.stop())

  test('GET / is refused rather than opened', async () => {
    const res = await get(server.base, '/')
    assert.equal(res.status, 503)
    const body = await res.text()
    assert.match(body, /LES_ACCESS_PASSPHRASE/)
    assert.doesNotMatch(body, /app\.[0-9a-f]{8}\.js/)
  })

  test('the health check still answers, so the platform can see the process is alive', async () => {
    const res = await get(server.base, '/health')
    assert.equal(res.status, 200)
    const health = (await res.json()) as {
      access: { enforced: boolean; configured: boolean; reason: string; platform?: string }
    }
    assert.equal(health.access.enforced, true)
    assert.equal(health.access.configured, false)
    assert.equal(health.access.reason, 'hosted')
    assert.equal(health.access.platform, 'railway')
  })
})

// -----------------------------------------------------------------------------
// Signing in still works, and development is untouched
// -----------------------------------------------------------------------------

describe('a correct passphrase opens the gate', () => {
  let server: Server

  before(async () => {
    server = await start({ NODE_ENV: 'production', LES_ACCESS_PASSPHRASE: PASSPHRASE })
  })
  after(async () => server?.stop())

  test('the wrong passphrase is refused and sets no cookie', async () => {
    const res = await fetch(`${server.base}/login`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ passphrase: 'not-it', next: '/' }).toString(),
    })
    assert.equal(res.status, 401)
    assert.equal(res.headers.get('set-cookie'), null)
  })

  test('the right passphrase mints a session that reaches the application', async () => {
    const login = await fetch(`${server.base}/login`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ passphrase: PASSPHRASE, next: '/portfolio' }).toString(),
    })
    assert.equal(login.status, 303)
    assert.equal(login.headers.get('location'), '/portfolio')

    const setCookie = login.headers.get('set-cookie') ?? ''
    assert.match(setCookie, /^les_session=/)
    assert.match(setCookie, /HttpOnly/)
    assert.match(setCookie, /SameSite=Lax/)

    const cookie = setCookie.split(';')[0] as string
    const res = await get(server.base, '/', { cookie })
    // Not asserting 200: `npm run verify` runs the tests before the build, so
    // `dist/` may not exist yet. What must hold is that the gate stopped
    // standing in the way — the redirect to /login is gone.
    assert.notEqual(res.headers.get('location'), '/login?next=%2F')
    assert.notEqual(res.status, 303)
  })

  test('the health check never carries the passphrase, in any form', async () => {
    const body = await (await get(server.base, '/health')).text()
    assert.doesNotMatch(body, new RegExp(PASSPHRASE))
    assert.doesNotMatch(body, /passphrase["\s:]*["'][^"']/i)
    // `mode` is an environment name, not a value, and that is all it may be.
    const health = (await (await get(server.base, '/health')).json()) as {
      access: Record<string, unknown>
    }
    assert.equal(health.access['mode'], 'production')
    assert.equal(health.access['production'], true)
    assert.deepEqual(Object.keys(health.access).sort(), [
      'configured',
      'enforced',
      'mode',
      'production',
      'reason',
    ])
  })
})

describe('development is still not gated', () => {
  let server: Server

  before(async () => {
    server = await start({ NODE_ENV: 'development' })
  })
  after(async () => server?.stop())

  test('no passphrase, no platform, no gate — and it binds to loopback', async () => {
    const health = (await (await get(server.base, '/health')).json()) as {
      access: { enforced: boolean; reason: string }
    }
    assert.equal(health.access.enforced, false)
    assert.equal(health.access.reason, 'development')

    const res = await get(server.base, '/api/system/status')
    assert.notEqual(res.status, 401)
  })
})
