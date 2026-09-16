/**
 * The market strip.
 *
 * Nine cross-asset readings as a row of compact tiles across the top of the
 * workspace. Peripheral vision, not a place to study: each tile is a level, a
 * move, and a thirty-session sparkline — enough to notice that something has
 * changed, which is the only job it has.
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
import { RIBBON_SYMBOLS, describe } from '../domain/instruments.ts'

/**
 * Where a tile leads. A routing concern, so it stays here; everything else a
 * tile needs — the label, the decimals, the currency prefix — comes from the
 * instrument registry, which is the one place that knows what these are.
 */
const LINKS: Record<string, string> = {
  US10Y: '/macro/rates',
  CL: '/macro/commodities',
  GC: '/macro/commodities',
  DTWEXBGS: '/macro/fx',
}

const ORDER = RIBBON_SYMBOLS

interface TileDisplay {
  name: string
  decimals: number
  prefix?: string
  suffix?: string
  href?: string
}

function displayFor(symbol: string): TileDisplay {
  const definition = describe(symbol)
  return {
    name: definition?.shortName ?? symbol,
    decimals: definition?.decimals ?? 2,
    ...(definition?.currencySymbol ? { prefix: definition.currencySymbol } : {}),
    ...(definition?.unit ? { suffix: definition.unit } : {}),
    ...(LINKS[symbol] ? { href: LINKS[symbol] } : {}),
  }
}

export function marketStrip(): HTMLElement {
  const resource = createResource((signal) => api.market.strip(ORDER, signal), {
    pollMs: 20_000,
    staleMs: 90_000,
    label: 'Market strip',
  })
  onCleanup(resource.dispose)

  const cell = (quote: QuoteWithSpark): HTMLElement => {
    const display = displayFor(quote.symbol)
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
        /**
         * A synthetic tile says so.
         *
         * The full provenance chip stays out of the ribbon — nine of them
         * across the top is noise and it crowds out the instrument names, and
         * the status bar carries the aggregate. But the aggregate is the thing
         * that fails in production: "1 of 6 providers synthetic" does not say
         * *which* tile, and the ribbon is the most-trusted row of numbers in
         * the product. One quiet mark on the tile that is not real closes that,
         * and in a live deployment it appears on the few that degraded rather
         * than on all nine.
         */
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
        // On the figures line, not the head: in the head it competed with the
        // instrument name for width and truncated it, which is the objection
        // the note above records and is worse than the problem it solves.
        quote.provenance.quality === 'demo'
          ? h('span', {
              class: 'strip-demo',
              title: quote.provenance.note ?? 'Synthetic data. Not a market observation.',
              text: 'DEMO',
            })
          : null,
      ),
      h('div', { class: 'strip-spark' }, sparkline(quote.spark, { width: 120, height: 24 })),
    ]

    return display.href
      ? h('a', { class: `strip-tile is-${dir} is-link`, attr: { href: display.href } }, ...body)
      : h('div', { class: `strip-tile is-${dir}` }, ...body)
  }

  /**
   * A tile with no source behind it.
   *
   * Deliberately quiet — an em dash where the level would be — because this is
   * a normal state for an instrument nobody licenses freely, not an error. The
   * title attribute carries the reason for anyone who hovers.
   */
  const missingCell = (symbol: string): HTMLElement => {
    const display = displayFor(symbol)
    const definition = describe(symbol)
    return h(
      'div',
      {
        class: 'strip-tile is-flat is-unavailable',
        attr: {
          title:
            definition?.unavailableReason ??
            `No source is currently available for ${display.name}.`,
        },
      },
      h('div', { class: 'strip-head' }, h('span', { class: 'strip-name', text: display.name })),
      h(
        'div',
        { class: 'strip-figures' },
        h('span', { class: 'strip-last num', text: '—' }),
        h('span', { class: 'strip-change num', text: 'no source' }),
      ),
    )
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
          ...ORDER.map(() => h('div', { class: 'strip-tile is-skeleton' }, skeletonBlock(38))),
        )
      }

      // A symbol the provider could not answer keeps its place on the ribbon
      // rather than vanishing from it. Dropping the tile would quietly shrink
      // the row from nine readings to eight, and a reader who was watching
      // small caps would simply stop seeing them without ever being told.
      const quotes = state.data

      return [
        state.error
          ? h('div', { class: 'strip-stale', title: state.error.message, text: 'stale' })
          : null,
        ...ORDER.map((symbol) => {
          const quote = quotes.find((q) => q.symbol === symbol)
          return quote ? cell(quote) : missingCell(symbol)
        }),
      ]
    },
  )
}
