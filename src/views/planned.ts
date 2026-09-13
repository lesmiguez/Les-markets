/**
 * Specifications for the screens scheduled after V1.
 *
 * Each one is honest about three things: what the finished screen does, what
 * is already implemented beneath it, and what genuinely does not exist. The
 * `foundations` entries name real files — they are checkable, and they are the
 * reason these screens are worth opening rather than being hidden.
 */

import type { RoadmapSpec } from './roadmap.ts'
import { NAV } from '../shell/navigation.ts'

const nav = (id: string) => NAV.find((n) => n.id === id) as (typeof NAV)[number]

export const COMPARE_SPEC: RoadmapSpec = {
  nav: nav('compare'),
  intent: [
    'Put three to six companies side by side on normalised terms: revenue growth, gross and operating margin, FCF margin, ROIC, ROE, net debt to EBITDA, P/E, EV/EBITDA, FCF yield, dividend yield and share count growth.',
    'Answer the comparison questions directly — which is cheapest, which has the highest-quality earnings, which has improved margins most, which trades cheapest against its own history, and which is the best business if valuation is set aside.',
    'Separate the business quality question from the valuation question, because conflating them is how good businesses get bought at bad prices.',
  ],
  foundations: [
    {
      label: 'Every comparison metric',
      detail:
        'Growth, margins, ROIC with NOPAT and invested capital, leverage, and all valuation multiples are implemented with explicit handling of negative bases and non-meaningful denominators.',
      path: 'src/calc/metrics.ts',
    },
    {
      label: 'Normalisation and series statistics',
      detail:
        'Rebasing, percentile rank, z-score and correlation — what "cheapest versus its own history" needs.',
      path: 'src/calc/series.ts',
    },
    {
      label: 'Saved comparisons',
      detail: 'The persistence schema already stores named comparison sets, with migrations.',
      path: 'src/persistence/schema.ts',
    },
  ],
  missing: [
    'The comparison workspace itself — the table, the normalisation controls and the ranking interface.',
    'Historical valuation multiple series, which need a fundamentals provider with point-in-time history rather than current snapshots.',
    'Peer-set suggestion, which requires industry classification of the full listed universe.',
  ],
  alternatives: [
    { label: 'Open Company Intelligence', href: '/company' },
    { label: 'Open Watchlists', href: '/watchlists' },
  ],
}

export const RESEARCH_SPEC: RoadmapSpec = {
  nav: nav('research'),
  intent: [
    'A persistent research record per company: investment thesis, bull, base and bear cases, catalysts, risks, valuation work, open questions and running notes.',
    'An auditable thesis history. A thesis is never silently rewritten — every change is recorded with what it said before, so you can see whether your view changed because the facts changed or because the price did.',
    'Thesis-change detection: when a filing or a result materially contradicts a stated thesis, say so, state the direction and magnitude, and leave the rewriting to you.',
  ],
  foundations: [
    {
      label: 'Thesis storage with revision history',
      detail:
        'Notes, status and an append-only revision log are implemented in the store. Updating a thesis records the previous text of every changed field.',
      path: 'src/persistence/store.ts',
    },
    {
      label: 'Thesis status on watchlist rows',
      detail:
        'Researching, watch, buy, hold, trim and exit are already assignable and persisted per symbol.',
      path: 'src/views/watchlists.ts',
    },
    {
      label: 'Quality-of-earnings signals',
      detail:
        'The observations that would trigger a thesis review are already computed, with their arithmetic attached.',
      path: 'src/calc/quality.ts',
    },
  ],
  missing: [
    'The notebook interface — the editor, the section structure and the history viewer.',
    'Change detection against filings, which depends on the Phase 3 filing-retrieval work.',
    'Linking a thesis to the specific figures it rests on, so that a change in those figures surfaces the thesis.',
  ],
  alternatives: [{ label: 'Open Watchlists', href: '/watchlists' }],
}

export const SCREENER_SPEC: RoadmapSpec = {
  nav: nav('screeners'),
  intent: [
    'Combined fundamental screens: revenue growth, FCF margin, ROIC, net debt to EBITDA, P/E, FCF yield, market cap and dividend yield, in any combination.',
    'Screens expressed the way an analyst states them — profitable US companies growing revenue above 10%, ROIC above 15%, net debt below 2x, trading under 20x earnings.',
    'Saved screens that can be re-run and compared over time, so you can see what entered and left a screen rather than only what is in it today.',
  ],
  foundations: [
    {
      label: 'Every screenable metric',
      detail:
        'All screening criteria are implemented as tested pure functions that return null rather than a misleading number when the input does not support them.',
      path: 'src/calc/metrics.ts',
    },
    {
      label: 'The fundamentals provider interface',
      detail:
        'Screening is a provider capability; the interface and the demo implementation exist.',
      path: 'src/providers/types.ts',
    },
  ],
  missing: [
    'The screen builder interface and the result table.',
    'A bulk fundamentals source. Screening the listed universe means loading fundamentals for thousands of companies, which needs a provider that serves them in bulk — SEC company-facts is the intended route.',
    'Server-side screen execution and caching.',
  ],
}

export const CALENDAR_SPEC: RoadmapSpec = {
  nav: nav('calendar'),
  intent: [
    'Earnings dates for held and watched names, economic releases with consensus and prior, and Treasury auction schedules in one timeline.',
    'Consequence rather than schedule: what each event could change about a position you hold or a thesis you have written.',
    'Post-event: what the print actually was against expectations, and which of your holdings it touched.',
  ],
  foundations: [
    {
      label: 'Macro series catalogue with release frequency',
      detail:
        'Every series declares its frequency and last observation date, which is the backbone of a release calendar.',
      path: 'src/providers/demo/macro.ts',
    },
    {
      label: 'Filing calendar',
      detail:
        'Filing cadence per company is already modelled, and EDGAR supplies the real dates when enabled.',
      path: 'src/providers/live/edgar.ts',
    },
  ],
  missing: [
    'The calendar interface.',
    'An earnings-date source. Confirmed dates come from company IR and are not in EDGAR until the 8-K is filed.',
    'Consensus estimates, which require a licensed estimates provider.',
  ],
  alternatives: [{ label: 'Open Macro', href: '/macro' }],
}

export const ALERTS_SPEC: RoadmapSpec = {
  nav: nav('alerts'),
  intent: [
    'Conditions worth being interrupted for: price and valuation thresholds, macro releases crossing a level, and quality-of-earnings signals appearing on a held name.',
    'Thesis-linked alerts — tell me when something happens that bears on what I wrote, not merely when a price moves.',
    'Delivery outside the terminal, by email or push, so an alert does not require the application to be open.',
  ],
  foundations: [
    {
      label: 'Deterministic metric evaluation',
      detail: 'Every condition an alert could test is already a tested pure function.',
      path: 'src/calc/metrics.ts',
    },
    {
      label: 'Server-side polling and caching',
      detail:
        'The server already polls providers with TTL caching and request coalescing — the substrate an alert evaluator runs on.',
      path: 'server/cache.ts',
    },
    {
      label: 'Persistence for alert definitions',
      detail: 'The versioned schema is in place; alert rules are an additive migration.',
      path: 'src/persistence/schema.ts',
    },
  ],
  missing: [
    'The rule builder and the alert list.',
    'A background evaluator that runs while the application is closed, which means server-side scheduling and a delivery channel.',
    'Notification transport — email or push — including the credentials for it.',
  ],
}
