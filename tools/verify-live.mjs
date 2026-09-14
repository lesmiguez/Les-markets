/**
 * Live provider verification.
 *
 *   npm run verify:live
 *
 * Contacts each configured public source once and checks that what comes back
 * is the shape the adapters expect. This is the check the unit tests cannot
 * make: those run against fixtures, deliberately, because the edge cases they
 * cover — a missing 1.5-month Treasury column, a nine-month year-to-date figure
 * sharing an end date with a quarter — occur on specific historical dates and
 * cannot be summoned from a live endpoint on demand.
 *
 * What this adds is the other half: that the endpoints are still where we think
 * they are, still serving what we think they serve, and that the credentials in
 * `.env` actually work. Run it after adding a key, and after any upstream
 * announces a change.
 *
 * It never writes anything, and it never prints a credential. A failure here is
 * a report, not an exception: the point is to see every source's status in one
 * pass, not to stop at the first one that is down.
 */

import { readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TIMEOUT_MS = 20_000

// --- Environment -------------------------------------------------------------

function loadEnv() {
  const out = { ...process.env }
  const file = path.join(ROOT, '.env')
  if (!existsSync(file)) return out
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line)
    if (!match) continue
    const value = match[2].trim().replace(/^["'](.*)["']$/, '$1')
    if (out[match[1]] === undefined) out[match[1]] = value
  }
  return out
}

const env = loadEnv()

/** Never print a secret, including inside a URL a failure might echo. */
const SECRETS = [
  env.FRED_API_KEY,
  env.ALPACA_API_KEY_ID,
  env.ALPACA_API_SECRET_KEY,
  env.TIINGO_API_KEY,
].filter((s) => s && s.length > 4)
const scrub = (text) =>
  SECRETS.reduce((acc, secret) => acc.split(secret).join('«redacted»'), String(text))

// --- Reporting ---------------------------------------------------------------

const results = []
const record = (source, status, detail) => {
  results.push({ source, status, detail })
  const mark = status === 'ok' ? '  ✓' : status === 'skip' ? '  –' : '  ✗'
  console.log(`${mark} ${source.padEnd(30)} ${scrub(detail)}`)
}

/**
 * Run one check. A returned string is a pass; `{ skip }` is a source this
 * configuration does not reach, which is not a failure.
 */
async function check(source, fn) {
  const started = Date.now()
  try {
    const outcome = await fn()
    if (outcome && typeof outcome === 'object' && outcome.skip) {
      record(source, 'skip', outcome.skip)
      return
    }
    record(source, 'ok', `${outcome} (${Date.now() - started}ms)`)
  } catch (err) {
    record(source, 'fail', err instanceof Error ? err.message : String(err))
  }
}

async function fetchWithTimeout(url, options = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const response = await fetch(url, { ...options, signal: controller.signal })
    if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`)
    return response
  } finally {
    clearTimeout(timer)
  }
}

const assert = (condition, message) => {
  if (!condition) throw new Error(message)
}

// --- Treasury ----------------------------------------------------------------

async function checkTreasury() {
  const year = new Date().getUTCFullYear()
  const url =
    'https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/' +
    `${year}/all?type=daily_treasury_yield_curve&field_tdr_date_value=${year}&page&_format=csv`

  const csv = await (await fetchWithTimeout(url, { headers: { accept: 'text/csv' } })).text()
  const { parseCurveCsv, buildCurve, computeSpreads } =
    await import('../src/providers/live/treasury.ts')

  const rows = parseCurveCsv(csv)
  assert(rows.length > 0, 'the file parsed to zero rows — the column headings may have changed')

  const retrievedAt = new Date().toISOString()
  const latest = rows[rows.length - 1]
  const curve = buildCurve(latest, retrievedAt)
  assert(curve.points.length >= 8, `only ${curve.points.length} tenors were recognised`)

  const prior = rows.length > 1 ? buildCurve(rows[rows.length - 2], retrievedAt) : undefined
  const spreads = computeSpreads(curve, prior)
  const tenors = curve.points.map((p) => p.tenor).join(' ')
  const twos = spreads.find((s) => s.key === '2s10s')

  return `${rows.length} rows, latest ${latest.date}, ${curve.points.length} tenors [${tenors}]${
    twos ? `, 2s10s ${twos.value.toFixed(2)}pp` : ''
  }`
}

// --- FRED --------------------------------------------------------------------

async function checkFred() {
  if (!env.FRED_API_KEY) return { skip: 'FRED_API_KEY is not set — see .env.example' }

  const { FRED_SERIES } = await import('../src/providers/live/fredRegistry.ts')
  const failures = []
  let checked = 0

  // Every registered series, because a wrong identifier is exactly the failure
  // this script exists to catch, and FRED answers a 404 for one instantly.
  for (const entry of FRED_SERIES) {
    const url = new URL('https://api.stlouisfed.org/fred/series/observations')
    url.searchParams.set('series_id', entry.seriesId)
    url.searchParams.set('api_key', env.FRED_API_KEY)
    url.searchParams.set('file_type', 'json')
    url.searchParams.set('sort_order', 'desc')
    url.searchParams.set('limit', '1')

    try {
      const body = await (await fetchWithTimeout(url.toString())).json()
      const observation = body.observations?.[0]
      assert(observation?.date, 'no observations returned')
      checked++
    } catch (err) {
      failures.push(`${entry.seriesId}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  if (failures.length > 0)
    throw new Error(`${failures.length} of ${FRED_SERIES.length} failed — ${failures.join('; ')}`)
  return `${checked} registered series all resolve`
}

// --- SEC EDGAR ---------------------------------------------------------------

/** The ticker file is several megabytes; fetch it once for all SEC checks. */
let tickerMap = null

async function secTickerMap() {
  if (tickerMap) return tickerMap
  const { buildTickerMap } = await import('../src/providers/live/secClient.ts')
  const raw = await (
    await fetchWithTimeout('https://www.sec.gov/files/company_tickers.json', {
      headers: secHeaders(),
    })
  ).json()
  tickerMap = buildTickerMap(raw)
  return tickerMap
}

const secHeaders = () => ({
  'user-agent': env.SEC_USER_AGENT,
  'accept-encoding': 'gzip, deflate',
})

async function checkSecTickers() {
  if (!env.SEC_USER_AGENT) return { skip: 'SEC_USER_AGENT is not set — see .env.example' }

  const map = await secTickerMap()
  assert(map.size > 5000, `only ${map.size} tickers — the file shape may have changed`)
  const apple = map.get('AAPL')
  assert(apple?.cik === '0000320193', `AAPL resolved to ${apple?.cik ?? 'nothing'}`)

  return `${map.size.toLocaleString('en-US')} tickers, AAPL → ${apple.cik}`
}

async function checkSecFacts(symbol) {
  if (!env.SEC_USER_AGENT) return { skip: 'SEC_USER_AGENT is not set — see .env.example' }

  const { indexFacts, discoverPeriods } = await import('../src/providers/live/secFacts.ts')
  const { buildStatements } = await import('../src/providers/live/sec.ts')

  const ref = (await secTickerMap()).get(symbol.toUpperCase())
  assert(ref, `${symbol} is not in the SEC ticker index`)

  const response = await fetchWithTimeout(
    `https://data.sec.gov/api/xbrl/companyfacts/CIK${ref.cik}.json`,
    { headers: secHeaders() },
  )
  const index = indexFacts(await response.json())
  const periods = discoverPeriods(index)
  const built = buildStatements(index, new Date().toISOString())

  const annual = built.periods.filter((p) => p.period.type === 'annual')
  const quarterly = built.periods.filter((p) => p.period.type === 'quarterly')
  assert(annual.length > 0, 'no annual periods were discovered')

  // The check that matters: a quarter must not carry a year-to-date figure.
  // A discrete quarter's revenue should be well under the fiscal year's.
  const latestAnnual = annual[annual.length - 1]
  const latestQuarter = quarterly[quarterly.length - 1]
  if (latestAnnual?.revenue && latestQuarter?.revenue) {
    assert(
      latestQuarter.revenue < latestAnnual.revenue * 0.6,
      `${latestQuarter.period.label} revenue is ${(
        (latestQuarter.revenue / latestAnnual.revenue) *
        100
      ).toFixed(
        0,
      )}% of ${latestAnnual.period.label} — that looks like a year-to-date figure in a quarterly column`,
    )
  }

  const ytd = periods.filter((p) => p.kind === 'ytd').length
  const ttm = built.ttm ? `TTM ${built.ttm.provenance.formula}` : 'no TTM'

  return `${ref.name}: ${annual.length} annual, ${quarterly.length} quarters, ${ytd} YTD windows held back, ${ttm}`
}

// --- Alpaca ------------------------------------------------------------------

/**
 * Four liquid symbols, and the three things that can only be learned live:
 * whether the credentials work, which feed the subscription actually entitles,
 * and whether the last print is from the session the clock says we are in.
 *
 * The feed is reported rather than asserted. A free account answering `iex` is
 * correct, not a failure — what would be a failure is an answer that does not
 * say which feed produced it.
 */
async function checkAlpaca() {
  if (!env.ALPACA_API_KEY_ID || !env.ALPACA_API_SECRET_KEY) {
    return { skip: 'ALPACA_API_KEY_ID / ALPACA_API_SECRET_KEY are not set — see .env.example' }
  }

  const { AlpacaClient } = await import('../src/providers/live/alpacaClient.ts')
  const { AlpacaMarketProvider } = await import('../src/providers/live/alpaca.ts')
  const { FEEDS } = await import('../src/providers/live/alpacaFeed.ts')
  const { sessionAt, describeSession, isSameTradingDay } =
    await import('../src/providers/live/marketSession.ts')

  const client = new AlpacaClient({
    keyId: env.ALPACA_API_KEY_ID,
    secretKey: env.ALPACA_API_SECRET_KEY,
  })
  // A fallback that refuses. `probe` never delegates, and if a change ever made
  // it delegate, this script must fail loudly rather than quietly verify the
  // demo engine and report it as a live source.
  const refusing = new Proxy(
    {},
    {
      get: (_t, prop) => () => {
        throw new Error(`the Alpaca provider delegated ${String(prop)} to the demo engine`)
      },
    },
  )
  const provider = new AlpacaMarketProvider(client, refusing)

  const now = new Date().toISOString()
  const reports = []
  for (const symbol of ['AAPL', 'MSFT', 'NVDA', 'SPY']) {
    const { quote, feed } = await provider.probe(symbol)
    assert(quote, `${symbol} returned no usable snapshot`)
    assert(quote.provenance.feed, `${symbol} came back with no feed on its provenance`)
    assert(quote.provenance.quality !== 'demo', `${symbol} was answered by the demo engine`)

    // The observation must be dated by the trade, not by this script's clock.
    assert(
      quote.provenance.asOf !== quote.provenance.retrievedAt,
      `${symbol} is dated by retrieval time rather than by the trade`,
    )
    const current = isSameTradingDay(quote.provenance.asOf, now)
    reports.push(
      `${symbol} ${quote.last.toFixed(2)} ${quote.provenance.feed}${current ? '' : ' (prior session)'}`,
    )
  }

  // An index must never be answered by this provider, whatever it would return.
  const spx = await provider.probe('SPX').then(
    () => 'answered',
    () => 'refused',
  )
  assert(spx === 'refused', 'SPX reached the Alpaca API — an ETF must never wear an index name')

  const entitled = client.entitlementState.sip
  const descriptor = FEEDS[client.feedFor('current')]

  return (
    `${describeSession(sessionAt(now), now)}; ` +
    `${entitled ? 'SIP entitled' : 'no SIP entitlement (free tier)'}, ` +
    `current prices via ${descriptor.label} — ${descriptor.coverage}; ` +
    reports.join(', ')
  )
}

// --- FRED reference prices ---------------------------------------------------

/**
 * The published daily closes behind the market ribbon.
 *
 * Every one of these is EOD by construction, so what this checks is not
 * liveness but *existence and shape*: that the series id still resolves, that
 * FRED still publishes it, and how far behind today the newest observation is.
 * The last of those is the number worth reading — a series that has not
 * updated in a week has been retired, and the first sign is here.
 */
async function checkReferencePrices() {
  if (!env.FRED_API_KEY) return { skip: 'FRED_API_KEY is not set — see .env.example' }

  const { INSTRUMENTS } = await import('../src/domain/instruments.ts')
  const { SERIES_ATTRIBUTION } = await import('../src/providers/live/fredMarket.ts')

  const routed = INSTRUMENTS.filter((d) => d.route === 'fred')
  const failures = []
  const reports = []

  for (const definition of routed) {
    const seriesId = definition.providerSymbol
    const url = new URL('https://api.stlouisfed.org/fred/series/observations')
    url.searchParams.set('series_id', seriesId)
    url.searchParams.set('api_key', env.FRED_API_KEY)
    url.searchParams.set('file_type', 'json')
    url.searchParams.set('sort_order', 'desc')
    url.searchParams.set('limit', '5')

    try {
      const body = await (await fetchWithTimeout(url.toString())).json()
      const usable = (body.observations ?? []).filter((o) => o.value !== '.' && o.value !== '')
      const latest = usable[0]
      assert(latest, 'no usable observations returned')

      const ageDays = Math.round((Date.now() - Date.parse(`${latest.date}T00:00:00Z`)) / 86_400_000)
      // Five business days is a long weekend plus a holiday. Beyond that a
      // series has probably stopped rather than merely lagged.
      const stale = ageDays > 9 ? ` STALE?` : ''
      reports.push(
        `${definition.shortName} ${Number(latest.value)} (${latest.date}, ${ageDays}d${stale})`,
      )
      assert(
        SERIES_ATTRIBUTION[seriesId],
        `${seriesId} has no attribution — it would be credited to FRED rather than its publisher`,
      )
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      // FRED answers 400, not 404, for a series id it does not hold — which is
      // how a withdrawn series looks. Saying so turns a puzzling status code
      // into an actionable one.
      const hint = message.includes('400')
        ? ' (FRED returns 400 for a series that does not exist — it may have been withdrawn by its publisher)'
        : ''
      failures.push(`${seriesId}: ${message}${hint}`)
    }
  }

  if (failures.length > 0) {
    throw new Error(`${failures.length} of ${routed.length} failed — ${failures.join('; ')}`)
  }
  return `EOD, all ${routed.length} series resolve — ${reports.join(', ')}`
}

// --- Mutual fund NAV ---------------------------------------------------------

async function checkNav() {
  if (!env.TIINGO_API_KEY) {
    return {
      skip: 'TIINGO_API_KEY is not set — mutual funds report no NAV. See docs/MUTUAL_FUNDS.md',
    }
  }

  const { NavProvider } = await import('../src/providers/live/nav.ts')
  const provider = new NavProvider(env.TIINGO_API_KEY)

  // Three Fidelity index funds. Examples, not holdings.
  //
  // Probed one at a time rather than through `quotes`, which settles its
  // symbols independently and is therefore silent about *why* a fund produced
  // nothing. "None of them returned a NAV" is not a diagnosis; the HTTP status
  // and Tiingo's own sentence are.
  const symbols = ['FXAIX', 'FSKAX', 'FZROX']
  const ok = []
  const failures = []

  for (const symbol of symbols) {
    try {
      const { quote, observations } = await provider.probe(symbol)
      const date = quote.provenance.asOf.slice(0, 10)

      assert(quote.provenance.quality === 'eod', `${symbol} is not marked EOD`)
      assert(!quote.provenance.feed, `${symbol} carries a feed label; a fund has no venue`)
      assert(!quote.provenance.session, `${symbol} carries a market session`)
      // The fields a fund does not have must be absent rather than zero.
      for (const field of ['open', 'high', 'low', 'volume', 'dayRange']) {
        assert(
          quote[field] === undefined,
          `${symbol} reports ${field}, which a once-daily NAV does not have`,
        )
      }

      ok.push(`${symbol} ${quote.last.toFixed(2)} NAV ${date} (${observations} rows)`)
    } catch (err) {
      const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : 'error'
      failures.push(`${symbol}: [${code}] ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  if (ok.length === 0) {
    // Every fund failed. Report the reasons rather than the count — this is the
    // line that tells the owner whether the plan, the coverage or the key is
    // the problem.
    throw new Error(
      `no fund returned a NAV. ${failures.join(' | ')} — if these are entitlement or coverage refusals, see docs/MUTUAL_FUNDS.md for the replacement-provider path.`,
    )
  }

  return (
    `EOD NAV, ${ok.length}/${symbols.length} priced — ${ok.join(', ')}` +
    (failures.length > 0 ? ` | not priced: ${failures.join(' | ')}` : '')
  )
}

// --- Routing -----------------------------------------------------------------

/**
 * Routing, checked without touching the network.
 *
 * Included in this script rather than left to the unit tests because the thing
 * being confirmed is what *this configuration* will do — which instruments are
 * reachable, which report unavailable, and whether anything is about to be
 * asked of a provider that should never see it.
 */
async function checkRouting() {
  const { INSTRUMENTS, RIBBON_SYMBOLS, routeFor } = await import('../src/domain/instruments.ts')

  const configured = {
    alpaca: Boolean(env.ALPACA_API_KEY_ID && env.ALPACA_API_SECRET_KEY),
    fred: Boolean(env.FRED_API_KEY),
    nav: Boolean(env.TIINGO_API_KEY),
    treasury: (env.TREASURY_ENABLED ?? 'true') !== 'false',
  }

  // The refusal that matters most, asserted directly.
  for (const symbol of ['SPY', 'QQQ', 'DIA', 'IWM', 'GLD', 'USO', 'UUP']) {
    assert(routeFor(symbol).route === 'alpaca', `${symbol} does not route as an ordinary listing`)
  }
  for (const definition of INSTRUMENTS) {
    if (definition.assetClass === 'equity' || definition.assetClass === 'etf') continue
    assert(
      routeFor(definition.symbol).route !== 'alpaca',
      `${definition.symbol} would reach an equity API`,
    )
  }

  const unroutable = RIBBON_SYMBOLS.filter((symbol) => {
    const route = routeFor(symbol).route
    return route === 'unavailable' || configured[route] === false
  })

  const on = Object.entries(configured)
    .filter(([, v]) => v)
    .map(([k]) => k)
  const off = Object.entries(configured)
    .filter(([, v]) => !v)
    .map(([k]) => k)

  return (
    `routes configured: ${on.join(', ') || 'none'}` +
    (off.length > 0 ? `; unconfigured: ${off.join(', ')}` : '') +
    `; ribbon tiles without a source: ${unroutable.length === 0 ? 'none' : unroutable.join(', ')}`
  )
}

// --- Run ---------------------------------------------------------------------

console.log('\n  LES | Markets — live source verification\n')
console.log('  Each source is contacted once. Nothing is written, and no credential is printed.')
console.log('  A skipped source is unconfigured, which is a valid state rather than a failure.\n')

await check('U.S. Treasury par curve', checkTreasury)
await check('FRED', checkFred)
await check('SEC ticker index', checkSecTickers)
await check('SEC company facts (AAPL)', () => checkSecFacts('AAPL'))
await check('SEC company facts (CAT)', () => checkSecFacts('CAT'))
await check('Alpaca market data', checkAlpaca)
await check('FRED reference prices', checkReferencePrices)
await check('Mutual fund NAV', checkNav)
await check('Instrument routing', checkRouting)

const failed = results.filter((r) => r.status === 'fail')
const skipped = results.filter((r) => r.status === 'skip')

console.log('')
if (failed.length === 0) {
  console.log(
    `  ${results.length - skipped.length} source${results.length - skipped.length === 1 ? '' : 's'} verified` +
      (skipped.length > 0 ? `, ${skipped.length} skipped for missing configuration` : '') +
      '.\n',
  )
} else {
  console.log(`  ${failed.length} source${failed.length === 1 ? '' : 's'} failed.\n`)
  console.log('  A failure here means the adapter and the upstream disagree. Check the')
  console.log('  endpoint against docs/DATA_DICTIONARY.md before changing any parsing code.\n')
}

process.exit(failed.length > 0 ? 1 : 0)
