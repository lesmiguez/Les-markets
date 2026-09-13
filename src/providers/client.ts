/**
 * Browser-side data client.
 *
 * The browser never talks to a vendor directly — it talks to this application's
 * own API, which holds the credentials. That is what keeps keys server-side
 * and makes provider swaps invisible to the interface.
 *
 * Every response is an envelope carrying the provider mode, which this module
 * records centrally so the status bar can report degradation without every
 * panel having to thread it through.
 */

import { signal, type ReadSignal } from '../core/signal.ts'
import type {
  ApiEnvelope,
  AskResult,
  CompanyFundamentals,
  Filing,
  HeatMapNode,
  Instrument,
  MacroCategory,
  MacroSeries,
  MarketNarrative,
  MarketStatus,
  Mover,
  MoverCategory,
  NewsItem,
  PriceSeries,
  QuoteWithSpark,
  Quote,
  RateSpread,
  SectorPerformance,
  SlotMode,
  Timeframe,
  YieldCurveSet,
} from '../domain/types.ts'

/** Re-exported so views never re-declare the slot vocabulary. */
export type ProviderMode = SlotMode

export interface SlotStatusView {
  slot: string
  providerId: string
  providerName: string
  mode: ProviderMode
  isDemo: boolean
  reason?: string
  attribution?: string
  delayMinutes?: number
  lastError?: { message: string; at: string }
  /** For `stale`: when the observation being served was retrieved. */
  servedFrom?: string
}

export interface SystemStatus {
  version: string
  buildId: string
  startedAt: string
  slots: SlotStatusView[]
  anyDemo: boolean
  anyDegraded: boolean
}

/** Aggregate provider mode, surfaced in the status bar. */
const modes = signal<Record<string, ProviderMode>>({})
export const providerModes: ReadSignal<Record<string, ProviderMode>> = modes

/** Set when any request fails outright, so the shell can show an offline note. */
const transportError = signal<string | null>(null)
export const transportProblem: ReadSignal<string | null> = transportError

export class ApiError extends Error {
  readonly code: string
  readonly impact: string | undefined

  constructor(message: string, code: string, impact?: string) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.impact = impact
  }
}

interface RequestOptions {
  signal?: AbortSignal
  /** Records the returned mode against this slot name. */
  slot?: string
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  let response: Response
  try {
    response = await fetch(path, {
      headers: { accept: 'application/json' },
      ...(options.signal ? { signal: options.signal } : {}),
    })
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err
    transportError.set('Cannot reach the LES Markets server.')
    throw new ApiError(
      'Cannot reach the LES Markets server.',
      'offline',
      'No data can be refreshed.',
    )
  }

  if (!response.ok) {
    let code = `http_${response.status}`
    let message = `Request failed (${response.status})`
    let impact: string | undefined
    try {
      const body = (await response.json()) as {
        error?: { code: string; message: string; impact?: string }
      }
      if (body.error) {
        code = body.error.code
        message = body.error.message
        impact = body.error.impact
      }
    } catch {
      // Response had no JSON body; the status-derived message stands.
    }
    throw new ApiError(message, code, impact)
  }

  transportError.set(null)
  const envelope = (await response.json()) as ApiEnvelope<T>
  if (options.slot && envelope.meta?.mode) {
    const slot = options.slot
    const mode = envelope.meta.mode
    if (modes.peek()[slot] !== mode) modes.update((m) => ({ ...m, [slot]: mode }))
  }
  return envelope.data
}

const qs = (params: Record<string, string | number | undefined>): string => {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value))
  }
  const s = search.toString()
  return s ? `?${s}` : ''
}

// -----------------------------------------------------------------------------

