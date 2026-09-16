/**
 * Research.
 *
 * A place to write down what you think about a company and why, and to be able
 * to see later whether your view changed because the facts changed or because
 * the price did.
 *
 * ## No new infrastructure
 *
 * Every byte of this already existed. `ThesisNote`, `ThesisRevision`, the
 * append-only history and the migrations have been in `src/persistence/schema.ts`
 * and `store.ts` since V1's persistence layer was written; what was missing was
 * a screen. This file is that screen and nothing else — no new store, no new
 * API route, no server involvement at all.
 *
 * ## Where the notes live
 *
 * In this browser, in `localStorage`, and nowhere else. They are not sent to
 * the LES Markets server, not sent to a model, and not synchronised between
 * devices. That is a real limitation rather than a temporary one, and the
 * screen says so rather than letting someone discover it by opening the app on
 * a phone and finding an empty page. **Settings → Your data → Export** is the
 * backup, and it is the only one.
 *
 * ## Why a revision log
 *
 * A thesis you can silently rewrite is a thesis you will rewrite to match the
 * outcome. Every edit records what the field said before, so the question "did
 * I actually think that, or do I only remember thinking it?" has an answer.
 */

import { h } from '../core/dom.ts'
import { signal } from '../core/signal.ts'
import { store } from '../persistence/store.ts'
import { fmtDate } from '../core/format.ts'
import { emptyState } from '../components/states.ts'
import type { ThesisNote, ThesisRevision } from '../persistence/schema.ts'
import type { ThesisStatus } from '../domain/types.ts'

const STATUS: Array<{ id: ThesisStatus; label: string }> = [
  { id: 'none', label: 'No status' },
  { id: 'researching', label: 'Researching' },
  { id: 'watch', label: 'Watch' },
  { id: 'buy', label: 'Buy' },
  { id: 'hold', label: 'Hold' },
  { id: 'trim', label: 'Trim' },
  { id: 'exit', label: 'Exit' },
]

/**
 * The sections of a thesis, in the order they are worth writing.
 *
 * The order is the argument: what you believe, then the cases that would make
 * you right or wrong, then what would settle it, then what you do not know.
 * Valuation is deliberately last — it is the question that should be answered
 * after the business one, not instead of it.
 */
const SECTIONS: ReadonlyArray<{ field: keyof ThesisNote; label: string; placeholder: string }> = [
  { field: 'thesis', label: 'Thesis', placeholder: 'What do you believe about this business, in one paragraph?' },
  { field: 'bullCase', label: 'Bull case', placeholder: 'What has to go right, and what would it be worth?' },
  { field: 'baseCase', label: 'Base case', placeholder: 'What happens if nothing surprising happens?' },
  { field: 'bearCase', label: 'Bear case', placeholder: 'What has to go wrong, and how far does it fall?' },
  { field: 'catalysts', label: 'Catalysts', placeholder: 'What would move this, and roughly when?' },
  { field: 'risks', label: 'Risks', placeholder: 'What could break the thesis rather than dent it?' },
  { field: 'valuation', label: 'Valuation', placeholder: 'What are you paying, and against what?' },
  { field: 'openQuestions', label: 'Open questions', placeholder: 'What do you not know yet?' },
  { field: 'notes', label: 'Running notes', placeholder: 'Anything else worth keeping.' },
]

const isFilled = (note: ThesisNote): boolean =>
  SECTIONS.some((s) => String(note[s.field] ?? '').trim().length > 0)

