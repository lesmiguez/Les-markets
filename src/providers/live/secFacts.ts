/**
 * XBRL fact indexing and period disambiguation.
 *
 * This is the part of the SEC integration where a wrong answer looks most like
 * a right one. The company facts API returns, for every concept a filer has
 * ever tagged, every value from every filing that mentioned it — original and
 * restated, annual and quarterly and year-to-date, all in one flat list. Four
 * specific ways that goes wrong, and what is done about each:
 *
 *  1. **Year-to-date read as a quarter.** A third-quarter 10-Q reports both the
 *     three months and the nine months to the same end date. Matching on the
 *     end date alone picks whichever comes first, so a nine-month revenue
 *     figure appears in the Q3 column — roughly three times too large, and
 *     entirely plausible to anyone not checking. Periods here are keyed by
 *     *start and end*, and every window is classified by its position in the
 *     fiscal year before any value is read.
 *
 *  2. **`fy` and `fp` describe the filing, not the fact.** A 10-K filed for
 *     fiscal 2024 carries `fy: 2024, fp: "FY"` on its fiscal 2022 comparatives
 *     too. Using those fields to label a period silently files three years of
 *     history under one year. The fiscal year is instead derived from the
 *     period's own end date, anchored where possible to the filing whose own
 *     reporting period that was.
 *
 *  3. **Restatements and amendments.** The same period appears repeatedly with
 *     different values as figures are restated and 10-K/A amendments land. The
 *     most recently *filed* value wins, which is the current view of that
 *     period; the accession that supplied it is recorded so a reader can see
 *     which filing they are looking at.
 *
 *  4. **A concept that is present but means something else.** Handled in
 *     `secConcepts.ts`: a metric resolves only from a declared concept or a
 *     declared derivation, and is otherwise unavailable.
 *
 * Everything here is pure. The adapter fetches; this module decides what the
 * response means, which is why every rule above can be tested against a fixture
 * rather than against whatever the SEC happens to be serving today.
 */

import type { FinancialPeriod, FiscalPeriod, LineBasis } from '../../domain/types.ts'
import { CONCEPT_RULES, applySign, type ConceptRule, type NormalisedMetric } from './secConcepts.ts'

const DAY_MS = 86_400_000

/** One fact, flattened out of the nested company-facts response. */
export interface RawFact {
  /** Fully qualified: `us-gaap:Revenues`. */
  concept: string
  unit: string
  /** Absent on instants. */
  start?: string
  end: string
  value: number
  accession: string
  form: string
  filed: string
}

export interface FactIndex {
  entityName: string
  cik: string
  byConcept: Map<string, RawFact[]>
  /**
   * The fiscal year each annual period end belongs to, where a filing told us
   * directly. Keyed by the period end date.
   */
  fiscalYearByEnd: Map<string, number>
}

export type PeriodKind = 'annual' | 'quarter' | 'ytd'

export interface DiscoveredPeriod {
  kind: PeriodKind
  start: string
  end: string
  days: number
  fiscalYear: number
  /** 1–4 for a quarter; the quarter a year-to-date window runs through. */
  fiscalQuarter?: number
  label: string
}

/** A metric, resolved for one period, with everything needed to defend it. */
export interface ResolvedFact {
  metric: NormalisedMetric
  value: number
  /** Where the number came from. */
  basis: 'reported' | 'derived'
  /** The XBRL concept selected, for a reported value. */
  concept?: string
  unit?: string
  /** The arithmetic, for a derived value. */
  formula?: string
  accession?: string
  form?: string
  filed?: string
}

export interface ResolvedPeriod {
  period: DiscoveredPeriod
  facts: Map<NormalisedMetric, ResolvedFact>
  /** Metrics that could not be resolved. Recorded rather than guessed at. */
  unavailable: NormalisedMetric[]
}

// -----------------------------------------------------------------------------
// Window classification
// -----------------------------------------------------------------------------

/**
 * Day counts for each window a filer reports.
 *
 * Ranges rather than exact figures because fiscal calendars are 52 or 53 weeks
 * and quarters are 13 or 14. The bands do not overlap, so a window is never
 * ambiguous; a window that falls in none of them — a transition period, a
 * stub — is ignored rather than forced into the nearest match.
 */
const WINDOWS = {
  quarter: { min: 75, max: 105 },
  halfYear: { min: 160, max: 200 },
  nineMonth: { min: 250, max: 290 },
  annual: { min: 330, max: 400 },
} as const

export function daysBetween(start: string, end: string): number {
  return Math.round((Date.parse(end) - Date.parse(start)) / DAY_MS)
}

