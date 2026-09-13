/**
 * The demo world generator.
 *
 * One coherent synthetic market rather than a pile of unrelated random
 * numbers. A single market factor drives the session; every instrument is
 * that factor scaled by its beta plus its own idiosyncratic move. Sector
 * performance is the weighted aggregate of its constituents, the index is the
 * weighted aggregate of everything, and the heat map, movers list and
 * narrative all read from the same source.
 *
 * That coherence is the whole point. Data that contradicts itself between
 * panels is what makes a demo look like a mock-up.
 */

import {
  allCharacters,
  BENCHMARK_BY_SYMBOL,
  characterOf,
  SECTORS,
  type CompanyCharacter,
} from './universe.ts'
import { rng, round } from './random.ts'

const TRADING_DAYS_PER_YEAR = 252

// -----------------------------------------------------------------------------
// Calendar
// -----------------------------------------------------------------------------

function isWeekend(d: Date): boolean {
  const day = d.getUTCDay()
  return day === 0 || day === 6
}

/** Trading days ending at (and including) `end`, oldest first. */
export function tradingDays(count: number, end: Date = new Date()): Date[] {
  const days: Date[] = []
  const cursor = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate()))
  while (days.length < count) {
    if (!isWeekend(cursor)) days.unshift(new Date(cursor))
    cursor.setUTCDate(cursor.getUTCDate() - 1)
  }
  return days
}

const etFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  hour: 'numeric',
  minute: 'numeric',
  weekday: 'short',
  hour12: false,
})

/** Current New York wall-clock parts — the demo market keeps US hours. */
export function newYorkParts(now: Date = new Date()): {
  hour: number
  minute: number
  weekday: string
} {
  const parts = etFormatter.formatToParts(now)
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? '0'
  return {
    hour: Number(get('hour')) % 24,
    minute: Number(get('minute')),
    weekday: get('weekday'),
  }
}

export type Session = 'pre' | 'open' | 'post' | 'closed'

export function currentSession(now: Date = new Date()): Session {
  const { hour, minute, weekday } = newYorkParts(now)
  if (weekday === 'Sat' || weekday === 'Sun') return 'closed'
  const minutes = hour * 60 + minute
  if (minutes >= 4 * 60 && minutes < 9 * 60 + 30) return 'pre'
  if (minutes >= 9 * 60 + 30 && minutes < 16 * 60) return 'open'
  if (minutes >= 16 * 60 && minutes < 20 * 60) return 'post'
  return 'closed'
}

/** How far through the 09:30–16:00 session we are, 0..1. */
export function sessionProgress(now: Date = new Date()): number {
  const { hour, minute, weekday } = newYorkParts(now)
  if (weekday === 'Sat' || weekday === 'Sun') return 1
  const minutes = hour * 60 + minute
  const open = 9 * 60 + 30
  const close = 16 * 60
  if (minutes <= open) return 0
  if (minutes >= close) return 1
  return (minutes - open) / (close - open)
}

// -----------------------------------------------------------------------------
// The market factor
// -----------------------------------------------------------------------------

/**
 * Daily returns of the broad market, in percent, oldest first.
 *
 * Two features make this read like a market rather than like noise:
 * volatility clustering (a high-vol day makes the next day more volatile) and
 * mild mean reversion after large moves.
 */
function marketFactorReturns(days: readonly Date[]): number[] {
  const out: number[] = []
  let vol = 0.62 // daily percent standard deviation in a calm regime
  let previous = 0

  for (const day of days) {
    const r = rng(`market:${day.toISOString().slice(0, 10)}`)
    // Vol clusters: drift the regime slowly, occasionally spike it.
    vol = vol * 0.94 + r.range(0.42, 0.78) * 0.06
    if (r.chance(0.02)) vol *= r.range(1.7, 2.9)
    vol = Math.min(vol, 3.2)

    const drift = 0.032 // ~8%/yr
    const shock = r.gauss(0, vol)
    const reversion = -0.18 * previous
    const value = round(drift + shock + reversion, 4)
    out.push(value)
    previous = value
  }
  return out
}

// -----------------------------------------------------------------------------
// The world
// -----------------------------------------------------------------------------

export interface DailyMove {
  symbol: string
  /** Percent change on the session. */
  changePct: number
  close: number
  previousClose: number
}

