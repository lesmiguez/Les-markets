/**
 * A shared clock.
 *
 * One interval for the whole application rather than one per component.
 * Anything that displays elapsed time — the status bar clock, provenance ages,
 * "updated 4m ago" — reads this signal.
 */

import { signal, type ReadSignal } from './signal.ts'

const tick = signal(Date.now())

let timer: ReturnType<typeof setInterval> | null = null

export function startClock(intervalMs = 1000): () => void {
  if (timer) return () => {}
  timer = setInterval(() => tick.set(Date.now()), intervalMs)
  return () => {
    if (timer) clearInterval(timer)
    timer = null
  }
}

/** Current epoch milliseconds, updated on each tick. */
export const now: ReadSignal<number> = tick
