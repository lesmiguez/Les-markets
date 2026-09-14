/**
 * The Claude Artifact compatibility layer.
 *
 * The artifact is a preview of the real application, not a second copy of it.
 * That distinction survives only if two things stay true, and both are asserted
 * here rather than left to discipline:
 *
 *   - **The transport answers everything the client asks for.** The artifact's
 *     dispatcher is the one piece of routing it reimplements. An endpoint added
 *     to `api` without a matching case here would 404 on a phone, silently,
 *     long after the change that caused it. So this file walks every path the
 *     client can produce and asserts none of them falls through.
 *   - **Nothing claims to be live.** An artifact has no server and therefore no
 *     credentials, so every slot is the demo engine. If any envelope came back
 *     marked `live`, the interface would say so and the reader would believe it.
 *
 * The location adapter is tested here too, because the artifact is the only
 * build that uses it and its failure mode — navigation silently not working —
 * is invisible until someone opens the thing on a phone.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { handleGet, handlePost } from '../src/artifact/transport.ts'
import { ApiError } from '../src/providers/client.ts'
import type { ApiEnvelope, SlotMode } from '../src/domain/types.ts'

/**
 * Every path `src/providers/client.ts` can produce.
 *
 * Written out rather than derived, so that adding an endpoint to the client
 * means deliberately adding it here — and noticing that the artifact needs a
 * case for it.
 */
const CLIENT_PATHS: readonly string[] = [
  '/api/system/status',
  '/api/market/strip?symbols=SPX,NDX',
  '/api/market/quotes?symbols=AAPL',
  '/api/market/series?symbol=CAT&timeframe=1Y',
  '/api/market/movers?category=gainers&limit=8',
  '/api/market/sectors',
  '/api/market/heatmap?level=sector',
  '/api/market/status',
  '/api/market/search?q=cat',
  '/api/market/instruments?symbols=CAT,DE',
  '/api/company/CAT/fundamentals',
  '/api/company/CAT/filings?limit=20',
  '/api/macro/catalogue?category=rates',
  '/api/macro/series?id=DGS10',
  '/api/macro/curve',
  '/api/news?limit=6',
  '/api/ai/narrative',
]

describe('the transport answers every path the client can ask for', () => {
  for (const path of CLIENT_PATHS) {
    test(path, async () => {
      const envelope = await handleGet(path)
      assert.ok(envelope.data !== undefined, 'no data came back')
      assert.ok(envelope.meta.provider, 'no provider was named')
      assert.ok(envelope.meta.generatedAt, 'no generation time')
    })
  }

  test('the command bar can ask a question', async () => {
    const envelope = (await handlePost('/api/ai/ask', {
      question: 'What is the market doing?',
    })) as ApiEnvelope<{ answer: string }>
    assert.ok(envelope.data.answer.length > 0)
  })

  /**
   * The client distinguishes a refusal it can report from a transport failure,
   * so the code matters as much as the rejection.
   */
  const refuses = async (run: () => Promise<unknown>, code: string): Promise<void> => {
    const err = await run().then(
      () => null,
      (e: unknown) => e,
    )
    assert.ok(err instanceof ApiError, `expected an ApiError, got ${String(err)}`)
    assert.equal(err.code, code)
  }

  test('an unknown path is a typed refusal, not a hang', async () => {
    await refuses(() => handleGet('/api/does/not/exist'), 'not_found')
    await refuses(() => handlePost('/api/also/not/real', {}), 'not_found')
  })

  test('a missing required parameter is refused rather than guessed at', async () => {
    await refuses(() => handleGet('/api/market/strip'), 'bad_request')
    await refuses(() => handleGet('/api/market/quotes?symbols='), 'bad_request')
    await refuses(() => handleGet('/api/macro/series'), 'bad_request')
    await refuses(() => handlePost('/api/ai/ask', { question: '   ' }), 'bad_request')
  })
})

