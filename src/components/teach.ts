/**
 * Teach Me — a drawer that opens over the terminal without navigating away.
 *
 * Losing your place is the reason in-app explanation usually goes unused. The
 * drawer keeps the number you were looking at on screen behind it, and it
 * opens at the level you last chose, so a reader who wants the technical
 * answer stops being shown the beginner one.
 */

import { h } from '../core/dom.ts'
import { signal } from '../core/signal.ts'
import type { TeachLevel, TeachTopic } from '../domain/types.ts'
import { TOPIC_BY_ID, TOPIC_FOR_KEY } from '../teach/topics.ts'

const LEVEL_LABEL: Record<TeachLevel, string> = {
  1: 'Plain English',
  2: 'Professional',
  3: 'Technical',
}

const LEVEL_HINT: Record<TeachLevel, string> = {
  1: 'What it is and why it is mentioned.',
  2: 'How it is used in practice, including where it misleads.',
  3: 'Construction, mechanics and second-order effects.',
}

/** Remembered across openings — a reader who wants level 3 wants it every time. */
const level = signal<TeachLevel>(2)

let drawer: HTMLElement | null = null
let backdrop: HTMLElement | null = null
let lastFocused: HTMLElement | null = null

export function closeTeach(): void {
  drawer?.remove()
  backdrop?.remove()
  drawer = null
  backdrop = null
  document.removeEventListener('keydown', onKeydown, true)
  lastFocused?.focus()
  lastFocused = null
}

function onKeydown(ev: KeyboardEvent): void {
  if (ev.key === 'Escape') {
    ev.stopPropagation()
    closeTeach()
  }
}

/** Open Teach Me for a topic id, or for a metric/series key. */
export function openTeach(idOrKey: string, context?: { value?: string; label?: string }): void {
  const topicId = TOPIC_BY_ID.has(idOrKey) ? idOrKey : TOPIC_FOR_KEY[idOrKey]
  const topic = topicId ? TOPIC_BY_ID.get(topicId) : undefined
  if (!topic) return

  closeTeach()
  lastFocused = document.activeElement as HTMLElement | null

  backdrop = h('div', { class: 'teach-backdrop', on: { click: closeTeach } })
  drawer = buildDrawer(topic, context)

  document.body.append(backdrop, drawer)
  document.addEventListener('keydown', onKeydown, true)
  // Focus the dialog so Escape works and screen readers announce it.
  requestAnimationFrame(() => drawer?.querySelector<HTMLElement>('.teach-close')?.focus())
}

function buildDrawer(topic: TeachTopic, context?: { value?: string; label?: string }): HTMLElement {
  return h(
    'aside',
    {
      class: 'teach-drawer',
      role: 'dialog',
      attr: { 'aria-modal': 'true', 'aria-label': `Teach me: ${topic.title}` },
    },
    h(
      'header',
      { class: 'teach-head' },
      h(
        'div',
        { class: 'teach-head-titles' },
        h('span', { class: 'label', text: 'Teach me' }),
        h('h2', { class: 'teach-title', text: topic.title }),
        context?.value
          ? h(
              'div',
              { class: 'teach-context' },
              h('span', { class: 'teach-context-label', text: context.label ?? 'Currently' }),
              h('span', { class: 'teach-context-value num', text: context.value }),
            )
          : null,
      ),
      h('button', {
        class: 'teach-close btn btn-ghost btn-sm',
        attr: { type: 'button' },
        aria: { label: 'Close' },
        text: 'Esc',
        on: { click: closeTeach },
      }),
    ),

    h('p', { class: 'teach-oneline', text: topic.oneLine }),

    h(
      'div',
      { class: 'teach-levels', role: 'tablist', aria: { label: 'Explanation depth' } },
      ...([1, 2, 3] as TeachLevel[]).map((value) =>
        h(
          'button',
          {
            class: () => `teach-level${level() === value ? ' is-selected' : ''}`,
            attr: { type: 'button', role: 'tab' },
            aria: { selected: () => String(level() === value) },
            title: LEVEL_HINT[value],
            on: { click: () => level.set(value) },
          },
          h('span', { class: 'teach-level-num', text: String(value) }),
          h('span', { class: 'teach-level-name', text: LEVEL_LABEL[value] }),
        ),
      ),
    ),

    h(
      'div',
      { class: 'teach-body' },
      () => {
        const current = level()
        return h(
          'div',
          { class: 'teach-passages' },
          h('p', { class: 'teach-level-hint meta', text: LEVEL_HINT[current] }),
          ...topic.levels[current].map((para) => h('p', { class: 'prose', text: para })),
        )
      },
      h(
        'section',
        { class: 'teach-why' },
        h('span', { class: 'label', text: 'Why you care' }),
        h(
          'ul',
          { class: 'teach-why-list' },
          ...topic.whyYouCare.map((item) => h('li', { text: item })),
        ),
      ),
      topic.relatedTopics?.length
        ? h(
            'section',
            { class: 'teach-related' },
            h('span', { class: 'label', text: 'Related' }),
            h(
              'div',
              { class: 'teach-related-links' },
              ...topic.relatedTopics
                .map((id) => TOPIC_BY_ID.get(id))
                .filter((t): t is TeachTopic => t !== undefined)
                .map((related) =>
                  h('button', {
                    class: 'teach-related-link',
                    attr: { type: 'button' },
                    text: related.title,
                    on: { click: () => openTeach(related.id) },
                  }),
                ),
            ),
          )
        : null,
    ),
  )
}

/**
 * The small "?" affordance placed next to a metric.
 * Only rendered when a topic actually exists for the key — a dead help button
 * is worse than none.
 */
export function teachButton(
  key: string,
  context?: { value?: string; label?: string },
): HTMLElement | null {
  const topicId = TOPIC_BY_ID.has(key) ? key : TOPIC_FOR_KEY[key]
  if (!topicId || !TOPIC_BY_ID.has(topicId)) return null

  return h('button', {
    class: 'teach-trigger',
    attr: { type: 'button' },
    aria: { label: `Teach me about ${TOPIC_BY_ID.get(topicId)?.title ?? key}` },
    title: 'Teach me',
    text: '?',
    on: {
      click: (ev: Event) => {
        ev.stopPropagation()
        ev.preventDefault()
        openTeach(topicId, context)
      },
    },
  })
}

export function hasTopic(key: string): boolean {
  const topicId = TOPIC_BY_ID.has(key) ? key : TOPIC_FOR_KEY[key]
  return Boolean(topicId && TOPIC_BY_ID.has(topicId))
}