export interface World {
  /** Date key the world was generated for. */
  key: string
  days: Date[]
  marketReturns: number[]
  /** Today's market factor move, in percent. */
  marketToday: number
  /** Closes by symbol, oldest first, aligned to `days`. */
  closes: Map<string, number[]>
  moves: Map<string, DailyMove>
  sectorMoves: Map<string, number>
  /** Breadth across the equity universe. */
  breadth: { advancers: number; decliners: number; unchanged: number }
}

const HISTORY_DAYS = 1300 // a little over five years

let cachedWorld: World | null = null

/**
 * Build (or return) the world for today. Cached per calendar day so repeated
 * requests within a session are consistent and cheap.
 */
export function getWorld(now: Date = new Date()): World {
  const key = now.toISOString().slice(0, 10)
  if (cachedWorld && cachedWorld.key === key) return cachedWorld

  const days = tradingDays(HISTORY_DAYS, now)
  const marketReturns = marketFactorReturns(days)
  const marketToday = marketReturns[marketReturns.length - 1] ?? 0

  const closes = new Map<string, number[]>()
  const moves = new Map<string, DailyMove>()

  // --- Equities ---------------------------------------------------------------
  const characters = allCharacters()
  for (const character of characters) {
    const series = buildEquitySeries(character, days, marketReturns)
    closes.set(character.symbol, series)
    const close = series[series.length - 1] as number
    const previousClose = series[series.length - 2] as number
    moves.set(character.symbol, {
      symbol: character.symbol,
      changePct: previousClose > 0 ? ((close - previousClose) / previousClose) * 100 : 0,
      close,
      previousClose,
    })
  }

  // --- Sector aggregates ------------------------------------------------------
  const sectorMoves = new Map<string, number>()
  for (const sector of SECTORS) {
    const members = characters.filter((c) => c.sector.key === sector.key)
    const totalWeight = members.reduce((acc, m) => acc + m.size, 0)
    if (totalWeight === 0) continue
    const weighted = members.reduce(
      (acc, m) => acc + (moves.get(m.symbol)?.changePct ?? 0) * m.size,
      0,
    )
    sectorMoves.set(sector.key, round(weighted / totalWeight, 3))
  }

  // --- Benchmarks -------------------------------------------------------------
  for (const [symbol, seed] of BENCHMARK_BY_SYMBOL) {
    const series = buildBenchmarkSeries(symbol, days, marketReturns, characters, moves)
    closes.set(symbol, series)
    const close = series[series.length - 1] as number
    const previousClose = series[series.length - 2] as number
    moves.set(symbol, {
      symbol,
      changePct: previousClose !== 0 ? ((close - previousClose) / previousClose) * 100 : 0,
      close: round(close, seed.decimals),
      previousClose: round(previousClose, seed.decimals),
    })
  }

  // --- Breadth ----------------------------------------------------------------
  let advancers = 0
  let decliners = 0
  let unchanged = 0
  for (const character of characters) {
    const move = moves.get(character.symbol)
    if (!move) continue
    if (move.changePct > 0.02) advancers++
    else if (move.changePct < -0.02) decliners++
    else unchanged++
  }

  cachedWorld = {
    key,
    days,
    marketReturns,
    marketToday,
    closes,
    moves,
    sectorMoves,
    breadth: { advancers, decliners, unchanged },
  }
  return cachedWorld
}

/**
 * An equity's close series. Generated forward from a seeded start level, so
 * the shape is stable, then the whole path is scaled so that the final close
 * lands on the level implied by the company's fundamentals and multiple.
 */
function buildEquitySeries(
  character: CompanyCharacter,
  days: readonly Date[],
  marketReturns: readonly number[],
): number[] {
  const r = rng(`series:${character.symbol}`)
  const dailyVol = (character.vol / Math.sqrt(TRADING_DAYS_PER_YEAR)) * 100
  const idioVol = Math.max(
    0.1,
    Math.sqrt(Math.max(0, dailyVol ** 2 - (character.beta * 0.75) ** 2)),
  )
  const dailyDrift = character.drift / TRADING_DAYS_PER_YEAR

  const path: number[] = new Array(days.length)
  let level = 100
  for (let i = 0; i < days.length; i++) {
    const market = marketReturns[i] ?? 0
    const idio = r.gauss(0, idioVol)
    // Occasional gap — an earnings reaction.
    const gap = i % 63 === 62 ? r.gauss(0, character.vol * 22) : 0
    const ret = dailyDrift + character.beta * market + idio + gap
    level *= 1 + ret / 100
    if (level < 1) level = 1
    path[i] = level
  }

  const target = impliedPrice(character)
  const finalLevel = path[path.length - 1] as number
  const scale = target / finalLevel
  for (let i = 0; i < path.length; i++) path[i] = round((path[i] as number) * scale, 2)
  return path
}

