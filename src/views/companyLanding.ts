/**
 * Company Intelligence landing.
 *
 * Reached by navigating to Company Intelligence without a ticker. Its job is
 * to get you to a company in one keystroke, and to show what you were last
 * looking at so returning to work does not require remembering.
 */

import { h } from '../core/dom.ts'
import { onCleanup, signal } from '../core/signal.ts'
import { debounce } from '../core/async.ts'
import type { Router } from '../core/router.ts'
import type { Instrument } from '../domain/types.ts'
import { api } from '../providers/client.ts'
import { store } from '../persistence/store.ts'
import { panel } from '../components/panel.ts'
import { emptyState } from '../components/states.ts'
import { icon } from '../shell/icons.ts'

export function companyLandingView(router: Router<unknown>): HTMLElement {
  const query = signal('')
  const results = signal<Instrument[]>([])
  const searching = signal(false)

  const search = debounce((value: string) => {
    if (!value.trim()) {
      results.set([])
      searching.set(false)
      return
    }
    void api.market
      .search(value)
      .then((r) => results.set(r))
      .catch(() => results.set([]))
      .finally(() => searching.set(false))
  }, 140)
  onCleanup(search.cancel)

  const resultRow = (instrument: Instrument): HTMLElement =>
    h(
      'a',
      { class: 'search-result', attr: { href: `/company/${instrument.symbol}` } },
      h('span', { class: 'ticker search-result-symbol', text: instrument.symbol }),
      h('span', { class: 'search-result-name truncate', text: instrument.name }),
      h('span', {
        class: 'search-result-sector meta truncate',
        text: instrument.sector ?? instrument.assetClass,
      }),
      icon('chevron', { size: 12 }),
    )

  const chips = (symbols: readonly string[], label: string): HTMLElement | null =>
    symbols.length === 0
      ? null
      : h(
          'section',
          { class: 'landing-section' },
          h('span', { class: 'label', text: label }),
          h(
            'div',
            { class: 'ci-chips' },
            ...symbols.map((symbol) =>
              h('a', { class: 'ci-chip', attr: { href: `/company/${symbol}` }, text: symbol }),
            ),
          ),
        )

  return h(
    'div',
    { class: 'view view-company-landing' },
    panel(
      {
        eyebrow: 'Company intelligence',
        title: 'Search any public company',
        className: 'panel-landing',
      },
      h(
        'div',
        { class: 'landing-search' },
        h('span', { class: 'landing-search-icon' }, icon('search', { size: 15 })),
        h('input', {
          class: 'landing-search-input',
          attr: {
            type: 'search',
            placeholder: 'Ticker or company name',
            'aria-label': 'Search companies',
            autocomplete: 'off',
            autofocus: 'true',
          },
          on: {
            input: (ev: Event) => {
              const value = (ev.target as HTMLInputElement).value
              query.set(value)
              searching.set(value.trim().length > 0)
              search(value)
            },
            keydown: (ev: Event) => {
              if ((ev as KeyboardEvent).key !== 'Enter') return
              const first = results()[0]
              if (first) router.navigate(`/company/${first.symbol}`)
            },
          },
        }),
      ),

      () => {
        const list = results()
        if (query().trim() && list.length === 0 && !searching()) {
          return emptyState({
            title: `No match for “${query().trim()}”`,
            detail:
              'The demo universe covers roughly seventy large-cap US names. With a live market-data provider configured, this searches the full listed universe.',
            compact: true,
          })
        }
        if (list.length === 0) return null
        return h('div', { class: 'search-results' }, ...list.map(resultRow))
      },

      chips(store.snapshot().recentSymbols, 'Recently opened'),
      chips(
        store
          .snapshot()
          .watchlists.find((w) => w.id === store.snapshot().activeWatchlistId)
          ?.entries.map((e) => e.symbol) ?? [],
        'Active watchlist',
      ),
    ),
  )
}
