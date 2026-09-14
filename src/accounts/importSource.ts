/**
 * A file import, as one `AccountDataSource`.
 *
 * This is the first implementation of the account-connectivity architecture and
 * deliberately the least interesting part of it. Everything downstream — the
 * classification, the reconciliation, the portfolio integration — consumes an
 * `AccountSnapshot` and has never heard of a file. Replacing this with a
 * `SnapTradeAccountSource` means writing one class that returns the same
 * object.
 *
 * Two rules it does not bend:
 *
 *  - **Nothing is persisted here.** `prepare` returns a preview and the caller
 *    decides. Selecting a file must never mutate anything.
 *  - **No row disappears.** Every line of the source ends up in `outcomes` as
 *    imported, needing review, or rejected, with a reason. A silently dropped
 *    row is a holding the owner still has and the application has stopped
 *    counting.
 */

import { parseDelimited, type CsvRow } from './csv.ts'
import { detectFormat, reader, type FieldMap, type FormatProfile, PROFILES } from './formats.ts'
import { classifyHolding, identify, parseAcquiredDate, parseAmount } from './classify.ts'
import {
  accountIdFor,
  maskAccountNumber,
  type AccountBalance,
  type AccountDataSource,
  type AccountSnapshot,
  type AccountSource,
  type HoldingClass,
  type ImportPreview,
  type ImportSummary,
  type InvestmentAccount,
  type NormalizedHolding,
  type RowOutcome,
  type AccountType,
  type TaxTreatment,
} from './types.ts'

// -----------------------------------------------------------------------------
// Account typing
// -----------------------------------------------------------------------------

/**
 * Infer the account type from whatever the institution called it.
 *
 * Ordered most specific first: "Roth IRA" contains "IRA", and matching the
 * looser pattern first would tax-treat a Roth as deferred — an error with real
 * consequences that nothing downstream could detect.
 *
 * Anything unrecognised is `unknown`, which is honest and common. A registration
 * label says how the account is titled, not how it is taxed.
 */
const ACCOUNT_PATTERNS: ReadonlyArray<{
  pattern: RegExp
  type: AccountType
  tax: TaxTreatment
}> = [
  { pattern: /\broth\s*401\s*\(?k\)?/i, type: '401k', tax: 'tax_free' },
  { pattern: /\broth\b/i, type: 'roth_ira', tax: 'tax_free' },
  { pattern: /\brollover\b/i, type: 'rollover_ira', tax: 'tax_deferred' },
  { pattern: /\bsep[-\s]?ira\b/i, type: 'sep_ira', tax: 'tax_deferred' },
  { pattern: /\bsimple[-\s]?ira\b/i, type: 'simple_ira', tax: 'tax_deferred' },
  { pattern: /\b401\s*\(?k\)?/i, type: '401k', tax: 'tax_deferred' },
  { pattern: /\b403\s*\(?b\)?/i, type: '403b', tax: 'tax_deferred' },
  { pattern: /\bhsa\b|health savings/i, type: 'hsa', tax: 'tax_advantaged' },
  { pattern: /\btraditional\b.*\bira\b|\bira\b/i, type: 'ira', tax: 'tax_deferred' },
  { pattern: /cash management|\bcma\b/i, type: 'cash_management', tax: 'taxable' },
  { pattern: /\btrust\b/i, type: 'trust', tax: 'unknown' },
  { pattern: /\bcustodial\b|\butma\b|\bugma\b/i, type: 'custodial', tax: 'unknown' },
  { pattern: /individual|joint|brokerage|\btod\b/i, type: 'brokerage', tax: 'taxable' },
]

export function inferAccountType(name: string | undefined): {
  type: AccountType
  taxTreatment: TaxTreatment
} {
  if (!name) return { type: 'unknown', taxTreatment: 'unknown' }
  for (const { pattern, type, tax } of ACCOUNT_PATTERNS) {
    if (pattern.test(name)) return { type, taxTreatment: tax }
  }
  return { type: 'unknown', taxTreatment: 'unknown' }
}

