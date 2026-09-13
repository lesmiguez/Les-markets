/**
 * A minimal push-based reactive core.
 *
 * Why hand-rolled: this application renders dense, frequently-ticking
 * financial data. A virtual DOM diff on every quote tick is wasted work — we
 * want a price change to touch exactly one text node. Signals give us that
 * with roughly a hundred lines and no dependency.
 *
 * Semantics
 *   signal(v)    — a readable/writable cell. Call it to read (and subscribe).
 *   computed(fn) — a derived cell, recomputed when its dependencies change.
 *   effect(fn)   — a side effect re-run when its dependencies change. May
 *                  return a cleanup function.
 *   batch(fn)    — coalesce many writes into a single notification pass.
 *   untrack(fn)  — read without subscribing.
 */

export type Dispose = () => void

interface EffectNode {
  run: () => void
  deps: Set<Set<EffectNode>>
  cleanups: Dispose[]
  disposed: boolean
  /** Effects run in creation order within a flush, which keeps DOM writes stable. */
  seq: number
}

export interface ReadSignal<T> {
  (): T
  /** Read without creating a dependency. */
  peek: () => T
}

export interface WriteSignal<T> extends ReadSignal<T> {
  set: (next: T) => void
  update: (fn: (current: T) => T) => void
}

let currentEffect: EffectNode | null = null
let currentScope: Dispose[] | null = null
let batchDepth = 0
let seqCounter = 0
const pending = new Set<EffectNode>()

function unsubscribe(node: EffectNode): void {
  for (const dep of node.deps) dep.delete(node)
  node.deps.clear()
  const { cleanups } = node
  node.cleanups = []
  for (let i = cleanups.length - 1; i >= 0; i--) {
    try {
      cleanups[i]?.()
    } catch (err) {
      reportEffectError(err)
    }
  }
}

function flush(): void {
  // Snapshot and clear before running: an effect may schedule further work.
  let guard = 0
  while (pending.size > 0) {
    if (++guard > 100) {
      reportEffectError(new Error('reactive flush did not settle after 100 passes'))
      pending.clear()
      break
    }
    const batchToRun = [...pending].sort((a, b) => a.seq - b.seq)
    pending.clear()
    for (const node of batchToRun) {
      if (!node.disposed) node.run()
    }
  }
}

function notify(subs: Set<EffectNode>): void {
  if (subs.size === 0) return
  for (const node of subs) pending.add(node)
  if (batchDepth === 0) flush()
}

function reportEffectError(err: unknown): void {
  // Never let one broken panel take down the terminal.
  console.error('[les:reactive]', err)
}

export function signal<T>(initial: T, equals: (a: T, b: T) => boolean = Object.is): WriteSignal<T> {
  let value = initial
  const subs = new Set<EffectNode>()

  const read = (() => {
    if (currentEffect) {
      subs.add(currentEffect)
      currentEffect.deps.add(subs)
    }
    return value
  }) as WriteSignal<T>

  read.peek = () => value
  read.set = (next: T) => {
    if (equals(value, next)) return
    value = next
    notify(subs)
  }
  read.update = (fn: (current: T) => T) => read.set(fn(value))

  return read
}

export function effect(fn: () => void | Dispose): Dispose {
  const node: EffectNode = {
    deps: new Set(),
    cleanups: [],
    disposed: false,
    seq: seqCounter++,
    run: () => {
      if (node.disposed) return
      unsubscribe(node)
      const prevEffect = currentEffect
      const prevScope = currentScope
      currentEffect = node
      currentScope = node.cleanups
      try {
        const cleanup = fn()
        if (typeof cleanup === 'function') node.cleanups.push(cleanup)
      } catch (err) {
        reportEffectError(err)
      } finally {
        currentEffect = prevEffect
        currentScope = prevScope
      }
    },
  }

  node.run()

  const dispose: Dispose = () => {
    if (node.disposed) return
    node.disposed = true
    pending.delete(node)
    unsubscribe(node)
  }

  currentScope?.push(dispose)
  return dispose
}

export function computed<T>(
  fn: () => T,
  equals: (a: T, b: T) => boolean = Object.is,
): ReadSignal<T> {
  let initialised = false
  const cell = signal<T>(undefined as T, equals)
  effect(() => {
    const next = fn()
    if (!initialised) {
      initialised = true
      // Bypass the equality check for the very first value so `undefined`
      // initial state cannot swallow a legitimate `undefined` result.
      cell.update(() => next)
    } else {
      cell.set(next)
    }
  })
  const read = (() => cell()) as ReadSignal<T>
  read.peek = cell.peek
  return read
}

export function batch<T>(fn: () => T): T {
  batchDepth++
  try {
    return fn()
  } finally {
    batchDepth--
    if (batchDepth === 0) flush()
  }
}

export function untrack<T>(fn: () => T): T {
  const prev = currentEffect
  currentEffect = null
  try {
    return fn()
  } finally {
    currentEffect = prev
  }
}

/** Register a teardown with the enclosing effect or root scope. */
export function onCleanup(fn: Dispose): void {
  currentScope?.push(fn)
}

/**
 * Create an ownership scope. Everything reactive created inside is disposed
 * together — this is how a view unmounts without leaking timers or listeners.
 *
 * The scope is also detached from dependency tracking. Without that, building a
 * view inside an enclosing effect would subscribe *that* effect to every signal
 * the view happens to read during construction — and the first data arrival
 * would tear the whole view down and rebuild it, forever. Ownership and
 * tracking are separate concerns, and this function owns without tracking.
 */
export function createRoot<T>(fn: (dispose: Dispose) => T): { value: T; dispose: Dispose } {
  const cleanups: Dispose[] = []
  const prevScope = currentScope
  const prevEffect = currentEffect
  currentScope = cleanups
  currentEffect = null

  let disposed = false
  const dispose: Dispose = () => {
    if (disposed) return
    disposed = true
    for (let i = cleanups.length - 1; i >= 0; i--) {
      try {
        cleanups[i]?.()
      } catch (err) {
        reportEffectError(err)
      }
    }
    cleanups.length = 0
  }

  try {
    return { value: fn(dispose), dispose }
  } finally {
    currentScope = prevScope
    currentEffect = prevEffect
  }
}

/** True when a value is a signal-like accessor. */
export function isAccessor<T>(v: unknown): v is () => T {
  return typeof v === 'function'
}

/** Resolve a value that may be a plain value or an accessor. */
export function resolve<T>(v: T | (() => T)): T {
  return typeof v === 'function' ? (v as () => T)() : v
}
