/**
 * Freshness policy and cache metadata.
 *
 * The product promises that a reader can always answer, for any number on
 * screen: where did it come from, when was it observed, and when did LES |
 * Markets retrieve it? A cache is where that promise usually breaks — a value
 * held for fifty minutes is served under the same label as one fetched two
 * seconds ago, because nothing downstream knows the difference.
 *
 * So every entry carries its own provenance, and the window it is held for is
 * matched to how often the source actually publishes rather than to a single
 * number applied to everything.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { TtlCache } from '../server/cache.ts'
import {
  FRESHNESS,
  freshnessPolicies,
  macroSeriesTtl,
  ttlFor,
  type DataClass,
} from '../server/freshness.ts'

describe('the policy is declared, not improvised', () => {
  test('every class has a positive window and an argument for it', () => {
    for (const policy of freshnessPolicies()) {
      assert.ok(policy.ttl > 0, `${policy.id} has no window`)
      assert.ok(
        policy.cadence.length > 0,
        `${policy.id} does not say how often the source publishes`,
      )
      assert.ok(policy.rationale.length > 40, `${policy.id} does not say why this number`)
    }
  })

  test('the window follows the publication cadence, not a house default', () => {
    // A quote changes continuously; a set of financial statements changes four
    // times a year. Holding both for the same interval is wrong twice over.
    assert.ok(FRESHNESS.quote.ttl < FRESHNESS.series.ttl)
    assert.ok(FRESHNESS.series.ttl < FRESHNESS.macroCurve.ttl)
    assert.ok(FRESHNESS.macroCurve.ttl < FRESHNESS.fundamentals.ttl)
    assert.ok(FRESHNESS.fundamentals.ttl < FRESHNESS.reference.ttl)
  })

  test('an override replaces the declared window', () => {
    assert.equal(ttlFor('quote'), FRESHNESS.quote.ttl)
    assert.equal(ttlFor('quote', { quote: 60 }), 60)
    assert.equal(ttlFor('news', { quote: 60 }), FRESHNESS.news.ttl)
  })

  test('a class id matches the key it is filed under', () => {
    for (const [id, policy] of Object.entries(FRESHNESS)) {
      assert.equal(policy.id, id as DataClass)
    }
  })
})

describe('a macro series is only as fresh as its own release schedule', () => {
  test('a quarterly release is not polled like a daily one', () => {
    // Asking FRED hourly for a quarterly GDP figure is 2,190 requests a year
    // for four new numbers.
    assert.ok(macroSeriesTtl('quarterly') > macroSeriesTtl('monthly'))
    assert.ok(macroSeriesTtl('monthly') > macroSeriesTtl('weekly'))
    assert.ok(macroSeriesTtl('weekly') > macroSeriesTtl('daily'))
  })

  test('an unknown frequency falls back to the declared default', () => {
    assert.equal(macroSeriesTtl(undefined), FRESHNESS.macroSeries.ttl)
  })

  test('an explicit override still wins', () => {
    assert.equal(macroSeriesTtl('quarterly', { macroSeries: 90 }), 90)
  })
})

describe('cache entries carry their own provenance', () => {
  const options = {
    ttlSeconds: 60,
    policy: 'quote',
    describe: (value: { provider: string; mode: string; asOf: string }) => ({
      provider: value.provider,
      status: value.mode,
      observedAt: value.asOf,
    }),
  }
  const value = {
    provider: 'U.S. Department of the Treasury',
    mode: 'live',
    asOf: '2026-09-11T00:00:00.000Z',
  }

  test('a stored entry records who supplied it, when, and until when', async () => {
    const cache = new TtlCache()
    const result = await cache.wrap('curve', options, async () => value)

    assert.equal(result.cached, false)
    assert.equal(result.meta.key, 'curve', 'the request identity, not just the endpoint')
    assert.equal(result.meta.policy, 'quote')
    assert.equal(result.meta.provider, 'U.S. Department of the Treasury')
    assert.equal(result.meta.status, 'live')
    assert.equal(result.meta.observedAt, '2026-09-11T00:00:00.000Z')
    assert.ok(Date.parse(result.meta.storedAt) > 0)
    assert.equal(
      Date.parse(result.meta.expiresAt) - Date.parse(result.meta.storedAt),
      60_000,
      'the window is exactly the one the policy asked for',
    )
  })

  test('a served entry reports the retrieval time of the value, not of the request', async () => {
    const cache = new TtlCache()
    const first = await cache.wrap('curve', options, async () => value)
    await new Promise((resolve) => setTimeout(resolve, 20))
    const second = await cache.wrap('curve', options, async () => ({ ...value, mode: 'never' }))

    assert.equal(second.cached, true)
    assert.equal(
      second.meta.storedAt,
      first.meta.storedAt,
      'a forty-minute-old value must not report the moment it was handed over',
    )
    assert.equal(second.value.mode, 'live', 'the compute did not run')
  })

  test('an expired entry is recomputed and re-dated', async () => {
    const cache = new TtlCache()
    let calls = 0
    const compute = async (): Promise<number> => ++calls

    const first = await cache.wrap('k', { ttlSeconds: 0.02, policy: 'quote' }, compute)
    await new Promise((resolve) => setTimeout(resolve, 40))
    const second = await cache.wrap('k', { ttlSeconds: 0.02, policy: 'quote' }, compute)

    assert.equal(second.value, 2)
    assert.equal(second.cached, false)
    assert.notEqual(second.meta.storedAt, first.meta.storedAt)
  })

  test('concurrent callers share one computation and one set of metadata', async () => {
    const cache = new TtlCache()
    let calls = 0
    const compute = async (): Promise<number> => {
      calls++
      await new Promise((resolve) => setTimeout(resolve, 10))
      return calls
    }

    const [a, b, c] = await Promise.all([
      cache.wrap('burst', { ttlSeconds: 60, policy: 'quote' }, compute),
      cache.wrap('burst', { ttlSeconds: 60, policy: 'quote' }, compute),
      cache.wrap('burst', { ttlSeconds: 60, policy: 'quote' }, compute),
    ])

    assert.equal(calls, 1, 'a rate-limited provider must see one request, not three')
    assert.equal(a.meta.storedAt, b.meta.storedAt)
    assert.equal(b.meta.storedAt, c.meta.storedAt)
  })

  test('a value with no provenance simply has none recorded', async () => {
    const cache = new TtlCache()
    const result = await cache.wrap('plain', { ttlSeconds: 60, policy: 'reference' }, async () => 7)

    assert.equal(result.meta.provider, undefined)
    assert.equal(result.meta.observedAt, undefined)
    assert.equal(result.meta.policy, 'reference')
  })

  test('a failed computation is not cached, and does not block the retry', async () => {
    const cache = new TtlCache()
    let attempts = 0
    const compute = async (): Promise<string> => {
      attempts++
      if (attempts === 1) throw new Error('upstream down')
      return 'recovered'
    }

    await assert.rejects(() => cache.wrap('k', { ttlSeconds: 60, policy: 'quote' }, compute))
    const second = await cache.wrap('k', { ttlSeconds: 60, policy: 'quote' }, compute)
    assert.equal(second.value, 'recovered')
  })
})

describe('what the cache is holding can be inspected', () => {
  test('entries come back newest first', async () => {
    const cache = new TtlCache()
    await cache.wrap('a', { ttlSeconds: 60, policy: 'quote' }, async () => 1)
    await new Promise((resolve) => setTimeout(resolve, 5))
    await cache.wrap('b', { ttlSeconds: 60, policy: 'news' }, async () => 2)

    const described = cache.describe()
    assert.equal(described.length, 2)
    assert.equal(described[0]?.key, 'b')
    assert.equal(described[1]?.policy, 'quote')
  })

  test('invalidating by prefix leaves everything else alone', async () => {
    const cache = new TtlCache()
    await cache.wrap('macro:a', { ttlSeconds: 60, policy: 'macroSeries' }, async () => 1)
    await cache.wrap('macro:b', { ttlSeconds: 60, policy: 'macroSeries' }, async () => 2)
    await cache.wrap('quote:c', { ttlSeconds: 60, policy: 'quote' }, async () => 3)

    cache.invalidate('macro:')
    assert.deepEqual(
      cache.describe().map((e) => e.key),
      ['quote:c'],
    )
  })

  test('sweeping drops expired entries rather than letting them accumulate', async () => {
    const cache = new TtlCache()
    await cache.wrap('short', { ttlSeconds: 0.01, policy: 'quote' }, async () => 1)
    await cache.wrap('long', { ttlSeconds: 60, policy: 'quote' }, async () => 2)

    await new Promise((resolve) => setTimeout(resolve, 30))
    cache.sweep()

    assert.equal(cache.size, 1)
    assert.equal(cache.describe()[0]?.key, 'long')
  })
})
