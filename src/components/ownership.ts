/**
 * Where a holding came from — as opposed to where its price came from.
 *
 * A deliberate sibling of `provenance.ts` rather than an extension of it. The
 * market-data chip renders a `DataQuality`: `LIVE · IEX`, `EOD · NAV`. Those
 * words describe how fresh a *price* is and say nothing whatever about whether
 * a share count is current, so an ownership fact cannot borrow them — and a
 * holding that read `LIVE` because its quote did would be claiming something
 * nobody has checked.
 *
 * So ownership gets its own vocabulary, its own chip, and its own place on the
 * row, and the two always appear together: `FIDELITY · IMPORTED` beside
 * `LIVE · IEX` says exactly what is known and how recently.
 */

import { h } from '../core/dom.ts'
import { fmtDate } from '../core/format.ts'
import type { HoldingProvenance } from '../accounts/types.ts'

/** The short label: `FIDELITY · IMPORTED`, `MOCK · SYNTHETIC`. */
export function ownershipLabel(provenance: HoldingProvenance): string {
  const institution = provenance.institution.toUpperCase()
  if (provenance.source.isSynthetic) return `${institution} · SYNTHETIC`
  switch (provenance.source.kind) {
    case 'manual_import':
      return `${institution} · IMPORTED`
    case 'authorised_api':
      return `${institution} · CONNECTED`
    default:
      return institution
  }
}

/** The sentence behind the label, for a tooltip or a panel footer. */
export function ownershipDetail(provenance: HoldingProvenance): string {
  const observed = provenance.asOf
    ? `as the institution reported it on ${fmtDate(provenance.asOf)}`
    : 'as at the time of the export'
  const imported = `imported ${fmtDate(provenance.importedAt)}`

  if (provenance.source.isSynthetic) {
    return 'Synthetic demonstration data. Not a real account and not a real connection.'
  }
  if (provenance.source.kind === 'manual_import') {
    return `Ownership ${observed}, from a file you exported and ${imported}. It does not update on its own: re-import to refresh it. This is not a live connection to ${provenance.institution}.`
  }
  return `Ownership ${observed}, ${imported}.`
}

/**
 * The ownership chip.
 *
 * Visually quieter than the price chip on purpose. Ownership changes when you
 * trade; a price changes every second, and the louder element should be the one
 * that moves.
 */
export function ownershipChip(
  provenance: HoldingProvenance,
  options: { compact?: boolean } = {},
): HTMLElement {
  return h('span', {
    class: `own-chip own-${provenance.source.kind}${provenance.source.isSynthetic ? ' is-synthetic' : ''}${options.compact ? ' is-compact' : ''}`,
    attr: { title: ownershipDetail(provenance) },
    text: ownershipLabel(provenance),
  })
}

/**
 * How stale an import is, in words, when it is worth saying.
 *
 * Returns null for a same-day import: saying "as of today" beside every row is
 * noise, and noise is how a genuinely stale import gets ignored.
 */
export function importAge(provenance: HoldingProvenance, now = new Date()): string | null {
  const stamp = provenance.asOf ?? provenance.importedAt
  const observed = new Date(stamp.length === 10 ? `${stamp}T00:00:00Z` : stamp)
  if (Number.isNaN(observed.getTime())) return null

  const days = Math.floor((now.getTime() - observed.getTime()) / 86_400_000)
  if (days < 1) return null
  if (days === 1) return 'Holdings as of yesterday'
  if (days < 7) return `Holdings as of ${days} days ago`
  if (days < 45) return `Holdings as of ${Math.round(days / 7)} weeks ago`
  return `Holdings as of ${fmtDate(stamp)} — re-import to refresh`
}
