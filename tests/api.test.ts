/**
 * API route tests.
 *
 * Runs the real server on a scratch port and exercises it over HTTP. The
 * properties under test are the ones a client depends on: every response is an
 * envelope that declares its provider mode, malformed input is rejected rather
 * than passed through to a provider, and the static handler cannot be talked
 * into serving a file outside the build directory.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PORT = 4399
const BASE = `http://127.0.0.1:${PORT}`

let server: ReturnType<typeof spawn> | null = null

interface Envelope<T> {
  data: T
  meta: {
    provider: string
    mode: 'live' | 'demo' | 'degraded'
    generatedAt: string
    cached?: boolean
  }
}

async function get<T>(pathname: string): Promise<{ status: number; body: T }> {
  const response = await fetch(`${BASE}${pathname}`)
  const body = (await response.json().catch(() => null)) as T
  return { status: response.status, body }
}

before(async () => {
  server = spawn(process.execPath, [path.join(ROOT, 'server', 'index.ts')], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', NODE_ENV: 'test' },
    stdio: 'ignore',
  })

  // Poll until the port answers rather than sleeping a fixed interval.
  const deadline = Date.now() + 20_000
  for (;;) {
    try {
      await fetch(`${BASE}/api/system/build`)
      return
    } catch {
      if (Date.now() > deadline) throw new Error('server did not start within 20s')
      await new Promise((resolve) => setTimeout(resolve, 120))
    }
  }
})

after(() => {
  server?.kill('SIGTERM')
})

describe('envelopes', () => {
  test('every data route declares its provider mode', async () => {
    const routes = [
      '/api/market/strip?symbols=SPX,NDX',
      '/api/market/quotes?symbols=CAT',
      '/api/market/series?symbol=CAT&timeframe=1Y',
      '/api/market/movers?category=gainers',
      '/api/market/sectors',
      '/api/market/heatmap?level=sector',
      '/api/market/status',
      '/api/macro/curve',
      '/api/macro/catalogue?category=rates',
      '/api/news?limit=3',
      '/api/company/CAT/fundamentals',
      '/api/company/CAT/filings?limit=3',
      '/api/ai/narrative',
    ]

    for (const route of routes) {
      const { status, body } = await get<Envelope<unknown>>(route)
      assert.equal(status, 200, `${route} returned ${status}`)
      assert.ok(body.data !== undefined, `${route} has no data`)
      assert.ok(
        ['live', 'stale', 'degraded', 'demo', 'unconfigured'].includes(body.meta?.mode),
        `${route} has no provider mode`,
      )
      assert.ok(body.meta.provider, `${route} does not name its provider`)
    }
  })

  test('system status enumerates every provider slot', async () => {
    const { body } = await get<
      Envelope<{
        slots: Array<{ slot: string; mode: string }>
        anyDemo: boolean
        secrets: Record<string, boolean>
      }>
    >('/api/system/status')
    const slots = body.data.slots.map((s) => s.slot)
    for (const expected of ['market', 'fundamentals', 'macro', 'news', 'filings', 'ai']) {
      assert.ok(slots.includes(expected), `${expected} missing from status`)
    }
    assert.equal(body.data.anyDemo, true, 'with nothing configured, every slot is synthetic')
  })

  test('the status route reports whether secrets are present, never their values', async () => {
    const { body } = await get<Envelope<{ secrets: Record<string, unknown> }>>('/api/system/status')
    for (const [key, value] of Object.entries(body.data.secrets)) {
      assert.equal(typeof value, 'boolean', `${key} leaked something other than a presence flag`)
    }
  })

  test('repeated requests are served from cache', async () => {
    await get('/api/market/sectors')
    const { body } = await get<Envelope<unknown>>('/api/market/sectors')
    assert.equal(body.meta.cached, true)
  })
})

describe('input validation', () => {
  test('a missing required parameter is a 400, not a 500', async () => {
    assert.equal((await get('/api/market/strip')).status, 400)
    assert.equal((await get('/api/market/quotes')).status, 400)
    assert.equal((await get('/api/market/series')).status, 400)
    assert.equal((await get('/api/macro/series')).status, 400)
  })

  test('an invalid enumeration value is rejected', async () => {
    assert.equal((await get('/api/market/series?symbol=CAT&timeframe=17Y')).status, 400)
    assert.equal((await get('/api/market/movers?category=wildcards')).status, 400)
    assert.equal((await get('/api/market/heatmap?level=galaxy')).status, 400)
  })

  test('a malformed symbol is rejected rather than passed to a provider', async () => {
    for (const symbol of ['../../etc/passwd', '<script>', 'A'.repeat(50), 'CAT;DROP']) {
      const { status } = await get(
        `/api/market/series?symbol=${encodeURIComponent(symbol)}&timeframe=1Y`,
      )
      assert.equal(status, 400, `"${symbol}" was not rejected`)
    }
  })

  test('a symbol list is filtered rather than rejected wholesale', async () => {
    const { status, body } = await get<Envelope<Array<{ symbol: string }>>>(
      '/api/market/quotes?symbols=CAT,<bad>,DE',
    )
    assert.equal(status, 200)
    assert.deepEqual(
      body.data.map((q) => q.symbol).sort(),
      ['CAT', 'DE'],
      'valid symbols are served and invalid ones dropped',
    )
  })

  test('limits are clamped rather than trusted', async () => {
    const { body } = await get<Envelope<unknown[]>>(
      '/api/market/movers?category=gainers&limit=99999',
    )
    assert.ok(body.data.length <= 50, `returned ${body.data.length} rows`)

    const negative = await get<Envelope<unknown[]>>('/api/market/movers?category=gainers&limit=-5')
    assert.ok(negative.body.data.length > 0, 'a nonsense limit falls back to the default')
  })

  test('an unknown API route is a 404 with a typed error body', async () => {
    const { status, body } = await get<{ error: { code: string; message: string } }>(
      '/api/does/not/exist',
    )
    assert.equal(status, 404)
    assert.equal(body.error.code, 'not_found')
  })

  test('a provider failure is a 502 that states the impact', async () => {
    const { status, body } = await get<{ error: { code: string; impact?: string } }>(
      '/api/company/NOTREAL/fundamentals',
    )
    assert.equal(status, 502)
    assert.equal(body.error.code, 'provider_failed')
    assert.ok(body.error.impact?.includes('Other panels are unaffected'))
  })

  test('search tolerates an empty query', async () => {
    const { status, body } = await get<Envelope<unknown[]>>('/api/market/search?q=')
    assert.equal(status, 200)
    assert.deepEqual(body.data, [])
  })
})

describe('the ask endpoint', () => {
  test('answers a question with typed claims', async () => {
    const response = await fetch(`${BASE}/api/ai/ask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question: 'Why are bonds selling off?' }),
    })
    assert.equal(response.status, 200)
    const body = (await response.json()) as Envelope<{ answer: Array<{ kind: string }> }>
    assert.ok(body.data.answer.length > 0)
    for (const claim of body.data.answer) {
      assert.ok(['fact', 'calculation', 'interpretation', 'hypothesis'].includes(claim.kind))
    }
  })

  test('rejects an empty question and malformed JSON', async () => {
    const empty = await fetch(`${BASE}/api/ai/ask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question: '   ' }),
    })
    assert.equal(empty.status, 400)

    const malformed = await fetch(`${BASE}/api/ai/ask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: 'not json at all',
    })
    assert.equal(malformed.status, 400)
  })

  test('a GET on the ask route is not a valid route', async () => {
    assert.equal((await get('/api/ai/ask')).status, 404)
  })
})

describe('static serving', () => {
  test('unknown paths fall through to the application shell for deep links', async () => {
    const response = await fetch(`${BASE}/company/CAT`)
    assert.equal(response.status, 200)
    assert.ok(response.headers.get('content-type')?.includes('text/html'))
  })

  test('the shell sets a restrictive content security policy', async () => {
    const response = await fetch(`${BASE}/`)
    const csp = response.headers.get('content-security-policy') ?? ''
    assert.ok(csp.includes("default-src 'self'"))
    assert.ok(csp.includes("frame-ancestors 'none'"))
    assert.ok(
      !csp.includes('unsafe-inline'),
      'no inline script or style is used, so none is permitted',
    )
  })

  test('path traversal cannot escape the build directory', async () => {
    for (const attempt of [
      '/../package.json',
      '/../../etc/passwd',
      '/..%2f..%2fpackage.json',
      '/%2e%2e/%2e%2e/package.json',
    ]) {
      const response = await fetch(`${BASE}${attempt}`)
      const text = await response.text()
      assert.ok(
        !text.includes('"name": "les-markets"') && !text.includes('root:x:'),
        `${attempt} escaped the build directory`,
      )
    }
  })

  test('hashed assets are marked immutable and the shell is not cached', async () => {
    const shell = await fetch(`${BASE}/`)
    assert.ok(shell.headers.get('cache-control')?.includes('no-store'))

    const html = await shell.text()
    const asset = /src="\/(app\.[0-9a-f]{8}\.js)"/.exec(html)?.[1]
    assert.ok(asset, 'the shell must reference a content-hashed bundle')

    const response = await fetch(`${BASE}/${asset}`)
    assert.equal(response.status, 200)
    assert.ok(response.headers.get('cache-control')?.includes('immutable'))
    assert.ok(response.headers.get('x-content-type-options') === 'nosniff')
  })

  test('an unsupported method is rejected', async () => {
    const response = await fetch(`${BASE}/`, { method: 'DELETE' })
    assert.equal(response.status, 405)
  })
})
