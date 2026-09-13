/**
 * SEC EDGAR filings adapter.
 *
 * EDGAR is the authoritative source for US filings and it is free. Its access
 * conditions — a descriptive User-Agent, a rate at or below ten per second —
 * are honoured by `SecClient`, which this adapter shares with the fundamentals
 * adapter so that the two cannot drift apart or index the ticker file twice.
 */

import type { Filing, FilingForm } from '../../domain/types.ts'
import { type FilingsProvider, type HealthReport, type ProviderIdentity } from '../types.ts'
import { archiveCik, SecClient, SEC_ARCHIVE_BASE } from './secClient.ts'

const IDENTITY: ProviderIdentity = {
  id: 'edgar',
  name: 'SEC EDGAR',
  isDemo: false,
  attribution: 'Filing data from the U.S. Securities and Exchange Commission.',
  termsUrl: 'https://www.sec.gov/os/accessing-edgar-data',
}

const KNOWN_FORMS = new Set<FilingForm>(['10-K', '10-Q', '8-K', 'DEF 14A', '4', 'S-1'])

export class EdgarFilingsProvider implements FilingsProvider {
  readonly identity = IDENTITY

  private readonly client: SecClient

  constructor(client: SecClient) {
    this.client = client
  }

  async health(): Promise<HealthReport> {
    try {
      await this.client.tickers()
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
    const entry = await this.client.require(key, 'Filings for this company cannot be retrieved.')

    const submissions = await this.client.submissions(entry.cik)
    const recent = submissions.filings?.recent
    if (!recent?.accessionNumber) return []

    const wanted = options.forms?.length ? new Set(options.forms.map((f) => f.toUpperCase())) : null
    const out: Filing[] = []
    const count = recent.accessionNumber.length

    for (let i = 0; i < count; i++) {
      const formRaw = recent.form?.[i] ?? ''
      if (wanted && !wanted.has(formRaw.toUpperCase())) continue

      const accession = recent.accessionNumber[i] ?? ''
      const accessionPlain = accession.replaceAll('-', '')
      const primaryDocument = recent.primaryDocument?.[i]
      const cikPlain = archiveCik(entry.cik)

      out.push({
        id: `${key}-${accession}`,
        symbol: key,
        cik: entry.cik,
        form: normaliseForm(formRaw),
        formRaw,
        filedAt: `${recent.filingDate?.[i]}T00:00:00.000Z`,
        ...(recent.reportDate?.[i] ? { periodOfReport: recent.reportDate[i] } : {}),
        accessionNumber: accession,
        ...(primaryDocument
          ? {
              primaryDocumentUrl: `${SEC_ARCHIVE_BASE}/${cikPlain}/${accessionPlain}/${primaryDocument}`,
            }
          : {}),
        ...(recent.primaryDocDescription?.[i]
          ? { description: recent.primaryDocDescription[i] }
          : {}),
        provenance: {
          provider: IDENTITY.name,
          source: accession,
          sourceUrl: `${SEC_ARCHIVE_BASE}/${cikPlain}/${accessionPlain}/`,
          retrievedAt: new Date().toISOString(),
          asOf: `${recent.filingDate?.[i]}T00:00:00.000Z`,
          quality: 'eod',
        },
      })

      if (out.length >= (options.limit ?? 20)) break
    }

    return out
  }

  /** Resolve a ticker to its zero-padded CIK — useful to other adapters too. */
  async cikFor(symbol: string): Promise<string | null> {
    return (await this.client.resolve(symbol))?.cik ?? null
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
