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

import { classify as classifyInstrument, definitionFor } from '../domain/instruments.ts'
import type { AssetClass } from '../domain/types.ts'
import type { HoldingClass, IdentifierBasis, SecurityIdentifiers } from './types.ts'

// -----------------------------------------------------------------------------
// Cleaning what the source gave us
// -----------------------------------------------------------------------------

/**
 * Strip a Fidelity footnote marker from a symbol.
 *
 * **The rule, stated once so it is not re-derived by guess elsewhere:** Fidelity
 * appends one or more trailing asterisks to a symbol to attach a footnote — the
 * core position is exported as `FDRXX**`, not `FDRXX`. The asterisk is a
 * typographic reference to explanatory text at the foot of the statement; it
 * carries no information about the security and is not part of the ticker.
 *
 * Only *trailing* asterisks are removed, and only asterisks. No US ticker
 * contains one, so this cannot damage a legitimate symbol — whereas a rule that
 * stripped punctuation generally would turn `BRK.B` into `BRKB` and `BF-B` into
 * `BFB`, which are different securities or none at all.
 */
export function stripFidelityFootnote(raw: string): string {
  return raw.replace(/\*+\s*$/, '')
}

/**
 * A brokerage export's symbol column is not always a symbol.
 *
 * Fidelity footnotes positions with trailing asterisks (`FDRXX**`), pads
 * values, and uses placeholders where a row is a subtotal rather than a
 * holding. Stripping the decoration is safe; inventing a symbol where there is
 * none is not, so anything that does not look like a ticker afterwards returns
 * undefined rather than a best guess.
 */
