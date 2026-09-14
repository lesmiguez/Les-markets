/**
 * Provider registry.
 *
 * Resolves each provider slot independently from configuration, and wraps
 * every call so that a live provider failing degrades to the demo engine
 * *visibly* rather than silently. The envelope it returns carries the mode,
 * which is what the status bar and the panel headers render.
 *
 * The degradation policy is deliberate: showing demo data unlabelled would be
 * worse than showing an error, so `degraded` is a distinct mode from both
 * `live` and `demo` and the UI treats it as a warning state.
 */

import type { ApiEnvelope, SlotMode } from '../domain/types.ts'
import { ProviderError, type Provider, type ProviderSet, type ProviderSlot } from './types.ts'
import { LastKnownGoodStore } from './lastKnownGood.ts'
import { demoMarketProvider } from './demo/market.ts'
import { demoMacroProvider } from './demo/macro.ts'
import { demoFundamentalsProvider } from './demo/fundamentals.ts'
import { demoNewsProvider } from './demo/news.ts'
import { demoFilingsProvider } from './demo/filings.ts'
import { demoAIProvider } from './demo/narrative.ts'
import { FredMacroProvider } from './live/fred.ts'
import { TreasuryCurveProvider } from './live/treasury.ts'
import { EdgarFilingsProvider } from './live/edgar.ts'
import { SecFundamentalsProvider } from './live/sec.ts'
import { SecClient } from './live/secClient.ts'
import { AlpacaClient } from './live/alpacaClient.ts'
import { AlpacaMarketProvider } from './live/alpaca.ts'
import { FEEDS } from './live/alpacaFeed.ts'
import { FredMarketProvider } from './live/fredMarket.ts'
import { NavProvider } from './live/nav.ts'
import { MarketRouter, type MarketRoutes } from './live/marketRouter.ts'

/** What configuration asks of a slot, as opposed to what it ends up doing. */
export type SlotPreference = 'auto' | 'live' | 'demo'

export interface RegistryConfig {
  modes: Record<ProviderSlot, SlotPreference>
  fredApiKey?: string
  treasuryEnabled: boolean
  secUserAgent?: string
  alpacaKeyId?: string
  alpacaSecretKey?: string
  tiingoApiKey?: string
  anthropicApiKey?: string
  marketVendor?: string
  fundamentalsVendor?: string
  newsVendor?: string
}

export interface SlotStatus {
  slot: ProviderSlot
  providerId: string
  providerName: string
  mode: SlotMode
  /** True when what this slot is serving is synthetic. */
  isDemo: boolean
  /** Why this slot is not live, when it is not. */
  reason?: string
  attribution?: string
  delayMinutes?: number
  lastError?: { message: string; at: string }
  /** For `stale`: when the observation being served was retrieved. */
  servedFrom?: string
  /**
   * What the slot is actually serving, where the provider name alone is not a
   * complete claim.
   *
   * `market: live` is true when Alpaca is configured, but it does not say
   * whether prices come from one exchange or the consolidated tape — and those
   * are different claims about the same number. This carries `LIVE · IEX` or
   * `DELAYED · SIP` so the badge states coverage as well as state.
   */
  detail?: string
  /**
   * What the slot serves live and what it still delegates, where it is partly
   * one and partly the other. A live badge must not imply a live heat map.
   */
  scope?: string
}

const DEMO: ProviderSet = {
  market: demoMarketProvider,
  fundamentals: demoFundamentalsProvider,
  macro: demoMacroProvider,
  news: demoNewsProvider,
  filings: demoFilingsProvider,
  ai: demoAIProvider,
}

export class ProviderRegistry {
  private readonly live: Partial<ProviderSet> = {}
  private readonly reasons = new Map<ProviderSlot, string>()
  private readonly errors = new Map<ProviderSlot, { message: string; at: string }>()
  /** Slots currently serving something other than a fresh live answer. */
  private readonly state = new Map<ProviderSlot, 'stale' | 'degraded'>()
  private readonly retained = new LastKnownGoodStore()
  /**
   * One SEC transport for both EDGAR-backed slots, built lazily so a missing
   * User-Agent is reported once against each slot that wanted it rather than
   * throwing during construction.
   */
  private sec: SecClient | null | undefined
  /** Held so the status page can report which feed is answering. */
  private alpaca: AlpacaClient | null = null
  private marketRouter: MarketRouter | null = null

  private readonly config: RegistryConfig

  constructor(config: RegistryConfig) {
    this.config = config
    this.resolveMacro()
    this.resolveFilings()
    this.resolveMarket()
    this.resolveFundamentals()
    this.resolveNews()
    this.resolveAI()
  }

