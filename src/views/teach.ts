/**
 * Teach Me index.
 *
 * The drawer is how Teach Me is normally reached — from the number you are
 * looking at. This screen is the library behind it, for reading rather than
 * for looking something up mid-task.
 */

import { h } from '../core/dom.ts'
import { panel } from '../components/panel.ts'
import { openTeach } from '../components/teach.ts'
import { TOPICS } from '../teach/topics.ts'

export function teachView(): HTMLElement {
  return h(
    'div',
    { class: 'view view-teach' },
    h(
      'div',
      { class: 'view-head' },
      h(
        'div',
        { class: 'view-head-titles' },
        h('span', { class: 'label', text: 'Teach me' }),
        h('h1', { class: 'view-title', text: 'Understanding the numbers' }),
        h('p', {
          class: 'view-blurb',
          text: 'Every topic has three levels: plain English, how a professional actually uses it, and the mechanics underneath. The same explanations open from the ? beside any metric in the terminal.',
        }),
      ),
    ),

    panel(
      { title: 'Topics', className: 'panel-teach-index', flush: true },
      h(
        'div',
        { class: 'teach-index' },
        ...TOPICS.map((topic) =>
          h(
            'button',
            {
              class: 'teach-index-item',
              attr: { type: 'button' },
              on: { click: () => openTeach(topic.id) },
            },
            h('span', { class: 'teach-index-title', text: topic.title }),
            h('span', { class: 'teach-index-line', text: topic.oneLine }),
            h(
              'span',
              { class: 'teach-index-levels' },
              h('span', { class: 'teach-index-level', text: '1' }),
              h('span', { class: 'teach-index-level', text: '2' }),
              h('span', { class: 'teach-index-level', text: '3' }),
            ),
          ),
        ),
      ),
    ),

    panel(
      { title: 'How this is built', className: 'panel-teach-note' },
      h('p', {
        class: 'prose',
        text: 'Teach Me content is written, versioned and reviewed in the repository — it is not generated at request time. That is deliberate: an explanation of duration or of accrual accounting has to be right every time, and a model that is right most of the time is not good enough for a reference that a decision will lean on.',
      }),
      h('p', {
        class: 'prose',
        text: 'What the AI layer will do, once a model provider is configured, is connect an explanation to the market currently on screen — why this number moved today, given what else moved. The explanation stays fixed; only the context around it is generated, and it is grounded in the data the terminal already retrieved.',
      }),
    ),
  )
}
