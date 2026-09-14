/**
 * LES | Markets — Claude Artifact build.
 *
 *   node tools/build-artifact.mjs   (npm run build:artifact)
 *
 * Produces `artifact/` — the three files a Claude Artifact is published from:
 *
 *   index.html   the page, with the stylesheet inlined and the boot shell
 *   app.js       the same application bundle, from `src/artifact/main.ts`
 *   app.css      the same design system, in the same cascade order
 *
 * It shares the CSS cascade and the minifier with `tools/build.mjs` rather than
 * repeating them, so the preview cannot drift from the product's own styling —
 * a reordered stylesheet or a new token file reaches both builds at once.
 *
 * Three differences from the canonical build, and only three:
 *
 *  - the entry is `src/artifact/main.ts`, which swaps the API transport and the
 *    location adapter before booting the unchanged application
 *  - asset references are relative (`app.js`), because an artifact is not
 *    served from the root of its origin
 *  - the page is content only — no doctype, no <html>, no <head> — because the
 *    artifact host supplies that wrapper
 */

import { mkdir, rm, readFile, writeFile, rename } from 'node:fs/promises'
import path from 'node:path'

import { ROOT, bundleCss, run } from './build.mjs'

const OUT = path.join(ROOT, 'artifact')

/**
 * The page.
 *
 * The inline script is the same first-paint appearance read the canonical
 * application does, for the same reason: without it the page flashes light
 * while a 190 kB bundle parses, which on a phone is long enough to see. It
 * prefers the reader's stored LES appearance and falls back to whatever theme
 * the artifact host stamped on the root element.
 */
const page = (buildId) => `<title>LES | Markets</title>
<meta name="description" content="LES | Markets — a personal capital-markets intelligence terminal. Clarity. Context. Capital." />

<link rel="stylesheet" href="app.css" />

<script>
  ;(function () {
    try {
      // Keep in step with PREFIX in persistence/adapter.ts and DOCUMENT_KEY in
      // persistence/store.ts. A drift here is harmless — the read fails and the
      // host's own theme stands.
      var raw = localStorage.getItem('les.markets.state')
      var stored = raw ? JSON.parse(raw).settings.theme : null
      var hosted = document.documentElement.dataset.theme
      var theme =
        stored === 'light' || stored === 'dark' || stored === 'system'
          ? stored
          : hosted === 'dark' || hosted === 'light'
            ? hosted
            : 'system'
      document.documentElement.dataset.theme = theme
      document.documentElement.dataset.density = 'default'
      document.documentElement.style.colorScheme = theme === 'system' ? 'light dark' : theme
    } catch (_) {
      /* The application sets its own appearance a moment later. */
    }
  })()
</script>

<div id="app">
  <!--
    First-paint shell. Replaced by the application on boot; present so the
    window is never an empty rectangle while the bundle parses.
  -->
  <div class="boot">
    <div class="boot-brand">
      <span class="boot-les">LES</span>
      <span class="boot-rule"></span>
      <span class="boot-markets">Markets</span>
    </div>
    <div class="boot-tagline">Clarity. Context. Capital.</div>
    <div class="boot-bar"><span></span></div>
  </div>
</div>

<noscript>
  <div class="boot-error">
    <h1>LES | Markets requires JavaScript</h1>
    <p>The terminal renders its charts and tables on the client.</p>
  </div>
</noscript>

<script type="module" src="app.js"></script>
<!-- artifact build ${buildId} -->
`

export async function buildArtifact({ minify = true, quiet = false } = {}) {
  const started = Date.now()
  await rm(OUT, { recursive: true, force: true })
  await mkdir(OUT, { recursive: true })

  const bunArgs = [
    'build',
    'src/artifact/main.ts',
    '--outfile',
    'artifact/app.build.js',
    '--target',
    'browser',
    '--format',
    'esm',
  ]
  if (minify) bunArgs.push('--minify')
  await run('bun', bunArgs)
  await rename(path.join(OUT, 'app.build.js'), path.join(OUT, 'app.js'))

  const css = await bundleCss({ minify })
  await writeFile(path.join(OUT, 'app.css'), css, 'utf8')

  const buildId = new Date().toISOString()
  await writeFile(path.join(OUT, 'index.html'), page(buildId), 'utf8')

  const js = await readFile(path.join(OUT, 'app.js'))
  const html = await readFile(path.join(OUT, 'index.html'), 'utf8')

  // A published artifact is a page anyone with the link can read. Nothing that
  // looks like a credential may reach it — the live adapters are not imported
  // by this entry point, but an assertion is cheaper than the assumption.
  assertNoSecrets(js.toString('utf8'), 'app.js')
  assertNoSecrets(html, 'index.html')
  assertNoImporter(js.toString('utf8'), 'app.js')

  const result = {
    jsBytes: js.length,
    cssBytes: Buffer.byteLength(css),
    htmlBytes: Buffer.byteLength(html),
    ms: Date.now() - started,
  }

  if (!quiet) {
    const kb = (n) => `${(n / 1024).toFixed(1)} kB`
    console.log(
      `  artifact  index.html  ${kb(result.htmlBytes)}\n` +
        `            app.js      ${kb(result.jsBytes)}\n` +
        `            app.css     ${kb(result.cssBytes)}\n` +
        `            done in ${result.ms}ms`,
    )
  }
  return result
}

