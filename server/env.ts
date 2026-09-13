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

export interface ServerConfig {
  port: number
  host: string
  isProduction: boolean
  isDev: boolean
  registry: RegistryConfig
  cacheTtl: {
    quotes: number
    series: number
    macro: number
    news: number
    filings: number
  }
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

  return {
    port: num(env['PORT'], 4317),
    host: env['HOST'] ?? '127.0.0.1',
    isProduction: nodeEnv === 'production',
    isDev: env['LES_DEV'] === '1' || nodeEnv !== 'production',
    registry: {
      modes,
      ...(env['FRED_API_KEY'] ? { fredApiKey: env['FRED_API_KEY'] } : {}),
      treasuryEnabled: (env['TREASURY_ENABLED'] ?? 'true') !== 'false',
      ...(env['SEC_USER_AGENT'] ? { secUserAgent: env['SEC_USER_AGENT'] } : {}),
      ...(env['ANTHROPIC_API_KEY'] ? { anthropicApiKey: env['ANTHROPIC_API_KEY'] } : {}),
      ...(env['MARKET_DATA_VENDOR'] ? { marketVendor: env['MARKET_DATA_VENDOR'] } : {}),
      ...(env['FUNDAMENTALS_VENDOR'] ? { fundamentalsVendor: env['FUNDAMENTALS_VENDOR'] } : {}),
      ...(env['NEWS_VENDOR'] ? { newsVendor: env['NEWS_VENDOR'] } : {}),
    },
    cacheTtl: {
      quotes: num(env['CACHE_TTL_QUOTES'], 15),
      series: num(env['CACHE_TTL_SERIES'], 300),
      macro: num(env['CACHE_TTL_MACRO'], 3600),
      news: num(env['CACHE_TTL_NEWS'], 180),
      filings: num(env['CACHE_TTL_FILINGS'], 3600),
    },
  }
}

/** Presence-only report for the Settings page. Never returns a value. */
export function secretsPresent(root: string): Record<string, boolean> {
  const env = readEnv(root)
  return {
    FRED_API_KEY: Boolean(env['FRED_API_KEY']),
    SEC_USER_AGENT: Boolean(env['SEC_USER_AGENT']),
    ANTHROPIC_API_KEY: Boolean(env['ANTHROPIC_API_KEY']),
    MARKET_DATA_API_KEY: Boolean(env['MARKET_DATA_API_KEY']),
    FUNDAMENTALS_API_KEY: Boolean(env['FUNDAMENTALS_API_KEY']),
    NEWS_API_KEY: Boolean(env['NEWS_API_KEY']),
  }
}