/**
 * Today's share price implied by the company's synthetic earnings and target
 * multiple. Keeps price, market cap, EPS and P/E mutually consistent — a
 * detail that matters because the company screen shows all four.
 */
export function impliedPrice(character: CompanyCharacter): number {
  const netMargin = Math.max(1.5, character.operatingMargin * 0.76)
  const netIncome = character.baseRevenue * (netMargin / 100)
  const marketCap = netIncome * character.targetPe
  const shares = sharesOutstanding(character)
  return round(Math.max(2, marketCap / shares), 2)
}

/** Share count, derived so prices land in a plausible two-to-four-figure range. */
export function sharesOutstanding(character: CompanyCharacter): number {
  const r = rng(`shares:${character.symbol}`)
  const netMargin = Math.max(1.5, character.operatingMargin * 0.76)
  const netIncome = character.baseRevenue * (netMargin / 100)
  const marketCap = netIncome * character.targetPe
  const targetPrice = r.range(45, 420)
  return Math.max(1e7, marketCap / targetPrice)
}

/**
 * Benchmark series. Equity indices are built from the constituent universe so
 * the index move always equals the weighted sum of what the heat map shows.
 * Rates, commodities and the dollar follow their own processes, correlated to
 * the market factor by their declared beta.
 */
function buildBenchmarkSeries(
  symbol: string,
  days: readonly Date[],
  marketReturns: readonly number[],
  characters: readonly CompanyCharacter[],
  moves: ReadonlyMap<string, DailyMove>,
): number[] {
  const seed = BENCHMARK_BY_SYMBOL.get(symbol)
  if (!seed) return []

  const r = rng(`benchmark:${symbol}`)
  const path: number[] = new Array(days.length)

  if (seed.assetClass === 'index' && symbol !== 'VIX') {
    // Equity index: weighted constituent returns, tilted by the index's
    // character (NDX leans to technology, DJI to large industrials).
    const weights = indexWeights(symbol, characters)
    let level = 100
    for (let i = 0; i < days.length; i++) {
      let ret = 0
      for (const [sym, weight] of weights) {
        const closes = characterOf(sym)
        if (!closes) continue
        ret += weight * (marketReturns[i] ?? 0) * closes.beta
      }
      ret += r.gauss(0, 0.06)
      level *= 1 + ret / 100
      path[i] = level
    }
    // Anchor today's level to the declared base, jittered so it is not a round number.
    const todayFromConstituents = weightedMove(weights, moves)
    const target = seed.base * (1 + r.range(-0.02, 0.02))
    const finalLevel = path[path.length - 1] as number
    const scale = target / finalLevel
    for (let i = 0; i < path.length; i++)
      path[i] = round((path[i] as number) * scale, seed.decimals)
    // Force the last step to match the constituent-weighted move exactly.
    const prev = path[path.length - 2] as number
    path[path.length - 1] = round(prev * (1 + todayFromConstituents / 100), seed.decimals)
    return path
  }

  // Non-equity processes: mean-reverting around the declared base.
  const dailyVol = (seed.vol / Math.sqrt(TRADING_DAYS_PER_YEAR)) * 100
  let level = seed.base
  for (let i = 0; i < days.length; i++) {
    const market = marketReturns[i] ?? 0
    const pull = (seed.base - level) / seed.base
    const ret = seed.marketBeta * market + r.gauss(0, dailyVol) + pull * 1.4
    level *= 1 + ret / 100
    if (symbol === 'VIX') level = Math.max(9.2, Math.min(78, level))
    if (symbol === 'US10Y') level = Math.max(0.35, Math.min(7.4, level))
    if (level <= 0) level = seed.base * 0.1
    path[i] = round(level, seed.decimals)
  }
  return path
}

