/**
 * LES | Markets server.
 *
 * Two jobs:
 *   1. Serve the built client.
 *   2. Be the credentialed edge — the browser asks this process for data, and
 *      this process holds the API keys. No key ever reaches the client.
 *
 * Built on node:http with no framework, in keeping with the rest of the
 * project. The routing surface is small enough that a table beats a library.
 */

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash, randomUUID } from 'node:crypto'

import { loadConfig, secretsPresent } from './env.ts'
import { AccessGate, isSecureRequest, sweepAttempts } from './access.ts'
import { applySecurityHeaders, NO_STORE } from './security.ts'
import { TtlCache } from './cache.ts'
import { freshnessPolicies, macroSeriesTtl, ttlFor, type DataClass } from './freshness.ts'
import { ProviderRegistry } from '../src/providers/registry.ts'
import { fredSeries } from '../src/providers/live/fredRegistry.ts'
import { sessionAt } from '../src/providers/live/marketSession.ts'
import { buildNarrativeContext } from '../src/providers/narrativeContext.ts'
import type { ApiEnvelope, MoverCategory, Timeframe } from '../src/domain/types.ts'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DIST = path.join(ROOT, 'dist')

const config = loadConfig(ROOT)
const registry = new ProviderRegistry(config.registry)
const cache = new TtlCache()
const gate = new AccessGate({
  ...(config.accessPassphrase ? { passphrase: config.accessPassphrase } : {}),
  // Not `config.isProduction`. See the reasoning on `accessEnforced` in env.ts:
  // keying the gate on one hand-typed string is how a deployment opens itself.
  enforced: config.accessEnforced,
})

/**
 * Which build this is.
 *
 * A platform that sets a commit SHA gets the real one, which is what makes
 * "is the deploy live yet?" answerable from `/health`. Otherwise a random id
 * per process, which still distinguishes one restart from the next.
 */
const COMMIT = (
  process.env['RAILWAY_GIT_COMMIT_SHA'] ??
  process.env['GIT_COMMIT_SHA'] ??
  process.env['SOURCE_COMMIT'] ??
  ''
).slice(0, 7)
const BUILD_ID = COMMIT || randomUUID().slice(0, 8)
const STARTED_AT = new Date().toISOString()

const sweepTimer = setInterval(() => {
  cache.sweep()
  sweepAttempts()
}, 60_000)
// Do not hold the event loop open for cache maintenance.
;(sweepTimer as unknown as { unref?: () => void }).unref?.()

// -----------------------------------------------------------------------------
// Response helpers
// -----------------------------------------------------------------------------

function sendJson(res: ServerResponse, status: number, body: unknown, cacheSeconds = 0): void {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': cacheSeconds > 0 ? `private, max-age=${cacheSeconds}` : 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(payload)
}

function sendError(
  res: ServerResponse,
  status: number,
  code: string,
  message: string,
  impact?: string,
): void {
  sendJson(res, status, { error: { code, message, ...(impact ? { impact } : {}) } })
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.map': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
}

async function serveStatic(res: ServerResponse, urlPath: string): Promise<boolean> {
  // Normalise and confine to dist — no traversal out of the build directory.
  const relative = path.normalize(decodeURIComponent(urlPath)).replace(/^(\.\.[/\\])+/, '')
  const file = path.join(DIST, relative)
  if (!file.startsWith(DIST)) return false

  try {
    const info = await stat(file)
    if (!info.isFile()) return false

    const ext = path.extname(file)
    // Asset filenames are content-hashed, so they can be cached indefinitely.
    const immutable = /\.[0-9a-f]{8}\.(js|css)$/.test(file)
    res.writeHead(200, {
      'content-type': MIME[ext] ?? 'application/octet-stream',
      'content-length': info.size,
      'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      'x-content-type-options': 'nosniff',
    })
    createReadStream(file).pipe(res)
    return true
  } catch {
    return false
  }
}

