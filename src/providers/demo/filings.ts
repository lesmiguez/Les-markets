/**
 * Demo filings provider.
 *
 * Generates a plausible filing *calendar* — the cadence of 10-Ks, 10-Qs, 8-Ks
 * and proxies a US issuer produces — without inventing filing content.
 *
 * There is a deliberate limit here: no synthetic filing has a document body,
 * and no accession number points anywhere. Filing text is the one place where
 * fabrication would be genuinely dangerous, because filing language is
 * evidence. When the EDGAR adapter is enabled, these become real documents
 * with real URLs; until then the UI shows the calendar and says plainly that
 * document retrieval requires the live source.
 */

import type { Filing, FilingForm } from '../../domain/types.ts'
import { demoProvenance } from '../../domain/provenance.ts'
import type { FilingsProvider, HealthReport, ProviderIdentity } from '../types.ts'
import { characterOf } from './universe.ts'
import { rng } from './random.ts'

const IDENTITY: ProviderIdentity = {
  id: 'demo',
  name: 'LES Demo Engine',
  isDemo: true,
  attribution: 'Synthetic filing calendar. No document content.',
}

export class DemoFilingsProvider implements FilingsProvider {
  readonly identity = IDENTITY

  async health(): Promise<HealthReport> {
    return { ok: true, checkedAt: new Date().toISOString() }
  }

  async filings(
    symbol: string,
    options: { forms?: readonly string[]; limit?: number } = {},
  ): Promise<Filing[]> {
    const key = symbol.toUpperCase()
    const character = characterOf(key)
    if (!character) return []

    const r = rng(`filings:${key}`)
    const out: Filing[] = []
    const now = new Date()

    // Quarterly cadence: 10-Q, 10-Q, 10-Q, 10-K, plus a proxy and periodic 8-Ks.
    for (let i = 0; i < 14; i++) {
      const filed = new Date(now)
      filed.setUTCMonth(filed.getUTCMonth() - i * 3 - r.int(0, 1))
      filed.setUTCDate(r.int(4, 26))

      const isAnnual = i % 4 === 3
      const form: FilingForm = isAnnual ? '10-K' : '10-Q'
      const periodEnd = new Date(filed)
      periodEnd.setUTCMonth(periodEnd.getUTCMonth() - 1)

      out.push(
        makeFiling(key, form, filed, periodEnd, r, isAnnual ? 'Annual report' : 'Quarterly report'),
      )

      if (r.chance(0.55)) {
        const eightK = new Date(filed)
        eightK.setUTCDate(eightK.getUTCDate() - r.int(2, 40))
        out.push(
          makeFiling(
            key,
            '8-K',
            eightK,
            eightK,
            r,
            r.pick([
              'Results of operations and financial condition',
              'Entry into a material definitive agreement',
              'Departure or appointment of officers',
              'Other events',
            ]),
          ),
        )
      }

      if (isAnnual) {
        const proxy = new Date(filed)
        proxy.setUTCDate(proxy.getUTCDate() + r.int(25, 70))
        if (proxy <= now)
          out.push(makeFiling(key, 'DEF 14A', proxy, proxy, r, 'Definitive proxy statement'))
      }
    }

    let filtered = out.filter((f) => Date.parse(f.filedAt) <= now.getTime())
    if (options.forms?.length) {
      const set = new Set(options.forms.map((f) => f.toUpperCase()))
      filtered = filtered.filter((f) => set.has(f.form.toUpperCase()))
    }

    return filtered
      .sort((a, b) => Date.parse(b.filedAt) - Date.parse(a.filedAt))
      .slice(0, options.limit ?? 20)
  }
}

function makeFiling(
  symbol: string,
  form: FilingForm,
  filed: Date,
  periodEnd: Date,
  r: ReturnType<typeof rng>,
  description: string,
): Filing {
  const accession = `0000${r.int(100000, 999999)}-${String(filed.getUTCFullYear()).slice(2)}-${String(r.int(100000, 999999)).slice(0, 6)}`
  return {
    id: `${symbol}-${accession}`,
    symbol,
    cik: '',
    form,
    formRaw: form,
    filedAt: filed.toISOString(),
    periodOfReport: periodEnd.toISOString().slice(0, 10),
    accessionNumber: accession,
    description,
    // Deliberately no primaryDocumentUrl: there is no document behind this.
    provenance: demoProvenance(
      `filing:${symbol}:${form}`,
      filed.toISOString(),
      'Synthetic filing calendar entry. No document exists behind it; enable the SEC EDGAR adapter for real filings.',
    ),
  }
}

export const demoFilingsProvider = new DemoFilingsProvider()
