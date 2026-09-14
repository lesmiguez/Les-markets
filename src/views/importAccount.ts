/**
 * Importing a positions export.
 *
 * Three states, in one direction: choose a file, look at what it would do, then
 * decide. The middle state is the point of the screen and the reason it exists
 * as a screen at all — an import that went straight from "file chosen" to
 * "portfolio changed" would give the owner no moment at which to notice that
 * eleven rows were rejected or that a security nobody could identify is sitting
 * unvalued in the total.
 *
 * **Nothing here writes anything until Accept is pressed.** The file is read in
 * this browser, parsed in this browser, and never sent anywhere — not to the
 * LES Markets server, not to any third party, not to any model. On acceptance
 * the normalised snapshot is stored and the file's text is dropped; on cancel,
 * or on navigating away, nothing survives at all.
 */

import { h } from '../core/dom.ts'
import { signal } from '../core/signal.ts'
import { fmtDate, fmtMoney, fmtPrice } from '../core/format.ts'
import { panel } from '../components/panel.ts'
import { emptyState } from '../components/states.ts'
import { icon } from '../shell/icons.ts'
import { store } from '../persistence/store.ts'
import { FileImportSource, ImportFormatError } from '../accounts/importSource.ts'
import type {
  HoldingClass,
  ImportPreview,
  NormalizedHolding,
  RowOutcome,
} from '../accounts/types.ts'

type Stage =
  | { kind: 'choose' }
  | { kind: 'preview'; preview: ImportPreview; filename: string }
  | { kind: 'refused'; message: string; headers: readonly string[] }
  | { kind: 'accepted'; accounts: number; holdings: number }

const CLASS_LABEL: Record<HoldingClass, string> = {
  equity: 'Equities',
  etf: 'ETFs',
  mutual_fund: 'Mutual funds',
  money_market: 'Money-market funds',
  cash: 'Cash',
  index: 'Indices',
  volatility: 'Volatility',
  rate: 'Rates',
  commodity: 'Commodities',
  currency: 'Currency',
  crypto: 'Digital assets',
  unclassified: 'Unresolved',
}

const KIND_LABEL: Record<HoldingClass, string> = {
  equity: 'Equity',
  etf: 'ETF',
  mutual_fund: 'Mutual fund',
  money_market: 'Money market',
  cash: 'Cash',
  index: 'Index',
  volatility: 'Volatility',
  rate: 'Rate',
  commodity: 'Commodity',
  currency: 'Currency',
  crypto: 'Digital asset',
  unclassified: 'Unresolved',
}

