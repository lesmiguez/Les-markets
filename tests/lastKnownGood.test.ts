/**
 * Last-known-good and the slot state machine.
 *
 * The product promise this file defends: LES | Markets never implies that
 * synthetic data is live, and never silently substitutes it. When a live
 * provider fails there is an order of preference — the last real observation
 * first, the demo engine only as a labelled last resort — and every state is
 * distinguishable by the caller.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { LastKnownGoodStore } from '../src/providers/lastKnownGood.ts'
import { ProviderRegistry, type RegistryConfig } from '../src/providers/registry.ts'
import { ProviderError } from '../src/providers/types.ts'
import type { YieldCurveSet } from '../src/domain/types.ts'

const ALL_AUTO = {
  market: 'auto',
  fundamentals: 'auto',
  macro: 'auto',
  news: 'auto',
  filings: 'auto',
  ai: 'auto',
} as const

const config = (overrides: Partial<RegistryConfig> = {}): RegistryConfig => ({
  modes: { ...ALL_AUTO },
  treasuryEnabled: false,
  ...overrides,
})

/** A recognisable real curve, so a demo substitution cannot masquerade as it. */
const realCurve = (date: string): YieldCurveSet => ({
  current: {
    date,
    points: [{ tenor: '10Y', years: 10, yield: 4.62 }],
    provenance: {
      provider: 'U.S. Department of the Treasury',
      source: 'Daily Treasury Par Yield Curve Rates',
      retrievedAt: `${date}T16:00:00.000Z`,
      asOf: `${date}T00:00:00.000Z`,
      quality: 'eod',
    },
  },
  comparisons: {},
})

describe('last-known-good store', () => {
  test('returns what was remembered, with the original retrieval time', () => {
    const store = new LastKnownGoodStore()
    const at = new Date('2026-09-13T16:00:00.000Z')
    store.remember('macro::curve', { yield: 4.62 }, 'U.S. Treasury', at)

    const hit = store.recall<{ yield: number }>('macro::curve')
    assert.equal(hit?.value.yield, 4.62)
    assert.equal(hit?.retrievedAt, '2026-09-13T16:00:00.000Z')
    assert.equal(hit?.provider, 'U.S. Treasury')
  })

  test('a value past its useful age is discarded rather than served', () => {
    const store = new LastKnownGoodStore({ maxAgeMs: 60_000 })
    const at = new Date('2026-09-13T16:00:00.000Z')
    store.remember('k', 1, 'p', at)

    assert.equal(store.recall('k', at.getTime() + 30_000)?.value, 1)
    assert.equal(store.recall('k', at.getTime() + 90_000), null)
    assert.equal(store.size, 0, 'an expired entry is dropped, not left to accumulate')
  })

  test('keys are per request, so one company cannot serve another company', () => {
    const store = new LastKnownGoodStore()
    store.remember('fundamentals::CAT', { revenue: 67_000 }, 'SEC EDGAR')
    assert.equal(store.recall('fundamentals::DE'), null)
  })

  test('retention is bounded, evicting the least recently written', () => {
    const store = new LastKnownGoodStore({ maxEntries: 2 })
    store.remember('a', 1, 'p')
    store.remember('b', 2, 'p')
    store.remember('c', 3, 'p')

    assert.equal(store.recall('a'), null, 'the oldest entry was evicted')
    assert.equal(store.recall('b')?.value, 2)
    assert.equal(store.recall('c')?.value, 3)
  })

  test('re-writing a key refreshes its position in the eviction order', () => {
    const store = new LastKnownGoodStore({ maxEntries: 2 })
    store.remember('a', 1, 'p')
    store.remember('b', 2, 'p')
    store.remember('a', 10, 'p') // 'a' is now the most recent
    store.remember('c', 3, 'p')

    assert.equal(store.recall('b'), null)
    assert.equal(store.recall('a')?.value, 10)
  })

  test('forget clears by prefix', () => {
    const store = new LastKnownGoodStore()
    store.remember('macro::a', 1, 'p')
    store.remember('macro::b', 2, 'p')
    store.remember('market::c', 3, 'p')

    store.forget('macro::')
    assert.equal(store.recall('macro::a'), null)
    assert.equal(store.recall('market::c')?.value, 3)
  })
})

