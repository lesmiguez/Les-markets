/**
 * Synthetic account data.
 *
 * **MOCK ACCOUNT DATA. Every figure here is invented.** No real portfolio, no
 * real account number, no real balance. The account numbers below are
 * deliberately implausible (`X` prefixes, sequential digits) so that a fixture
 * leaking into a screenshot is recognisable as fake at a glance, and every
 * source built from this file carries `isSynthetic: true` — which the interface
 * is required to surface and which no code path may override.
 *
 * The fixture exists for two reasons: to let the architecture and its tests
 * proceed without anyone's real export, and to cover the cases that matter and
 * are awkward to produce on demand — a money-market core position, literal
 * cash, a security nobody can identify, a subtotal row, a malformed number.
 *
 * It is written as *text in the export's own shape* rather than as pre-built
 * objects, so the parser and the detector are exercised by the same fixture
 * that exercises the normaliser. A fixture that skipped the parser would test
 * everything except the part most likely to be wrong.
 */

import type { AccountSource } from './types.ts'

/** The source every fixture-derived snapshot carries. */
export const MOCK_SOURCE: AccountSource = {
  kind: 'mock',
  adapterId: 'mock-fixture',
  label: 'MOCK ACCOUNT DATA — synthetic, not a real connection',
  isSynthetic: true,
}

/**
 * A well-formed two-account positions export.
 *
 * Account 1 — taxable brokerage: a stock, an ETF, an index fund, the
 * money-market core position, and literal cash.
 * Account 2 — Roth IRA: a stock, a zero-fee index fund, and one security that
 * cannot be identified.
 *
 * Includes the preamble and disclosure trailer a real export carries, because
 * stripping those is the parser's job and a fixture without them would not
 * test it.
 */
export const MOCK_FIDELITY_POSITIONS = `Portfolio Positions as of September 11, 2026

Account Number,Account Name,Symbol,Description,Quantity,Last Price,Current Value,Cost Basis Total,Type
X00000001,Individual - TOD,AAPL,APPLE INC,100.000,$254.30,$25430.00,$18200.00,Cash
X00000001,Individual - TOD,SPY,SPDR S&P 500 ETF TRUST,25.000,$611.42,$15285.50,$12100.00,Cash
X00000001,Individual - TOD,FXAIX,FIDELITY 500 INDEX FUND,40.125,$266.59,$10697.93,$8900.00,Cash
X00000001,Individual - TOD,SPAXX**,FIDELITY GOVERNMENT MONEY MARKET,3250.480,$1.00,$3250.48,$3250.48,Cash
X00000001,Individual - TOD,FCASH,CASH,,,$1204.19,,Cash
X00000002,ROTH IRA,NVDA,NVIDIA CORPORATION,60.000,$182.11,$10926.60,$4100.00,Cash
X00000002,ROTH IRA,FZROX,FIDELITY ZERO TOTAL MARKET INDEX,300.500,$26.71,$8026.36,$6600.00,Cash
X00000002,ROTH IRA,,PRIVATE PLACEMENT NOTE SERIES B,15.000,,$7500.00,$7500.00,Cash

"The data and information in this spreadsheet is provided for informational purposes only."
"Brokerage services provided by a synthetic institution that does not exist."
`

/**
 * The same export with the problems §15 asks the importer to survive.
 *
 * Each row here is a separate failure mode, and the point of the fixture is
 * that none of them may be silently dropped: every one has to appear in the
 * outcomes with a reason.
 */
export const MOCK_FIDELITY_PROBLEMS = `Portfolio Positions as of September 11, 2026

Account Number,Account Name,Symbol,Description,Quantity,Last Price,Current Value,Cost Basis Total,Type
X00000001,Individual - TOD,AAPL,APPLE INC,100.000,$254.30,$25430.00,$18200.00,Cash
X00000001,Individual - TOD,MSFT,MICROSOFT CORP,not-a-number,$430.00,$43000.00,$31000.00,Cash
X00000001,Individual - TOD,TSLA,TESLA INC,-40.000,$250.00,($10000.00),,Cash
,Individual - TOD,GOOGL,ALPHABET INC CLASS A,10.000,$205.00,$2050.00,$1800.00,Cash
X00000001,Individual - TOD,Pending,Pending Activity,,,$500.00,,Cash
X00000001,Individual - TOD,,Account Total,,,$61480.00,,Cash

"Disclosure text."
`

/** A file that is not a positions export at all. */
export const MOCK_WRONG_FORMAT = `Date,Description,Amount,Balance
09/11/2026,DIRECT DEPOSIT,2500.00,8210.44
09/10/2026,CARD PURCHASE,-42.18,5710.44
`

/**
 * Representative holdings as objects, for tests that do not need the parser.
 *
 * Mirrors the CSV above so a test can use whichever is more direct without the
 * two drifting apart — a mismatch between them is caught by a test that parses
 * the CSV and compares.
 */
export const MOCK_EXPECTED = {
  accounts: [
    { maskedNumber: '····0001', name: 'Individual - TOD', type: 'brokerage', tax: 'taxable' },
    { maskedNumber: '····0002', name: 'ROTH IRA', type: 'roth_ira', tax: 'tax_free' },
  ],
  holdings: [
    { symbol: 'AAPL', holdingClass: 'equity', quantity: 100 },
    { symbol: 'SPY', holdingClass: 'equity', quantity: 25 },
    { symbol: 'FXAIX', holdingClass: 'mutual_fund', quantity: 40.125 },
    { symbol: 'SPAXX', holdingClass: 'money_market', quantity: 3250.48 },
    { symbol: undefined, holdingClass: 'cash', quantity: 0 },
    { symbol: 'NVDA', holdingClass: 'equity', quantity: 60 },
    { symbol: 'FZROX', holdingClass: 'mutual_fund', quantity: 300.5 },
    { symbol: undefined, holdingClass: 'unclassified', quantity: 15 },
  ],
} as const