export function importAccountView(onDone?: () => void): HTMLElement {
  const stage = signal<Stage>({ kind: 'choose' })
  const expanded = signal<string | null>(null)
  // A second, deliberate step before a duplicate can be stored at all. Reset
  // whenever a new file is previewed, so intent never carries over.
  const duplicateIntent = signal(false)

  const read = (file: File): void => {
    const reader = new FileReader()
    reader.onerror = () =>
      stage.set({
        kind: 'refused',
        message: 'The file could not be read from disk.',
        headers: [],
      })
    reader.onload = () => {
      try {
        const preview = new FileImportSource().prepare({
          text: String(reader.result ?? ''),
          filename: file.name,
        })
        duplicateIntent.set(false)
        stage.set({ kind: 'preview', preview, filename: file.name })
      } catch (err) {
        stage.set({
          kind: 'refused',
          message:
            err instanceof ImportFormatError
              ? err.message
              : 'That file could not be read as a positions export.',
          headers: err instanceof ImportFormatError ? err.headers : [],
        })
      }
      // The text is dropped with this closure. Nothing retains the file.
    }
    reader.readAsText(file)
  }

  // --- Choose ----------------------------------------------------------------

  const chooser = (): HTMLElement =>
    h(
      'div',
      { class: 'import-chooser' },
      h(
        'label',
        { class: 'import-drop' },
        h('input', {
          class: 'import-file',
          attr: { type: 'file', accept: '.csv,text/csv', 'aria-label': 'Positions export file' },
          on: {
            change: (ev: Event) => {
              const input = ev.target as HTMLInputElement
              const file = input.files?.[0]
              if (file) read(file)
              // Allow the same file to be chosen twice in a row.
              input.value = ''
            },
          },
        }),
        icon('portfolio', { size: 18 }),
        h('span', { class: 'import-drop-title', text: 'Choose a positions export' }),
        h('span', {
          class: 'import-drop-hint',
          text: 'Fidelity → Positions → Download. A CSV file.',
        }),
      ),
      h(
        'div',
        { class: 'import-privacy' },
        h('p', {
          text: 'The file is read in this browser and parsed here. It is never uploaded to the LES Markets server, never sent to any third party, and never sent to a model.',
        }),
        h('p', {
          text: 'After you accept an import, the normalised holdings are stored and the file itself is discarded. Account numbers are reduced to their last four digits before anything is stored — the full number is never kept, logged, or shown.',
        }),
      ),
    )

  // --- Preview ---------------------------------------------------------------

  const formatBanner = (preview: ImportPreview, filename: string): HTMLElement => {
    const { format } = preview
    const varied = format.missingColumns.length > 0 || format.unexpectedColumns.length > 0

    return h(
      'div',
      { class: `import-format${varied ? ' is-varied' : ''}` },
      h(
        'div',
        { class: 'import-format-row' },
        field('Institution', format.institution),
        field('Format', format.label),
        field(
          'Format status',
          varied
            ? 'Confirmed — with differences'
            : format.confidence === 'confirmed'
              ? 'Confirmed'
              : 'Provisional',
        ),
        field('File', filename),
        field(
          'Observed',
          preview.snapshot.observedAt ? fmtDate(preview.snapshot.observedAt) : 'Not stated',
        ),
      ),
      varied
        ? h('p', {
            class: 'import-format-note',
            text:
              `This export's columns differ from the one LES Markets has confirmed. ` +
              `${format.missingColumns.length > 0 ? `Missing: ${format.missingColumns.join(', ')}. ` : ''}` +
              `${format.unexpectedColumns.length > 0 ? `New: ${format.unexpectedColumns.join(', ')}. ` : ''}` +
              'The rows below were read with the columns that did match; check them before accepting.',
          })
        : null,
    )
  }

  const field = (label: string, value: string): HTMLElement =>
    h(
      'div',
      { class: 'import-field' },
      h('span', { class: 'label', text: label }),
      h('span', { class: 'import-field-value truncate', text: value }),
    )

  const counts = (preview: ImportPreview): HTMLElement => {
    const { summary } = preview
    const byClass = Object.entries(summary.byClass)
      .filter(([, n]) => (n ?? 0) > 0)
      .map(([cls, n]) => `${CLASS_LABEL[cls as HoldingClass] ?? cls} ${n}`)

    return h(
      'div',
      { class: 'import-counts' },
      stat('Accounts', String(summary.accounts)),
      stat('Holdings', String(summary.holdings)),
      stat('Rows accepted', String(summary.imported)),
      stat('Needing review', String(summary.needsReview), summary.needsReview > 0 ? 'warn' : ''),
      stat('Rejected', String(summary.rejected), summary.rejected > 0 ? 'warn' : ''),
      h('div', { class: 'import-classes', text: byClass.join(' · ') }),
    )
  }

  const stat = (label: string, value: string, tone = ''): HTMLElement =>
    h(
      'div',
      { class: `import-stat${tone ? ` is-${tone}` : ''}` },
      h('span', { class: 'label', text: label }),
      h('span', { class: 'import-stat-value num', text: value }),
    )

  /**
   * One holding, with the institution's detail folded away.
   *
   * The table shows what is needed to decide whether to accept: which account,
   * what it is, how much, what the institution says it is worth, and — loudly —
   * whether we could work out what it is at all. Everything else the export
   * carried is real and worth keeping, but putting sixteen columns on screen
   * would bury the one row that needs attention.
   */
  const holdingRow = (holding: NormalizedHolding, accountName: string): HTMLElement[] => {
    const key = `${holding.accountId}:${holding.symbol ?? holding.description}`
    const unresolved = holding.holdingClass === 'unclassified'
    const open = expanded() === key

    const main = h(
      'tr',
      { class: `data-row${unresolved ? ' is-unresolved' : ''}` },
      h('td', { class: 'cell-account truncate', text: accountName }),
      h(
        'td',
        { class: 'cell-symbol' },
        h('span', { class: 'ticker', text: holding.symbol ?? '—' }),
      ),
      h('td', { class: 'cell-security truncate', text: holding.description }),
      h(
        'td',
        {},
        h('span', {
          class: `kind-tag is-${holding.holdingClass}`,
          text: KIND_LABEL[holding.holdingClass],
        }),
      ),
      h('td', {
        class: 'cell-num num',
        text: holding.quantity === undefined ? '—' : fmtPrice(holding.quantity, { decimals: 3 }),
      }),
      h('td', {
        class: 'cell-num num',
        text: holding.reported.value === undefined ? '—' : fmtMoney(holding.reported.value),
      }),
      h('td', {
        class: 'cell-num num',
        text: holding.costBasis === undefined ? '—' : fmtMoney(holding.costBasis),
      }),
      h(
        'td',
        { class: 'cell-status' },
        h('span', {
          class: `import-status is-${unresolved ? 'review' : 'ok'}`,
          text: unresolved ? 'Needs review' : 'Classified',
        }),
        h(
          'button',
          {
            class: 'row-action',
            attr: { type: 'button' },
            aria: { label: `Detail for ${holding.symbol ?? holding.description}` },
            on: { click: () => expanded.set(open ? null : key) },
          },
          h('span', { text: open ? '−' : '+' }),
        ),
      ),
    )

    if (!open) return [main]

    const r = holding.reported
    const detail = h(
      'tr',
      { class: 'data-row is-detail' },
      h(
        'td',
        { attr: { colspan: '8' } },
        h(
          'div',
          { class: 'import-detail' },
          h('p', { class: 'import-detail-why', text: holding.provenance.note ?? '' }),
          h(
            'div',
            { class: 'import-detail-grid' },
            detailCell('Reported price', r.price === undefined ? '—' : fmtPrice(r.price)),
            detailCell(
              'Reported price change',
              r.priceChange === undefined ? '—' : fmtPrice(r.priceChange, { signed: true }),
            ),
            detailCell(
              'Reported day gain/loss',
              r.dayGain === undefined ? '—' : `${fmtMoney(r.dayGain, { signed: true })}`,
            ),
            detailCell(
              'Reported total gain/loss',
              r.totalGain === undefined ? '—' : `${fmtMoney(r.totalGain, { signed: true })}`,
            ),
            detailCell(
              'Average cost basis',
              r.averageCostBasis === undefined ? '—' : fmtPrice(r.averageCostBasis),
            ),
            detailCell(
              'Percent of account',
              r.accountWeight === undefined ? '—' : `${r.accountWeight.toFixed(2)}%`,
            ),
            detailCell('Institution label', r.typeLabel ?? '—'),
            detailCell('Identified by', holding.basis.replace('_', ' ')),
          ),
          h('p', {
            class: 'import-detail-note',
            text: 'Every figure above is the institution’s own, as of this export. LES Markets prices independently where it can, and shows both.',
          }),
        ),
      ),
    )

    return [main, detail]
  }

  const detailCell = (label: string, value: string): HTMLElement =>
    h(
      'div',
      { class: 'import-detail-cell' },
      h('span', { class: 'label', text: label }),
      h('span', { class: 'num', text: value }),
    )

  const outcomeList = (outcomes: readonly RowOutcome[]): HTMLElement | null => {
    const notable = outcomes.filter((o) => o.disposition !== 'imported')
    if (notable.length === 0) return null

    return panel(
      {
        title: 'Rows not imported',
        className: 'panel-import-outcomes',
        meta: h('span', {
          class: 'meta',
          text: 'Every row of the file is accounted for. None was skipped silently.',
        }),
      },
      h(
        'ul',
        { class: 'import-outcomes' },
        ...notable.map((outcome) =>
          h(
            'li',
            { class: `import-outcome is-${outcome.disposition}` },
            h('span', { class: 'import-outcome-line', text: `Line ${outcome.line}` }),
            h('span', { class: 'import-outcome-label truncate', text: outcome.label }),
            h('span', { class: 'import-outcome-reason', text: outcome.reason ?? '' }),
          ),
        ),
      ),
    )
  }

  const previewBody = (preview: ImportPreview, filename: string): HTMLElement => {
    const names = new Map(preview.snapshot.accounts.map((a) => [a.id, a.name]))
    const duplicate = store.priorImportOf(preview.snapshot.contentDigest)

    const commit = (allowDuplicate: boolean): void => {
      const result = store.acceptImport(preview.snapshot, { allowDuplicate })
      if (!result.accepted) return
      stage.set({
        kind: 'accepted',
        accounts: preview.summary.accounts,
        holdings: preview.summary.holdings,
      })
      onDone?.()
    }

    /**
     * Accept, unless this file is already stored.
     *
     * The common way to import the same export twice is by accident — the file
     * is still in Downloads, and the button is where the muscle memory is. So a
     * duplicate disables the primary action outright rather than letting it
     * through with a warning beside it; storing a second identical snapshot is
     * still possible, but only through the separate, deliberate control below.
     */
    const acceptButton = (): HTMLElement =>
      duplicate
        ? h('button', {
            class: 'btn btn-primary btn-sm',
            attr: {
              type: 'button',
              disabled: '',
              title: `Already imported on ${fmtDate(duplicate.importedAt)}.`,
            },
            text: 'Already imported',
          })
        : h('button', {
            class: 'btn btn-primary btn-sm',
            attr: { type: 'button' },
            text: 'Accept import',
            on: { click: () => commit(false) },
          })

    return h(
      'div',
      { class: 'import-body' },
      panel(
        {
          eyebrow: 'Import',
          title: 'Review before accepting',
          className: 'panel-import-preview',
          actions: h(
            'div',
            { class: 'import-actions' },
            h('button', {
              class: 'btn btn-ghost btn-sm',
              attr: { type: 'button' },
              text: duplicate ? 'Done' : 'Cancel',
              on: { click: () => stage.set({ kind: 'choose' }) },
            }),
            acceptButton(),
          ),
        },
        formatBanner(preview, filename),
        counts(preview),
        duplicate
          ? h(
              'div',
              { class: 'import-duplicate' },
              h('p', {
                class: 'import-duplicate-title',
                text: `Already imported on ${fmtDate(duplicate.importedAt)}.`,
              }),
              h('p', {
                text: 'This file is identical to a snapshot already stored — same accounts, same holdings, same quantities and values. Nothing here would change. Export a fresh file from your institution to pick up any trades since.',
              }),
              () =>
                duplicateIntent()
                  ? h(
                      'div',
                      { class: 'import-duplicate-confirm' },
                      h('span', {
                        text: 'Store a second, identical snapshot? It will use one of the four import slots kept for this institution.',
                      }),
                      h(
                        'span',
                        { class: 'import-duplicate-actions' },
                        h('button', {
                          class: 'btn btn-ghost btn-sm',
                          attr: { type: 'button' },
                          text: 'No',
                          on: { click: () => duplicateIntent.set(false) },
                        }),
                        h('button', {
                          class: 'btn btn-subtle btn-sm',
                          attr: { type: 'button' },
                          text: 'Store the duplicate',
                          on: { click: () => commit(true) },
                        }),
                      ),
                    )
                  : h('button', {
                      class: 'btn btn-ghost btn-sm import-duplicate-opt',
                      attr: { type: 'button' },
                      text: 'Import it again anyway',
                      on: { click: () => duplicateIntent.set(true) },
                    }),
            )
          : null,
        duplicate
          ? null
          : h('p', {
              class: 'import-pending',
              text: 'Nothing has been saved yet. Accepting stores the holdings above and discards the file.',
            }),
        h(
          'div',
          { class: 'table-scroll' },
          h(
            'table',
            { class: 'data-table is-import' },
            h(
              'thead',
              {},
              h(
                'tr',
                {},
                h('th', { class: 'label', text: 'Account' }),
                h('th', { class: 'label', text: 'Symbol' }),
                h('th', { class: 'label', text: 'Security' }),
                h('th', { class: 'label', text: 'Kind' }),
                h('th', { class: 'label is-num', text: 'Quantity' }),
                h('th', { class: 'label is-num', text: 'Reported value' }),
                h('th', { class: 'label is-num', text: 'Cost basis' }),
                h('th', { class: 'label', text: 'Status' }),
              ),
            ),
            h(
              'tbody',
              {},
              ...preview.snapshot.holdings.flatMap((holding) =>
                holdingRow(holding, names.get(holding.accountId) ?? holding.accountId),
              ),
            ),
          ),
        ),
      ),
      outcomeList(preview.snapshot.outcomes),
    )
  }

  // --- Composition -----------------------------------------------------------

  return h('div', { class: 'view view-import' }, () => {
    const current = stage()

    if (current.kind === 'preview') return previewBody(current.preview, current.filename)

    if (current.kind === 'refused') {
      return panel(
        { eyebrow: 'Import', title: 'That file was not imported', className: 'panel-import' },
        h(
          'div',
          { class: 'import-refused' },
          h('p', { class: 'import-refused-message', text: current.message }),
          current.headers.length > 0
            ? h(
                'div',
                { class: 'import-refused-headers' },
                h('span', { class: 'label', text: 'Columns found' }),
                h('code', { text: current.headers.filter((x) => x.length > 0).join(', ') }),
              )
            : null,
          h('p', {
            class: 'meta',
            text: 'Nothing was imported and nothing was changed. Only the column names are shown above — no row of the file is read out here.',
          }),
          h('button', {
            class: 'btn btn-subtle btn-sm',
            attr: { type: 'button' },
            text: 'Choose another file',
            on: { click: () => stage.set({ kind: 'choose' }) },
          }),
        ),
      )
    }

    if (current.kind === 'accepted') {
      return panel(
        { eyebrow: 'Import', title: 'Imported', className: 'panel-import' },
        emptyState({
          title: `${current.holdings} holdings across ${current.accounts} ${current.accounts === 1 ? 'account' : 'accounts'}`,
          detail:
            'The holdings are stored in this browser. The file has been discarded. LES Markets prices them independently where it can and shows the institution’s own value beside its own.',
          action: h('a', {
            class: 'btn btn-primary btn-sm',
            attr: { href: '/portfolio' },
            text: 'Open Portfolio',
          }),
        }),
      )
    }

    return panel(
      {
        eyebrow: 'Import',
        title: 'Import positions',
        className: 'panel-import',
        meta: h('span', {
          class: 'meta',
          text: 'A file you export from your institution. There is no connection to Fidelity and no password is ever asked for.',
        }),
      },
      chooser(),
    )
  })
}