export function researchView(initialSymbol?: string): HTMLElement {
  const notes = (): ThesisNote[] =>
    Object.values(store.snapshot().research)
      .filter(isFilled)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))

  const first = initialSymbol?.toUpperCase() ?? notes()[0]?.symbol ?? ''
  const active = signal(first)
  const draftSymbol = signal('')

  const open = (symbol: string): void => {
    const upper = symbol.trim().toUpperCase()
    if (!upper) return
    active.set(upper)
    draftSymbol.set('')
  }

  // --- The list of what has been written -------------------------------------

  const sidebarItem = (note: ThesisNote): HTMLElement =>
    h(
      'button',
      {
        class: () => `research-item${active() === note.symbol ? ' is-active' : ''}`,
        attr: { type: 'button' },
        on: { click: () => open(note.symbol) },
      },
      h('span', { class: 'research-item-symbol', text: note.symbol }),
      h('span', {
        class: 'research-item-status',
        text: STATUS.find((s) => s.id === note.status)?.label ?? 'No status',
      }),
      h('span', { class: 'research-item-date', text: fmtDate(note.updatedAt, true) }),
    )

  const list = (): HTMLElement =>
    h(
      'div',
      { class: 'research-list' },
      h(
        'form',
        {
          class: 'research-add',
          on: {
            submit: (ev: Event) => {
              ev.preventDefault()
              open(draftSymbol())
            },
          },
        },
        h('input', {
          class: 'research-add-input',
          attr: {
            type: 'text',
            placeholder: 'Ticker',
            spellcheck: 'false',
            autocapitalize: 'characters',
            'aria-label': 'Open research for a ticker',
          },
          on: { input: (ev: Event) => draftSymbol.set((ev.target as HTMLInputElement).value) },
        }),
        h('button', { class: 'btn btn-subtle btn-sm', attr: { type: 'submit' }, text: 'Open' }),
      ),
      () => {
        const all = notes()
        if (all.length === 0) {
          return h('p', { class: 'research-empty-hint meta' }, h('span', { text: 'Nothing written yet.' }))
        }
        return h('div', { class: 'research-items' }, ...all.map(sidebarItem))
      },
    )

  // --- The note itself -------------------------------------------------------

  const section = (
    note: ThesisNote,
    spec: (typeof SECTIONS)[number],
  ): HTMLElement =>
    h(
      'div',
      { class: 'research-section' },
      h('label', {
        class: 'label research-section-label',
        attr: { for: `research-${spec.field}` },
        text: spec.label,
      }),
      h('textarea', {
        class: 'research-textarea',
        attr: { id: `research-${spec.field}`, rows: '3', placeholder: spec.placeholder },
        // A textarea's value *is* its child text. Setting `.value` imperatively
        // works on a live element and is lost the moment the editor re-renders
        // for another symbol, which is exactly what a reload looks like.
        text: String(note[spec.field] ?? ''),
        on: {
          // On blur, not on every keystroke: an append-only revision log that
          // records one entry per character typed is not a log.
          change: (ev: Event) => {
            const value = (ev.target as HTMLTextAreaElement).value
            if (value !== String(note[spec.field] ?? '')) {
              store.updateThesis(note.symbol, { [spec.field]: value } as Partial<ThesisNote>)
            }
          },
        },
      }),
    )

  const revision = (rev: ThesisRevision): HTMLElement =>
    h(
      'div',
      { class: 'research-revision' },
      h('span', { class: 'research-revision-at meta', text: fmtDate(rev.at, true) }),
      h(
        'div',
        { class: 'research-revision-body' },
        ...rev.changes.map((change) =>
          h(
            'div',
            { class: 'research-change' },
            h('span', {
              class: 'research-change-field label',
              text: SECTIONS.find((s) => s.field === change.field)?.label ?? String(change.field),
            }),
            change.from.trim()
              ? h('span', { class: 'research-change-from', text: change.from })
              : h('span', { class: 'research-change-from is-empty', text: '(empty)' }),
          ),
        ),
      ),
    )

  const editor = (): HTMLElement => {
    const symbol = active()
    if (!symbol) {
      return emptyState({
        title: 'No research open',
        detail:
          'Type a ticker above to start a thesis, or open one you have already written. Notes are stored in this browser only.',
      })
    }

    const note = store.thesisFor(symbol)
    const history = store.historyFor(symbol)

    return h(
      'div',
      { class: 'research-editor' },
      h(
        'div',
        { class: 'research-editor-head' },
        h(
          'div',
          { class: 'research-editor-titles' },
          h('span', { class: 'label', text: 'Research' }),
          h('h2', { class: 'research-symbol', text: symbol }),
          note.updatedAt
            ? h('span', { class: 'meta', text: `Last edited ${fmtDate(note.updatedAt, true)}` })
            : null,
        ),
        h(
          'div',
          { class: 'research-editor-actions' },
          h(
            'select',
            {
              class: `thesis-select is-${note.status}`,
              attr: { 'aria-label': 'Thesis status' },
              on: {
                change: (ev: Event) =>
                  store.setThesisStatus(symbol, (ev.target as HTMLSelectElement).value as ThesisStatus),
              },
            },
            ...STATUS.map((option) =>
              h('option', {
                attr: { value: option.id, ...(note.status === option.id ? { selected: 'selected' } : {}) },
                text: option.label,
              }),
            ),
          ),
          h('a', {
            class: 'btn btn-subtle btn-sm',
            attr: { href: `/company/${encodeURIComponent(symbol)}` },
            text: 'Open company',
          }),
        ),
      ),

      h('div', { class: 'research-sections' }, ...SECTIONS.map((spec) => section(note, spec))),

      history.length > 0
        ? h(
            'div',
            { class: 'research-history' },
            h('span', { class: 'label', text: `Revision history — ${history.length}` }),
            h('p', { class: 'meta research-history-note' }, h('span', {
              text: 'What each field said before it was changed. Never rewritten.',
            })),
            ...history.slice(0, 20).map(revision),
          )
        : null,
    )
  }

  return h(
    'div',
    { class: 'view view-research' },
    h(
      'div',
      { class: 'view-head' },
      h(
        'div',
        { class: 'view-head-titles' },
        h('span', { class: 'label', text: 'Research' }),
        h('h1', { class: 'view-title', text: 'Thesis notes' }),
        h('p', {
          class: 'view-blurb',
          text: 'Stored in this browser only — not on the LES Markets server, not synchronised between devices. Settings → Your data → Export is the backup.',
        }),
      ),
    ),
    h('div', { class: 'research-layout' }, () => list(), () => editor()),
  )
}
