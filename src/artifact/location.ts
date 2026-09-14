/**
 * Location adapter for the Claude Artifact build.
 *
 * The History API is wrong here for two independent reasons, and either alone
 * would break navigation:
 *
 *  1. **The page is not at `/`.** An artifact is served from a path the host
 *     chooses. The router would read that path on boot, match no route, and
 *     open on "not found" instead of Home.
 *  2. **`pushState` may be refused.** The page runs inside a sandboxed frame,
 *     and some sandbox configurations throw a SecurityError on any attempt to
 *     change the URL. A router that depends on the write succeeding stops
 *     navigating the first time it doesn't.
 *
 * So the route lives in this module instead, and is mirrored into the fragment
 * — `#/macro/rates` — which is the one part of the URL a framed page can always
 * write. That mirror is what makes the browser's back button work inside the
 * artifact, and what lets a reload land back where the reader was.
 */

import type { LocationAdapter } from '../core/router.ts'

const HOME = '/'

/** Read a route out of the fragment, if there is one worth reading. */
function fromHash(): string | null {
  try {
    const raw = window.location.hash.replace(/^#/, '')
    // Only a path — a bare `#section` fragment is not a route.
    return raw.startsWith('/') ? raw : null
  } catch {
    return null
  }
}

export function createArtifactLocation(initial = HOME): LocationAdapter {
  let current = fromHash() ?? initial
  /** Set while this adapter is writing, so its own hashchange is ignored. */
  let writing = false

  return {
    read() {
      const url = new URL(current, 'http://les.local')
      return { path: url.pathname, search: url.search, hash: url.hash }
    },

    write(target, replace) {
      current = target
      writing = true
      try {
        const next = `#${target}`
        // `replaceState` keeps a redirect (Macro defaulting to Rates, say) out
        // of the history stack, so one press of Back leaves rather than
        // stepping through a redirect the reader never chose.
        if (replace) window.history.replaceState(null, '', next)
        else window.location.hash = target
      } catch {
        /* The fragment could not be written; `current` is still authoritative. */
      } finally {
        // Cleared on a later task: the hashchange event this write may have
        // queued has not been delivered yet.
        setTimeout(() => {
          writing = false
        }, 0)
      }
    },

    subscribe(onChange) {
      const onHashChange = (): void => {
        if (writing) return
        const next = fromHash()
        if (next && next !== current) {
          current = next
          onChange()
        }
      }
      window.addEventListener('hashchange', onHashChange)
      return () => window.removeEventListener('hashchange', onHashChange)
    },
  }
}