const within = (days: number, band: { min: number; max: number }): boolean =>
  days >= band.min && days <= band.max

// -----------------------------------------------------------------------------
// Indexing
// -----------------------------------------------------------------------------

/** One fact as the company-facts document carries it. */
export interface XbrlFact {
  /** Absent on instants. */
  start?: string
  end?: string
  val?: number
  accn?: string
  form?: string
  filed?: string
  /** The *filing's* fiscal year, not the fact's. See the note at the top. */
  fy?: number
  /** The *filing's* fiscal period, likewise. */
  fp?: string
}

/** The shape of the parts of `companyfacts` this module reads. */
export interface CompanyFactsResponse {
  cik?: number | string
  entityName?: string
  facts?: Record<string, Record<string, { units?: Record<string, XbrlFact[]> }>>
}

/**
 * Flatten the response into a concept-keyed index, keeping only the concepts
 * some rule might ask for.
 *
 * Company facts for a large filer runs to several megabytes across hundreds of
 * concepts, the vast majority of which no rule references. Filtering at the
 * boundary keeps the working set to what the statements actually need.
 */
export function indexFacts(response: CompanyFactsResponse): FactIndex {
  const wanted = new Set<string>()
  for (const rule of CONCEPT_RULES) {
    for (const concept of [...rule.preferred, ...rule.alternatives]) wanted.add(concept)
  }

  const byConcept = new Map<string, RawFact[]>()
  // Per accession: the fiscal year the filing claims, and the latest annual
  // window it reported. The latter is the filing's *own* period; every earlier
  // annual window in the same filing is a comparative and carries the same
  // misleading `fy`.
  const filings = new Map<string, { fy: number; filed: string; ownPeriodEnd: string }>()

  for (const [taxonomy, concepts] of Object.entries(response.facts ?? {})) {
    for (const [name, entry] of Object.entries(concepts)) {
      if (!wanted.has(name)) continue
      const qualified = `${taxonomy}:${name}`

      for (const [unit, facts] of Object.entries(entry.units ?? {})) {
        for (const fact of facts) {
          if (typeof fact.val !== 'number' || !Number.isFinite(fact.val)) continue
          if (!fact.end) continue

          const flat: RawFact = {
            concept: qualified,
            unit,
            ...(fact.start ? { start: fact.start } : {}),
            end: fact.end,
            value: fact.val,
            accession: fact.accn ?? '',
            form: fact.form ?? '',
            filed: fact.filed ?? '',
          }

          const list = byConcept.get(qualified)
          if (list) list.push(flat)
          else byConcept.set(qualified, [flat])

          // Track each 10-K's latest annual window. Its `fy` applies to that one
          // window only — the filing's own reporting period — and never to the
          // comparatives beneath it, which carry the same `fy` and would
          // otherwise file three years of history under one label.
          if (
            fact.start &&
            fact.fp === 'FY' &&
            typeof fact.fy === 'number' &&
            fact.form?.startsWith('10-K') &&
            fact.accn &&
            within(daysBetween(fact.start, fact.end), WINDOWS.annual)
          ) {
            const existing = filings.get(fact.accn)
            if (!existing || fact.end > existing.ownPeriodEnd) {
              filings.set(fact.accn, {
                fy: fact.fy,
                filed: fact.filed ?? '',
                ownPeriodEnd: fact.end,
              })
            }
          }
        }
      }
    }
  }

  // Each annual end takes the fiscal year claimed by the earliest filing that
  // reported it as its own period: that is the 10-K for that year, before an
  // amendment or a later restatement revisited it.
  const fiscalYearByEnd = new Map<string, number>()
  const claimedAt = new Map<string, string>()
  for (const filing of filings.values()) {
    const previous = claimedAt.get(filing.ownPeriodEnd)
    if (previous !== undefined && previous <= filing.filed) continue
    fiscalYearByEnd.set(filing.ownPeriodEnd, filing.fy)
    claimedAt.set(filing.ownPeriodEnd, filing.filed)
  }

  return {
    entityName: response.entityName ?? '',
    cik: String(response.cik ?? '').padStart(10, '0'),
    byConcept,
    fiscalYearByEnd,
  }
}

// -----------------------------------------------------------------------------
// Period discovery
// -----------------------------------------------------------------------------

/**
 * Fiscal year for a period ending on a given date.
 *
 * Preference is to take the filer's own answer, recorded while indexing. Where
 * there is none — an older comparative whose 10-K is outside the window the
 * API returned — the calendar year of the end date is used, except in the first
 * days of January: a fiscal year ending 2 January 2025 is a 52/53-week year for
 * 2024, not a two-day year for 2025.
 */
