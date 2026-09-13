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

import type { ApiEnvelope } from '../domain/types.ts'
import { ProviderError, type Provider, type ProviderSet, type ProviderSlot } from './types.ts'
import { demoMarketProvider } from './demo/market.ts'
import { demoMacroProvider } from './demo/macro.ts'
import { demoFundamentalsProvider } from './demo/fundamentals.ts'
import { demoNewsProvider } from './demo/news.ts'
import { demoFilingsProvider } from './demo/filings.ts'
import { demoAIProvider } from './demo/narrative.ts'
import { FredMacroProvider } from './live/fred.ts'
import { TreasuryCurveProvider } from './live/treasury.ts'
import { EdgarFilingsProvider } from './live/edgar.ts'

export type SlotMode = 'auto' | 'live' | 'demo'

export interface RegistryConfig {
  modes: Record<ProviderSlot, SlotMode>
  fredApiKey?: string
  treasuryEnabled: boolean
  secUserAgent?: string
  anthropicApiKey?: string
  marketVendor?: string
  fundamentalsVendor?: string
  newsVendor?: string
}

export interface SlotStatus {
  slot: ProviderSlot
  providerId: string
  providerName: string
  mode: 'live' | 'demo' | 'degraded'
  isDemo: boolean
  /** Why this slot is not live, when it is not. */
  reason?: string
  attribution?: string
  delayMinutes?: number
  lastError?: { message: string; at: string }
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
  private readonly degraded = new Set<ProviderSlot>()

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
   * Run a provider call, falling back to the demo engine when a live provider
   * fails. The returned envelope states which happened.
   */
  async execute<S extends ProviderSlot, T>(
    slot: S,
    call: (provider: ProviderSet[S]) => Promise<T>,
    fallback?: (provider: ProviderSet[S]) => Promise<T>,
  ): Promise<ApiEnvelope<T>> {
    const liveProvider = this.live[slot] as ProviderSet[S] | undefined
    const generatedAt = new Date().toISOString()

    if (liveProvider) {
      try {
        const data = await call(liveProvider)
        this.degraded.delete(slot)
        this.errors.delete(slot)
        return {
          data,
          meta: {
            provider: (liveProvider as Provider).identity.name,
            mode: 'live',
            generatedAt,
          },
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        this.errors.set(slot, { message, at: generatedAt })
        this.degraded.add(slot)
        const impact = err instanceof ProviderError ? err.impact : undefined

        const demoProvider = DEMO[slot] as ProviderSet[S]
        const data = await (fallback ?? call)(demoProvider)
        return {
          data,
          meta: {
            provider: (demoProvider as Provider).identity.name,
            mode: 'degraded',
            degradedReason: impact ? `${message} ${impact}` : message,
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
        mode: 'demo',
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
      const mode: SlotStatus['mode'] = liveProvider
        ? this.degraded.has(slot)
          ? 'degraded'
          : 'live'
        : 'demo'
      const reason = this.reasons.get(slot)
      const lastError = this.errors.get(slot)
      return {
        slot,
        providerId: active.id,
        providerName: mode === 'degraded' ? (DEMO[slot] as Provider).identity.name : active.name,
        mode,
        isDemo: mode !== 'live',
        ...(reason ? { reason } : {}),
        ...(active.attribution ? { attribution: active.attribution } : {}),
        ...(active.delayMinutes !== undefined ? { delayMinutes: active.delayMinutes } : {}),
        ...(lastError ? { lastError } : {}),
      }
    })
  }

  /** True when every slot is serving real data. */
  get allLive(): boolean {
    return this.status().every((s) => s.mode === 'live')
  }

  // ---------------------------------------------------------------------------

  private wants(slot: ProviderSlot): boolean {
    return this.config.modes[slot] !== 'demo'
  }

  private skip(slot: ProviderSlot, reason: string): void {
    if (this.config.modes[slot] === 'demo') {
      this.reasons.set(slot, 'Pinned to the demo engine by configuration.')
    } else {
      this.reasons.set(slot, reason)
    }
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

  private resolveFilings(): void {
    if (!this.wants('filings')) {
      this.skip('filings', 'Pinned to the demo engine by configuration.')
      return
    }
    if (!this.config.secUserAgent) {
      this.skip(
        'filings',
        'SEC_USER_AGENT is not set. The SEC requires a contact string on every request.',
      )
      return
    }
    try {
      this.live.filings = new EdgarFilingsProvider(this.config.secUserAgent)
    } catch (err) {
      this.skip('filings', err instanceof Error ? err.message : String(err))
    }
  }

  private resolveMarket(): void {
    if (!this.wants('market')) {
      this.skip('market', 'Pinned to the demo engine by configuration.')
      return
    }
    // No equity vendor ships enabled. See docs/DATA_PROVIDERS.md for the
    // comparison of licensed options and what each one permits.
    this.skip(
      'market',
      this.config.marketVendor
        ? `MARKET_DATA_VENDOR is set to "${this.config.marketVendor}" but no adapter is registered for it.`
        : 'No equity market-data vendor is configured. See docs/DATA_PROVIDERS.md.',
    )
  }

  private resolveFundamentals(): void {
    if (!this.wants('fundamentals')) {
      this.skip('fundamentals', 'Pinned to the demo engine by configuration.')
      return
    }
    this.skip(
      'fundamentals',
      this.config.fundamentalsVendor
        ? `FUNDAMENTALS_VENDOR is set to "${this.config.fundamentalsVendor}" but no adapter is registered for it.`
        : 'No fundamentals vendor is configured. SEC company-facts is the intended Phase 2 source.',
    )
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
