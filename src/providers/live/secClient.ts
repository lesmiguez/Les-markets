/**
 * Shared SEC transport.
 *
 * EDGAR serves two slots in this application — filings and fundamentals — and
 * both address companies by CIK while users think in tickers. One client, so
 * there is one ticker index, one rate limiter, and one place where the SEC's
 * access conditions are honoured rather than two that could drift apart.
 *
 * The conditions, from https://www.sec.gov/os/accessing-edgar-data:
 *
 *  - a descriptive User-Agent carrying contact details, on every request
 *  - no more than ten requests a second (this client runs at eight)
 *  - gzip accepted, because the company-facts documents are large
 *
 * These are the terms of use, not rate-limit engineering, and the adapter meets
 * them rather than working around them. Structured endpoints only: EDGAR
 * publishes JSON for everything used here, so nothing scrapes an HTML page.
 */

import { ProviderError } from '../types.ts'
import { fetchJson, RateLimiter } from './http.ts'
import type { CompanyFactsResponse } from './secFacts.ts'

const TICKER_MAP_URL = 'https://www.sec.gov/files/company_tickers.json'
const SUBMISSIONS_URL = 'https://data.sec.gov/submissions/CIK{cik}.json'
const COMPANY_FACTS_URL = 'https://data.sec.gov/api/xbrl/companyfacts/CIK{cik}.json'

export const SEC_ARCHIVE_BASE = 'https://www.sec.gov/Archives/edgar/data'

/** The ticker index is stable day to day; refetching it hourly would be rude. */
const TICKER_MAP_TTL_MS = 86_400_000

interface TickerMapEntry {
  cik_str: number | string
  ticker: string
  title: string
}

export interface CompanyRef {
  /** Zero-padded to ten digits, which is the form EDGAR's URLs expect. */
  cik: string
  name: string
}

export interface SubmissionsResponse {
  cik?: string
  name?: string
  sic?: string
  sicDescription?: string
  tickers?: string[]
  exchanges?: string[]
  category?: string
  fiscalYearEnd?: string
  entityType?: string
  addresses?: {
    business?: { city?: string; stateOrCountry?: string; country?: string }
  }
  filings?: {
    recent?: {
      accessionNumber?: string[]
      filingDate?: string[]
      reportDate?: string[]
      form?: string[]
      primaryDocument?: string[]
      primaryDocDescription?: string[]
    }
  }
}

export class SecClient {
  readonly providerName: string

  private readonly limiter = new RateLimiter(8)
  private readonly userAgent: string
  private tickerMap: Map<string, CompanyRef> | null = null
  private tickerMapLoadedAt = 0

  constructor(userAgent: string, providerName = 'SEC EDGAR') {
    this.providerName = providerName
    this.userAgent = userAgent
    // The SEC asks for contact details specifically. A string without an
    // address is not a compliant User-Agent, so the adapter refuses to start
    // rather than making requests the SEC would be right to block.
    if (!userAgent || !userAgent.includes('@')) {
      throw new ProviderError({
        code: 'missing_user_agent',
        message:
          'SEC_USER_AGENT must be set to a descriptive string including contact details, as the SEC requires.',
        provider: providerName,
        impact: 'SEC data is unavailable and the demo engine serves instead.',
        retryable: false,
      })
    }
  }

  get headers(): Record<string, string> {
    return { 'user-agent': this.userAgent, 'accept-encoding': 'gzip, deflate' }
  }

  async json<T>(url: string, impact: string): Promise<T> {
    await this.limiter.acquire()
    return fetchJson<T>(url, { provider: this.providerName, headers: this.headers, impact })
  }

  /**
   * Resolve a ticker to its CIK through the SEC's own index.
   *
   * Deliberately not a hand-written map. The SEC publishes the authoritative
   * ticker-to-CIK file and maintains it through listings, delistings and
   * mergers; a curated list would be wrong within a month and wrong silently.
   */
  async resolve(symbol: string): Promise<CompanyRef | null> {
    const map = await this.tickers()
    return map.get(symbol.toUpperCase()) ?? null
  }

  /** Resolve, or fail with a message naming the symbol that was not found. */
  async require(symbol: string, impact: string): Promise<CompanyRef> {
    const ref = await this.resolve(symbol)
    if (!ref) {
      throw new ProviderError({
        code: 'unknown_symbol',
        message: `${symbol.toUpperCase()} was not found in the SEC ticker index.`,
        provider: this.providerName,
        impact,
        retryable: false,
      })
    }
    return ref
  }

  async submissions(cik: string): Promise<SubmissionsResponse> {
    return this.json<SubmissionsResponse>(
      SUBMISSIONS_URL.replace('{cik}', cik),
      'Filing history cannot be retrieved.',
    )
  }

  async companyFacts(cik: string): Promise<CompanyFactsResponse> {
    return this.json<CompanyFactsResponse>(
      COMPANY_FACTS_URL.replace('{cik}', cik),
      'Reported financials cannot be retrieved.',
    )
  }

  async tickers(): Promise<Map<string, CompanyRef>> {
    if (this.tickerMap && Date.now() - this.tickerMapLoadedAt < TICKER_MAP_TTL_MS) {
      return this.tickerMap
    }

    const raw = await this.json<Record<string, TickerMapEntry>>(
      TICKER_MAP_URL,
      'Companies cannot be located in the SEC index.',
    )

    this.tickerMap = buildTickerMap(raw)
    this.tickerMapLoadedAt = Date.now()
    return this.tickerMap
  }
}

/**
 * Normalise the SEC's ticker file into a lookup.
 *
 * Exported for testing: the CIK padding is the part that breaks quietly. EDGAR
 * serves the key as an integer and expects it back as ten digits, so Apple's
 * 320193 must be requested as 0000320193 — an unpadded request returns nothing
 * rather than an error.
 */
export function buildTickerMap(raw: Record<string, TickerMapEntry>): Map<string, CompanyRef> {
  const map = new Map<string, CompanyRef>()
  for (const entry of Object.values(raw)) {
    if (!entry?.ticker) continue
    const cik = normaliseCik(entry.cik_str)
    if (!cik) continue
    map.set(entry.ticker.toUpperCase(), { cik, name: entry.title ?? entry.ticker })
  }
  return map
}

/** Ten digits, zero-padded, whatever shape the source supplied. */
export function normaliseCik(value: number | string | null | undefined): string | null {
  if (value === null || value === undefined) return null
  const digits = String(value).replace(/\D/g, '')
  if (digits.length === 0 || digits.length > 10) return null
  return digits.padStart(10, '0')
}

/** The CIK as EDGAR's archive paths want it: no padding. */
export function archiveCik(cik: string): string {
  return String(Number(cik))
}
