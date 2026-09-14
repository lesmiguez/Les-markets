/**
 * The application store.
 *
 * Holds the persisted document as a signal, exposes intent-shaped mutations
 * rather than a generic setter, and writes back on a debounce. Views read the
 * signal and never touch storage directly.
 */

import { signal, type ReadSignal } from '../core/signal.ts'
import type { Lot, ThesisStatus, Watchlist, WatchlistEntry } from '../domain/types.ts'
import type {
  AccountSnapshot,
  AccountType,
  InvestmentAccount,
  TaxTreatment,
} from '../accounts/types.ts'
import { inferAccountType } from '../accounts/accountType.ts'
import { createAdapter, type StorageAdapter } from './adapter.ts'
import {
  acceptSnapshot,
  applyRemoval,
  currentHoldings,
  planRemoval,
  type RemovalPlan,
  type RemovalTarget,
} from './accounts.ts'
import {
  defaultState,
  emptyThesis,
  migrate,
  type Density,
  type Theme,
  type PersistedState,
  type Settings,
  type ThesisNote,
  type ThesisRevision,
} from './schema.ts'

const DOCUMENT_KEY = 'state'
const WRITE_DEBOUNCE_MS = 350

const uid = (prefix: string): string =>
  `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

export class AppStore {
  private readonly state = signal<PersistedState>(defaultState())
  private readonly ready = signal(false)
  private readonly warnings = signal<string[]>([])
  private writeTimer: ReturnType<typeof setTimeout> | null = null

  private readonly adapter: StorageAdapter

  constructor(adapter: StorageAdapter = createAdapter()) {
    this.adapter = adapter
  }

  // --- Lifecycle --------------------------------------------------------------

  async load(): Promise<void> {
    const raw = await this.adapter.get<unknown>(DOCUMENT_KEY)
    const result = migrate(raw)
    this.state.set(result.state)
    if (result.warnings.length) this.warnings.set(result.warnings)
    if (result.migratedFrom !== null) {
      // Persist immediately after a migration so a crash cannot leave the
      // document half-upgraded.
      await this.flush()
    }
    this.ready.set(true)
  }

  get snapshot(): ReadSignal<PersistedState> {
    return this.state
  }

  get isReady(): ReadSignal<boolean> {
    return this.ready
  }

  get loadWarnings(): ReadSignal<string[]> {
    return this.warnings
  }

  get durable(): boolean {
    return this.adapter.durable
  }

  /** Export the whole document — the user's escape hatch from this machine. */
  export(): string {
    return JSON.stringify(this.state.peek(), null, 2)
  }

  async import(json: string): Promise<{ ok: boolean; error?: string }> {
    try {
      const parsed: unknown = JSON.parse(json)
      const result = migrate(parsed)
      this.state.set(result.state)
      await this.flush()
      return { ok: true }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Could not read that file.' }
    }
  }

  async reset(): Promise<void> {
    this.state.set(defaultState())
    await this.flush()
  }

  // --- Settings ---------------------------------------------------------------

  updateSettings(patch: Partial<Settings>): void {
    this.mutate((s) => ({ ...s, settings: { ...s.settings, ...patch } }))
  }

  setDensity(density: Density): void {
    this.updateSettings({ density })
  }

  setTheme(theme: Theme): void {
    this.updateSettings({ theme })
  }

  toggleSidebar(): void {
    this.mutate((s) => ({
      ...s,
      settings: { ...s.settings, sidebarCollapsed: !s.settings.sidebarCollapsed },
    }))
  }

  // --- Watchlists -------------------------------------------------------------

  createWatchlist(name: string): string {
    const id = uid('wl')
    const stamp = new Date().toISOString()
    this.mutate((s) => ({
      ...s,
      watchlists: [...s.watchlists, { id, name, entries: [], createdAt: stamp, updatedAt: stamp }],
      activeWatchlistId: id,
    }))
    return id
  }

  renameWatchlist(id: string, name: string): void {
    this.mutate((s) => ({
      ...s,
      watchlists: s.watchlists.map((w) =>
        w.id === id ? { ...w, name, updatedAt: new Date().toISOString() } : w,
      ),
    }))
  }

  deleteWatchlist(id: string): void {
    this.mutate((s) => {
      const watchlists = s.watchlists.filter((w) => w.id !== id)
      return {
        ...s,
        watchlists,
        activeWatchlistId:
          s.activeWatchlistId === id ? (watchlists[0]?.id ?? null) : s.activeWatchlistId,
      }
    })
  }

  setActiveWatchlist(id: string): void {
    this.mutate((s) => ({ ...s, activeWatchlistId: id }))
  }

  addToWatchlist(watchlistId: string, symbol: string): void {
    const upper = symbol.toUpperCase()
    this.mutate((s) => ({
      ...s,
      watchlists: s.watchlists.map((w) =>
        w.id === watchlistId && !w.entries.some((e) => e.symbol === upper)
          ? {
              ...w,
              entries: [...w.entries, { symbol: upper, addedAt: new Date().toISOString() }],
              updatedAt: new Date().toISOString(),
            }
          : w,
      ),
    }))
  }

  removeFromWatchlist(watchlistId: string, symbol: string): void {
    this.mutate((s) => ({
      ...s,
      watchlists: s.watchlists.map((w) =>
        w.id === watchlistId
          ? {
              ...w,
              entries: w.entries.filter((e) => e.symbol !== symbol),
              updatedAt: new Date().toISOString(),
            }
          : w,
      ),
    }))
  }

  updateWatchlistEntry(watchlistId: string, symbol: string, patch: Partial<WatchlistEntry>): void {
    this.mutate((s) => ({
      ...s,
      watchlists: s.watchlists.map((w) =>
        w.id === watchlistId
          ? {
              ...w,
              entries: w.entries.map((e) => (e.symbol === symbol ? { ...e, ...patch } : e)),
              updatedAt: new Date().toISOString(),
            }
          : w,
      ),
    }))
  }

  /** Every list containing a symbol — drives the follow toggle on a company page. */
  watchlistsContaining(symbol: string): Watchlist[] {
    const upper = symbol.toUpperCase()
    return this.state.peek().watchlists.filter((w) => w.entries.some((e) => e.symbol === upper))
  }

  // --- Portfolio --------------------------------------------------------------

  addLot(lot: Omit<Lot, 'id'>): string {
    const id = uid('lot')
    this.mutate((s) => ({
      ...s,
      lots: [...s.lots, { ...lot, id, symbol: lot.symbol.toUpperCase() }],
    }))
    return id
  }

  updateLot(id: string, patch: Partial<Lot>): void {
    this.mutate((s) => ({ ...s, lots: s.lots.map((l) => (l.id === id ? { ...l, ...patch } : l)) }))
  }

  removeLot(id: string): void {
    this.mutate((s) => ({ ...s, lots: s.lots.filter((l) => l.id !== id) }))
  }

  // --- Imported accounts ------------------------------------------------------
  //
  // Reading is free; writing is deliberate. `prepare` on an `AccountDataSource`
  // produces a preview and persists nothing, and `acceptImport` below is the
  // separate step that commits it — so selecting a file can never change what
  // the owner holds.

  /** Every account known, optionally narrowed to one institution. */
  accounts(institutionId?: string): InvestmentAccount[] {
    const all = this.state.peek().accounts.accounts
    return institutionId === undefined
      ? [...all]
      : all.filter((a) => a.institutionId === institutionId)
  }

  institutions(): PersistedState['accounts']['institutions'] {
    return [...this.state.peek().accounts.institutions]
  }

  /** Snapshots, newest first, optionally for one institution. */
  snapshots(institutionId?: string): AccountSnapshot[] {
    const all = this.state.peek().accounts.snapshots
    return institutionId === undefined
      ? [...all]
      : all.filter((s) => s.institution.id === institutionId)
  }

  /** The current picture for an institution — the most recent import. */
  latestSnapshot(institutionId: string): AccountSnapshot | undefined {
    return this.state.peek().accounts.snapshots.find((s) => s.institution.id === institutionId)
  }

  /** Holdings from the most recent import of every institution. */
  currentHoldings(): AccountSnapshot['holdings'] {
    return currentHoldings(this.state.peek().accounts)
  }

  /** Has this exact content been imported before? */
  priorImportOf(contentDigest: string): AccountSnapshot | undefined {
    return this.state.peek().accounts.snapshots.find((s) => s.contentDigest === contentDigest)
  }

  /**
   * Commit a previewed snapshot.
   *
   * Refuses content already imported unless told otherwise, and reports which
   * snapshot it duplicates so the caller can say so rather than failing mutely.
   */
  acceptImport(
    snapshot: AccountSnapshot,
    options: { allowDuplicate?: boolean } = {},
  ): { accepted: boolean; duplicateOf?: string } {
    const result = acceptSnapshot(this.state.peek().accounts, snapshot, options)
    if (!result.accepted) {
      return { accepted: false, ...(result.duplicateOf ? { duplicateOf: result.duplicateOf } : {}) }
    }
    this.mutate((s) => ({ ...s, accounts: result.accounts }))
    return { accepted: true }
  }

  /**
   * Correct an imported account's type and tax treatment.
   *
   * The only part of an imported account the owner can edit, and deliberately
   * so: the name, the masked number and every holding are facts the institution
   * stated, while the type and tax treatment were *inferred here* from the
   * account's name and are the one thing this application could have got wrong.
   *
   * **Holdings are never touched.** Changing an account from `unknown` to
   * `roth_ira` says something about the wrapper, not about what is inside it.
   *
   * The edit is marked `manual`, which is what makes it survive the next import
   * — see `withManualMetadata` in `./accounts.ts`.
   */
  updateAccountMetadata(
    id: string,
    patch: { type?: AccountType; taxTreatment?: TaxTreatment },
  ): void {
    this.mutate((s) => ({
      ...s,
      accounts: {
        ...s.accounts,
        accounts: s.accounts.accounts.map((a) =>
          a.id === id ? { ...a, ...patch, metadataSource: 'manual' as const } : a,
        ),
      },
    }))
  }

  /** Put an account's metadata back to what the import inferred. */
  resetAccountMetadata(id: string): void {
    this.mutate((s) => ({
      ...s,
      accounts: {
        ...s.accounts,
        accounts: s.accounts.accounts.map((a) => {
          if (a.id !== id) return a
          const inferred = inferAccountType(a.name)
          return { ...a, ...inferred, metadataSource: 'inferred' as const }
        }),
      },
    }))
  }

  /** What removing this would destroy — the text a confirmation should show. */
  planAccountRemoval(target: RemovalTarget): RemovalPlan | null {
    const s = this.state.peek()
    return planRemoval(s.accounts, s.lots, target)
  }

  /**
   * Remove imported account data.
   *
   * Destructive and irreversible, so it is deliberately two calls: read
   * `planAccountRemoval` first, show the owner what it says, then call this.
   * Returns what was actually removed, or null if the target no longer exists.
   */
  removeAccountData(target: RemovalTarget): RemovalPlan | null {
    const current = this.state.peek()
    const result = applyRemoval(current.accounts, current.lots, target)
    if (!result.removed) return null
    this.mutate((s) => ({ ...s, accounts: result.accounts, lots: result.lots }))
    return result.removed
  }

  // --- Research ---------------------------------------------------------------

  thesisFor(symbol: string): ThesisNote {
    return this.state.peek().research[symbol.toUpperCase()] ?? emptyThesis(symbol.toUpperCase())
  }

  /**
   * Update a thesis, recording what changed.
   * The previous text is never discarded — a thesis you cannot audit is a
   * thesis you will rewrite to match the outcome.
   */
  updateThesis(symbol: string, patch: Partial<ThesisNote>, reason?: string): void {
    const upper = symbol.toUpperCase()
    this.mutate((s) => {
      const existing = s.research[upper] ?? emptyThesis(upper)
      const changes: ThesisRevision['changes'] = []

      for (const [key, value] of Object.entries(patch) as Array<[keyof ThesisNote, string]>) {
        if (key === 'symbol' || key === 'updatedAt') continue
        const before = existing[key]
        if (typeof before === 'string' && typeof value === 'string' && before !== value) {
          changes.push({ field: key, from: before, to: value })
        }
      }

      const updated: ThesisNote = {
        ...existing,
        ...patch,
        symbol: upper,
        updatedAt: new Date().toISOString(),
      }
      const history =
        changes.length > 0
          ? [
              {
                id: uid('rev'),
                symbol: upper,
                at: new Date().toISOString(),
                changes,
                ...(reason ? { reason } : {}),
              },
              ...s.thesisHistory,
            ].slice(0, 500)
          : s.thesisHistory

      return { ...s, research: { ...s.research, [upper]: updated }, thesisHistory: history }
    })
  }

  setThesisStatus(symbol: string, status: ThesisStatus): void {
    this.updateThesis(symbol, { status })
  }

  historyFor(symbol: string): ThesisRevision[] {
    const upper = symbol.toUpperCase()
    return this.state.peek().thesisHistory.filter((r) => r.symbol === upper)
  }

  // --- Recents ----------------------------------------------------------------

  noteVisit(symbol: string): void {
    const upper = symbol.toUpperCase()
    const current = this.state.peek().recentSymbols
    if (current[0] === upper) return
    this.mutate((s) => ({
      ...s,
      recentSymbols: [upper, ...s.recentSymbols.filter((x) => x !== upper)].slice(0, 12),
    }))
  }

  // --- Comparisons ------------------------------------------------------------

  saveComparison(name: string, symbols: string[]): void {
    this.mutate((s) => ({
      ...s,
      savedComparisons: [
        {
          id: uid('cmp'),
          name,
          symbols: symbols.map((x) => x.toUpperCase()),
          createdAt: new Date().toISOString(),
        },
        ...s.savedComparisons,
      ].slice(0, 40),
    }))
  }

  // --- Internals --------------------------------------------------------------

  private mutate(fn: (state: PersistedState) => PersistedState): void {
    this.state.update((s) => ({ ...fn(s), updatedAt: new Date().toISOString() }))
    this.scheduleWrite()
  }

  private scheduleWrite(): void {
    if (this.writeTimer) clearTimeout(this.writeTimer)
    this.writeTimer = setTimeout(() => void this.flush(), WRITE_DEBOUNCE_MS)
  }

  async flush(): Promise<void> {
    if (this.writeTimer) {
      clearTimeout(this.writeTimer)
      this.writeTimer = null
    }
    await this.adapter.set(DOCUMENT_KEY, this.state.peek())
  }
}

/** The application-wide store instance. */
export const store = new AppStore()
