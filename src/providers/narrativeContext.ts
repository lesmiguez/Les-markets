/**
 * The grounded context handed to the AI layer.
 *
 * Assembled from providers and nothing else. The narrative provider cannot
 * reach a provider itself — it only sees what is in the object this function
 * returns — and that is the mechanism that stops it asserting market data
 * nobody gave it.
 *
 * Shared rather than duplicated. Both places that need it — the server's
 * `/api/ai/narrative` route and the Claude Artifact's in-process transport —
 * must ground the model on exactly the same facts; two copies of this would
 * diverge and the artifact's briefing would quietly start describing a
 * different market from the application's.
 */

import type {
  MarketDataProvider,
  MacroDataProvider,
  NarrativeContext,
  NewsProvider,
} from './types.ts'
import { RIBBON_SYMBOLS } from '../domain/instruments.ts'

/**
 * The instruments the briefing is grounded on — the ribbon, exactly.
 *
 * Taken from the registry rather than re-listed, so the briefing can never
 * describe a market the ribbon above it is not showing.
 */
const STRIP = RIBBON_SYMBOLS
const INDICES = new Set(['SPX', 'NDX', 'RUT', 'DJI', 'VIX'])
const COMMODITIES = new Set(['CL', 'GC', 'DXY', 'DTWEXBGS'])

export interface NarrativeSources {
  market: MarketDataProvider
  news: NewsProvider
  macro: MacroDataProvider
}

export async function buildNarrativeContext(sources: NarrativeSources): Promise<NarrativeContext> {
  const { market, news, macro } = sources

  const [strip, sectors, headlines, curve] = await Promise.all([
    market.strip([...STRIP]),
    market.sectors(),
    news.latest({ limit: 6 }).catch(() => []),
    macro.yieldCurve(['1D']).catch(() => null),
  ])

  const indices = strip.filter((q) => INDICES.has(q.symbol))
  const commodities = strip.filter((q) => COMMODITIES.has(q.symbol))
  const volatility = strip.find((q) => q.symbol === 'VIX')

  const rates = curve
    ? curve.current.points.map((point) => {
        const prior = curve.comparisons['1D']?.points.find((p) => p.tenor === point.tenor)
        return {
          tenor: point.tenor,
          yield: point.yield,
          change: prior ? point.yield - prior.yield : 0,
        }
      })
    : (() => {
        // No curve: the ten-year on the strip is the one rate still available.
        const ten = strip.find((q) => q.symbol === 'US10Y')
        return ten ? [{ tenor: '10Y', yield: ten.last, change: ten.change }] : []
      })()

  // Real advance/decline counts where the provider supplies them, rather than
  // a proxy derived from sector signs.
  const breadth = market.breadth ? await market.breadth().catch(() => null) : null

  return {
    asOf: new Date().toISOString(),
    indices,
    sectors,
    rates,
    commodities,
    ...(volatility ? { volatility } : {}),
    ...(breadth ? { breadth: { advancers: breadth.advancers, decliners: breadth.decliners } } : {}),
    headlines,
  }
}
