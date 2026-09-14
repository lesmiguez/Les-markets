/**
 * Environment configuration.
 *
 * Reads `.env` if present, then the process environment (which wins). Secrets
 * are read here and nowhere else, and this module never logs a value — only
 * whether a key is present.
 */

import { readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import type { ProviderSlot } from '../src/providers/types.ts'
import type { RegistryConfig, SlotPreference } from '../src/providers/registry.ts'
import type { FreshnessOverrides } from './freshness.ts'

export interface ServerConfig {
  port: number
  host: string
  isProduction: boolean
  isDev: boolean
  /** The shared passphrase for the private-access gate. Never logged. */
  accessPassphrase?: string
  registry: RegistryConfig
  /** Per-class freshness overrides; the defaults live in `freshness.ts`. */
  freshness: FreshnessOverrides
}

/** Minimal .env parser — KEY=value, # comments, optional quotes. */
function parseEnvFile(contents: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq === -1) continue
    const key = line.slice(0, eq).trim()
    let value = line.slice(eq + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    if (key) out[key] = value
  }
  return out
}

function readEnv(root: string): Record<string, string> {
  const file = path.join(root, '.env')
  const fromFile = existsSync(file) ? parseEnvFile(readFileSync(file, 'utf8')) : {}
  // The real environment takes precedence over the file.
  return { ...fromFile, ...(process.env as Record<string, string>) }
}

function slotMode(raw: string | undefined): SlotPreference {
  const value = (raw ?? 'auto').toLowerCase()
  return value === 'live' || value === 'demo' ? value : 'auto'
}

function num(raw: string | undefined, fallback: number): number {
  const parsed = Number(raw)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

export function loadConfig(root: string): ServerConfig {
  const env = readEnv(root)

  const modes: Record<ProviderSlot, SlotPreference> = {
    market: slotMode(env['LES_PROVIDER_MARKET']),
    fundamentals: slotMode(env['LES_PROVIDER_FUNDAMENTALS']),
    macro: slotMode(env['LES_PROVIDER_MACRO']),
    news: slotMode(env['LES_PROVIDER_NEWS']),
    filings: slotMode(env['LES_PROVIDER_FILINGS']),
    ai: slotMode(env['LES_PROVIDER_AI']),
  }

  const nodeEnv = env['NODE_ENV'] ?? 'development'
  const isProduction = nodeEnv === 'production'

  return {
    port: num(env['PORT'], 4317),
    /**
     * What the server binds to.
     *
     * Loopback in development, so `npm run serve` on a laptop is reachable from
     * that laptop and nowhere else — including from other machines on a café
     * network. In production the process sits inside a container whose only
     * route in is the platform's proxy, and binding to loopback there would
     * make it unreachable from anything, including the health check.
     *
     * `HOST` overrides both, for the case this does not anticipate.
     */
    host: env['HOST'] ?? (isProduction ? '0.0.0.0' : '127.0.0.1'),
    isProduction,
    ...(env['LES_ACCESS_PASSPHRASE'] ? { accessPassphrase: env['LES_ACCESS_PASSPHRASE'] } : {}),
    isDev: env['LES_DEV'] === '1' || !isProduction,
    registry: {
      modes,
      ...(env['FRED_API_KEY'] ? { fredApiKey: env['FRED_API_KEY'] } : {}),
      treasuryEnabled: (env['TREASURY_ENABLED'] ?? 'true') !== 'false',
      ...(env['SEC_USER_AGENT'] ? { secUserAgent: env['SEC_USER_AGENT'] } : {}),
      ...(env['ALPACA_API_KEY_ID'] ? { alpacaKeyId: env['ALPACA_API_KEY_ID'] } : {}),
      ...(env['ALPACA_API_SECRET_KEY'] ? { alpacaSecretKey: env['ALPACA_API_SECRET_KEY'] } : {}),
      ...(env['TIINGO_API_KEY'] ? { tiingoApiKey: env['TIINGO_API_KEY'] } : {}),
      ...(env['ANTHROPIC_API_KEY'] ? { anthropicApiKey: env['ANTHROPIC_API_KEY'] } : {}),
      ...(env['MARKET_DATA_VENDOR'] ? { marketVendor: env['MARKET_DATA_VENDOR'] } : {}),
      ...(env['FUNDAMENTALS_VENDOR'] ? { fundamentalsVendor: env['FUNDAMENTALS_VENDOR'] } : {}),
      ...(env['NEWS_VENDOR'] ? { newsVendor: env['NEWS_VENDOR'] } : {}),
    },
    /**
     * Per-class freshness overrides.
     *
     * The defaults live in `server/freshness.ts`, next to the reasoning for
     * each one. These exist so a deployment can be more conservative with an
     * upstream it pays for; an unset variable means "use the declared policy",
     * not "use zero".
     */
    freshness: {
      ...(env['CACHE_TTL_QUOTES'] ? { quote: num(env['CACHE_TTL_QUOTES'], 15) } : {}),
      ...(env['CACHE_TTL_SERIES'] ? { series: num(env['CACHE_TTL_SERIES'], 300) } : {}),
      ...(env['CACHE_TTL_MACRO'] ? { macroSeries: num(env['CACHE_TTL_MACRO'], 3600) } : {}),
      ...(env['CACHE_TTL_NEWS'] ? { news: num(env['CACHE_TTL_NEWS'], 180) } : {}),
      ...(env['CACHE_TTL_FILINGS'] ? { filings: num(env['CACHE_TTL_FILINGS'], 3600) } : {}),
      ...(env['CACHE_TTL_FUNDAMENTALS']
        ? { fundamentals: num(env['CACHE_TTL_FUNDAMENTALS'], 21600) }
        : {}),
      ...(env['CACHE_TTL_NAV'] ? { nav: num(env['CACHE_TTL_NAV'], 3600) } : {}),
      ...(env['CACHE_TTL_REFERENCE_PRICE']
        ? { referencePrice: num(env['CACHE_TTL_REFERENCE_PRICE'], 1800) }
        : {}),
    } satisfies FreshnessOverrides,
  }
}

/** Presence-only report for the Settings page. Never returns a value. */
export function secretsPresent(root: string): Record<string, boolean> {
  const env = readEnv(root)
  return {
    LES_ACCESS_PASSPHRASE: Boolean(env['LES_ACCESS_PASSPHRASE']),
    FRED_API_KEY: Boolean(env['FRED_API_KEY']),
    SEC_USER_AGENT: Boolean(env['SEC_USER_AGENT']),
    ALPACA_API_KEY_ID: Boolean(env['ALPACA_API_KEY_ID']),
    ALPACA_API_SECRET_KEY: Boolean(env['ALPACA_API_SECRET_KEY']),
    TIINGO_API_KEY: Boolean(env['TIINGO_API_KEY']),
    ANTHROPIC_API_KEY: Boolean(env['ANTHROPIC_API_KEY']),
    MARKET_DATA_API_KEY: Boolean(env['MARKET_DATA_API_KEY']),
    FUNDAMENTALS_API_KEY: Boolean(env['FUNDAMENTALS_API_KEY']),
    NEWS_API_KEY: Boolean(env['NEWS_API_KEY']),
  }
}
