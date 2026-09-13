/**
 * Demo market-data provider.
 *
 * Reads the generated world and shapes it into the domain model. Every value
 * it returns carries `quality: 'demo'` provenance, which is what drives the
 * DEMO badges throughout the interface.
 */

import type {
  HeatMapNode,
  Instrument,
  MarketBreadth,
  MarketStatus,
  Mover,
  MoverCategory,
  PriceSeries,
  Quote,
  QuoteWithSpark,
  SectorPerformance,
  Timeframe,
  Bar,
} from '../../domain/types.ts'
import { demoProvenance } from '../../domain/provenance.ts'
import type { HealthReport, MarketDataProvider, ProviderIdentity } from '../types.ts'
import {
  allCharacters,
  BENCHMARK_BY_SYMBOL,
  characterOf,
  instrumentOf,
  SECTORS,
  type CompanyCharacter,
} from './universe.ts'
import {
  averageVolume,
  currentSession,
  dailyVolume,
  getWorld,
  intraday,
  sharesOutstanding,
  week52Range,
  type World,
} from './world.ts'
import { round } from './random.ts'

const IDENTITY: ProviderIdentity = {
  id: 'demo',
  name: 'LES Demo Engine',
  isDemo: true,
  attribution: 'Synthetic data generated locally. Not market data.',
}

/** How many trading days each timeframe covers. */
const TIMEFRAME_DAYS: Record<Exclude<Timeframe, '1D' | 'YTD'>, number> = {
  '5D': 5,
  '1M': 22,
  '6M': 126,
  '1Y': 252,
  '5Y': 1260,
  MAX: 1300,
}

export class DemoMarketDataProvider implements MarketDataProvider {
  readonly identity = IDENTITY

  async health(): Promise<HealthReport> {
    return {
      ok: true,
      checkedAt: new Date().toISOString(),
      message: 'Demo engine always available.',
    }
  }

  async quotes(symbols: readonly string[]): Promise<Quote[]> {
    const world = getWorld()
    return symbols
      .map((s) => this.buildQuote(world, s.toUpperCase()))
      .filter((q): q is Quote => q !== null)
  }

  async strip(symbols: readonly string[]): Promise<QuoteWithSpark[]> {
    const world = getWorld()
    const out: QuoteWithSpark[] = []
    for (const raw of symbols) {
      const symbol = raw.toUpperCase()
      const quote = this.buildQuote(world, symbol)
      if (!quote) continue
      const closes = world.closes.get(symbol) ?? []
      // Thirty sessions is enough to read a trend in twelve pixels of height.
      const spark = closes.slice(-30)
      out.push({ ...quote, spark })
    }
    return out
  }

  async series(symbol: string, timeframe: Timeframe): Promise<PriceSeries> {
    const world = getWorld()
    const key = symbol.toUpperCase()
    const closes = world.closes.get(key)
    const move = world.moves.get(key)

    if (!closes || !move) {
      return {
        symbol: key,
        timeframe,
        bars: [],
        provenance: demoProvenance(`series:${key}:${timeframe}`, new Date().toISOString()),
      }
    }

    const bars: Bar[] =
      timeframe === '1D'
        ? intraday(key, move.close, move.previousClose).map((b) => ({
            t: b.t,
            o: b.o,
            h: b.h,
            l: b.l,
            c: b.c,
            v: b.v,
          }))
        : this.dailyBars(world, key, closes, timeframe)

    return {
      symbol: key,
      timeframe,
      bars,
      baseline: timeframe === '1D' ? move.previousClose : (bars[0]?.c ?? move.previousClose),
      provenance: demoProvenance(
        `series:${key}:${timeframe}`,
        new Date(bars[bars.length - 1]?.t ?? Date.now()).toISOString(),
      ),
    }
  }

