/**
 * Demo news provider.
 *
 * Headlines are generated from the same world state that drives prices, so
 * the news column agrees with the tape instead of contradicting it.
 *
 * Every item is attributed to "LES Demo Wire" — a source that does not exist.
 * Attributing synthetic copy to a real publisher would be fabrication, and
 * no amount of DEMO badging would make it acceptable.
 */

import type { NewsItem } from '../../domain/types.ts'
import { demoProvenance } from '../../domain/provenance.ts'
import type { HealthReport, NewsProvider, ProviderIdentity } from '../types.ts'
import { getWorld } from './world.ts'
import { allCharacters, SECTORS } from './universe.ts'
import { rng, round } from './random.ts'

const IDENTITY: ProviderIdentity = {
  id: 'demo',
  name: 'LES Demo Engine',
  isDemo: true,
  attribution: 'Synthetic headlines from a fictional wire. Not journalism.',
}

const SOURCE = 'LES Demo Wire'

export class DemoNewsProvider implements NewsProvider {
  readonly identity = IDENTITY

  async health(): Promise<HealthReport> {
    return { ok: true, checkedAt: new Date().toISOString() }
  }

  async latest(options: { limit?: number; symbols?: readonly string[] } = {}): Promise<NewsItem[]> {
    const limit = options.limit ?? 12
    const world = getWorld()
    const r = rng(`news:${world.key}`)
    const items: NewsItem[] = []
    const now = Date.now()
    let minutesAgo = r.int(3, 14)

    const push = (
      headline: string,
      symbols: string[],
      topics: string[],
      summary?: string,
    ): void => {
      const publishedAt = new Date(now - minutesAgo * 60_000).toISOString()
      items.push({
        id: `demo-${items.length}-${world.key}`,
        headline,
        ...(summary ? { summary } : {}),
        source: SOURCE,
        publishedAt,
        symbols,
        topics,
        provenance: demoProvenance(
          `news:${items.length}`,
          publishedAt,
          'Synthetic headline from a fictional wire service.',
        ),
      })
      minutesAgo += r.int(6, 34)
    }

    // --- Index move -------------------------------------------------------------
    const spx = world.moves.get('SPX')
    if (spx) {
      const dir = spx.changePct >= 0 ? 'higher' : 'lower'
      push(
        `S&P 500 ${dir === 'higher' ? 'advances' : 'retreats'} ${Math.abs(spx.changePct).toFixed(2)}% as ${leadSectorPhrase(world)}`,
        ['SPX'],
        ['equities'],
        `Breadth ran ${world.breadth.advancers} advancing to ${world.breadth.decliners} declining across the demo universe.`,
      )
    }

    // --- Rates ------------------------------------------------------------------
    const ten = world.moves.get('US10Y')
    if (ten) {
      const bps = round((ten.close - ten.previousClose) * 100, 0)
      push(
        `Ten-year yield ${bps >= 0 ? 'climbs' : 'eases'} ${Math.abs(bps).toFixed(0)} basis points to ${ten.close.toFixed(2)}%`,
        ['US10Y'],
        ['rates', 'macro'],
        bps >= 0
          ? 'Duration-sensitive sectors lagged as the long end sold off.'
          : 'Lower yields supported rate-sensitive equities.',
      )
    }

    // --- Energy -----------------------------------------------------------------
    const oil = world.moves.get('CL')
    if (oil && Math.abs(oil.changePct) > 0.4) {
      push(
        `Crude ${oil.changePct >= 0 ? 'firms' : 'slips'} to $${oil.close.toFixed(2)} a barrel`,
        ['CL', 'XOM', 'CVX'],
        ['commodities', 'energy'],
      )
    }

    // --- Volatility -------------------------------------------------------------
    const vix = world.moves.get('VIX')
    if (vix && Math.abs(vix.changePct) > 4) {
      push(
        `Volatility index ${vix.changePct >= 0 ? 'jumps' : 'falls'} to ${vix.close.toFixed(2)}`,
        ['VIX'],
        ['volatility'],
      )
    }

    // --- Single names -----------------------------------------------------------
    const ranked = allCharacters()
      .map((c) => ({ character: c, move: world.moves.get(c.symbol) }))
      .filter(
        (x): x is { character: (typeof x)['character']; move: NonNullable<(typeof x)['move']> } =>
          x.move !== undefined,
      )
      .sort((a, b) => Math.abs(b.move.changePct) - Math.abs(a.move.changePct))

    for (const { character, move } of ranked.slice(0, 6)) {
      const verb =
        move.changePct >= 0
          ? r.pick(['gains', 'advances', 'rallies'])
          : r.pick(['declines', 'slides', 'retreats'])
      const driver = r.pick([
        'on revised full-year guidance',
        'after a sell-side estimate revision',
        'as sector positioning shifts',
        'following an investor day update',
        'on reported order-book commentary',
      ])
      push(
        `${character.name} ${verb} ${Math.abs(move.changePct).toFixed(1)}% ${driver}`,
        [character.symbol],
        [character.sector.key, 'equities'],
      )
    }

    // --- Macro calendar ---------------------------------------------------------
    push(
      r.pick([
        'Treasury auction meets solid indirect demand',
        'Fed speakers reiterate data dependence on the policy path',
        'Weekly jobless claims hold near cycle averages',
        'Regional manufacturing survey points to stabilising new orders',
      ]),
      [],
      ['macro'],
    )

    const filtered = options.symbols?.length
      ? items.filter((i) => i.symbols?.some((s) => options.symbols?.includes(s)))
      : items

    return filtered.slice(0, limit)
  }
}

function leadSectorPhrase(world: ReturnType<typeof getWorld>): string {
  const ranked = SECTORS.map((s) => ({
    name: s.name,
    move: world.sectorMoves.get(s.key) ?? 0,
  })).sort((a, b) => b.move - a.move)
  const best = ranked[0]
  const worst = ranked[ranked.length - 1]
  if (!best || !worst) return 'sector performance diverges'
  return `${best.name.toLowerCase()} leads and ${worst.name.toLowerCase()} lags`
}

export const demoNewsProvider = new DemoNewsProvider()
