/**
 * What I own, as opposed to what it is worth.
 *
 * The whole of `src/accounts/` answers one question — **what do I own?** — and
 * is forbidden from answering the other one. Prices come from
 * `src/providers/`, and the separation is not tidiness: an account provider
 * reports a market value struck at its own time by its own method, and treating
 * that as the application's mark would silently replace a live IEX print with
 * an overnight brokerage figure.
 *
 * So a holding carries the provider's value **for reconciliation** and never as
 * a price. `src/accounts/reconcile.ts` compares the two and reports the
 * difference rather than picking a winner.
 *
 * **This is deliberately transport-neutral.** A manual file import is one
 * `AccountDataSource`; SnapTrade, Plaid or Akoya would be others. Nothing in
 * this file mentions CSV, and nothing downstream of it knows how the holdings
 * arrived. That is the point — `docs/FIDELITY_CONNECTIVITY.md` records why the
 * manual path is first and what replaces it.
 *
 * **What is deliberately not redefined here.** `Instrument`, `AssetClass` and
 * `Lot` already exist in `src/domain/`. A `Lot` is already `{ symbol, shares,
 * costBasis, acquiredAt }` — which is a tax lot — and `buildPositions` already
 * keeps an unpriced holding visible rather than understating the book. This
 * layer feeds those rather than growing a parallel set.
 */

import type { AssetClass } from '../domain/types.ts'
import type { ClassificationEvidence } from './classify.ts'

// -----------------------------------------------------------------------------
// Where ownership information came from
// -----------------------------------------------------------------------------

/**
 * How the holdings reached us.
 *
 * Kept separate from the market-data provenance vocabulary on purpose. "Where
 * did this holding come from?" and "where did this price come from?" are
 * different questions with different answers and different staleness, and a
 * single label cannot carry both without losing one of them.
 */
export type AccountSourceKind =
  /** A file the owner exported from their institution and imported here. */
  | 'manual_import'
  /** An authorised, permissioned API connection. None implemented yet. */
  | 'authorised_api'
  /** Synthetic. Never to be presented as a real account. */
  | 'mock'

export interface AccountSource {
  kind: AccountSourceKind
  /** Stable id for the adapter that produced this: `fidelity-csv`, `mock`. */
  adapterId: string
  /** What a reader should see: "Fidelity · imported file". */
  label: string
  /** True for `mock`. Every consumer must refuse to present these as real. */
  isSynthetic: boolean
}

/**
 * Provenance for an ownership fact.
 *
 * Structurally similar to market-data `Provenance` and deliberately a separate
 * type: this one has no `quality`, because "live/delayed/EOD" describes a price
 * and says nothing about whether a share count is current.
 */
export interface HoldingProvenance {
  source: AccountSource
  /** The institution that holds the account. */
  institution: string
  /** When the file was produced or the API answered, where stated. */
  asOf?: string
  /** When LES Markets read it. */
  importedAt: string
  /** Anything a reader needs in order not to misread the holding. */
  note?: string
}

// -----------------------------------------------------------------------------
// Institutions and accounts
// -----------------------------------------------------------------------------

/**
 * Account tax treatment, where it can be determined safely.
 *
 * `unknown` is a real and common answer. An export that says "Individual" tells
 * us the registration, not whether it is taxable — and guessing the tax
 * treatment of a retirement account is the kind of error that shows up years
 * later in a tax return.
 */
export type TaxTreatment =
  | 'taxable'
  /** Traditional IRA, 401(k), 403(b) — taxed on withdrawal. */
  | 'tax_deferred'
  /** Roth IRA, Roth 401(k) — qualified withdrawals untaxed. */
  | 'tax_free'
  /** HSA — untaxed in and out, for qualified expenses. */
  | 'tax_advantaged'
  | 'unknown'

export type AccountType =
  | 'brokerage'
  | 'ira'
  | 'roth_ira'
  | 'rollover_ira'
  | 'sep_ira'
  | 'simple_ira'
  | '401k'
  | '403b'
  | 'hsa'
  | 'cash_management'
  | 'trust'
  | 'custodial'
  | 'other'
  | 'unknown'

export interface ImportedInstitution {
  /** Stable within this application: `fidelity`. */
  id: string
  name: string
  source: AccountSource
}

export interface InvestmentAccount {
  /**
   * Stable identifier for this account within LES Markets.
   *
   * Derived from the institution and the *masked* account number, never from
   * the full one — see `maskAccountNumber`. It must be stable across imports so
   * a re-import updates an account rather than duplicating it.
   */
  id: string
  institutionId: string
  /** Never the full number. `····1234`. */
  maskedNumber: string
  /** The institution's own name for it: "Individual — TOD". */
  name: string
  type: AccountType
  taxTreatment: TaxTreatment
  currency: string
  /**
   * Whether the type and tax treatment were inferred or set by the owner.
   *
   * A positions export states the account's *name* and nothing else about it.
   * "Individual - TOD" is a registration that happens to imply a taxable
   * brokerage account; plenty of names imply nothing at all, and those stay
   * `unknown` rather than being guessed at — the tax treatment of a retirement
   * account is exactly the thing not to be confidently wrong about.
   *
   * So the owner can correct it, and this field is how that correction survives
   * the next import: `acceptSnapshot` re-infers metadata for an `inferred`
   * account and leaves a `manual` one alone. Without it, every re-import would
   * silently undo the fix.
   */
  metadataSource?: 'inferred' | 'manual'
}

