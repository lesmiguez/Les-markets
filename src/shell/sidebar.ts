/**
 * Left navigation.
 *
 * Restrained by design: the wordmark, one list, settings pinned at the
 * bottom. No badges, no counters, no avatars. The sidebar's job is to be
 * unambiguous and then get out of the way of the data.
 */

import { h } from '../core/dom.ts'
import type { Router } from '../core/router.ts'
import { store } from '../persistence/store.ts'
import { icon } from './icons.ts'
import { NAV, PHASE_LABEL, SETTINGS_ITEM, type NavItem } from './navigation.ts'

export function sidebar(router: Router<unknown>): HTMLElement {
  const collapsed = (): boolean => store.snapshot().settings.sidebarCollapsed

  const item = (nav: NavItem): HTMLElement =>
    h(
      'a',
      {
        class: () => `nav-item${router.isActive(nav.href, nav.href === '/') ? ' is-active' : ''}`,
        attr: { href: nav.href },
        aria: { current: () => (router.isActive(nav.href, nav.href === '/') ? 'page' : 'false') },
        title: () => (collapsed() ? `${nav.label} — ${nav.summary}` : nav.summary),
      },
      h('span', { class: 'nav-item-icon' }, icon(nav.icon)),
      h('span', { class: 'nav-item-label', text: nav.label }),
      nav.phase > 1
        ? h('span', {
            class: 'nav-item-phase',
            // "P3" is a number from a plan. What a reader needs from a
            // navigation badge is whether the destination works.
            title: `Not in V1 — this screen says what is missing and why, and shows nothing simulated.`,
            text: PHASE_LABEL[nav.phase],
          })
        : nav.key
          ? h('span', { class: 'nav-item-key', text: nav.key })
          : null,
    )

  return h(
    'nav',
    {
      class: () => `sidebar${collapsed() ? ' is-collapsed' : ''}`,
      aria: { label: 'Primary' },
    },

    h(
      'div',
      { class: 'brand' },
      h(
        'a',
        { class: 'brand-mark', attr: { href: '/' }, aria: { label: 'LES Markets, home' } },
        h(
          'span',
          { class: 'brand-word' },
          h('span', { class: 'brand-les', text: 'LES' }),
          h('span', { class: 'brand-rule' }),
          h('span', { class: 'brand-markets', text: 'Markets' }),
        ),
        h('span', { class: 'brand-tagline', text: 'Clarity. Context. Capital.' }),
      ),
    ),

    h('div', { class: 'nav-group' }, ...NAV.map(item)),

    h(
      'div',
      { class: 'sidebar-foot' },
      item(SETTINGS_ITEM),
      h(
        'button',
        {
          class: 'nav-collapse',
          attr: { type: 'button' },
          aria: { label: () => (collapsed() ? 'Expand sidebar' : 'Collapse sidebar') },
          title: () => (collapsed() ? 'Expand sidebar  ⌘\\' : 'Collapse sidebar  ⌘\\'),
          on: { click: () => store.toggleSidebar() },
        },
        h('span', { class: 'nav-item-icon' }, icon('collapse')),
        h('span', { class: 'nav-item-label', text: 'Collapse' }),
      ),
    ),
  )
}
