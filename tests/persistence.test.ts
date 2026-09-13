/**
 * Persistence tests.
 *
 * This data has no backup beyond the browser it lives in, so the properties
 * that matter are: a corrupt or partial document degrades field by field
 * rather than wiping the user's work, a newer schema is never silently
 * downgraded, and thesis history is append-only.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { defaultState, migrate, SCHEMA_VERSION, emptyThesis } from '../src/persistence/schema.ts'
import { MemoryAdapter } from '../src/persistence/adapter.ts'
import { AppStore } from '../src/persistence/store.ts'

describe('migration', () => {
  test('a null document yields defaults', () => {
    const result = migrate(null)
    assert.equal(result.state.version, SCHEMA_VERSION)
    assert.ok(result.state.watchlists.length > 0, 'a new terminal ships with sensible lists')
  })

  test('a current document round-trips unchanged', () => {
    const original = defaultState()
    original.lots = [{ id: 'l1', symbol: 'CAT', shares: 100, costBasis: 250 }]
    const result = migrate(JSON.parse(JSON.stringify(original)) as unknown)
    assert.equal(result.migratedFrom, null)
    assert.deepEqual(result.state.lots, original.lots)
  })

  test('an unversioned document is merged onto defaults, not discarded', () => {
    const legacy = { lots: [{ id: 'l1', symbol: 'DE', shares: 50, costBasis: 400 }] }
    const result = migrate(legacy)
    assert.equal(result.state.version, SCHEMA_VERSION)
    assert.equal(result.state.lots.length, 1, 'the user’s positions must survive a migration')
    assert.ok(result.state.watchlists.length > 0, 'missing sections fall back to defaults')
  })

  test('a newer schema is refused rather than mangled', () => {
    const future = { ...defaultState(), version: SCHEMA_VERSION + 5 }
    const result = migrate(future)
    assert.equal(result.state.version, SCHEMA_VERSION)
    assert.ok(result.warnings.length > 0, 'the user has to be told their data was not touched')
    assert.ok(result.warnings[0]?.includes('newer version'))
  })

  test('malformed sections degrade individually', () => {
    const broken = {
      version: SCHEMA_VERSION,
      settings: { density: 'compact' },
      watchlists: 'not an array',
      lots: [
        { id: 'good', symbol: 'CAT', shares: 10, costBasis: 100 },
        { id: 'bad', shares: 'lots' },
        null,
      ],
      research: 42,
    }
    const result = migrate(broken)
    assert.equal(result.state.settings.density, 'compact', 'valid settings survive')
    assert.equal(result.state.settings.confirmDestructive, true, 'missing settings take defaults')
    assert.ok(
      Array.isArray(result.state.watchlists),
      'a broken section falls back rather than throwing',
    )
    assert.equal(result.state.lots.length, 1, 'only well-formed lots are kept')
    assert.deepEqual(result.state.research, {})
  })

  test('never throws, whatever it is handed', () => {
    for (const input of [undefined, 0, 'string', [], true, { version: 'x' }]) {
      assert.doesNotThrow(() => migrate(input))
    }
  })

  test('recent symbols are capped', () => {
    const many = {
      version: SCHEMA_VERSION,
      recentSymbols: Array.from({ length: 100 }, (_, i) => `S${i}`),
    }
    assert.equal(migrate(many).state.recentSymbols.length, 12)
  })
})

describe('store', () => {
  const freshStore = async (): Promise<AppStore> => {
    const store = new AppStore(new MemoryAdapter())
    await store.load()
    return store
  }

  test('loads defaults and reports ready', async () => {
    const store = await freshStore()
    assert.equal(store.isReady(), true)
    assert.ok(store.snapshot().watchlists.length > 0)
  })

  test('watchlist membership is idempotent', async () => {
    const store = await freshStore()
    const id = store.snapshot().watchlists[0]?.id as string
    const before = store.snapshot().watchlists[0]?.entries.length ?? 0

    store.addToWatchlist(id, 'NEW')
    store.addToWatchlist(id, 'NEW')
    assert.equal(store.snapshot().watchlists[0]?.entries.length, before + 1)

    store.removeFromWatchlist(id, 'NEW')
    assert.equal(store.snapshot().watchlists[0]?.entries.length, before)
  })

  test('symbols are normalised to upper case', async () => {
    const store = await freshStore()
    const id = store.createWatchlist('Test')
    store.addToWatchlist(id, 'cat')
    const list = store.snapshot().watchlists.find((w) => w.id === id)
    assert.equal(list?.entries[0]?.symbol, 'CAT')
  })

  test('deleting the active watchlist moves the selection', async () => {
    const store = await freshStore()
    const id = store.createWatchlist('Temporary')
    assert.equal(store.snapshot().activeWatchlistId, id)
    store.deleteWatchlist(id)
    assert.notEqual(store.snapshot().activeWatchlistId, id)
    assert.ok(store.snapshot().activeWatchlistId, 'some list stays selected')
  })

  test('watchlistsContaining finds every list holding a symbol', async () => {
    const store = await freshStore()
    const a = store.createWatchlist('A')
    const b = store.createWatchlist('B')
    store.addToWatchlist(a, 'XOM')
    store.addToWatchlist(b, 'XOM')
    const lists = store.watchlistsContaining('xom').map((w) => w.id)
    assert.ok(lists.includes(a) && lists.includes(b))
  })

  test('lots are added, updated and removed', async () => {
    const store = await freshStore()
    const id = store.addLot({ symbol: 'cat', shares: 100, costBasis: 250 })
    assert.equal(store.snapshot().lots[0]?.symbol, 'CAT')

    store.updateLot(id, { shares: 150 })
    assert.equal(store.snapshot().lots[0]?.shares, 150)

    store.removeLot(id)
    assert.equal(store.snapshot().lots.length, 0)
  })

  test('thesis edits record what changed, and never discard the previous text', async () => {
    const store = await freshStore()
    store.updateThesis('CAT', { thesis: 'First view' })
    store.updateThesis('CAT', { thesis: 'Revised view' }, 'Guidance cut')

    const history = store.historyFor('CAT')
    assert.equal(history.length, 2)

    const latest = history[0]
    assert.equal(latest?.reason, 'Guidance cut')
    assert.equal(latest?.changes[0]?.field, 'thesis')
    assert.equal(
      latest?.changes[0]?.from,
      'First view',
      'the prior text has to survive or the thesis cannot be audited',
    )
    assert.equal(latest?.changes[0]?.to, 'Revised view')
    assert.equal(store.thesisFor('CAT').thesis, 'Revised view')
  })

  test('a no-op thesis write records no revision', async () => {
    const store = await freshStore()
    store.updateThesis('CAT', { thesis: 'Same' })
    store.updateThesis('CAT', { thesis: 'Same' })
    assert.equal(store.historyFor('CAT').length, 1)
  })

  test('thesis status is part of the record', async () => {
    const store = await freshStore()
    store.setThesisStatus('DE', 'buy')
    assert.equal(store.thesisFor('DE').status, 'buy')
  })

  test('recent symbols move to the front without duplicating', async () => {
    const store = await freshStore()
    store.noteVisit('CAT')
    store.noteVisit('DE')
    store.noteVisit('CAT')
    assert.deepEqual(store.snapshot().recentSymbols.slice(0, 2), ['CAT', 'DE'])
  })

  test('export and import round-trip the whole document', async () => {
    const store = await freshStore()
    store.addLot({ symbol: 'CAT', shares: 100, costBasis: 250 })
    store.updateThesis('CAT', { thesis: 'Cycle trough' })
    const exported = store.export()

    const restored = new AppStore(new MemoryAdapter())
    await restored.load()
    const result = await restored.import(exported)

    assert.equal(result.ok, true)
    assert.equal(restored.snapshot().lots.length, 1)
    assert.equal(restored.thesisFor('CAT').thesis, 'Cycle trough')
  })

  test('importing rubbish fails cleanly and leaves state intact', async () => {
    const store = await freshStore()
    store.addLot({ symbol: 'CAT', shares: 1, costBasis: 1 })
    const result = await store.import('{ not json')
    assert.equal(result.ok, false)
    assert.ok(result.error)
    assert.equal(store.snapshot().lots.length, 1, 'a failed import must not destroy existing data')
  })

  test('writes reach the adapter', async () => {
    const adapter = new MemoryAdapter()
    const store = new AppStore(adapter)
    await store.load()
    store.addLot({ symbol: 'CAT', shares: 10, costBasis: 100 })
    await store.flush()

    const raw = await adapter.get<{ lots: unknown[] }>('state')
    assert.equal(raw?.lots.length, 1)
  })

  test('reset returns to defaults', async () => {
    const store = await freshStore()
    store.addLot({ symbol: 'CAT', shares: 10, costBasis: 100 })
    await store.reset()
    assert.equal(store.snapshot().lots.length, 0)
  })
})

test('emptyThesis provides every section', () => {
  const thesis = emptyThesis('CAT')
  for (const key of [
    'thesis',
    'bullCase',
    'baseCase',
    'bearCase',
    'catalysts',
    'risks',
    'valuation',
    'openQuestions',
    'notes',
  ] as const) {
    assert.equal(typeof thesis[key], 'string')
  }
  assert.equal(thesis.symbol, 'CAT')
  assert.equal(thesis.status, 'none')
})
