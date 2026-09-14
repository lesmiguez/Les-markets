/**
 * Entry point for the Claude Artifact build.
 *
 * The canonical entry point is `src/app.ts`, and this is deliberately almost
 * identical to it. The whole of the difference is three lines of wiring, done
 * before the application boots:
 *
 *   1. the API transport answers in-process from the demo engine instead of
 *      fetching `/api` from a server that does not exist here
 *   2. the route lives in the page rather than in the History API
 *   3. the appearance is seeded from the artifact host's own theme, so the
 *      preview opens in dark mode for a reader whose Claude is in dark mode
 *
 * After that, `mountApp` runs the same application: the same views, the same
 * charts, the same stylesheets, the same persistence layer. Nothing in
 * `src/views`, `src/panels`, `src/charts`, `src/calc`, `src/domain` or
 * `src/styles` knows this build exists, which is the point — a preview that
 * forked the interface would be a second product to maintain, and would be
 * wrong about the first one within a month.
 */

import { store } from '../persistence/store.ts'
import { mountApp } from '../shell/app.ts'
import { setApiTransport } from '../providers/client.ts'
import { artifactTransport } from './transport.ts'
import { createArtifactLocation } from './location.ts'

/**
 * Adopt the reader's Claude appearance, once.
 *
 * The artifact host stamps `data-theme` on the root element when the reader has
 * chosen light or dark explicitly, and stamps nothing when they are following
 * their system. The application then writes its own stored preference over the
 * top, which on a first visit means forcing light on someone reading in dark.
 *
 * So on a first visit — and only then — the host's answer becomes the starting
 * value. After that the application's own Appearance control in Settings is
 * authoritative, because it is the reader's explicit choice about this product.
 */
function seedAppearance(): void {
  const stamped = document.documentElement.dataset['theme']
  const hosted = stamped === 'dark' || stamped === 'light' ? stamped : 'system'

  // False on a first open, and on a viewer with storage blocked — in both cases
  // adopting the host's answer is exactly the right default.
  if (!hasStoredTheme()) store.setTheme(hosted)
}

function hasStoredTheme(): boolean {
  try {
    const raw = window.localStorage.getItem('les.markets.state')
    return typeof raw === 'string' && raw.includes('"theme"')
  } catch {
    // Storage unavailable: nothing was stored, so there is nothing to preserve.
    return false
  }
}

async function boot(): Promise<void> {
  const host = document.getElementById('app')
  if (!host) throw new Error('#app host element is missing')

  setApiTransport(artifactTransport)

  try {
    await store.load()
  } catch (err) {
    // A corrupt document must not prevent the terminal from opening.
    console.error('[les] failed to load stored state', err)
  }

  seedAppearance()
  mountApp(host, { location: createArtifactLocation() })

  document.documentElement.classList.add('is-ready')
}

void boot().catch((err: unknown) => {
  console.error('[les] boot failed', err)
  const host = document.getElementById('app')
  if (host) {
    host.innerHTML = `
      <div class="boot-error">
        <h1>LES | Markets could not start</h1>
        <p>${err instanceof Error ? err.message : 'An unexpected error occurred.'}</p>
        <p class="boot-error-hint">This is the artifact preview. The canonical application is unaffected.</p>
      </div>`
  }
})