  /** The demo engine, always available, used for fallback. */
  get demo(): ProviderSet {
    return DEMO
  }

  provider<S extends ProviderSlot>(slot: S): ProviderSet[S] {
    return (this.live[slot] ?? DEMO[slot]) as ProviderSet[S]
  }

  /**
   * Run a provider call.
   *
   * The order of preference on failure is the whole point of this method:
   *
   *   1. the live provider's answer                      → `live`
   *   2. the last real observation we retained for it    → `stale`
   *   3. the demo engine, said out loud                  → `degraded`
   *
   * Step 2 is what stops a network blip from replacing a real Treasury curve
   * with a synthetic one. A six-hour-old real yield labelled "retrieved at
   * 09:14" is useful; a fabricated current yield is not, however plausible.
   *
   * `key` identifies the request, not just the slot, so that a failed lookup of
   * one company does not serve another company's retained financials.
   */
  async execute<S extends ProviderSlot, T>(
    slot: S,
    key: string,
    call: (provider: ProviderSet[S]) => Promise<T>,
    fallback?: (provider: ProviderSet[S]) => Promise<T>,
  ): Promise<ApiEnvelope<T>> {
    const liveProvider = this.live[slot] as ProviderSet[S] | undefined
    const generatedAt = new Date().toISOString()
    const cacheKey = `${slot}::${key}`

    if (liveProvider) {
      const providerName = (liveProvider as Provider).identity.name
      try {
        const data = await call(liveProvider)
        this.retained.remember(cacheKey, data, providerName)
        this.state.delete(slot)
        this.errors.delete(slot)
        return { data, meta: { provider: providerName, mode: 'live', generatedAt } }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        const impact = err instanceof ProviderError ? err.impact : undefined
        const reason = impact ? `${message} ${impact}` : message
        this.errors.set(slot, { message, at: generatedAt })

        const retained = this.retained.recall<T>(cacheKey)
        if (retained) {
          this.state.set(slot, 'stale')
          return {
            data: retained.value,
            meta: {
              provider: retained.provider,
              mode: 'stale',
              degradedReason: reason,
              servedFrom: retained.retrievedAt,
              generatedAt,
            },
          }
        }

        this.state.set(slot, 'degraded')
        const demoProvider = DEMO[slot] as ProviderSet[S]
        const data = await (fallback ?? call)(demoProvider)
        return {
          data,
          meta: {
            provider: (demoProvider as Provider).identity.name,
            mode: 'degraded',
            degradedReason: reason,
            generatedAt,
          },
        }
      }
    }

    const demoProvider = DEMO[slot] as ProviderSet[S]
    const data = await (fallback ?? call)(demoProvider)
    return {
      data,
      meta: {
        provider: (demoProvider as Provider).identity.name,
        mode: this.config.modes[slot] === 'demo' ? 'demo' : 'unconfigured',
        ...(this.reasons.has(slot) ? { degradedReason: this.reasons.get(slot) } : {}),
        generatedAt,
      },
    }
  }

  /** Per-slot status, rendered in the status bar and on the Settings page. */
  status(): SlotStatus[] {
    const slots: ProviderSlot[] = ['market', 'fundamentals', 'macro', 'news', 'filings', 'ai']
    return slots.map((slot) => {
      const liveProvider = this.live[slot] as Provider | undefined
      const active = (liveProvider ?? (DEMO[slot] as Provider)).identity
      const mode: SlotMode = liveProvider
        ? (this.state.get(slot) ?? 'live')
        : this.config.modes[slot] === 'demo'
          ? 'demo'
          : 'unconfigured'

      const reason = this.reasons.get(slot)
      const lastError = this.errors.get(slot)
      const feedDetail =
        slot === 'market' && liveProvider && this.marketRouter ? this.marketDetail() : null
      return {
        slot,
        providerId: active.id,
        providerName: mode === 'degraded' ? (DEMO[slot] as Provider).identity.name : active.name,
        mode,
        // `stale` serves a real observation that has aged; it is not synthetic.
        isDemo: mode === 'demo' || mode === 'unconfigured' || mode === 'degraded',
        ...(reason ? { reason } : {}),
        ...(active.attribution ? { attribution: active.attribution } : {}),
        ...(active.delayMinutes !== undefined ? { delayMinutes: active.delayMinutes } : {}),
        ...(lastError ? { lastError } : {}),
        ...(feedDetail ? feedDetail : {}),
      }
    })
  }

