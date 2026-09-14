/**
 * Settings.
 *
 * Three things belong here and nothing else: what data the terminal is
 * serving and why, how dense the interface is, and where the user's own data
 * lives and how to get it out.
 *
 * The provider section is the important one. It states, per slot, whether the
 * data is real, why it is not, and the exact configuration change that would
 * make it real — with no key values displayed, only whether each is present.
 */

import { h } from '../core/dom.ts'
import { onCleanup } from '../core/signal.ts'
import { createResource } from '../core/async.ts'
import { fmtAgo } from '../core/format.ts'
import { api, type SlotStatusView } from '../providers/client.ts'
import { store } from '../persistence/store.ts'
import type { Density, Theme } from '../persistence/schema.ts'
import { panel, segmented } from '../components/panel.ts'
import { errorState, skeletonRows } from '../components/states.ts'

const SLOT_DESCRIPTION: Record<string, string> = {
  market: 'Quotes, price history, sectors, movers and the heat map.',
  fundamentals: 'Financial statements, valuation multiples and company profiles.',
  macro: 'The Treasury curve and the macroeconomic series catalogue.',
  news: 'Headlines and their related securities.',
  filings: 'SEC filings — 10-K, 10-Q, 8-K, proxies and Form 4.',
  ai: 'The market briefing and the command bar.',
}

/** Slot keys are lower-case identifiers; these are how they are written. */
const SLOT_NAME: Record<string, string> = {
  market: 'Market',
  fundamentals: 'Fundamentals',
  macro: 'Macro',
  news: 'News',
  filings: 'Filings',
  ai: 'AI',
}

/**
 * What a non-live state means, in the reader's terms.
 *
 * Deliberately short, because the registry's own reason follows it and already
 * names what is missing. This line carries the part the reason does not: what
 * the reader is actually looking at.
 */
const MODE_EXPLANATION: Record<string, string> = {
  stale:
    'Serving the last real observation this provider returned. It is not current, and it is not synthetic — nothing has been substituted for it.',
  degraded:
    'The live provider failed and nothing real was retained for this request, so the demo engine is serving. Everything from this slot is labelled DEMO.',
  demo: 'Nothing from this slot is an observation of the world.',
  unconfigured:
    'The demo engine is serving. Nothing from this slot is an observation of the world.',
}

/**
 * Additions the registry's reason does not already cover.
 *
 * Most slots need nothing here: "FRED_API_KEY is not set. Add a free key to
 * serve live macro data" is already the whole story, and repeating it in
 * different words is noise. Only a slot whose situation is more complicated
 * than its reason gets a line.
 */
const SLOT_REMEDY: Record<string, string> = {
  fundamentals:
    'Statements need only SEC_USER_AGENT. Valuation multiples additionally need a share price, which no configured provider supplies.',
}

