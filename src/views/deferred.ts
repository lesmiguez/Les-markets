/**
 * Screens that are deliberately not in V1.
 *
 * There are three honest things a navigation entry can do: work, be absent, or
 * say plainly that it does not work yet. The third is the right answer here,
 * because each of these screens has a real reason to exist and a real reason
 * not to exist yet, and hiding the entry would only make the reason invisible.
 *
 * What this page is not: an error state, a marketing panel, or a roadmap. The
 * roadmap view that used to serve these routes named source files and listed
 * what was already built beneath them — useful to whoever is writing the code,
 * noise to whoever is trying to use the product. This says what is missing, why
 * it is missing, and where to go instead, in that order, and then stops.
 *
 * The sentence that matters most on every one of them is the same: **nothing
 * simulated is displayed here.** A finance screen that shows plausible
 * synthetic events is worse than one that shows nothing, because the second
 * kind of wrong is visible.
 */

import { h } from '../core/dom.ts'
import { PHASE_LABEL, type NavItem } from '../shell/navigation.ts'

export interface DeferredSpec {
  nav: NavItem
  /** One sentence: what the finished screen would be. */
  summary: string
  /** Why it is not in V1. Concrete, not "coming soon". */
  because: string
  /**
   * The explicit statement that nothing is fabricated. Worded per screen
   * because "no simulated events" and "no simulated alerts" are different
   * promises.
   */
  assurance: string
  /** Real places to go in the meantime. Only screens that actually work. */
  alternatives?: Array<{ label: string; href: string; detail: string }>
}

export function deferredView(spec: DeferredSpec): HTMLElement {
  return h(
    'div',
    { class: 'view view-deferred' },
    h(
      'section',
      { class: 'deferred' },
      h(
        'div',
        { class: 'deferred-head' },
        h('span', { class: 'label', text: PHASE_LABEL[spec.nav.phase] ?? 'Planned' }),
        h('h1', { class: 'deferred-title', text: spec.nav.label }),
      ),

      h('p', { class: 'deferred-summary' }, h('span', { text: spec.summary })),
      h('p', { class: 'deferred-because' }, h('span', { text: spec.because })),

      // Set apart by a rule rather than a box: it is the one line on the page
      // that is a promise rather than a description.
      h('p', { class: 'deferred-assurance' }, h('span', { text: spec.assurance })),

      spec.alternatives && spec.alternatives.length > 0
        ? h(
            'div',
            { class: 'deferred-alternatives' },
            h('span', { class: 'label', text: 'In the meantime' }),
            h(
              'div',
              { class: 'deferred-links' },
              ...spec.alternatives.map((alt) =>
                h(
                  'a',
                  { class: 'deferred-link', attr: { href: alt.href } },
                  h('span', { class: 'deferred-link-label', text: alt.label }),
                  h('span', { class: 'deferred-link-detail', text: alt.detail }),
                ),
              ),
            ),
          )
        : null,
    ),
  )
}
