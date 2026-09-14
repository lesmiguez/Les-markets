/**
 * Visual QA capture.
 *
 * Drives the running application with the pre-installed Chromium and captures
 * every screen at the seven viewports the design is validated against. Used for
 * the design-refinement pass: the point is to look at the product at the sizes
 * it will actually be used, not to assert pixels.
 *
 *   node tools/qa-screens.mjs [--base http://127.0.0.1:4317] [--out qa/screens]
 *                             [--only <viewport substring>] [--theme dark]
 */

import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`)
  return index !== -1 ? process.argv[index + 1] : fallback
}

const BASE = arg('base', 'http://127.0.0.1:4317')
const OUT = path.resolve(ROOT, arg('out', 'qa/screens'))
const ONLY = arg('only', null)
const THEME = arg('theme', 'light')

/**
 * The machines the design is signed off on. Real device sizes rather than
 * breakpoint values, because a layout that is only checked at its breakpoints
 * is only checked where it was designed to change.
 */
const VIEWPORTS = [
  { name: 'desktop-1920', width: 1920, height: 1080 },
  { name: 'desktop-1600', width: 1600, height: 1000 },
  { name: 'laptop-1440', width: 1440, height: 900 },
  { name: 'laptop-1366', width: 1366, height: 768 },
  { name: 'ipad-landscape', width: 1366, height: 1024, touch: true },
  { name: 'ipad-portrait', width: 1024, height: 1366, touch: true },
  { name: 'phone', width: 390, height: 844, touch: true },
]

const ROUTES = [
  { name: 'home', path: '/', full: true },
  { name: 'portfolio-import', path: '/portfolio/import', full: true },
  { name: 'pulse', path: '/pulse', full: true },
  { name: 'macro-rates', path: '/macro/rates', full: true },
  { name: 'macro-inflation', path: '/macro/inflation', full: true },
  { name: 'company-cat', path: '/company/CAT', full: true },
  { name: 'company-landing', path: '/company' },
  { name: 'watchlists', path: '/watchlists' },
  { name: 'portfolio', path: '/portfolio', full: true },
  { name: 'teach', path: '/teach' },
  { name: 'settings', path: '/settings' },
  { name: 'compare-planned', path: '/compare' },
]

/**
 * A synthetic imported book, built through the real import path.
 *
 * Parsed from the same fixture the tests use, by the same `FileImportSource`,
 * so what the screenshots show is what the application actually produces rather
 * than a hand-written approximation of it. Every figure in it is invented; see
 * `src/accounts/fixtures.ts`.
 */
async function syntheticAccounts() {
  const { FileImportSource } = await import('../src/accounts/importSource.ts')
  const { MOCK_FIDELITY_POSITIONS } = await import('../src/accounts/fixtures.ts')
  const { snapshot } = new FileImportSource().prepare({
    text: MOCK_FIDELITY_POSITIONS,
    filename: 'Portfolio_Positions_Sep-11-2026.csv',
  })
  return {
    institutions: [snapshot.institution],
    accounts: snapshot.accounts,
    snapshots: [snapshot],
  }
}

let SEED_ACCOUNTS = { institutions: [], accounts: [], snapshots: [] }

async function main() {
  SEED_ACCOUNTS = await syntheticAccounts()
  const { chromium } = require('/opt/node22/lib/node_modules/playwright')
  await mkdir(OUT, { recursive: true })

  const browser = await chromium.launch()
  const problems = []

  for (const viewport of VIEWPORTS) {
    if (ONLY && !viewport.name.includes(ONLY)) continue
    const context = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
      deviceScaleFactor: 1,
      colorScheme: THEME === 'dark' ? 'dark' : 'light',
      hasTouch: Boolean(viewport.touch),
      isMobile: viewport.name === 'phone',
    })

    // The appearance setting is persisted, so a dark run has to set it the way
    // the user would rather than relying on the OS preference alone. The same
    // init script seeds a synthetic imported book, because the Portfolio's
    // account surfaces — the scope tabs, the dual-attribution column, the
    // imported-accounts panel — do not exist for an empty store, and a QA pass
    // that only ever photographs the empty state is not checking them.
    const seed = SEED_ACCOUNTS
    await context.addInitScript(
      ({ theme, accounts }) => {
        try {
          const raw = localStorage.getItem('les.markets.state')
          const state = raw ? JSON.parse(raw) : {}
          if (theme === 'dark') state.settings = { ...state.settings, theme: 'dark' }
          state.version = 2
          state.accounts = accounts
          localStorage.setItem('les.markets.state', JSON.stringify(state))
        } catch {
          /* Storage unavailable; the run falls back to the defaults. */
        }
      },
      { theme: THEME, accounts: seed },
    )
    const page = await context.newPage()

    page.on('console', (msg) => {
      if (msg.type() === 'error') problems.push(`[${viewport.name}] console: ${msg.text()}`)
    })
    page.on('pageerror', (err) => problems.push(`[${viewport.name}] pageerror: ${err.message}`))

    for (const route of ROUTES) {
      await page.goto(`${BASE}${route.path}`, { waitUntil: 'domcontentloaded' })
      // Let resources settle and charts size themselves. A fixed settle beats
      // `networkidle` here: panels poll on timers, so the page is never idle.
      await page.waitForTimeout(1600)

      // Horizontal overflow is the most common responsive defect; check for it.
      const overflow = await page.evaluate(() => {
        const doc = document.documentElement
        const host = document.querySelector('.view-host')
        return {
          doc: doc.scrollWidth - doc.clientWidth,
          host: host ? host.scrollWidth - host.clientWidth : 0,
        }
      })
      if (overflow.doc > 1 || overflow.host > 1) {
        problems.push(
          `[${viewport.name}] ${route.path}: horizontal overflow doc=${overflow.doc}px host=${overflow.host}px`,
        )
      }

      await page.screenshot({
        path: path.join(OUT, `${viewport.name}--${route.name}.png`),
        fullPage: false,
      })

      // Long screens also get a whole-page capture: most of the composition on
      // Home and Market Pulse lives below the fold, and a design pass that only
      // ever looks at the first screenful will not find what is wrong there.
      if (route.full) {
        await page.screenshot({
          path: path.join(OUT, `${viewport.name}--${route.name}--full.png`),
          fullPage: true,
        })
      }
    }

    await context.close()
  }

  await browser.close()

  const report = problems.length
    ? problems.join('\n')
    : 'No console errors, page errors or horizontal overflow detected.'
  await writeFile(path.join(OUT, 'report.txt'), report, 'utf8')
  console.log(`\n  screens → ${OUT}`)
  console.log(`  ${report}\n`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
