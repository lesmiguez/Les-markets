/**
 * SEC EDGAR filings adapter.
 *
 * EDGAR is the authoritative source for US filings and it is free, but it
 * imposes two conditions that this adapter honours rather than works around:
 * a descriptive User-Agent identifying the requester, and a request rate at
 * or below ten per second.
 *
 * The ticker→CIK map is fetched once and cached, because EDGAR is addressed
 * by CIK and users think in tickers.
 */

import type { Filing, FilingForm } from '../../domain/types.ts'
import {
  ProviderError,
  type FilingsProvider,
  type HealthReport,
  type ProviderIdentity,
} from '../types.ts'
import { fetchJson, RateLimiter } from './http.ts'

const IDENTITY: ProviderIdentity = {
  id: 'edgar',
  name: 'SEC EDGAR',
  isDemo: false,
  attribution: 'Filing data from the U.S. Securities and Exchange Commission.',
  termsUrl: 'https://www.sec.gov/os/accessing-edgar-data',
}

const TICKER_MAP_URL = 'https://www.sec.gov/files/company_tickers.json'
const SUBMISSIONS_URL = 'https://data.sec.gov/submissions/CIK{cik}.json'
const ARCHIVE_BASE = 'https://www.sec.gov/Archives/edgar/data'

interface TickerMapEntry {
  cik_str: number
  ticker: string
  title: string
}

interface SubmissionsResponse {
  cik: string
  name: string
  filings: {
    recent: {
      accessionNumber: string[]
      filingDate: string[]
      reportDate: string[]
      form: string[]
      primaryDocument: string[]
      primaryDocDescription: string[]
    }
  }
}

const KNOWN_FORMS = new Set<FilingForm>(['10-K', '10-Q', '8-K', 'DEF 14A', '4', 'S-1'])

export class EdgarFilingsProvider implements FilingsProvider {
  readonly identity = IDENTITY

  private readonly limiter = new RateLimiter(8) // below the stated 10/s ceiling
  private tickerMap: Map<string, { cik: string; name: string }> | null = null
  private tickerMapLoadedAt = 0

  private readonly userAgent: string

  constructor(userAgent: string) {
    this.userAgent = userAgent
    if (!userAgent || !userAgent.includes('@')) {
      throw new ProviderError({
        code: 'missing_user_agent',
        message:
          'SEC_USER_AGENT must be set to a descriptive string including contact details, as the SEC requires.',
        provider: IDENTITY.name,
        impact: 'Filings fall back to the demo calendar.',
        retryable: false,
      })
    }
  }

  private get headers(): Record<string, string> {
    return { 'user-agent': this.userAgent, 'accept-encoding': 'gzip, deflate' }
  }

  async health(): Promise<HealthReport> {
    try {
      await this.loadTickerMap()
      return { ok: true, checkedAt: new Date().toISOString() }
    } catch (err) {
      return {
        ok: false,
        checkedAt: new Date().toISOString(),
        message: err instanceof Error ? err.message : String(err),
      }
    }
  }

  async filings(
    symbol: string,
    options: { forms?: readonly string[]; limit?: number } = {},
  ): Promise<Filing[]> {
    const key = symbol.toUpperCase()
    const map = await this.loadTickerMap()
    const entry = map.get(key)
    if (!entry) {
      throw new ProviderError({
        code: 'unknown_symbol',
        message: `${key} was not found in the SEC ticker index.`,
        provider: IDENTITY.name,
        impact: 'Filings for this company cannot be retrieved.',
        retryable: false,
      })
    }

    await this.limiter.acquire()
    const submissions = await fetchJson<SubmissionsResponse>(
      SUBMISSIONS_URL.replace('{cik}', entry.cik),
      { provider: IDENTITY.name, headers: this.headers, impact: 'Filings cannot be retrieved.' },
    )

    const recent = submissions.filings?.recent
    if (!recent) return []

    const wanted = options.forms?.length ? new Set(options.forms.map((f) => f.toUpperCase())) : null
    const out: Filing[] = []
    const count = recent.accessionNumber.length

    for (let i = 0; i < count; i++) {
      const formRaw = recent.form[i] ?? ''
      if (wanted && !wanted.has(formRaw.toUpperCase())) continue

      const accession = recent.accessionNumber[i] ?? ''
      const accessionPlain = accession.replaceAll('-', '')
      const primaryDocument = recent.primaryDocument[i]
      const cikPlain = String(Number(entry.cik))

      out.push({
        id: `${key}-${accession}`,
        symbol: key,
        cik: entry.cik,
        form: normaliseForm(formRaw),
        formRaw,
        filedAt: `${recent.filingDate[i]}T00:00:00.000Z`,
        ...(recent.reportDate[i] ? { periodOfReport: recent.reportDate[i] } : {}),
        accessionNumber: accession,
        ...(primaryDocument
          ? {
              primaryDocumentUrl: `${ARCHIVE_BASE}/${cikPlain}/${accessionPlain}/${primaryDocument}`,
            }
          : {}),
        ...(recent.primaryDocDescription[i]
          ? { description: recent.primaryDocDescription[i] }
          : {}),
        provenance: {
          provider: IDENTITY.name,
          source: accession,
          sourceUrl: `${ARCHIVE_BASE}/${cikPlain}/${accessionPlain}/`,
          retrievedAt: new Date().toISOString(),
          asOf: `${recent.filingDate[i]}T00:00:00.000Z`,
          quality: 'eod',
        },
      })

      if (out.length >= (options.limit ?? 20)) break
    }

    return out
  }

  /** Resolve a ticker to its zero-padded CIK — useful to other adapters too. */
  async cikFor(symbol: string): Promise<string | null> {
    const map = await this.loadTickerMap()
    return map.get(symbol.toUpperCase())?.cik ?? null
  }

  private async loadTickerMap(): Promise<Map<string, { cik: string; name: string }>> {
    const DAY = 86_400_000
    if (this.tickerMap && Date.now() - this.tickerMapLoadedAt < DAY) return this.tickerMap

    await this.limiter.acquire()
    const raw = await fetchJson<Record<string, TickerMapEntry>>(TICKER_MAP_URL, {
      provider: IDENTITY.name,
      headers: this.headers,
      impact: 'Company filings cannot be located.',
    })

    const map = new Map<string, { cik: string; name: string }>()
    for (const entry of Object.values(raw)) {
      if (!entry?.ticker) continue
      map.set(entry.ticker.toUpperCase(), {
        cik: String(entry.cik_str).padStart(10, '0'),
        name: entry.title,
      })
    }

    this.tickerMap = map
    this.tickerMapLoadedAt = Date.now()
    return map
  }
}

function normaliseForm(raw: string): FilingForm {
  const upper = raw.toUpperCase().trim()
  if (KNOWN_FORMS.has(upper as FilingForm)) return upper as FilingForm
  // 10-K/A, 10-Q/A and similar amendments map to their base form.
  const base = upper.split('/')[0]?.trim() ?? ''
  if (KNOWN_FORMS.has(base as FilingForm)) return base as FilingForm
  return 'other'
}
