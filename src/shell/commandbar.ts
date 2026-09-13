/**
 * The global command bar.
 *
 * Architecturally this is the natural-language interface to the whole
 * platform, not a search box with an assistant bolted on. Three things share
 * one input:
 *
 *   - instrument resolution (type a ticker, open the company)
 *   - navigation (type a destination, go there)
 *   - questions (ask, and get a typed, grounded answer)
 *
 * Whichever provider occupies the AI slot, the contract is the same: answers
 * come back as claims and are rendered with their kind visible. The rule-based
 * engine and a model provider differ in reach, not in what the reader is told.
 */

import { h } from '../core/dom.ts'
import { signal } from '../core/signal.ts'
import { debounce } from '../core/async.ts'
import { fmtTime } from '../core/format.ts'
import { now } from '../core/clock.ts'
import type { Router } from '../core/router.ts'
import type { AskResult, Instrument, MarketStatus } from '../domain/types.ts'
import { api } from '../providers/client.ts'
import { claimList } from '../components/claim.ts'
import { icon } from './icons.ts'
import { NAV } from './navigation.ts'

const PLACEHOLDERS = [
  'Why are bonds selling off?',
  'Explain the shape of the curve',
  'Compare CAT and DE',
  'What is Core PCE telling me?',
  'Why is the market down today?',
  'Show me industrials',
]

interface Suggestion {
  kind: 'symbol' | 'route' | 'question'
  label: string
  detail?: string
  href?: string
  action?: () => void
}

