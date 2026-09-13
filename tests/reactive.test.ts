/**
 * Reactive core tests.
 *
 * The core is small, which means a subtle bug in it is invisible everywhere
 * and fatal somewhere. The regression that motivated most of this file: a
 * scope that owned its children but did not detach from dependency tracking
 * subscribed the *enclosing* effect to everything a view read while being
 * built — so the first data arrival tore the view down and rebuilt it, and
 * the rebuild subscribed again, forever.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import {
  batch,
  computed,
  createRoot,
  effect,
  onCleanup,
  signal,
  untrack,
} from '../src/core/signal.ts'

describe('signal', () => {
  test('reads and writes', () => {
    const count = signal(0)
    assert.equal(count(), 0)
    count.set(5)
    assert.equal(count(), 5)
    count.update((n) => n + 1)
    assert.equal(count(), 6)
  })

  test('peek reads without subscribing', () => {
    const count = signal(0)
    let runs = 0
    effect(() => {
      runs++
      count.peek()
    })
    count.set(1)
    assert.equal(runs, 1, 'peek must not create a dependency')
  })

  test('setting an equal value does not notify', () => {
    const count = signal(1)
    let runs = 0
    effect(() => {
      runs++
      count()
    })
    count.set(1)
    assert.equal(runs, 1)
    count.set(2)
    assert.equal(runs, 2)
  })

  test('a custom equality function is honoured', () => {
    const point = signal({ x: 1 }, (a, b) => a.x === b.x)
    let runs = 0
    effect(() => {
      runs++
      point()
    })
    point.set({ x: 1 })
    assert.equal(runs, 1, 'structurally equal values must not re-run effects')
    point.set({ x: 2 })
    assert.equal(runs, 2)
  })
})

describe('effect', () => {
  test('runs immediately and on dependency change', () => {
    const count = signal(0)
    const seen: number[] = []
    effect(() => {
      seen.push(count())
    })
    count.set(1)
    count.set(2)
    assert.deepEqual(seen, [0, 1, 2])
  })

  test('tracks dependencies dynamically', () => {
    const toggle = signal(true)
    const a = signal('a')
    const b = signal('b')
    const seen: string[] = []

    effect(() => {
      seen.push(toggle() ? a() : b())
    })
    assert.deepEqual(seen, ['a'])

    b.set('b2')
    assert.equal(seen.length, 1, 'b was not read on the last run, so it is not a dependency')

    toggle.set(false)
    assert.deepEqual(seen, ['a', 'b2'])

    a.set('a2')
    assert.equal(seen.length, 2, 'a is no longer a dependency')
  })

  test('disposal stops further runs', () => {
    const count = signal(0)
    let runs = 0
    const dispose = effect(() => {
      runs++
      count()
    })
    count.set(1)
    dispose()
    count.set(2)
    assert.equal(runs, 2)
  })

  test('a returned cleanup runs before each re-run and on disposal', () => {
    const count = signal(0)
    const log: string[] = []
    const dispose = effect(() => {
      const value = count()
      log.push(`run:${value}`)
      return () => log.push(`cleanup:${value}`)
    })

    count.set(1)
    dispose()
    assert.deepEqual(log, ['run:0', 'cleanup:0', 'run:1', 'cleanup:1'])
  })

  test('an effect that throws does not take down the caller', () => {
    const count = signal(0)
    assert.doesNotThrow(() => {
      effect(() => {
        if (count() > 0) throw new Error('panel exploded')
      })
      count.set(1)
    })
  })

  test('one broken effect does not stop the others in the same flush', () => {
    const count = signal(0)
    let good = 0
    effect(() => {
      if (count() > 0) throw new Error('boom')
    })
    effect(() => {
      count()
      good++
    })
    count.set(1)
    assert.equal(good, 2, 'a failing panel must not freeze the rest of the terminal')
  })
})

describe('computed', () => {
  test('derives and updates', () => {
    const price = signal(100)
    const shares = signal(10)
    const value = computed(() => price() * shares())

    assert.equal(value(), 1000)
    price.set(110)
    assert.equal(value(), 1100)
  })

  test('chains', () => {
    const base = signal(2)
    const doubled = computed(() => base() * 2)
    const quadrupled = computed(() => doubled() * 2)
    assert.equal(quadrupled(), 8)
    base.set(3)
    assert.equal(quadrupled(), 12)
  })

  test('an undefined first value is not swallowed by the equality check', () => {
    const source = signal<number | undefined>(undefined)
    const derived = computed(() => source())
    assert.equal(derived(), undefined)
    source.set(1)
    assert.equal(derived(), 1)
  })
})

describe('batch', () => {
  test('coalesces writes into one notification', () => {
    const a = signal(1)
    const b = signal(2)
    let runs = 0

    effect(() => {
      a()
      b()
      runs++
    })
    assert.equal(runs, 1)

    batch(() => {
      a.set(10)
      b.set(20)
    })
    assert.equal(runs, 2, 'two writes in a batch are one re-render')
  })

  test('returns the inner value', () => {
    assert.equal(
      batch(() => 42),
      42,
    )
  })

  test('flushes even if the body throws', () => {
    const a = signal(1)
    let runs = 0
    effect(() => {
      a()
      runs++
    })

    assert.throws(() =>
      batch(() => {
        a.set(2)
        throw new Error('mid-batch failure')
      }),
    )
    a.set(3)
    assert.ok(runs >= 2, 'a thrown batch must not leave the system permanently un-flushed')
  })
})

describe('untrack', () => {
  test('reads without subscribing', () => {
    const tracked = signal(0)
    const hidden = signal(0)
    let runs = 0

    effect(() => {
      runs++
      tracked()
      untrack(() => hidden())
    })

    hidden.set(1)
    assert.equal(runs, 1)
    tracked.set(1)
    assert.equal(runs, 2)
  })
})

describe('createRoot', () => {
  test('disposes everything created inside it', () => {
    const count = signal(0)
    let runs = 0
    let cleaned = 0

    const root = createRoot(() => {
      effect(() => {
        runs++
        count()
      })
      onCleanup(() => {
        cleaned++
      })
      return 'view'
    })

    assert.equal(root.value, 'view')
    count.set(1)
    assert.equal(runs, 2)

    root.dispose()
    count.set(2)
    assert.equal(runs, 2, 'effects owned by a disposed scope must stop')
    assert.equal(cleaned, 1)
  })

  test('disposal is idempotent', () => {
    let cleaned = 0
    const root = createRoot(() => {
      onCleanup(() => {
        cleaned++
      })
    })
    root.dispose()
    root.dispose()
    assert.equal(cleaned, 1)
  })

  test('does NOT subscribe the enclosing effect to what it reads', () => {
    // The regression. Building a view inside the router's effect reads many
    // signals; if those reads leak into the router effect, the first data
    // arrival re-runs it, which rebuilds the view, which reads again — an
    // unbounded rebuild loop that presents as a permanently blank panel.
    const data = signal<string | null>(null)
    let outerRuns = 0
    let innerBuilds = 0
    const roots: Array<{ dispose: () => void }> = []

    effect(() => {
      outerRuns++
      const root = createRoot(() => {
        innerBuilds++
        // A view reading a resource signal during construction.
        return data()
      })
      roots.push(root)
    })

    assert.equal(outerRuns, 1)
    assert.equal(innerBuilds, 1)

    data.set('loaded')

    assert.equal(outerRuns, 1, 'the enclosing effect must not re-run when the view’s data arrives')
    assert.equal(innerBuilds, 1, 'the view must not be rebuilt')

    for (const root of roots) root.dispose()
  })

  test('effects created inside a root still track normally', () => {
    const data = signal(0)
    const seen: number[] = []
    const root = createRoot(() => {
      effect(() => {
        seen.push(data())
      })
    })

    data.set(1)
    assert.deepEqual(
      seen,
      [0, 1],
      'detaching from tracking must not break effects inside the scope',
    )
    root.dispose()
  })

  test('nested roots dispose independently', () => {
    let outer = 0
    let inner = 0
    const root = createRoot(() => {
      onCleanup(() => {
        outer++
      })
      return createRoot(() => {
        onCleanup(() => {
          inner++
        })
      })
    })

    root.value.dispose()
    assert.equal(inner, 1)
    assert.equal(outer, 0)

    root.dispose()
    assert.equal(outer, 1)
  })
})

describe('flush safety', () => {
  test('an effect writing its own dependency does not hang the process', () => {
    const count = signal(0)
    assert.doesNotThrow(() => {
      effect(() => {
        if (count() < 500) count.set(count.peek() + 1)
      })
    })
    assert.ok(count.peek() > 0)
  })
})
