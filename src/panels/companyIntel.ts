/**
 * Company intelligence entry panel.
 *
 * The home page's way into company work: recently opened names, the active
 * watchlist, and a snapshot of one company so the panel is doing something
 * rather than only offering links.
 */

import { h } from '../core/dom.ts'
import { onCleanup } from '../core/signal.ts'
import { createResource } from '../core/async.ts'
import { direction, fmtCompact, fmtMultiple, fmtPct, fmtPrice } from '../core/format.ts'
import { api } from '../providers/client.ts'
import { store } from '../persistence/store.ts'
import { panel } from '../components/panel.ts'
import { errorState, skeletonRows } from '../components/states.ts'
import { rangeBar } from '../components/value.ts'
import type { CompanyFundamentals, Quote } from '../domain/types.ts'

/** Shown before the user has opened anything — a well-known industrial. */
const DEFAULT_SYMBOL = 'CAT'

export function companyIntelPanel(options: { area?: string } = {}): HTMLElement {
  const focus = (): string => store.snapshot().recentSymbols[0] ?? DEFAULT_SYMBOL

  const resource = createResource(
    async (signal): Promise<{ quote: Quote | null; fundamentals: CompanyFundamentals | null }> => {
      const symbol = focus()
      const [quotes, fundamentals] = await Promise.all([
        api.market.quotes([symbol], signal),
        api.company.fundamentals(symbol, signal).catch(() => null),
      ])
      return { quote: quotes[0] ?? null, fundamentals }
    },
    { pollMs: 60_000, staleMs: 240_000, label: 'Company snapshot' },
  )
  onCleanup(resource.dispose)

  const recents = (): HTMLElement => {
    const list = store.snapshot().recentSymbols
    const watchlist = store
      .snapshot()
      .watchlists.find((w) => w.id === store.snapshot().activeWatchlistId)
    const symbols =
      list.length > 0
        ? list.slice(0, 8)
        : (watchlist?.entries.slice(0, 8).map((e) => e.symbol) ?? [])

    return h(
      'div',
      { class: 'ci-recents' },
      h(
        'div',
        { class: 'section-label' },
        h('span', {
          class: 'label',
          text: list.length > 0 ? 'Recently opened' : (watchlist?.name ?? 'Watchlist'),
        }),
      ),
      symbols.length === 0
        ? h('p', { class: 'meta', text: 'Open a company to build a history here.' })
        : h(
            'div',
            { class: 'ci-chips' },
            ...symbols.map((symbol) =>
              h('a', { class: 'ci-chip', attr: { href: `/company/${symbol}` }, text: symbol }),
            ),
          ),
    )
  }

  return panel(
    {
      eyebrow: 'Company intelligence',
      title: 'Research a company',
      area: options.area ?? 'company',
      className: 'panel-company-intel',
      actions: h('a', { class: 'btn btn-ghost btn-sm', attr: { href: '/company' }, text: 'Open' }),
    },
    recents(),
    () => {
      const state = resource.state()
      if (state.data === null && state.status === 'loading') return skeletonRows(4, { height: 18 })
      if (state.data === null) {
        return errorState({
          error: state.error,
          impact: 'The company snapshot is unavailable.',
          compact: true,
        })
      }

      const { quote, fundamentals } = state.data
      if (!quote) return null
      const valuation = fundamentals?.valuation
      const profile = fundamentals?.profile

      const metric = (label: string, value: string): HTMLElement =>
        h(
          'div',
          { class: 'ci-metric' },
          h('span', { class: 'ci-metric-label label', text: label }),
          h('span', { class: 'ci-metric-value num', text: value }),
        )

      return h(
        'a',
        { class: 'ci-snapshot', attr: { href: `/company/${quote.symbol}` } },
        h(
          'div',
          { class: 'ci-snapshot-head' },
          h(
            'div',
            { class: 'ci-identity' },
            h('span', { class: 'ticker ci-ticker', text: quote.symbol }),
            h('span', { class: 'ci-name truncate', text: profile?.instrument.name ?? '' }),
          ),
          h(
            'div',
            { class: 'ci-quote' },
            h('span', { class: 'ci-price num', text: fmtPrice(quote.last) }),
            h('span', {
              class: `ci-change num ${direction(quote.changePct)}`,
              text: fmtPct(quote.changePct),
            }),
          ),
        ),
        profile?.instrument.sector
          ? h('div', {
              class: 'ci-sector meta truncate',
              text: `${profile.instrument.sector} · ${profile.instrument.industry ?? ''}`,
            })
          : null,
        h(
          'div',
          { class: 'ci-metrics' },
          metric('Mkt cap', fmtCompact(quote.marketCap)),
          metric('P/E', fmtMultiple(valuation?.peTrailing)),
          metric('EV/EBITDA', fmtMultiple(valuation?.evEbitda)),
          metric(
            'FCF yield',
            valuation?.fcfYield !== undefined ? `${valuation.fcfYield.toFixed(1)}%` : '—',
          ),
        ),
        quote.week52Range
          ? h(
              'div',
              { class: 'ci-range' },
              h('span', { class: 'label', text: '52-week range' }),
              rangeBar(quote.last, quote.week52Range[0], quote.week52Range[1], {
                showLabels: true,
              }),
            )
          : null,
      )
    },
  )
}
