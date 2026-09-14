/**
 * Deciding what a holding is.
 *
 * Two jobs, in a fixed order: work out *which security* a row refers to, then
 * work out *what kind of thing* that security is. Getting the order wrong is
 * how an application ends up pricing a position it has merely guessed at.
 *
 * The identifier rule is the load-bearing one. A CUSIP is globally unambiguous
 * and permanent; a ticker is neither — it is reused after a delisting, it
 * differs across venues, and a brokerage export may carry a footnote marker
 * glued to it. A description is not an identifier at all. So identification
 * walks down a priority list and records *which rung it landed on*, and
 * anything that lands below `symbol` is held but never priced.
 *
 * The other hard case is Fidelity's core position, which has its own section
 * below and is the single most likely place for this file to be quietly wrong.
 */

import { classify as classifyInstrument, describe } from '../domain/instruments.ts'
import type { HoldingClass, IdentifierBasis, SecurityIdentifiers } from './types.ts'

// -----------------------------------------------------------------------------
// Cleaning what the source gave us
// -----------------------------------------------------------------------------

/**
 * A brokerage export's symbol column is not always a symbol.
 *
 * Fidelity footnotes positions with trailing asterisks (`SPAXX**`), pads
 * values, and uses placeholders where a row is a subtotal rather than a
 * holding. Stripping the decoration is safe; inventing a symbol where there is
 * none is not, so anything that does not look like a ticker afterwards returns
 * undefined rather than a best guess.
 */
export function cleanSymbol(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  const cleaned = raw.trim().replace(/\*+$/, '').replace(/\s+/g, '').toUpperCase()
  if (cleaned.length === 0) return undefined
  // Placeholders a positions export uses where a row has no security.
  if (['N/A', 'NA', '--', '-', 'NONE', 'PENDING'].includes(cleaned)) return undefined
  // US tickers, optionally with a class suffix. Deliberately narrow.
  return /^[A-Z]{1,5}([.-][A-Z])?$/.test(cleaned) ? cleaned : undefined
}

/** A CUSIP is nine alphanumeric characters. Anything else is not one. */
export function cleanCusip(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  const cleaned = raw.trim().replace(/\s+/g, '').toUpperCase()
  return /^[0-9A-Z]{9}$/.test(cleaned) ? cleaned : undefined
}

/** An ISIN is two country letters, nine alphanumerics, one check digit. */
export function cleanIsin(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  const cleaned = raw.trim().replace(/\s+/g, '').toUpperCase()
  return /^[A-Z]{2}[0-9A-Z]{9}[0-9]$/.test(cleaned) ? cleaned : undefined
}

/**
 * A number as a brokerage writes it.
 *
 * `$1,234.56`, `(1,234.56)` for negative, `--` for absent, `n/a` where the
 * institution declines to say. Returns undefined rather than zero for every
 * form of "no value": a zero cost basis is a *claim* — it means the position
 * was free — and inventing one distorts every gain calculation downstream.
 */
export function parseAmount(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined
  const trimmed = raw.trim()
  if (trimmed.length === 0) return undefined
  if (/^(--+|n\/?a|not applicable|—)$/i.test(trimmed)) return undefined

  const negative = /^\(.*\)$/.test(trimmed)
  const digits = trimmed.replace(/[()$,\s%]/g, '')
  if (digits.length === 0) return undefined

  const value = Number(digits)
  if (!Number.isFinite(value)) return undefined
  return negative ? -value : value
}

/**
 * A date as a brokerage writes it, normalised to `YYYY-MM-DD`.
 *
 * Accepts ISO and US `MM/DD/YYYY`, which is what a US brokerage export uses.
 * Deliberately refuses anything ambiguous: `01/02/2026` is unambiguous only
 * because US format is assumed, and that assumption is stated here rather than
 * buried. A two-digit year is refused outright — the window it would need
 * assuming is exactly the kind of guess that ages badly.
 */
export function parseAcquiredDate(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  const trimmed = raw.trim()
  if (trimmed.length === 0) return undefined

  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed)
  if (iso) return validDate(Number(iso[1]), Number(iso[2]), Number(iso[3]))

  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed)
  if (us) return validDate(Number(us[3]), Number(us[1]), Number(us[2]))

  return undefined
}