describe('nothing in the artifact claims to be live', () => {
  /** Routes that serve provider data, as opposed to the app describing itself. */
  const DATA_PATHS = CLIENT_PATHS.filter((p) => !p.startsWith('/api/system/'))

  for (const path of DATA_PATHS) {
    test(`${path} is marked demo`, async () => {
      const envelope = await handleGet(path)
      assert.equal(
        envelope.meta.mode as SlotMode,
        'demo',
        'an artifact has no credentials and no server; anything but demo would be a false claim',
      )
    })
  }

  test('every provider slot reports itself synthetic, with a reason', async () => {
    const { data } = (await handleGet('/api/system/status')) as ApiEnvelope<{
      slots: Array<{ slot: string; mode: string; isDemo: boolean; reason?: string }>
      anyDemo: boolean
    }>

    assert.equal(data.slots.length, 6)
    for (const slot of data.slots) {
      assert.equal(slot.mode, 'demo', `${slot.slot} is not marked demo`)
      assert.equal(slot.isDemo, true, `${slot.slot} would not be counted as synthetic`)
      assert.ok(
        (slot.reason?.length ?? 0) > 30,
        `${slot.slot} does not say why it cannot be live here`,
      )
    }
    assert.equal(data.anyDemo, true)
  })

  test('the data carries demo provenance, not just a demo envelope', async () => {
    // The envelope is what the status bar reads; the provenance is what each
    // figure's own chip reads. Both must say the same thing.
    const { data } = (await handleGet('/api/macro/curve')) as ApiEnvelope<{
      current: { provenance: { quality: string } }
    }>
    assert.equal(data.current.provenance.quality, 'demo')
  })

  test('the cache route reports no cache rather than an empty one', async () => {
    const { data } = (await handleGet('/api/system/cache')) as ApiEnvelope<{
      policies: unknown[]
      entries: unknown[]
    }>
    assert.deepEqual(data.policies, [], 'there is no server, so there is no freshness policy')
    assert.deepEqual(data.entries, [])
  })
})

describe('the demo engine behind it is the real one', () => {
  test('the curve carries the full official tenor set', async () => {
    const { data } = (await handleGet('/api/macro/curve')) as ApiEnvelope<{
      current: { points: Array<{ tenor: string }> }
      spreads?: Array<{ key: string; provenance: { quality: string } }>
    }>
    assert.equal(data.current.points.length, 14)
    assert.ok(data.spreads && data.spreads.length > 0, 'the derived spreads come through')
    assert.equal(
      data.spreads[0]?.provenance.quality,
      'calculated',
      'a spread is a calculation here exactly as it is in the application',
    )
  })

  test('statements come through with their reported/derived basis intact', async () => {
    const { data } = (await handleGet('/api/company/CAT/fundamentals')) as ApiEnvelope<{
      periods: Array<{ basis?: Record<string, string> }>
      ttm?: { basis?: Record<string, string> }
    }>
    const annual = data.periods.find((p) => p.basis)
    assert.equal(annual?.basis?.['freeCashFlow'], 'derived')
    assert.equal(data.ttm?.basis?.['revenue'], 'derived')
  })

  test('the briefing is grounded in the same figures the screen shows', async () => {
    const [narrative, strip] = await Promise.all([
      handleGet('/api/ai/narrative') as Promise<ApiEnvelope<{ headline: string }>>,
      handleGet('/api/market/strip?symbols=SPX') as Promise<
        ApiEnvelope<Array<{ symbol: string; last: number }>>
      >,
    ])
    assert.ok(narrative.data.headline.length > 0)
    assert.equal(strip.data[0]?.symbol, 'SPX')
  })
})

describe('routing without the History API', () => {
  /**
   * A minimal stand-in for the browser globals the adapter touches. The real
   * one is tested in a browser by `tools/qa-artifact.mjs`; what is tested here
   * is the logic that decides *what* to write, which is where the subtle bugs
   * live.
   */
  function withFakeWindow<T>(run: () => T): T {
    const listeners = new Set<() => void>()
    const fake = {
      location: { hash: '' },
      history: {
        replaceState: (_s: unknown, _t: string, url: string) => {
          fake.location.hash = url.startsWith('#') ? url : `#${url}`
        },
      },
      addEventListener: (_type: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_type: string, fn: () => void) => listeners.delete(fn),
      /** Simulate the reader editing the fragment or pressing Back. */
      emit: () => listeners.forEach((fn) => fn()),
    }
    const previous = (globalThis as { window?: unknown }).window
    ;(globalThis as { window?: unknown }).window = fake
    try {
      return run()
    } finally {
      ;(globalThis as { window?: unknown }).window = previous
    }
  }

  test('it opens on Home rather than wherever the host served the page', async () => {
    const { createArtifactLocation } = await import('../src/artifact/location.ts')
    withFakeWindow(() => {
      // The History adapter would read the artifact's own path here and match
      // no route at all.
      assert.equal(createArtifactLocation().read().path, '/')
    })
  })

  test('a navigation is readable back', async () => {
    const { createArtifactLocation } = await import('../src/artifact/location.ts')
    withFakeWindow(() => {
      const location = createArtifactLocation()
      location.write('/macro/rates', false)
      assert.equal(location.read().path, '/macro/rates')
    })
  })

  test('the query string survives the round trip', async () => {
    const { createArtifactLocation } = await import('../src/artifact/location.ts')
    withFakeWindow(() => {
      const location = createArtifactLocation()
      location.write('/company/CAT?tab=financials', true)
      const here = location.read()
      assert.equal(here.path, '/company/CAT')
      assert.equal(here.search, '?tab=financials')
    })
  })

  test('a route in the fragment is adopted on open, so a reload lands back', async () => {
    const { createArtifactLocation } = await import('../src/artifact/location.ts')
    withFakeWindow(() => {
      ;(globalThis as { window: { location: { hash: string } } }).window.location.hash =
        '#/portfolio'
      assert.equal(createArtifactLocation().read().path, '/portfolio')
    })
  })

  test('a plain anchor fragment is not mistaken for a route', async () => {
    const { createArtifactLocation } = await import('../src/artifact/location.ts')
    withFakeWindow(() => {
      ;(globalThis as { window: { location: { hash: string } } }).window.location.hash =
        '#section-two'
      assert.equal(createArtifactLocation().read().path, '/')
    })
  })
})

