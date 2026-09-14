/**
 * The account-ownership layer.
 *
 * Two questions run through every test here, and they are different questions:
 * **what do I own**, which this layer answers, and **what is it worth**, which
 * it must not. A holding carries the institution's value for reconciliation and
 * never as a price, and the tests that matter most are the ones checking that
 * the wall between those two holds.
 *
 * The other recurring theme is refusal. A row that cannot be understood is
 * reported, not dropped; a security that cannot be identified is held, not
 * priced; a file that does not match a known format is rejected with its
 * headers rather than parsed hopefully. Every one of those has a test, because
 * every one of them is a place where being helpful would mean being wrong.
 *
 * All fixtures are synthetic. No real account data appears anywhere in this
 * repository.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { parseDelimited, splitLine, detectDelimiter } from '../src/accounts/csv.ts'
import {
  detectFormat,
  normaliseHeader,
  varianceFrom,
  FIDELITY_POSITIONS,
  FIDELITY_POSITIONS_HEADER,
  PROFILES,
} from '../src/accounts/formats.ts'
import {
  canPrice,
  classifyHolding,
  cleanCusip,
  cleanSymbol,
  identify,
  describesEtf,
  collidesWithMarketReference,
  isCashMarker,
  isKnownEtf,
  isMoneyMarketFund,
  needsPricing,
  parseAcquiredDate,
  parseAmount,
  parseMoney,
  parsePercent,
  stripFidelityFootnote,
} from '../src/accounts/classify.ts'
import {
  FileImportSource,
  ImportFormatError,
  digestOf,
  inferAccountType,
  observedDateFromFilename,
} from '../src/accounts/importSource.ts'
import { reconcileHolding, reconcilePortfolio } from '../src/accounts/reconcile.ts'
import {
  MOCK_FIDELITY_POSITIONS,
  MOCK_FIDELITY_PROBLEMS,
  MOCK_FIDELITY_RENAMED_COLUMNS,
  MOCK_FIDELITY_SINGLE_ACCOUNT,
  MOCK_SOURCE,
  MOCK_WRONG_FORMAT,
} from '../src/accounts/fixtures.ts'
import {
  allocationBucket,
  buildAccountPositions,
  fundShare,
  pricingSymbols,
  summariseAccountBook,
  CLASS_SLICE,
  FUND_SLICE,
} from '../src/calc/accountPositions.ts'
import { ownershipLabel, ownershipDetail } from '../src/components/ownership.ts'
import { maskAccountNumber, accountIdFor } from '../src/accounts/types.ts'
import type { AccountSnapshot, NormalizedHolding } from '../src/accounts/types.ts'
import type { Lot, Quote } from '../src/domain/types.ts'
import {
  acceptSnapshot,
  applyRemoval,
  planRemoval,
  type RemovalTarget,
} from '../src/persistence/accounts.ts'
import {
  defaultState,
  emptyAccounts,
  migrate,
  SCHEMA_VERSION,
  SNAPSHOT_HISTORY,
  type AccountsState,
} from '../src/persistence/schema.ts'
import { AppStore } from '../src/persistence/store.ts'
import { MemoryAdapter } from '../src/persistence/adapter.ts'
import { renderAccountImports } from '../tools/accountImports.ts'

const IMPORTED_AT = '2026-09-14T13:45:00Z'

const preview = (
  text = MOCK_FIDELITY_POSITIONS,
  filename = 'Portfolio_Positions_Sep-11-2026.csv',
) => new FileImportSource().prepare({ text, filename, now: IMPORTED_AT })

// -----------------------------------------------------------------------------

describe('reading a delimited export', () => {
  test('a quoted field may contain the delimiter', () => {
    // Fund names contain commas constantly. A naive split mangles every one.
    assert.deepEqual(splitLine('A,"FIDELITY 500 INDEX FUND, CLASS K",3'), [
      'A',
      'FIDELITY 500 INDEX FUND, CLASS K',
      '3',
    ])
  })

  test('a doubled quote inside a quoted field is one literal quote', () => {
    assert.deepEqual(splitLine('A,"say ""hi""",3'), ['A', 'say "hi"', '3'])
  })

  test('empty cells are preserved, not collapsed', () => {
    // A missing quantity is information. Collapsing it shifts every later
    // column by one and silently maps values to the wrong fields.
    assert.deepEqual(splitLine('A,,,"D"'), ['A', '', '', 'D'])
  })

  test('the delimiter is detected rather than assumed', () => {
    assert.equal(detectDelimiter('a,b,c,d'), ',')
    assert.equal(detectDelimiter('a\tb\tc\td'), '\t')
  })

  test('the preamble and the disclosure trailer are separated from the data', () => {
    const parsed = parseDelimited(MOCK_FIDELITY_POSITIONS)
    assert.ok(parsed.table)
    assert.equal(parsed.table.headers[0], 'Account number')
    assert.equal(parsed.table.rows.length, 9, 'nine holdings, no title line, no disclosures')
    assert.ok(parsed.preamble.some((l) => l.includes('Portfolio Positions as of')))
    assert.ok(parsed.trailer.some((l) => l.includes('informational purposes')))
  })

  test('a byte-order mark does not glue itself to the first header', () => {
    const parsed = parseDelimited(`﻿Account number,Symbol,Quantity\nX1,AAPL,10\n`)
    assert.equal(parsed.table?.headers[0], 'Account number')
  })

  test('an empty file is reported, not thrown', () => {
    const parsed = parseDelimited('   \n\n')
    assert.equal(parsed.table, null)
    assert.match(parsed.problem ?? '', /empty/i)
  })
})

describe('format detection refuses rather than guesses', () => {
  test('the Fidelity positions profile matches its own export', () => {
    const parsed = parseDelimited(MOCK_FIDELITY_POSITIONS)
    const detection = detectFormat(parsed.table!, PROFILES)
    assert.equal(detection.matched, true)
    if (!detection.matched) return
    assert.equal(detection.map.profile.id, 'fidelity-positions-csv')
    assert.equal(detection.map.columns.get('quantity'), 'Quantity')
    assert.equal(detection.map.columns.get('accountNumber'), 'Account number')
  })

  test('the confirmed header is detected exactly, in every column', () => {
    // The header of a real export. Every field the normaliser needs must bind
    // to the column that actually holds it — a mapping that is off by one
    // produces a portfolio that is confidently wrong rather than an error.
    const parsed = parseDelimited(
      `${FIDELITY_POSITIONS_HEADER.join(',')}\nX1,IRA,AAPL,APPLE INC,1,$1.00,$0.00,$1.00,$0,0%,$0,0%,1%,$1,$1,Cash\n`,
    )
    const detection = detectFormat(parsed.table!, PROFILES)
    assert.equal(detection.matched, true)
    if (!detection.matched) return

    const { columns } = detection.map
    assert.equal(columns.get('accountNumber'), 'Account number')
    assert.equal(columns.get('accountName'), 'Account name')
    assert.equal(columns.get('quantity'), 'Quantity')
    assert.equal(columns.get('lastPrice'), 'Last price')
    // The one that is easy to get wrong: `Last price` and `Last price change`
    // are adjacent, similarly named, and mean different things.
    assert.equal(columns.get('lastPriceChange'), 'Last price change')
    assert.equal(columns.get('currentValue'), 'Current value')
    assert.equal(columns.get('dayGain'), "Today's gain/loss dollar")
    assert.equal(columns.get('dayGainPct'), "Today's gain/loss percent")
    assert.equal(columns.get('totalGain'), 'Total gain/loss dollar')
    assert.equal(columns.get('totalGainPct'), 'Total gain/loss percent')
    assert.equal(columns.get('accountWeight'), 'Percent of account')
    assert.equal(columns.get('costBasis'), 'Cost basis total')
    assert.equal(columns.get('costBasisPerShare'), 'Average cost basis')
    assert.equal(columns.get('type'), 'Type')
    assert.deepEqual(detection.map.variance, { missing: [], unexpected: [] })
  })

  test('the profile is confirmed against a real export, and says so in the data', () => {
    // "We think this is the format" and "we have seen the format" are different
    // claims, and only one of them should let an import proceed quietly.
    assert.equal(FIDELITY_POSITIONS.confidence, 'confirmed')
    assert.deepEqual(FIDELITY_POSITIONS.signature, FIDELITY_POSITIONS_HEADER.map(normaliseHeader))
  })

  test('header matching tolerates only what carries no meaning', () => {
    assert.equal(normaliseHeader('  Account   Number  '), 'account number')
    assert.equal(normaliseHeader('ACCOUNT NUMBER'), 'account number')
    // Some exporters substitute a curly apostrophe in `Today's`.
    assert.equal(normaliseHeader('Today\u2019s gain/loss dollar'), "today's gain/loss dollar")
    // A renamed column is a different column.
    assert.notEqual(normaliseHeader('Account num'), 'account number')
  })

  test('a CRLF export with a byte-order mark still detects', () => {
    const text = `\ufeff${FIDELITY_POSITIONS_HEADER.join(',')}\r\nX1,IRA,AAPL,APPLE INC,1,$1.00,$0.00,$1.00,$0,0%,$0,0%,1%,$1,$1,Cash\r\n`
    const detection = detectFormat(parseDelimited(text).table!, PROFILES)
    assert.equal(detection.matched, true)
  })

  test('a file missing a required column is not a partial match', () => {
    // A positions export with no quantity column is not "nearly right" — it is
    // a different file, and importing it would create holdings with no shares.
    const parsed = parseDelimited('Account number,Symbol,Current value\nX1,AAPL,$100\n')
    const detection = detectFormat(parsed.table!, PROFILES)
    assert.equal(detection.matched, false)
    if (detection.matched) return
    assert.ok(detection.failure.attempts.some((a) => a.missingRequired.includes('quantity')))
  })

  test('a renamed Fidelity column is an unsupported variant, not an unknown file', () => {
    // The two send a reader looking in completely different places.
    const parsed = parseDelimited(MOCK_FIDELITY_RENAMED_COLUMNS)
    const detection = detectFormat(parsed.table!, PROFILES)
    assert.equal(detection.matched, false)
    if (detection.matched) return
    assert.match(detection.failure.message, /Unsupported Fidelity/)
    assert.match(detection.failure.message, /Missing: /)
    assert.match(detection.failure.message, /Nothing was imported/)
  })

  test('a refusal reports column names and no cell of the file', () => {
    const parsed = parseDelimited(MOCK_FIDELITY_RENAMED_COLUMNS)
    const detection = detectFormat(parsed.table!, PROFILES)
    assert.equal(detection.matched, false)
    if (detection.matched) return
    assert.doesNotMatch(detection.failure.message, /X0000000\d/)
    assert.doesNotMatch(detection.failure.message, /APPLE INC/)
  })

  test('an extra column is reported as a variance rather than assumed compatible', () => {
    const text = `${FIDELITY_POSITIONS_HEADER.join(',')},Accrued interest\nX1,IRA,AAPL,APPLE INC,1,$1.00,$0.00,$1.00,$0,0%,$0,0%,1%,$1,$1,Cash,$0\n`
    const detection = detectFormat(parseDelimited(text).table!, PROFILES)
    assert.equal(detection.matched, true)
    if (!detection.matched) return
    assert.deepEqual(detection.map.variance.unexpected, ['accrued interest'])
    assert.deepEqual(detection.map.variance.missing, [])
  })

  test('one column cannot supply two fields', () => {
    // A file carrying both `Cost basis total` and `Cost basis` must not bind the
    // same header twice, or one field silently reads another\u2019s numbers.
    const headers = [...FIDELITY_POSITIONS_HEADER]
    const variance = varianceFrom(headers, FIDELITY_POSITIONS)
    assert.deepEqual(variance, { missing: [], unexpected: [] })

    const detection = detectFormat(
      parseDelimited(
        `${headers.join(',')}\nX1,IRA,AAPL,APPLE INC,1,$1,$0,$1,$0,0%,$0,0%,1%,$1,$1,Cash\n`,
      ).table!,
      PROFILES,
    )
    assert.equal(detection.matched, true)
    if (!detection.matched) return
    const used = [...detection.map.columns.values()]
    assert.equal(new Set(used).size, used.length, 'every field bound a distinct column')
  })

  test('an unrecognised file is refused with the headers it actually had', () => {
    // So the owner can see the mismatch rather than being told "unsupported".
    const parsed = parseDelimited(MOCK_WRONG_FORMAT)
    const detection = detectFormat(parsed.table!, PROFILES)
    assert.equal(detection.matched, false)
    if (detection.matched) return
    assert.match(detection.failure.message, /Date, Description, Amount, Balance/)
    assert.match(detection.failure.message, /ACCOUNT_IMPORTS/)
  })

  test('the import surfaces that refusal as a typed error carrying the headers', () => {
    assert.throws(
      () => preview(MOCK_WRONG_FORMAT, 'transactions.csv'),
      (err: unknown) => {
        assert.ok(err instanceof ImportFormatError)
        assert.deepEqual([...err.headers], ['Date', 'Description', 'Amount', 'Balance'])
        return true
      },
    )
  })

  test('every profile field explains itself, because the docs are generated from them', () => {
    for (const field of FIDELITY_POSITIONS.fields) {
      assert.ok(field.description.length > 20, field.field)
      assert.ok(field.aliases.length > 0, field.field)
      assert.ok(
        field.aliases.every((a) => a === a.toLowerCase()),
        `${field.field} has a non-lowercase alias; matching is case-folded`,
      )
    }
  })
})

describe('cleaning what the source gave us', () => {
  test('a Fidelity footnote asterisk is stripped from a symbol', () => {
    // A real export writes the core position as `FDRXX**`. The asterisk is a
    // typographic reference to text at the foot of the statement.
    assert.equal(stripFidelityFootnote('FDRXX**'), 'FDRXX')
    assert.equal(stripFidelityFootnote('SPAXX** '), 'SPAXX')
    assert.equal(cleanSymbol('FDRXX**'), 'FDRXX')
    assert.equal(cleanSymbol('SPAXX**'), 'SPAXX')
    assert.equal(cleanSymbol(' aapl '), 'AAPL')
    assert.equal(cleanSymbol('IVV '), 'IVV')
  })

  test('stripping removes only trailing asterisks, never other punctuation', () => {
    // A rule that stripped punctuation generally would turn BRK.B into BRKB —
    // a different security, or none at all.
    assert.equal(cleanSymbol('BRK.B'), 'BRK.B')
    assert.equal(stripFidelityFootnote('BRK.B'), 'BRK.B')
    assert.equal(stripFidelityFootnote('*AAPL'), '*AAPL')
  })

  test('a placeholder is not a symbol', () => {
    for (const placeholder of ['', '--', 'N/A', 'Pending', '   ']) {
      assert.equal(cleanSymbol(placeholder), undefined, placeholder)
    }
  })

  test('a description is not accepted as a symbol', () => {
    assert.equal(cleanSymbol('PRIVATE PLACEMENT NOTE SERIES B'), undefined)
  })

  test('a CUSIP is nine alphanumerics or it is not a CUSIP', () => {
    assert.equal(cleanCusip('037833100'), '037833100')
    assert.equal(cleanCusip('0378331'), undefined)
    assert.equal(cleanCusip('not-a-cusip'), undefined)
  })

  test('money is parsed the way the real export writes it', () => {
    assert.equal(parseAmount('$266.59'), 266.59)
    assert.equal(parseMoney('$25,430.00'), 25430)
    // Quoted, with a thousands separator and a trailing space, as exported.
    assert.equal(parseMoney('$14,114.07 '), 14114.07)
    assert.equal(parseMoney('3250.480'), 3250.48)
  })

  test('accounting parentheses are a negative sign', () => {
    // Reading ($282.28) as 282.28 flips the sign on a loss and turns a bad day
    // into a good one.
    assert.equal(parseMoney('($17.85)'), -17.85)
    assert.equal(parseMoney('($282.28)'), -282.28)
    assert.equal(parseMoney('($10,000.00)'), -10000)
  })

  test('percentages are percentage points, matching the rest of the codebase', () => {
    // 0.87% is 0.87, not 0.0087. Mixing the two shows a 5.81% loss as 581%.
    assert.equal(parsePercent('0.87%'), 0.87)
    assert.equal(parsePercent('-5.81%'), -5.81)
    assert.equal(parsePercent('(5.81%)'), -5.81)
    assert.equal(parsePercent('166.50%'), 166.5)
    assert.equal(parsePercent('0.00%'), 0)
  })

  test('a money parser refuses a percent and a percent parser refuses money', () => {
    // A `%` in a money column means the columns are misaligned, and reading
    // 0.87% as $0.87 would hide that behind a plausible number.
    assert.equal(parseMoney('0.87%'), undefined)
    assert.equal(parsePercent('$14,114.07'), undefined)
  })

  test('every form of "no value" is undefined, never zero', () => {
    // A zero cost basis is a claim — it means the position was free — and
    // inventing one distorts every gain calculation downstream.
    for (const absent of ['', '  ', '--', 'n/a', 'N/A', '—']) {
      assert.equal(parseAmount(absent), undefined, JSON.stringify(absent))
      assert.equal(parseMoney(absent), undefined, JSON.stringify(absent))
      assert.equal(parsePercent(absent), undefined, JSON.stringify(absent))
    }
    assert.equal(parseAmount('not-a-number'), undefined)
    assert.equal(parseAmount('1.2.3'), undefined)
  })

  test('US and ISO dates are accepted; ambiguous ones are not', () => {
    assert.equal(parseAcquiredDate('09/11/2026'), '2026-09-11')
    assert.equal(parseAcquiredDate('2026-09-11'), '2026-09-11')
    // A two-digit year needs a century window, and any window is a guess.
    assert.equal(parseAcquiredDate('09/11/26'), undefined)
    assert.equal(parseAcquiredDate('02/31/2026'), undefined, '31 February is not a date')
  })
})

describe('identifier priority', () => {
  test('a provider security id outranks everything', () => {
    const id = identify({ providerSecurityId: 'SEC-1', cusip: '037833100', symbol: 'AAPL' })
    assert.equal(id.basis, 'provider_id')
    // The symbol still travels, because the rest of the application routes on
    // it — the basis records how much to trust it, not whether to keep it.
    assert.equal(id.symbol, 'AAPL')
  })

  test('a CUSIP outranks a symbol', () => {
    assert.equal(identify({ cusip: '037833100', symbol: 'AAPL' }).basis, 'cusip')
  })

  test('a symbol is used when it is the strongest thing available', () => {
    const id = identify({ symbol: 'AAPL', description: 'APPLE INC' })
    assert.equal(id.basis, 'symbol')
    assert.equal(id.symbol, 'AAPL')
  })

  test('a description alone never authorises pricing', () => {
    // The rule this whole module exists for. A name match is a guess, and a
    // guess that prices a position is the failure mode being prevented.
    const id = identify({ description: 'PRIVATE PLACEMENT NOTE SERIES B' })
    assert.equal(id.basis, 'description')
    assert.equal(id.symbol, undefined)
    assert.equal(canPrice(id), false)
  })

  test('nothing identifiable is `none`, and cannot be priced', () => {
    const id = identify({})
    assert.equal(id.basis, 'none')
    assert.equal(canPrice(id), false)
  })

  test('a CUSIP with no symbol is identified but still unpriceable', () => {
    // LES Markets has no CUSIP-to-symbol reference data, and pretending
    // otherwise would mean inventing a mapping.
    const id = identify({ cusip: '037833100' })
    assert.equal(id.basis, 'cusip')
    assert.equal(canPrice(id), false)
  })
})

describe('the core position is not assumed to be cash', () => {
  test('SPAXX is a money-market fund, not cash', () => {
    // The single most mislabelled instrument in personal finance software. It
    // sits at $1.00, pays a yield, and is a fund with a NAV.
    assert.equal(isMoneyMarketFund('SPAXX'), true)
    const { holdingClass } = classifyHolding(
      identify({ symbol: 'SPAXX**' }),
      'FIDELITY GOVERNMENT MONEY MARKET',
    )
    assert.equal(holdingClass, 'money_market')
  })

  test('other common core funds are recognised too', () => {
    for (const symbol of ['FDRXX', 'FZFXX', 'SPRXX', 'VMFXX', 'SWVXX']) {
      assert.equal(isMoneyMarketFund(symbol), true, symbol)
    }
  })

  test('FCASH and FDIC look like tickers and are cash', () => {
    // Checked before the ticker conventions for exactly this reason.
    assert.equal(isCashMarker('FCASH'), true)
    assert.equal(isCashMarker('FDIC'), true)
    assert.equal(classifyHolding(identify({ symbol: 'FCASH' }), 'CASH').holdingClass, 'cash')
  })

  test('FDRXX** with a blank quantity and Type=Cash is a fund, not cash', () => {
    // The exact row a real export produces for the core position: footnoted
    // symbol, no quantity, no price, a value, and `Type` saying `Cash`.
    // Flattening it into a balance hides a yield-bearing holding.
    const result = classifyHolding(identify({ symbol: 'FDRXX**' }), 'HELD IN MONEY MARKET', {
      typeLabel: 'Cash',
    })
    assert.equal(result.holdingClass, 'money_market')
    assert.equal(result.evidence, 'known_security')
    assert.notEqual(result.holdingClass, 'cash')
  })

  test('the symbol outranks the description on a money-market row', () => {
    // Reading the description first classifies SPAXX as cash.
    const result = classifyHolding(identify({ symbol: 'SPAXX**' }), 'MONEY MARKET')
    assert.equal(result.holdingClass, 'money_market')
  })

  test('a cash word in a description never overrules an identified security', () => {
    // `USD` and `CORE` are real tickers as well as cash words.
    assert.equal(
      classifyHolding(identify({ symbol: 'USD' }), 'PROSHARES ULTRA').holdingClass,
      'equity',
    )
    assert.equal(
      classifyHolding(identify({ symbol: 'CORE' }), 'CORE MOLDING').holdingClass,
      'equity',
    )
  })

  test('FDRXX survives the whole pipeline as a fund, unpriced and un-invented', () => {
    // One end-to-end assertion of the rule, because it is spread across four
    // modules and each of them could break it alone.
    const holding = preview().snapshot.holdings.find((h) => h.symbol === 'FDRXX')
    assert.ok(holding)
    assert.equal(holding.holdingClass, 'money_market')
    assert.notEqual(holding.holdingClass, 'cash')
    assert.equal(holding.quantity, undefined, 'no quantity was invented')
    assert.equal(holding.reported.price, undefined, 'no $1.00 NAV was assumed')
    assert.equal(holding.reported.value, 14114.07)

    // It does not become a cash balance on the account either.
    const balances = preview().snapshot.balances
    const inThatAccount = balances.find((b) => b.accountId === holding.accountId)
    assert.notEqual(inThatAccount?.reportedCash, 14114.07)

    // Priced with no mark available: the institution's figure, labelled.
    const positions = buildAccountPositions({
      holdings: [holding],
      accounts: new Map([[holding.accountId, { name: 'Individual', maskedNumber: '····0001' }]]),
      quotes: new Map(),
    })
    assert.equal(positions[0]?.valueBasis, 'reported')
    assert.equal(positions[0]?.value, 14114.07)
    assert.equal(positions[0]?.quantity, undefined)
    assert.equal(positions[0]?.dayChange, undefined, 'no day change from a mark we never struck')

    // And it is still routed for pricing, so a NAV provider that covers it wins.
    assert.ok(pricingSymbols([holding]).includes('FDRXX'))
  })

  test('a money-market fund is priced; cash is not', () => {
    assert.equal(needsPricing('money_market'), true)
    assert.equal(needsPricing('cash'), false)
    assert.equal(needsPricing('unclassified'), false)
  })

  test('not every $1 position is cash', () => {
    // The rule stated negatively, because it is the mistake being guarded.
    const spaxx = classifyHolding(identify({ symbol: 'SPAXX' }), 'MONEY MARKET')
    assert.notEqual(spaxx.holdingClass, 'cash')
  })
})

describe('classification never falls back to equity', () => {
  test('stocks, ETFs and funds classify as themselves', () => {
    assert.equal(classifyHolding(identify({ symbol: 'AAPL' }), 'APPLE INC').holdingClass, 'equity')
    assert.equal(
      classifyHolding(identify({ symbol: 'IVV' }), 'ISHARES CORE S&P 500 ETF').holdingClass,
      'etf',
    )
    assert.equal(
      classifyHolding(identify({ symbol: 'QQQM' }), 'INVESCO NASDAQ 100 ETF').holdingClass,
      'etf',
    )
    assert.equal(
      classifyHolding(identify({ symbol: 'FXAIX' }), 'FID 500').holdingClass,
      'mutual_fund',
    )
    assert.equal(
      classifyHolding(identify({ symbol: 'FZROX' }), 'FID ZERO').holdingClass,
      'mutual_fund',
    )
  })

  test('an identified ETF is never demoted to cash by the Type column', () => {
    // A real export says `Type=Cash` for every row in a cash-registration
    // account, including the equities and the funds.
    for (const [symbol, description] of [
      ['IVV', 'ISHARES CORE S&P 500 ETF'],
      ['QQQM', 'INVESCO NASDAQ 100 ETF'],
    ] as const) {
      const result = classifyHolding(identify({ symbol }), description, { typeLabel: 'Cash' })
      assert.equal(result.holdingClass, 'etf', symbol)
    }
    assert.equal(
      classifyHolding(identify({ symbol: 'NVDA' }), 'NVIDIA CORPORATION', { typeLabel: 'Cash' })
        .holdingClass,
      'equity',
    )
    assert.equal(
      classifyHolding(identify({ symbol: 'FXAIX' }), 'FIDELITY 500 INDEX FUND', {
        typeLabel: 'Cash',
      }).holdingClass,
      'mutual_fund',
    )
  })

  test('an unrecognised ETF ticker is identified from the description', () => {
    // Supporting evidence about a security already identified by symbol — not
    // identification, and never a licence to price.
    assert.equal(describesEtf('DIMENSIONAL US CORE EQUITY ETF'), true)
    assert.equal(describesEtf('SOME EXCHANGE TRADED FUND'), true)
    assert.equal(describesEtf('APPLE INC'), false)
    // Deliberately not fooled by looser words that collide with company names.
    assert.equal(describesEtf('NORTHERN TRUST CORP'), false)
    assert.equal(describesEtf('S&P GLOBAL INDEX'), false)

    const result = classifyHolding(identify({ symbol: 'DFAU' }), 'DIMENSIONAL US CORE EQUITY ETF')
    assert.equal(result.holdingClass, 'etf')
    assert.equal(result.evidence, 'description')
  })

  test('a ticker that collides with a market reference is the company, not the commodity', () => {
    // `CL` is Colgate-Palmolive and also the registry's entry for WTI crude
    // spot. A positions export lists things a person can own; a spot commodity
    // assessment is not one of them.
    const result = classifyHolding(identify({ symbol: 'CL' }), 'COLGATE PALMOLIVE CO')
    assert.equal(result.holdingClass, 'equity')
    assert.notEqual(result.holdingClass, 'commodity')
  })

  test('the institution type label can refine, never override or produce cash', () => {
    // It is the bottom of the evidence ladder. It cannot reach `cash` at all.
    for (const label of ['Cash', 'Margin', 'Short']) {
      const result = classifyHolding(identify({ description: 'SOMETHING' }), 'SOMETHING', {
        typeLabel: label,
      })
      assert.equal(result.holdingClass, 'unclassified', label)
    }
  })

  test('a known ETF is recognised by ticker', () => {
    assert.equal(isKnownEtf('IVV'), true)
    assert.equal(isKnownEtf('QQQM'), true)
    assert.equal(isKnownEtf('AAPL'), false)
  })

  test('an unidentifiable security is unclassified, not equity', () => {
    // `equity` is the convenient wrong answer: it would let an unknown security
    // be priced against whatever symbol happened to exist.
    const result = classifyHolding(
      identify({ description: 'PRIVATE PLACEMENT NOTE' }),
      'PRIVATE PLACEMENT NOTE',
    )
    assert.equal(result.holdingClass, 'unclassified')
    assert.match(result.reason, /description/i)
  })

  test('an index pseudo-ticker is not treated as a holding of the index', () => {
    // A positions export lists things a person can own. An index level is not
    // one of them, so the registry's answer is set aside and the symbol is
    // judged on its shape — which means it is asked for, and comes back
    // unpriced. That failure is honest; "you hold an index level" is not.
    const result = classifyHolding(identify({ symbol: 'SPX' }), 'S&P 500')
    assert.notEqual(result.holdingClass, 'index')
    assert.equal(result.holdingClass, 'equity')
  })
})

describe('account numbers are reduced to the least we can keep', () => {
  test('only the last four characters survive', () => {
    assert.equal(maskAccountNumber('X12345678'), '····5678')
    assert.equal(maskAccountNumber(' 123456789 '), '····6789')
  })

  test('a short number is masked entirely', () => {
    // Revealing four of six characters is not meaningfully less identifying.
    assert.equal(maskAccountNumber('1234'), '····')
    assert.equal(maskAccountNumber(''), '····')
  })

  test('the account id carries no account number', () => {
    const id = accountIdFor('fidelity', maskAccountNumber('X12345678'))
    assert.equal(id, 'fidelity:5678')
    assert.ok(!id.includes('X12345678'))
  })

  test('the same account produces the same id across imports', () => {
    // Otherwise a re-import duplicates every account.
    assert.equal(
      accountIdFor('fidelity', maskAccountNumber('X12345678')),
      accountIdFor('fidelity', maskAccountNumber('X12345678')),
    )
  })

  test('account type and tax treatment come from the registration, most specific first', () => {
    assert.deepEqual(inferAccountType('ROTH IRA'), { type: 'roth_ira', taxTreatment: 'tax_free' })
    assert.deepEqual(inferAccountType('Rollover IRA'), {
      type: 'rollover_ira',
      taxTreatment: 'tax_deferred',
    })
    assert.deepEqual(inferAccountType('Individual - TOD'), {
      type: 'brokerage',
      taxTreatment: 'taxable',
    })
    // "Roth IRA" contains "IRA"; matching the looser pattern first would
    // tax-treat a Roth as deferred, which nothing downstream could detect.
    assert.notEqual(inferAccountType('ROTH IRA').taxTreatment, 'tax_deferred')
  })

  test('the account type comes from the name, never from the security Type column', () => {
    // `Type` on a Fidelity row is the security's label. Reading a registration
    // from it would tax-treat every holding in a cash account as cash.
    const { snapshot } = preview()
    for (const account of snapshot.accounts) {
      assert.notEqual(account.type, 'cash_management', account.name)
    }
    assert.equal(snapshot.accounts.find((a) => a.name === 'Individual - TOD')?.type, 'brokerage')
  })

  test('an unrecognised registration is unknown rather than assumed taxable', () => {
    assert.deepEqual(inferAccountType('Something Else'), {
      type: 'unknown',
      taxTreatment: 'unknown',
    })
    assert.deepEqual(inferAccountType(undefined), { type: 'unknown', taxTreatment: 'unknown' })
  })
})

describe('importing a well-formed export', () => {
  test('both accounts are found, typed and masked', () => {
    const { snapshot } = preview()
    assert.equal(snapshot.accounts.length, 2)

    const [brokerage, roth] = snapshot.accounts
    assert.equal(brokerage?.maskedNumber, '····0001')
    assert.equal(brokerage?.type, 'brokerage')
    assert.equal(brokerage?.taxTreatment, 'taxable')
    assert.equal(roth?.maskedNumber, '····0002')
    assert.equal(roth?.type, 'roth_ira')
    assert.equal(roth?.taxTreatment, 'tax_free')
  })

  test('every holding is classified as the fixture intends', () => {
    const { snapshot } = preview()
    const byLabel = new Map(snapshot.holdings.map((h) => [h.symbol ?? h.description, h]))

    assert.equal(byLabel.get('IVV')?.holdingClass, 'etf')
    assert.equal(byLabel.get('QQQM')?.holdingClass, 'etf')
    assert.equal(byLabel.get('FXAIX')?.holdingClass, 'mutual_fund')
    assert.equal(byLabel.get('FDRXX')?.holdingClass, 'money_market')
    assert.equal(byLabel.get('CL')?.holdingClass, 'equity')
    assert.equal(byLabel.get('NVDA')?.holdingClass, 'equity')
    assert.equal(byLabel.get('FZROX')?.holdingClass, 'mutual_fund')
    // Keyed by description, because a cash row deliberately carries no
    // routable symbol — see the test below.
    assert.equal(byLabel.get('CASH')?.holdingClass, 'cash')
    assert.equal(byLabel.get('PRIVATE PLACEMENT NOTE SERIES B')?.holdingClass, 'unclassified')
  })

  test('the core money-market position keeps its value and invents no quantity', () => {
    // A real export reports FDRXX** with a value and a blank quantity. Both
    // recoveries are refused: rejecting the row drops a real holding, and
    // value ÷ an assumed $1.00 NAV invents the missing number — on exactly the
    // instrument whose NAV must not be assumed.
    const fdrxx = preview().snapshot.holdings.find((h) => h.symbol === 'FDRXX')
    assert.ok(fdrxx)
    assert.equal(fdrxx.quantity, undefined)
    assert.equal(fdrxx.reported.value, 14114.07)
    assert.equal(fdrxx.reported.price, undefined)
    assert.equal(fdrxx.holdingClass, 'money_market')
    // It is still a priceable instrument: if Tiingo covers it, it routes.
    assert.equal(needsPricing(fdrxx.holdingClass), true)
    assert.equal(fdrxx.symbol, 'FDRXX')
  })

  test('a single-account export parses as the same format', () => {
    // Two file-level variants, one header. Account grouping comes from the
    // account columns, never from the filename.
    const { snapshot, format } = preview(
      MOCK_FIDELITY_SINGLE_ACCOUNT,
      'Portfolio_Positions_Sep-11-2026.csv',
    )
    assert.equal(format.id, 'fidelity-positions-csv')
    assert.equal(snapshot.accounts.length, 1)
    assert.equal(snapshot.accounts[0]?.maskedNumber, '····0002')
    assert.equal(snapshot.holdings.length, 2)
  })

  test('grouping comes from the account columns, not from the filename', () => {
    const named = preview(MOCK_FIDELITY_SINGLE_ACCOUNT, 'everything.csv')
    assert.equal(named.snapshot.accounts.length, 1)
    assert.equal(named.snapshot.accounts[0]?.name, 'ROTH IRA')
  })

  test('the preview reports the format and its confirmed status', () => {
    const { format } = preview()
    assert.equal(format.institution, 'Fidelity')
    assert.equal(format.confidence, 'confirmed')
    assert.deepEqual(format.missingColumns, [])
    assert.deepEqual(format.unexpectedColumns, [])
  })

  test('holdings belong to accounts rather than one undifferentiated pile', () => {
    const { snapshot } = preview()
    const roth = snapshot.accounts.find((a) => a.type === 'roth_ira')
    assert.ok(roth)
    const inRoth = snapshot.holdings.filter((h) => h.accountId === roth.id)
    assert.deepEqual(
      inRoth.map((h) => h.symbol ?? h.description),
      ['NVDA', 'FZROX', 'CASH', 'PRIVATE PLACEMENT NOTE SERIES B'],
    )
  })

  test('every figure the institution reported is retained, as theirs', () => {
    const ivv = preview().snapshot.holdings.find((h) => h.symbol === 'IVV')
    assert.ok(ivv)
    assert.equal(ivv.reported.value, 24456.8)
    assert.equal(ivv.reported.price, 611.42)
    assert.equal(ivv.reported.priceChange, -1.04)
    assert.equal(ivv.reported.dayGain, -41.6)
    assert.equal(ivv.reported.dayGainPct, -0.17)
    assert.equal(ivv.reported.totalGain, 4256.8)
    assert.equal(ivv.reported.totalGainPct, 21.07)
    assert.equal(ivv.reported.accountWeight, 42.15)
    assert.equal(ivv.reported.costBasisTotal, 20200)
    assert.equal(ivv.reported.averageCostBasis, 505)
    assert.equal(ivv.reported.typeLabel, 'Cash')
    assert.equal(ivv.costBasis, 20200)
  })

  test('negative dollars and percentages survive the parenthesis convention', () => {
    const cl = preview().snapshot.holdings.find((h) => h.symbol === 'CL')
    assert.ok(cl)
    assert.equal(cl.reported.dayGain, -224.4)
    assert.equal(cl.reported.dayGainPct, -5.81)
    assert.equal(cl.reported.totalGain, -282.28)
    assert.equal(cl.reported.priceChange, -7.48)
  })

  test('a trailing space in the symbol cell does not become part of the ticker', () => {
    assert.ok(preview().snapshot.holdings.some((h) => h.symbol === 'IVV'))
  })

  test('the observation date comes from the export, not from the import', () => {
    // Dating a snapshot by when it was read would make a month-old export
    // look current.
    const { snapshot } = preview()
    assert.equal(snapshot.observedAt, '2026-09-11')
    assert.equal(snapshot.importedAt, IMPORTED_AT)
    assert.notEqual(snapshot.observedAt, snapshot.importedAt.slice(0, 10))
  })

  test('an unparseable filename yields no observation date rather than today', () => {
    const { snapshot } = preview(MOCK_FIDELITY_POSITIONS, 'positions.csv')
    assert.equal(snapshot.observedAt, undefined)
  })

  test('a filename date is read in either supported spelling', () => {
    assert.equal(observedDateFromFilename('Portfolio_Positions_Sep-11-2026.csv'), '2026-09-11')
    assert.equal(observedDateFromFilename('positions_2026-09-11.csv'), '2026-09-11')
    assert.equal(observedDateFromFilename('positions.csv'), undefined)
  })

  test('holding provenance is separate from price provenance', () => {
    // "Where did the holding come from" and "where did the price come from"
    // are different questions with different answers and different staleness.
    const { snapshot } = preview()
    const holding = snapshot.holdings[0]
    assert.ok(holding)
    assert.equal(holding.provenance.institution, 'Fidelity')
    assert.equal(holding.provenance.source.kind, 'manual_import')
    assert.equal(holding.provenance.source.isSynthetic, false)
    // No market-data vocabulary: an ownership record has no `quality`.
    assert.equal('quality' in holding.provenance, false)
  })

  test('the summary counts what a reader needs before confirming', () => {
    const { summary, clean } = preview()
    assert.equal(summary.accounts, 2)
    assert.equal(summary.holdings, 9)
    assert.equal(summary.byClass.etf, 2)
    assert.equal(summary.byClass.equity, 2)
    assert.equal(summary.byClass.mutual_fund, 2)
    assert.equal(summary.byClass.money_market, 1)
    assert.equal(summary.byClass.cash, 1)
    assert.equal(summary.byClass.unclassified, 1)
    assert.equal(summary.needsReview, 1, 'the unidentifiable security')
    assert.equal(clean, false, 'a preview with anything to review is not clean')
  })

  test('nothing is persisted by preparing a preview', () => {
    // Selecting a file must never mutate anything. The source has no writer.
    const source = new FileImportSource()
    assert.equal('save' in source, false)
    assert.equal('persist' in source, false)
    assert.equal(typeof source.prepare, 'function')
  })
})

describe('tax lots are recorded, never invented', () => {
  test('no acquisition date means no lot', () => {
    // A position-level basis divided by share count is an average, not a lot,
    // and calling it one invents an acquisition date with tax consequences.
    const { snapshot } = preview()
    for (const holding of snapshot.holdings) {
      assert.deepEqual(holding.lots, [], `${holding.symbol} should have no lots`)
    }
  })

  test('position-level cost basis survives even without lots', () => {
    // `Cost basis total` and `Average cost basis` are aggregates across however
    // many purchases there were. Storing them is right; calling them a lot is not.
    const { snapshot } = preview()
    const fxaix = snapshot.holdings.find((h) => h.symbol === 'FXAIX')
    assert.equal(fxaix?.costBasis, 8900)
    assert.equal(fxaix?.reported.costBasisTotal, 8900)
    assert.equal(fxaix?.reported.averageCostBasis, 221.81)
    assert.equal(fxaix?.lots.length, 0)
  })

  test('a positions export never produces one synthetic lot per position', () => {
    // The distinction that matters: a manufactured acquisition date decides
    // long- versus short-term treatment, and it would be wrong.
    const { snapshot } = preview()
    assert.equal(snapshot.holdings.length, 9)
    assert.equal(
      snapshot.holdings.reduce((n, h) => n + h.lots.length, 0),
      0,
    )
  })

  test('a lot is created when the source supplies an acquisition date', () => {
    const withDates = `Account number,Symbol,Description,Quantity,Current value,Cost basis total,Acquired
X00000001,AAPL,APPLE INC,100,$25430.00,18200,09/11/2024
`
    const profile = {
      ...FIDELITY_POSITIONS,
      fields: [
        ...FIDELITY_POSITIONS.fields,
        {
          field: 'acquiredAt',
          aliases: ['acquired', 'date acquired', 'acquisition date'],
          required: false,
          description: 'When the lot was acquired.',
        },
      ],
    }
    const { snapshot } = new FileImportSource([profile]).prepare({
      text: withDates,
      now: IMPORTED_AT,
    })
    const aapl = snapshot.holdings.find((h) => h.symbol === 'AAPL')
    assert.equal(aapl?.lots.length, 1)
    assert.equal(aapl?.lots[0]?.acquiredAt, '2024-09-11')
    assert.equal(aapl?.lots[0]?.costBasis, 18200)
  })
})

describe('no row disappears', () => {
  test('every line of the source appears in the outcomes', () => {
    const { snapshot } = preview(MOCK_FIDELITY_PROBLEMS)
    assert.equal(snapshot.outcomes.length, 6, 'six data rows, each accounted for')
  })

  test('a malformed quantity is rejected with a reason, not skipped', () => {
    const { snapshot } = preview(MOCK_FIDELITY_PROBLEMS)
    const msft = snapshot.outcomes.find((o) => o.label === 'MSFT')
    assert.equal(msft?.disposition, 'rejected')
    assert.match(msft?.reason ?? '', /Quantity is missing or not a number/)
  })

  test('a negative quantity needs review rather than importing silently', () => {
    const { snapshot } = preview(MOCK_FIDELITY_PROBLEMS)
    const tsla = snapshot.outcomes.find((o) => o.label === 'TSLA')
    assert.equal(tsla?.disposition, 'needs_review')
    assert.match(tsla?.reason ?? '', /short position or an export artefact/)
  })

  test('a row with no account cannot be assigned and is rejected', () => {
    const { snapshot } = preview(MOCK_FIDELITY_PROBLEMS)
    const googl = snapshot.outcomes.find((o) => o.label === 'GOOGL')
    assert.equal(googl?.disposition, 'rejected')
    assert.match(googl?.reason ?? '', /account/i)
  })

  test('subtotal and pending rows are rejected, not counted as holdings', () => {
    // Importing them would double-count the account or create a position in a
    // security that does not exist.
    const { snapshot } = preview(MOCK_FIDELITY_PROBLEMS)
    const pending = snapshot.outcomes.find((o) => o.label === 'Pending')
    const total = snapshot.outcomes.find((o) => o.label === 'Account Total')
    assert.equal(pending?.disposition, 'rejected')
    assert.match(pending?.reason ?? '', /Pending activity/)
    assert.equal(total?.disposition, 'rejected')
    assert.match(total?.reason ?? '', /Subtotal/)
  })

  test('the good row still imports alongside the bad ones', () => {
    const { snapshot, summary } = preview(MOCK_FIDELITY_PROBLEMS)
    assert.equal(summary.imported, 1)
    assert.equal(
      snapshot.holdings.some((h) => h.symbol === 'AAPL'),
      true,
    )
  })

  test('an outcome label never contains an account number', () => {
    // Outcomes are the one part of an import designed to be displayed and
    // logged, so they carry a symbol or a description and nothing else.
    const { snapshot } = preview(MOCK_FIDELITY_PROBLEMS)
    for (const outcome of snapshot.outcomes) {
      assert.ok(!outcome.label.includes('X00000001'), outcome.label)
      assert.ok(!/\d{6,}/.test(outcome.label), outcome.label)
    }
  })
})

describe('duplicate imports are detectable', () => {
  test('the same export twice produces the same digest', () => {
    assert.equal(preview().snapshot.contentDigest, preview().snapshot.contentDigest)
  })

  test('a changed quantity produces a different digest', () => {
    const changed = MOCK_FIDELITY_POSITIONS.replace('40.000,$611.42', '50.000,$611.42')
    assert.notEqual(preview().snapshot.contentDigest, preview(changed).snapshot.contentDigest)
  })

  test('the digest is built from masked ids and symbols, never from the file', () => {
    const holdings = [
      { accountId: 'fidelity:0001', symbol: 'AAPL', quantity: 100, reported: {} },
    ] as unknown as NormalizedHolding[]
    const digest = digestOf(holdings)
    assert.match(digest, /^[0-9a-f]{8}$/)
  })
})

// -----------------------------------------------------------------------------

describe('reconciliation reports a difference, never an error', () => {
  const quote = (symbol: string, last: number, provider = 'Alpaca Market Data'): Quote => ({
    symbol,
    last,
    change: 0,
    changePct: 0,
    provenance: {
      provider,
      source: symbol,
      retrievedAt: '2026-09-14T13:45:00Z',
      asOf: '2026-09-14T13:44:00Z',
      quality: 'live',
      feed: 'IEX',
    },
  })

  const holding = (over: Partial<NormalizedHolding> = {}): NormalizedHolding =>
    ({
      accountId: 'fidelity:0001',
      symbol: 'AAPL',
      identifiers: { symbol: 'AAPL' },
      basis: 'symbol',
      holdingClass: 'equity',
      description: 'APPLE INC',
      quantity: 100,
      reported: { value: 25430, price: 254.3 },
      lots: [],
      provenance: {
        source: MOCK_SOURCE,
        institution: 'Fidelity',
        asOf: '2026-09-11',
        importedAt: IMPORTED_AT,
      },
      ...over,
    }) as NormalizedHolding

  test("our own mark is used, not the institution's", () => {
    // The institution said $254.30. The market says $260. We use the market and
    // keep theirs for comparison.
    const result = reconcileHolding(holding(), quote('AAPL', 260))
    assert.equal(result.price, 260)
    assert.equal(result.calculatedValue, 26000)
    assert.equal(result.reportedValue, 25430)
    assert.equal(result.pricedBy, 'Alpaca Market Data')
  })

  test('both observation times are retained', () => {
    const result = reconcileHolding(holding(), quote('AAPL', 260))
    assert.equal(result.reportedAsOf, '2026-09-11')
    assert.equal(result.pricedAsOf, '2026-09-14T13:44:00Z')
  })

  test('a material gap is a difference with a plausible cause named', () => {
    const result = reconcileHolding(holding(), quote('AAPL', 260))
    assert.equal(result.status, 'differs')
    assert.equal(result.difference, 570)
    assert.match(result.explanation, /different sessions|IEX/)
    // The word that must not appear.
    assert.doesNotMatch(result.explanation, /error/i)
  })

  test('rounding-level agreement is agreement', () => {
    const result = reconcileHolding(holding(), quote('AAPL', 254.31))
    assert.equal(result.status, 'agrees')
    assert.match(result.explanation, /within rounding/)
  })

  test('a fund gap is explained by NAV timing, not by fault', () => {
    const fund = holding({
      symbol: 'FXAIX',
      holdingClass: 'mutual_fund',
      description: 'FIDELITY 500 INDEX FUND',
      quantity: 40.125,
      reported: { value: 10697.93, price: 266.59 },
    })
    const navQuote: Quote = {
      ...quote('FXAIX', 268.1, 'Tiingo'),
      provenance: {
        provider: 'Tiingo',
        source: 'FXAIX',
        retrievedAt: '2026-09-14T13:45:00Z',
        asOf: '2026-09-12T21:00:00Z',
        quality: 'eod',
      },
    }
    const result = reconcileHolding(fund, navQuote)
    assert.equal(result.status, 'differs')
    assert.match(result.explanation, /once per business day|different days/)
    assert.doesNotMatch(result.explanation, /error/i)
  })

  test('cash reconciles against itself', () => {
    const cash = holding({ holdingClass: 'cash', symbol: undefined, reported: { value: 1204.19 } })
    const result = reconcileHolding(cash, undefined)
    assert.equal(result.status, 'agrees')
    assert.equal(result.calculatedValue, 1204.19)
    assert.match(result.explanation, /face value/)
  })

  test('an unclassified holding is incomparable, not zero', () => {
    const unknown = holding({
      holdingClass: 'unclassified',
      symbol: undefined,
      description: 'PRIVATE PLACEMENT NOTE',
      reported: { value: 7500 },
    })
    const result = reconcileHolding(unknown, undefined)
    assert.equal(result.status, 'incomparable')
    assert.equal(result.calculatedValue, undefined)
    assert.match(result.explanation, /could not be identified/)
  })

  test('a missing quote is incomparable rather than a difference of everything', () => {
    const result = reconcileHolding(holding(), undefined)
    assert.equal(result.status, 'incomparable')
    assert.equal(result.calculatedValue, undefined)
  })

  test('no quantity means no reconciliation, and it says so', () => {
    // The core money-market case. There is nothing to multiply, and inventing
    // the missing unit count to make the arithmetic work is the failure.
    const core = holding({
      symbol: 'FDRXX',
      holdingClass: 'money_market',
      description: 'HELD IN MONEY MARKET',
      quantity: undefined,
      reported: { value: 14114.07 },
    })
    const result = reconcileHolding(core, quote('FDRXX', 1))
    assert.equal(result.status, 'incomparable')
    assert.equal(result.calculatedValue, undefined)
    assert.equal(result.quantity, undefined)
    assert.equal(result.reportedValue, 14114.07)
    assert.match(result.explanation, /no unit count/)
  })

  test('a fiftyfold price gap is impossible, and says why', () => {
    // The one place a judgement of fault is made, and the bar is deliberately
    // high: this is a unit or identifier mismatch, not a market move.
    const result = reconcileHolding(holding(), quote('AAPL', 25430))
    assert.equal(result.status, 'impossible')
    assert.match(result.explanation, /unit or identifier mismatch/)
  })
})

describe('the portfolio reconciles as a whole', () => {
  test('an unpriced holding is counted as missing, not as zero', () => {
    // The number that stops "calculated total" reading as "portfolio value"
    // when it is short by an unpriceable position.
    const holdings = [
      {
        accountId: 'a',
        symbol: 'AAPL',
        identifiers: { symbol: 'AAPL' },
        basis: 'symbol',
        holdingClass: 'equity',
        description: 'APPLE INC',
        quantity: 100,
        reported: { value: 25430 },
        lots: [],
        provenance: { source: MOCK_SOURCE, institution: 'Fidelity', importedAt: IMPORTED_AT },
      },
      {
        accountId: 'a',
        identifiers: { description: 'PRIVATE NOTE' },
        basis: 'description',
        holdingClass: 'unclassified',
        description: 'PRIVATE NOTE',
        quantity: 15,
        reported: { value: 7500 },
        lots: [],
        provenance: { source: MOCK_SOURCE, institution: 'Fidelity', importedAt: IMPORTED_AT },
      },
    ] as unknown as NormalizedHolding[]

    const quotes = new Map<string, Quote>([
      [
        'AAPL',
        {
          symbol: 'AAPL',
          last: 254.3,
          change: 0,
          changePct: 0,
          provenance: {
            provider: 'Alpaca Market Data',
            source: 'AAPL',
            retrievedAt: IMPORTED_AT,
            asOf: IMPORTED_AT,
            quality: 'live',
          },
        },
      ],
    ])

    const result = reconcilePortfolio(holdings, quotes)
    assert.equal(result.reportedTotal, 32930)
    assert.equal(result.calculatedTotal, 25430)
    assert.equal(result.unpricedReportedValue, 7500)
    // The whole gap is the unpriced note, not a pricing disagreement.
    assert.equal(result.difference, -7500)
    assert.equal(result.materialCount, 0)
    assert.equal(result.impossibleCount, 0)
  })
})

// -----------------------------------------------------------------------------

describe('a future provider feeds the same pipeline', () => {
  test('an API-shaped source satisfies the same interface and the same objects', async () => {
    // The architectural claim of this phase, asserted rather than described.
    // Nothing downstream of `AccountSnapshot` knows how the holdings arrived,
    // so a SnapTrade or Plaid adapter is a new class and no other change.
    const { snapshot } = preview()

    const apiSource = {
      id: 'snaptrade-shaped',
      label: 'Authorised API (shape only)',
      kind: 'authorised_api' as const,
      prepare: async () => ({
        snapshot: {
          ...snapshot,
          source: {
            kind: 'authorised_api' as const,
            adapterId: 'snaptrade-shaped',
            label: 'Fidelity · authorised connection',
            isSynthetic: false,
          },
        },
        summary: preview().summary,
        format: preview().format,
        clean: true,
      }),
    }

    const fromApi = await apiSource.prepare()
    // Same holdings, same accounts, same downstream consumption.
    assert.equal(fromApi.snapshot.holdings.length, snapshot.holdings.length)
    assert.equal(fromApi.snapshot.source.kind, 'authorised_api')

    const quotes = new Map<string, Quote>()
    const viaFile = reconcilePortfolio(snapshot.holdings, quotes)
    const viaApi = reconcilePortfolio(fromApi.snapshot.holdings, quotes)
    assert.deepEqual(viaApi.reportedTotal, viaFile.reportedTotal)
  })

  test('the source kind distinguishes an import from an authorised connection', () => {
    // An imported file must never be presented as a live connection.
    assert.equal(preview().snapshot.source.kind, 'manual_import')
    assert.match(preview().snapshot.source.label, /imported file/)
  })
})

describe('mock data can never pass as real', () => {
  test('the mock source declares itself synthetic', () => {
    assert.equal(MOCK_SOURCE.kind, 'mock')
    assert.equal(MOCK_SOURCE.isSynthetic, true)
    assert.match(MOCK_SOURCE.label, /MOCK ACCOUNT DATA/)
  })

  test('fixture account numbers are obviously invented', () => {
    // So a fixture leaking into a screenshot is recognisable as fake.
    assert.match(MOCK_FIDELITY_POSITIONS, /X0000000\d/)
    assert.match(MOCK_FIDELITY_POSITIONS, /does not exist/)
  })

  test('a real import is not synthetic, and the two are distinguishable', () => {
    assert.equal(preview().snapshot.source.isSynthetic, false)
    assert.notEqual(preview().snapshot.source.kind, MOCK_SOURCE.kind)
  })
})

// -----------------------------------------------------------------------------
// Portfolio integration
// -----------------------------------------------------------------------------

describe('imported holdings become positions without becoming lots', () => {
  const at = '2026-09-14T13:45:00Z'
  const mark = (
    symbol: string,
    last: number,
    change = 0,
    quality: Quote['provenance']['quality'] = 'live',
    feed?: string,
  ): Quote => ({
    symbol,
    last,
    change,
    changePct: 0,
    provenance: {
      provider: feed === 'NAV' ? 'Tiingo' : 'Alpaca Market Data',
      source: symbol,
      retrievedAt: at,
      asOf: at,
      quality,
      ...(feed && feed !== 'NAV' ? { feed } : {}),
    },
  })

  const built = (quotes: Map<string, Quote> = new Map()) => {
    const { snapshot } = preview()
    return buildAccountPositions({
      holdings: snapshot.holdings,
      accounts: new Map(
        snapshot.accounts.map((a) => [a.id, { name: a.name, maskedNumber: a.maskedNumber }]),
      ),
      quotes,
      instruments: new Map(),
    })
  }

  test('only priceable symbols are sent to a provider', () => {
    // Cash and an unidentified security are never asked about. `FCASH` looks
    // exactly like a ticker and would reach the equity API as a stock. Neither
    // is `CL`, whose ticker the market-data registry knows as WTI crude spot —
    // asking for it would mark Colgate-Palmolive at the price of a barrel of oil.
    const symbols = pricingSymbols(preview().snapshot.holdings)
    assert.deepEqual(symbols.sort(), ['FDRXX', 'FXAIX', 'FZROX', 'IVV', 'NVDA', 'QQQM'])
    assert.equal(symbols.includes('FCASH'), false)
    assert.equal(symbols.includes('CL'), false)
  })

  test('a ticker that collides with a market reference is never priced from it', () => {
    // The bug this closes: classification correctly said "Colgate", but pricing
    // still routed `CL` to the WTI series, producing a $1,922 mark against the
    // institution's $3,642 and a 51% loss that never happened.
    assert.equal(collidesWithMarketReference('CL'), true)
    assert.equal(collidesWithMarketReference('COMP'), true)
    assert.equal(collidesWithMarketReference('AAPL'), false)
    assert.equal(collidesWithMarketReference(undefined), false)

    const cl = built().find((p) => p.symbol === 'CL')
    assert.ok(cl)
    assert.equal(cl.valueBasis, 'reported')
    assert.equal(cl.value, 3642, "the institution's value, not a barrel of oil")
    assert.match(cl.priceNote ?? '', /market reference/)
    // And it is shown by the name the institution gave it.
    assert.equal(cl.name, 'COLGATE PALMOLIVE CO')
  })

  test('an independent mark is used where one exists', () => {
    const positions = built(new Map([['IVV', mark('IVV', 620, 2)]]))
    const ivv = positions.find((p) => p.symbol === 'IVV')
    assert.ok(ivv)
    assert.equal(ivv.valueBasis, 'calculated')
    assert.equal(ivv.price, 620)
    assert.equal(ivv.value, 24800, '40 units at our mark, not the export\u2019s $24,456.80')
    assert.equal(ivv.reported.value, 24456.8, 'and theirs is still there')
  })

  test('a holding with no unit count falls back to the reported value, labelled', () => {
    const positions = built(new Map([['FDRXX', mark('FDRXX', 1, 0, 'eod', 'NAV')]]))
    const core = positions.find((p) => p.symbol === 'FDRXX')
    assert.ok(core)
    assert.equal(core.valueBasis, 'reported')
    assert.equal(core.value, 14114.07)
    assert.equal(core.quantity, undefined)
    assert.match(core.priceNote ?? '', /no unit count/)
    // And no day change is invented from a mark that could not be applied.
    assert.equal(core.dayChange, undefined)
  })

  test('a position we cannot price keeps the institution\u2019s value, and says why', () => {
    const positions = built()
    const unknown = positions.find((p) => p.holdingClass === 'unclassified')
    assert.ok(unknown)
    assert.equal(unknown.valueBasis, 'reported')
    assert.equal(unknown.value, 7500)
    assert.match(unknown.priceNote ?? '', /could not be identified/)
  })

  test('cost basis is position-level and no lot is created', () => {
    const ivv = built().find((p) => p.symbol === 'IVV')
    assert.equal(ivv?.costBasis, 20200)
    assert.equal(ivv?.averageCost, 505)
    for (const holding of preview().snapshot.holdings) assert.deepEqual(holding.lots, [])
  })

  test('the same security in two accounts is two positions, not one', () => {
    // Collapsing them would destroy the tax dimension the account layer exists
    // to preserve.
    const positions = built()
    const accounts = new Set(positions.map((p) => p.accountId))
    assert.equal(accounts.size, 2)
    assert.equal(positions.length, 9)
  })

  test('positions carry a masked account identity and never a number', () => {
    for (const position of built()) {
      assert.match(position.accountMask, /^·+\d{0,4}$/)
      assert.doesNotMatch(position.accountMask, /X0000000\d/)
      assert.doesNotMatch(position.accountId, /X0000000\d/)
    }
  })

  test('filtering to one account returns only that account', () => {
    const positions = built()
    const roth = positions.filter((p) => p.accountName === 'ROTH IRA')
    assert.equal(roth.length, 4)
    assert.equal(
      roth.every((p) => p.accountId === roth[0]?.accountId),
      true,
    )
  })

  test('the book total separates what we marked from what they reported', () => {
    const summary = summariseAccountBook(built(new Map([['IVV', mark('IVV', 620, 2)]])))
    assert.equal(summary.calculatedValue, 24800)
    assert.ok(summary.reportedValue > 0, 'everything else is the institution\u2019s figure')
    assert.equal(
      Math.round((summary.calculatedValue + summary.reportedValue) * 100) / 100,
      Math.round(summary.totalValue * 100) / 100,
    )
    assert.equal(summary.accountCount, 2)
  })

  test('ownership provenance is separate from price provenance, and reads differently', () => {
    const positions = built(new Map([['IVV', mark('IVV', 620, 2, 'live', 'IEX')]]))
    const ivv = positions.find((p) => p.symbol === 'IVV')
    assert.ok(ivv)

    // Ownership: where the holding came from, as of the export.
    assert.equal(ownershipLabel(ivv.ownership), 'FIDELITY · IMPORTED')
    assert.match(ownershipDetail(ivv.ownership), /not a live connection/)
    // And it carries no market-data vocabulary whatever.
    assert.equal('quality' in ivv.ownership, false)
    assert.equal(ownershipLabel(ivv.ownership).includes('LIVE'), false)
  })

  test('a synthetic source is labelled as such and cannot read as real', () => {
    assert.match(
      ownershipLabel({ source: MOCK_SOURCE, institution: 'Fidelity', importedAt: at }),
      /SYNTHETIC/,
    )
  })
})

// -----------------------------------------------------------------------------
// Allocation
// -----------------------------------------------------------------------------

describe('allocation says what it knows and no more', () => {
  const row = (holdingClass: string, over: Record<string, unknown> = {}) =>
    ({ holdingClass, name: 'A thing', ...over }) as Parameters<typeof allocationBucket>[1]

  test('asset class is a real answer for a book of funds', () => {
    // The defect this fixes: a portfolio of index funds has no sector data, so
    // the sector view read "100% Unclassified" and taught the reader that the
    // panel was broken rather than that the data was absent.
    assert.equal(allocationBucket('assetClass', row('etf')), 'ETFs')
    assert.equal(allocationBucket('assetClass', row('mutual_fund')), 'Mutual funds')
    assert.equal(allocationBucket('assetClass', row('money_market')), 'Money market')
    assert.equal(allocationBucket('assetClass', row('cash')), 'Cash')
    assert.equal(allocationBucket('assetClass', row('equity')), 'Individual equities')
    assert.equal(allocationBucket('assetClass', row('unclassified')), 'Unresolved')
  })

  test('a money-market fund is its own slice, not lumped in with cash', () => {
    assert.notEqual(CLASS_SLICE.money_market, CLASS_SLICE.cash)
  })

  test('a fund is never spread across sectors it might hold', () => {
    // We have no look-through data. Splitting a fund across sectors would mean
    // inventing the split, and an invented 60%-technology reading is worse than
    // an honest "not available".
    for (const cls of ['etf', 'mutual_fund', 'money_market']) {
      assert.equal(allocationBucket('sector', row(cls)), FUND_SLICE, cls)
      assert.equal(allocationBucket('industry', row(cls)), FUND_SLICE, cls)
      // Even when a sector somehow came back for it.
      assert.equal(allocationBucket('sector', row(cls, { sector: 'Technology' })), FUND_SLICE, cls)
    }
  })

  test('only a single company carries a sector', () => {
    assert.equal(
      allocationBucket('sector', row('equity', { sector: 'Health Care' })),
      'Health Care',
    )
    assert.equal(allocationBucket('sector', row('equity')), 'Unclassified')
  })

  test('cash is cash under every basis that has an opinion', () => {
    assert.equal(allocationBucket('sector', row('cash')), 'Cash')
    assert.equal(allocationBucket('industry', row('cash')), 'Cash')
  })

  test('the holding basis keys by position, not by company', () => {
    // An ETF is not a company; calling the view "Company" would have been wrong.
    assert.equal(allocationBucket('holding', row('etf', { symbol: 'IVV' })), 'IVV')
    assert.equal(allocationBucket('holding', row('unclassified')), 'A thing')
  })

  test('the fund share is measured so the note can state it', () => {
    const rows = [
      row('etf', { value: 60 }),
      row('equity', { value: 30, sector: 'Energy' }),
      row('cash', { value: 10 }),
    ] as Array<Parameters<typeof fundShare>[0][number]>
    assert.equal(Math.round(fundShare(rows) * 100), 60)
    assert.equal(fundShare([]), 0)
  })

  test('the imported fixture allocates to asset classes rather than one grey blob', () => {
    const { snapshot } = preview()
    const buckets = new Set(
      snapshot.holdings.map((holding) =>
        allocationBucket('assetClass', {
          holdingClass: holding.holdingClass,
          name: holding.description,
          ...(holding.symbol ? { symbol: holding.symbol } : {}),
        }),
      ),
    )
    assert.ok(buckets.has('ETFs'))
    assert.ok(buckets.has('Mutual funds'))
    assert.ok(buckets.has('Money market'))
    assert.ok(buckets.has('Cash'))
    assert.ok(buckets.has('Individual equities'))
    assert.equal(buckets.size, 6, 'five real classes plus the one unresolved row')
  })
})

// -----------------------------------------------------------------------------
// Account metadata
// -----------------------------------------------------------------------------

describe('account type and tax treatment can be corrected by hand', () => {
  const seeded = async () => {
    const store = new AppStore(new MemoryAdapter())
    await store.load()
    store.acceptImport(preview().snapshot)
    return store
  }

  test('what the export does not state stays unknown rather than guessed', () => {
    // A registration label says how an account is titled, not how it is taxed.
    assert.deepEqual(inferAccountType('Brokerage Account Z'), {
      type: 'brokerage',
      taxTreatment: 'taxable',
    })
    assert.deepEqual(inferAccountType('The Smith Family Account'), {
      type: 'unknown',
      taxTreatment: 'unknown',
    })
  })

  test('an imported account is marked as inferred', async () => {
    const store = await seeded()
    for (const account of store.accounts()) {
      assert.equal(account.metadataSource, 'inferred', account.name)
    }
  })

  test('an edit changes the wrapper and nothing inside it', async () => {
    const store = await seeded()
    const id = store.accounts()[0]?.id as string
    const before = store.currentHoldings()

    store.updateAccountMetadata(id, { type: 'hsa', taxTreatment: 'tax_advantaged' })

    const after = store.accounts().find((a) => a.id === id)
    assert.equal(after?.type, 'hsa')
    assert.equal(after?.taxTreatment, 'tax_advantaged')
    assert.equal(after?.metadataSource, 'manual')
    // Holdings, names and masked numbers are untouched.
    assert.deepEqual(store.currentHoldings(), before)
    assert.equal(after?.name, 'Individual - TOD')
    assert.equal(after?.maskedNumber, '····0001')
  })

  test('a correction survives the next import', async () => {
    // Otherwise the fix comes undone on the next export, silently, which is the
    // worst of both.
    const store = await seeded()
    const id = store.accounts()[0]?.id as string
    store.updateAccountMetadata(id, { type: 'trust', taxTreatment: 'unknown' })

    const later = { ...preview().snapshot, id: 'later', contentDigest: 'later' }
    assert.equal(store.acceptImport(later).accepted, true)

    const after = store.accounts().find((a) => a.id === id)
    assert.equal(after?.type, 'trust', 'the correction outlived the re-import')
    assert.equal(after?.metadataSource, 'manual')
    // And the second account, never edited, is still refreshed from the file.
    const other = store.accounts().find((a) => a.id !== id)
    assert.equal(other?.metadataSource, 'inferred')
    assert.equal(other?.type, 'roth_ira')
  })

  test('a correction can be put back to what the import inferred', async () => {
    const store = await seeded()
    const id = store.accounts()[0]?.id as string
    store.updateAccountMetadata(id, { type: 'hsa', taxTreatment: 'tax_advantaged' })
    store.resetAccountMetadata(id)

    const after = store.accounts().find((a) => a.id === id)
    assert.equal(after?.type, 'brokerage')
    assert.equal(after?.taxTreatment, 'taxable')
    assert.equal(after?.metadataSource, 'inferred')
  })

  test('an edit is durable', async () => {
    const adapter = new MemoryAdapter()
    const store = new AppStore(adapter)
    await store.load()
    store.acceptImport(preview().snapshot)
    const id = store.accounts()[0]?.id as string
    store.updateAccountMetadata(id, { type: 'ira', taxTreatment: 'tax_deferred' })
    await store.flush()

    const reopened = new AppStore(adapter)
    await reopened.load()
    const after = reopened.accounts().find((a) => a.id === id)
    assert.equal(after?.type, 'ira')
    assert.equal(after?.metadataSource, 'manual')
  })
})

// -----------------------------------------------------------------------------
// Persistence
// -----------------------------------------------------------------------------

const snapshotOf = (over: Partial<AccountSnapshot> = {}): AccountSnapshot => ({
  ...preview().snapshot,
  ...over,
})

const stateWith = (...snapshots: AccountSnapshot[]): AccountsState =>
  snapshots.reduce<AccountsState>(
    (state, snapshot) => acceptSnapshot(state, snapshot, { allowDuplicate: true }).accounts,
    emptyAccounts(),
  )

describe('the stored document carries accounts without losing what was there', () => {
  test('a v1 document migrates forward with every lot intact', () => {
    // The migration that matters: someone who has been using the portfolio
    // since before accounts existed must lose nothing by upgrading.
    const v1 = {
      version: 1,
      settings: defaultState().settings,
      watchlists: [{ id: 'core', name: 'Core Watchlist', entries: [{ symbol: 'AAPL' }] }],
      activeWatchlistId: 'core',
      lots: [
        { id: 'lot-1', symbol: 'AAPL', shares: 50, costBasis: 9000 },
        { id: 'lot-2', symbol: 'MSFT', shares: 10, costBasis: 3000 },
      ],
      research: { AAPL: { symbol: 'AAPL', thesis: 'kept' } },
      thesisHistory: [{ id: 'rev-1', symbol: 'AAPL', at: '2026-01-01T00:00:00Z', changes: [] }],
      recentSymbols: ['AAPL'],
      savedComparisons: [],
      updatedAt: '2026-01-01T00:00:00Z',
    }

    const result = migrate(v1)

    assert.equal(result.state.version, SCHEMA_VERSION)
    assert.equal(result.migratedFrom, 1)
    assert.equal(result.state.lots.length, 2)
    assert.equal(result.state.lots[0]?.costBasis, 9000)
    assert.equal(result.state.research['AAPL']?.thesis, 'kept')
    assert.equal(result.state.thesisHistory.length, 1)
    assert.deepEqual(result.state.accounts, emptyAccounts())
  })

  test('a lot without an accountId stays valid — it means "entered by hand"', () => {
    const result = migrate({
      ...defaultState(),
      version: 1,
      lots: [{ id: 'l', symbol: 'AAPL', shares: 1, costBasis: 100 }],
    })
    assert.equal(result.state.lots[0]?.accountId, undefined)
  })

  test('a corrupted accounts branch degrades to empty rather than to garbage', () => {
    // Wrong shape entirely: better no imported accounts than an account
    // rendered from whatever survived.
    const result = migrate({ ...defaultState(), accounts: 'not an object' })
    assert.deepEqual(result.state.accounts, emptyAccounts())
    // and the rest of the document is untouched.
    assert.equal(result.state.watchlists.length, defaultState().watchlists.length)
  })

  test('a holding with a malformed share count is dropped on load, not shown as zero', () => {
    const snapshot = snapshotOf()
    const damaged = {
      ...defaultState(),
      accounts: {
        institutions: [snapshot.institution],
        accounts: [...snapshot.accounts],
        snapshots: [
          {
            ...snapshot,
            holdings: [
              { ...snapshot.holdings[0] },
              {
                accountId: 'fidelity:0001',
                description: 'BROKEN QUANTITY',
                holdingClass: 'equity',
                quantity: 'lots',
              },
            ],
          },
        ],
      },
    }

    const loaded = migrate(damaged).state.accounts.snapshots[0]
    assert.equal(loaded?.holdings.length, 1)
    assert.equal(loaded?.holdings[0]?.symbol, snapshot.holdings[0]?.symbol)
  })

  test('the round trip through JSON preserves a snapshot exactly', () => {
    const before = stateWith(snapshotOf())
    const after = migrate({
      ...defaultState(),
      accounts: JSON.parse(JSON.stringify(before)) as unknown,
    }).state.accounts
    assert.deepEqual(after, before)
  })
})

describe('accepting an import', () => {
  test('preparing a file writes nothing — accepting is a separate act', async () => {
    // §3: no mutation may occur merely because a file was selected.
    const store = new AppStore(new MemoryAdapter())
    await store.load()

    const { snapshot } = preview()
    assert.equal(store.accounts().length, 0)
    assert.equal(store.snapshots().length, 0)

    store.acceptImport(snapshot)
    assert.equal(store.accounts().length, 2)
    assert.equal(store.snapshots().length, 1)
  })

  test('the same content twice is refused and the earlier import named', () => {
    const snapshot = snapshotOf()
    const first = acceptSnapshot(emptyAccounts(), snapshot)
    assert.equal(first.accepted, true)

    const again = acceptSnapshot(first.accounts, snapshotOf({ id: 'different-id' }))
    assert.equal(again.accepted, false)
    assert.equal(again.duplicateOf, snapshot.id)
    assert.equal(again.accounts.snapshots.length, 1)
  })

  test('the ordinary accept path cannot store a duplicate, even by mistake', () => {
    // The common way to import the same export twice is by accident: the file
    // is still in Downloads and the button is where the muscle memory is. So
    // the default refuses, and the caller is told what it duplicates.
    const first = acceptSnapshot(emptyAccounts(), snapshotOf())
    const again = acceptSnapshot(first.accounts, snapshotOf({ id: 'second' }))
    assert.equal(again.accepted, false)
    assert.equal(again.accounts.snapshots.length, 1)
    assert.ok(again.duplicateOf)
  })

  test('the store refuses a duplicate through acceptImport too', async () => {
    const store = new AppStore(new MemoryAdapter())
    await store.load()
    const { snapshot } = preview()
    assert.equal(store.acceptImport(snapshot).accepted, true)

    const second = store.acceptImport({ ...snapshot, id: 'again' })
    assert.equal(second.accepted, false)
    assert.equal(second.duplicateOf, snapshot.id)
    assert.equal(store.snapshots().length, 1, 'nothing was written')
  })

  test('a duplicate can be accepted deliberately', () => {
    const first = acceptSnapshot(emptyAccounts(), snapshotOf())
    const again = acceptSnapshot(first.accounts, snapshotOf({ id: 'second' }), {
      allowDuplicate: true,
    })
    assert.equal(again.accepted, true)
    assert.equal(again.accounts.snapshots.length, 2)
  })

  test('re-importing updates an account rather than duplicating it', () => {
    // The account id is institution plus masked tail, so the same account
    // recognised across imports — which is the whole reason the id is derived
    // that way rather than generated.
    const first = acceptSnapshot(emptyAccounts(), snapshotOf({ id: 'a' }))
    const second = acceptSnapshot(first.accounts, snapshotOf({ id: 'b', contentDigest: 'other' }))

    assert.equal(second.accounts.accounts.length, 2)
    assert.equal(second.accounts.institutions.length, 1)
    assert.equal(second.accounts.snapshots.length, 2)
  })

  test('an account missing from a later export is not deleted', () => {
    // Absence from one file is not evidence that an account was closed.
    const full = snapshotOf({ id: 'full' })
    const partial = snapshotOf({
      id: 'partial',
      contentDigest: 'partial-digest',
      accounts: full.accounts.slice(0, 1),
      holdings: full.holdings.filter((h) => h.accountId === full.accounts[0]?.id),
    })

    const state = stateWith(full, partial)
    assert.equal(state.accounts.length, 2)
  })

  test('snapshot history is bounded, newest kept', () => {
    let state = emptyAccounts()
    for (let i = 0; i < SNAPSHOT_HISTORY + 3; i++) {
      const result = acceptSnapshot(
        state,
        snapshotOf({
          id: `snap-${i}`,
          contentDigest: `digest-${i}`,
          importedAt: `2026-09-${String(10 + i).padStart(2, '0')}T00:00:00Z`,
        }),
      )
      state = result.accounts
    }

    assert.equal(state.snapshots.length, SNAPSHOT_HISTORY)
    assert.equal(state.snapshots[0]?.id, `snap-${SNAPSHOT_HISTORY + 2}`)
  })

  test('the newest snapshot for an institution is the current picture', async () => {
    const store = new AppStore(new MemoryAdapter())
    await store.load()
    store.acceptImport(snapshotOf({ id: 'old', importedAt: '2026-09-01T00:00:00Z' }))
    store.acceptImport(
      snapshotOf({ id: 'new', contentDigest: 'newer', importedAt: '2026-09-14T00:00:00Z' }),
    )

    assert.equal(store.latestSnapshot('fidelity')?.id, 'new')
    assert.equal(store.currentHoldings().length, snapshotOf().holdings.length)
  })

  test('a prior import is findable by digest before anything is written', async () => {
    const store = new AppStore(new MemoryAdapter())
    await store.load()
    const { snapshot } = preview()
    assert.equal(store.priorImportOf(snapshot.contentDigest), undefined)
    store.acceptImport(snapshot)
    assert.equal(store.priorImportOf(snapshot.contentDigest)?.id, snapshot.id)
  })

  test('an accepted import survives a reload', async () => {
    const adapter = new MemoryAdapter()
    const store = new AppStore(adapter)
    await store.load()
    store.acceptImport(preview().snapshot)
    await store.flush()

    const reopened = new AppStore(adapter)
    await reopened.load()
    assert.equal(reopened.accounts().length, 2)
    assert.equal(reopened.snapshots()[0]?.holdings.length, preview().snapshot.holdings.length)
  })
})

describe('removing imported account data', () => {
  const lots: Lot[] = [
    { id: 'manual', symbol: 'AAPL', shares: 10, costBasis: 1800 },
    { id: 'imported-1', symbol: 'AAPL', shares: 100, costBasis: 18200, accountId: 'fidelity:0001' },
    { id: 'imported-2', symbol: 'NVDA', shares: 60, costBasis: 4100, accountId: 'fidelity:0002' },
  ]

  test('the plan says what will be destroyed, in advance', () => {
    // A destructive action deserves a confirmation that states consequences
    // rather than asking "are you sure?".
    const state = stateWith(snapshotOf())
    const plan = planRemoval(state, lots, { kind: 'account', id: 'fidelity:0001' })

    assert.ok(plan)
    assert.equal(plan.accounts, 1)
    assert.equal(plan.lots, 1)
    assert.ok(plan.holdings > 0)
    assert.match(plan.summary, /cannot be undone/)
    assert.match(
      plan.summary,
      /Watchlists, research notes and hand-entered positions are unaffected/,
    )
  })

  test('no plan, and no change, for something that is not there', () => {
    const state = stateWith(snapshotOf())
    assert.equal(planRemoval(state, lots, { kind: 'account', id: 'nope' }), null)
    const after = applyRemoval(state, lots, { kind: 'account', id: 'nope' })
    assert.deepEqual(after.accounts, state)
    assert.equal(after.lots.length, lots.length)
    assert.equal(after.removed, null)
  })

  test('removing an account removes its holdings from the stored snapshot', () => {
    // Immutability governs imports, not deletion. A deletion request that only
    // hid the data would not be a deletion.
    const state = stateWith(snapshotOf())
    const target: RemovalTarget = { kind: 'account', id: 'fidelity:0001' }
    const after = applyRemoval(state, lots, target)

    const remaining = after.accounts.snapshots.flatMap((s) => s.holdings)
    assert.equal(
      remaining.some((h) => h.accountId === 'fidelity:0001'),
      false,
    )
    assert.ok(remaining.length > 0)
    assert.equal(
      after.accounts.accounts.some((a) => a.id === 'fidelity:0001'),
      false,
    )
  })

  test('removing an account removes its lots and leaves hand-entered ones alone', () => {
    const state = stateWith(snapshotOf())
    const after = applyRemoval(state, lots, { kind: 'account', id: 'fidelity:0001' })

    assert.deepEqual(
      after.lots.map((l) => l.id),
      ['manual', 'imported-2'],
    )
  })

  test('removing an institution removes everything imported from it', () => {
    const state = stateWith(snapshotOf())
    const after = applyRemoval(state, lots, { kind: 'institution', id: 'fidelity' })

    assert.deepEqual(after.accounts, emptyAccounts())
    assert.deepEqual(
      after.lots.map((l) => l.id),
      ['manual'],
    )
  })

  test('removing the only snapshot leaves no orphan accounts behind', () => {
    const snapshot = snapshotOf()
    const state = stateWith(snapshot)
    const after = applyRemoval(state, lots, { kind: 'snapshot', id: snapshot.id })

    assert.equal(after.accounts.snapshots.length, 0)
    assert.equal(after.accounts.accounts.length, 0)
    assert.equal(after.accounts.institutions.length, 0)
  })

  test('removing one of two snapshots keeps the accounts the other describes', () => {
    const older = snapshotOf({ id: 'older', importedAt: '2026-09-01T00:00:00Z' })
    const newer = snapshotOf({
      id: 'newer',
      contentDigest: 'newer',
      importedAt: '2026-09-14T00:00:00Z',
    })
    const state = stateWith(older, newer)

    const after = applyRemoval(state, lots, { kind: 'snapshot', id: 'older' })
    assert.equal(after.accounts.snapshots.length, 1)
    assert.equal(after.accounts.accounts.length, 2)
    // A snapshot removal is not an account removal, so the lots stay.
    assert.equal(after.lots.length, lots.length)
  })

  test('removal never touches watchlists, research or comparisons', async () => {
    const store = new AppStore(new MemoryAdapter())
    await store.load()
    store.updateThesis('AAPL', { thesis: 'Held across the import and the removal.' })
    store.saveComparison('Megacaps', ['AAPL', 'MSFT'])
    store.addLot({ symbol: 'AAPL', shares: 10, costBasis: 1800 })
    store.acceptImport(preview().snapshot)

    const before = store.snapshot.peek()
    const plan = store.removeAccountData({ kind: 'institution', id: 'fidelity' })
    const after = store.snapshot.peek()

    assert.ok(plan)
    assert.deepEqual(after.watchlists, before.watchlists)
    assert.deepEqual(after.research, before.research)
    assert.deepEqual(after.thesisHistory, before.thesisHistory)
    assert.deepEqual(after.savedComparisons, before.savedComparisons)
    assert.deepEqual(after.lots, before.lots)
    assert.deepEqual(after.accounts, emptyAccounts())
  })

  test('a removal plan never contains an account number', () => {
    const state = stateWith(snapshotOf())
    for (const target of [
      { kind: 'account', id: 'fidelity:0001' },
      { kind: 'institution', id: 'fidelity' },
      { kind: 'snapshot', id: snapshotOf().id },
    ] as RemovalTarget[]) {
      const plan = planRemoval(state, lots, target)
      assert.ok(plan)
      // The fixture's full numbers are X00000001 / X00000002.
      assert.doesNotMatch(plan.label + plan.summary, /X0000000\d/)
    }
  })

  test('removing through the store is two deliberate calls, and the first changes nothing', async () => {
    const store = new AppStore(new MemoryAdapter())
    await store.load()
    store.acceptImport(preview().snapshot)

    const plan = store.planAccountRemoval({ kind: 'institution', id: 'fidelity' })
    assert.ok(plan)
    assert.equal(store.snapshots().length, 1)

    store.removeAccountData({ kind: 'institution', id: 'fidelity' })
    assert.equal(store.snapshots().length, 0)
  })

  test('removal is durable — it does not come back on reload', async () => {
    const adapter = new MemoryAdapter()
    const store = new AppStore(adapter)
    await store.load()
    store.acceptImport(preview().snapshot)
    store.removeAccountData({ kind: 'institution', id: 'fidelity' })
    await store.flush()

    const reopened = new AppStore(adapter)
    await reopened.load()
    assert.equal(reopened.accounts().length, 0)
    assert.equal(reopened.snapshots().length, 0)
  })
})

// -----------------------------------------------------------------------------
// What must never reach a bundle
// -----------------------------------------------------------------------------

describe('nothing personal, and no import path, reaches a built bundle', () => {
  const builtFiles = async (): Promise<Array<{ path: string; text: string }>> => {
    const { readdirSync, readFileSync, existsSync } = await import('node:fs')
    const { default: path } = await import('node:path')

    const out: Array<{ path: string; text: string }> = []
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) walk(full)
        else if (/\.(js|css|html|json|map)$/.test(entry.name))
          out.push({ path: full, text: readFileSync(full, 'utf8') })
      }
    }
    // `npm run verify` builds before this runs; a bare `npm test` may not.
    for (const root of ['dist', 'artifact'].filter((d) => existsSync(d))) walk(root)
    return out
  }

  test('no fixture account number appears in any built output', async () => {
    // Synthetic though they are, an account number in a shipped bundle is the
    // shape of mistake this whole layer is built to make impossible.
    for (const file of await builtFiles()) {
      assert.doesNotMatch(file.text, /X0000000\d/, `${file.path} carries a fixture account number`)
    }
  })

  test('no Artifact source file reaches into the account layer', async () => {
    // §18: the Artifact is the public demo. It must never accept anyone's real
    // positions export. Asserted at the source, not only in the bundle, because
    // the bundle check passes vacuously while no UI reaches the account layer
    // at all — this one starts biting the moment one does.
    const { readdirSync, readFileSync } = await import('node:fs')
    const { default: path } = await import('node:path')

    for (const entry of readdirSync('src/artifact', { withFileTypes: true })) {
      if (!entry.isFile()) continue
      const text = readFileSync(path.join('src/artifact', entry.name), 'utf8')
      assert.doesNotMatch(
        text,
        /accounts\//,
        `src/artifact/${entry.name} imports from the account layer`,
      )
    }
  })

  test('the Artifact bundle carries no file-import capability', async () => {
    // The strongest form of the rule: the published preview cannot ingest a
    // positions export because the parser is **not in the bundle**. Hiding the
    // screen would leave the code one mistake away from being reachable.
    const { existsSync, readFileSync } = await import('node:fs')
    if (!existsSync('artifact/app.js')) return

    const bundle = readFileSync('artifact/app.js', 'utf8')
    // The machinery of reading a file — not a ticker. `FDRXX` is a public
    // symbol in a recognition list the Portfolio needs in order to know a
    // money-market fund when it sees one, and its presence says nothing about
    // whether the page can ingest anything.
    for (const marker of [
      'fidelity-positions-csv',
      'FileImportSource',
      'parseDelimited',
      'Portfolio_Positions',
      'Account number',
    ]) {
      assert.ok(!bundle.includes(marker), `the Artifact bundle contains "${marker}"`)
    }
  })

  test('the build refuses to emit an artifact that can read a positions export', async () => {
    // Asserted at build time as well as here, because a test reads the
    // *previous* build: when a store method once dragged the CSV layer into the
    // bundle, this suite passed and the bundle was wrong.
    // @ts-expect-error — the build pipeline is plain .mjs with no declarations.
    const { assertNoImporter } = await import('../tools/build-artifact.mjs')
    const guard = assertNoImporter as (text: string, label: string) => void

    for (const needle of ['FileImportSource', 'fidelity-positions-csv', 'parseDelimited']) {
      assert.throws(() => guard(`const x = "${needle}"`, 'test'), /public page/)
    }
    // And it does not flag a ticker the Portfolio legitimately carries.
    guard('const MONEY_MARKET = ["FDRXX","SPAXX"]', 'test')
  })

  test('the canonical build does carry it, so the test above means something', async () => {
    // Without this, the assertion passes vacuously the day someone deletes the
    // importer entirely.
    const { existsSync, readdirSync, readFileSync } = await import('node:fs')
    const { default: path } = await import('node:path')
    if (!existsSync('dist')) return

    const bundles = readdirSync('dist', { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith('.js'))
      .map((e) => readFileSync(path.join('dist', e.name), 'utf8'))
    assert.ok(bundles.length > 0)
    assert.ok(
      bundles.some((b) => b.includes('fidelity-positions-csv')),
      'the installed application should contain the importer',
    )
  })

  test('the import capability is injected, never imported by the shell', async () => {
    // How the bundle guarantee is achieved: only the entry point that wants the
    // importer imports it, so the Artifact entry never reaches the module.
    const { readFileSync } = await import('node:fs')
    assert.doesNotMatch(
      readFileSync('src/shell/app.ts', 'utf8'),
      /importAccount/,
      'the shell must take the importer as a capability, not import it',
    )
    assert.match(readFileSync('src/app.ts', 'utf8'), /accountImport:/)
    assert.doesNotMatch(readFileSync('src/artifact/main.ts', 'utf8'), /accountImport/)
  })

  test('no source file outside the fixture contains an account-number-shaped literal', async () => {
    const { readdirSync, readFileSync } = await import('node:fs')
    const { default: path } = await import('node:path')

    const offenders: string[] = []
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) walk(full)
        else if (/\.ts$/.test(entry.name) && !full.endsWith('accounts/fixtures.ts')) {
          if (/X0000000\d/.test(readFileSync(full, 'utf8'))) offenders.push(full)
        }
      }
    }
    walk('src')
    assert.deepEqual(offenders, [])
  })
})

// -----------------------------------------------------------------------------
// Documentation
// -----------------------------------------------------------------------------

describe('the import documentation matches the code', () => {
  const read = (file: string): string => readFileSync(file, 'utf8')

  test('the checked-in document is what the import layer renders', () => {
    // Compared as a boolean: a diff of two long documents tells the reader
    // nothing they can act on, and the remedy is one command.
    assert.ok(
      read('docs/ACCOUNT_IMPORTS.md') === renderAccountImports(),
      'docs/ACCOUNT_IMPORTS.md has drifted from src/accounts — run `npm run docs`',
    )
  })

  test('every accepted column name is documented', () => {
    // This file is what someone reads when an import is refused. A column the
    // parser accepts but the document omits sends them hunting the wrong bug.
    const doc = read('docs/ACCOUNT_IMPORTS.md')
    for (const field of FIDELITY_POSITIONS.fields) {
      for (const alias of field.aliases) {
        assert.ok(doc.includes(`\`${alias}\``), `alias "${alias}" is undocumented`)
      }
    }
  })

  test('the document records the format as confirmed', () => {
    const doc = read('docs/ACCOUNT_IMPORTS.md')
    assert.match(doc, /Status: CONFIRMED/)
    assert.match(doc, /the header of a real export/)
  })

  test('the document still says how to add a format, without asking for data', () => {
    const doc = read('docs/ACCOUNT_IMPORTS.md')
    assert.match(doc, /header row alone/i)
    assert.match(doc, /Do not\s+paste account data/)
  })

  test('every rule this pass turns on is written down', () => {
    // §20's list, asserted rather than assumed. A rule that lives only in code
    // is one the next reader has to reverse-engineer from a diff.
    const doc = read('docs/ACCOUNT_IMPORTS.md')
    for (const [what, pattern] of [
      ['money parsing', /accounting parentheses are a negative sign/i],
      ['percent parsing', /percentage points/],
      ['account privacy', /Full account numbers are never stored/],
      ['symbol normalisation', /Only trailing asterisks, and only asterisks/],
      ['the core position', /The core position with no quantity/],
      ['Type as a hint', /can never produce cash/i],
      ['position-level cost basis', /Cost basis is position-level/],
      ['imported gain/loss', /not\s+current facts/],
      ['reconciliation', /No quantity, no reconciliation/],
      ['one-account vs multi-account', /never from the filename/i],
    ] as const) {
      assert.match(doc, pattern, `${what} is undocumented`)
    }
  })

  test('the document states the privacy rules it is holding the code to', () => {
    const doc = read('docs/ACCOUNT_IMPORTS.md')
    assert.match(doc, /never uploaded/)
    assert.match(doc, /Full account numbers are never stored/)
    assert.match(doc, /never sent\s+to an AI API/)
  })

  test('the document carries no real or fixture account number', () => {
    assert.doesNotMatch(read('docs/ACCOUNT_IMPORTS.md'), /\b\d{6,}\b/)
  })
})

describe('the connectivity document does not overclaim', () => {
  const doc = (): string => readFileSync('docs/FIDELITY_CONNECTIVITY.md', 'utf8')

  test('it states plainly that no authorised Fidelity connection exists', () => {
    assert.match(doc(), /There is no authorised Fidelity API connection/)
  })

  test('it names none of the aggregators as connected', () => {
    // The failure this guards against is a document that drifts into implying a
    // partnership nobody applied for.
    assert.doesNotMatch(
      doc(),
      /(connected|integrated|authorised) (to|with) (Akoya|SnapTrade|Plaid)/i,
    )
  })

  test('it records the manual import as the first AccountDataSource', () => {
    assert.match(doc(), /first `AccountDataSource`/)
    assert.match(doc(), /docs\/ACCOUNT_IMPORTS\.md/)
  })

  test('it separates what is implemented from what is not', () => {
    assert.match(doc(), /\*\*Manual Fidelity Positions import\*\* \| \*\*IMPLEMENTED\*\*/)
    assert.match(doc(), /\*\*Authorised automatic connection\*\* \| \*\*Not implemented/)
    assert.match(doc(), /no OAuth token, no aggregator agreement/)
  })

  test('the original research and its ratings are preserved', () => {
    // §11's YELLOW/70% was the basis for choosing this path. A later phase
    // quietly upgrading it would erase the reason.
    assert.match(doc(), /🟡 \*\*YELLOW\*\*/)
    assert.match(doc(), /Confidence: \*\*70%\*\*/)
  })
})
