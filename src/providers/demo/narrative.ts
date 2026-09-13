/**
 * The narrative engine — rule-based, grounded, and honest about it.
 *
 * This is the demo implementation of `AIProvider`. It is deliberately NOT a
 * language model: every sentence it produces is derived from the market data
 * it was handed, and every sentence is typed as a fact, a calculation, an
 * interpretation or a hypothesis. Swapping in a model provider later changes
 * where the prose comes from; it does not change that contract.
 *
 * What the engine is doing, in analyst terms: it reads the equity/bond
 * relationship, checks whether sector leadership corroborates it, and reports
 * which of the standard regimes today's tape most resembles — while saying
 * out loud that a one-day pattern is a weak signal.
 */

import type {
  AskResult,
  Claim,
  MarketNarrative,
  MarketTheme,
  SectorPerformance,
} from '../../domain/types.ts'
import { demoProvenance, type Provenance } from '../../domain/provenance.ts'
import type {
  AIProvider,
  AskContext,
  HealthReport,
  NarrativeContext,
  ProviderIdentity,
} from '../types.ts'
import { SECTORS } from './universe.ts'

const IDENTITY: ProviderIdentity = {
  id: 'demo-rules',
  name: 'LES Narrative Engine (rule-based)',
  isDemo: true,
  attribution: 'Deterministic rule-based commentary derived from the displayed data.',
}

/** Sectors conventionally read as cyclical, and as defensive. */
const CYCLICAL = new Set(['industrials', 'financials', 'energy', 'materials', 'discretionary'])
const DEFENSIVE = new Set(['utilities', 'staples', 'realestate', 'healthcare'])

const pct = (v: number, digits = 2): string =>
  `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(digits)}%`
