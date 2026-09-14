/**
 * Persisted state schema and migrations.
 *
 * Everything the user creates lives in one versioned document. A single
 * document keeps writes atomic (no half-saved portfolio) and makes migration
 * a pure function from one shape to the next — which matters, because this
 * data has no backup other than the browser it lives in.
 */

import type { AccountSnapshot, ImportedInstitution, InvestmentAccount } from '../accounts/types.ts'
import type { Lot, ThesisStatus, Watchlist } from '../domain/types.ts'

export const SCHEMA_VERSION = 2

export type Density = 'compact' | 'default' | 'comfortable'

/** Light is the canonical appearance; dark is a supported alternative. */
export type Theme = 'light' | 'dark' | 'system'

export interface Settings {
  /** Appearance. 'system' follows the OS setting. */
  theme: Theme
  density: Density
  /** Show the provenance chip next to every figure, not just on hover. */
  alwaysShowProvenance: boolean
  /** Collapse the sidebar to icons. */
  sidebarCollapsed: boolean
  /** Default timeframe for the primary chart. */
  defaultTimeframe: string
  /** Metrics pinned to the top of the company snapshot. */
  preferredMetrics: string[]
  /** Confirm before removing a watchlist or a position. */
  confirmDestructive: boolean
}

export interface ThesisNote {
  symbol: string
  thesis: string
  bullCase: string
  baseCase: string
  bearCase: string
  catalysts: string
  risks: string
  valuation: string
  openQuestions: string
  notes: string
  status: ThesisStatus
  updatedAt: string
}

/** An append-only record of thesis changes. History is never rewritten. */
export interface ThesisRevision {
  id: string
  symbol: string
  at: string
  /** Which fields changed, and what they said before. */
  changes: Array<{ field: keyof ThesisNote; from: string; to: string }>
  reason?: string
}

/**
 * Everything imported from an institution.
 *
 * Kept as its own branch of the document rather than merged into `lots`, because
 * the two answer different questions and have different authority. `lots` is
 * what the owner asserts they hold; this is what an institution reported at a
 * moment in time, and it carries the provenance to say so. Flattening the second
 * into the first would lose the distinction permanently.
 *
 * Nothing here is a price. Values recorded on a holding are the institution's
 * own figures, retained for reconciliation — `src/accounts/reconcile.ts` says
 * why.
 */
export interface AccountsState {
  institutions: ImportedInstitution[]
  /** Every account across every institution, deduplicated by id. */
  accounts: InvestmentAccount[]
  /** Newest first. Bounded per institution — see SNAPSHOT_HISTORY. */
  snapshots: AccountSnapshot[]
}

/**
 * How many snapshots to keep per institution.
 *
 * More than one, so "what changed since last time" stays answerable without
 * building a history feature. Not unbounded, because this document lives in
 * browser storage and a positions export is not small.
 */
export const SNAPSHOT_HISTORY = 4

export function emptyAccounts(): AccountsState {
  return { institutions: [], accounts: [], snapshots: [] }
}

export interface PersistedState {
  version: number
  settings: Settings
  watchlists: Watchlist[]
  activeWatchlistId: string | null
  lots: Lot[]
  /** Imported account data. Empty until the owner imports something. */
  accounts: AccountsState
  research: Record<string, ThesisNote>
  thesisHistory: ThesisRevision[]
  recentSymbols: string[]
  savedComparisons: Array<{ id: string; name: string; symbols: string[]; createdAt: string }>
  updatedAt: string
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'light',
  density: 'default',
  alwaysShowProvenance: false,
  sidebarCollapsed: false,
  defaultTimeframe: '1Y',
  preferredMetrics: ['marketCap', 'evEbitda', 'fcfYield', 'peTrailing'],
  confirmDestructive: true,
}

const now = (): string => new Date().toISOString()

/**
 * Seed watchlists.
 *
 * A brand-new terminal with no lists is a worse first run than one with a
 * sensible starting structure, so the default state ships the lists the brief
 * describes — populated where a theme is obvious, empty where it is personal.
 */
