/**
 * Loading, empty, error and degraded states.
 *
 * These are not filler. In a terminal, the state of a panel *is* information:
 * a user needs to know whether a figure is missing because it is loading,
 * because the provider failed, because the data does not exist for this
 * company, or because it is stale. Four different answers, four different
 * treatments, none of them a spinner over a blank rectangle.
 */

import { h, type Child } from '../core/dom.ts'
import { fmtAge } from '../core/format.ts'
import type { Resource } from '../core/async.ts'
import { ApiError } from '../providers/client.ts'

/**
 * Skeleton rows. Sized to the content that will replace them so the layout
 * does not jump when data arrives — the single most common cause of a
 * dashboard feeling cheap.
 */
export function skeletonRows(
  count: number,
  options: { height?: number; widths?: number[] } = {},
): HTMLElement {
  const { height = 14, widths = [92, 74, 88, 61, 80] } = options
  return h(
    'div',
    { class: 'skeleton-rows', aria: { hidden: 'true' } },
    ...Array.from({ length: count }, (_, i) =>
      h('div', {
        class: 'skeleton-row',
        style: {
          height: `${height}px`,
          width: `${widths[i % widths.length]}%`,
          'animation-delay': `${(i % 6) * 70}ms`,
        },
      }),
    ),
  )
}

export function skeletonBlock(height: number | string): HTMLElement {
  return h('div', {
    class: 'skeleton-block',
    style: { height: typeof height === 'number' ? `${height}px` : height },
    aria: { hidden: 'true' },
  })
}

export interface EmptyOptions {
  title: string
  detail?: string
  action?: Child
  compact?: boolean
}

export function emptyState(options: EmptyOptions): HTMLElement {
  return h(
    'div',
    { class: `state state-empty${options.compact ? ' is-compact' : ''}` },
    h('div', { class: 'state-title', text: options.title }),
    options.detail ? h('p', { class: 'state-detail', text: options.detail }) : null,
    options.action ? h('div', { class: 'state-action' }, options.action) : null,
  )
}

export interface ErrorOptions {
  error: unknown
  /** What the user cannot see because of this. */
  impact?: string
  onRetry?: () => void
  compact?: boolean
}

/**
 * Error state. Says what failed, what it costs the user, and offers the one
 * action that might help. Never shows a raw stack or an opaque code alone.
 */
export function errorState(options: ErrorOptions): HTMLElement {
  const error = options.error
  const message =
    error instanceof ApiError
      ? error.message
      : error instanceof Error
        ? error.message
        : 'An unexpected problem occurred.'
  const impact = options.impact ?? (error instanceof ApiError ? error.impact : undefined)

  return h(
    'div',
    { class: `state state-error${options.compact ? ' is-compact' : ''}`, role: 'alert' },
    h(
      'div',
      { class: 'state-error-head' },
      h('span', { class: 'state-dot' }),
      h('span', { class: 'state-title', text: 'Unavailable' }),
    ),
    h('p', { class: 'state-detail', text: message }),
    impact ? h('p', { class: 'state-impact', text: impact }) : null,
    options.onRetry
      ? h(
          'div',
          { class: 'state-action' },
          h('button', {
            class: 'btn btn-subtle btn-sm',
            text: 'Try again',
            on: { click: options.onRetry },
          }),
        )
      : null,
  )
}

/**
 * A banner shown above stale content.
 * The point is to make it impossible to read an old number as a current one.
 */
export function staleBanner(fetchedAt: number | null, reason?: string): HTMLElement {
  return h(
    'div',
    { class: 'stale-banner', role: 'status' },
    h('span', { class: 'stale-dot' }),
    h('span', {
      class: 'stale-text',
      text: fetchedAt
        ? `Showing data from ${fmtAge(fetchedAt)} ago — refresh failed.`
        : 'Showing data that could not be refreshed.',
    }),
    reason ? h('span', { class: 'stale-reason truncate', text: reason }) : null,
  )
}

/**
 * Render a resource through its states.
 *
 * `skeleton` is shown only on first load. Once data exists it stays on screen
 * during refresh, with a staleness marker if the refresh failed — a panel that
 * empties itself every poll is unusable for watching a market.
 */
export function fromResource<T>(
  resource: Resource<T>,
  render: (data: T) => Child,
  options: {
    skeleton?: () => Child
    impact?: string
    empty?: () => Child
    isEmpty?: (data: T) => boolean
  } = {},
): () => Child {
  return () => {
    const state = resource.state()

    if (state.status === 'loading' || (state.status === 'idle' && state.data === null)) {
      return options.skeleton ? options.skeleton() : skeletonRows(5)
    }

    if (state.status === 'error' && state.data === null) {
      return errorState({
        error: state.error,
        ...(options.impact ? { impact: options.impact } : {}),
        onRetry: () => void resource.refresh(),
      })
    }

    if (state.data === null) {
      return options.empty ? options.empty() : emptyState({ title: 'No data' })
    }

    if (options.isEmpty?.(state.data)) {
      return options.empty ? options.empty() : emptyState({ title: 'Nothing to show' })
    }

    const body = render(state.data)
    if (state.error) {
      return [staleBanner(state.fetchedAt, state.error.message), body]
    }
    return body
  }
}
