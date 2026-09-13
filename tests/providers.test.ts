/**
 * Provider tests.
 *
 * Two contracts are under test.
 *
 * First, the provider interface: every response carries honest provenance,
 * unknown symbols are tolerated, and the registry degrades visibly rather
 * than silently when a live provider fails.
 *
 * Second — and this is the one that makes the demo engine worth having — the
 * synthetic world must be internally consistent. The index move has to equal
 * the weighted sum of its constituents, the yield curve has to agree with the
 * ten-year on the market strip, and cash flow has to tie to the accrual
 * statements. Data that contradicts itself between panels is what makes a
 * demonstration look broken.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { demoMarketProvider } from '../src/providers/demo/market.ts'
import { demoMacroProvider } from '../src/providers/demo/macro.ts'
import { demoFundamentalsProvider } from '../src/providers/demo/fundamentals.ts'
import { demoNewsProvider } from '../src/providers/demo/news.ts'
import { demoFilingsProvider } from '../src/providers/demo/filings.ts'
import { demoAIProvider } from '../src/providers/demo/narrative.ts'
import { TREASURY_TENORS } from '../src/domain/types.ts'
import { ProviderRegistry, type RegistryConfig } from '../src/providers/registry.ts'
import { ProviderError } from '../src/providers/types.ts'
import { getWorld, resetWorld } from '../src/providers/demo/world.ts'
import { allCharacters } from '../src/providers/demo/universe.ts'
import { freeCashFlow } from '../src/calc/metrics.ts'
import { isDemo } from '../src/domain/provenance.ts'

describe('demo market provider', () => {
  test('identifies itself as synthetic', () => {
    assert.equal(demoMarketProvider.identity.isDemo, true)
  })

  test('every quote carries demo provenance', async () => {
    const quotes = await demoMarketProvider.quotes(['SPX', 'CAT', 'AAPL'])
    assert.equal(quotes.length, 3)
    for (const quote of quotes) {
      assert.equal(quote.provenance.quality, 'demo')
      assert.ok(isDemo(quote.provenance))
      assert.ok(quote.provenance.note?.toLowerCase().includes('not a market price'))
    }
  })

  test('unknown symbols are skipped, not faked', async () => {
    const quotes = await demoMarketProvider.quotes(['CAT', 'NOTREAL'])
    assert.equal(quotes.length, 1)
    assert.equal(quotes[0]?.symbol, 'CAT')
  })

  test('quote internals are coherent', async () => {
    const quotes = await demoMarketProvider.quotes(['CAT'])
    const quote = quotes[0]
    assert.ok(quote)
    assert.ok(quote.high !== undefined && quote.low !== undefined)
    assert.ok(quote.high >= quote.low, 'the session high cannot be below the low')
    assert.ok(quote.last >= quote.low && quote.last <= quote.high, 'last must sit inside the range')
    assert.ok(quote.week52Range)
    assert.ok(
      quote.last >= (quote.week52Range as [number, number])[0] * 0.999 &&
        quote.last <= (quote.week52Range as [number, number])[1] * 1.001,
      'the price must sit inside its own 52-week range',
    )
  })

  test('change and percentage change agree with the previous close', async () => {
    const quotes = await demoMarketProvider.quotes(['CAT', 'MSFT', 'XOM'])
    for (const quote of quotes) {
      const previous = quote.previousClose as number
      assert.ok(
        Math.abs(quote.last - previous - quote.change) < 0.02,
        `${quote.symbol} change mismatch`,
      )
      const impliedPct = (quote.change / previous) * 100
      assert.ok(Math.abs(impliedPct - quote.changePct) < 0.05, `${quote.symbol} percent mismatch`)
    }
  })

  test('the strip returns a spark series alongside each quote', async () => {
    const strip = await demoMarketProvider.strip(['SPX', 'US10Y'])
    assert.equal(strip.length, 2)
    for (const entry of strip) {
      assert.ok(entry.spark.length > 10)
      assert.ok(entry.spark.every((v) => Number.isFinite(v)))
    }
  })

  test('series bars are chronological and internally valid', async () => {
    for (const timeframe of ['1D', '1M', '1Y', '5Y'] as const) {
      const series = await demoMarketProvider.series('CAT', timeframe)
      assert.ok(series.bars.length > 1, `${timeframe} returned no bars`)
      for (let i = 1; i < series.bars.length; i++) {
        assert.ok(
          (series.bars[i] as { t: number }).t > (series.bars[i - 1] as { t: number }).t,
          `${timeframe} bars are not in time order`,
        )
      }
      for (const bar of series.bars) {
        assert.ok(bar.h >= bar.l, 'high below low')
        assert.ok(bar.h >= bar.c && bar.h >= bar.o, 'close or open above the high')
        assert.ok(bar.l <= bar.c && bar.l <= bar.o, 'close or open below the low')
      }
    }
  })

  test('longer timeframes carry more history', async () => {
    const month = await demoMarketProvider.series('CAT', '1M')
    const year = await demoMarketProvider.series('CAT', '1Y')
    assert.ok(year.bars.length > month.bars.length)
  })

  test('an unknown symbol yields an empty series rather than throwing', async () => {
    const series = await demoMarketProvider.series('NOTREAL', '1Y')
    assert.deepEqual(series.bars, [])
  })

  test('movers are sorted by their category', async () => {
    const gainers = await demoMarketProvider.movers('gainers', 5)
    const losers = await demoMarketProvider.movers('losers', 5)
    const active = await demoMarketProvider.movers('active', 5)

    for (let i = 1; i < gainers.length; i++) {
      assert.ok(
        (gainers[i - 1] as { changePct: number }).changePct >=
          (gainers[i] as { changePct: number }).changePct,
      )
    }
    for (let i = 1; i < losers.length; i++) {
      assert.ok(
        (losers[i - 1] as { changePct: number }).changePct <=
          (losers[i] as { changePct: number }).changePct,
      )
    }
    for (let i = 1; i < active.length; i++) {
      assert.ok((active[i - 1]?.volume ?? 0) >= (active[i]?.volume ?? 0))
    }
  })

  test('sector weights sum to one', async () => {
    const sectors = await demoMarketProvider.sectors()
    const total = sectors.reduce((acc, s) => acc + s.weight, 0)
    assert.ok(Math.abs(total - 1) < 1e-9, `sector weights summed to ${total}`)
  })

  test('search matches on symbol and on name', async () => {
    const bySymbol = await demoMarketProvider.search('CAT')
    assert.equal(bySymbol[0]?.symbol, 'CAT', 'an exact ticker match ranks first')

    const byName = await demoMarketProvider.search('Caterpillar')
    assert.ok(byName.some((i) => i.symbol === 'CAT'))

    assert.deepEqual(await demoMarketProvider.search(''), [])
  })

  test('heat map granularity changes the tree depth', async () => {
    const sector = await demoMarketProvider.heatmap('sector')
    const constituent = await demoMarketProvider.heatmap('constituent')
    assert.ok((sector.children?.length ?? 0) > 5)
    assert.equal(sector.children?.[0]?.children, undefined, 'sector level is flat')
    assert.ok((constituent.children?.[0]?.children?.length ?? 0) > 0, 'constituent level nests')
  })
})

describe('the synthetic world is self-consistent', () => {
  test('the index move equals the weighted constituent move', async () => {
    const heatmap = await demoMarketProvider.heatmap('sector')
    const children = heatmap.children ?? []
    const totalWeight = children.reduce((acc, c) => acc + c.value, 0)
    const weighted = children.reduce((acc, c) => acc + c.changePct * c.value, 0) / totalWeight

    assert.ok(
      Math.abs(weighted - heatmap.changePct) < 0.05,
      `heat map root says ${heatmap.changePct}% but its blocks weight to ${weighted.toFixed(3)}%`,
    )
  })

  test('sector performance agrees with the heat map', async () => {
    const sectors = await demoMarketProvider.sectors()
    const heatmap = await demoMarketProvider.heatmap('sector')
    for (const sector of sectors) {
      const block = heatmap.children?.find((c) => c.key === sector.key)
      assert.ok(block, `${sector.key} missing from the heat map`)
      assert.ok(
        Math.abs(block.changePct - sector.changePct) < 0.02,
        `${sector.key}: table ${sector.changePct}% vs heat map ${block.changePct}%`,
      )
    }
  })

  test('breadth counts the whole equity universe', async () => {
    const breadth = await demoMarketProvider.breadth()
    const total = breadth.advancers + breadth.decliners + breadth.unchanged
    assert.equal(total, allCharacters().length)
    assert.ok(breadth.advancingWeightPct >= 0 && breadth.advancingWeightPct <= 100)
  })

  test('the yield curve agrees with the ten-year on the market strip', async () => {
    const [strip] = await demoMarketProvider.strip(['US10Y'])
    const curve = await demoMacroProvider.yieldCurve(['1D'])
    const tenYear = curve.current.points.find((p) => p.tenor === '10Y')

    assert.ok(strip && tenYear)
    assert.ok(
      Math.abs(strip.last - tenYear.yield) < 0.05,
      `strip says ${strip.last}% and the curve says ${tenYear.yield}% — the same number in two panels`,
    )
  })

  test('the macro ten-year series agrees with the curve', async () => {
    const series = await demoMacroProvider.series('DGS10')
    const curve = await demoMacroProvider.yieldCurve([])
    const tenYear = curve.current.points.find((p) => p.tenor === '10Y')

    assert.ok(series.latest && tenYear)
    assert.ok(
      Math.abs(series.latest.value - tenYear.yield) < 0.05,
      `catalogue says ${series.latest.value}% and the curve says ${tenYear.yield}%`,
    )
  })

  test('the world is stable within a session', () => {
    const first = getWorld()
    const second = getWorld()
    assert.equal(first.key, second.key)
    assert.equal(first.moves.get('SPX')?.close, second.moves.get('SPX')?.close)
  })

  test('regenerating produces the same world for the same day', () => {
    const before = getWorld().moves.get('CAT')?.close
    resetWorld()
    const after = getWorld().moves.get('CAT')?.close
    assert.equal(before, after, 'the demo world must be deterministic across restarts')
  })
})

describe('demo macro provider', () => {
  test('the catalogue covers every category', async () => {
    for (const category of [
      'rates',
      'inflation',
      'growth',
      'labor',
      'commodities',
      'fx',
      'liquidity',
    ] as const) {
      const series = await demoMacroProvider.catalogue(category)
      assert.ok(series.length > 0, `${category} has no series`)
      for (const entry of series) assert.equal(entry.meta.category, category)
    }
  })

  test('observations are chronological and finite', async () => {
    const catalogue = await demoMacroProvider.catalogue()
    for (const series of catalogue) {
      assert.ok(series.observations.length > 1, `${series.meta.id} has no history`)
      for (let i = 1; i < series.observations.length; i++) {
        assert.ok(
          (series.observations[i] as { date: string }).date >
            (series.observations[i - 1] as { date: string }).date,
          `${series.meta.id} observations are out of order`,
        )
      }
      for (const observation of series.observations) {
        assert.ok(Number.isFinite(observation.value), `${series.meta.id} has a non-finite value`)
      }
    }
  })

  test('no series drifts to an absurd level', async () => {
    // The regression this guards: a backwards random walk with mean reversion
    // diverges exponentially into the past and produces year-over-year changes
    // in the thousands of percentage points.
    const catalogue = await demoMacroProvider.catalogue()
    for (const series of catalogue) {
      const values = series.observations.map((o) => o.value)
      const latest = series.latest?.value ?? 0
      const spread = Math.max(...values) - Math.min(...values)
      const scale = Math.max(Math.abs(latest), 1)
      assert.ok(
        spread < scale * 4 + 400,
        `${series.meta.id} ranges ${spread.toFixed(1)} around a level of ${latest} — the generator is diverging`,
      )
      if (series.yoy !== null) {
        assert.ok(
          Math.abs(series.yoy) < scale * 3 + 300,
          `${series.meta.id} reports a year-over-year change of ${series.yoy}`,
        )
      }
    }
  })

  test('percentage series stay non-negative', async () => {
    for (const id of ['CPIAUCSL', 'UNRATE', 'DGS10', 'FEDFUNDS']) {
      const series = await demoMacroProvider.series(id)
      for (const observation of series.observations) {
        assert.ok(observation.value >= 0, `${id} went negative at ${observation.date}`)
      }
    }
  })

  test('an unknown series id throws rather than inventing data', async () => {
    await assert.rejects(() => demoMacroProvider.series('NOT_A_SERIES'))
  })

  test('the curve is ordered by maturity and plausibly shaped', async () => {
    const curve = await demoMacroProvider.yieldCurve(['1D', '1W', '1M', '1Y'])
    // Every official Treasury tenor, so the demo engine exercises the same
    // layout the live feed will rather than a shorter one that always fits.
    assert.equal(curve.current.points.length, TREASURY_TENORS.length)
    for (let i = 1; i < curve.current.points.length; i++) {
      assert.ok(
        (curve.current.points[i] as { years: number }).years >
          (curve.current.points[i - 1] as { years: number }).years,
      )
    }
    for (const point of curve.current.points) {
      assert.ok(
        point.yield > 0 && point.yield < 12,
        `${point.tenor} at ${point.yield}% is implausible`,
      )
    }
    for (const key of ['1D', '1W', '1M', '1Y'] as const) {
      assert.ok(curve.comparisons[key], `${key} comparison missing`)
    }

    // Spreads travel with the curve that produced them, and are calculations.
    assert.ok(curve.spreads?.length)
    assert.ok(curve.spreads?.every((s) => s.provenance.quality === 'calculated'))
  })
})

describe('demo fundamentals provider', () => {
  test('operating cash flow ties to the accrual statements', async () => {
    const fundamentals = await demoFundamentalsProvider.fundamentals('CAT')
    const annual = fundamentals.periods.filter((p) => p.period.type === 'annual')

    for (let i = 1; i < annual.length; i++) {
      const current = annual[i]
      const prior = annual[i - 1]
      assert.ok(current && prior)

      const wc = (p: typeof current): number =>
        (p.accountsReceivable ?? 0) + (p.inventory ?? 0) - (p.accountsPayable ?? 0)

      const expected =
        (current.netIncome ?? 0) +
        (current.depreciationAmortisation ?? 0) +
        (current.stockBasedCompensation ?? 0) -
        (wc(current) - wc(prior))

      assert.ok(
        Math.abs((current.operatingCashFlow ?? 0) - expected) < 2,
        `${current.period.label}: operating cash flow does not reconcile to the accrual statements`,
      )
    }
  })

  test('free cash flow equals operating cash flow less capital expenditure', async () => {
    const fundamentals = await demoFundamentalsProvider.fundamentals('DE')
    for (const period of fundamentals.periods) {
      const expected = freeCashFlow(period.operatingCashFlow, period.capitalExpenditures)
      assert.ok(expected !== null)
      assert.ok(
        Math.abs((period.freeCashFlow ?? 0) - expected) < 2,
        `${period.period.label} FCF mismatch`,
      )
    }
  })

  test('gross profit ties to revenue and cost of revenue', async () => {
    const fundamentals = await demoFundamentalsProvider.fundamentals('MSFT')
    for (const period of fundamentals.periods) {
      const implied = (period.revenue ?? 0) - (period.costOfRevenue ?? 0)
      assert.ok(
        Math.abs((period.grossProfit ?? 0) - implied) < 2,
        `${period.period.label} gross profit mismatch`,
      )
    }
  })

  test('the balance sheet balances to within rounding', async () => {
    const fundamentals = await demoFundamentalsProvider.fundamentals('AAPL')
    for (const period of fundamentals.periods) {
      const assets = period.totalAssets ?? 0
      const liabilitiesAndEquity = (period.totalLiabilities ?? 0) + (period.totalEquity ?? 0)
      assert.ok(
        Math.abs(assets - liabilitiesAndEquity) < Math.max(2, assets * 1e-6),
        `${period.period.label}: assets ${assets} vs liabilities and equity ${liabilitiesAndEquity}`,
      )
    }
  })

  test('TTM sums flows but takes balance-sheet lines point-in-time', async () => {
    const fundamentals = await demoFundamentalsProvider.fundamentals('CAT')
    const quarters = fundamentals.periods.filter((p) => p.period.type === 'quarterly')
    const last4 = quarters.slice(-4)
    const ttm = fundamentals.ttm
    assert.ok(ttm)

    const summedRevenue = last4.reduce((acc, p) => acc + (p.revenue ?? 0), 0)
    assert.ok(
      Math.abs((ttm.revenue ?? 0) - summedRevenue) < 2,
      'revenue is a flow and must be summed',
    )

    assert.equal(
      ttm.totalAssets,
      last4[3]?.totalAssets,
      'total assets is a level and must come from the latest quarter, not a sum of four',
    )
  })

  test('valuation multiples reconcile with price and earnings', async () => {
    const fundamentals = await demoFundamentalsProvider.fundamentals('CAT')
    const [quote] = await demoMarketProvider.quotes(['CAT'])
    assert.ok(quote && fundamentals.ttm)

    const eps = fundamentals.ttm.epsDiluted as number
    const pe = fundamentals.valuation.peTrailing as number
    assert.ok(Math.abs(quote.last / eps - pe) < 0.2, 'P/E must equal price divided by trailing EPS')

    const impliedCap = quote.last * (fundamentals.ttm.sharesDiluted as number)
    assert.ok(
      Math.abs(impliedCap - (fundamentals.valuation.marketCap as number)) / impliedCap < 0.05,
      'market cap must equal price times shares',
    )
  })

  test('an unknown company throws rather than inventing statements', async () => {
    await assert.rejects(() => demoFundamentalsProvider.fundamentals('NOTREAL'))
  })

  test('statements carry demo provenance throughout', async () => {
    const fundamentals = await demoFundamentalsProvider.fundamentals('CAT')
    assert.ok(isDemo(fundamentals.provenance))
    for (const period of fundamentals.periods) assert.equal(period.provenance.quality, 'demo')
  })
})

describe('demo news and filings', () => {
  test('headlines are attributed to a fictional wire, never a real publisher', async () => {
    const items = await demoNewsProvider.latest({ limit: 10 })
    assert.ok(items.length > 0)
    for (const item of items) {
      assert.equal(item.source, 'LES Demo Wire')
      assert.equal(item.provenance.quality, 'demo')
    }
  })

  test('headlines are ordered newest first', async () => {
    const items = await demoNewsProvider.latest({ limit: 10 })
    for (let i = 1; i < items.length; i++) {
      assert.ok(
        Date.parse((items[i - 1] as { publishedAt: string }).publishedAt) >=
          Date.parse((items[i] as { publishedAt: string }).publishedAt),
      )
    }
  })

  test('news agrees with the tape', async () => {
    const [spx] = await demoMarketProvider.quotes(['SPX'])
    const items = await demoNewsProvider.latest({ limit: 12 })
    const lead = items.find((i) => i.symbols?.includes('SPX'))
    assert.ok(lead && spx)
    const direction = spx.changePct >= 0 ? 'advances' : 'retreats'
    assert.ok(
      lead.headline.includes(direction),
      `the tape is ${spx.changePct}% but the headline reads "${lead.headline}"`,
    )
  })

  test('filings carry no document URL, because no document exists', async () => {
    const filings = await demoFilingsProvider.filings('CAT', { limit: 10 })
    assert.ok(filings.length > 0)
    for (const filing of filings) {
      assert.equal(
        filing.primaryDocumentUrl,
        undefined,
        'a link to a filing that does not exist would be worse than no link',
      )
      assert.ok(filing.provenance.note?.includes('No document exists'))
    }
  })

  test('filings are newest first and never dated in the future', async () => {
    const filings = await demoFilingsProvider.filings('CAT', { limit: 20 })
    const now = Date.now()
    for (let i = 0; i < filings.length; i++) {
      assert.ok(Date.parse(filings[i]?.filedAt as string) <= now)
      if (i > 0) {
        assert.ok(
          Date.parse(filings[i - 1]?.filedAt as string) >=
            Date.parse(filings[i]?.filedAt as string),
        )
      }
    }
  })

  test('form filtering works', async () => {
    const annual = await demoFilingsProvider.filings('CAT', { forms: ['10-K'], limit: 10 })
    assert.ok(annual.length > 0)
    for (const filing of annual) assert.equal(filing.form, '10-K')
  })
})

describe('the narrative engine', () => {
  const context = async () => {
    const strip = await demoMarketProvider.strip([
      'SPX',
      'NDX',
      'RUT',
      'DJI',
      'VIX',
      'CL',
      'GC',
      'DXY',
    ])
    const curve = await demoMacroProvider.yieldCurve(['1D'])
    return {
      asOf: new Date().toISOString(),
      indices: strip.filter((q) => ['SPX', 'NDX', 'RUT', 'DJI', 'VIX'].includes(q.symbol)),
      sectors: await demoMarketProvider.sectors(),
      rates: curve.current.points.map((p) => ({
        tenor: p.tenor,
        yield: p.yield,
        change:
          p.yield -
          (curve.comparisons['1D']?.points.find((c) => c.tenor === p.tenor)?.yield ?? p.yield),
      })),
      commodities: strip.filter((q) => ['CL', 'GC', 'DXY'].includes(q.symbol)),
      headlines: await demoNewsProvider.latest({ limit: 5 }),
    }
  }

  test('produces a headline, a body, a what-matters claim and ranked themes', async () => {
    const narrative = await demoAIProvider.narrative(await context())
    assert.ok(narrative.headline.length > 10)
    assert.ok(narrative.body.length >= 3)
    assert.ok(narrative.whatMatters.text.length > 20)
    assert.ok(narrative.themes.length > 0 && narrative.themes.length <= 5)
    narrative.themes.forEach((theme, index) => assert.equal(theme.rank, index + 1))
  })

  test('every claim declares its kind', async () => {
    const narrative = await demoAIProvider.narrative(await context())
    const kinds = new Set(['fact', 'calculation', 'interpretation', 'hypothesis'])
    for (const claim of [...narrative.body, narrative.whatMatters]) {
      assert.ok(kinds.has(claim.kind), `unknown claim kind ${claim.kind}`)
    }
  })

  test('factual claims carry the sources that ground them', async () => {
    const narrative = await demoAIProvider.narrative(await context())
    for (const claim of narrative.body) {
      if (claim.kind === 'fact' || claim.kind === 'calculation') {
        assert.ok(
          (claim.sources?.length ?? 0) > 0,
          `a ${claim.kind} claim without sources is an unsupported assertion`,
        )
      }
    }
  })

  test('interpretations state a confidence and are never presented as fact', async () => {
    const narrative = await demoAIProvider.narrative(await context())
    assert.equal(narrative.whatMatters.kind, 'interpretation')
    assert.ok(['low', 'moderate', 'high'].includes(narrative.whatMatters.confidence ?? ''))
  })

  test('the narrative states that no model produced it', async () => {
    const narrative = await demoAIProvider.narrative(await context())
    assert.ok(narrative.engine.includes('rule-based'))
    assert.ok(narrative.provenance.note?.includes('No language model'))
  })

  test('the quoted index level matches the quote it was given', async () => {
    const ctx = await context()
    const narrative = await demoAIProvider.narrative(ctx)
    const spx = ctx.indices.find((i) => i.symbol === 'SPX')
    assert.ok(spx)
    const rendered = `${Math.abs(spx.changePct).toFixed(2)}%`
    assert.ok(
      narrative.body[0]?.text.includes(rendered),
      `the briefing must quote the figure it was handed (${rendered})`,
    )
  })

  test('ask routes a bare ticker to its company page', async () => {
    const result = await demoAIProvider.ask('CAT', { asOf: new Date().toISOString() })
    assert.ok(result.actions?.some((a) => a.href === '/company/CAT'))
  })

  test('ask declines open-ended questions honestly', async () => {
    const result = await demoAIProvider.ask('What will the market do next quarter?', {
      asOf: new Date().toISOString(),
    })
    assert.ok(
      result.answer.some((c) => c.text.toLowerCase().includes('model provider')),
      'it must say what it cannot do rather than improvise an answer',
    )
  })
})

describe('provider registry', () => {
  const ALL_AUTO = {
    market: 'auto',
    fundamentals: 'auto',
    macro: 'auto',
    news: 'auto',
    filings: 'auto',
    ai: 'auto',
  } as const

  const config = (overrides: Partial<RegistryConfig> = {}): RegistryConfig => ({
    modes: { ...ALL_AUTO },
    treasuryEnabled: false,
    ...overrides,
  })

  test('falls back to demo when nothing is configured, and says why', () => {
    const registry = new ProviderRegistry(config())
    for (const slot of registry.status()) {
      assert.equal(slot.mode, 'unconfigured')
      assert.ok(
        slot.reason && slot.reason.length > 0,
        `${slot.slot} must explain why it is not live`,
      )
    }
    assert.equal(registry.allLive, false)
  })

  test('a demo-pinned slot says it was pinned, not that a key is missing', () => {
    const registry = new ProviderRegistry(
      config({
        modes: {
          market: 'demo',
          fundamentals: 'demo',
          macro: 'demo',
          news: 'demo',
          filings: 'demo',
          ai: 'demo',
        },
        fredApiKey: 'present',
      }),
    )
    const macro = registry.status().find((s) => s.slot === 'macro')
    assert.ok(macro?.reason?.includes('Pinned'))
  })

  test('a configured vendor with no adapter is reported plainly', () => {
    const registry = new ProviderRegistry(config({ marketVendor: 'someVendor' }))
    const market = registry.status().find((s) => s.slot === 'market')
    assert.ok(market?.reason?.includes('someVendor'))
    assert.ok(market?.reason?.includes('no adapter'))
  })

  test('an unconfigured slot is reported as unconfigured, not as a choice', async () => {
    // No equity vendor ships enabled, and that is a missing credential rather
    // than a preference. The two states carry different remedies.
    const registry = new ProviderRegistry(config())
    const envelope = await registry.execute('market', 'quotes:CAT', (p) => p.quotes(['CAT']))
    assert.equal(envelope.meta.mode, 'unconfigured')
    assert.equal(envelope.data.length, 1)
    assert.equal(registry.status().find((s) => s.slot === 'market')?.mode, 'unconfigured')
  })

  test('a slot pinned to demo is reported as demo', async () => {
    const registry = new ProviderRegistry(
      config({ modes: { ...ALL_AUTO, market: 'demo' as const } }),
    )
    const envelope = await registry.execute('market', 'quotes:CAT', (p) => p.quotes(['CAT']))
    assert.equal(envelope.meta.mode, 'demo')
  })

  test('a live provider failure degrades visibly rather than silently', async () => {
    const registry = new ProviderRegistry(config({ fredApiKey: 'test-key' }))
    assert.equal(registry.status().find((s) => s.slot === 'macro')?.mode, 'live')

    const envelope = await registry.execute('macro', 'yieldCurve', async (provider) => {
      if (provider.identity.id === 'demo') return provider.yieldCurve()
      throw new ProviderError({
        code: 'test',
        message: 'upstream unavailable',
        provider: 'FRED',
        impact: 'Macro data is stale.',
      })
    })

    assert.equal(
      envelope.meta.mode,
      'degraded',
      'substituting demo data unlabelled would be the worst outcome',
    )
    assert.ok(envelope.meta.degradedReason?.includes('upstream unavailable'))
    assert.ok(envelope.data.current.points.length > 0, 'the panel still gets something to render')

    const macro = registry.status().find((s) => s.slot === 'macro')
    assert.equal(macro?.mode, 'degraded')
    assert.ok(macro?.lastError?.message.includes('upstream unavailable'))
  })

  test('a recovered provider returns to live', async () => {
    const registry = new ProviderRegistry(config({ fredApiKey: 'test-key' }))
    await registry.execute('macro', 'yieldCurve', async (provider) => {
      if (provider.identity.id === 'demo') return provider.yieldCurve()
      throw new Error('down')
    })
    assert.equal(registry.status().find((s) => s.slot === 'macro')?.mode, 'degraded')

    await registry.execute('macro', 'yieldCurve', async () => ({
      current: {
        date: '',
        points: [],
        provenance: {
          provider: 'FRED',
          source: 's',
          retrievedAt: '',
          asOf: '',
          quality: 'eod' as const,
        },
      },
      comparisons: {},
    }))
    assert.equal(registry.status().find((s) => s.slot === 'macro')?.mode, 'live')
  })
})