/**
 * Content-Security-Policy for the document.
 *
 * The document carries one inline script — the pre-paint appearance read, which
 * has to run before the stylesheet applies or the window flashes the wrong
 * theme. Rather than opening the policy with 'unsafe-inline', every inline
 * script in the document is hashed and allow-listed individually. Deriving the
 * hashes from the bytes actually being served means the policy cannot drift
 * away from the document: edit the script and the allow-list follows.
 */
const INLINE_SCRIPT = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi

function policyFor(html: string): string {
  const hashes = [...html.matchAll(INLINE_SCRIPT)].map(
    (match) =>
      `'sha256-${createHash('sha256')
        .update(match[1] ?? '', 'utf8')
        .digest('base64')}'`,
  )

  return [
    "default-src 'self'",
    ["script-src 'self'", ...hashes].join(' '),
    "style-src 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    // The home-screen manifest, which iOS and Android fetch as its own type.
    "manifest-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    // No plugins, and no navigating this document anywhere but its own origin.
    "object-src 'none'",
  ].join('; ')
}

/** Hashing on every request would be wasteful; the document rarely changes. */
let policyCache: { html: string; policy: string } | null = null

async function serveIndex(res: ServerResponse): Promise<void> {
  try {
    const html = await readFile(path.join(DIST, 'index.html'), 'utf8')
    if (policyCache?.html !== html) policyCache = { html, policy: policyFor(html) }

    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': NO_STORE,
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'same-origin',
      // The client loads no third-party code and makes no cross-origin
      // requests, so the policy can be strict.
      'content-security-policy': policyCache.policy,
    })
    res.end(html)
  } catch {
    res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('The client bundle has not been built. Run `npm run build`.')
  }
}

