/**
 * Home — the executive market cockpit.
 *
 * Layout is a named CSS grid so the composition is declared in one place and
 * the responsive rearrangement is a grid-template change rather than a
 * different component tree.
 *
 *   strip                          (full width)
 *   read (≈68%)        heat (≈32%)
 *   indices  chart  movers  news
 *   macro    portfolio    company
 */

import { h } from '../core/dom.ts'
import type { Router } from '../core/router.ts'
import { marketStrip } from '../panels/strip.ts'
import { todaysReadPanel } from '../panels/todaysRead.ts'
import { heatMapPanel } from '../panels/heatmap.ts'
import { chartPanel } from '../panels/chart.ts'
import { indicesPanel } from '../panels/indices.ts'
import { moversPanel } from '../panels/movers.ts'
import { newsPanel } from '../panels/news.ts'
import { yieldCurvePanel } from '../panels/curve.ts'
import { portfolioIntelPanel } from '../panels/portfolioIntel.ts'
import { companyIntelPanel } from '../panels/companyIntel.ts'

export function homeView(router: Router<unknown>): HTMLElement {
  return h(
    'div',
    { class: 'view view-home' },
    marketStrip(),
    h(
      'div',
      { class: 'home-grid' },
      todaysReadPanel(),
      heatMapPanel({ area: 'heat', navigate: (href) => router.navigate(href) }),
      indicesPanel({ area: 'indices' }),
      chartPanel({
        symbol: 'SPX',
        title: 'S&P 500',
        subtitle: 'Primary chart',
        area: 'chart',
        defaultTimeframe: '1Y',
      }),
      moversPanel({ area: 'movers', limit: 8 }),
      newsPanel({ area: 'news', limit: 10 }),
      yieldCurvePanel({ area: 'macro' }),
      portfolioIntelPanel({ area: 'portfolio' }),
      companyIntelPanel({ area: 'company' }),
    ),
  )
}