export function settingsView(): HTMLElement {
  const system = createResource((signal) => api.system.status(signal), {
    pollMs: 60_000,
    label: 'System status',
  })
  onCleanup(system.dispose)

  const slotRow = (slot: SlotStatusView): HTMLElement =>
    h(
      'div',
      { class: `provider-row is-${slot.mode}` },
      h(
        'div',
        { class: 'provider-identity' },
        h('span', { class: `status-dot is-${slot.mode}` }),
        h(
          'div',
          { class: 'provider-names' },
          h('span', { class: 'provider-slot', text: SLOT_NAME[slot.slot] ?? slot.slot }),
          h('span', { class: 'provider-name truncate', text: slot.providerName }),
        ),
      ),
      // The feed, where the mode alone is not a complete claim: `LIVE` is true
      // of a single-exchange print and of the consolidated tape, and those are
      // different statements about the same price.
      h('span', {
        class: `provider-mode is-${slot.mode}`,
        text: slot.detail ?? slot.mode,
      }),
      h(
        'div',
        { class: 'provider-detail' },
        h('p', { class: 'provider-description', text: SLOT_DESCRIPTION[slot.slot] ?? '' }),
        slot.mode !== 'live'
          ? h('p', { class: 'provider-state', text: MODE_EXPLANATION[slot.mode] ?? '' })
          : null,
        // A live slot that is only partly live says which parts. Panel
        // provenance still governs; this stops the badge implying more.
        slot.scope ? h('p', { class: 'provider-reason', text: slot.scope }) : null,
        slot.reason ? h('p', { class: 'provider-reason', text: slot.reason }) : null,
        slot.mode === 'stale' && slot.servedFrom
          ? h('p', {
              class: 'provider-reason',
              text: `The observation being served was retrieved ${fmtAgo(slot.servedFrom)}.`,
            })
          : null,
        // A stale or degraded slot is configured correctly; the upstream failed.
        // Only a configuration problem gets a configuration remedy.
        (slot.mode === 'demo' || slot.mode === 'unconfigured') && SLOT_REMEDY[slot.slot]
          ? h('p', { class: 'provider-remedy meta', text: SLOT_REMEDY[slot.slot] as string })
          : null,
        slot.lastError
          ? h('p', {
              class: 'provider-error',
              text: `Last failure ${fmtAgo(slot.lastError.at)}: ${slot.lastError.message}`,
            })
          : null,
        slot.attribution
          ? h('p', { class: 'provider-attribution meta', text: slot.attribution })
          : null,
      ),
    )

  return h(
    'div',
    { class: 'view view-settings' },

    panel(
      {
        eyebrow: 'Settings',
        title: 'Data providers',
        className: 'panel-providers',
        meta: h('span', {
          class: 'meta',
          text: 'Each slot resolves independently. A live provider that fails degrades to the demo engine and is marked degraded rather than failing silently.',
        }),
      },
      () => {
        const state = system.state()
        if (state.data === null && state.status === 'loading')
          return skeletonRows(6, { height: 40 })
        if (state.data === null) {
          return errorState({
            error: state.error,
            impact: 'Provider status is unavailable.',
            onRetry: () => void system.refresh(),
          })
        }
        return h(
          'div',
          { class: 'provider-list' },
          ...state.data.slots.map(slotRow),
          state.data.anyDemo
            ? h(
                'div',
                { class: 'provider-demo-note' },
                h('span', { class: 'status-demo-badge', text: 'DEMO DATA' }),
                h('p', {
                  class: 'prose',
                  text: 'Synthetic data is generated locally by a deterministic engine. It is internally consistent — the index move equals the weighted sum of its constituents, cash flow ties to the accrual statements — which makes it useful for developing and evaluating the interface. It is not market data, and no decision should rest on it.',
                }),
              )
            : null,
        )
      },
    ),

    h(
      'div',
      { class: 'settings-grid' },

      panel(
        { title: 'Interface', className: 'panel-interface' },
        h(
          'div',
          { class: 'setting-row' },
          h(
            'div',
            { class: 'setting-label' },
            h('span', { class: 'setting-name', text: 'Appearance' }),
            h('span', {
              class: 'setting-hint',
              text: 'Light is the designed appearance. Dark is fully supported; System follows this device.',
            }),
          ),
          segmented<Theme>(
            ['light', 'dark', 'system'],
            () => store.snapshot().settings.theme,
            (value) => store.setTheme(value),
            {
              labels: { light: 'Light', dark: 'Dark', system: 'System' },
              ariaLabel: 'Appearance',
            },
          ),
        ),
        h(
          'div',
          { class: 'setting-row' },
          h(
            'div',
            { class: 'setting-label' },
            h('span', { class: 'setting-name', text: 'Density' }),
            h('span', {
              class: 'setting-hint',
              text: 'Row height and panel padding throughout the terminal.',
            }),
          ),
          segmented<Density>(
            ['compact', 'default', 'comfortable'],
            () => store.snapshot().settings.density,
            (value) => store.setDensity(value),
            {
              labels: { compact: 'Compact', default: 'Default', comfortable: 'Comfortable' },
              ariaLabel: 'Density',
            },
          ),
        ),
        h(
          'div',
          { class: 'setting-row' },
          h(
            'div',
            { class: 'setting-label' },
            h('span', { class: 'setting-name', text: 'Always show provenance' }),
            h('span', {
              class: 'setting-hint',
              text: 'Keep the source chip visible beside every figure rather than revealing it on hover.',
            }),
          ),
          toggle(
            () => store.snapshot().settings.alwaysShowProvenance,
            (value) => store.updateSettings({ alwaysShowProvenance: value }),
            'Always show provenance',
          ),
        ),
        h(
          'div',
          { class: 'setting-row' },
          h(
            'div',
            { class: 'setting-label' },
            h('span', { class: 'setting-name', text: 'Confirm destructive actions' }),
            h('span', {
              class: 'setting-hint',
              text: 'Ask before deleting a watchlist or a position.',
            }),
          ),
          toggle(
            () => store.snapshot().settings.confirmDestructive,
            (value) => store.updateSettings({ confirmDestructive: value }),
            'Confirm destructive actions',
          ),
        ),
      ),

      panel(
        {
          title: 'Your data',
          className: 'panel-data',
          meta: h('span', {
            class: 'meta',
            text: store.durable
              ? 'Stored in this browser. Nothing leaves this machine.'
              : 'Browser storage is unavailable, so changes will not survive a reload.',
          }),
        },
        h(
          'div',
          { class: 'data-stats' },
          dataStat('Watchlists', () => String(store.snapshot().watchlists.length)),
          dataStat('Tracked symbols', () =>
            String(
              new Set(store.snapshot().watchlists.flatMap((w) => w.entries.map((e) => e.symbol)))
                .size,
            ),
          ),
          dataStat('Lots', () => String(store.snapshot().lots.length)),
          dataStat('Research notes', () => String(Object.keys(store.snapshot().research).length)),
          dataStat('Thesis revisions', () => String(store.snapshot().thesisHistory.length)),
        ),
        h(
          'div',
          { class: 'data-actions' },
          h('button', {
            class: 'btn btn-subtle btn-sm',
            attr: { type: 'button' },
            text: 'Export as JSON',
            on: { click: exportState },
          }),
          h('button', {
            class: 'btn btn-subtle btn-sm',
            attr: { type: 'button' },
            text: 'Import',
            on: { click: importState },
          }),
          h('button', {
            class: 'btn btn-ghost btn-sm is-danger',
            attr: { type: 'button' },
            text: 'Reset everything',
            on: {
              click: () => {
                if (
                  window.confirm(
                    'Delete all watchlists, positions and research notes? This cannot be undone.',
                  )
                ) {
                  void store.reset()
                }
              },
            },
          }),
        ),
        h('p', {
          class: 'prose',
          text: 'Persistence is written against a storage interface with a versioned schema and migrations, so moving this data to a server-side store later is an adapter change rather than a rewrite. Export gives you the whole document; it is the migration path that exists today.',
        }),
      ),
    ),

    panel(
      { title: 'About', className: 'panel-about' },
      h(
        'div',
        { class: 'about-grid' },
        () => {
          const status = system.data()
          return h(
            'div',
            { class: 'about-meta' },
            aboutRow('Version', '1.0.0'),
            aboutRow('Build', status?.buildId ?? '—'),
            aboutRow('Server started', status ? fmtAgo(status.startedAt) : '—'),
            aboutRow('Storage', store.durable ? 'localStorage' : 'in-memory (not durable)'),
          )
        },
        h(
          'div',
          { class: 'about-text' },
          h('p', { class: 'prose', text: 'LES | Markets — Clarity. Context. Capital.' }),
          h('p', {
            class: 'prose',
            text: 'Built with no runtime dependencies: the reactive core, the chart engine, the router and the server are all part of this repository. That is a deliberate trade — more code to own, but complete control over how dense financial information is rendered, and nothing between a number and the pixel that shows it.',
          }),
        ),
      ),
    ),
  )
}

