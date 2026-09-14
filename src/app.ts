/**
 * Entry point.
 *
 * Loads persisted state before the first render so the interface never flashes
 * default settings and then reshuffles into the user's own.
 */

import { store } from './persistence/store.ts'
import { mountApp } from './shell/app.ts'
import { importAccountView } from './views/importAccount.ts'

async function boot(): Promise<void> {
  const host = document.getElementById('app')
  if (!host) throw new Error('#app host element is missing')

  try {
    await store.load()
  } catch (err) {
    // A corrupt document must not prevent the terminal from opening.
    console.error('[les] failed to load stored state', err)
  }

  // Account import is a capability of the installed application, not of the
  // published preview. See `AppCapabilities`.
  mountApp(host, { capabilities: { accountImport: () => importAccountView() } })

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
        <p class="boot-error-hint">Reload the page. If this persists, the client bundle may be out of date — rebuild with <code>npm run build</code>.</p>
      </div>`
  }
})