export function fiscalYearFor(end: string, index?: FactIndex): number {
  const claimed = index?.fiscalYearByEnd.get(end)
  if (claimed !== undefined) return claimed

  const date = new Date(Date.parse(end))
  const month = date.getUTCMonth()
  const day = date.getUTCDate()
  return month === 0 && day <= 10 ? date.getUTCFullYear() - 1 : date.getUTCFullYear()
}

/**
 * Discover the periods this filer actually reported.
 *
 * Annual windows come first, because they define each fiscal year's start date,
 * which is what tells a year-to-date window apart from a discrete quarter. A
 * quarterly window that begins at the fiscal year start is the first quarter
 * and its own year-to-date; one that begins later is a discrete quarter.
 */
export function discoverPeriods(index: FactIndex): DiscoveredPeriod[] {
  const durations = new Map<string, { start: string; end: string; days: number }>()
  for (const facts of index.byConcept.values()) {
    for (const fact of facts) {
      if (!fact.start) continue
      const days = daysBetween(fact.start, fact.end)
      const key = `${fact.start}:${fact.end}`
      if (!durations.has(key)) durations.set(key, { start: fact.start, end: fact.end, days })
    }
  }

  const all = [...durations.values()]
  const annuals = all
    .filter((w) => within(w.days, WINDOWS.annual))
    .sort((a, b) => a.end.localeCompare(b.end))

  const periods: DiscoveredPeriod[] = []
  const calendar: Array<{ start: string; end: string; fiscalYear: number }> = []

  for (const window of annuals) {
    const fiscalYear = fiscalYearFor(window.end, index)
    calendar.push({ start: window.start, end: window.end, fiscalYear })
    periods.push({
      kind: 'annual',
      start: window.start,
      end: window.end,
      days: window.days,
      fiscalYear,
      label: `FY${fiscalYear}`,
    })
  }

  // The fiscal year in progress has no annual window yet — the 10-K that will
  // close it has not been filed. Without it, the quarters and year-to-date
  // figures a reader most wants have nowhere to sit, so the calendar is
  // projected one year forward from the last completed year.
  const lastAnnual = calendar[calendar.length - 1]
  if (lastAnnual) {
    calendar.push({
      start: addDays(lastAnnual.end, 1),
      end: addDays(lastAnnual.end, 366),
      fiscalYear: lastAnnual.fiscalYear + 1,
    })
  }

  // Sub-annual windows are placed inside the fiscal year that contains them.
  for (const window of all) {
    if (within(window.days, WINDOWS.annual)) continue
    const isQuarter = within(window.days, WINDOWS.quarter)
    const isYtd = within(window.days, WINDOWS.halfYear) || within(window.days, WINDOWS.nineMonth)
    if (!isQuarter && !isYtd) continue

    const year = calendar.find(
      (a) => window.start >= addDays(a.start, -7) && window.end <= addDays(a.end, 7),
    )
    if (!year) continue

    const fiscalYear = year.fiscalYear
    // A window beginning at the fiscal year start is year-to-date by
    // construction; a three-month one is also the first quarter.
    const fromYearStart = Math.abs(daysBetween(year.start, window.start)) <= 7
    const quarter = quarterOf(year.start, window.end)

    if (isQuarter) {
      periods.push({
        kind: 'quarter',
        start: window.start,
        end: window.end,
        days: window.days,
        fiscalYear,
        fiscalQuarter: quarter,
        label: `Q${quarter} ${fiscalYear}`,
      })
      if (fromYearStart) {
        periods.push({
          kind: 'ytd',
          start: window.start,
          end: window.end,
          days: window.days,
          fiscalYear,
          fiscalQuarter: quarter,
          label: `${fiscalYear} through Q${quarter}`,
        })
      }
      continue
    }

    // A half-year or nine-month window that does not begin at the fiscal year
    // start is not year-to-date — it is two or three quarters of something
    // else, and is not a period this product displays.
    if (!fromYearStart) continue
    periods.push({
      kind: 'ytd',
      start: window.start,
      end: window.end,
      days: window.days,
      fiscalYear,
      fiscalQuarter: quarter,
      label: `${fiscalYear} through Q${quarter}`,
    })
  }

  return periods.sort((a, b) => a.end.localeCompare(b.end) || a.days - b.days)
}

/** Which quarter of its fiscal year a window ends in. */
function quarterOf(yearStart: string, end: string): number {
  const elapsed = daysBetween(yearStart, end)
  return Math.min(4, Math.max(1, Math.round(elapsed / 91.31)))
}

