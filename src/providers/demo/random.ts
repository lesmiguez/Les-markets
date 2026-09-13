/**
 * Deterministic pseudo-randomness for the demo engine.
 *
 * Determinism matters more than statistical purity here. A given symbol must
 * produce the same history on every reload and on every machine, otherwise
 * the demo data contradicts itself between panels and the interface starts
 * looking broken rather than realistic.
 */

/** FNV-1a — small, fast, well-distributed for short keys. */
export function hashSeed(key: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

export interface Rng {
  /** Uniform in [0, 1). */
  next: () => number
  /** Uniform in [min, max). */
  range: (min: number, max: number) => number
  /** Integer in [min, max]. */
  int: (min: number, max: number) => number
  /** Standard normal via Box–Muller. */
  normal: () => number
  /** Normal with mean and standard deviation. */
  gauss: (mean: number, sd: number) => number
  /** Pick one element. */
  pick: <T>(items: readonly T[]) => T
  /** True with probability p. */
  chance: (p: number) => boolean
}

/** mulberry32 — 32-bit state, good enough for synthetic series. */
export function rng(seed: number | string): Rng {
  let state = (typeof seed === 'string' ? hashSeed(seed) : seed) >>> 0
  let spare: number | null = null

  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  const normal = (): number => {
    if (spare !== null) {
      const value = spare
      spare = null
      return value
    }
    let u = 0
    let v = 0
    let s = 0
    do {
      u = next() * 2 - 1
      v = next() * 2 - 1
      s = u * u + v * v
    } while (s === 0 || s >= 1)
    const mul = Math.sqrt((-2 * Math.log(s)) / s)
    spare = v * mul
    return u * mul
  }

  return {
    next,
    normal,
    range: (min, max) => min + next() * (max - min),
    int: (min, max) => Math.floor(min + next() * (max - min + 1)),
    gauss: (mean, sd) => mean + normal() * sd,
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T,
    chance: (p) => next() < p,
  }
}

/** Map a 0..1 value onto a range — used to derive stable company traits. */
export function lerpFrom(unit: number, min: number, max: number): number {
  return min + Math.min(1, Math.max(0, unit)) * (max - min)
}

/** Round to a fixed number of decimals without floating-point residue. */
export function round(value: number, decimals = 2): number {
  const factor = 10 ** decimals
  return Math.round(value * factor) / factor
}