function validDate(year: number, month: number, day: number): string | undefined {
  if (month < 1 || month > 12 || day < 1 || day > 31) return undefined
  if (year < 1900 || year > 2200) return undefined
  const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  // Round-trip through Date to reject 31 February and friends.
  const parsed = new Date(`${iso}T00:00:00Z`)
  return parsed.toISOString().slice(0, 10) === iso ? iso : undefined
}

// -----------------------------------------------------------------------------
// Which security is this?
// -----------------------------------------------------------------------------

export interface Identification {
  basis: IdentifierBasis
  /** Present only when the basis is strong enough to price on. */
  symbol?: string
  identifiers: SecurityIdentifiers
}

/**
 * Pick the strongest identifier available.
 *
 * The priority order is the point. A provider security id is stable *within*
 * that provider and is the right key for "is this the same holding as last
 * time". A CUSIP is the right key for "what security is this". A symbol is a
 * usable third. A description is not an identifier and only ever reaches the
 * screen.
 *
 * Note what this does **not** do: it does not resolve a CUSIP to a ticker.
 * LES Markets has no CUSIP-to-symbol reference data, and pretending otherwise
 * would mean either inventing a mapping or reaching for a vendor this phase is
 * not adding. A CUSIP-only holding is therefore identified, retained, shown —
 * and honestly unpriceable until a symbol appears beside it.
 */
export function identify(identifiers: SecurityIdentifiers): Identification {
  const symbol = cleanSymbol(identifiers.symbol)
  const cusip = cleanCusip(identifiers.cusip)
  const isin = cleanIsin(identifiers.isin)
  const providerSecurityId = identifiers.providerSecurityId?.trim() || undefined
  const description = identifiers.description?.trim() || undefined

  const cleaned: SecurityIdentifiers = {
    ...(symbol ? { symbol } : {}),
    ...(cusip ? { cusip } : {}),
    ...(isin ? { isin } : {}),
    ...(providerSecurityId ? { providerSecurityId } : {}),
    ...(description ? { description } : {}),
  }

  // A symbol is what the rest of the application routes on, so where one exists
  // it is carried regardless of which identifier is strongest. The *basis*
  // still records the strongest, because that is what says how much to trust it.
  if (providerSecurityId) {
    return { basis: 'provider_id', ...(symbol ? { symbol } : {}), identifiers: cleaned }
  }
  if (cusip) return { basis: 'cusip', ...(symbol ? { symbol } : {}), identifiers: cleaned }
  if (isin) return { basis: 'isin', ...(symbol ? { symbol } : {}), identifiers: cleaned }
  if (symbol) return { basis: 'symbol', symbol, identifiers: cleaned }
  if (description) return { basis: 'description', identifiers: cleaned }
  return { basis: 'none', identifiers: cleaned }
}

/** Whether an identification is strong enough to ask a pricing provider. */
export function canPrice(identification: Identification): boolean {
  return identification.symbol !== undefined && identification.basis !== 'description'
}

// -----------------------------------------------------------------------------
// The core position
// -----------------------------------------------------------------------------

/**
 * Money-market funds seen in US brokerage core positions.
 *
 * These matter because they are the most mislabelled instrument in personal
 * finance software. A money-market fund sits at $1.00, pays a yield, and is
 * *not cash*: it is a mutual fund with a NAV, a prospectus and — rarely, but it
 * has happened — the ability to break the buck. Flattening it into cash
 * understates what the owner holds and hides a yield-bearing position.
 *
 * The list is Fidelity-heavy because that is the institution in front of us,
 * with the common Vanguard and Schwab equivalents included so the rule is not
 * silently Fidelity-only. It is a recognition aid, not a universe: a fund not
 * listed here still classifies as a mutual fund by ticker convention, it simply
 * is not *known* to be a money-market fund.
 */
export const MONEY_MARKET_FUNDS: ReadonlySet<string> = new Set([
  // Fidelity
  'SPAXX', // Government Money Market — the common Fidelity core position
  'FDRXX', // Government Cash Reserves
  'FZFXX', // Treasury Money Market
  'FZCXX',
  'SPRXX', // Prime Money Market
  'FDLXX', // Treasury Only
  'FZDXX', // Money Market Premium
  'FNSXX',
  'FGXXX',
  // Vanguard
  'VMFXX',
  'VMRXX',
  'VUSXX',
  // Schwab
  'SWVXX',
  'SNVXX',
  'SNSXX',
  'SWGXX',
])