  /**
   * How the market slot describes itself when Alpaca is answering.
   *
   * Two separate facts, because one without the other misleads: which feed the
   * prices come from, and which parts of the slot those prices reach.
   */
  private marketDetail(): { detail: string; scope: string } {
    const router = this.marketRouter
    const configured = router?.availability().filter((a) => a.configured) ?? []

    // The equity feed leads the badge because it is the only route that can be
    // live at all; everything else is a published daily figure. Where no equity
    // feed is configured the badge says EOD rather than borrowing a liveness
    // none of the remaining routes has.
    const detail = this.alpaca
      ? (() => {
          const descriptor = FEEDS[this.alpaca.feedFor('current')]
          return `${descriptor.delayMinutes > 0 ? 'DELAYED' : 'LIVE'} · ${descriptor.label}`
        })()
      : configured.length > 0
        ? 'EOD · published sources'
        : 'DEMO'

    const scope =
      configured.length > 0
        ? `${configured.map((a) => a.detail).join('; ')}. Breadth, sectors, the heat map and movers describe the tracked universe rather than the US market, and stay synthetic.`
        : 'Nothing is configured; every figure in this slot is synthetic.'

    return { detail, scope }
  }

  /** True when every slot is serving a fresh live answer. */
  get allLive(): boolean {
    return this.status().every((s) => s.mode === 'live')
  }

  /** Forget retained observations — used by the cache-clear endpoint. */
  forgetRetained(prefix?: string): void {
    this.retained.forget(prefix)
  }

  // ---------------------------------------------------------------------------

  private wants(slot: ProviderSlot): boolean {
    return this.config.modes[slot] !== 'demo'
  }

  private skip(slot: ProviderSlot, reason: string): void {
    this.reasons.set(
      slot,
      this.config.modes[slot] === 'demo' ? 'Pinned to the demo engine by configuration.' : reason,
    )
  }

  private resolveMacro(): void {
    if (!this.wants('macro')) {
      this.skip('macro', 'Pinned to the demo engine by configuration.')
      return
    }
    if (!this.config.fredApiKey) {
      this.skip('macro', 'FRED_API_KEY is not set. Add a free key to serve live macro data.')
      return
    }
    try {
      const fred = new FredMacroProvider(this.config.fredApiKey)
      // Treasury is the primary source for the curve; FRED serves everything else.
      this.live.macro = this.config.treasuryEnabled ? new TreasuryCurveProvider(fred) : fred
    } catch (err) {
      this.skip('macro', err instanceof Error ? err.message : String(err))
    }
  }

  /**
   * The shared SEC client, or null with the reason recorded against the slot.
   *
   * Both EDGAR-backed slots go through one client so there is a single ticker
   * index and a single rate limiter: two clients would make two requests where
   * the SEC expects one, against a service whose rate conditions are terms of
   * use rather than a suggestion.
   */
  private secClient(slot: ProviderSlot): SecClient | null {
    if (this.sec !== undefined) {
      if (!this.sec) {
        this.skip(
          slot,
          'SEC_USER_AGENT is not set. The SEC requires a contact string on every request.',
        )
      }
      return this.sec
    }

    if (!this.config.secUserAgent) {
      this.sec = null
      this.skip(
        slot,
        'SEC_USER_AGENT is not set. The SEC requires a contact string on every request.',
      )
      return null
    }

    try {
      this.sec = new SecClient(this.config.secUserAgent)
      return this.sec
    } catch (err) {
      this.sec = null
      this.skip(slot, err instanceof Error ? err.message : String(err))
      return null
    }
  }

  private resolveFilings(): void {
    if (!this.wants('filings')) {
      this.skip('filings', 'Pinned to the demo engine by configuration.')
      return
    }
    const client = this.secClient('filings')
    if (!client) return
    try {
      this.live.filings = new EdgarFilingsProvider(client)
    } catch (err) {
      this.skip('filings', err instanceof Error ? err.message : String(err))
    }
  }