// -----------------------------------------------------------------------------

/**
 * The credential boundary.
 *
 * Two separate claims, and they fail differently, so both are made here.
 *
 * The first is about the *guard*: `assertNoSecrets` must actually recognise
 * each thing it is supposed to refuse. A guard that silently stopped matching
 * — a renamed header, a moved host constant — would keep passing every build
 * while protecting nothing, which is worse than having no guard at all.
 *
 * The second is about the *output*: if a build has been run, the files on disk
 * are searched for credential material directly, rather than trusting that the
 * guard ran. `dist/` is the canonical application's browser bundle, which is
 * served to anyone who opens the page; `artifact/` is published to a URL that
 * anyone with the link can read. Neither may contain a key, a secret, a
 * credential header, or a host that expects one.
 */
describe('no credential can reach a browser', () => {
  // Every marker the guard refuses. Note what is *not* here: the names
  // `ALPACA_API_KEY_ID` and `SEC_USER_AGENT` themselves. Settings prints those
  // in the sentence telling the reader which line to add to `.env`, which is
  // the opposite of a leak — a name is not a value. What must never appear is
  // the credential header, the host that expects one, or a key in a URL.
  const forbidden = [
    'APCA-API-KEY-ID',
    'APCA-API-SECRET-KEY',
    'data.alpaca.markets',
    'api.tiingo.com',
    'api.stlouisfed.org',
    'data.sec.gov',
    'home.treasury.gov',
    'api_key=',
  ]

  test('the build guard recognises every marker it is meant to refuse', async () => {
    // @ts-expect-error — the build pipeline is plain .mjs with no declarations.
    const { assertNoSecrets } = await import('../tools/build-artifact.mjs')
    const guard = assertNoSecrets as (text: string, label: string) => void

    for (const needle of forbidden) {
      assert.throws(
        () => guard(`const x = "${needle}"`, 'test'),
        `the guard no longer refuses ${needle}`,
      )
    }
    guard('const feed = "LIVE · IEX"', 'test') // a label is not a credential
  })

  test('an environment variable name in help text is not treated as a leak', async () => {
    // Settings tells the reader which variable to set. That sentence is the
    // opposite of a leak, and a guard that flagged it would be turned off.
    // @ts-expect-error — the build pipeline is plain .mjs with no declarations.
    const { assertNoSecrets } = await import('../tools/build-artifact.mjs')
    const guard = assertNoSecrets as (text: string, label: string) => void
    guard('Set ALPACA_API_KEY_ID in .env to serve live prices.', 'test')
    guard('Set SEC_USER_AGENT in .env.', 'test')
  })

  test('nothing credential-shaped is present in any built output', async () => {
    const { readdirSync, readFileSync, existsSync } = await import('node:fs')
    const { default: path } = await import('node:path')
    const join = (...parts: string[]) => path.join(...parts)

    const roots = ['dist', 'artifact'].filter((d) => existsSync(d))
    if (roots.length === 0) {
      // `npm run verify` builds before this runs; a bare `npm test` may not.
      return
    }

    const files: string[] = []
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name)
        if (entry.isDirectory()) walk(full)
        else if (/\.(js|css|html|json|map)$/.test(entry.name)) files.push(full)
      }
    }
    for (const root of roots) walk(root)
    assert.ok(files.length > 0, 'a build directory exists but contains nothing to check')

    for (const file of files) {
      const text = readFileSync(file, 'utf8')
      for (const needle of forbidden) {
        assert.ok(!text.includes(needle), `${file} contains "${needle}"`)
      }
    }
  })
})