/**
 * Markers a brokerage uses for an actual cash balance.
 *
 * `FCASH` and `FDIC` are Fidelity's uninvested-cash and bank-sweep options —
 * genuinely cash rather than a fund, despite looking like tickers. Keeping them
 * distinct from the fund list above is the whole point of this module.
 */
export const CASH_MARKERS: ReadonlySet<string> = new Set([
  'CASH',
  'FCASH',
  'FDIC',
  'USD',
  'MONEY MARKET',
  'CORE',
  'CASH & CASH INVESTMENTS',
  'PENDING ACTIVITY',
])

export function isMoneyMarketFund(symbol: string | undefined): boolean {
  return symbol !== undefined && MONEY_MARKET_FUNDS.has(symbol.toUpperCase())
}

export function isCashMarker(raw: string | undefined): boolean {
  if (!raw) return false
  return CASH_MARKERS.has(raw.trim().toUpperCase())
}

// -----------------------------------------------------------------------------
// What kind of thing is it?
// -----------------------------------------------------------------------------

export interface Classification {
  holdingClass: HoldingClass
  /** Why, in terms a reader reviewing an import can act on. */
  reason: string
}

/**
 * Classify a holding.
 *
 * Order matters here too. Cash markers are checked before ticker conventions,
 * because `FCASH` looks like a fund ticker and is not one. Known money-market
 * funds are checked before the generic mutual-fund rule, so they carry the
 * stronger, more specific class. Everything unrecognised lands on
 * `unclassified` — never on `equity`, which is the convenient wrong answer that
 * would let an unknown security be priced against a symbol that happens to
 * exist.
 */
export function classifyHolding(
  identification: Identification,
  description: string,
): Classification {
  const symbolRaw = identification.identifiers.symbol
  const symbol = identification.symbol

  // 1. A known money-market fund, checked before anything else.
  //
  //    The symbol is the strongest signal on the row and it must outrank the
  //    description: a SPAXX position described as "MONEY MARKET" is a fund, and
  //    reading the description first would classify it as cash — flattening a
  //    yield-bearing holding into a balance, which is the exact error this
  //    module exists to prevent.
  if (isMoneyMarketFund(symbol)) {
    return {
      holdingClass: 'money_market',
      reason: `${symbol} is a money-market fund: priced at NAV, not cash.`,
    }
  }

  // 2. Explicit cash. FCASH and FDIC look like tickers, which is why this is a
  //    named list rather than a pattern — but it comes after the fund check so
  //    a fund is never demoted to cash by its description.
  if (isCashMarker(symbolRaw) || isCashMarker(description)) {
    return { holdingClass: 'cash', reason: 'The source identifies this row as cash.' }
  }

  // 3. Too weakly identified to price. Held and shown, never valued.
  if (!canPrice(identification)) {
    return {
      holdingClass: 'unclassified',
      reason:
        identification.basis === 'description'
          ? 'Identified only by description, which is not enough to price against.'
          : 'No usable security identifier was supplied.',
    }
  }

  // 4. Defer to the instrument registry, which already knows the difference
  //    between a stock, an ETF, a fund and an index.
  const registered = describe(symbol as string)
  const assetClass = classifyInstrument(symbol as string)

  if (registered && registered.assetClass !== 'equity') {
    return {
      holdingClass: registered.assetClass,
      reason: `${symbol} is registered as ${registered.assetClass}.`,
    }
  }
  if (assetClass === 'mutual_fund') {
    return { holdingClass: 'mutual_fund', reason: `${symbol} is a US mutual fund ticker.` }
  }
  if (assetClass === 'equity') {
    // The registry cannot tell a stock from an ETF by ticker alone, and neither
    // can we. Both route to the same pricing provider and are displayed
    // honestly as a listed security, so the distinction costs nothing here.
    return { holdingClass: 'equity', reason: `${symbol} is a US-listed security.` }
  }

  return {
    holdingClass: 'unclassified',
    reason: `${symbol} is not a symbol LES Markets recognises.`,
  }
}

/** Whether a class should be sent to a market-data provider at all. */
export function needsPricing(holdingClass: HoldingClass): boolean {
  return holdingClass !== 'cash' && holdingClass !== 'unclassified'
}