function addDays(date: string, days: number): string {
  return new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10)
}

// -----------------------------------------------------------------------------
// Resolution
// -----------------------------------------------------------------------------

/**
 * Pick the authoritative fact for a window from the candidates reported for it.
 *
 * The most recently filed value is the current view of that period: it carries
 * restatements and supersedes an amended filing's predecessor. Where two
 * filings landed the same day, an annual report outranks a quarterly one,
 * because the annual figure is audited.
 */
function preferFact(candidates: readonly RawFact[]): RawFact | undefined {
  return [...candidates].sort((a, b) => {
    const byFiled = b.filed.localeCompare(a.filed)
    if (byFiled !== 0) return byFiled
    const rank = (form: string): number => (form.startsWith('10-K') ? 0 : 1)
    const byForm = rank(a.form) - rank(b.form)
    if (byForm !== 0) return byForm
    return b.accession.localeCompare(a.accession)
  })[0]
}

/** Candidate facts for one concept matching a period exactly. */
function factsFor(
  index: FactIndex,
  concept: string,
  rule: ConceptRule,
  period: DiscoveredPeriod,
): RawFact[] {
  const facts = index.byConcept.get(concept)
  if (!facts) return []

  return facts.filter((fact) => {
    if (fact.unit !== rule.unit) return false
    if (rule.kind === 'instant') {
      // A balance-sheet value for this period is the one at its close.
      return !fact.start && fact.end === period.end
    }
    // Start *and* end must match: the end alone cannot tell a quarter from the
    // year to date that shares it.
    return fact.start === period.start && fact.end === period.end
  })
}

/** Resolve every metric for one period, in rule order. */
export function resolvePeriod(index: FactIndex, period: DiscoveredPeriod): ResolvedPeriod {
  const facts = new Map<NormalisedMetric, ResolvedFact>()
  const values: Partial<Record<NormalisedMetric, number>> = {}
  const unavailable: NormalisedMetric[] = []

  for (const rule of CONCEPT_RULES) {
    let resolved: ResolvedFact | undefined

    // Concepts in declared order: preferred first, alternatives only when no
    // preferred concept was reported for this exact period.
    for (const concept of [...rule.preferred, ...rule.alternatives]) {
      const qualified = concept.includes(':') ? concept : `us-gaap:${concept}`
      const chosen = preferFact(factsFor(index, qualified, rule, period))
      if (!chosen) continue
      resolved = {
        metric: rule.metric,
        value: applySign(chosen.value, rule.sign),
        basis: 'reported',
        concept: qualified,
        unit: chosen.unit,
        accession: chosen.accession,
        form: chosen.form,
        filed: chosen.filed,
      }
      break
    }

    if (!resolved && rule.derivation) {
      const missing = rule.derivation.inputs.filter(
        (input) => input.required && values[input.metric] === undefined,
      )
      if (missing.length === 0) {
        const computed = rule.derivation.compute(values)
        if (computed !== undefined && Number.isFinite(computed)) {
          resolved = {
            metric: rule.metric,
            value: applySign(computed, rule.sign),
            basis: 'derived',
            formula: rule.derivation.formula,
          }
        }
      }
    }

    if (resolved) {
      facts.set(rule.metric, resolved)
      values[rule.metric] = resolved.value
    } else {
      unavailable.push(rule.metric)
    }
  }

  return { period, facts, unavailable }
}

// -----------------------------------------------------------------------------
// Trailing twelve months
// -----------------------------------------------------------------------------

export interface TtmBuild {
  period: FiscalPeriod
  values: Partial<Record<NormalisedMetric, number>>
  unavailable: NormalisedMetric[]
  formula: string
  /** The reported periods the figure was built from, for the provenance chain. */
  inputs: DiscoveredPeriod[]
}

/**
 * Build a trailing-twelve-month period from reported figures.
 *
 * Not by adding four quarters. Most filers never report a discrete fourth
 * quarter at all — the 10-K carries the fiscal year and the three 10-Qs carry
 * the first three quarters — so a four-quarter sum either comes up short or
 * quietly invents the missing one by subtraction.
 *
 * The construction used instead is the one the figures actually support:
 *
 *     TTM = prior fiscal year + year to date − the same year to date a year ago
 *
 * Every term is a period the filer reported. At a fiscal year end the identity
 * collapses to the fiscal year itself, which is returned directly.
 *
 * This is a CALCULATION. It is never presented as a reported figure, and the
 * periods behind it travel with it.
 */
