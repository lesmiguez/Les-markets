/**
 * What is not in V1, and why.
 *
 * Each `because` is a real engineering reason rather than a schedule. "Coming
 * soon" tells a reader nothing they can act on; "screening the tracked universe
 * needs every company's filings at once, and this build fetches them one at a
 * time" tells them exactly what would have to change and lets them judge
 * whether to wait.
 */

import type { DeferredSpec } from './deferred.ts'
import { NAV } from '../shell/navigation.ts'
import { TRACKED_COMPANY_COUNT } from '../providers/demo/universe.ts'

const nav = (id: string) => NAV.find((n) => n.id === id) as (typeof NAV)[number]

export const SCREENER_DEFERRED: DeferredSpec = {
  nav: nav('screeners'),
  summary:
    `Filter companies on filed fundamentals — margins, returns on capital, leverage, cash generation — ` +
    `across the ${TRACKED_COMPANY_COUNT} companies this application follows.`,
  because:
    'A screener has to hold every company in the universe in memory at once, and this build fetches ' +
    'fundamentals one company at a time, on demand, direct from the SEC. Screening ' +
    `${TRACKED_COMPANY_COUNT} companies would mean ${TRACKED_COMPANY_COUNT} multi-megabyte filings on every ` +
    'page load. The missing piece is a warmed store of normalised fundamentals, not a filter interface — ' +
    'and building that store is the V1.1 work, not this.',
  assurance:
    'No screen results are shown. A screener over synthetic companies would return real-looking answers ' +
    'to a real question, which is the one thing worse than returning none.',
  alternatives: [
    {
      label: 'Compare',
      href: '/compare',
      detail: 'Two companies side by side on filed fundamentals, which is the same arithmetic at a smaller scale.',
    },
    {
      label: 'Company Intelligence',
      href: '/company',
      detail: 'One company in full: statements, quality of earnings, filings.',
    },
  ],
}

export const CALENDAR_DEFERRED: DeferredSpec = {
  nav: nav('calendar'),
  summary:
    'Earnings dates, economic releases, Federal Reserve meetings and dividend dates, on one timeline, ' +
    'with the figure that arrives when each one lands.',
  because:
    'None of the four sources this application holds publishes a forward schedule. The SEC files documents ' +
    'after the fact and announces nothing in advance; FRED and the Treasury publish observations, not ' +
    'release calendars; Alpaca prices instruments and does not carry corporate events. A real calendar needs ' +
    'a licensed events feed, and adding one to finish a screen is the wrong reason to take on a vendor.',
  assurance:
    'No events are displayed. Every date on a calendar is a claim about the future, and this application ' +
    'has no source entitled to make one.',
  alternatives: [
    {
      label: 'Macro',
      href: '/macro',
      detail: 'Thirty series with the date each observation actually describes — what has been released, not what will be.',
    },
    {
      label: 'Company filings',
      href: '/company',
      detail: 'The filing index for any company, from EDGAR, with real accession numbers and filing dates.',
    },
  ],
}

export const ALERTS_DEFERRED: DeferredSpec = {
  nav: nav('alerts'),
  summary:
    'Conditions you set once — a price level, a margin falling below a threshold, a filing appearing — ' +
    'evaluated whether or not you are looking, and delivered when they fire.',
  because:
    'The interface is the small half. An alert that only exists while a tab is open is not an alert, so the ' +
    'real requirement is a process that keeps running, a store that survives a restart, and a delivery ' +
    'channel — three pieces of infrastructure this application deliberately does not have. Half of it, built ' +
    'in the browser, would be a feature that silently fails the moment it matters.',
  assurance:
    'No alerts and no alert history are shown. Nothing here is armed, and nothing is pretending to watch.',
  alternatives: [
    {
      label: 'Watchlists',
      href: '/watchlists',
      detail: 'Price, valuation and your own thesis status per company, refreshed while the page is open.',
    },
    {
      label: 'Research',
      href: '/research',
      detail: 'Write down what would change your mind, so you recognise it when it happens.',
    },
  ],
}