const bps = (v: number): string => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(0)} basis points`

export class DemoAIProvider implements AIProvider {
  readonly identity = IDENTITY

  async health(): Promise<HealthReport> {
    return { ok: true, checkedAt: new Date().toISOString() }
  }

  async narrative(context: NarrativeContext): Promise<MarketNarrative> {
    const sources: Provenance[] = context.indices.map((i) => i.provenance)
    const ground = (text: string): Claim => ({ kind: 'fact', text, sources })

    const spx = context.indices.find((i) => i.symbol === 'SPX')
    const ndx = context.indices.find((i) => i.symbol === 'NDX')
    const rut = context.indices.find((i) => i.symbol === 'RUT')
    const vix = context.volatility ?? context.indices.find((i) => i.symbol === 'VIX')
    const oil = context.commodities.find((c) => c.symbol === 'CL')
    const gold = context.commodities.find((c) => c.symbol === 'GC')
    const dollar = context.commodities.find((c) => c.symbol === 'DXY')

    const equityMove = spx?.changePct ?? 0
    const ten = context.rates.find((r) => r.tenor === '10Y')
    const rateMoveBps = (ten?.change ?? 0) * 100

    // --- Sector structure -------------------------------------------------------
    const cyclicalAvg = weightedAverage(context.sectors, (s) => CYCLICAL.has(s.key))
    const defensiveAvg = weightedAverage(context.sectors, (s) => DEFENSIVE.has(s.key))
    const spread = cyclicalAvg - defensiveAvg
    const ranked = [...context.sectors].sort((a, b) => b.changePct - a.changePct)
    const leader = ranked[0]
    const laggard = ranked[ranked.length - 1]

    // --- Regime -----------------------------------------------------------------
    const regime = classify(equityMove, rateMoveBps, spread)

    // --- Headline ---------------------------------------------------------------
    const headline = regime.headline

    // --- Body -------------------------------------------------------------------
    const body: Claim[] = []

    body.push(
      ground(
        `The S&P 500 is ${pct(equityMove)} and the Nasdaq 100 ${pct(ndx?.changePct ?? 0)}, with small caps ${pct(rut?.changePct ?? 0)}. The 10-year Treasury yield is ${(ten?.yield ?? 0).toFixed(2)}%, ${bps(rateMoveBps)} on the session.`,
      ),
    )

    body.push({
      kind: 'calculation',
      text: `Cyclical sectors are ${pct(cyclicalAvg)} against ${pct(defensiveAvg)} for defensives — a spread of ${bps(spread * 100)}. ${leader ? `${leader.name} leads at ${pct(leader.changePct)}` : ''}${laggard ? `; ${laggard.name} lags at ${pct(laggard.changePct)}` : ''}.`,
      sources,
    })

    if (context.breadth) {
      const { advancers, decliners } = context.breadth
      const total = advancers + decliners
      const breadthPct = total > 0 ? (advancers / total) * 100 : 50
      body.push({
        kind: 'calculation',
        text: `Breadth is ${advancers} advancing to ${decliners} declining, or ${breadthPct.toFixed(0)}% participation. ${
          Math.abs(equityMove) > 0.4 && Math.abs(breadthPct - 50) < 8
            ? 'An index move of this size on roughly even breadth is being carried by a narrow set of large weights rather than by the market as a whole.'
            : breadthPct > 65
              ? 'Participation is broad enough that the index move reflects the market rather than a handful of names.'
              : breadthPct < 35
                ? 'Selling is broad rather than concentrated.'
                : 'Participation is unremarkable.'
        }`,
        sources,
      })
    }

    body.push({
      kind: 'interpretation',
      text: regime.reading,
      confidence: regime.confidence,
    })

    // --- What matters -----------------------------------------------------------
    const whatMatters: Claim = {
      kind: 'interpretation',
      text: regime.whatMatters,
      confidence: regime.confidence,
    }

    // --- Themes -----------------------------------------------------------------
    const themes: MarketTheme[] = []
    let rank = 1

    themes.push({
      rank: rank++,
      title: regime.themeTitle,
      detail: regime.themeDetail,
      direction: equityMove >= 0 ? 'up' : 'down',
      magnitude: equityMove,
      tags: ['cross-asset'],
    })

    if (leader) {
      themes.push({
        rank: rank++,
        title: `${leader.name} leads`,
        detail: `${leader.name} is ${pct(leader.changePct)}${
          leader.leaders?.[0]
            ? `, with ${leader.leaders[0].symbol} at ${pct(leader.leaders[0].changePct)}`
            : ''
        }. ${CYCLICAL.has(leader.key) ? 'Cyclical leadership is consistent with a growth-led tape.' : DEFENSIVE.has(leader.key) ? 'Defensive leadership sits awkwardly with a risk-on reading.' : ''}`,
        direction: leader.changePct >= 0 ? 'up' : 'down',
        magnitude: leader.changePct,
        tags: [leader.key],
      })
    }

    if (Math.abs(rateMoveBps) >= 2) {
      themes.push({
        rank: rank++,
        title: rateMoveBps > 0 ? 'Long-end yields rising' : 'Long-end yields easing',
        detail: `The 10-year is ${bps(rateMoveBps)} to ${(ten?.yield ?? 0).toFixed(2)}%. Duration-sensitive equities — utilities, real estate and long-duration growth — carry the mechanical effect first.`,
        direction: rateMoveBps > 0 ? 'up' : 'down',
        magnitude: rateMoveBps,
        tags: ['rates'],
      })
    }

    if (vix && Math.abs(vix.changePct) >= 3) {
      themes.push({
        rank: rank++,
        title: vix.changePct > 0 ? 'Volatility bid' : 'Volatility offered',
        detail: `VIX at ${vix.last.toFixed(2)}, ${pct(vix.changePct)}. ${
          vix.last < 14
            ? 'Levels this low have historically coincided with compressed hedging costs rather than with an absence of risk.'
            : vix.last > 22
              ? 'Above 22, index options are pricing a materially wider distribution of outcomes.'
              : 'The level remains within its typical range.'
        }`,
        direction: vix.changePct > 0 ? 'up' : 'down',
        magnitude: vix.changePct,
        tags: ['volatility'],
      })
    }

    if (oil && Math.abs(oil.changePct) >= 0.8) {
      themes.push({
        rank: rank++,
        title: oil.changePct > 0 ? 'Crude firmer' : 'Crude softer',
        detail: `WTI at $${oil.last.toFixed(2)}, ${pct(oil.changePct)}. Energy input costs feed headline inflation within weeks and industrial margins within a quarter; the second-order effect on rate expectations usually matters more than the first-order effect on energy equities.`,
        direction: oil.changePct > 0 ? 'up' : 'down',
        magnitude: oil.changePct,
        tags: ['commodities', 'inflation'],
      })
    }

    if (dollar && Math.abs(dollar.changePct) >= 0.25) {
      themes.push({
        rank: rank++,
        title: dollar.changePct > 0 ? 'Dollar firmer' : 'Dollar softer',
        detail: `DXY ${pct(dollar.changePct)} at ${dollar.last.toFixed(2)}. A stronger dollar tightens global financial conditions and translates into a headwind for US multinational revenue.`,
        direction: dollar.changePct > 0 ? 'up' : 'down',
        magnitude: dollar.changePct,
        tags: ['fx'],
      })
    }

    if (gold && Math.abs(gold.changePct) >= 0.6) {
      themes.push({
        rank: rank++,
        title: gold.changePct > 0 ? 'Gold bid' : 'Gold offered',
        detail: `Gold ${pct(gold.changePct)} at $${gold.last.toFixed(0)}. Gold trades against real yields and the dollar more reliably than against headline inflation.`,
        direction: gold.changePct > 0 ? 'up' : 'down',
        magnitude: gold.changePct,
        tags: ['commodities'],
      })
    }

    if (laggard && themes.length < 5) {
      themes.push({
        rank: rank++,
        title: `${laggard.name} lags`,
        detail: `${laggard.name} is ${pct(laggard.changePct)}, the weakest sector on the session.`,
        direction: 'down',
        magnitude: laggard.changePct,
        tags: [laggard.key],
      })
    }

    return {
      headline,
      body,
      whatMatters,
      themes: themes.slice(0, 5),
      generatedAt: new Date().toISOString(),
      engine: IDENTITY.name,
      provenance: demoProvenance(
        'narrative',
        context.asOf,
        'Generated by deterministic rules from the market data shown on this page. No language model was involved.',
      ),
    }
  }

  async ask(question: string, context: AskContext): Promise<AskResult> {
    const q = question.trim().toLowerCase()
    const answer: Claim[] = []
    const actions: Array<{ label: string; href: string }> = []

    const route = (label: string, href: string): void => {
      actions.push({ label, href })
    }

    // A small intent router. It answers what it can ground, routes what it
    // can navigate to, and declines the rest explicitly.
    if (/\b(yield|bond|treasury|rates?|curve|10y|2s10s)\b/.test(q)) {
      route('Open Rates & the yield curve', '/macro/rates')
      if (context.narrative) {
        const rateClaim = context.narrative.body.find((c) => c.text.includes('10-year'))
        if (rateClaim) answer.push(rateClaim)
      }
      answer.push({
        kind: 'interpretation',
        text: 'The yield curve page shows the full par curve against one-day, one-week, one-month and one-year comparisons, plus the 2s10s and 10Y−3M spreads. Comparing the shape rather than the level is usually the faster way to see whether a move is about policy expectations or about term premium.',
        confidence: 'high',
      })
    } else if (/\b(cpi|inflation|pce|prices?)\b/.test(q)) {
      route('Open Inflation', '/macro/inflation')
      answer.push({
        kind: 'interpretation',
        text: 'Inflation series are on the Macro page under Inflation: headline and core CPI, headline and core PCE. Core PCE is the series the FOMC forecasts, so it is the one that determines policy even when CPI generates the headlines.',
        confidence: 'high',
      })
    } else if (/\b(compare|versus|vs\.?)\b/.test(q)) {
      route('Open Compare', '/compare')
      answer.push({
        kind: 'interpretation',
        text: 'The comparison workspace normalises growth, margins, returns on capital, leverage and valuation across a set of companies. It is scheduled for Phase 2; the metric definitions it will use are already implemented and unit-tested in the calculation layer.',
        confidence: 'high',
      })
    } else if (/\b(portfolio|my holdings|my positions)\b/.test(q)) {
      route('Open Portfolio', '/portfolio')
      answer.push({
        kind: 'interpretation',
        text: 'Portfolio analytics — exposure, concentration and sensitivity — are Phase 2. Positions you enter are stored locally and are never transmitted anywhere.',
        confidence: 'high',
      })
    } else if (/\b(why|what happened|what.s driving|explain)\b/.test(q) && context.narrative) {
      answer.push(...context.narrative.body)
      answer.push(context.narrative.whatMatters)
      route("Read today's full briefing", '/')
    } else if (/^[a-z.]{1,6}$/.test(q)) {
      route(`Open ${q.toUpperCase()}`, `/company/${q.toUpperCase()}`)
      answer.push({
        kind: 'interpretation',
        text: `Opening company intelligence for ${q.toUpperCase()}.`,
        confidence: 'high',
      })
    } else {
      answer.push({
        kind: 'interpretation',
        text: 'This build runs the rule-based narrative engine, which answers questions about rates, inflation, today’s market action and navigation. Open-ended research questions need a model provider: set ANTHROPIC_API_KEY and the AI slot switches to the orchestrated provider, which answers from the same grounded context rather than from memory.',
        confidence: 'high',
      })
      route('Open Macro', '/macro')
      route('Open Market Pulse', '/pulse')
    }

    return {
      question,
      answer,
      actions,
      generatedAt: new Date().toISOString(),
      engine: IDENTITY.name,
    }
  }
}

// -----------------------------------------------------------------------------

function weightedAverage(
  sectors: readonly SectorPerformance[],
  include: (s: SectorPerformance) => boolean,
): number {
  let weighted = 0
  let weight = 0
  for (const sector of sectors) {
    if (!include(sector)) continue
    weighted += sector.changePct * sector.weight
    weight += sector.weight
  }
  return weight > 0 ? weighted / weight : 0
}

interface Regime {
  headline: string
  reading: string
  whatMatters: string
  themeTitle: string
  themeDetail: string
  confidence: 'low' | 'moderate' | 'high'
}

/**
 * The equity/bond quadrant, corroborated (or not) by sector leadership.
 *
 * The corroboration test is what keeps this from being a horoscope: equities
 * and yields rising together is consistent with a growth repricing, but only
 * if cyclicals are actually leading. When they are not, the engine says so
 * and lowers its confidence rather than telling a tidy story.
 */
function classify(equityMove: number, rateMoveBps: number, cyclicalSpread: number): Regime {
  const equitiesUp = equityMove > 0.05
  const equitiesDown = equityMove < -0.05
  const yieldsUp = rateMoveBps > 1.5
  const yieldsDown = rateMoveBps < -1.5
  const cyclicalsLead = cyclicalSpread > 0.15
  const defensivesLead = cyclicalSpread < -0.15

  if (equitiesUp && yieldsUp) {
    const corroborated = cyclicalsLead
    return {
      headline: 'Equities higher alongside rising yields',
      reading: corroborated
        ? 'Equities and yields rising together, with cyclicals leading defensives, is the signature of a growth repricing rather than an inflation scare. When the same combination is driven by inflation expectations, defensives and long-duration assets sell off together and cyclical leadership does not appear.'
        : 'Equities and yields are rising together, but cyclicals are not leading. That combination is harder to read as a clean growth repricing: the corroborating evidence you would expect is absent, which leaves positioning or index-level concentration as the more likely explanation.',
      whatMatters: corroborated
        ? 'Today’s equity/bond relationship is more consistent with a growth repricing than with a traditional risk-off event. The distinction matters because it implies different follow-through: growth repricings tend to broaden out, inflation scares tend to compress multiples across the board.'
        : 'The equity and rate moves are pointing the same way, but sector leadership is not corroborating the growth story. Treat the move as unexplained until breadth or leadership confirms it.',
      themeTitle: 'Growth repricing, not an inflation scare',
      themeDetail:
        'Yields and equities up together. The question is always whether the rate move is real growth or expected inflation; sector leadership is the tell, and today it is the first.',
      confidence: corroborated ? 'moderate' : 'low',
    }
  }

  if (equitiesDown && yieldsUp) {
    return {
      headline: 'Higher yields weigh on equities',
      reading:
        'Equities lower with yields higher is the textbook discount-rate effect: the same expected cash flows are being valued at a higher rate. Long-duration assets — technology, real estate, utilities — absorb it first and most.',
      whatMatters:
        'This is a valuation move rather than an earnings move. Nothing in today’s tape says anything about the cash flows themselves; it says what the market will pay for them.',
      themeTitle: 'Discount rates doing the work',
      themeDetail:
        'Rates up, equities down, duration hit hardest. Watch whether credit spreads confirm — if they widen alongside, the move is about more than discounting.',
      confidence: 'moderate',
    }
  }

  if (equitiesDown && yieldsDown) {
    return {
      headline: 'Equities lower as Treasuries bid',
      reading:
        'Equities falling while Treasuries rally is the classic risk-off pattern: capital moving out of risk assets and into duration. Where defensives outperform as well, the rotation is deliberate rather than mechanical.',
      whatMatters: defensivesLead
        ? 'The bid for duration and the leadership of defensives are consistent with a genuine growth concern rather than a positioning unwind.'
        : 'Treasuries are bid but defensives are not leading, which is a mixed signal. A pure growth scare usually shows both.',
      themeTitle: 'Risk-off, with duration bid',
      themeDetail:
        'Money leaving equities and buying duration. The useful question is whether credit agrees: equity-only weakness is often positioning, while equity plus credit weakness is usually fundamental.',
      confidence: defensivesLead ? 'moderate' : 'low',
    }
  }

  if (equitiesUp && yieldsDown) {
    return {
      headline: 'Equities higher as yields ease',
      reading:
        'Falling yields with rising equities is the most supportive combination for valuations: the discount rate falls while expected cash flows are unchanged. It is also the combination most likely to reverse on a single data release, because it usually embeds an expectation about policy.',
      whatMatters:
        'Rate relief is doing the work here, not earnings. That makes the move contingent on the next inflation or labour print rather than on anything companies have reported.',
      themeTitle: 'Rate relief supporting valuations',
      themeDetail:
        'Yields easing, equities higher, long-duration assets leading. Contingent on data, so its durability is unknown from today alone.',
      confidence: 'moderate',
    }
  }

  return {
    headline: 'Markets little changed as positioning dominates',
    reading:
      'Neither equities nor yields have moved enough to establish a direction. On days like this, sector dispersion is usually more informative than the index level — the index can be flat while capital rotates substantially underneath it.',
    whatMatters:
      'There is no cross-asset signal worth acting on in today’s tape. The dispersion between sectors is the only thing in it that carries information.',
    themeTitle: 'Quiet index, active rotation',
    themeDetail: 'Index-level calm. Look at the heat map rather than the tape.',
    confidence: 'low',
  }
}

/** Exposed so the home view can label sector groupings consistently. */
export const SECTOR_GROUPS = {
  cyclical: SECTORS.filter((s) => CYCLICAL.has(s.key)).map((s) => s.key),
  defensive: SECTORS.filter((s) => DEFENSIVE.has(s.key)).map((s) => s.key),
}

export const demoAIProvider = new DemoAIProvider()