export interface AccountBalance {
  accountId: string
  /** Total account value as the institution reported it. */
  reportedTotal?: number
  /** Cash or core position value as reported. */
  reportedCash?: number
  asOf?: string
}

// -----------------------------------------------------------------------------
// Holdings
// -----------------------------------------------------------------------------

/**
 * How confidently a security was identified.
 *
 * Ordered by strength. Anything below `symbol` must not be priced: a name match
 * is a guess, and a guess that prices a position is the failure this codebase
 * exists to prevent.
 */
export type IdentifierBasis =
  /** The source's own security id — stable within that source. */
  | 'provider_id'
  | 'cusip'
  | 'isin'
  | 'symbol'
  /** Display only. Never authorises pricing. */
  | 'description'
  | 'none'

export interface SecurityIdentifiers {
  symbol?: string
  cusip?: string
  isin?: string
  providerSecurityId?: string
  description?: string
}

/**
 * What kind of thing a holding is, from the account layer's point of view.
 *
 * Mostly the existing `AssetClass`, plus the two states an ownership record can
 * be in that a market instrument cannot: a money-market fund (a fund that is
 * *nearly* cash and must not be flattened into it), and a security we could not
 * identify well enough to price.
 */
export type HoldingClass =
  | AssetClass
  /** A money-market mutual fund. Priced at NAV; not cash. */
  | 'money_market'
  /** Identified too weakly to price. Held, shown, never valued. */
  | 'unclassified'

/**
 * Everything the institution said about a position, as it said it.
 *
 * All of these are **observations made by the institution at the moment of the
 * export**, not current facts. That distinction is the reason they live in one
 * clearly-named box rather than spread across the holding: a reader who sees
 * `dayGain` on a `NormalizedHolding` might reasonably think it is today's
 * move, and after an overnight it would be a week old.
 *
 * None of it is ever LES Markets' own answer. `value` is kept for
 * reconciliation and never becomes the mark; the gain figures are kept so the
 * import can be compared against the statement it came from, and must be
 * labelled as-of whenever they are displayed.
 */
export interface ReportedSnapshot {
  /** The institution's price per share. */
  price?: number
  /** The institution's price change for the session it observed. */
  priceChange?: number
  /**
   * The institution's market value for the position.
   *
   * Retained for reconciliation and **never** used as the mark where LES
   * Markets can price the instrument itself. `reconcile.ts` reports the
   * difference between the two rather than choosing.
   */
  value?: number
  /** Position cost basis. Position-level — never lot-level. See `lots`. */
  costBasisTotal?: number
  /** The institution's average cost per unit. */
  averageCostBasis?: number
  /** Gain or loss for the institution's observed session, in currency. */
  dayGain?: number
  /** The same, in percentage points (the convention across this codebase). */
  dayGainPct?: number
  /** Unrealised gain or loss on the position, in currency. */
  totalGain?: number
  /** The same, in percentage points. */
  totalGainPct?: number
  /**
   * The institution's weight for this position within its account, in
   * percentage points. A snapshot weight: it stops being true as prices move.
   */
  accountWeight?: number
  /** The institution's own type label. A classification *hint* and nothing more. */
  typeLabel?: string
}

export interface NormalizedHolding {
  accountId: string
  /** The symbol the rest of the application routes on, where there is one. */
  symbol?: string
  identifiers: SecurityIdentifiers
  /** Which identifier actually decided this. */
  basis: IdentifierBasis
  holdingClass: HoldingClass
  /** Display name. Never used to identify the security. */
  description: string
  /**
   * Units held, where the source stated one.
   *
   * Optional, and absent rather than zero when the source left it blank —
   * which a real export does for a core money-market position, giving a value
   * with no share count. Zero would be a claim that the position is empty, and
   * deriving a quantity from value ÷ assumed-NAV would be inventing one.
   */
  quantity?: number
  /** Total cost basis for the position, where the source supplied one. */
  costBasis?: number
  /** What the institution reported, all of it as-of the export. */
  reported: ReportedSnapshot
  /** Lots, where the source provided lot-level detail. Never invented. */
  lots: readonly ImportedTaxLot[]
  provenance: HoldingProvenance
}

/**
 * One tax lot.
 *
 * Maps onto the existing `Lot` almost exactly; the difference is that this one
 * knows which account it belongs to and where it came from. Lots are recorded
 * only when the source supplies them — a position-level cost basis divided by
 * share count is an average, not a lot, and calling it one would invent an
 * acquisition date that has tax consequences.
 */
export interface ImportedTaxLot {
  accountId: string
  symbol?: string
  quantity: number
  costBasis?: number
  costBasisPerShare?: number
  acquiredAt?: string
}

