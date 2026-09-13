/**
 * Today's Read — the intellectual centre of the home page.
 *
 * A morning briefing, not a news feed: a headline that states the day's
 * cross-asset relationship, a short body that supports it, one sentence on
 * what actually matters, and a ranked list of themes.
 *
 * Every sentence carries its claim type. That is what separates this from
 * market commentary — the reader can see which parts are observation, which
 * are arithmetic, and which are one reasonable reading among several.
 *
 * Composition: the panel opens with a masthead rather than the standard panel
 * header, because this is the one surface in the application that should read
 * as an edition rather than as a module. The only imagery is the index's own
 * thirty-session path, drawn very large and very faint across the foot of the
 * masthead — atmosphere that is literally the subject, so nothing decorative
 * and nothing borrowed enters the product.
 */

import { h } from '../core/dom.ts'
import { onCleanup } from '../core/signal.ts'
import { createResource } from '../core/async.ts'
import { direction, fmtAgo, fmtPct, fmtPrice } from '../core/format.ts'
import { api } from '../providers/client.ts'
import { panel } from '../components/panel.ts'
import { sparkline } from '../charts/sparkline.ts'
import { claimParagraph, whatMatters } from '../components/claim.ts'
import { errorState, skeletonRows } from '../components/states.ts'
import { provenanceChip } from '../components/provenance.ts'
import type { MarketNarrative, MarketTheme, QuoteWithSpark } from '../domain/types.ts'

/** "Saturday, 13 September" — the masthead dateline. */
const DATELINE = new Intl.DateTimeFormat('en-GB', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
})

export function todaysReadPanel(): HTMLElement {
  const resource = createResource((signal) => api.ai.narrative(signal), {
    pollMs: 180_000,
    staleMs: 600_000,
    label: "Today's Read",
  })
  onCleanup(resource.dispose)

  // The index behind the briefing. Its own path is the masthead's artwork, and
  // its level anchors the headline in a number.
  const index = createResource((signal) => api.market.strip(['SPX'], signal), {
    pollMs: 180_000,
    staleMs: 600_000,
    label: 'Index state',
  })
  onCleanup(index.dispose)

  const theme = (item: MarketTheme): HTMLElement =>
    h(
      'li',
      { class: `theme is-${item.direction}` },
      h('span', { class: 'theme-rank num', text: String(item.rank) }),
      h(
        'div',
        { class: 'theme-body' },
        h(
          'div',
          { class: 'theme-head' },
          h('span', { class: 'theme-title', text: item.title }),
          item.magnitude !== undefined
            ? h('span', {
                class: `theme-magnitude num ${item.direction}`,
                text: item.tags?.includes('rates')
                  ? `${item.magnitude >= 0 ? '+' : '−'}${Math.abs(item.magnitude).toFixed(0)}bp`
                  : fmtPct(item.magnitude),
              })
            : null,
        ),
        h('p', { class: 'theme-detail', text: item.detail }),
      ),
    )

  /** The index state line, and the faint path behind it. */
  const masthead = (headline: string): HTMLElement => {
    const quote: QuoteWithSpark | undefined = index.data()?.[0]
    const dir = quote ? direction(quote.changePct) : 'flat'

    return h(
      'header',
      { class: `read-masthead is-${dir}` },

      // Thirty sessions of the index, bled to the masthead's edges at very low
      // contrast. `preserveAspectRatio: none` lets it stretch to whatever width
      // the panel has without a second layout pass.
      quote
        ? h(
            'div',
            { class: 'read-art', aria: { hidden: 'true' } },
            sparkline(quote.spark, { width: 600, height: 120, strokeWidth: 1.5 }),
          )
        : null,

      h(
        'div',
        { class: 'read-kicker' },
        h('span', { class: 'eyebrow', text: "Today's Read" }),
        h('span', { class: 'read-dateline', text: DATELINE.format(new Date()) }),
      ),

      h('h2', { class: 'read-headline', text: headline }),

      quote
        ? h(
            'div',
            { class: 'read-index' },
            h('span', { class: 'read-index-name', text: 'S&P 500' }),
            h('span', {
              class: 'read-index-level num',
              text: fmtPrice(quote.last, { decimals: 2 }),
            }),
            h('span', {
              class: `read-index-change num ${dir}`,
              text: fmtPct(quote.changePct),
            }),
          )
        : null,
    )
  }

  const body = (narrative: MarketNarrative): HTMLElement =>
    h(
      'div',
      { class: 'read-layout' },
      masthead(narrative.headline),
      h(
        'div',
        { class: 'todays-read' },
        h(
          'div',
          { class: 'read-main' },
          h(
            'div',
            { class: 'read-body' },
            ...narrative.body.map((claim) => claimParagraph(claim, { quiet: true })),
          ),
          whatMatters(narrative.whatMatters),
          h(
            'div',
            { class: 'read-foot' },
            provenanceChip(narrative.provenance),
            h('span', {
              class: 'meta',
              text: `${narrative.engine} · ${fmtAgo(narrative.generatedAt)}`,
            }),
          ),
        ),
        h(
          'div',
          { class: 'read-themes' },
          h(
            'div',
            { class: 'section-label' },
            h('span', { class: 'label', text: 'Key themes today' }),
          ),
          h('ol', { class: 'theme-list' }, ...narrative.themes.map(theme)),
        ),
      ),
    )

  return panel(
    {
      area: 'read',
      className: 'panel-read',
      flush: true,
    },
    () => {
      const state = resource.state()
      if (state.data === null && state.status === 'loading') {
        return h(
          'div',
          { class: 'read-layout' },
          h(
            'header',
            { class: 'read-masthead' },
            skeletonRows(2, { height: 30, widths: [40, 78] }),
          ),
          h(
            'div',
            { class: 'todays-read' },
            h(
              'div',
              { class: 'read-main' },
              skeletonRows(6, { height: 15, widths: [96, 88, 92, 70, 84, 60] }),
            ),
            h(
              'div',
              { class: 'read-themes' },
              skeletonRows(5, { height: 26, widths: [90, 86, 92, 80, 88] }),
            ),
          ),
        )
      }
      if (state.data === null) {
        return errorState({
          error: state.error,
          impact: 'The market briefing is unavailable. All data panels below are unaffected.',
          onRetry: () => void resource.refresh(),
        })
      }
      return body(state.data)
    },
  )
}