export function commandBar(
  router: Router<unknown>,
  marketStatus: () => MarketStatus | null,
): HTMLElement {
  const query = signal('')
  const open = signal(false)
  const busy = signal(false)
  const answer = signal<AskResult | null>(null)
  const instruments = signal<Instrument[]>([])
  const cursor = signal(0)
  const placeholder = PLACEHOLDERS[Math.floor(Math.random() * PLACEHOLDERS.length)] as string

  let input: HTMLInputElement | null = null

  const search = debounce((value: string) => {
    if (value.trim().length < 1) {
      instruments.set([])
      return
    }
    void api.market
      .search(value)
      .then((results) => instruments.set(results))
      .catch(() => instruments.set([]))
  }, 130)

  /**
   * Suggestions are ordered by how likely they are to be what was meant:
   * an exact ticker first, then other instruments, then destinations, then
   * the question itself.
   */
  const suggestions = (): Suggestion[] => {
    const q = query().trim()
    if (!q) {
      return NAV.slice(0, 5).map((nav) => ({
        kind: 'route' as const,
        label: nav.label,
        detail: nav.summary,
        href: nav.href,
      }))
    }

    const out: Suggestion[] = []
    const upper = q.toUpperCase()

    for (const inst of instruments()) {
      out.push({
        kind: 'symbol',
        label: inst.symbol,
        detail: inst.name,
        href:
          inst.assetClass === 'equity' ? `/company/${inst.symbol}` : `/pulse?symbol=${inst.symbol}`,
      })
    }

    for (const nav of NAV) {
      if (nav.label.toUpperCase().includes(upper)) {
        out.push({ kind: 'route', label: nav.label, detail: nav.summary, href: nav.href })
      }
    }

    if (q.length > 2) {
      out.push({ kind: 'question', label: q, detail: 'Ask LES Markets' })
    }

    return out.slice(0, 8)
  }

  function submit(): void {
    const list = suggestions()
    const chosen = list[cursor()] ?? list[0]

    if (chosen?.href) {
      router.navigate(chosen.href)
      close()
      return
    }

    const question = query().trim()
    if (!question) return

    busy.set(true)
    answer.set(null)
    void api.ai
      .ask(question, router.location().path)
      .then((result) => answer.set(result))
      .catch(() => {
        answer.set({
          question,
          answer: [
            {
              kind: 'interpretation',
              text: 'The assistant is unreachable. The rest of the terminal is unaffected — data panels load independently of it.',
            },
          ],
          generatedAt: new Date().toISOString(),
          engine: 'unavailable',
        })
      })
      .finally(() => busy.set(false))
  }

  function close(): void {
    open.set(false)
    answer.set(null)
    query.set('')
    instruments.set([])
    cursor.set(0)
    input?.blur()
  }

  function onKeydown(ev: KeyboardEvent): void {
    const list = suggestions()
    switch (ev.key) {
      case 'ArrowDown':
        ev.preventDefault()
        cursor.set(Math.min(cursor() + 1, Math.max(0, list.length - 1)))
        break
      case 'ArrowUp':
        ev.preventDefault()
        cursor.set(Math.max(0, cursor() - 1))
        break
      case 'Enter':
        ev.preventDefault()
        submit()
        break
      case 'Escape':
        ev.preventDefault()
        close()
        break
    }
  }

  // ⌘K / Ctrl-K focuses the bar from anywhere.
  document.addEventListener('keydown', (ev) => {
    if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'k') {
      ev.preventDefault()
      input?.focus()
      input?.select()
      open.set(true)
    }
  })

  const statusChip = (): HTMLElement => {
    const status = marketStatus()
    const session = status?.session ?? 'closed'
    return h(
      'div',
      { class: `market-status is-${session}`, title: status?.label ?? 'Market status unavailable' },
      h('span', { class: 'market-status-dot' }),
      h('span', { class: 'market-status-label', text: status?.label ?? '—' }),
    )
  }

  return h(
    'header',
    { class: 'topbar' },

    h(
      'div',
      { class: () => `command${open() ? ' is-open' : ''}` },
      h(
        'div',
        { class: 'command-field' },
        h('span', { class: 'command-icon' }, icon('search', { size: 14 })),
        h('input', {
          class: 'command-input',
          attr: {
            type: 'text',
            placeholder: `Ask LES Markets…   ${placeholder}`,
            'aria-label': 'Ask LES Markets',
            autocomplete: 'off',
            spellcheck: 'false',
          },
          ref: (el) => {
            input = el as HTMLInputElement
          },
          on: {
            input: (ev: Event) => {
              const value = (ev.target as HTMLInputElement).value
              query.set(value)
              cursor.set(0)
              answer.set(null)
              search(value)
            },
            focus: () => open.set(true),
            keydown: (ev: Event) => onKeydown(ev as KeyboardEvent),
          },
        }),
        h('kbd', { class: 'command-kbd', text: '⌘K' }),
      ),

      () =>
        open()
          ? h(
              'div',
              { class: 'command-panel', role: 'listbox' },
              busy()
                ? h('div', { class: 'command-busy', text: 'Thinking…' })
                : answer()
                  ? h(
                      'div',
                      { class: 'command-answer' },
                      h(
                        'div',
                        { class: 'command-answer-head' },
                        h('span', { class: 'label', text: 'Answer' }),
                        h('span', { class: 'meta', text: answer()?.engine ?? '' }),
                      ),
                      claimList(answer()?.answer ?? []),
                      (answer()?.actions ?? []).length > 0
                        ? h(
                            'div',
                            { class: 'command-actions' },
                            ...(answer()?.actions ?? []).map((action) =>
                              h('button', {
                                class: 'btn btn-subtle btn-sm',
                                attr: { type: 'button' },
                                text: action.label,
                                on: {
                                  click: () => {
                                    router.navigate(action.href)
                                    close()
                                  },
                                },
                              }),
                            ),
                          )
                        : null,
                    )
                  : h(
                      'div',
                      { class: 'command-suggestions' },
                      ...suggestions().map((suggestion, index) =>
                        h(
                          'button',
                          {
                            class: `command-suggestion is-${suggestion.kind}${index === cursor() ? ' is-cursor' : ''}`,
                            attr: { type: 'button', role: 'option' },
                            on: {
                              click: () => {
                                cursor.set(index)
                                submit()
                              },
                              mouseenter: () => cursor.set(index),
                            },
                          },
                          h('span', {
                            class: 'command-suggestion-kind',
                            text:
                              suggestion.kind === 'symbol'
                                ? 'GO'
                                : suggestion.kind === 'route'
                                  ? 'NAV'
                                  : 'ASK',
                          }),
                          h('span', { class: 'command-suggestion-label', text: suggestion.label }),
                          suggestion.detail
                            ? h('span', {
                                class: 'command-suggestion-detail truncate',
                                text: suggestion.detail,
                              })
                            : null,
                        ),
                      ),
                      h(
                        'div',
                        { class: 'command-hint' },
                        h('span', { text: 'Type a ticker, a destination, or a question.' }),
                        h(
                          'span',
                          { class: 'command-hint-keys' },
                          h('kbd', { text: '↑↓' }),
                          h('kbd', { text: '↵' }),
                          h('kbd', { text: 'esc' }),
                        ),
                      ),
                    ),
            )
          : null,
    ),

    h(
      'div',
      { class: 'topbar-right' },
      statusChip(),
      h('span', { class: 'topbar-clock num', text: () => fmtTime(now(), true) }),
    ),

    // Clicking outside closes the panel without stealing the click.
    h('div', {
      class: () => `command-scrim${open() ? ' is-visible' : ''}`,
      on: { pointerdown: () => close() },
    }),
  )
}
