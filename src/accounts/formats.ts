/**
 * Recognising an export format.
 *
 * This is the file that decides whether LES Markets understands a file at all,
 * and it is deliberately the most suspicious code in the account layer.
 *
 * **The rule it exists to enforce: never guess a column.** A positions import
 * that maps the wrong column to "quantity" does not fail — it produces a
 * portfolio that is confidently, silently wrong, and the owner has no way to
 * see it. So a profile declares the columns it needs by name and by accepted
 * alias, detection requires every mandatory field to be present, and a file
 * that does not match is **refused with the headers it actually had** rather
 * than parsed on a best-effort basis.
 *
 * ## On the Fidelity profile specifically
 *
 * The profile below is **provisional**. It was assembled from public
 * documentation and third-party tooling, not from a real Fidelity export — the
 * environment this was written in has no access to fidelity.com, and inventing
 * a column layout is exactly the failure this module is built to prevent.
 *
 * The aliases are therefore generous where sources agreed on meaning but not on
 * wording, and the detector reports what it saw whenever it cannot match. The
 * first real export will either confirm the profile or extend it by adding
 * aliases — a data change, not a rewrite. `docs/ACCOUNT_IMPORTS.md` says what
 * to send.
 */

import type { CsvTable } from './csv.ts'

/** A field the normaliser needs, and the header spellings that supply it. */
export interface FieldSpec {
  /** What the normaliser calls it. */
  field: string
  /** Header spellings, lowercased. First match in file order wins. */
  aliases: readonly string[]
  /** A file without this column is not this format. */
  required: boolean
  /** What this field means, for the documentation and for error messages. */
  description: string
}

export interface FormatProfile {
  id: string
  label: string
  institutionId: string
  institutionName: string
  /** How confident we are that this matches the real-world file. */
  confidence: 'confirmed' | 'provisional'
  fields: readonly FieldSpec[]
  /** Row-level markers that mean "this is not a holding". */
  skipRowWhen?: (get: (field: string) => string | undefined) => string | null
}

// -----------------------------------------------------------------------------
// Fidelity — Portfolio Positions export
// -----------------------------------------------------------------------------

/**
 * Fidelity's positions export.
 *
 * Downloaded from Positions → Download, typically named
 * `Portfolio_Positions_<Mon>-<DD>-<YYYY>.csv`. One row per holding per account,
 * with the account repeated down the rows rather than grouped.
 *
 * Columns marked required are the ones without which the file cannot be
 * imported meaningfully: which account, which security, how much. Everything
 * else improves the import when present and is absent without complaint.
 */
export const FIDELITY_POSITIONS: FormatProfile = {
  id: 'fidelity-positions-csv',
  label: 'Fidelity — Portfolio Positions (CSV)',
  institutionId: 'fidelity',
  institutionName: 'Fidelity',
  confidence: 'provisional',
  fields: [
    {
      field: 'accountNumber',
      aliases: ['account number', 'account', 'account #', 'acct', 'account id'],
      required: true,
      description: 'Which account the row belongs to. Masked immediately; never stored in full.',
    },
    {
      field: 'accountName',
      aliases: ['account name', 'account nickname', 'registration'],
      required: false,
      description: "The institution's own name for the account.",
    },
    {
      field: 'symbol',
      aliases: ['symbol', 'ticker', 'security symbol'],
      required: true,
      description: 'The ticker. Footnote asterisks are stripped.',
    },
    {
      field: 'description',
      aliases: ['description', 'security description', 'security name', 'name'],
      required: false,
      description: 'Display name. Never used to identify the security.',
    },
    {
      field: 'quantity',
      aliases: ['quantity', 'shares', 'qty', 'share quantity'],
      required: true,
      description: 'Share or unit count. A row without one cannot become a holding.',
    },
    {
      field: 'lastPrice',
      aliases: ['last price', 'price', 'last price change'],
      required: false,
      description:
        "The institution's own price. Retained for reconciliation, never used as the mark.",
    },
    {
      field: 'currentValue',
      aliases: ['current value', 'market value', 'value', 'total value'],
      required: false,
      description: "The institution's own market value. Retained for reconciliation only.",
    },
    {
      field: 'costBasis',
      aliases: ['cost basis total', 'cost basis', 'total cost basis', 'cost'],
      required: false,
      description: 'Position-level cost basis, where supplied.',
    },
    {
      field: 'costBasisPerShare',
      aliases: ['average cost basis', 'cost basis per share', 'average cost'],
      required: false,
      description: 'Average cost per share, where supplied.',
    },
    {
      field: 'type',
      aliases: ['type', 'security type', 'account type'],
      required: false,
      description: "The institution's own type label, used as a hint only.",
    },
  ],
  /**
   * Rows that are not holdings.
   *
   * A positions export carries subtotal and pending-activity rows that look
   * structurally identical to holdings. Importing them would double-count the
   * account or create a position in a security that does not exist.
   */
  skipRowWhen: (get) => {
    const symbol = (get('symbol') ?? '').trim().toUpperCase()
    const description = (get('description') ?? '').trim().toUpperCase()
    if (symbol.startsWith('PENDING') || description.startsWith('PENDING ACTIVITY')) {
      return 'Pending activity, not a holding.'
    }
    if (/^(TOTAL|SUBTOTAL|ACCOUNT TOTAL|GRAND TOTAL)\b/.test(description)) {
      return 'Subtotal row, not a holding.'
    }
    return null
  },
}

