/**
 * Provenance display.
 *
 * A chip next to a figure, and a popover that opens the full derivation. The
 * chip is small and quiet by default — provenance should be available on every
 * number without competing with the number — and Settings can pin it open for
 * users who want it always visible.
 */

import { h, type Child } from '../core/dom.ts'
import { fmtAge, fmtDate, fmtTime } from '../core/format.ts'
import {
  freshness,
  provenanceLabel,
  QUALITY_DESCRIPTION,
  sourceChain,
  type Provenance,
} from '../domain/provenance.ts'

/** The small tag rendered beside a value. */
export function provenanceChip(
  provenance: Provenance,
  options: { compact?: boolean } = {},
): HTMLElement {
  const state = freshness(provenance)
  const label = provenanceLabel(provenance)

  return h(
    'button',
    {
      class: `prov-chip prov-${provenance.quality} freshness-${state}${options.compact ? ' is-compact' : ''}`,
      attr: { type: 'button' },
      aria: {
        label: `Data source: ${provenance.provider}. ${QUALITY_DESCRIPTION[provenance.quality]}`,
      },
      on: {
        click: (ev: Event) => {
          ev.stopPropagation()
          openProvenancePopover(ev.currentTarget as HTMLElement, provenance)
        },
      },
    },
    h('span', { class: 'prov-chip-label', text: label }),
  )
}

/** A one-line source attribution for a panel footer. */
export function provenanceLine(provenance: Provenance, prefix = 'Source'): HTMLElement {
  const delayed = provenance.delayMinutes ? ` · ${provenance.delayMinutes}-minute delay` : ''
  return h(
    'div',
    { class: 'prov-line' },
    h('span', { class: 'prov-line-label', text: prefix }),
    h('span', {
      class: 'prov-line-value truncate',
      text: `${provenance.provider}${provenance.source ? ` · ${provenance.source}` : ''}${delayed}`,
    }),
    h('span', { class: 'prov-line-age', text: fmtAge(provenance.retrievedAt) }),
  )
}

/** How each session reads to someone who does not live on a trading desk. */
const SESSION_LABEL: Record<string, string> = {
  pre: 'Pre-market',
  open: 'Regular hours',
  post: 'After hours',
  closed: 'Market closed',
  holiday: 'Market holiday',
}

let openPopover: HTMLElement | null = null
let closeHandler: ((ev: Event) => void) | null = null

function closeProvenancePopover(): void {
  openPopover?.remove()
  openPopover = null
  if (closeHandler) {
    document.removeEventListener('pointerdown', closeHandler, true)
    document.removeEventListener('keydown', closeHandler as EventListener, true)
    closeHandler = null
  }
}

export function openProvenancePopover(anchor: HTMLElement, provenance: Provenance): void {
  closeProvenancePopover()

  const chain = sourceChain(provenance)
  const inputs = chain.slice(1)

  const popover = h(
    'div',
    { class: 'popover prov-popover', role: 'dialog', aria: { label: 'Data provenance' } },
    h(
      'header',
      { class: 'popover-head' },
      h(
        'span',
        { class: `prov-chip prov-${provenance.quality} is-static` },
        h('span', { class: 'prov-chip-label', text: provenanceLabel(provenance) }),
      ),
      h('span', { class: 'popover-title', text: provenance.provider }),
    ),
    h('p', { class: 'prov-popover-description', text: QUALITY_DESCRIPTION[provenance.quality] }),
    definitionList([
      ['Source', provenance.source || '—'],
      ['As of', `${fmtDate(provenance.asOf, true)} ${fmtTime(provenance.asOf)}`],
      ['Retrieved', `${fmtAge(provenance.retrievedAt)} ago`],
      // The feed and what it covers, where several could have answered. A
      // reader deciding whether to act on a price needs to know it came from
      // one exchange rather than all of them.
      ...(provenance.feed ? ([['Feed', provenance.feed]] as Array<[string, string]>) : []),
      ...(provenance.coverage
        ? ([
            [
              'Coverage',
              provenance.coverage === 'consolidated'
                ? 'Consolidated US tape'
                : 'Single venue — not the national last sale',
            ],
          ] as Array<[string, string]>)
        : []),
      ...(provenance.session
        ? ([['Market session', SESSION_LABEL[provenance.session]]] as Array<[string, string]>)
        : []),
      ...(provenance.delayMinutes
        ? ([['Feed delay', `${provenance.delayMinutes} minutes`]] as Array<[string, string]>)
        : []),
      ...(provenance.formula ? ([['Formula', provenance.formula]] as Array<[string, string]>) : []),
    ]),
    provenance.note ? h('p', { class: 'prov-popover-note', text: provenance.note }) : null,
    inputs.length > 0
      ? h(
          'div',
          { class: 'prov-popover-inputs' },
          h('span', {
            class: 'label',
            text: `Derived from ${inputs.length} input${inputs.length === 1 ? '' : 's'}`,
          }),
          h(
            'ul',
            { class: 'prov-input-list' },
            ...inputs.slice(0, 6).map((input) =>
              h(
                'li',
                { class: 'prov-input' },
                h('span', { class: `prov-dot prov-${input.quality}` }),
                h('span', {
                  class: 'prov-input-name truncate',
                  text: `${input.provider} · ${input.source}`,
                }),
                h('span', { class: 'prov-input-date meta', text: fmtDate(input.asOf) }),
              ),
            ),
            inputs.length > 6
              ? h('li', { class: 'prov-input meta', text: `and ${inputs.length - 6} more` })
              : null,
          ),
        )
      : null,
    provenance.sourceUrl
      ? h('a', {
          class: 'prov-popover-link',
          attr: { href: provenance.sourceUrl, target: '_blank', rel: 'noopener noreferrer' },
          data: { external: '' },
          text: 'Open the source record ↗',
        })
      : null,
  )

  document.body.appendChild(popover)
  position(popover, anchor)
  openPopover = popover

  closeHandler = (ev: Event): void => {
    if (ev instanceof KeyboardEvent) {
      if (ev.key === 'Escape') closeProvenancePopover()
      return
    }
    if (!popover.contains(ev.target as Node) && ev.target !== anchor) closeProvenancePopover()
  }
  // Defer so the click that opened it does not immediately close it.
  setTimeout(() => {
    if (!closeHandler) return
    document.addEventListener('pointerdown', closeHandler, true)
    document.addEventListener('keydown', closeHandler as EventListener, true)
  }, 0)
}

function position(popover: HTMLElement, anchor: HTMLElement): void {
  const rect = anchor.getBoundingClientRect()
  const width = popover.offsetWidth
  const height = popover.offsetHeight
  const margin = 8

  let left = rect.left
  if (left + width + margin > window.innerWidth) left = window.innerWidth - width - margin
  left = Math.max(margin, left)

  let top = rect.bottom + 6
  if (top + height + margin > window.innerHeight) top = Math.max(margin, rect.top - height - 6)

  popover.style.left = `${left}px`
  popover.style.top = `${top}px`
}

function definitionList(rows: Array<[string, string]>): HTMLElement {
  return h(
    'dl',
    { class: 'prov-dl' },
    ...rows.flatMap(([key, value]) => [
      h('dt', { text: key }),
      h('dd', { class: 'truncate', title: value, text: value }),
    ]),
  )
}

/** Wrap any content with a provenance chip trailing it. */
export function withProvenance(
  content: Child,
  provenance: Provenance,
  compact = true,
): HTMLElement {
  return h('span', { class: 'with-prov' }, content, provenanceChip(provenance, { compact }))
}
