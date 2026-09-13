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
import { transportProblem } from '../providers/client.ts'

const SLOT_LABEL: Record<string, string> = {
  market: 'Market',
  fundamentals: 'Fundamentals',
  macro: 'Macro',
  news: 'News',
  filings: 'Filings',
  ai: 'AI',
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
          h(
            'button',
            {
              class: `status-slot is-${slot.mode}`,
              attr: { type: 'button' },
              title: `${SLOT_LABEL[slot.slot] ?? slot.slot}: ${slot.providerName}${slot.reason ? `\n\n${slot.reason}` : ''}${slot.lastError ? `\n\nLast error: ${slot.lastError.message}` : ''}`,
              on: { click: () => window.location.assign('/settings') },
            },
            h('span', { class: `status-dot is-${slot.mode}` }),
            h('span', { class: 'status-slot-label', text: SLOT_LABEL[slot.slot] ?? slot.slot }),
            h('span', {
              class: 'status-slot-mode',
              text: slot.mode === 'live' ? 'live' : slot.mode === 'degraded' ? 'degraded' : 'demo',
            }),
          ),
        ),
      )
    },

    h('div', { class: 'statusbar-spacer' }),

    () => {
      const status = system.data()
      if (!status) return null
      if (!status.anyDemo) return null
      const demoCount = status.slots.filter((s) => s.mode !== 'live').length
      return h(
        'div',
        {
          class: 'status-demo-warning',
          title:
            'Synthetic data is generated locally for interface development. It is internally consistent and deterministic, but it is not market data and must not be used for any decision.',
        },
        h('span', { class: 'status-demo-badge', text: 'DEMO DATA' }),
        h('span', {
          class: 'status-text',
          text: `${demoCount} of ${status.slots.length} providers are serving synthetic data`,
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
