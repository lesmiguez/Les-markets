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
 * **The column layout is real; the contents are not.** The header matches a
 * confirmed Fidelity Positions export so that the parser and the detector are
 * exercised against the shape they will actually meet. Nothing else was taken
 * from a real file: the accounts, securities, quantities, prices and values
 * were written for this fixture, and every awkward case in it — a footnoted
 * money-market symbol with no quantity, a ticker that collides with a
 * commodity, a security nobody can identify — is here because it is awkward,
 * not because someone owns it.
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

/** The confirmed header, as one line, so fixtures cannot drift from each other. */
const HEADER =
  "Account number,Account name,Symbol,Description,Quantity,Last price,Last price change,Current value,Today's gain/loss dollar,Today's gain/loss percent,Total gain/loss dollar,Total gain/loss percent,Percent of account,Cost basis total,Average cost basis,Type"

/**
 * A well-formed two-account positions export.
 *
 * Every row is here to exercise something:
 *
 * - `IVV ` — an ETF, with a trailing space in the symbol cell, and `Type=Cash`
 *   on a row that is emphatically not cash.
 * - `QQQM` — an ETF recognised by ticker rather than by description.
 * - `FXAIX` — a mutual fund by ticker convention.
 * - `FDRXX**` — the core money-market position exactly as a real export writes
 *   it: footnote asterisks, **blank quantity**, blank price, a value, and
 *   `Type=Cash`. It must come out as a money-market *fund*.
 * - `CL` — Colgate-Palmolive, whose ticker collides with the instrument
 *   registry's entry for WTI crude. A household-products company is not a
 *   commodity. Also carries a parenthesised negative and a negative percent.
 * - `NVDA`, `FZROX` — an ordinary equity and fund in a second, differently
 *   taxed account.
 * - `FCASH` — genuine cash that looks exactly like a ticker.
 * - A row with no symbol at all, which cannot be identified and must not be
 *   guessed at.
 */
export const MOCK_FIDELITY_POSITIONS = `Portfolio Positions as of September 11, 2026

${HEADER}
X00000001,Individual - TOD,IVV ,ISHARES CORE S&P 500 ETF,40.000,$611.42,($1.04),"$24,456.80 ",($41.60),-0.17%,"$4,256.80",21.07%,42.15%,"$20,200.00",$505.00,Cash
X00000001,Individual - TOD,QQQM,INVESCO NASDAQ 100 ETF,25.000,$224.18,$1.86,"$5,604.50",$46.50,0.84%,$904.50,19.24%,9.66%,"$4,700.00",$188.00,Cash
X00000001,Individual - TOD,FXAIX,FIDELITY 500 INDEX FUND,40.125,$266.59,$0.00,"$10,697.93",$0.00,0.00%,"$1,797.93",20.20%,18.43%,"$8,900.00",$221.81,Cash
X00000001,Individual - TOD,FDRXX**,HELD IN MONEY MARKET,,,,"$14,114.07 ",,,,,24.32%,,,Cash
X00000001,Individual - TOD,CL,COLGATE PALMOLIVE CO,30.000,$121.40,($7.48),"$3,642.00",($224.40),-5.81%,($282.28),-7.19%,6.28%,"$3,924.28",$130.81,Cash
X00000002,ROTH IRA,NVDA,NVIDIA CORPORATION,60.000,$182.11,$2.05,"$10,926.60",$123.00,1.14%,"$6,826.60",166.50%,55.31%,"$4,100.00",$68.33,Cash
X00000002,ROTH IRA,FZROX,FIDELITY ZERO TOTAL MARKET INDEX,300.500,$26.71,$0.05,"$8,026.36",$15.03,0.19%,"$1,426.36",21.61%,40.63%,"$6,600.00",$21.96,Cash
X00000002,ROTH IRA,FCASH,CASH,,,,$806.41,,,,,4.08%,,,Cash
X00000002,ROTH IRA,,PRIVATE PLACEMENT NOTE SERIES B,15.000,,,"$7,500.00",,,,,0.00%,"$7,500.00",$500.00,Cash

"The data and information in this spreadsheet is provided for informational purposes only."
"Brokerage services provided by a synthetic institution that does not exist."
`

