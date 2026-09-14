/**
 * Accepting and forgetting imported account data.
 *
 * Pure functions over the stored shape. They are here rather than inside
 * `AppStore` so that the rules below can be tested without a storage adapter,
 * and so that the two operations that actually touch someone's financial data
 * read as one short file rather than as methods scattered among watchlists.
 *
 * Two rules govern everything in it.
 *
 * **Accepting never rewrites history.** A re-import of the same institution
 * adds a snapshot; it does not edit the previous one. Accounts are upserted by
 * id — which is institution plus *masked* number — so the same account
 * re-imported is recognised rather than duplicated, and an account that
 * disappears from a later export is not deleted behind the owner's back.
 *
 * **Forgetting actually forgets.** Snapshots are immutable with respect to
 * *imports*, not with respect to deletion: when the owner removes an account,
 * its holdings are removed from the stored snapshots rather than hidden, and
 * the derived lots go with them. Retaining data after a deletion request
 * because a document was declared immutable would be the wrong reading of the
 * word.
 *
 * Neither operation touches watchlists, research, thesis history, saved
 * comparisons or settings. Removing an imported account is not a reason to lose
 * the notes written about a company held in it.
 */

import type { Lot } from '../domain/types.ts'
import type { AccountSnapshot, InvestmentAccount } from '../accounts/types.ts'
import { SNAPSHOT_HISTORY, type AccountsState } from './schema.ts'

// -----------------------------------------------------------------------------
// Accepting a snapshot
// -----------------------------------------------------------------------------

export interface AcceptResult {
  accounts: AccountsState
  accepted: boolean
  /** Set when the same content was already imported. Nothing was written. */
  duplicateOf?: string
  /** Snapshots aged out of the per-institution history by this accept. */
  droppedSnapshotIds: readonly string[]
}

/**
 * Record an accepted snapshot.
 *
 * The caller has already previewed it — `AccountDataSource.prepare` produces a
 * preview and writes nothing, which is what §3's "no mutation should occur
 * merely because a file is selected" requires. This is the separate, deliberate
 * step that follows.
 *
 * An import whose content digest matches one already stored is refused and the
 * existing snapshot named, because the common way to import the same file twice
 * is by accident. `allowDuplicate` exists for the case where it was not.
 */
export function acceptSnapshot(
  state: AccountsState,
  snapshot: AccountSnapshot,
  options: { allowDuplicate?: boolean } = {},
): AcceptResult {
  const duplicate = state.snapshots.find((s) => s.contentDigest === snapshot.contentDigest)
  if (duplicate && !options.allowDuplicate) {
    return {
      accounts: state,
      accepted: false,
      duplicateOf: duplicate.id,
      droppedSnapshotIds: [],
    }
  }

  const institutionId = snapshot.institution.id

  const institutions = upsert(
    state.institutions,
    snapshot.institution,
    (i) => i.id === institutionId,
  )

  // Accounts are upserted rather than replaced. An export covering only one
  // account must not remove the others: absence from a file is not evidence
  // that an account was closed.
  //
  // A correction the owner made by hand outlives the import that preceded it.
  // Re-importing refreshes everything the file actually states — the name, the
  // masked number — and leaves the type and tax treatment alone where they were
  // set deliberately. Otherwise the fix would come undone on the next export,
  // silently, which is the worst of both.
  const accounts = snapshot.accounts.reduce<InvestmentAccount[]>(
    (acc, account) => upsert(acc, withManualMetadata(account, acc), (a) => a.id === account.id),
    [...state.accounts],
  )

  const mine = state.snapshots.filter((s) => s.institution.id === institutionId)
  const others = state.snapshots.filter((s) => s.institution.id !== institutionId)
  const keep = [snapshot, ...mine].slice(0, SNAPSHOT_HISTORY)
  const dropped = mine.filter((s) => !keep.includes(s))

  return {
    accounts: {
      institutions,
      accounts,
      snapshots: byImportedAtDesc([...keep, ...others]),
    },
    accepted: true,
    droppedSnapshotIds: dropped.map((s) => s.id),
  }
}