/** Constituent weights for a given index, normalised to 1. */
function indexWeights(
  symbol: string,
  characters: readonly CompanyCharacter[],
): Map<string, number> {
  const tilt = (c: CompanyCharacter): number => {
    switch (symbol) {
      case 'NDX':
        // Tech and communication heavy; no financials or energy.
        if (c.sector.key === 'tech') return 1.9
        if (c.sector.key === 'communication') return 1.5
        if (c.sector.key === 'discretionary') return 1.2
        if (c.sector.key === 'healthcare') return 0.5
        return 0
      case 'DJI':
        // Price-weighted in reality; here, large established names.
        return c.size > 12 ? 1 : 0.25
      case 'RUT':
        // Small caps: invert size, add beta.
        return Math.max(0.2, 40 / Math.max(4, c.size))
      default:
        return 1
    }
  }

  const raw = characters.map((c) => [c.symbol, c.size * tilt(c)] as const).filter(([, w]) => w > 0)
  const total = raw.reduce((acc, [, w]) => acc + w, 0)
  return new Map(raw.map(([sym, w]) => [sym, w / total]))
}

function weightedMove(
  weights: ReadonlyMap<string, number>,
  moves: ReadonlyMap<string, DailyMove>,
): number {
  let sum = 0
  for (const [symbol, weight] of weights) sum += weight * (moves.get(symbol)?.changePct ?? 0)
  return round(sum, 3)
}

// -----------------------------------------------------------------------------
// Intraday
// -----------------------------------------------------------------------------

export interface IntradayBar {
  t: number
  o: number
  h: number
  l: number
  c: number
  v: number
}

/**
 * A five-minute intraday path for the current session that begins at the
 * open and terminates exactly at the last close, so the 1D chart and the
 * quote agree to the cent.
 */
export function intraday(
  symbol: string,
  close: number,
  previousClose: number,
  now: Date = new Date(),
): IntradayBar[] {
  const r = rng(`intraday:${symbol}:${now.toISOString().slice(0, 10)}`)
  const BARS = 78
  const progress = sessionProgress(now)
  const session = currentSession(now)
  const barsToShow =
    session === 'closed' || session === 'post' ? BARS : Math.max(2, Math.round(BARS * progress))

  // Overnight gap absorbs part of the day's move; the rest is intraday drift.
  const totalMove = close - previousClose
  const gap = totalMove * r.range(0.15, 0.55)
  const open = round(previousClose + gap, 2)

  const bars: IntradayBar[] = []
  const dayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 13, 30) // 09:30 ET ≈ 13:30 UTC
  const vol = Math.max(0.02, Math.abs(totalMove) / previousClose) * previousClose * 0.35

  let level = open
  for (let i = 0; i < barsToShow; i++) {
    const t = dayStart + i * 5 * 60_000
    // Pull towards the terminal close so the path lands where it must.
    const remaining = barsToShow - i
    const pull = (close - level) / Math.max(1, remaining)
    const noise = r.gauss(0, vol / Math.sqrt(BARS))
    const next = level + pull + noise
    const o = level
    const c = i === barsToShow - 1 && barsToShow === BARS ? close : round(next, 2)
    const h = round(Math.max(o, c) + Math.abs(r.gauss(0, vol / 18)), 2)
    const l = round(Math.min(o, c) - Math.abs(r.gauss(0, vol / 18)), 2)
    // U-shaped intraday volume: heavy at the open and into the close.
    const shape = 1.9 - 1.5 * Math.sin((Math.PI * i) / BARS)
    bars.push({ t, o: round(o, 2), h, l, c, v: Math.round(r.range(0.7, 1.3) * shape * 240_000) })
    level = c
  }
  return bars
}

/** Session volume for a symbol, scaled by size and today's activity. */
export function dailyVolume(symbol: string, changePct: number, now: Date = new Date()): number {
  const character = characterOf(symbol)
  const base = character ? character.size * 420_000 : 1_200_000
  const r = rng(`volume:${symbol}:${now.toISOString().slice(0, 10)}`)
  // Big moves come with volume.
  const excitement = 1 + Math.min(2.2, Math.abs(changePct) / 1.6)
  return Math.round(base * r.range(0.7, 1.35) * excitement)
}

/** 30-day average volume, so relative-volume reads sensibly. */
export function averageVolume(symbol: string): number {
  const character = characterOf(symbol)
  const base = character ? character.size * 420_000 : 1_200_000
  return Math.round(base * rng(`avgvolume:${symbol}`).range(0.85, 1.15))
}

/** 52-week range from the generated history. */
export function week52Range(closes: readonly number[]): [number, number] {
  const window = closes.slice(-252)
  let lo = Infinity
  let hi = -Infinity
  for (const c of window) {
    if (c < lo) lo = c
    if (c > hi) hi = c
  }
  return [round(lo, 2), round(hi, 2)]
}

/** Reset the cache — used by tests to force regeneration. */
export function resetWorld(): void {
  cachedWorld = null
}