// -----------------------------------------------------------------------------
// Snapshots
// -----------------------------------------------------------------------------

/** What happened to one row of the source. */
export type RowDisposition = 'imported' | 'needs_review' | 'rejected'

export interface RowOutcome {
  /** 1-based line in the source, so a reader can find it. */
  line: number
  disposition: RowDisposition
  /**
   * What the row was about, in terms safe to display and to log.
   *
   * A symbol or a description. **Never an account number** — an outcome is the
   * one part of an import designed to be shown, copied and quoted.
   */
  label: string
  /** Why it is not simply `imported`. */
  reason?: string
  /** Which rung of the evidence ladder classified it, where one did. */
  evidence?: ClassificationEvidence
}

/**
 * One retrieval of one institution's accounts, at a point in time.
 *
 * A snapshot is immutable once accepted. Re-importing produces a new snapshot
 * rather than mutating the old one, so "what changed since my last import" is
 * answerable later without building a history system now.
 */
export interface AccountSnapshot {
  id: string
  source: AccountSource
  institution: ImportedInstitution
  /** When the source produced the data, where it says. */
  observedAt?: string
  importedAt: string
  accounts: readonly InvestmentAccount[]
  balances: readonly AccountBalance[]
  holdings: readonly NormalizedHolding[]
  /** Every row, including the ones that did not make it. */
  outcomes: readonly RowOutcome[]
  /**
   * A digest of the source content, used only to notice a duplicate import.
   * Derived from normalised values, never from account numbers.
   */
  contentDigest: string
}

/**
 * Which format a source was read as, and how sure we are of it.
 *
 * Shown in the preview because "we have seen this export format" and "we
 * inferred it from documentation" should not look the same to someone deciding
 * whether to accept an import. Transport-neutral: an API source reports its
 * own confidence and leaves the column lists empty.
 */
export interface ImportFormatInfo {
  /** Adapter or profile id: `fidelity-positions-csv`. */
  id: string
  label: string
  institution: string
  /** `confirmed` means a real export of this shape has been seen. */
  confidence: 'confirmed' | 'provisional'
  /** Confirmed columns this file did not have. Empty when it matched exactly. */
  missingColumns: readonly string[]
  /** Columns this file had that the confirmed shape does not. */
  unexpectedColumns: readonly string[]
}

/** What a preview offers before anything is written. */
export interface ImportPreview {
  snapshot: AccountSnapshot
  summary: ImportSummary
  format: ImportFormatInfo
  /** True when nothing is rejected and nothing needs review. */
  clean: boolean
}

export interface ImportSummary {
  accounts: number
  holdings: number
  byClass: Partial<Record<HoldingClass, number>>
  imported: number
  needsReview: number
  rejected: number
  /** Total of every `reportedValue` the source supplied, where it supplied one. */
  reportedTotal?: number
}

// -----------------------------------------------------------------------------
// The seam a future provider plugs into
// -----------------------------------------------------------------------------

/**
 * Anything that can tell LES Markets what the owner owns.
 *
 * A file import satisfies this today. A `SnapTradeAccountSource` or
 * `PlaidAccountSource` would satisfy the same shape tomorrow by implementing
 * `fetchSnapshot` against an API instead of a parsed file — and nothing
 * downstream would change, because everything downstream consumes
 * `AccountSnapshot` and has never heard of a CSV.
 *
 * `prepare` is deliberately separate from anything that persists. No
 * `AccountDataSource` writes: it returns a preview, and the caller decides.
 */
export interface AccountDataSource {
  readonly id: string
  readonly label: string
  readonly kind: AccountSourceKind
  /**
   * Turn whatever this source has into a preview. Never mutates, never
   * persists, and never throws for bad *data* — a malformed row is reported in
   * `outcomes`, not raised. It throws only when the input is not something this
   * source can read at all.
   */
  prepare(input: unknown): Promise<ImportPreview> | ImportPreview
}

// -----------------------------------------------------------------------------
// Account number handling
// -----------------------------------------------------------------------------

/**
 * Reduce an account number to the least we can get away with keeping.
 *
 * Retained only to tell one account from another and to be recognisable to the
 * owner. The full number is never stored, never logged and never leaves the
 * parse — it is an identifier that can move money at the institution, and this
 * application has no use for one.
 *
 * Short inputs are masked entirely rather than partially: revealing four of six
 * characters is not meaningfully less identifying than revealing all six.
 */
export function maskAccountNumber(raw: string): string {
  const trimmed = raw.trim().replace(/\s+/g, '')
  if (trimmed.length === 0) return '····'
  if (trimmed.length <= 4) return '····'
  return `····${trimmed.slice(-4)}`
}

/**
 * A stable account id that carries no account number.
 *
 * The masked tail plus the institution is enough to be stable across re-imports
 * of the same account, and not enough to be an account number.
 */
export function accountIdFor(institutionId: string, maskedNumber: string): string {
  return `${institutionId}:${maskedNumber.replace(/[^0-9A-Za-z]/g, '')}`
}