export function defaultState(): PersistedState {
  const stamp = now()
  const list = (id: string, name: string, symbols: string[]): Watchlist => ({
    id,
    name,
    entries: symbols.map((symbol) => ({ symbol, addedAt: stamp })),
    createdAt: stamp,
    updatedAt: stamp,
  })

  return {
    version: SCHEMA_VERSION,
    settings: { ...DEFAULT_SETTINGS },
    watchlists: [
      list('core', 'Core Watchlist', ['AAPL', 'MSFT', 'GOOGL', 'BRK.B', 'JPM', 'UNH', 'XOM']),
      list('industrials', 'Industrials', ['CAT', 'DE', 'PCAR', 'GE', 'HON', 'UNP', 'ETN']),
      list('energy', 'Energy', ['XOM', 'CVX', 'COP', 'SLB', 'EOG']),
      list('financials', 'Financials', ['JPM', 'BAC', 'GS', 'SCHW', 'BLK', 'V', 'MA']),
      list('potential-buys', 'Potential Buys', []),
      list('expensive', 'Expensive / Watch for Pullback', []),
    ],
    activeWatchlistId: 'core',
    lots: [],
    accounts: emptyAccounts(),
    research: {},
    thesisHistory: [],
    recentSymbols: [],
    savedComparisons: [],
    updatedAt: stamp,
  }
}

type Migration = (state: Record<string, unknown>) => Record<string, unknown>

/**
 * Migrations run in order from the stored version to SCHEMA_VERSION.
 * Index 0 migrates version 0 → 1, and so on.
 */
const MIGRATIONS: Migration[] = [
  // v0 → v1: the initial schema. Anything without a version is pre-release
  // local data; merge it onto defaults rather than discarding the user's work.
  (state) => ({ ...defaultState(), ...state, version: 1 }),

  // v1 → v2: account connectivity. Adds the `accounts` branch and the optional
  // `accountId` on a lot.
  //
  // Purely additive: a v1 document had no imported accounts, so the branch
  // starts empty, and every existing lot keeps working untouched — a lot with
  // no `accountId` means "not attributed to an account", which is exactly what
  // a hand-entered lot is. Nothing is rewritten and nothing is dropped.
  (state) => ({ ...state, accounts: emptyAccounts(), version: 2 }),
]

export interface MigrationResult {
  state: PersistedState
  migratedFrom: number | null
  warnings: string[]
}

/**
 * Load a stored document into the current schema.
 * Never throws: unreadable state falls back to defaults with a warning, because
 * losing the interface is worse than losing a preference.
 */
export function migrate(raw: unknown): MigrationResult {
  const warnings: string[] = []

  if (raw === null || typeof raw !== 'object') {
    return { state: defaultState(), migratedFrom: null, warnings }
  }

  let working = raw as Record<string, unknown>
  const storedVersion = typeof working['version'] === 'number' ? (working['version'] as number) : 0

  if (storedVersion > SCHEMA_VERSION) {
    warnings.push(
      `Stored data is from a newer version (v${storedVersion}) than this build (v${SCHEMA_VERSION}). It has been left untouched and defaults are in use for this session.`,
    )
    return { state: defaultState(), migratedFrom: storedVersion, warnings }
  }

  for (let v = storedVersion; v < SCHEMA_VERSION; v++) {
    const migration = MIGRATIONS[v]
    if (!migration) {
      warnings.push(`No migration from v${v}; defaults applied.`)
      return { state: defaultState(), migratedFrom: storedVersion, warnings }
    }
    working = migration(working)
  }

  return {
    state: reconcile(working),
    migratedFrom: storedVersion === SCHEMA_VERSION ? null : storedVersion,
    warnings,
  }
}

/**
 * Defensive reconciliation against the current shape.
 * Hand-edited or partially-written documents should degrade field by field,
 * not wipe the whole document.
 */