  async movers(category: MoverCategory, limit = 8): Promise<Mover[]> {
    const world = getWorld()
    const rows: Mover[] = []

    for (const character of allCharacters()) {
      const move = world.moves.get(character.symbol)
      if (!move) continue
      rows.push({
        symbol: character.symbol,
        name: character.name,
        last: move.close,
        change: round(move.close - move.previousClose, 2),
        changePct: round(move.changePct, 2),
        volume: dailyVolume(character.symbol, move.changePct),
      })
    }

    switch (category) {
      case 'gainers':
        rows.sort((a, b) => b.changePct - a.changePct)
        break
      case 'losers':
        rows.sort((a, b) => a.changePct - b.changePct)
        break
      case 'active':
        rows.sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0))
        break
    }

    return rows.slice(0, limit)
  }

  async sectors(): Promise<SectorPerformance[]> {
    const world = getWorld()
    const characters = allCharacters()
    const totalSize = characters.reduce((acc, c) => acc + c.size, 0)

    return SECTORS.map((sector) => {
      const members = characters.filter((c) => c.sector.key === sector.key)
      const ranked = members
        .map((m) => ({
          symbol: m.symbol,
          changePct: round(world.moves.get(m.symbol)?.changePct ?? 0, 2),
        }))
        .sort((a, b) => b.changePct - a.changePct)

      return {
        key: sector.key,
        name: sector.name,
        changePct: round(world.sectorMoves.get(sector.key) ?? 0, 2),
        weight: members.reduce((acc, m) => acc + m.size, 0) / totalSize,
        leaders: ranked.slice(0, 2),
        laggards: ranked.slice(-2).reverse(),
      }
    }).sort((a, b) => b.changePct - a.changePct)
  }

  async heatmap(level: 'sector' | 'industry' | 'constituent'): Promise<HeatMapNode> {
    const world = getWorld()
    const characters = allCharacters()
    const totalSize = characters.reduce((acc, c) => acc + c.size, 0)

    const buildConstituents = (members: readonly CompanyCharacter[]): HeatMapNode[] =>
      members
        .map((m) => ({
          key: m.symbol,
          label: m.symbol,
          sublabel: m.name,
          value: m.size,
          changePct: round(world.moves.get(m.symbol)?.changePct ?? 0, 2),
        }))
        .sort((a, b) => b.value - a.value)

    const sectorNodes: HeatMapNode[] = SECTORS.map((sector) => {
      const members = characters.filter((c) => c.sector.key === sector.key)
      const weight = members.reduce((acc, m) => acc + m.size, 0)
      const changePct = round(world.sectorMoves.get(sector.key) ?? 0, 2)

      let children: HeatMapNode[] | undefined
      if (level === 'constituent') {
        children = buildConstituents(members)
      } else if (level === 'industry') {
        const byIndustry = new Map<string, CompanyCharacter[]>()
        for (const m of members) {
          const list = byIndustry.get(m.industry) ?? []
          list.push(m)
          byIndustry.set(m.industry, list)
        }
        children = [...byIndustry.entries()]
          .map(([industry, group]) => {
            const w = group.reduce((acc, g) => acc + g.size, 0)
            const move = group.reduce(
              (acc, g) => acc + (world.moves.get(g.symbol)?.changePct ?? 0) * g.size,
              0,
            )
            return {
              key: `${sector.key}:${industry}`,
              label: industry,
              value: w,
              changePct: round(w > 0 ? move / w : 0, 2),
            }
          })
          .sort((a, b) => b.value - a.value)
      }

      return {
        key: sector.key,
        label: sector.name,
        value: weight,
        changePct,
        ...(children ? { children } : {}),
      }
    }).sort((a, b) => b.value - a.value)

    return {
      key: 'market',
      label: 'S&P 500 (demo universe)',
      value: totalSize,
      changePct: round(world.moves.get('SPX')?.changePct ?? 0, 2),
      children: sectorNodes,
    }
  }

  async status(): Promise<MarketStatus> {
    const session = currentSession()
    const label: Record<typeof session, string> = {
      pre: 'Pre-market',
      open: 'Market open',
      post: 'After hours',
      closed: 'Market closed',
    }
    return {
      session,
      nextChangeAt: nextBoundary(session),
      label: label[session],
      provenance: demoProvenance('market-status', new Date().toISOString()),
    }
  }

  async breadth(): Promise<MarketBreadth> {
    const world = getWorld()
    const characters = allCharacters()
    const totalSize = characters.reduce((acc, c) => acc + c.size, 0)
    const advancingSize = characters
      .filter((c) => (world.moves.get(c.symbol)?.changePct ?? 0) > 0.02)
      .reduce((acc, c) => acc + c.size, 0)

    return {
      ...world.breadth,
      advancingWeightPct: totalSize > 0 ? round((advancingSize / totalSize) * 100, 1) : 0,
    }
  }

  async search(query: string, limit = 8): Promise<Instrument[]> {
    const q = query.trim().toUpperCase()
    if (!q) return []
    const scored: Array<{ instrument: Instrument; score: number }> = []

    for (const character of allCharacters()) {
      const symbolMatch = character.symbol.startsWith(q)
      const nameMatch = character.name.toUpperCase().includes(q)
      if (!symbolMatch && !nameMatch) continue
      scored.push({
        instrument: instrumentOf(character.symbol) as Instrument,
        score: symbolMatch ? (character.symbol === q ? 0 : 1) : 2,
      })
    }

    for (const [symbol, seed] of BENCHMARK_BY_SYMBOL) {
      if (symbol.startsWith(q) || seed.name.toUpperCase().includes(q)) {
        const instrument = instrumentOf(symbol)
        if (instrument) scored.push({ instrument, score: symbol === q ? 0 : 1.5 })
      }
    }

    return scored
      .sort((a, b) => a.score - b.score || a.instrument.symbol.localeCompare(b.instrument.symbol))
      .slice(0, limit)
      .map((s) => s.instrument)
  }

  async resolve(symbol: string): Promise<Instrument | null> {
    return instrumentOf(symbol)
  }

  // ---------------------------------------------------------------------------

  private buildQuote(world: World, symbol: string): Quote | null {
    const move = world.moves.get(symbol)
    if (!move) return null

    const closes = world.closes.get(symbol) ?? []
    const character = characterOf(symbol)
    const benchmark = BENCHMARK_BY_SYMBOL.get(symbol)
    const decimals = benchmark?.decimals ?? 2

    const change = round(move.close - move.previousClose, decimals)
    // Indices and commodities get a session path too — otherwise the day's
    // high, low and open would collapse onto the last price.
    const bars = intraday(symbol, move.close, move.previousClose)
    const dayHigh = bars.length ? round(Math.max(...bars.map((b) => b.h)), decimals) : move.close
    const dayLow = bars.length ? round(Math.min(...bars.map((b) => b.l)), decimals) : move.close
    const open = bars.length ? (bars[0] as { o: number }).o : move.previousClose

    const marketCap = character ? round(move.close * sharesOutstanding(character), 0) : undefined
    const volume = character ? dailyVolume(symbol, move.changePct) : undefined

    return {
      symbol,
      last: round(move.close, decimals),
      change,
      changePct: round(move.changePct, 2),
      open: round(open, decimals),
      high: dayHigh,
      low: dayLow,
      previousClose: round(move.previousClose, decimals),
      ...(volume !== undefined ? { volume, avgVolume: averageVolume(symbol) } : {}),
      ...(marketCap !== undefined ? { marketCap } : {}),
      dayRange: [dayLow, dayHigh],
      week52Range: week52Range(closes),
      currency: 'USD',
      provenance: demoProvenance(
        symbol,
        new Date().toISOString(),
        'Synthetic quote. Generated deterministically; it is not a market price.',
      ),
    }
  }

  private dailyBars(
    world: World,
    symbol: string,
    closes: readonly number[],
    timeframe: Timeframe,
  ): Bar[] {
    const count =
      timeframe === 'YTD'
        ? ytdTradingDays(world)
        : (TIMEFRAME_DAYS[timeframe as keyof typeof TIMEFRAME_DAYS] ?? 252)

    const slice = closes.slice(-count)
    const days = world.days.slice(-count)
    const character = characterOf(symbol)
    const benchmark = BENCHMARK_BY_SYMBOL.get(symbol)
    const decimals = benchmark?.decimals ?? 2

    return slice.map((close, i) => {
      const prev = i === 0 ? close : (slice[i - 1] as number)
      const spread = Math.abs(close - prev) * 0.9 + close * 0.0035
      const day = days[i] as Date
      const o = round(prev + (close - prev) * 0.25, decimals)
      return {
        t: day.getTime(),
        o,
        h: round(Math.max(o, close) + spread * 0.5, decimals),
        l: round(Math.min(o, close) - spread * 0.5, decimals),
        c: round(close, decimals),
        ...(character
          ? { v: dailyVolume(symbol, prev === 0 ? 0 : ((close - prev) / prev) * 100, day) }
          : {}),
      }
    })
  }
}

function ytdTradingDays(world: World): number {
  const year = new Date().getUTCFullYear()
  let count = 0
  for (let i = world.days.length - 1; i >= 0; i--) {
    if ((world.days[i] as Date).getUTCFullYear() !== year) break
    count++
  }
  return Math.max(2, count)
}

function nextBoundary(session: ReturnType<typeof currentSession>): string {
  const now = new Date()
  const next = new Date(now)
  // Approximate: boundaries are stated in ET and rendered in the user's zone.
  const hoursAhead: Record<typeof session, number> = { pre: 1, open: 4, post: 2, closed: 12 }
  next.setHours(next.getHours() + hoursAhead[session])
  return next.toISOString()
}

export const demoMarketProvider = new DemoMarketDataProvider()
