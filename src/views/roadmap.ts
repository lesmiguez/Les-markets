/**
 * The planned-capability screen.
 *
 * Navigation to something that does not exist yet is a dead end, and a
 * grey "coming soon" box is a worse one. This screen states precisely what is
 * planned, what already exists beneath it, and what is missing — so the reader
 * knows whether to wait for it or work around it.
 *
 * Every claim on this page is checkable against the repository, which is the
 * only reason it is worth showing at all.
 */

import { h } from '../core/dom.ts'
import { panel } from '../components/panel.ts'
import { icon } from '../shell/icons.ts'
import { PHASE_LABEL, type NavItem } from '../shell/navigation.ts'

export interface RoadmapSpec {
  nav: NavItem
  /** What the finished screen does. */
  intent: string[]
  /** What is already built and tested underneath it. */
  foundations: Array<{ label: string; detail: string; path: string }>
  /** What is genuinely not built. */
  missing: string[]
  /** Where to go in the meantime. */
  alternatives?: Array<{ label: string; href: string }>
}

export function roadmapView(spec: RoadmapSpec): HTMLElement {
  const { nav } = spec

  return h(
    'div',
    { class: 'view view-roadmap' },
    h(
      'div',
      { class: 'roadmap-grid' },

      panel(
        {
          eyebrow: PHASE_LABEL[nav.phase],
          title: nav.label,
          className: 'panel-roadmap-main',
        },
        h(
          'div',
          { class: 'roadmap-head' },
          h('span', { class: 'roadmap-icon' }, icon(nav.icon, { size: 22 })),
          h('p', { class: 'roadmap-summary headline', text: nav.summary }),
        ),
        h(
          'section',
          { class: 'roadmap-section' },
          h('span', { class: 'label', text: 'What this screen will do' }),
          h(
            'ul',
            { class: 'roadmap-list' },
            ...spec.intent.map((item) => h('li', { class: 'prose', text: item })),
          ),
        ),
        h(
          'section',
          { class: 'roadmap-section' },
          h('span', { class: 'label', text: 'Not built yet' }),
          h(
            'ul',
            { class: 'roadmap-list is-missing' },
            ...spec.missing.map((item) => h('li', { class: 'prose', text: item })),
          ),
        ),
        spec.alternatives?.length
          ? h(
              'section',
              { class: 'roadmap-section' },
              h('span', { class: 'label', text: 'In the meantime' }),
              h(
                'div',
                { class: 'roadmap-alternatives' },
                ...spec.alternatives.map((alt) =>
                  h('a', {
                    class: 'btn btn-subtle btn-sm',
                    attr: { href: alt.href },
                    text: alt.label,
                  }),
                ),
              ),
            )
          : null,
      ),

      panel(
        {
          eyebrow: 'Already built',
          title: 'Foundations in place',
          className: 'panel-roadmap-side',
          meta: h('span', {
            class: 'meta',
            text: 'These exist in the codebase today and are covered by tests. The screen above is the interface over them.',
          }),
        },
        h(
          'ul',
          { class: 'foundation-list' },
          ...spec.foundations.map((item) =>
            h(
              'li',
              { class: 'foundation' },
              h('span', { class: 'foundation-check' }, icon('check', { size: 12 })),
              h(
                'div',
                { class: 'foundation-body' },
                h('span', { class: 'foundation-label', text: item.label }),
                h('p', { class: 'foundation-detail', text: item.detail }),
                h('code', { class: 'foundation-path mono', text: item.path }),
              ),
            ),
          ),
        ),
      ),
    ),
  )
}