async function readBody(req: IncomingMessage, limitBytes = 32_768): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks: Uint8Array[] = []
    req.on('data', (chunk: Uint8Array) => {
      size += chunk.length
      if (size > limitBytes) {
        reject(new Error('Request body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

// -----------------------------------------------------------------------------
// Input validation
// -----------------------------------------------------------------------------

const SYMBOL_PATTERN = /^[A-Z0-9.\-^]{1,12}$/
const TIMEFRAMES = new Set<Timeframe>(['1D', '5D', '1M', '6M', 'YTD', '1Y', '5Y', 'MAX'])
const MOVER_CATEGORIES = new Set<MoverCategory>(['gainers', 'losers', 'active'])

function cleanSymbol(raw: string | null): string | null {
  if (!raw) return null
  const upper = raw.trim().toUpperCase()
  return SYMBOL_PATTERN.test(upper) ? upper : null
}

function cleanSymbols(raw: string | null, max = 40): string[] {
  if (!raw) return []
  return raw
    .split(',')
    .map((s) => cleanSymbol(s))
    .filter((s): s is string => s !== null)
    .slice(0, max)
}

function cleanLimit(raw: string | null, fallback: number, max: number): number {
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback
  return Math.min(Math.floor(parsed), max)
}

// -----------------------------------------------------------------------------
// API routes
// -----------------------------------------------------------------------------

type Handler = (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<void>

async function handleApi(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
  const { pathname } = url

  // --- Health ----------------------------------------------------------------
  /**
   * Is this process alive and correctly configured?
   *
   * Deliberately open — the hosting platform calls it before a deploy goes
   * live, and it cannot sign in. So it reports only what is safe to say to an
   * anonymous caller: that the process is up, which build it is, how each
   * provider slot resolved, and whether access is configured. Never a value,
   * never an environment variable, never anything about a portfolio.
   *
   * `configured` is the one that matters on a first deploy: it answers "did I
   * set the passphrase?" without the platform having to guess from a 503.
   *
   * `enforced`, `mode` and `reason` are the three that matter when the gate is
   * not doing its job. A deployment serving the dashboard anonymously reports
   * `enforced: false`, and `mode` then says what `NODE_ENV` actually arrived as
   * — which is the whole diagnosis, and is the question a 200 on `/` cannot
   * answer from the outside.
   *
   * None of it is a secret. `mode` is an environment *name*, never a value;
   * `reason` is one of four fixed strings; the passphrase appears nowhere, in
   * any form, at any length.
   */
  if (pathname === '/health') {
    const slots = registry.status()
    sendJson(res, 200, {
      status: 'ok',
      build: BUILD_ID,
      startedAt: STARTED_AT,
      uptimeSeconds: Math.round((Date.now() - Date.parse(STARTED_AT)) / 1000),
      time: new Date().toISOString(),
      access: {
        enforced: gate.active,
        configured: gate.configured,
        reason: config.accessReason,
        mode: config.nodeEnv,
        production: config.isProduction,
        ...(config.hostedOn ? { platform: config.hostedOn } : {}),
      },
      providers: Object.fromEntries(slots.map((slot) => [slot.slot, slot.mode])),
    })
    return true
  }

  // --- System ----------------------------------------------------------------
  if (pathname === '/api/system/status') {
    const slots = registry.status()
    sendJson(res, 200, {
      data: {
        version: '1.0.0',
        buildId: BUILD_ID,
        startedAt: STARTED_AT,
        slots,
        anyDemo: slots.some((s) => s.mode !== 'live'),
        anyDegraded: slots.some((s) => s.mode === 'degraded'),
        secrets: secretsPresent(ROOT),
      },
      meta: {
        provider: 'LES Markets',
        mode: registry.allLive ? 'live' : 'demo',
        generatedAt: new Date().toISOString(),
      },
    })
    return true
  }

  /**
   * What the server is currently holding, and under which policy.
   *
   * The trust model asks a reader to be able to answer "when did LES | Markets
   * retrieve this?" for any number on screen. Per-response metadata answers it
   * for one panel; this answers it for the whole session at once.
   */
  if (pathname === '/api/system/cache') {
    const now = Date.now()
    sendJson(res, 200, {
      data: {
        policies: freshnessPolicies().map((policy) => ({
          ...policy,
          ttl: ttlFor(policy.id, config.freshness),
          overridden: config.freshness[policy.id] !== undefined,
        })),
        entries: cache.describe().map((entry) => ({
          ...entry,
          ageSeconds: Math.max(0, Math.round((now - Date.parse(entry.storedAt)) / 1000)),
          expired: Date.parse(entry.expiresAt) <= now,
        })),
      },
      meta: {
        provider: 'LES Markets',
        mode: 'live' as const,
        generatedAt: new Date().toISOString(),
      },
    })
    return true
  }

  if (pathname === '/api/system/build') {
    sendJson(res, 200, {
      data: { buildId: BUILD_ID },
      meta: { provider: 'LES Markets', mode: 'live', generatedAt: new Date().toISOString() },
    })
    return true
  }

  // --- Market ----------------------------------------------------------------
  if (pathname === '/api/market/strip') {
    const symbols = cleanSymbols(url.searchParams.get('symbols'))
    if (symbols.length === 0) return bad(res, 'symbols is required')
    await respond(res, `strip:${symbols.join(',')}`, quoteClass(), () =>
      registry.execute('market', `strip:${symbols.join(',')}`, (p) => p.strip(symbols)),
    )
    return true
  }

  if (pathname === '/api/market/quotes') {
    const symbols = cleanSymbols(url.searchParams.get('symbols'))
    if (symbols.length === 0) return bad(res, 'symbols is required')
    await respond(res, `quotes:${symbols.join(',')}`, quoteClass(), () =>
      registry.execute('market', `quotes:${symbols.join(',')}`, (p) => p.quotes(symbols)),
    )
    return true
  }

  if (pathname === '/api/market/series') {
    const symbol = cleanSymbol(url.searchParams.get('symbol'))
    const timeframe = (url.searchParams.get('timeframe') ?? '1Y') as Timeframe
    if (!symbol) return bad(res, 'symbol is required and must be a valid ticker')
    if (!TIMEFRAMES.has(timeframe))
      return bad(res, `timeframe must be one of ${[...TIMEFRAMES].join(', ')}`)
    // An intraday chart is a quote series; everything longer is settled
    // history where only the last bar can still move.
    await respond(
      res,
      `series:${symbol}:${timeframe}`,
      timeframe === '1D' ? 'quote' : 'series',
      () =>
        registry.execute('market', `series:${symbol}:${timeframe}`, (p) =>
          p.series(symbol, timeframe),
        ),
    )
    return true
  }

  if (pathname === '/api/market/movers') {
    const category = (url.searchParams.get('category') ?? 'gainers') as MoverCategory
    if (!MOVER_CATEGORIES.has(category))
      return bad(res, 'category must be gainers, losers or active')
    const limit = cleanLimit(url.searchParams.get('limit'), 8, 50)
    await respond(res, `movers:${category}:${limit}`, 'marketStructure', () =>
      registry.execute('market', `movers:${category}:${limit}`, (p) => p.movers(category, limit)),
    )
    return true
  }

  if (pathname === '/api/market/sectors') {
    await respond(res, 'sectors', 'marketStructure', () =>
      registry.execute('market', 'sectors', (p) => p.sectors()),
    )
    return true
  }

  if (pathname === '/api/market/heatmap') {
    const level = url.searchParams.get('level') ?? 'sector'
    if (level !== 'sector' && level !== 'industry' && level !== 'constituent') {
      return bad(res, 'level must be sector, industry or constituent')
    }
    await respond(res, `heatmap:${level}`, 'marketStructure', () =>
      registry.execute('market', `heatmap:${level}`, (p) => p.heatmap(level)),
    )
    return true
  }

  if (pathname === '/api/market/status') {
    await respond(res, 'market-status', 'marketStructure', () =>
      registry.execute('market', 'status', (p) => p.status()),
    )
    return true
  }

  if (pathname === '/api/market/instruments') {
    const symbols = cleanSymbols(url.searchParams.get('symbols'))
    if (symbols.length === 0) return bad(res, 'symbols is required')
    await respond(res, `instruments:${symbols.join(',')}`, 'reference', () =>
      registry.execute('market', `resolve:${symbols.join(',')}`, async (p) => {
        const resolved = await Promise.all(symbols.map((s) => p.resolve(s)))
        return resolved.filter((i): i is NonNullable<typeof i> => i !== null)
      }),
    )
    return true
  }

  if (pathname === '/api/market/search') {
    const query = (url.searchParams.get('q') ?? '').slice(0, 40)
    if (!query.trim()) {
      sendJson(res, 200, {
        data: [],
        meta: { provider: 'LES Markets', mode: 'live', generatedAt: new Date().toISOString() },
      })
      return true
    }
    await respond(res, `search:${query.toLowerCase()}`, 'reference', () =>
      registry.execute('market', `search:${query}`, (p) => p.search(query)),
    )
    return true
  }

  // --- Company ---------------------------------------------------------------
  const companyMatch = /^\/api\/company\/([^/]+)\/(fundamentals|filings)$/.exec(pathname)
  if (companyMatch) {
    const symbol = cleanSymbol(decodeURIComponent(companyMatch[1] as string))
    if (!symbol) return bad(res, 'Invalid symbol')

    if (companyMatch[2] === 'fundamentals') {
      await respond(res, `fundamentals:${symbol}`, 'fundamentals', () =>
        registry.execute('fundamentals', `fundamentals:${symbol}`, (p) => p.fundamentals(symbol)),
      )
    } else {
      const limit = cleanLimit(url.searchParams.get('limit'), 20, 100)
      await respond(res, `filings:${symbol}:${limit}`, 'filings', () =>
        registry.execute('filings', `filings:${symbol}:${limit}`, (p) =>
          p.filings(symbol, { limit }),
        ),
      )
    }
    return true
  }

  // --- Macro -----------------------------------------------------------------
  if (pathname === '/api/macro/catalogue') {
    const category = url.searchParams.get('category') ?? undefined
    await respond(res, `macro-catalogue:${category ?? 'all'}`, 'macroSeries', () =>
      registry.execute('macro', `catalogue:${category}`, (p) => p.catalogue(category as never)),
    )
    return true
  }

  if (pathname === '/api/macro/series') {
    const id = (url.searchParams.get('id') ?? '').trim()
    if (!/^[A-Za-z0-9_.\-]{1,24}$/.test(id)) return bad(res, 'id is required')
    // A series is only as fresh as its own release schedule: refetching a
    // quarterly GDP figure hourly is 2,190 requests a year for four numbers.
    await respond(
      res,
      `macro-series:${id}`,
      'macroSeries',
      () => registry.execute('macro', `series:${id}`, (p) => p.series(id)),
      macroSeriesTtl(fredSeries(id)?.frequency, config.freshness),
    )
    return true
  }

  if (pathname === '/api/macro/curve') {
    await respond(res, 'macro-curve', 'macroCurve', async () => {
      // Spreads come from whichever provider served the curve, computed from
      // the legs it served. Recomputing them here would risk the spread and its
      // own legs disagreeing after a degradation.
      return registry.execute('macro', 'yieldCurve', (p) => p.yieldCurve())
    })
    return true
  }

  // --- News ------------------------------------------------------------------
  if (pathname === '/api/news') {
    const limit = cleanLimit(url.searchParams.get('limit'), 12, 60)
    const symbols = cleanSymbols(url.searchParams.get('symbols'))
    await respond(res, `news:${limit}:${symbols.join(',')}`, 'news', () =>
      registry.execute('news', `news:${limit}:${symbols.join(',')}`, (p) =>
        p.latest({ limit, ...(symbols.length ? { symbols } : {}) }),
      ),
    )
    return true
  }

  // --- AI --------------------------------------------------------------------
  if (pathname === '/api/ai/narrative') {
    await respond(res, 'narrative', 'narrative', async () => {
      const context = await narrativeContext()
      return registry.execute('ai', 'narrative', (p) => p.narrative(context))
    })
    return true
  }

  if (pathname === '/api/ai/ask' && req.method === 'POST') {
    let body: { question?: unknown; route?: unknown; symbol?: unknown }
    try {
      body = JSON.parse(await readBody(req)) as typeof body
    } catch {
      return bad(res, 'Invalid JSON body')
    }
    const question = typeof body.question === 'string' ? body.question.slice(0, 500) : ''
    if (!question.trim()) return bad(res, 'question is required')

    const narrativeEnvelope = await cache
      .wrap(
        'narrative',
        { ttlSeconds: ttlFor('narrative', config.freshness), policy: 'narrative' },
        async () => {
          const context = await narrativeContext()
          return registry.execute('ai', 'narrative', (p) => p.narrative(context))
        },
      )
      .then((r) => r.value)
      .catch(() => null)

    const envelope = await registry.execute('ai', `ask:${question}`, (p) =>
      p.ask(question, {
        asOf: new Date().toISOString(),
        ...(typeof body.route === 'string' ? { route: body.route.slice(0, 120) } : {}),
        ...(typeof body.symbol === 'string'
          ? { symbol: body.symbol.slice(0, 12).toUpperCase() }
          : {}),
        ...(narrativeEnvelope ? { narrative: narrativeEnvelope.data } : {}),
      }),
    )
    sendJson(res, 200, envelope)
    return true
  }

  if (pathname.startsWith('/api/')) {
    sendError(res, 404, 'not_found', `No route for ${pathname}`)
    return true
  }

  return false
}

/**
 * The instant a payload describes, where it carries one.
 *
 * Provenance is on the value, not the envelope, so this reaches one level in to
 * find it. Best effort by design: a payload without provenance simply has no
 * observation date recorded against its cache entry.
 */
function observationOf(data: unknown): string | undefined {
  if (!data || typeof data !== 'object') return undefined
  const direct = (data as { provenance?: { asOf?: string } }).provenance?.asOf
  if (direct) return direct
  if (Array.isArray(data)) {
    const first = data.find(
      (item) => item && typeof item === 'object' && 'provenance' in (item as object),
    )
    return (first as { provenance?: { asOf?: string } } | undefined)?.provenance?.asOf
  }
  return undefined
}

/**
 * Which freshness window a price-bearing response takes.
 *
 * A last trade cannot change once the session has closed, so the fifteen-second
 * window that keeps an intraday price current becomes, after hours, an entire
 * rate-limit budget spent re-fetching a settled number.
 */
function quoteClass(): DataClass {
  const session = sessionAt(Date.now())
  return session === 'open' || session === 'pre' || session === 'post' ? 'quote' : 'quoteClosed'
}

function bad(res: ServerResponse, message: string): true {
  sendError(res, 400, 'bad_request', message)
  return true
}

/**
 * Run a cached provider call and send the envelope.
 *
 * The cache metadata travels with the response. "cached: true" on its own does
 * not say whether a value was retrieved two seconds or fifty minutes ago, and
 * that difference is what decides whether calling it live is honest.
 */
async function respond<T>(
  res: ServerResponse,
  key: string,
  policy: DataClass,
  compute: () => Promise<ApiEnvelope<T>>,
  ttlOverride?: number,
): Promise<void> {
  try {
    const { value, cached, meta } = await cache.wrap(
      key,
      {
        ttlSeconds: ttlOverride ?? ttlFor(policy, config.freshness),
        policy,
        describe: (envelope: ApiEnvelope<T>) => ({
          provider: envelope.meta.provider,
          status: envelope.meta.mode,
          ...(observationOf(envelope.data) ? { observedAt: observationOf(envelope.data) } : {}),
        }),
      },
      compute,
    )
    sendJson(res, 200, {
      ...value,
      meta: {
        ...value.meta,
        cached,
        cache: {
          storedAt: meta.storedAt,
          expiresAt: meta.expiresAt,
          ageSeconds: Math.max(0, Math.round((Date.now() - Date.parse(meta.storedAt)) / 1000)),
          policy: meta.policy,
        },
      },
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    // Log the failure, not the request contents.
    console.error(`[les:api] ${key} failed: ${message}`)
    sendError(
      res,
      502,
      'provider_failed',
      message,
      'This panel could not be loaded. Other panels are unaffected.',
    )
  }
}

/** The providers the briefing is grounded on, from whichever slot is serving. */
const narrativeContext = () =>
  buildNarrativeContext({
    market: registry.provider('market'),
    news: registry.provider('news'),
    macro: registry.provider('macro'),
  })

// -----------------------------------------------------------------------------
// Server
// -----------------------------------------------------------------------------

const handler: Handler = async (req, res, url) => {
  // Before anything else, including static assets and the document itself.
  if (!gate.check(req, res, url.pathname).allow) return

  if (await handleApi(req, res, url)) return

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendError(res, 405, 'method_not_allowed', `${req.method} is not supported here.`)
    return
  }

  // Static assets first, then the SPA shell for everything else so deep links work.
  if (url.pathname !== '/' && (await serveStatic(res, url.pathname))) return
  await serveIndex(res)
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`)
  // Set once, at the socket, so the route that forgets them cannot exist.
  applySecurityHeaders(res, {
    secure: isSecureRequest(req),
    production: config.isProduction,
  })
  handler(req, res, url).catch((err: unknown) => {
    console.error('[les:server]', err)
    if (!res.headersSent)
      sendError(res, 500, 'internal', 'Something went wrong handling that request.')
    else res.end()
  })
})

server.listen(config.port, config.host, () => {
  const slots = registry.status()
  const live = slots.filter((s) => s.mode === 'live').length
  console.log(`\n  LES | Markets`)
  console.log(`  CLARITY. CONTEXT. CAPITAL.\n`)
  console.log(`  → http://${config.host}:${config.port}`)
  console.log(`  build:     ${BUILD_ID}`)
  // Says which of the three states this process is in, without the value.
  console.log(
    `  access:    ${
      !gate.active
        ? 'open (development — bound to this machine)'
        : gate.configured
          ? 'private (passphrase required)'
          : 'REFUSING TRAFFIC — LES_ACCESS_PASSPHRASE is not set'
    }  [${config.accessReason}, NODE_ENV=${config.nodeEnv}${
      config.hostedOn ? `, ${config.hostedOn}` : ''
    }]`,
  )
  console.log(`  providers: ${live}/${slots.length} live`)
  for (const slot of slots) {
    const label = slot.mode.padEnd(8)
    console.log(`    ${slot.slot.padEnd(13)} ${label} ${slot.providerName}`)
  }
  console.log('')
})

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close(() => process.exit(0))
  })
}