/**
 * Refuse to emit a bundle that can reach a credentialed endpoint.
 *
 * What this looks for is the *live adapters* — an artifact is a page anyone
 * with the link can read, so code that expects to carry a key has no business
 * being in it. The entry point does not import them; this is the assertion that
 * would catch it if someone later made it.
 *
 * What this deliberately does **not** flag is an environment variable's name.
 * `SEC_USER_AGENT` appears in Settings, in the sentence explaining what the
 * canonical application needs in order to serve that slot live. That text is
 * correct, useful, and the opposite of a leak — a name is not a value.
 */
export function assertNoSecrets(text, label) {
  const forbidden = [
    ['api.stlouisfed.org', 'the FRED API host'],
    ['data.sec.gov', 'the SEC data host'],
    ['home.treasury.gov', 'the Treasury file host'],
    ['data.alpaca.markets', 'the Alpaca market-data host'],
    ['api.tiingo.com', 'the Tiingo NAV host'],
    ['APCA-API-KEY-ID', "Alpaca's credential header"],
    ['APCA-API-SECRET-KEY', "Alpaca's credential header"],
    ['company_tickers.json', "the SEC's ticker index"],
    ['api_key=', 'a credentialed query parameter'],
  ]
  for (const [needle, what] of forbidden) {
    if (text.includes(needle)) {
      throw new Error(
        `${label} contains "${needle}" (${what}). An artifact is a public page; ` +
          'the live adapters must not be reachable from src/artifact/main.ts.',
      )
    }
  }
}

/**
 * Refuse to emit a bundle that can read someone's positions export.
 *
 * The Artifact is a page anyone with the link can open. A public page that can
 * parse a brokerage file is a public page that can be handed one, and no amount
 * of interface copy makes that safe — so the guarantee is that the parser is
 * **not in the bundle**, which is achieved by `AppCapabilities`: only the entry
 * point that wants the importer imports it.
 *
 * That guarantee is easy to break by accident and invisible when broken. It was
 * broken once already, by a store method reaching for a helper that happened to
 * live in the import adapter and dragging the whole CSV layer along with it. A
 * test caught it only after the fact, because a test reads the *previous*
 * build. So the build asserts it, where it cannot be stale.
 *
 * What this looks for is the machinery of reading a file: the parser class, the
 * format profile, the column names it matches on. Not a ticker — `FDRXX` is a
 * public symbol in a recognition list that the Portfolio legitimately needs in
 * order to know a money-market fund when it sees one.
 */
export function assertNoImporter(text, label) {
  const forbidden = [
    ['FileImportSource', 'the file-import adapter'],
    ['fidelity-positions-csv', 'the Fidelity format profile'],
    ['account number', "a positions export's column names"],
    ['parseDelimited', 'the delimited-file parser'],
  ]
  for (const [needle, what] of forbidden) {
    if (text.toLowerCase().includes(needle.toLowerCase())) {
      throw new Error(
        `${label} contains "${needle}" (${what}). The Artifact is a public page and ` +
          "must not be able to ingest anyone's positions export. Account import is an " +
          'injected capability — see src/shell/capabilities.ts — so nothing reachable from ' +
          'src/artifact/main.ts may import src/accounts/importSource.ts, csv.ts or formats.ts.',
      )
    }
  }
}

const invokedDirectly = process.argv[1] && process.argv[1].endsWith('build-artifact.mjs')
if (invokedDirectly) {
  buildArtifact().catch((err) => {
    console.error(err)
    process.exit(1)
  })
}
