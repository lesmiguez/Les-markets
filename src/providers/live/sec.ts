/**
 * SEC company-facts fundamentals adapter.
 *
 * Reported financial statements, from the filings themselves, in the public
 * domain. This replaces the synthetic statements for any company that files
 * with the SEC — which is the single largest piece of invented data in the
 * product.
 *
 * What this adapter deliberately does **not** produce: valuation multiples. A
 * price-to-earnings ratio needs a price, and no equity price provider is
 * configured in this build. Multiplying a real earnings figure by a synthetic
 * price would produce a number that is neither reported nor demo, labelled as
 * whichever the reader assumed. The valuation snapshot therefore comes back
 * empty, with a provenance note naming exactly what is missing.
 *
 * The two hard parts live elsewhere, so they can be tested without a network:
 * `secConcepts.ts` decides which XBRL tag means what, and `secFacts.ts` decides
 * which period a fact belongs to.
 */

import type {
  CompanyFundamentals,
  CompanyProfile,
  FinancialPeriod,
  Instrument,
  ValuationSnapshot,
} from '../../domain/types.ts'
import type { Provenance } from '../../domain/provenance.ts'
import {
  ProviderError,
  type FundamentalsProvider,
  type HealthReport,
  type ProviderIdentity,
} from '../types.ts'
import { CONCEPT_RULES, type NormalisedMetric } from './secConcepts.ts'
import {
  assign,
  buildTtm,
  discoverPeriods,
  indexFacts,
  resolvePeriod,
  type DiscoveredPeriod,
  type FactIndex,
  type ResolvedPeriod,
} from './secFacts.ts'
import { archiveCik, SecClient, SEC_ARCHIVE_BASE, type SubmissionsResponse } from './secClient.ts'

const IDENTITY: ProviderIdentity = {
  id: 'sec',
  name: 'SEC EDGAR — company facts',
  isDemo: false,
  attribution:
    'Financial data extracted from filings with the U.S. Securities and Exchange Commission.',
  termsUrl: 'https://www.sec.gov/os/accessing-edgar-data',
}

/** How much history the statements view can use. */
const MAX_ANNUAL = 10
const MAX_QUARTERLY = 12

export class SecFundamentalsProvider implements FundamentalsProvider {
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

  async fundamentals(symbol: string): Promise<CompanyFundamentals> {
    const key = symbol.toUpperCase()
    const ref = await this.client.require(key, 'Reported financials cannot be retrieved.')

    const [submissions, companyFacts] = await Promise.all([
      this.client.submissions(ref.cik),
      this.client.companyFacts(ref.cik),
    ])

    const index = indexFacts(companyFacts)
    const retrievedAt = new Date().toISOString()
    const built = buildStatements(index, retrievedAt)

    if (built.periods.length === 0) {
      throw new ProviderError({
        code: 'no_reported_periods',
        message: `${key} has no XBRL financial statements in EDGAR.`,
        provider: IDENTITY.name,
        impact: 'Statements for this company cannot be displayed.',
        retryable: false,
      })
    }

    return {
      symbol: key,
      profile: buildProfile(key, ref.cik, ref.name, submissions, retrievedAt),
      periods: built.periods,
      ...(built.ttm ? { ttm: built.ttm } : {}),
      valuation: emptyValuation(retrievedAt),
      provenance: {
        provider: IDENTITY.name,
        source: `Company facts for CIK ${ref.cik}`,
        sourceUrl: `${SEC_ARCHIVE_BASE}/${archiveCik(ref.cik)}/`,
        retrievedAt,
        asOf: `${built.periods[built.periods.length - 1]?.period.endDate}T00:00:00.000Z`,
        quality: 'eod',
        note: 'Figures as reported in the filings, normalised onto a common set of line items.',
      },
    }
  }
}

// -----------------------------------------------------------------------------
// Assembly — exported so it can be exercised against fixtures without a network
// -----------------------------------------------------------------------------

export interface BuiltStatements {
  periods: FinancialPeriod[]
  ttm?: FinancialPeriod
}

/**
 * Turn an indexed set of facts into the statements the product displays.
 *
 * Year-to-date windows are used to build the trailing twelve months and are
 * then dropped: they are real periods, but a nine-month figure sitting in a
 * list of quarters is exactly the confusion this layer exists to prevent.
 */
export function buildStatements(index: FactIndex, retrievedAt: string): BuiltStatements {
  const discovered = discoverPeriods(index)

  const annual = discovered.filter((p) => p.kind === 'annual').slice(-MAX_ANNUAL)
  const quarterly = discovered.filter((p) => p.kind === 'quarter').slice(-MAX_QUARTERLY)

  const periods = [...annual, ...quarterly]
    .map((period) => toPeriod(index, period, retrievedAt))
    .sort((a, b) => a.period.endDate.localeCompare(b.period.endDate))

  const ttm = buildTtm(index, discovered)
  if (!ttm) return { periods }

  const ttmPeriod: FinancialPeriod = {
    period: ttm.period,
    provenance: {
      provider: 'LES Markets',
      source: ttm.inputs.map((p) => p.label).join(' · '),
      retrievedAt,
      asOf: `${ttm.period.endDate}T00:00:00.000Z`,
      quality: 'calculated',
      formula: ttm.formula,
      note: 'Trailing twelve months, computed from reported periods. Not a figure the SEC publishes.',
      derivedFrom: ttm.inputs.map((period) => periodProvenance(index, period, retrievedAt)),
    },
  }
  // Every line of a trailing-twelve-month period is our arithmetic, whichever
  // way its underlying terms were reported.
  for (const rule of CONCEPT_RULES)
    assign(ttmPeriod, rule.metric, ttm.values[rule.metric], 'derived')

  return { periods, ttm: ttmPeriod }
}