  /**
   * Equity and ETF prices come from Alpaca; everything else on this slot does
   * not, and the provider composes rather than replaces.
   *
   * The slot reports `live` once Alpaca is configured, but that says only that
   * *some* of it is real. Indices, futures, FX, breadth, sectors, the heat map
   * and movers are delegated to the demo engine and keep their own `demo`
   * provenance, so each panel still states its own truth. Panel provenance
   * governs; the slot badge never overrides it.
   */
  private resolveMarket(): void {
    if (!this.wants('market')) {
      this.skip('market', 'Pinned to the demo engine by configuration.')
      return
    }

    if (this.config.marketVendor && this.config.marketVendor.toLowerCase() !== 'alpaca') {
      this.skip(
        'market',
        `MARKET_DATA_VENDOR is set to "${this.config.marketVendor}" but no adapter is registered for it. Unset it, or set it to "alpaca".`,
      )
      return
    }

    // Each route is optional and independent. A configuration with a FRED key
    // and no Alpaca key serves real index closes beside synthetic equities —
    // an odd mix, but an honest one, and better than refusing everything
    // because one credential is missing.
    const routes: MarketRoutes = { demo: DEMO.market }
    const missing: string[] = []

    if (this.config.alpacaKeyId && this.config.alpacaSecretKey) {
      try {
        const client = new AlpacaClient({
          keyId: this.config.alpacaKeyId,
          secretKey: this.config.alpacaSecretKey,
        })
        this.alpaca = client
        routes.alpaca = new AlpacaMarketProvider(client, DEMO.market)
      } catch (err) {
        missing.push(err instanceof Error ? err.message : String(err))
      }
    } else {
      missing.push(
        'ALPACA_API_KEY_ID and ALPACA_API_SECRET_KEY are not set, so US stock and ETF prices are synthetic.',
      )
    }

    if (this.config.fredApiKey) {
      try {
        routes.fred = new FredMarketProvider(this.config.fredApiKey)
      } catch (err) {
        missing.push(err instanceof Error ? err.message : String(err))
      }
    } else {
      missing.push('FRED_API_KEY is not set, so index levels, the VIX, WTI and gold are synthetic.')
    }

    if (this.config.tiingoApiKey) {
      try {
        routes.nav = new NavProvider(this.config.tiingoApiKey)
      } catch (err) {
        missing.push(err instanceof Error ? err.message : String(err))
      }
    } else {
      missing.push('TIINGO_API_KEY is not set, so mutual funds report no NAV.')
    }

    // The 10-year tile reads the curve the macro slot already serves, so the
    // ribbon and the Macro screen can never quote different yields.
    const macro = this.live.macro
    if (macro) routes.curve = () => macro.yieldCurve(['1D'])

    const router = new MarketRouter(routes)
    this.marketRouter = router

    // Nothing configured at all is not a partly-live slot; it is the demo
    // engine with extra steps, and it should report itself as such.
    if (!routes.alpaca && !routes.fred && !routes.nav && !routes.curve) {
      this.skip('market', missing.join(' '))
      return
    }

    this.live.market = router
    if (missing.length > 0) this.reasons.set('market', missing.join(' '))
  }

  /**
   * Statements come from the SEC. Valuation multiples do not, because they need
   * a price this build has no licensed source for — the adapter returns them as
   * unavailable rather than mixing a real earnings figure with a demo price.
   */
  private resolveFundamentals(): void {
    if (!this.wants('fundamentals')) {
      this.skip('fundamentals', 'Pinned to the demo engine by configuration.')
      return
    }
    if (this.config.fundamentalsVendor) {
      this.skip(
        'fundamentals',
        `FUNDAMENTALS_VENDOR is set to "${this.config.fundamentalsVendor}" but no adapter is registered for it. Unset it to use SEC company facts.`,
      )
      return
    }
    const client = this.secClient('fundamentals')
    if (!client) return
    try {
      this.live.fundamentals = new SecFundamentalsProvider(client)
    } catch (err) {
      this.skip('fundamentals', err instanceof Error ? err.message : String(err))
    }
  }

  private resolveNews(): void {
    if (!this.wants('news')) {
      this.skip('news', 'Pinned to the demo engine by configuration.')
      return
    }
    this.skip(
      'news',
      this.config.newsVendor
        ? `NEWS_VENDOR is set to "${this.config.newsVendor}" but no adapter is registered for it.`
        : 'No licensed news feed is configured. This application does not scrape publishers.',
    )
  }

  private resolveAI(): void {
    if (!this.wants('ai')) {
      this.skip('ai', 'Pinned to the rule-based engine by configuration.')
      return
    }
    if (!this.config.anthropicApiKey) {
      this.skip(
        'ai',
        'ANTHROPIC_API_KEY is not set. The rule-based narrative engine is serving instead — it is deterministic and grounded, but it cannot answer open-ended questions.',
      )
      return
    }
    // The orchestrated model provider is Phase 3. Until then, say so rather
    // than pretending the key enabled something.
    this.skip(
      'ai',
      'A model key is present, but the orchestration layer is scheduled for Phase 3. The rule-based engine is serving.',
    )
  }
}