export function buildTtm(index: FactIndex, periods: readonly DiscoveredPeriod[]): TtmBuild | null {
  const annuals = periods.filter((p) => p.kind === 'annual')
  const ytds = periods.filter((p) => p.kind === 'ytd')

  const latestAnnual = annuals[annuals.length - 1]
  const latestYtd = ytds[ytds.length - 1]

  // At a fiscal year end, the trailing twelve months is the fiscal year.
  if (latestAnnual && (!latestYtd || latestYtd.end <= latestAnnual.end)) {
    const resolved = resolvePeriod(index, latestAnnual)
    const values: Partial<Record<NormalisedMetric, number>> = {}
    for (const [metric, fact] of resolved.facts) values[metric] = fact.value
    return {
      period: {
        label: 'TTM',
        type: 'ttm',
        endDate: latestAnnual.end,
        fiscalYear: latestAnnual.fiscalYear,
      },
      values,
      unavailable: resolved.unavailable,
      formula: `Fiscal year ${latestAnnual.fiscalYear}, which is itself the trailing twelve months at its close`,
      inputs: [latestAnnual],
    }
  }

  if (!latestYtd) return null

  const priorFy = [...annuals].reverse().find((a) => a.end < latestYtd.start)
  const priorYtd = [...ytds]
    .reverse()
    .find(
      (y) =>
        y.fiscalQuarter === latestYtd.fiscalQuarter && y.fiscalYear === latestYtd.fiscalYear - 1,
    )
  if (!priorFy || !priorYtd) return null

  const current = resolvePeriod(index, latestYtd)
  const base = resolvePeriod(index, priorFy)
  const ago = resolvePeriod(index, priorYtd)

  const values: Partial<Record<NormalisedMetric, number>> = {}
  const unavailable: NormalisedMetric[] = []

  for (const rule of CONCEPT_RULES) {
    if (rule.ttm === 'latest') {
      // A balance-sheet line, or a weighted-average share count: the most
      // recent reported figure, never a sum across periods.
      const latest = current.facts.get(rule.metric)
      if (latest) values[rule.metric] = latest.value
      else unavailable.push(rule.metric)
      continue
    }

    const a = base.facts.get(rule.metric)?.value
    const b = current.facts.get(rule.metric)?.value
    const c = ago.facts.get(rule.metric)?.value
    // All three terms are required. Dropping one and calling the remainder a
    // trailing twelve months would understate by a whole fiscal year.
    if (a === undefined || b === undefined || c === undefined) {
      unavailable.push(rule.metric)
      continue
    }
    values[rule.metric] = a + b - c
  }

  return {
    period: {
      label: 'TTM',
      type: 'ttm',
      endDate: latestYtd.end,
      fiscalYear: latestYtd.fiscalYear,
    },
    values,
    unavailable,
    formula: `FY${priorFy.fiscalYear} + ${latestYtd.label} − ${priorYtd.label}`,
    inputs: [priorFy, latestYtd, priorYtd],
  }
}

/** Project a resolved period onto the domain's financial period. */
export function toFinancialPeriod(
  resolved: ResolvedPeriod,
  buildProvenance: (resolved: ResolvedPeriod) => FinancialPeriod['provenance'],
): FinancialPeriod {
  const period: FiscalPeriod = {
    label: resolved.period.label,
    type: resolved.period.kind === 'annual' ? 'annual' : 'quarterly',
    endDate: resolved.period.end,
    fiscalYear: resolved.period.fiscalYear,
    ...(resolved.period.fiscalQuarter ? { fiscalQuarter: resolved.period.fiscalQuarter } : {}),
  }

  const out: FinancialPeriod = { period, provenance: buildProvenance(resolved) }
  for (const [metric, fact] of resolved.facts) assign(out, metric, fact.value, fact.basis)
  return out
}

/**
 * Write one resolved metric onto a financial period, recording whether the
 * filer reported it or we computed it.
 *
 * The basis travels with the value because a statement is not uniformly one or
 * the other: a filer may report gross profit or leave it to be inferred, and
 * nobody reports free cash flow at all.
 */
export function assign(
  target: FinancialPeriod,
  metric: NormalisedMetric,
  value: number | undefined,
  basis?: LineBasis,
): void {
  if (value === undefined) return
  // Every normalised metric is a numeric field of FinancialPeriod, which the
  // NormalisedMetric type guarantees; the cast is the narrowest way to say so.
  const numeric = target as unknown as Record<NormalisedMetric, number>
  numeric[metric] = value
  if (basis) {
    target.basis ??= {}
    target.basis[metric] = basis
  }
}
