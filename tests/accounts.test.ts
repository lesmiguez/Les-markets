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
import { detectFormat, FIDELITY_POSITIONS, PROFILES } from '../src/accounts/formats.ts'
import {
  canPrice,
  classifyHolding,
  cleanCusip,
  cleanSymbol,
  identify,
  isCashMarker,
  isMoneyMarketFund,
  needsPricing,
  parseAcquiredDate,
  parseAmount,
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
  MOCK_SOURCE,
  MOCK_WRONG_FORMAT,
} from '../src/accounts/fixtures.ts'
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
    assert.equal(parsed.table.headers[0], 'Account Number')
    assert.equal(parsed.table.rows.length, 8, 'eight holdings, no title line, no disclosures')
    assert.ok(parsed.preamble.some((l) => l.includes('Portfolio Positions as of')))
    assert.ok(parsed.trailer.some((l) => l.includes('informational purposes')))
  })

  test('a byte-order mark does not glue itself to the first header', () => {
    const parsed = parseDelimited(`﻿Account Number,Symbol,Quantity\nX1,AAPL,10\n`)
    assert.equal(parsed.table?.headers[0], 'Account Number')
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
    assert.equal(detection.map.columns.get('accountNumber'), 'Account Number')
  })

  test('a file missing a required column is not a partial match', () => {
    // A positions export with no quantity column is not "nearly right" — it is
    // a different file, and importing it would create holdings with no shares.
    const parsed = parseDelimited('Account Number,Symbol,Current Value\nX1,AAPL,$100\n')
    const detection = detectFormat(parsed.table!, PROFILES)
    assert.equal(detection.matched, false)
    if (detection.matched) return
    assert.ok(detection.failure.attempts.some((a) => a.missingRequired.includes('quantity')))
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

  test('the Fidelity profile is marked provisional until a real export confirms it', () => {
    // It was assembled from documentation rather than from a file. Saying so in
    // the data is what stops it being quietly treated as verified.
    assert.equal(FIDELITY_POSITIONS.confidence, 'provisional')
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
  test('a footnote asterisk is stripped from a symbol', () => {
    assert.equal(cleanSymbol('SPAXX**'), 'SPAXX')
    assert.equal(cleanSymbol(' aapl '), 'AAPL')
    assert.equal(cleanSymbol('BRK.B'), 'BRK.B')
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

  test('money is parsed the way a brokerage writes it', () => {
    assert.equal(parseAmount('$25,430.00'), 25430)
    assert.equal(parseAmount('($10,000.00)'), -10000)
    assert.equal(parseAmount('3250.480'), 3250.48)
  })

  test('every form of "no value" is undefined, never zero', () => {
    // A zero cost basis is a claim — it means the position was free — and
    // inventing one distorts every gain calculation downstream.
    for (const absent of ['', '  ', '--', 'n/a', 'N/A', '—']) {
      assert.equal(parseAmount(absent), undefined, JSON.stringify(absent))
    }
    assert.equal(parseAmount('not-a-number'), undefined)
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
    assert.equal(classifyHolding(identify({ symbol: 'SPY' }), 'SPDR ETF').holdingClass, 'equity')
    assert.equal(
      classifyHolding(identify({ symbol: 'FXAIX' }), 'FID 500').holdingClass,
      'mutual_fund',
    )
    assert.equal(
      classifyHolding(identify({ symbol: 'FZROX' }), 'FID ZERO').holdingClass,
      'mutual_fund',
    )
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

  test('an index is classified from the registry, not guessed', () => {
    assert.equal(classifyHolding(identify({ symbol: 'SPX' }), 'S&P 500').holdingClass, 'index')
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

    assert.equal(byLabel.get('AAPL')?.holdingClass, 'equity')
    assert.equal(byLabel.get('SPY')?.holdingClass, 'equity')
    assert.equal(byLabel.get('FXAIX')?.holdingClass, 'mutual_fund')
    assert.equal(byLabel.get('SPAXX')?.holdingClass, 'money_market')
    assert.equal(byLabel.get('NVDA')?.holdingClass, 'equity')
    assert.equal(byLabel.get('FZROX')?.holdingClass, 'mutual_fund')
    // Keyed by description, because a cash row deliberately carries no
    // routable symbol — see the test below.
    assert.equal(byLabel.get('CASH')?.holdingClass, 'cash')
    assert.equal(byLabel.get('PRIVATE PLACEMENT NOTE SERIES B')?.holdingClass, 'unclassified')
  })

  test('holdings belong to accounts rather than one undifferentiated pile', () => {
    const { snapshot } = preview()
    const roth = snapshot.accounts.find((a) => a.type === 'roth_ira')
    assert.ok(roth)
    const inRoth = snapshot.holdings.filter((h) => h.accountId === roth.id)
    assert.deepEqual(
      inRoth.map((h) => h.symbol ?? h.description),
      ['NVDA', 'FZROX', 'PRIVATE PLACEMENT NOTE SERIES B'],
    )
  })

  test("the institution's value and price are retained, never used as a mark", () => {
    const { snapshot } = preview()
    const aapl = snapshot.holdings.find((h) => h.symbol === 'AAPL')
    assert.equal(aapl?.reportedValue, 25430)
    assert.equal(aapl?.reportedPrice, 254.3)
    assert.equal(aapl?.costBasis, 18200)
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
    assert.equal(summary.holdings, 8)
    assert.equal(summary.byClass.equity, 3)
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
    const { snapshot } = preview()
    const fxaix = snapshot.holdings.find((h) => h.symbol === 'FXAIX')
    assert.equal(fxaix?.costBasis, 8900)
    assert.equal(fxaix?.lots.length, 0)
  })

  test('a lot is created when the source supplies an acquisition date', () => {
    const withDates = `Account Number,Symbol,Quantity,Cost Basis Total,Acquired
X00000001,AAPL,100,18200,09/11/2024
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
    const changed = MOCK_FIDELITY_POSITIONS.replace('100.000,$254.30', '150.000,$254.30')
    assert.notEqual(preview().snapshot.contentDigest, preview(changed).snapshot.contentDigest)
  })

  test('the digest is built from masked ids and symbols, never from the file', () => {
    const holdings = [
      { accountId: 'fidelity:0001', symbol: 'AAPL', quantity: 100 },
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
      reportedValue: 25430,
      reportedPrice: 254.3,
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
      reportedValue: 10697.93,
      reportedPrice: 266.59,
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
    const cash = holding({ holdingClass: 'cash', symbol: undefined, reportedValue: 1204.19 })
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
      reportedValue: 7500,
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
        reportedValue: 25430,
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
        reportedValue: 7500,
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

  test('a holding with no share count is dropped on load, not shown as zero', () => {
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
              { accountId: 'fidelity:0001', description: 'NO QUANTITY', holdingClass: 'equity' },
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
    const { existsSync, readFileSync } = await import('node:fs')
    if (!existsSync('artifact/app.js')) return

    const bundle = readFileSync('artifact/app.js', 'utf8')
    for (const marker of ['fidelity-positions-csv', 'FileImportSource', 'Portfolio_Positions']) {
      assert.ok(!bundle.includes(marker), `the Artifact bundle contains "${marker}"`)
    }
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

  test('the document says the profile is provisional and what would confirm it', () => {
    const doc = read('docs/ACCOUNT_IMPORTS.md')
    assert.match(doc, /confidence: provisional/)
    assert.match(doc, /header row only/i)
    assert.match(doc, /Do not\s+paste account data/)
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

  test('the original research and its ratings are preserved', () => {
    // §11's YELLOW/70% was the basis for choosing this path. A later phase
    // quietly upgrading it would erase the reason.
    assert.match(doc(), /🟡 \*\*YELLOW\*\*/)
    assert.match(doc(), /Confidence: \*\*70%\*\*/)
  })
})