function toPeriod(
  index: FactIndex,
  period: DiscoveredPeriod,
  retrievedAt: string,
): FinancialPeriod {
  const resolved = resolvePeriod(index, period)
  const out: FinancialPeriod = {
    period: {
      label: period.label,
      type: period.kind === 'annual' ? 'annual' : 'quarterly',
      endDate: period.end,
      fiscalYear: period.fiscalYear,
      ...(period.fiscalQuarter ? { fiscalQuarter: period.fiscalQuarter } : {}),
    },
    provenance: statementProvenance(resolved, retrievedAt),
  }
  for (const [metric, fact] of resolved.facts) assign(out, metric, fact.value, fact.basis)
  return out
}

/**
 * Provenance for one reported period.
 *
 * Names the filing the figures came from, and says how many line items are our
 * arithmetic rather than the filer's — a reader looking at a statement where
 * half the rows are derived should be able to see that at a glance.
 */
function statementProvenance(resolved: ResolvedPeriod, retrievedAt: string): Provenance {
  const filings = new Map<string, { form: string; filed: string }>()
  let derived = 0
  for (const fact of resolved.facts.values()) {
    if (fact.basis === 'derived') derived++
    else if (fact.accession) {
      filings.set(fact.accession, { form: fact.form ?? '', filed: fact.filed ?? '' })
    }
  }

  const latest = [...filings.entries()].sort((a, b) => b[1].filed.localeCompare(a[1].filed))[0]
  const reported = resolved.facts.size - derived

  return {
    provider: IDENTITY.name,
    source: latest
      ? `${latest[1].form} filed ${latest[1].filed}, accession ${latest[0]}`
      : `Period ${resolved.period.start} to ${resolved.period.end}`,
    ...(latest ? { sourceUrl: `https://www.sec.gov/Archives/edgar/data/${latest[0]}` } : {}),
    retrievedAt,
    asOf: `${resolved.period.end}T00:00:00.000Z`,
    quality: 'eod',
    note: describeComposition(reported, derived, resolved.unavailable.length),
  }
}

function periodProvenance(
  index: FactIndex,
  period: DiscoveredPeriod,
  retrievedAt: string,
): Provenance {
  return statementProvenance(resolvePeriod(index, period), retrievedAt)
}

function describeComposition(reported: number, derived: number, unavailable: number): string {
  const parts = [`${reported} line ${reported === 1 ? 'item' : 'items'} as reported`]
  if (derived > 0) parts.push(`${derived} calculated from them`)
  if (unavailable > 0) parts.push(`${unavailable} not reported in a form this layer accepts`)
  return `${parts.join(', ')}.`
}

/**
 * Company profile from the submissions endpoint.
 *
 * The SEC knows a company's legal name, industry classification, exchange and
 * business address. It does not know its headcount, its founding year, its chief
 * executive or its website, and those fields are left absent rather than
 * guessed at from the filing text.
 */
export function buildProfile(
  symbol: string,
  cik: string,
  name: string,
  submissions: SubmissionsResponse,
  retrievedAt: string,
): CompanyProfile {
  const business = submissions.addresses?.business
  const location = [business?.city, business?.stateOrCountry].filter(Boolean).join(', ')

  const instrument: Instrument = {
    symbol,
    name: submissions.name ?? name,
    assetClass: 'equity',
    cik,
    currency: 'USD',
    ...(submissions.exchanges?.[0] ? { exchange: submissions.exchanges[0] } : {}),
    ...(submissions.sicDescription ? { industry: submissions.sicDescription } : {}),
  }

  return {
    instrument,
    ...(submissions.sicDescription
      ? {
          description: `${submissions.name ?? name} files with the SEC under SIC ${submissions.sic ?? '—'}, ${submissions.sicDescription}.`,
        }
      : {}),
    ...(location ? { headquarters: location } : {}),
    provenance: {
      provider: IDENTITY.name,
      source: `EDGAR submissions for CIK ${cik}`,
      sourceUrl: `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${cik}`,
      retrievedAt,
      asOf: retrievedAt,
      quality: 'eod',
      note: 'Registrant details as filed. The SEC does not publish headcount, founding year or leadership, so those are absent rather than estimated.',
    },
  }
}

/**
 * An empty valuation snapshot, with the reason it is empty.
 *
 * Every multiple here is a ratio of a price to a reported figure, and this
 * adapter has only the reported half: it reads company facts, and a filing does
 * not contain a share price.
 *
 * The note used to say "no equity price provider is configured", which was true
 * when this was written and stopped being true the day Alpaca was added. A
 * provenance note that misstates *why* a figure is missing is worse than a
 * blank, because it sends the reader to fix the wrong thing. What is actually
 * missing is a join: nothing in the pipeline brings a quote and a set of filed
 * fundamentals together, and two of the inputs that join would need — shares
 * outstanding as of a date, and a decision about pairing a real-time price with
 * a quarter-old balance sheet — are not modelled yet. That is a deliberate gap,
 * not a failure, and it stays blank until it is built properly.
 */
export function emptyValuation(retrievedAt: string): ValuationSnapshot {
  return {
    provenance: {
      provider: IDENTITY.name,
      source: 'Not available from the SEC',
      retrievedAt,
      asOf: retrievedAt,
      quality: 'eod',
      note: 'Valuation multiples are a ratio of a share price to a reported figure. This adapter reads filings, which carry the reported half only; the price half is never taken from here, and a multiple built from a demo price would be neither reported nor synthetic. See docs/DATA_PROVIDERS.md.',
    },
  }
}

/** Metrics a period could not resolve — used by the statements view. */
export function unavailableMetrics(index: FactIndex, period: DiscoveredPeriod): NormalisedMetric[] {
  return resolvePeriod(index, period).unavailable
}