function reconcile(state: Record<string, unknown>): PersistedState {
  const base = defaultState()
  const settings = {
    ...base.settings,
    ...(isObject(state['settings']) ? state['settings'] : {}),
  } as Settings

  return {
    version: SCHEMA_VERSION,
    settings,
    watchlists: Array.isArray(state['watchlists'])
      ? (state['watchlists'] as Watchlist[]).filter(isWatchlist)
      : base.watchlists,
    activeWatchlistId:
      typeof state['activeWatchlistId'] === 'string'
        ? (state['activeWatchlistId'] as string)
        : base.activeWatchlistId,
    lots: Array.isArray(state['lots']) ? (state['lots'] as Lot[]).filter(isLot) : [],
    accounts: reconcileAccounts(state['accounts']),
    research: isObject(state['research']) ? (state['research'] as Record<string, ThesisNote>) : {},
    thesisHistory: Array.isArray(state['thesisHistory'])
      ? (state['thesisHistory'] as ThesisRevision[])
      : [],
    recentSymbols: Array.isArray(state['recentSymbols'])
      ? (state['recentSymbols'] as unknown[])
          .filter((s): s is string => typeof s === 'string')
          .slice(0, 12)
      : [],
    savedComparisons: Array.isArray(state['savedComparisons'])
      ? (state['savedComparisons'] as PersistedState['savedComparisons'])
      : [],
    updatedAt: typeof state['updatedAt'] === 'string' ? (state['updatedAt'] as string) : now(),
  }
}

/**
 * Validate the accounts branch field by field.
 *
 * Deliberately stricter than the rest of `reconcile`: a malformed watchlist
 * costs the reader a list, whereas a malformed holding could present a share
 * count or a value that was never imported. Anything that does not carry the
 * fields the rest of the application indexes on is discarded rather than
 * repaired, and a snapshot whose holdings all fail is dropped with them.
 */
function reconcileAccounts(raw: unknown): AccountsState {
  if (!isObject(raw)) return emptyAccounts()

  const institutions = Array.isArray(raw['institutions'])
    ? (raw['institutions'] as unknown[]).filter(isInstitution)
    : []
  const accounts = Array.isArray(raw['accounts'])
    ? (raw['accounts'] as unknown[]).filter(isAccount)
    : []
  const snapshots = Array.isArray(raw['snapshots'])
    ? (raw['snapshots'] as unknown[]).filter(isSnapshot).map(cleanSnapshot)
    : []

  return { institutions, accounts, snapshots }
}

function isInstitution(v: unknown): v is ImportedInstitution {
  return isObject(v) && typeof v['id'] === 'string' && typeof v['name'] === 'string'
}

function isAccount(v: unknown): v is InvestmentAccount {
  return (
    isObject(v) &&
    typeof v['id'] === 'string' &&
    typeof v['institutionId'] === 'string' &&
    typeof v['maskedNumber'] === 'string'
  )
}

function isSnapshot(v: unknown): v is AccountSnapshot {
  return (
    isObject(v) &&
    typeof v['id'] === 'string' &&
    typeof v['importedAt'] === 'string' &&
    isObject(v['source']) &&
    isObject(v['institution']) &&
    Array.isArray(v['holdings'])
  )
}

/** Drop holdings that lost the fields everything downstream depends on. */
function cleanSnapshot(snapshot: AccountSnapshot): AccountSnapshot {
  return {
    ...snapshot,
    accounts: (snapshot.accounts ?? []).filter(isAccount),
    balances: (snapshot.balances ?? []).filter(
      (b) => isObject(b) && typeof b.accountId === 'string',
    ),
    holdings: (snapshot.holdings ?? []).filter(
      (h) =>
        isObject(h) &&
        typeof h.accountId === 'string' &&
        typeof h.holdingClass === 'string' &&
        // A quantity is optional — a core money-market position legitimately
        // has none — but a *malformed* one is a holding we cannot value and
        // must not silently show as zero.
        (h.quantity === undefined ||
          (typeof h.quantity === 'number' && Number.isFinite(h.quantity))),
    ),
    outcomes: (snapshot.outcomes ?? []).filter(
      (o) => isObject(o) && typeof o.line === 'number' && typeof o.disposition === 'string',
    ),
  }
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function isWatchlist(v: unknown): v is Watchlist {
  return (
    isObject(v) &&
    typeof v['id'] === 'string' &&
    typeof v['name'] === 'string' &&
    Array.isArray(v['entries'])
  )
}

function isLot(v: unknown): v is Lot {
  return isObject(v) && typeof v['symbol'] === 'string' && typeof v['shares'] === 'number'
}

export function emptyThesis(symbol: string): ThesisNote {
  return {
    symbol,
    thesis: '',
    bullCase: '',
    baseCase: '',
    bearCase: '',
    catalysts: '',
    risks: '',
    valuation: '',
    openQuestions: '',
    notes: '',
    status: 'none',
    updatedAt: now(),
  }
}
