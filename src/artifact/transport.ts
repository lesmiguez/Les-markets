/**
 * In-process API transport for the Claude Artifact build.
 *
 * A Claude Artifact is a single web page. There is no Node process behind it,
 * so there is no `/api` to fetch from — but every view in this application is
 * written against that API and none of them should have to know. This module
 * answers the same paths in-process, from the demo engine, and returns the same
 * envelopes. The views, the charts, the panels, the status bar and the
 * provenance chips all run completely unchanged.
 *
 * **What this deliberately does not do.** It is a dispatcher, not a second
 * server. It does not reimplement the response cache, the freshness policy, or
 * the provider state machine with its last-known-good retention — none of which
 * mean anything without a server making network calls. What it reimplements is
 * the routing table, roughly one line per endpoint, and `tests/artifact.test.ts`
 * asserts it answers every path `api` can produce, so an endpoint added to the
 * client without one added here fails the build rather than 404ing on a phone.
 *
 * **Every slot is demo, and says so.** The artifact cannot hold a FRED key or
 * present a contact string to the SEC — doing either would mean shipping
 * credentials inside a page anyone with the link can read. So the live
 * providers are not bundled here at all, and the status this module reports is
 * the truth: synthetic data, from the demo engine, labelled DEMO everywhere it
 * appears. Nothing here fabricates a live reading.
 */

import type { ApiEnvelope, MacroCategory, MoverCategory, Timeframe } from '../domain/types.ts'
import {
  ApiError,
  type ApiTransport,
  type SlotStatusView,
  type SystemStatus,
} from '../providers/client.ts'
import { buildNarrativeContext } from '../providers/narrativeContext.ts'
import { demoMarketProvider } from '../providers/demo/market.ts'
import { demoMacroProvider } from '../providers/demo/macro.ts'
import { demoFundamentalsProvider } from '../providers/demo/fundamentals.ts'
import { demoNewsProvider } from '../providers/demo/news.ts'
import { demoFilingsProvider } from '../providers/demo/filings.ts'
import { demoAIProvider } from '../providers/demo/narrative.ts'

const PROVIDERS = {
  market: demoMarketProvider,
  fundamentals: demoFundamentalsProvider,
  macro: demoMacroProvider,
  news: demoNewsProvider,
  filings: demoFilingsProvider,
  ai: demoAIProvider,
} as const

/**
 * Why each slot is synthetic here.
 *
 * Stated per slot rather than as one banner, because the reasons genuinely
 * differ: two of these slots have working live adapters in the canonical
 * application and are only unavailable because an artifact has nowhere safe to
 * keep a credential; the others have no live adapter at all yet.
 */
const SLOT_REASON: Record<keyof typeof PROVIDERS, string> = {
  market:
    'No equity market-data vendor is configured in any build. Quotes, the heat map and every valuation multiple need a licensed feed.',
  fundamentals:
    'SEC company facts require a contact string sent on every request. An artifact is a public page and cannot hold one, so the canonical application serves this slot live and this preview does not.',
  macro:
    'FRED requires an API key, and the U.S. Treasury file cannot be fetched from a browser page. The canonical application serves both live; this preview cannot reach them.',
  news: 'No licensed news feed is configured in any build. This application does not scrape publishers.',
  filings:
    'SEC EDGAR requires a contact string sent on every request, which an artifact cannot hold.',
  ai: 'The rule-based narrative engine is serving. It is deterministic and grounded in the figures on screen, and it runs entirely in the page.',
}

const SLOT_ORDER = ['market', 'fundamentals', 'macro', 'news', 'filings', 'ai'] as const

const nowIso = (): string => new Date().toISOString()

/**
 * Wrap a payload the way the server would.
 *
 * `mode: 'demo'` throughout, which is the accurate label: the slot is not
 * misconfigured and not degraded from a failure, it is serving the demo engine
 * because that is the only thing this build has. Everything downstream — the
 * DEMO badge, the synthetic-slot count, `isDemo` — reads this field.
 */
