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
 */

import { h } from '../core/dom.ts'
import { onCleanup } from '../core/signal.ts'
import { createResource } from '../core/async.ts'
import { fmtAgo, fmtPct } from '../core/format.ts'
import { api } from '../providers/client.ts'
import { panel } from '../components/panel.ts'
import { claimParagraph, whatMatters } from '../components/claim.ts'
import { errorState, skeletonRows } from '../components/states.ts'
import { provenanceChip } from '../components/provenance.ts'
import type { MarketNarrative, MarketTheme } from '../domain/types.ts'

export function todaysReadPanel(): HTMLElement {
  const resource = createResource((signal) => api.ai.narrative(signal), {
    pollMs: 180_000,
    staleMs: 600_000,
    label: "Today's Read",
  })
  onCleanup(resource.dispose)

  const theme = (item: MarketTheme): HTMLElement =>
    h(
      'li',
      { class: `theme is-${item.direction}` },
      h('span', { class: 'theme-rank num', text: String(item.rank).padStart(2, '0') }),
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

  const body = (narrative: MarketNarrative): HTMLElement =>
    h(
      'div',
      { class: 'todays-read' },
      h(
        'div',
        { class: 'read-main' },
        h('h3', { class: 'read-headline', text: narrative.headline }),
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
    )

  return panel(
    {
      eyebrow: "Today's read",
      title: 'Market briefing',
      meta: h('span', {
        class: 'meta',
        text: 'Generated from the data on this page. Claims are labelled by kind.',
      }),
      area: 'read',
      className: 'panel-read',
    },
    () => {
      const state = resource.state()
      if (state.data === null && state.status === 'loading') {
        return h(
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