// -----------------------------------------------------------------------------
// Removal
// -----------------------------------------------------------------------------

export type RemovalTarget =
  /** One import. The accounts survive if another snapshot still describes them. */
  | { kind: 'snapshot'; id: string }
  /** One account, everywhere it appears. */
  | { kind: 'account'; id: string }
  /** An institution and everything imported from it. */
  | { kind: 'institution'; id: string }

/**
 * What a removal would destroy.
 *
 * Exists so the confirmation a destructive action deserves can state the
 * consequences instead of asking "are you sure?". `summary` is written to be
 * shown verbatim and carries no account number — only the masked tail, which is
 * what the owner recognises and all this application ever stores.
 */
export interface RemovalPlan {
  target: RemovalTarget
  /** Human label for the thing being removed. Masked. */
  label: string
  accounts: number
  holdings: number
  snapshots: number
  /** Imported lots that would go with it. Hand-entered lots are never touched. */
  lots: number
  summary: string
}

/**
 * What a removal would destroy, without destroying it.
 *
 * Computed by performing the removal against a copy and measuring the
 * difference, so the plan cannot drift from what actually happens — a
 * confirmation that overstates or understates the damage is worse than none.
 */
export function planRemoval(
  state: AccountsState,
  lots: readonly Lot[],
  target: RemovalTarget,
): RemovalPlan | null {
  return compute(state, lots, target)?.plan ?? null
}

/** Perform a removal. Returns the state unchanged when the target is unknown. */
export function applyRemoval(
  state: AccountsState,
  lots: readonly Lot[],
  target: RemovalTarget,
): { accounts: AccountsState; lots: Lot[]; removed: RemovalPlan | null } {
  const result = compute(state, lots, target)
  if (!result) return { accounts: state, lots: [...lots], removed: null }
  return { accounts: result.accounts, lots: result.lots, removed: result.plan }
}

/**
 * The single rule the three targets share.
 *
 * Only snapshots differ by target: removing an import drops one, removing an
 * institution drops all of its, and removing an account *rewrites* every
 * snapshot it appears in rather than discarding the other accounts alongside
 * it. Everything after that follows from what survives — an account is kept
 * while a surviving snapshot still describes it, and a lot is kept while its
 * account is. Deriving both rather than listing them separately is what stops a
 * snapshot removal quietly taking accounts a later import still covers.
 */
function compute(
  state: AccountsState,
  lots: readonly Lot[],
  target: RemovalTarget,
): { accounts: AccountsState; lots: Lot[]; plan: RemovalPlan } | null {
  const label = labelFor(state, target)
  if (label === null) return null

  const snapshots = state.snapshots
    .filter((s) => !dropsSnapshot(s, target))
    .map((s) => (target.kind === 'account' ? withoutAccount(s, target.id) : s))
    // A snapshot whose every account has been removed describes nothing.
    .filter((s) => s.accounts.length > 0)

  const surviving = new Set(snapshots.flatMap((s) => s.accounts.map((a) => a.id)))
  const accounts = state.accounts.filter((a) => surviving.has(a.id))
  const gone = new Set(state.accounts.filter((a) => !surviving.has(a.id)).map((a) => a.id))

  const live = new Set(snapshots.map((s) => s.institution.id))
  for (const account of accounts) live.add(account.institutionId)
  const institutions = state.institutions.filter((i) => live.has(i.id))

  // Lots follow their account. A lot with no `accountId` was entered by hand
  // and is never touched by an account removal.
  const remainingLots = lots.filter((l) => l.accountId === undefined || !gone.has(l.accountId))

  // Holdings counted against the *current* picture — the newest import of each
  // institution, which is what the owner is looking at — so removing an old
  // import that changes nothing on screen does not claim to remove holdings.
  const holdings = currentHoldings(state).filter((h) => gone.has(h.accountId)).length

  return {
    accounts: { institutions, accounts, snapshots },
    lots: remainingLots,
    plan: {
      target,
      label,
      accounts: gone.size,
      holdings,
      snapshots: state.snapshots.length - snapshots.length,
      lots: lots.length - remainingLots.length,
      summary: summarise(
        label,
        gone.size,
        holdings,
        state.snapshots.length - snapshots.length,
        lots.length - remainingLots.length,
      ),
    },
  }
}