// -----------------------------------------------------------------------------
// Digest
// -----------------------------------------------------------------------------

/**
 * A short digest of what a snapshot contains, for spotting a duplicate import.
 *
 * Built from masked account ids, symbols and quantities — never from account
 * numbers, and never from the raw file. Two imports of the same unchanged
 * export produce the same digest; an import after a trade does not.
 *
 * FNV-1a rather than a cryptographic hash: this detects an accidental repeat,
 * it does not defend against anything.
 */
export function digestOf(holdings: readonly NormalizedHolding[]): string {
  const canonical = holdings
    .map((h) => `${h.accountId}|${h.symbol ?? h.description}|${h.quantity}`)
    .sort()
    .join('\n')

  let hash = 0x811c9dc5
  for (let i = 0; i < canonical.length; i += 1) {
    hash ^= canonical.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

// -----------------------------------------------------------------------------
// The source
// -----------------------------------------------------------------------------

export interface FileImportInput {
  /** The file's text. The file itself is never retained. */
  text: string
  /** The original filename, used only to read an export date from it. */
  filename?: string
  /** Fixed clock, for tests. */
  now?: string
}

/**
 * An export date read from a filename.
 *
 * `Portfolio_Positions_Sep-11-2026.csv` states when the export was produced,
 * which is the observation date of every holding in it — and is otherwise
 * nowhere in the file. Worth reading, never worth guessing: an unparseable
 * filename yields nothing rather than today's date, because dating a snapshot
 * by when it was *imported* would make a month-old export look current.
 */
const MONTHS: Record<string, string> = {
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  aug: '08',
  sep: '09',
  oct: '10',
  nov: '11',
  dec: '12',
}

export function observedDateFromFilename(filename: string | undefined): string | undefined {
  if (!filename) return undefined

  const named = /(\d{4})[-_](\d{2})[-_](\d{2})/.exec(filename)
  if (named) return `${named[1]}-${named[2]}-${named[3]}`

  const monthly = /([A-Za-z]{3})[-_](\d{1,2})[-_](\d{4})/.exec(filename)
  if (monthly) {
    const month = MONTHS[(monthly[1] as string).toLowerCase()]
    if (month) {
      return `${monthly[3]}-${month}-${String(monthly[2]).padStart(2, '0')}`
    }
  }
  return undefined
}

export class FileImportSource implements AccountDataSource {
  readonly id: string
  readonly label: string
  readonly kind = 'manual_import' as const

  private readonly profiles: readonly FormatProfile[]

  constructor(profiles: readonly FormatProfile[] = PROFILES) {
    this.profiles = profiles
    this.id = 'file-import'
    this.label = 'Imported file'
  }

  prepare(input: unknown): ImportPreview {
    const { text, filename, now } = input as FileImportInput
    if (typeof text !== 'string') {
      throw new TypeError('FileImportSource.prepare expects { text }.')
    }

    const parsed = parseDelimited(text)
    if (!parsed.table) {
      throw new ImportFormatError(parsed.problem ?? 'The file could not be read as a table.', [])
    }

    const detection = detectFormat(parsed.table, this.profiles)
    if (!detection.matched) {
      throw new ImportFormatError(detection.failure.message, detection.failure.headers)
    }

    return buildPreview({
      map: detection.map,
      rows: parsed.table.rows,
      importedAt: now ?? new Date().toISOString(),
      ...(observedDateFromFilename(filename)
        ? { observedAt: observedDateFromFilename(filename) as string }
        : {}),
    })
  }
}

/**
 * The file is not one we understand.
 *
 * Distinct from a row problem: this means nothing can be imported, and it
 * carries the headers so the interface can show the owner what LES Markets
 * actually saw rather than a bare refusal.
 */
export class ImportFormatError extends Error {
  readonly headers: readonly string[]

  constructor(message: string, headers: readonly string[]) {
    super(message)
    this.name = 'ImportFormatError'
    this.headers = headers
  }
}

// -----------------------------------------------------------------------------
// Normalisation
// -----------------------------------------------------------------------------

interface BuildInput {
  map: FieldMap
  rows: readonly CsvRow[]
  importedAt: string
  observedAt?: string
}

export function buildPreview(input: BuildInput): ImportPreview {
  const { map, rows, importedAt, observedAt } = input
  const profile = map.profile

  const source: AccountSource = {
    kind: 'manual_import',
    adapterId: profile.id,
    label: `${profile.institutionName} · imported file`,
    isSynthetic: false,
  }

  const accounts = new Map<string, InvestmentAccount>()
  const balances = new Map<string, AccountBalance>()
  const holdings: NormalizedHolding[] = []
  const outcomes: RowOutcome[] = []

  for (const row of rows) {
    const get = reader(map, row)
    const outcome = normaliseRow({
      row,
      get,
      profile,
      source,
      importedAt,
      ...(observedAt ? { observedAt } : {}),
      accounts,
      balances,
    })
    outcomes.push(outcome.outcome)
    if (outcome.holding) holdings.push(outcome.holding)
  }

  const snapshot: AccountSnapshot = {
    id: `${profile.institutionId}-${importedAt}`,
    source,
    institution: {
      id: profile.institutionId,
      name: profile.institutionName,
      source,
    },
    ...(observedAt ? { observedAt } : {}),
    importedAt,
    accounts: [...accounts.values()],
    balances: [...balances.values()],
    holdings,
    outcomes,
    contentDigest: digestOf(holdings),
  }

  return {
    snapshot,
    summary: summarise(snapshot),
    clean: outcomes.every((o) => o.disposition === 'imported'),
  }
}

interface RowInput {
  row: CsvRow
  get: (field: string) => string | undefined
  profile: FormatProfile
  source: AccountSource
  importedAt: string
  observedAt?: string
  accounts: Map<string, InvestmentAccount>
  balances: Map<string, AccountBalance>
}

function normaliseRow(input: RowInput): {
  outcome: RowOutcome
  holding?: NormalizedHolding
} {
  const { row, get, profile, source, importedAt, observedAt, accounts, balances } = input

  const rawAccount = get('accountNumber')
  const description = (get('description') ?? '').trim()
  const symbolRaw = get('symbol')
  // Safe to display and to log: a symbol or a description, never an account
  // number. Every outcome message is built from this.
  const label = symbolRaw?.trim() || description || `line ${row.line}`

  const skip = profile.skipRowWhen?.(get)
  if (skip) {
    return { outcome: { line: row.line, disposition: 'rejected', label, reason: skip } }
  }

  if (!rawAccount) {
    return {
      outcome: {
        line: row.line,
        disposition: 'rejected',
        label,
        reason: 'No account number on the row, so the holding cannot be assigned to an account.',
      },
    }
  }

  const maskedNumber = maskAccountNumber(rawAccount)
  const accountId = accountIdFor(profile.institutionId, maskedNumber)
  const accountName = get('accountName')?.trim()

  if (!accounts.has(accountId)) {
    const { type, taxTreatment } = inferAccountType(accountName ?? get('type'))
    accounts.set(accountId, {
      id: accountId,
      institutionId: profile.institutionId,
      maskedNumber,
      name: accountName ?? maskedNumber,
      type,
      taxTreatment,
      currency: 'USD',
    })
  }

  const identification = identify({
    ...(symbolRaw ? { symbol: symbolRaw } : {}),
    ...(get('cusip') ? { cusip: get('cusip') as string } : {}),
    ...(get('isin') ? { isin: get('isin') as string } : {}),
    ...(description ? { description } : {}),
  })

  const quantity = parseAmount(get('quantity'))
  const reportedValue = parseAmount(get('currentValue'))
  const reportedPrice = parseAmount(get('lastPrice'))
  const costBasis = parseAmount(get('costBasis'))
  const costBasisPerShare = parseAmount(get('costBasisPerShare'))
  const acquiredAt = parseAcquiredDate(get('acquiredAt'))

  const { holdingClass, reason } = classifyHolding(identification, description)

  // Cash has a value but no share count, so a missing quantity is expected
  // there and disqualifying everywhere else.
  const quantityRequired = holdingClass !== 'cash'
  if (quantityRequired && (quantity === undefined || !Number.isFinite(quantity))) {
    return {
      outcome: {
        line: row.line,
        disposition: 'rejected',
        label,
        reason: 'Quantity is missing or not a number.',
      },
    }
  }
  if (quantity !== undefined && quantity < 0) {
    return {
      outcome: {
        line: row.line,
        disposition: 'needs_review',
        label,
        reason: `Negative quantity (${quantity}). This is a short position or an export artefact; it is not imported automatically.`,
      },
    }
  }

  if (holdingClass === 'cash') {
    const existing = balances.get(accountId)
    const cash = (existing?.reportedCash ?? 0) + (reportedValue ?? quantity ?? 0)
    balances.set(accountId, {
      accountId,
      reportedCash: cash,
      ...(observedAt ? { asOf: observedAt } : {}),
    })
  }

  // Cash carries no routable symbol, even when the source labelled the row
  // `FCASH` or `FDIC`. Those look exactly like tickers — `FCASH` matches the
  // US listing pattern and would be sent to the equity API as a stock — and the
  // safe place to stop that is here, structurally, rather than relying on every
  // future caller to remember to filter by `needsPricing` first. The original
  // label survives in `identifiers` for display and audit.
  const routable = holdingClass === 'cash' ? undefined : identification.symbol

  const holding: NormalizedHolding = {
    accountId,
    ...(routable ? { symbol: routable } : {}),
    identifiers: identification.identifiers,
    basis: identification.basis,
    holdingClass,
    description: description || (identification.symbol ?? 'Unnamed holding'),
    quantity: quantity ?? 0,
    ...(costBasis !== undefined ? { costBasis } : {}),
    ...(reportedValue !== undefined ? { reportedValue } : {}),
    ...(reportedPrice !== undefined ? { reportedPrice } : {}),
    // Lots only where the source gave lot-level detail. A position-level basis
    // divided by share count is an average, not a lot, and calling it one would
    // invent an acquisition date with tax consequences.
    lots: acquiredAt
      ? [
          {
            accountId,
            ...(routable ? { symbol: routable } : {}),
            quantity: quantity ?? 0,
            ...(costBasis !== undefined ? { costBasis } : {}),
            ...(costBasisPerShare !== undefined ? { costBasisPerShare } : {}),
            acquiredAt,
          },
        ]
      : [],
    provenance: {
      source,
      institution: profile.institutionName,
      ...(observedAt ? { asOf: observedAt } : {}),
      importedAt,
      note: reason,
    },
  }

  // Held and shown, but the owner should look at it: we do not know enough to
  // price it, so the portfolio total will be short by whatever it is worth.
  const disposition = holdingClass === 'unclassified' ? 'needs_review' : 'imported'

  return {
    outcome: {
      line: row.line,
      disposition,
      label,
      ...(disposition === 'needs_review' ? { reason } : {}),
    },
    holding,
  }
}

export function summarise(snapshot: AccountSnapshot): ImportSummary {
  const byClass: Partial<Record<HoldingClass, number>> = {}
  for (const holding of snapshot.holdings) {
    byClass[holding.holdingClass] = (byClass[holding.holdingClass] ?? 0) + 1
  }

  const reportedValues = snapshot.holdings
    .map((h) => h.reportedValue)
    .filter((v): v is number => v !== undefined)

  return {
    accounts: snapshot.accounts.length,
    holdings: snapshot.holdings.length,
    byClass,
    imported: snapshot.outcomes.filter((o) => o.disposition === 'imported').length,
    needsReview: snapshot.outcomes.filter((o) => o.disposition === 'needs_review').length,
    rejected: snapshot.outcomes.filter((o) => o.disposition === 'rejected').length,
    ...(reportedValues.length > 0
      ? { reportedTotal: reportedValues.reduce((a, b) => a + b, 0) }
      : {}),
  }
}