export const PROFILES: readonly FormatProfile[] = [FIDELITY_POSITIONS]

// -----------------------------------------------------------------------------
// Detection
// -----------------------------------------------------------------------------

export interface FieldMap {
  profile: FormatProfile
  /** Field name → header exactly as it appeared in the file. */
  columns: ReadonlyMap<string, string>
  /** Optional fields the file did not carry. Not a problem, but worth saying. */
  missingOptional: readonly string[]
}

export interface DetectionFailure {
  /** Every header the file actually had, so a reader can see the mismatch. */
  headers: readonly string[]
  /** Required fields no header satisfied, per profile tried. */
  attempts: ReadonlyArray<{ profile: string; missingRequired: readonly string[] }>
  message: string
}

export type DetectionResult =
  | { matched: true; map: FieldMap }
  | { matched: false; failure: DetectionFailure }

function matchProfile(
  headers: readonly string[],
  profile: FormatProfile,
): {
  columns: Map<string, string>
  missingRequired: string[]
  missingOptional: string[]
} {
  const lowered = headers.map((h) => h.trim().toLowerCase())
  const columns = new Map<string, string>()
  const missingRequired: string[] = []
  const missingOptional: string[] = []

  for (const spec of profile.fields) {
    const index = lowered.findIndex((header) => spec.aliases.includes(header))
    if (index >= 0) {
      columns.set(spec.field, headers[index] as string)
    } else if (spec.required) {
      missingRequired.push(spec.field)
    } else {
      missingOptional.push(spec.field)
    }
  }

  return { columns, missingRequired, missingOptional }
}

/**
 * Work out which format a table is, if any.
 *
 * A profile matches only when every required field is satisfied. There is no
 * partial match and no "closest" profile: a file missing the quantity column is
 * not a positions export with a small problem, it is a different file, and
 * importing it would produce holdings with no share counts.
 */
export function detectFormat(
  table: CsvTable,
  profiles: readonly FormatProfile[] = PROFILES,
): DetectionResult {
  const attempts: Array<{ profile: string; missingRequired: readonly string[] }> = []

  for (const profile of profiles) {
    const { columns, missingRequired, missingOptional } = matchProfile(table.headers, profile)
    if (missingRequired.length === 0) {
      return { matched: true, map: { profile, columns, missingOptional } }
    }
    attempts.push({ profile: profile.id, missingRequired })
  }

  return {
    matched: false,
    failure: {
      headers: table.headers,
      attempts,
      message:
        'This file does not match any export format LES Markets recognises. ' +
        `It has ${table.headers.length} columns: ${table.headers.filter((h) => h.length > 0).join(', ')}. ` +
        'If this is a genuine positions export, the column names need adding to the format profile — ' +
        'see docs/ACCOUNT_IMPORTS.md.',
    },
  }
}

/** Read a field from a row through the detected column mapping. */
export function reader(
  map: FieldMap,
  row: { get(header: string): string | undefined },
): (field: string) => string | undefined {
  return (field: string) => {
    const header = map.columns.get(field)
    return header === undefined ? undefined : row.get(header)
  }
}