/**
 * The single-account variant of the same export.
 *
 * A real Fidelity account carries both shapes: one download covering every
 * account and one scoped to a single account. They share a header, which is why
 * there is one profile rather than two, and account grouping comes from the
 * account columns rather than from the filename. This fixture exists so that
 * claim is tested rather than asserted.
 *
 * It also has no preamble, so the header is the first line of the file.
 */
export const MOCK_FIDELITY_SINGLE_ACCOUNT = `${HEADER}
X00000002,ROTH IRA,NVDA,NVIDIA CORPORATION,60.000,$182.11,$2.05,"$10,926.60",$123.00,1.14%,"$6,826.60",166.50%,57.63%,"$4,100.00",$68.33,Cash
X00000002,ROTH IRA,FZROX,FIDELITY ZERO TOTAL MARKET INDEX,300.500,$26.71,$0.05,"$8,026.36",$15.03,0.19%,"$1,426.36",21.61%,42.37%,"$6,600.00",$21.96,Cash
`

/**
 * The same export with the problems the importer has to survive.
 *
 * Each row here is a separate failure mode, and the point of the fixture is
 * that none of them may be silently dropped: every one has to appear in the
 * outcomes with a reason.
 */
export const MOCK_FIDELITY_PROBLEMS = `Portfolio Positions as of September 11, 2026

${HEADER}
X00000001,Individual - TOD,AAPL,APPLE INC,100.000,$254.30,$1.10,"$25,430.00",$110.00,0.43%,"$7,230.00",39.73%,30.00%,"$18,200.00",$182.00,Cash
X00000001,Individual - TOD,MSFT,MICROSOFT CORP,not-a-number,$430.00,$2.00,"$43,000.00",$200.00,0.47%,"$12,000.00",38.71%,50.00%,"$31,000.00",$310.00,Cash
X00000001,Individual - TOD,TSLA,TESLA INC,-40.000,$250.00,($3.00),"($10,000.00)",$120.00,1.20%,,,-11.00%,,,Margin
,Individual - TOD,GOOGL,ALPHABET INC CLASS A,10.000,$205.00,$0.50,"$2,050.00",$5.00,0.24%,$250.00,13.89%,2.40%,"$1,800.00",$180.00,Cash
X00000001,Individual - TOD,Pending,Pending Activity,,,,$500.00,,,,,0.58%,,,Cash
X00000001,Individual - TOD,,Account Total,,,,"$61,480.00",,,,,100.00%,,,Cash

"Disclosure text."
`

/**
 * A file with the confirmed columns renamed.
 *
 * Fidelity can change its export in any release. When that happens the file
 * must be refused as an unsupported *variant* rather than as an unrecognised
 * file, because the two send a reader looking in completely different places.
 */
export const MOCK_FIDELITY_RENAMED_COLUMNS = `Account number,Account name,Symbol,Description,Units held,Last price,Last price change,Current value,Cost basis total,Average cost basis,Type
X00000001,Individual - TOD,AAPL,APPLE INC,100.000,$254.30,$1.10,"$25,430.00","$18,200.00",$182.00,Cash
`

/** A file that is not a positions export at all. */
export const MOCK_WRONG_FORMAT = `Date,Description,Amount,Balance
09/11/2026,DIRECT DEPOSIT,2500.00,8210.44
09/10/2026,CARD PURCHASE,-42.18,5710.44
`

/**
 * What the two-account fixture should normalise to.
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
    { symbol: 'IVV', holdingClass: 'etf', quantity: 40 },
    { symbol: 'QQQM', holdingClass: 'etf', quantity: 25 },
    { symbol: 'FXAIX', holdingClass: 'mutual_fund', quantity: 40.125 },
    { symbol: 'FDRXX', holdingClass: 'money_market', quantity: undefined },
    { symbol: 'CL', holdingClass: 'equity', quantity: 30 },
    { symbol: 'NVDA', holdingClass: 'equity', quantity: 60 },
    { symbol: 'FZROX', holdingClass: 'mutual_fund', quantity: 300.5 },
    { symbol: undefined, holdingClass: 'cash', quantity: undefined },
    { symbol: undefined, holdingClass: 'unclassified', quantity: 15 },
  ],
} as const