describe('degradation order of preference', () => {
  test('a failure after a success serves the real observation, marked stale', async () => {
    const registry = new ProviderRegistry(config({ fredApiKey: 'test-key' }))

    const first = await registry.execute('macro', 'yieldCurve', async () => realCurve('2026-09-11'))
    assert.equal(first.meta.mode, 'live')

    const second = await registry.execute('macro', 'yieldCurve', async (provider) => {
      if (provider.identity.id === 'demo') return provider.yieldCurve()
      throw new ProviderError({
        code: 'test',
        message: 'Treasury unreachable',
        provider: 'U.S. Treasury',
        impact: 'The curve cannot be refreshed.',
      })
    })

    assert.equal(second.meta.mode, 'stale')
    assert.equal(
      second.data.current.date,
      '2026-09-11',
      'the real observation is served, not a synthetic replacement',
    )
    assert.equal(
      second.data.current.provenance.quality,
      'eod',
      'a stale real value keeps its own quality — it did not become demo data',
    )
    assert.ok(second.meta.servedFrom, 'the reader must be able to see how old this is')
    assert.ok(second.meta.degradedReason?.includes('Treasury unreachable'))

    const macro = registry.status().find((s) => s.slot === 'macro')
    assert.equal(macro?.mode, 'stale')
    assert.equal(macro?.isDemo, false, 'stale is not synthetic, and must not be counted as such')
  })

  test('a failure with nothing retained falls to demo, and says so', async () => {
    const registry = new ProviderRegistry(config({ fredApiKey: 'test-key' }))

    const envelope = await registry.execute('macro', 'yieldCurve', async (provider) => {
      if (provider.identity.id === 'demo') return provider.yieldCurve()
      throw new Error('cold start, upstream down')
    })

    assert.equal(envelope.meta.mode, 'degraded')
    assert.ok(envelope.meta.degradedReason?.includes('cold start'))
    assert.equal(registry.status().find((s) => s.slot === 'macro')?.isDemo, true)
  })

  test('retained values are per request key, not per slot', async () => {
    const registry = new ProviderRegistry(config({ fredApiKey: 'test-key' }))

    await registry.execute('macro', 'series:DGS10', async () => realCurve('2026-09-11'))

    // A different request fails and has nothing of its own retained: it must
    // degrade rather than serve DGS10's curve under another name.
    const other = await registry.execute('macro', 'series:CPIAUCSL', async (provider) => {
      if (provider.identity.id === 'demo') return provider.yieldCurve()
      throw new Error('down')
    })
    assert.equal(other.meta.mode, 'degraded')
  })

  test('recovery clears stale and returns the slot to live', async () => {
    const registry = new ProviderRegistry(config({ fredApiKey: 'test-key' }))

    await registry.execute('macro', 'yieldCurve', async () => realCurve('2026-09-11'))
    await registry.execute('macro', 'yieldCurve', async (provider) => {
      if (provider.identity.id === 'demo') return provider.yieldCurve()
      throw new Error('blip')
    })
    assert.equal(registry.status().find((s) => s.slot === 'macro')?.mode, 'stale')

    const recovered = await registry.execute('macro', 'yieldCurve', async () =>
      realCurve('2026-09-14'),
    )
    assert.equal(recovered.meta.mode, 'live')
    assert.equal(registry.status().find((s) => s.slot === 'macro')?.mode, 'live')
  })

  test('an unconfigured slot never claims to be live or stale', async () => {
    const registry = new ProviderRegistry(config())
    const envelope = await registry.execute('macro', 'yieldCurve', (p) => p.yieldCurve())
    assert.equal(envelope.meta.mode, 'unconfigured')
    assert.ok(
      envelope.meta.degradedReason?.includes('FRED_API_KEY'),
      'the reader is told exactly what is missing',
    )
  })
})
