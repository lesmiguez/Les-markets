/**
 * The instrument registry.
 *
 * What is being defended here is a single failure: showing one instrument's
 * price under another instrument's name. It is the most common lie in market
 * software and the easiest one to tell by accident, because the substitute is
 * always *nearly* right — SPY tracks the S&P 500 closely, USO moves with crude,
 * the Fed's dollar index correlates with DXY above 0.9. Nearly right is what
 * makes it dangerous: nothing looks wrong.
 *
 * So the tests below are mostly about refusals, and about the taxonomy that
 * makes the refusals possible.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import {
  HOME_INDEX_SYMBOLS,
  INSTRUMENTS,
  RIBBON_SYMBOLS,
  classify,
  definitionFor,
  describe as describeInstrument,
  hasEquitySession,
  isAlpacaRouted,
  isNavPriced,
  routeFor,
} from '../src/domain/instruments.ts'
import { BENCHMARKS } from '../src/providers/demo/universe.ts'

describe('classification', () => {
  test('an ordinary ticker is a stock', () => {
    for (const symbol of ['AAPL', 'MSFT', 'NVDA', 'CAT', 'F']) {
      assert.equal(classify(symbol), 'equity', symbol)
    }
  })

  test('a five-letter ticker ending in X is a mutual fund', () => {
    // The convention NASDAQ's Mutual Fund Quotation Service assigns.
    for (const symbol of ['FXAIX', 'FSKAX', 'FZROX', 'VTSAX', 'SWPPX']) {
      assert.equal(classify(symbol), 'mutual_fund', symbol)
    }
  })

  test('a four-letter ticker ending in X is not', () => {
    // ONEX, ESRX and friends are ordinary listings. The rule is deliberately
    // narrow: five characters, not "ends in X".
    assert.equal(classify('ONEX'), 'equity')
    assert.equal(classify('XLNX'), 'equity')
  })

  test('registered instruments keep their declared class whatever they look like', () => {
    assert.equal(classify('SPX'), 'index')
    assert.equal(classify('VIX'), 'volatility')
    assert.equal(classify('CL'), 'commodity')
    assert.equal(classify('DXY'), 'currency')
    assert.equal(classify('US10Y'), 'rate')
  })

  test('something that is not a US symbol is refused rather than assumed', () => {
    assert.equal(classify('NOT A TICKER'), null)
    assert.equal(classify('TOOLONGSYMBOL'), null)
    assert.equal(classify('123'), null)
    assert.equal(classify(''), null)
  })

  test('case does not change what something is', () => {
    assert.equal(classify('fxaix'), 'mutual_fund')
    assert.equal(classify('spx'), 'index')
  })

  test('the VIX is a volatility index, not an equity index', () => {
    // It routes the same way today, but it is read completely differently — a
    // rise is fear rather than gain — and the taxonomy should not pretend the
    // two are the same kind of thing.
    assert.equal(definitionFor('VIX')?.assetClass, 'volatility')
    assert.equal(definitionFor('SPX')?.assetClass, 'index')
  })
})

describe('an ETF is never served under an index name', () => {
  test('every index declares what it must not be confused with', () => {
    for (const definition of INSTRUMENTS) {
      if (definition.assetClass === 'index' || definition.assetClass === 'volatility') {
        assert.ok(definition.notTheSameAs, `${definition.symbol} does not say which fund it is not`)
      }
    }
  })

  test('the tracking funds are classified as ordinary equities, not as their indices', () => {
    // SPY must route to the equity API and be called SPY. The failure mode is
    // not that SPY is unavailable — it is that SPY is labelled "S&P 500".
    for (const symbol of ['SPY', 'QQQ', 'DIA', 'IWM', 'GLD', 'USO', 'UUP', 'VIXY']) {
      assert.equal(classify(symbol), 'equity', symbol)
      assert.equal(routeFor(symbol).route, 'alpaca', symbol)
    }
  })

  test('no index shares a symbol with the fund that tracks it', () => {
    const indices = new Set(
      INSTRUMENTS.filter((d) => d.assetClass === 'index').map((d) => d.symbol),
    )
    for (const fund of ['SPY', 'QQQ', 'DIA', 'IWM']) {
      assert.ok(!indices.has(fund), `${fund} is registered as an index`)
    }
  })

  test('an index never routes to the equity API', () => {
    for (const definition of INSTRUMENTS) {
      if (definition.assetClass === 'equity' || definition.assetClass === 'etf') continue
      assert.notEqual(definition.route, 'alpaca', `${definition.symbol} would reach an equity API`)
      assert.equal(isAlpacaRouted(definition.symbol), false, definition.symbol)
    }
  })
})

describe('the NASDAQ ambiguity is resolved rather than carried', () => {
  test('the ribbon label names one specific index', () => {
    const ndx = definitionFor('NDX')
    assert.ok(ndx)
    // "NASDAQ" alone is ambiguous between the Nasdaq-100 and the Nasdaq
    // Composite, which are different numbers. The label must pick one.
    assert.equal(ndx.shortName, 'Nasdaq 100')
    assert.notEqual(ndx.shortName.toUpperCase(), 'NASDAQ')
    assert.match(ndx.name, /Nasdaq-100/)
  })

  test('both Nasdaq indices exist, separately, at separate series', () => {
    const ndx = definitionFor('NDX')
    const comp = definitionFor('COMP')
    assert.ok(ndx && comp)
    assert.notEqual(ndx.providerSymbol, comp.providerSymbol)
    assert.match(comp.name, /Composite/)
    assert.match(ndx.notTheSameAs ?? '', /Composite/)
  })
})

describe('what has no legitimate source says so', () => {
  test('the Russell 2000 is unavailable, with the reason', () => {
    const decision = routeFor('RUT')
    assert.equal(decision.route, 'unavailable')
    assert.match(decision.reason ?? '', /FTSE Russell/)
    // And the reason names the substitution it is refusing.
    assert.match(definitionFor('RUT')?.unavailableReason ?? '', /IWM is not a substitute/)
  })

  test('the ICE dollar index is unavailable, and the Fed index is a separate instrument', () => {
    assert.equal(routeFor('DXY').route, 'unavailable')

    const fed = definitionFor('DTWEXBGS')
    assert.ok(fed)
    assert.equal(fed.route, 'fred')
    // Six currencies against twenty-six, frozen weights against annual ones.
    // Not a substitute, and named so it cannot be read as one.
    assert.notEqual(fed.shortName, 'DXY')
    assert.match(fed.notTheSameAs ?? '', /ICE U\.S\. Dollar Index/)
    assert.match(definitionFor('DXY')?.notTheSameAs ?? '', /DTWEXBGS/)
  })

  test('every unavailable instrument explains itself and offers no provider', () => {
    for (const definition of INSTRUMENTS) {
      if (definition.route !== 'unavailable') continue
      assert.ok(
        (definition.unavailableReason?.length ?? 0) > 60,
        `${definition.symbol} does not explain why it cannot be served`,
      )
      assert.equal(definition.providerSymbol, undefined, definition.symbol)
    }
  })

  test('an unrecognised symbol is unavailable rather than guessed at', () => {
    const decision = routeFor('NOT A TICKER')
    assert.equal(decision.route, 'unavailable')
    assert.match(decision.reason ?? '', /does not recognise|not a symbol/i)
  })
})

describe('commodity labels match the data behind them', () => {
  test('WTI is named as a spot assessment, not as a futures contract', () => {
    const wti = definitionFor('CL')
    assert.ok(wti)
    assert.match(wti.name, /spot/i)
    assert.match(wti.definition, /Cushing/)
    assert.match(wti.notTheSameAs ?? '', /front-month/)
    // The previous label said "front month", which the available data is not.
    assert.doesNotMatch(wti.name, /front month/i)
  })

  test('gold is named as the LBMA auction, not as spot or futures', () => {
    const gold = definitionFor('GC')
    assert.ok(gold)
    assert.match(gold.name, /LBMA/)
    assert.match(gold.definition, /troy ounce/)
    assert.match(gold.notTheSameAs ?? '', /GLD/)
    assert.doesNotMatch(gold.name, /front month/i)
  })

  test('gold has no source, because the one it had was withdrawn', () => {
    // Live verification returned HTTP 400 for GOLDPMGBD228NLBM: ICE Benchmark
    // Administration pulled its data out of FRED, so the series does not exist
    // rather than merely being stale. The tile shows a dash.
    const decision = routeFor('GC')
    assert.equal(decision.route, 'unavailable')
    assert.match(decision.reason ?? '', /ICE Benchmark Administration/)
    assert.match(decision.reason ?? '', /HTTP 400/)
    assert.equal(definitionFor('GC')?.providerSymbol, undefined)
  })

  test('no monthly commodity average is quietly promoted into a daily tile', () => {
    // The remaining FRED gold series are monthly IMF/World Bank averages. A
    // month-over-month change sitting in a row of daily closes would be a
    // different statistic wearing the ribbon's clothes.
    assert.match(definitionFor('GC')?.unavailableReason ?? '', /monthly/i)
    assert.match(definitionFor('GC')?.unavailableReason ?? '', /not substituted/i)
  })
})

describe('quote behaviour drives what may be displayed', () => {
  test('a mutual fund is NAV-priced and never continuous', () => {
    assert.equal(isNavPriced('FXAIX'), true)
    assert.equal(routeFor('FXAIX').behaviour, 'nav')
    assert.equal(routeFor('FXAIX').route, 'nav')
  })

  test('a stock is continuous and an index is a daily reference', () => {
    assert.equal(routeFor('AAPL').behaviour, 'continuous')
    assert.equal(routeFor('SPX').behaviour, 'daily_reference')
  })

  test('only exchange-traded instruments carry a US equity session', () => {
    assert.equal(hasEquitySession('AAPL'), true)
    assert.equal(hasEquitySession('SPY'), true)
    // A London gold fixing and a once-daily NAV do not happen inside a Nasdaq
    // session, and attaching one would put "Market open" beside them.
    assert.equal(hasEquitySession('GC'), false)
    assert.equal(hasEquitySession('FXAIX'), false)
    assert.equal(hasEquitySession('SPX'), false)
    assert.equal(hasEquitySession('US10Y'), false)
  })
})

describe('routing is deterministic and total', () => {
  test('every symbol gets exactly one route, and the same one every time', () => {
    for (const symbol of ['AAPL', 'FXAIX', 'SPX', 'RUT', 'US10Y', 'GC', 'ZZZZZZZ']) {
      const first = routeFor(symbol)
      const second = routeFor(symbol.toLowerCase())
      assert.deepEqual(first, second, symbol)
    }
  })

  test('the provider symbol is what the provider calls it, not what we do', () => {
    assert.equal(routeFor('SPX').providerSymbol, 'SP500')
    assert.equal(routeFor('VIX').providerSymbol, 'VIXCLS')
    assert.equal(routeFor('CL').providerSymbol, 'DCOILWTICO')
    // Where they agree, they agree.
    assert.equal(routeFor('AAPL').providerSymbol, 'AAPL')
  })

  test('the 10-year reads the Treasury curve rather than a second source', () => {
    assert.equal(routeFor('US10Y').route, 'treasury')
  })

  test('an inferred equity gets a usable definition without being enumerated', () => {
    const definition = describeInstrument('CAT')
    assert.ok(definition)
    assert.equal(definition.assetClass, 'equity')
    assert.equal(definition.route, 'alpaca')
    assert.equal(definition.calendar, 'us_equity')
  })
})

describe('the ribbon', () => {
  test('every ribbon symbol is a registered instrument', () => {
    for (const symbol of [...RIBBON_SYMBOLS, ...HOME_INDEX_SYMBOLS]) {
      assert.ok(definitionFor(symbol), `${symbol} is on the ribbon but not registered`)
    }
  })

  test('the ribbon keeps its width whether or not every tile can be sourced', () => {
    // The Russell has no source and stays on the ribbon anyway: dropping the
    // tile would quietly narrow what a reader believes they are watching.
    assert.ok(RIBBON_SYMBOLS.includes('RUT'))
    assert.equal(RIBBON_SYMBOLS.length, 9)
  })

  test('the ICE dollar index is not on the ribbon; the index we can source is', () => {
    assert.ok(!RIBBON_SYMBOLS.includes('DXY'))
    assert.ok(RIBBON_SYMBOLS.includes('DTWEXBGS'))
  })

  test('no two ribbon tiles carry the same label', () => {
    const labels = RIBBON_SYMBOLS.map((s) => definitionFor(s)?.shortName)
    assert.equal(new Set(labels).size, labels.length)
  })
})

describe('the demo engine and the registry agree on names', () => {
  test('a benchmark does not rename itself between demo and live data', () => {
    // Two files that exist for different reasons and describe the same
    // instruments. Nothing but this test stops them drifting, and a reader who
    // saw "NASDAQ" in demo mode and "Nasdaq 100" in live mode would reasonably
    // wonder which instrument they had been looking at.
    for (const seed of BENCHMARKS) {
      const definition = definitionFor(seed.symbol)
      if (!definition) continue
      assert.equal(
        seed.shortName,
        definition.shortName,
        `${seed.symbol} short name differs between the demo seed and the registry`,
      )
      assert.equal(
        seed.name,
        definition.name,
        `${seed.symbol} name differs between the demo seed and the registry`,
      )
    }
  })

  test('every ribbon symbol has a demo seed, so demo mode is not full of holes', () => {
    const seeded = new Set(BENCHMARKS.map((b) => b.symbol))
    for (const symbol of RIBBON_SYMBOLS) {
      assert.ok(seeded.has(symbol), `${symbol} has no demo seed`)
    }
  })
})

describe('every registered instrument is documented well enough to audit', () => {
  test('each one says what it actually is', () => {
    for (const definition of INSTRUMENTS) {
      assert.ok(definition.definition.length > 60, `${definition.symbol} has no usable definition`)
      assert.ok(definition.shortName.length > 0, definition.symbol)
      assert.ok(definition.currency.length === 3, definition.symbol)
    }
  })

  test('no symbol is registered twice', () => {
    const symbols = INSTRUMENTS.map((d) => d.symbol)
    assert.equal(new Set(symbols).size, symbols.length)
  })

  test('a routed instrument names what to ask its provider for', () => {
    for (const definition of INSTRUMENTS) {
      if (definition.route !== 'fred') continue
      assert.ok(definition.providerSymbol, `${definition.symbol} has no FRED series id`)
    }
  })
})
