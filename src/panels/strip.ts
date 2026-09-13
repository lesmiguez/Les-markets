/**
 * The market strip.
 *
 * Nine cross-asset readings in a single band across the top of the terminal.
 * Compact on purpose: this is peripheral vision, not a place to study. Each
 * cell is a level, a move, and a thirty-session sparkline — enough to notice
 * that something has changed, which is the only job it has.
 */

import { h } from '../core/dom.ts'
import { onCleanup } from '../core/signal.ts'
import { createResource } from '../core/async.ts'
import { direction, fmtChange, fmtPct, fmtPrice } from '../core/format.ts'
import { api } from '../providers/client.ts'
import { sparkline } from '../charts/sparkline.ts'
import { skeletonBlock } from '../components/states.ts'
import { teachButton } from '../components/teach.ts'
import type { QuoteWithSpark } from '../domain/types.ts'

/** Display names and formatting rules, keyed by symbol. */
const DISPLAY: Record<
  string,
  { name: string; decimals: number; prefix?: string; suffix?: string; href?: string }
> = {
  SPX: { name: 'S&P 500', decimals: 2 },
  NDX: { name: 'NASDAQ', decimals: 2 },
  RUT: { name: 'Russell 2000', decimals: 2 },
  DJI: { name: 'Dow Jones', decimals: 2 },
  US10Y: { name: '10Y Treasury', decimals: 2, suffix: '%', href: '/macro/rates' },
  VIX: { name: 'VIX', decimals: 2 },
  CL: { name: 'WTI Crude', decimals: 2, prefix: '$', href: '/macro/commodities' },
  GC: { name: 'Gold', decimals: 2, prefix: '$', href: '/macro/commodities' },
  DXY: { name: 'DXY', decimals: 2, href: '/macro/fx' },
}

const ORDER = ['SPX', 'NDX', 'RUT', 'DJI', 'US10Y', 'VIX', 'CL', 'GC', 'DXY']

export function marketStrip(): HTMLElement {
  const resource = createResource((signal) => api.market.strip(ORDER, signal), {
    pollMs: 20_000,
    staleMs: 90_000,
    label: 'Market strip',
  })
  onCleanup(resource.dispose)

  const cell = (quote: QuoteWithSpark): HTMLElement => {
    const display = DISPLAY[quote.symbol] ?? { name: quote.symbol, decimals: 2 }
    const dir = direction(quote.changePct)
    // Rate moves are conventionally read in basis points, not percent.
    const isRate = quote.symbol === 'US10Y'
    const changeText = isRate
      ? `${quote.change >= 0 ? '+' : '−'}${Math.abs(quote.change * 100).toFixed(0)}bp`
      : fmtChange(quote.change, { decimals: display.decimals })

    const body = [
      h(
        'div',
        { class: 'strip-head' },
        h('span', { class: 'strip-name', text: display.name }),
        // Provenance lives in the status bar for the strip: nine DEMO chips
        // across the top is noise, and it crowds out the instrument names.
        teachButton(quote.symbol, {
          value: `${display.prefix ?? ''}${fmtPrice(quote.last, { decimals: display.decimals })}${display.suffix ?? ''}`,
          label: display.name,
        }),
      ),
      h(
        'div',
        { class: 'strip-figures' },
        h('span', {
          class: 'strip-last num',
          text: `${display.prefix ?? ''}${fmtPrice(quote.last, { decimals: display.decimals })}${display.suffix ?? ''}`,
        }),
        h(
          'span',
          { class: `strip-change num ${dir}` },
          h('span', { class: 'strip-change-abs', text: changeText }),
          h('span', { class: 'strip-change-pct', text: fmtPct(quote.changePct) }),
        ),
      ),
      h('div', { class: 'strip-spark' }, sparkline(quote.spark, { width: 78, height: 22 })),
    ]

    return display.href
      ? h('a', { class: `strip-cell is-${dir} is-link`, attr: { href: display.href } }, ...body)
      : h('div', { class: `strip-cell is-${dir}` }, ...body)
  }

  return h(
    'div',
    { class: 'market-strip', role: 'region', aria: { label: 'Market overview' } },
    () => {
      const state = resource.state()
      if (state.data === null) {
        return h(
          'div',
          { class: 'strip-skeleton' },
          ...ORDER.map(() => h('div', { class: 'strip-cell is-skeleton' }, skeletonBlock(38))),
        )
      }

      const quotes = state.data
      const ordered = ORDER.map((symbol) => quotes.find((q) => q.symbol === symbol)).filter(
        (q): q is QuoteWithSpark => q !== undefined,
      )

      return [
        state.error
          ? h('div', { class: 'strip-stale', title: state.error.message, text: 'stale' })
          : null,
        ...ordered.map(cell),
      ]
    },
  )
}
