/**
 * Latest news.
 *
 * Time, headline, source, related securities. No thumbnails, no excerpts
 * beyond a line, no infinite scroll — this is a scan column, and anything that
 * slows the scan is working against it.
 */

import { h } from '../core/dom.ts'
import { onCleanup } from '../core/signal.ts'
import { createResource } from '../core/async.ts'
import { fmtAgo, fmtTime } from '../core/format.ts'
import { api } from '../providers/client.ts'
import { panel } from '../components/panel.ts'
import { provenanceChip } from '../components/provenance.ts'
import { emptyState, errorState, skeletonRows } from '../components/states.ts'
import type { NewsItem } from '../domain/types.ts'

export function newsPanel(
  options: { area?: string; limit?: number; symbols?: string[] } = {},
): HTMLElement {
  const limit = options.limit ?? 12

  const resource = createResource((signal) => api.news.latest(limit, options.symbols, signal), {
    pollMs: 90_000,
    staleMs: 300_000,
    label: 'News',
  })
  onCleanup(resource.dispose)

  const item = (story: NewsItem): HTMLElement => {
    const inner = [
      h(
        'div',
        { class: 'news-meta' },
        h('time', {
          class: 'news-time num',
          attr: { datetime: story.publishedAt },
          title: fmtAgo(story.publishedAt),
          text: fmtTime(story.publishedAt),
        }),
        h('span', { class: 'news-source truncate', text: story.source }),
      ),
      h('p', { class: 'news-headline clamp-2', text: story.headline }),
      story.symbols?.length
        ? h(
            'div',
            { class: 'news-symbols' },
            ...story.symbols.slice(0, 4).map((symbol) =>
              h('a', {
                class: 'news-symbol',
                attr: { href: `/company/${symbol}` },
                text: symbol,
              }),
            ),
          )
        : null,
    ]

    return story.url
      ? h(
          'a',
          {
            class: 'news-item is-link',
            attr: { href: story.url, target: '_blank', rel: 'noopener noreferrer' },
            data: { external: '' },
          },
          ...inner,
        )
      : h('article', { class: 'news-item' }, ...inner)
  }

  return panel(
    {
      title: 'Latest news',
      area: options.area ?? 'news',
      className: 'panel-news',
      flush: true,
      scroll: true,
      // A synthetic headline is the most convincing kind of synthetic data
      // there is: it reads as journalism. The chip says which wire it came
      // from, and there is one wire per fetch.
      meta: () => {
        const first = resource.data()?.[0]
        return first ? provenanceChip(first.provenance, { compact: true }) : null
      },
    },
    () => {
      const state = resource.state()
      if (state.data === null && state.status === 'loading') {
        return h(
          'div',
          { class: 'panel-inset' },
          skeletonRows(6, { height: 30, widths: [92, 84, 96, 78, 88, 70] }),
        )
      }
      if (state.data === null) {
        return errorState({
          error: state.error,
          impact: 'Headlines are unavailable. Market data is unaffected.',
          onRetry: () => void resource.refresh(),
          compact: true,
        })
      }
      if (state.data.length === 0) {
        return emptyState({
          title: 'No headlines',
          detail: 'Nothing has come across the wire.',
          compact: true,
        })
      }
      return h('div', { class: 'news-list' }, ...state.data.map(item))
    },
  )
}