function toggle(
  value: () => boolean,
  onChange: (next: boolean) => void,
  label: string,
): HTMLElement {
  return h(
    'button',
    {
      class: () => `toggle${value() ? ' is-on' : ''}`,
      attr: { type: 'button', role: 'switch' },
      aria: { checked: () => String(value()), label },
      on: { click: () => onChange(!value()) },
    },
    h('span', { class: 'toggle-thumb' }),
  )
}

function dataStat(label: string, value: () => string): HTMLElement {
  return h(
    'div',
    { class: 'data-stat' },
    h('span', { class: 'label', text: label }),
    h('span', { class: 'num', text: value }),
  )
}

function aboutRow(label: string, value: string): HTMLElement {
  return h(
    'div',
    { class: 'about-row' },
    h('span', { class: 'label', text: label }),
    h('span', { class: 'num', text: value }),
  )
}

function exportState(): void {
  const blob = new Blob([store.export()], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `les-markets-${new Date().toISOString().slice(0, 10)}.json`
  anchor.click()
  URL.revokeObjectURL(url)
}

function importState(): void {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = 'application/json'
  input.addEventListener('change', () => {
    const file = input.files?.[0]
    if (!file) return
    void file.text().then(async (text) => {
      const result = await store.import(text)
      if (!result.ok) window.alert(`Import failed: ${result.error}`)
    })
  })
  input.click()
}