function dropsSnapshot(snapshot: AccountSnapshot, target: RemovalTarget): boolean {
  if (target.kind === 'snapshot') return snapshot.id === target.id
  if (target.kind === 'institution') return snapshot.institution.id === target.id
  return false
}

function withoutAccount(snapshot: AccountSnapshot, accountId: string): AccountSnapshot {
  if (!snapshot.accounts.some((a) => a.id === accountId)) return snapshot
  return {
    ...snapshot,
    accounts: snapshot.accounts.filter((a) => a.id !== accountId),
    balances: snapshot.balances.filter((b) => b.accountId !== accountId),
    holdings: snapshot.holdings.filter((h) => h.accountId !== accountId),
  }
}

function summarise(
  label: string,
  accounts: number,
  holdings: number,
  snapshots: number,
  lots: number,
): string {
  const parts = [
    accounts > 0 ? plural(accounts, 'account', 'accounts') : null,
    holdings > 0 ? plural(holdings, 'holding', 'holdings') : null,
    snapshots > 0 ? plural(snapshots, 'import', 'imports') : null,
    lots > 0 ? plural(lots, 'imported lot', 'imported lots') : null,
  ].filter((p): p is string => p !== null)

  const what = parts.length > 0 ? `: ${parts.join(', ')}` : ''
  return (
    `Remove ${label}${what}. ` +
    'Watchlists, research notes and hand-entered positions are unaffected. ' +
    'This cannot be undone; the data would have to be imported again.'
  )
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

/** What to call the thing being removed. Masked; never an account number. */
function labelFor(state: AccountsState, target: RemovalTarget): string | null {
  if (target.kind === 'snapshot') {
    const snapshot = state.snapshots.find((s) => s.id === target.id)
    if (!snapshot) return null
    const when = snapshot.observedAt?.slice(0, 10) ?? snapshot.importedAt.slice(0, 10)
    return `the ${snapshot.institution.name} import of ${when}`
  }

  if (target.kind === 'account') {
    const account = state.accounts.find((a) => a.id === target.id)
    return account ? `${account.name} (${account.maskedNumber})` : null
  }

  const institution = state.institutions.find((i) => i.id === target.id)
  const hasData =
    institution !== undefined ||
    state.accounts.some((a) => a.institutionId === target.id) ||
    state.snapshots.some((s) => s.institution.id === target.id)
  if (!hasData) return null
  return `everything imported from ${institution?.name ?? target.id}`
}

// -----------------------------------------------------------------------------

/**
 * Holdings from the newest import of each institution.
 *
 * The current picture, as opposed to the history. Snapshots are stored
 * newest-first, so the first one seen for an institution is the current one.
 */
export function currentHoldings(state: AccountsState): AccountSnapshot['holdings'][number][] {
  const seen = new Set<string>()
  const out: AccountSnapshot['holdings'][number][] = []
  for (const snapshot of state.snapshots) {
    if (seen.has(snapshot.institution.id)) continue
    seen.add(snapshot.institution.id)
    out.push(...snapshot.holdings)
  }
  return out
}

// -----------------------------------------------------------------------------

/** Keep an owner's deliberate type and tax treatment through a re-import. */
function withManualMetadata(
  incoming: InvestmentAccount,
  existing: readonly InvestmentAccount[],
): InvestmentAccount {
  const prior = existing.find((a) => a.id === incoming.id)
  if (!prior || prior.metadataSource !== 'manual') return incoming
  return {
    ...incoming,
    type: prior.type,
    taxTreatment: prior.taxTreatment,
    metadataSource: 'manual',
  }
}

function upsert<T>(list: readonly T[], item: T, match: (candidate: T) => boolean): T[] {
  const index = list.findIndex(match)
  if (index < 0) return [...list, item]
  const next = [...list]
  next[index] = item
  return next
}

const byImportedAtDesc = (snapshots: AccountSnapshot[]): AccountSnapshot[] =>
  [...snapshots].sort((a, b) => b.importedAt.localeCompare(a.importedAt))
