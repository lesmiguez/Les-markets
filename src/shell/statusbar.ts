/**
 * The status bar.
 *
 * A permanent, honest statement of where the data on screen came from. In a
 * terminal that can serve live, delayed, degraded and synthetic data from six
 * independent slots, this is not chrome — it is the thing that makes every
 * other number on screen interpretable.
 */

import { h } from '../core/dom.ts'
import { fmtAge } from '../core/format.ts'
import { now } from '../core/clock.ts'
import type { Resource } from '../core/async.ts'
import type { SystemStatus } from '../providers/client.ts'
import { transportProblem, type ProviderMode } from '../providers/client.ts'

const SLOT_LABEL: Record<string, string> = {
  market: 'Market',
  fundamentals: 'Fundamentals',
  macro: 'Macro',
  news: 'News',
  filings: 'Filings',
  ai: 'AI',
}

/**
 * The word each slot state gets in the bar.
 *
 * "unconfigured" is spelled "demo" here because that is what the reader is
 * looking at; the distinction between "no key" and "pinned to demo" matters on
 * the Settings page, where it comes with the remedy, not in a status strip.
 */
const MODE_LABEL: Record<ProviderMode, string> = {
  live: 'live',
  stale: 'stale',
  degraded: 'degraded',
  demo: 'demo',
  unconfigured: 'demo',
}

export function statusBar(system: Resource<SystemStatus>): HTMLElement {
  return h(
    'footer',
    { class: 'statusbar', role: 'contentinfo' },

    () => {
      const status = system.data()
      const problem = transportProblem()

      if (problem) {
        return h(
          'div',
          { class: 'status-group is-error' },
          h('span', { class: 'status-dot is-error' }),
          h('span', { class: 'status-text', text: problem }),
        )
      }

      if (!status) {
        return h(
          'div',
          { class: 'status-group' },
          h('span', { class: 'status-text meta', text: 'Connecting…' }),
        )
      }

      return h(
        'div',
        { class: 'status-slots' },
        ...status.slots.map((slot) =>
          // An anchor, not a button: the router intercepts every internal link,
          // so this navigates in place. `window.location.assign` reloaded the
          // whole document, which is wasteful in the canonical application and
          // fatal in the artifact, where there is no server to reload from.
          h(
            'a',
            {
              class: `status-slot is-${slot.mode}`,
              attr: { href: '/settings' },
              title: `${SLOT_LABEL[slot.slot] ?? slot.slot}: ${slot.providerName}${slot.reason ? `\n\n${slot.reason}` : ''}${slot.lastError ? `\n\nLast error: ${slot.lastError.message}` : ''}`,
            },
            h('span', { class: `status-dot is-${slot.mode}` }),
            h('span', { class: 'status-slot-label', text: SLOT_LABEL[slot.slot] ?? slot.slot }),
            h('span', { class: 'status-slot-mode', text: MODE_LABEL[slot.mode] }),
          ),
        ),
      )
    },

    h('div', { class: 'statusbar-spacer' }),

    () => {
      const status = system.data()
      if (!status) return null
      // Only slots actually serving synthetic data are counted. A `stale` slot
      // is serving a real observation that has aged, and calling that "demo"
      // would be the exact misstatement this bar exists to prevent.
      const synthetic = status.slots.filter((s) => s.isDemo)
      if (synthetic.length === 0) return null
      // A link, not a label. On a phone the provider chips are hidden, so this
      // is the only route to Settings — where the reason each slot is synthetic
      // is stated, and where Appearance lives.
      return h(
        'a',
        {
          class: 'status-demo-warning',
          attr: { href: '/settings' },
          title:
            'Synthetic data is generated locally for interface development. It is internally consistent and deterministic, but it is not market data and must not be used for any decision. Tap for provider status.',
        },
        h('span', { class: 'status-demo-badge', text: 'DEMO DATA' }),
        // Short enough to survive a phone, where this is the only global
        // statement that the figures on screen are synthetic.
        h('span', {
          class: 'status-text',
          text: `${synthetic.length} of ${status.slots.length} providers synthetic`,
        }),
      )
    },

    () =>
      h(
        'div',
        { class: 'status-group is-quiet' },
        h('span', {
          class: 'status-text meta',
          text: (() => {
            const fetchedAt = system.state().fetchedAt
            now() // re-render each tick
            return fetchedAt ? `updated ${fmtAge(fetchedAt)} ago` : ''
          })(),
        }),
      ),
  )
}