export function cleanSymbol(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  const cleaned = stripFidelityFootnote(raw.trim()).replace(/\s+/g, '').toUpperCase()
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
 * A real export contains `$266.59`, `"$14,114.07 "` (quoted, thousands
 * separator, trailing space), `($17.85)` for a negative, `0.87%`, `-5.81%`,
 * `--` for absent, and empty cells. All of them parse here; none of them is
 * allowed to become an accidental zero.
 *
 * Accounting parentheses are a negative sign. That is the one convention worth
 * naming explicitly, because reading `($282.28)` as `282.28` flips the sign on
 * a loss and turns a bad day into a good one.
 *
 * Returns undefined rather than zero for every form of "no value": a zero cost
 * basis is a *claim* — it means the position was free — and inventing one
 * distorts every gain calculation downstream.
 */
export function parseAmount(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined
  const trimmed = raw.trim()
  if (trimmed.length === 0) return undefined
  if (/^(--+|n\/?a|not applicable|—)$/i.test(trimmed)) return undefined

  const negative = /^\(.*\)$/.test(trimmed)
  const digits = trimmed.replace(/[()$,\s%+]/g, '')
  if (digits.length === 0) return undefined
  // After stripping decoration, what is left must actually be a number. `1.2.3`
  // and `12a` reach `Number` as NaN, but so would a column read by mistake.
  if (!/^-?\d*\.?\d+$/.test(digits)) return undefined

  const value = Number(digits)
  if (!Number.isFinite(value)) return undefined
  return negative ? -value : value
}

/**
 * A currency figure.
 *
 * Identical to `parseAmount` except that a percent sign is refused rather than
 * silently discarded. A `%` in a money column means the columns are misaligned,
 * and reading `0.87%` as `$0.87` would hide that behind a plausible number.
 */
export function parseMoney(raw: string | undefined): number | undefined {
  if (raw !== undefined && raw.includes('%')) return undefined
  return parseAmount(raw)
}

/**
 * A percentage, in **percentage points**.
 *
 * `0.87%` is `0.87`, not `0.0087`. That is the convention everywhere in this
 * codebase — `Position.gainLossPct`, `PortfolioSummary.dayPnlPct` and `fmtPct`
 * all work in points — and mixing the two representations is the kind of error
 * that shows a 5.81% loss as a 581% one.
 *
 * `(5.81%)` is `-5.81`, the same accounting convention as the money columns. A
 * currency symbol is refused for the mirror-image reason `parseMoney` refuses a
 * percent sign.
 */
export function parsePercent(raw: string | undefined): number | undefined {
  if (raw !== undefined && raw.includes('$')) return undefined
  return parseAmount(raw)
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
 * Symbols that are a cash balance rather than a security.
 *
 * `FCASH` and `FDIC` are Fidelity's uninvested-cash and bank-sweep options —
 * genuinely cash rather than a fund, despite looking exactly like tickers.
 * Keeping them distinct from the fund list above is the whole point of this
 * module.
 *
 * Deliberately separate from the description phrases below. `USD` and `CORE`
 * read as cash in a *description* and are real tickers in a *symbol* column
 * (ProShares Ultra Semiconductors and Core Molding Technologies), so a single
 * list checked against both would misclassify a real holding as a balance.
 */
export const CASH_SYMBOLS: ReadonlySet<string> = new Set(['CASH', 'FCASH', 'FDIC'])

/** Phrases a brokerage uses in a description where the row is a cash balance. */
export const CASH_DESCRIPTIONS: ReadonlySet<string> = new Set([
  'CASH',
  'USD',
  'US DOLLAR',
  'MONEY MARKET',
  'CORE',
  'CORE POSITION',
  'CASH & CASH INVESTMENTS',
  'CASH AND CASH INVESTMENTS',
  'PENDING ACTIVITY',
])

/** Either list, for callers that only want to know "does this read as cash". */
export const CASH_MARKERS: ReadonlySet<string> = new Set([...CASH_SYMBOLS, ...CASH_DESCRIPTIONS])

/**
 * Exchange-traded funds common in US retail brokerage accounts.
 *
 * A recognition aid, not a universe, and the reason one is needed at all: a US
 * ETF ticker is indistinguishable from a common-stock ticker. `IVV` and `IBM`
 * are the same shape, and no naming convention separates them — which is why
 * the instrument registry classifies both as `equity` and says so. That answer
 * is correct for *routing* (both price through the same equity API) and too
 * coarse for an ownership record, where "I hold four index funds" and "I hold
 * four companies" are different portfolios.
 *
 * So the list below covers what a retail account actually holds, and anything
 * outside it falls back to the description evidence and then to `equity`. Being
 * absent from this list never breaks pricing.
 */
export const KNOWN_ETFS: ReadonlySet<string> = new Set([
  // Broad US market
  'SPY',
  'IVV',
  'VOO',
  'SPLG',
  'VTI',
  'ITOT',
  'SCHB',
  'QQQ',
  'QQQM',
  'DIA',
  'IWM',
  'IWB',
  // Style and size
  'VUG',
  'VTV',
  'VO',
  'VB',
  'IJH',
  'IJR',
  'SCHG',
  'SCHD',
  'SPYG',
  'SPYV',
  'VIG',
  'VYM',
  'DGRO',
  // International
  'VEA',
  'VWO',
  'VXUS',
  'IEFA',
  'IEMG',
  'EFA',
  'EEM',
  'IXUS',
  'VEU',
  // Fixed income
  'AGG',
  'BND',
  'BNDX',
  'LQD',
  'HYG',
  'JNK',
  'TLT',
  'IEF',
  'SHY',
  'BIL',
  'SGOV',
  'TIP',
  'VCIT',
  'VCSH',
  'MUB',
  'VTEB',
  // Sector
  'XLK',
  'XLF',
  'XLE',
  'XLV',
  'XLY',
  'XLP',
  'XLI',
  'XLU',
  'XLB',
  'XLRE',
  'XLC',
  'SMH',
  'SOXX',
  'VGT',
  'VHT',
  'VFH',
  'VDE',
  'VNQ',
  'IYR',
  // Commodity and income
  'GLD',
  'IAU',
  'SLV',
  'GLDM',
  'JEPI',
  'JEPQ',
  'SCHP',
])

/**
 * Asset classes a brokerage account cannot hold.
 *
 * The instrument registry describes market *references* as well as securities:
 * `CL` is the WTI Cushing spot assessment, `GC` is the LBMA gold fixing, `VIX`
 * is an index level. None of them is ownable, and none of them appears in a
 * positions export — but their tickers collide with real ones. `CL` is also
 * Colgate-Palmolive, and deferring to the registry for a held position would
 * classify a household-products company as a commodity and route it to FRED.
 *
 * So the accounts layer takes the registry's answer only for classes a person
 * can actually own. This is the one place where the account layer deliberately
 * declines to follow the market-data registry, and the reason is that they are
 * answering different questions about the same string.
 */
const UNOWNABLE: ReadonlySet<AssetClass> = new Set<AssetClass>([
  'index',
  'volatility',
  'commodity',
  'currency',
  'rate',
])

/**
 * Whether a held ticker collides with a market reference of the same name.
 *
 * `CL` is Colgate-Palmolive and also the registry's entry for WTI Cushing spot;
 * `COMP` is Compass Inc and also the Nasdaq Composite. Classification already
 * sets the registry aside for these (see `UNOWNABLE`), but *pricing* would not:
 * `routeFor('CL')` answers "WTI, via FRED", and thirty shares of a
 * household-products company would be marked at the price of a barrel of oil.
 *
 * So a colliding symbol is not sent for pricing at all. The holding keeps the
 * institution's value, labelled as theirs, and the interface says why. That is
 * a worse portfolio than one with a live mark and a much better one than a
 * confidently wrong number — and resolving the ambiguity properly needs
 * reference data this application does not have.
 */
export function collidesWithMarketReference(symbol: string | undefined): boolean {
  if (!symbol) return false
  const registered = definitionFor(symbol)
  return registered !== undefined && UNOWNABLE.has(registered.assetClass)
}

/**
 * What the ticker itself says, with an unownable registry entry set aside.
 *
 * `classify()` consults the registry first, which is right for market data and
 * wrong here for the same reason `UNOWNABLE` exists: asked about `CL`, it
 * answers "WTI crude spot", and the row in front of us is thirty shares of
 * Colgate-Palmolive. `COMP` collides the same way, with Compass Inc.
 *
 * So for those classes the registry's answer is discarded and the naming
 * conventions decide instead. A genuine index pseudo-ticker in a positions
 * export — `SPX`, `VIX` — then reads as a listed security, is asked for by
 * symbol, and comes back unpriced. That is the right failure: it is honest
 * about not knowing, whereas "you hold an index level" is not a thing that can
 * be true of a brokerage account.
 */
function conventionClass(symbol: string): AssetClass | null {
  const registered = definitionFor(symbol)
  if (registered && !UNOWNABLE.has(registered.assetClass)) return registered.assetClass
  if (registered) {
    // Registry set aside: fall through to the conventions, which know nothing
    // about this symbol and will judge it on its shape alone.
    return MUTUAL_FUND_SHAPE.test(symbol)
      ? 'mutual_fund'
      : US_LISTING_SHAPE.test(symbol)
        ? 'equity'
        : null
  }
  return classifyInstrument(symbol)
}

/** Four letters and an X: the US mutual fund convention. */
const MUTUAL_FUND_SHAPE = /^[A-Z]{4}X$/
/** An ordinary US listing, optionally with a class suffix such as BRK.B. */
const US_LISTING_SHAPE = /^[A-Z]{1,5}(\.[A-Z])?$/

/**
 * Description text that identifies a fund as exchange-traded.
 *
 * Deliberately minimal: a whole-word `ETF` or `ETN`, or the phrase spelled out.
 * No US common stock carries either as a standalone word in its security
 * description, whereas looser signals do collide — "TRUST" appears in bank and
 * REIT names, "INDEX" in index-provider names, "FUND" in closed-end funds and
 * in the names of companies that manage them.
 *
 * This reads the description as *supporting evidence about a security already
 * identified by its symbol*. It is not identification: the description never
 * decides which security a row refers to, and never authorises pricing.
 */
export function describesEtf(description: string | undefined): boolean {
  if (!description) return false
  return /\b(ETFS?|ETNS?|EXCHANGE[- ]TRADED)\b/i.test(description)
}

export function isMoneyMarketFund(symbol: string | undefined): boolean {
  return symbol !== undefined && MONEY_MARKET_FUNDS.has(symbol.toUpperCase())
}

export function isKnownEtf(symbol: string | undefined): boolean {
  return symbol !== undefined && KNOWN_ETFS.has(symbol.toUpperCase())
}

export function isCashSymbol(raw: string | undefined): boolean {
  if (!raw) return false
  return CASH_SYMBOLS.has(stripFidelityFootnote(raw.trim()).toUpperCase())
}

export function isCashDescription(raw: string | undefined): boolean {
  if (!raw) return false
  return CASH_DESCRIPTIONS.has(raw.trim().toUpperCase())
}

export function isCashMarker(raw: string | undefined): boolean {
  if (!raw) return false
  return CASH_MARKERS.has(stripFidelityFootnote(raw.trim()).toUpperCase())
}

// -----------------------------------------------------------------------------
// What kind of thing is it?
// -----------------------------------------------------------------------------

export interface Classification {
  holdingClass: HoldingClass
  /** Why, in terms a reader reviewing an import can act on. */
  reason: string
  /** Which rung of the evidence ladder decided it. */
  evidence: ClassificationEvidence
}

/**
 * What decided a classification, strongest first.
 *
 * Recorded rather than inferred so that an import can be audited afterwards:
 * "this is an ETF because we recognised the ticker" and "this is an ETF because
 * the institution's description said so" are different levels of confidence and
 * the difference should survive into the review screen.
 */
export type ClassificationEvidence =
  /** A named list this application maintains: a money-market fund, a known ETF. */
  | 'known_security'
  /** An explicit entry in the instrument registry. */
  | 'registry'
  /** The shape of the ticker — a four-letter-plus-X mutual fund, a US listing. */
  | 'symbol_convention'
  /** Supporting text in the institution's description. Never identification. */
  | 'description'
  /** The institution's own type label. The weakest thing that can decide. */
  | 'provider_hint'
  /** Nothing was strong enough. */
  | 'none'

/**
 * Additional, weak evidence the institution supplied.
 *
 * Kept as a distinct argument rather than merged into the description so that
 * its rank is visible at every call site: this is the bottom of the ladder.
 */
export interface ClassificationHints {
  /** The institution's own type column, verbatim. */
  typeLabel?: string
}

/**
 * The institution's type label, where it means something we can use.
 *
 * Fidelity's `Type` column carries the *account registration* — `Cash`,
 * `Margin` — not the security type, so on a real export nearly every row says
 * `Cash` regardless of what it holds. Mapping that to a cash balance would
 * flatten an entire brokerage account into one number.
 *
 * So registration words map to nothing at all, and the hint can only ever
 * *refine* a holding no stronger evidence could classify. There is deliberately
 * no path by which this function returns `cash`.
 */
function fromTypeLabel(label: string | undefined): HoldingClass | null {
  if (!label) return null
  const normalised = label.trim().toUpperCase()
  if (/^(CASH|MARGIN|SHORT|LONG)$/.test(normalised)) return null
  if (/\bETF\b|EXCHANGE[- ]TRADED/.test(normalised)) return 'etf'
  if (/MONEY\s*MARKET/.test(normalised)) return 'money_market'
  if (/MUTUAL\s*FUND/.test(normalised)) return 'mutual_fund'
  if (/\b(STOCK|EQUITY|COMMON)\b/.test(normalised)) return 'equity'
  return null
}

/**
 * Classify a holding, strongest evidence first.
 *
 * The ladder, in the order the branches below run:
 *
 *  1. A security this application knows by name — a money-market fund.
 *  2. An explicit instrument-registry entry, where the class is ownable.
 *  3. A cash *symbol*: `FCASH`, `FDIC`. Named, not pattern-matched.
 *  4. Ticker convention: four letters and an X is a US mutual fund.
 *  5. A known ETF ticker, or an unambiguous ETF word in the description.
 *  6. A valid US listing with nothing better said about it: an equity.
 *  7. The institution's own type label — the weakest thing that can decide.
 *  8. `unclassified`.
 *
 * Two orderings in that list are load-bearing and were both chosen because
 * getting them wrong is silent:
 *
 * **The symbol outranks the description.** A `FDRXX` position described as
 * `HELD IN MONEY MARKET` is a fund. Reading the description first classifies it
 * as cash, flattening a yield-bearing holding into a balance.
 *
 * **Nothing here can be demoted to cash by a type label.** Fidelity's `Type`
 * column says `Cash` for every row in a cash-registration account, including
 * the equities. An identified security is never cash — see `fromTypeLabel`,
 * which cannot return it.
 *
 * Everything unrecognised lands on `unclassified` — never on `equity`, which is
 * the convenient wrong answer that would let an unknown security be priced
 * against a ticker that happens to exist.
 */
export function classifyHolding(
  identification: Identification,
  description: string,
  hints: ClassificationHints = {},
): Classification {
  const symbolRaw = identification.identifiers.symbol
  const symbol = identification.symbol

  // 1. A money-market fund, by name.
  if (isMoneyMarketFund(symbol)) {
    return {
      holdingClass: 'money_market',
      reason: `${symbol} is a money-market fund: priced at NAV, not cash.`,
      evidence: 'known_security',
    }
  }

  // 2. The instrument registry, for the classes a person can own. An index
  //    level or a spot commodity assessment sharing a ticker with a listed
  //    company is not evidence about what is in the account — see UNOWNABLE.
  const registered = symbol ? definitionFor(symbol) : undefined
  if (registered && !UNOWNABLE.has(registered.assetClass) && registered.assetClass !== 'equity') {
    return {
      holdingClass: registered.assetClass,
      reason: `${symbol} is registered as ${registered.assetClass}.`,
      evidence: 'registry',
    }
  }

  // 3. A cash symbol. After the fund check, so a fund is never demoted here.
  if (isCashSymbol(symbolRaw)) {
    return {
      holdingClass: 'cash',
      reason: `${symbolRaw?.trim()} is a cash balance, not a security.`,
      evidence: 'known_security',
    }
  }

  // 4. Nothing identifiable. A cash description only decides a row that carries
  //    no security at all — `USD` and `CORE` are real tickers as well as cash
  //    words, and a row with one of them in its symbol column is a holding.
  if (!canPrice(identification)) {
    if (isCashDescription(description)) {
      return {
        holdingClass: 'cash',
        reason: 'No security on the row; the description identifies it as cash.',
        evidence: 'description',
      }
    }
    const hinted = fromTypeLabel(hints.typeLabel)
    if (hinted) {
      return {
        holdingClass: hinted,
        reason: `No usable identifier; the institution labelled this "${hints.typeLabel?.trim()}".`,
        evidence: 'provider_hint',
      }
    }
    return {
      holdingClass: 'unclassified',
      reason:
        identification.basis === 'description'
          ? 'Identified only by description, which is not enough to price against.'
          : 'No usable security identifier was supplied.',
      evidence: 'none',
    }
  }

  const assetClass = conventionClass(symbol as string)

  // 5. Ticker convention: a US mutual fund.
  if (assetClass === 'mutual_fund') {
    return {
      holdingClass: 'mutual_fund',
      reason: `${symbol} is a US mutual fund ticker.`,
      evidence: 'symbol_convention',
    }
  }

  // 6. An exchange-traded fund. A US ETF ticker is the same shape as a common
  //    stock's, so this needs either recognition or the institution's own
  //    words — and the words are supporting evidence about a security already
  //    identified by symbol, never identification in their own right.
  if (isKnownEtf(symbol)) {
    return {
      holdingClass: 'etf',
      reason: `${symbol} is an exchange-traded fund.`,
      evidence: 'known_security',
    }
  }
  if (assetClass === 'equity' && describesEtf(description)) {
    return {
      holdingClass: 'etf',
      reason: `The institution describes ${symbol} as an exchange-traded fund.`,
      evidence: 'description',
    }
  }

  // 7. A US listing with nothing better said about it.
  if (assetClass === 'equity') {
    return {
      holdingClass: 'equity',
      reason: `${symbol} is a US-listed security.`,
      evidence: 'symbol_convention',
    }
  }

  // 8. Last: the institution's own label, which can refine but never override.
  const hinted = fromTypeLabel(hints.typeLabel)
  if (hinted) {
    return {
      holdingClass: hinted,
      reason: `${symbol} is unrecognised; the institution labelled it "${hints.typeLabel?.trim()}".`,
      evidence: 'provider_hint',
    }
  }

  return {
    holdingClass: 'unclassified',
    reason: `${symbol} is not a symbol LES Markets recognises.`,
    evidence: 'none',
  }
}

/** Whether a class should be sent to a market-data provider at all. */
export function needsPricing(holdingClass: HoldingClass): boolean {
  return holdingClass !== 'cash' && holdingClass !== 'unclassified'
}