export const api = {
  system: {
    status: (signal?: AbortSignal): Promise<SystemStatus> =>
      request<SystemStatus>('/api/system/status', { ...(signal ? { signal } : {}) }),
  },

  market: {
    strip: (symbols: readonly string[], signal?: AbortSignal): Promise<QuoteWithSpark[]> =>
      request(`/api/market/strip${qs({ symbols: symbols.join(',') })}`, {
        slot: 'market',
        ...(signal ? { signal } : {}),
      }),

    quotes: (symbols: readonly string[], signal?: AbortSignal): Promise<Quote[]> =>
      request(`/api/market/quotes${qs({ symbols: symbols.join(',') })}`, {
        slot: 'market',
        ...(signal ? { signal } : {}),
      }),

    series: (symbol: string, timeframe: Timeframe, signal?: AbortSignal): Promise<PriceSeries> =>
      request(`/api/market/series${qs({ symbol, timeframe })}`, {
        slot: 'market',
        ...(signal ? { signal } : {}),
      }),

    movers: (category: MoverCategory, limit?: number, signal?: AbortSignal): Promise<Mover[]> =>
      request(`/api/market/movers${qs({ category, limit })}`, {
        slot: 'market',
        ...(signal ? { signal } : {}),
      }),

    sectors: (signal?: AbortSignal): Promise<SectorPerformance[]> =>
      request('/api/market/sectors', { slot: 'market', ...(signal ? { signal } : {}) }),

    heatmap: (
      level: 'sector' | 'industry' | 'constituent',
      signal?: AbortSignal,
    ): Promise<HeatMapNode> =>
      request(`/api/market/heatmap${qs({ level })}`, {
        slot: 'market',
        ...(signal ? { signal } : {}),
      }),

    status: (signal?: AbortSignal): Promise<MarketStatus> =>
      request('/api/market/status', { slot: 'market', ...(signal ? { signal } : {}) }),

    search: (query: string, signal?: AbortSignal): Promise<Instrument[]> =>
      request(`/api/market/search${qs({ q: query })}`, {
        slot: 'market',
        ...(signal ? { signal } : {}),
      }),

    /** Reference data (name, sector, industry) for a symbol list. */
    instruments: (symbols: readonly string[], signal?: AbortSignal): Promise<Instrument[]> =>
      request(`/api/market/instruments${qs({ symbols: symbols.join(',') })}`, {
        slot: 'market',
        ...(signal ? { signal } : {}),
      }),
  },

  company: {
    fundamentals: (symbol: string, signal?: AbortSignal): Promise<CompanyFundamentals> =>
      request(`/api/company/${encodeURIComponent(symbol)}/fundamentals`, {
        slot: 'fundamentals',
        ...(signal ? { signal } : {}),
      }),

    filings: (symbol: string, limit?: number, signal?: AbortSignal): Promise<Filing[]> =>
      request(`/api/company/${encodeURIComponent(symbol)}/filings${qs({ limit })}`, {
        slot: 'filings',
        ...(signal ? { signal } : {}),
      }),
  },

  macro: {
    catalogue: (category?: MacroCategory, signal?: AbortSignal): Promise<MacroSeries[]> =>
      request(`/api/macro/catalogue${qs({ category })}`, {
        slot: 'macro',
        ...(signal ? { signal } : {}),
      }),

    series: (id: string, signal?: AbortSignal): Promise<MacroSeries> =>
      request(`/api/macro/series${qs({ id })}`, { slot: 'macro', ...(signal ? { signal } : {}) }),

    /** The curve, plus the spreads the server derived from it. */
    yieldCurve: (signal?: AbortSignal): Promise<YieldCurveSet & { spreads: RateSpread[] }> =>
      request('/api/macro/curve', { slot: 'macro', ...(signal ? { signal } : {}) }),
  },

  news: {
    latest: (
      limit?: number,
      symbols?: readonly string[],
      signal?: AbortSignal,
    ): Promise<NewsItem[]> =>
      request(`/api/news${qs({ limit, symbols: symbols?.join(',') })}`, {
        slot: 'news',
        ...(signal ? { signal } : {}),
      }),
  },

  ai: {
    narrative: (signal?: AbortSignal): Promise<MarketNarrative> =>
      request('/api/ai/narrative', { slot: 'ai', ...(signal ? { signal } : {}) }),

    ask: async (question: string, route?: string, symbol?: string): Promise<AskResult> => {
      const response = await fetch('/api/ai/ask', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ question, route, symbol }),
      })
      if (!response.ok) {
        throw new ApiError('The assistant could not answer that.', `http_${response.status}`)
      }
      const envelope = (await response.json()) as ApiEnvelope<AskResult>
      return envelope.data
    },
  },
}
