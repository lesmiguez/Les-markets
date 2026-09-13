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
    cache?: { storedAt: string; expiresAt: string; ageSeconds: number; policy: string }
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

  test('a cached response says how old it is, not merely that it is cached', async () => {
    // "cached: true" alone cannot distinguish two seconds from fifty minutes,
    // and that difference decides whether calling it live is honest.
    await get('/api/market/sectors')
    const { body } = await get<Envelope<unknown>>('/api/market/sectors')

    assert.ok(body.meta.cache, 'the age of the value travels with it')
    assert.ok(Date.parse(body.meta.cache.storedAt) > 0)
    assert.ok(
      Date.parse(body.meta.cache.expiresAt) > Date.parse(body.meta.cache.storedAt),
      'the window must be in the future of the retrieval',
    )
    assert.ok(body.meta.cache.ageSeconds >= 0)
    assert.equal(body.meta.cache.policy, 'marketStructure')
  })
})

describe('the cache reports what it is holding', () => {
  test('the declared policies are exposed with their reasoning', async () => {
    const { body } = await get<
      Envelope<{
        policies: Array<{ id: string; ttl: number; cadence: string; rationale: string }>
      }>
    >('/api/system/cache')

    const ids = body.data.policies.map((p) => p.id)
    for (const expected of ['quote', 'macroCurve', 'fundamentals', 'reference']) {
      assert.ok(ids.includes(expected), `${expected} is not declared`)
    }
    for (const policy of body.data.policies) {
      assert.ok(policy.ttl > 0)
      assert.ok(policy.rationale.length > 0, `${policy.id} has no stated reason`)
    }
  })

  test('each held entry names the request, the provider and the times', async () => {
    await get('/api/macro/curve')
    const { body } = await get<
      Envelope<{
        entries: Array<{
          key: string
          policy: string
          provider?: string
          status?: string
          storedAt: string
          expiresAt: string
          ageSeconds: number
        }>
      }>
    >('/api/system/cache')

    const curve = body.data.entries.find((e) => e.key === 'macro-curve')
    assert.ok(curve, 'the curve request must be identifiable, not just its endpoint')
    assert.equal(curve.policy, 'macroCurve')
    assert.ok(curve.provider, 'who supplied it')
    assert.ok(curve.status, 'what state the slot was in when it was stored')
    assert.ok(Date.parse(curve.storedAt) > 0)
    assert.ok(curve.ageSeconds >= 0)
  })

  test('a quarterly macro series is held longer than a daily one', async () => {
    // The window follows the release schedule: GDPC1 publishes four times a
    // year, DGS10 every business day.
    await get('/api/macro/series?id=GDPC1')
    await get('/api/macro/series?id=DGS10')

    const { body } =
      await get<Envelope<{ entries: Array<{ key: string; storedAt: string; expiresAt: string }> }>>(
        '/api/system/cache',
      )

    const window = (key: string): number => {
      const entry = body.data.entries.find((e) => e.key === key)
      assert.ok(entry, `${key} was not cached`)
      return Date.parse(entry.expiresAt) - Date.parse(entry.storedAt)
    }

    assert.ok(
      window('macro-series:GDPC1') > window('macro-series:DGS10'),
      'polling a quarterly release like a daily one is requests without information',
    )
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