const envelope = <T>(data: T, provider: string): ApiEnvelope<T> => ({
  data,
  meta: { provider, mode: 'demo', generatedAt: nowIso() },
})

const demoEnvelope = <T>(data: T): ApiEnvelope<T> => envelope(data, 'LES Demo Engine')

/** For routes that are the application describing itself, not serving data. */
const selfEnvelope = <T>(data: T): ApiEnvelope<T> => ({
  data,
  meta: { provider: 'LES Markets', mode: 'live', generatedAt: nowIso() },
})

function bad(message: string): never {
  throw new ApiError(message, 'bad_request')
}

function systemStatus(): SystemStatus {
  const slots: SlotStatusView[] = SLOT_ORDER.map((slot) => ({
    slot,
    providerId: PROVIDERS[slot].identity.id,
    providerName: PROVIDERS[slot].identity.name,
    mode: 'demo' as const,
    isDemo: true,
    reason: SLOT_REASON[slot],
    ...(PROVIDERS[slot].identity.attribution
      ? { attribution: PROVIDERS[slot].identity.attribution }
      : {}),
  }))

  return {
    version: '1.0.0',
    buildId: 'artifact',
    startedAt: STARTED_AT,
    slots,
    anyDemo: true,
    anyDegraded: false,
  }
}

const STARTED_AT = nowIso()

const list = (raw: string | null): string[] =>
  (raw ?? '')
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean)
    .slice(0, 40)

const clampLimit = (raw: string | null, fallback: number, max: number): number => {
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback
  return Math.min(Math.floor(parsed), max)
}

/**
 * Resolve one GET path to an envelope.
 *
 * Exported for the drift test, which walks every path `api` can produce and
 * asserts none of them falls through to the 404 at the bottom.
 */
export async function handleGet(path: string): Promise<ApiEnvelope<unknown>> {
  const url = new URL(path, 'http://artifact.local')
  const p = url.pathname
  const q = url.searchParams

  // --- System ---------------------------------------------------------------
  if (p === '/api/system/status') return selfEnvelope(systemStatus())
  if (p === '/api/system/build') return selfEnvelope({ buildId: 'artifact' })
  if (p === '/api/system/cache') {
    // No server, therefore no server-side cache to describe. Saying so is more
    // useful than an empty list that looks like a cache which happens to be cold.
    return selfEnvelope({ policies: [], entries: [] })
  }

  // --- Market ---------------------------------------------------------------
  if (p === '/api/market/strip') {
    const symbols = list(q.get('symbols'))
    if (symbols.length === 0) bad('symbols is required')
    return demoEnvelope(await PROVIDERS.market.strip(symbols))
  }
  if (p === '/api/market/quotes') {
    const symbols = list(q.get('symbols'))
    if (symbols.length === 0) bad('symbols is required')
    return demoEnvelope(await PROVIDERS.market.quotes(symbols))
  }
  if (p === '/api/market/series') {
    const symbol = list(q.get('symbol'))[0]
    if (!symbol) bad('symbol is required')
    return demoEnvelope(
      await PROVIDERS.market.series(symbol, (q.get('timeframe') ?? '1Y') as Timeframe),
    )
  }
  if (p === '/api/market/movers') {
    return demoEnvelope(
      await PROVIDERS.market.movers(
        (q.get('category') ?? 'gainers') as MoverCategory,
        clampLimit(q.get('limit'), 8, 50),
      ),
    )
  }
  if (p === '/api/market/sectors') return demoEnvelope(await PROVIDERS.market.sectors())
  if (p === '/api/market/heatmap') {
    const level = (q.get('level') ?? 'sector') as 'sector' | 'industry' | 'constituent'
    return demoEnvelope(await PROVIDERS.market.heatmap(level))
  }
  if (p === '/api/market/status') return demoEnvelope(await PROVIDERS.market.status())
  if (p === '/api/market/search') {
    const query = (q.get('q') ?? '').slice(0, 40)
    if (!query.trim()) return selfEnvelope([])
    return demoEnvelope(await PROVIDERS.market.search(query))
  }
  if (p === '/api/market/instruments') {
    const symbols = list(q.get('symbols'))
    if (symbols.length === 0) bad('symbols is required')
    const resolved = await Promise.all(symbols.map((s) => PROVIDERS.market.resolve(s)))
    return demoEnvelope(resolved.filter((i): i is NonNullable<typeof i> => i !== null))
  }

  // --- Company --------------------------------------------------------------
  const company = /^\/api\/company\/([^/]+)\/(fundamentals|filings)$/.exec(p)
  if (company) {
    const symbol = decodeURIComponent(company[1] as string).toUpperCase()
    if (company[2] === 'fundamentals') {
      return demoEnvelope(await PROVIDERS.fundamentals.fundamentals(symbol))
    }
    return demoEnvelope(
      await PROVIDERS.filings.filings(symbol, { limit: clampLimit(q.get('limit'), 20, 100) }),
    )
  }

  // --- Macro ----------------------------------------------------------------
  if (p === '/api/macro/catalogue') {
    const category = q.get('category') ?? undefined
    return demoEnvelope(await PROVIDERS.macro.catalogue(category as MacroCategory | undefined))
  }
  if (p === '/api/macro/series') {
    const id = (q.get('id') ?? '').trim()
    if (!id) bad('id is required')
    return demoEnvelope(await PROVIDERS.macro.series(id))
  }
  if (p === '/api/macro/curve') {
    return demoEnvelope(await PROVIDERS.macro.yieldCurve(['1D', '1W', '1M', '1Y']))
  }

  // --- News -----------------------------------------------------------------
  if (p === '/api/news') {
    const symbols = list(q.get('symbols'))
    return demoEnvelope(
      await PROVIDERS.news.latest({
        limit: clampLimit(q.get('limit'), 12, 50),
        ...(symbols.length > 0 ? { symbols } : {}),
      }),
    )
  }

  // --- AI -------------------------------------------------------------------
  if (p === '/api/ai/narrative') {
    return demoEnvelope(await PROVIDERS.ai.narrative(await narrativeContext()))
  }

  throw new ApiError(`No route for ${p}`, 'not_found')
}

const narrativeContext = () =>
  buildNarrativeContext({
    market: PROVIDERS.market,
    news: PROVIDERS.news,
    macro: PROVIDERS.macro,
  })

export async function handlePost(path: string, body: unknown): Promise<ApiEnvelope<unknown>> {
  if (path !== '/api/ai/ask') throw new ApiError(`No route for ${path}`, 'not_found')

  const { question, route, symbol } = (body ?? {}) as {
    question?: string
    route?: string
    symbol?: string
  }
  if (!question?.trim()) bad('question is required')

  // The briefing is part of the answer's grounding, exactly as on the server:
  // the assistant is told what the market did before it is asked about it, and
  // it cannot reach a provider itself. If the briefing fails the question is
  // still answered, from a narrower context.
  const narrative = await PROVIDERS.ai.narrative(await narrativeContext()).catch(() => null)

  return demoEnvelope(
    await PROVIDERS.ai.ask(question.slice(0, 500), {
      asOf: nowIso(),
      ...(route ? { route: route.slice(0, 120) } : {}),
      ...(symbol ? { symbol: symbol.slice(0, 12).toUpperCase() } : {}),
      ...(narrative ? { narrative } : {}),
    }),
  )
}

/**
 * The transport itself.
 *
 * Async by construction even though nothing here touches a network: the views
 * await their data, show skeletons while they wait, and would render subtly
 * differently against a transport that resolved synchronously.
 */
export const artifactTransport: ApiTransport = {
  id: 'artifact-demo',
  get: <T>(path: string) => handleGet(path) as Promise<ApiEnvelope<T>>,
  post: <T>(path: string, body: unknown) => handlePost(path, body) as Promise<ApiEnvelope<T>>,
}
