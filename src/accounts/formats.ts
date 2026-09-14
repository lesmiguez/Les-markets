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
 * The profile below is **confirmed**: its column list is the header of a real
 * Fidelity Positions export, supplied by the account owner. It was provisional
 * until then, and the difference is recorded in the data rather than only in
 * prose, because "we think this is the format" and "we have seen the format"
 * are different claims and only one of them should let an import proceed
 * quietly.
 *
 * Confirmation is not permanence. Fidelity can rename a column in any release,
 * so the profile also carries that exact header as a `signature`, and a file
 * whose columns differ from it is reported as a variance even when it still
 * matches — see `FieldMap.variance`. Silence is only correct when nothing has
 * changed.
 */

import type { CsvTable } from './csv.ts'

/** A field the normaliser needs, and the header spellings that supply it. */
export interface FieldSpec {
  /** What the normaliser calls it. */
  field: string
  /** Header spellings, normalised. First unclaimed match in file order wins. */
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
  /**
   * How confident we are that this matches the real-world file.
   *
   * `confirmed` means a real export's header was read. `provisional` means the
   * column list was assembled from documentation and has never been checked
   * against a file.
   */
  confidence: 'confirmed' | 'provisional'
  /**
   * The exact header of the export this profile was confirmed against.
   *
   * Normalised, in file order. Present only for a confirmed profile — there is
   * nothing to compare a provisional one against. Any difference between this
   * and a file's headers is surfaced rather than assumed compatible.
   */
  signature?: readonly string[]
  fields: readonly FieldSpec[]
  /** Row-level markers that mean "this is not a holding". */
  skipRowWhen?: (get: (field: string) => string | undefined) => string | null
}

/**
 * Reduce a header cell to its comparable form.
 *
 * Tolerant of exactly the things that carry no meaning — case, surrounding and
 * repeated whitespace, and the curly apostrophe some exporters substitute for
 * the straight one in `Today's`. Intolerant of everything else: a renamed
 * column is a different column.
 */
export function normaliseHeader(raw: string): string {
  return raw.replace(/[‘’ʼ]/g, "'").trim().replace(/\s+/g, ' ').toLowerCase()
}

// -----------------------------------------------------------------------------
// Fidelity — Portfolio Positions export
// -----------------------------------------------------------------------------

/**
 * The confirmed header of a Fidelity Positions export, in file order.
 *
 * Read from a real export. Two file-level variants exist — one covering every
 * account and one covering a single account — and they carry this same header,
 * which is why there is one profile rather than two. Account grouping comes
 * from the account columns, never from the filename.
 */
export const FIDELITY_POSITIONS_HEADER: readonly string[] = [
  'Account number',
  'Account name',
  'Symbol',
  'Description',
  'Quantity',
  'Last price',
  'Last price change',
  'Current value',
  "Today's gain/loss dollar",
  "Today's gain/loss percent",
  'Total gain/loss dollar',
  'Total gain/loss percent',
  'Percent of account',
  'Cost basis total',
  'Average cost basis',
  'Type',
]

/**
 * Fidelity's positions export.
 *
 * Downloaded from Positions → Download. One row per holding per account, with
 * the account repeated down the rows rather than grouped.
 *
 * Columns marked required are the ones without which the file cannot be
 * imported meaningfully: which account, which security, how much, and what the
 * institution says it is worth. A missing *value* in a required column is a
 * row-level problem reported as one; a missing *column* means this is not the
 * format.
 */
export const FIDELITY_POSITIONS: FormatProfile = {
  id: 'fidelity-positions-csv',
  label: 'Fidelity — Portfolio Positions (CSV)',
  institutionId: 'fidelity',
  institutionName: 'Fidelity',
  confidence: 'confirmed',
  signature: FIDELITY_POSITIONS_HEADER.map(normaliseHeader),
  fields: [
    {
      field: 'accountNumber',
      aliases: ['account number', 'account #', 'acct', 'account id'],
      required: true,
      description:
        'Which account the row belongs to. Masked at the parse boundary; the full value is never stored, logged or displayed.',
    },
    {
      field: 'accountName',
      aliases: ['account name', 'account nickname', 'registration'],
      required: false,
      description:
        "The institution's own name for the account, and the only evidence used to infer its type and tax treatment.",
    },
    {
      field: 'symbol',
      aliases: ['symbol', 'ticker', 'security symbol'],
      required: true,
      description:
        'The ticker. Fidelity footnote asterisks are stripped before use — see the symbol-normalisation rule.',
    },
    {
      field: 'description',
      aliases: ['description', 'security description', 'security name'],
      required: true,
      description:
        'Display name, and supporting evidence for classification. Never used to identify the security or to authorise pricing.',
    },
    {
      field: 'quantity',
      aliases: ['quantity', 'shares', 'qty', 'share quantity'],
      required: true,
      description:
        'Units held. Legitimately blank on a core money-market position; blank means unknown, never zero.',
    },
    {
      field: 'lastPrice',
      aliases: ['last price', 'price'],
      required: false,
      description:
        "The institution's own price per unit. Retained for reconciliation, never used as the mark.",
    },
    {
      field: 'lastPriceChange',
      aliases: ['last price change'],
      required: false,
      description:
        "The institution's own price change for the session it observed. As-of the export, not a live figure.",
    },
    {
      field: 'currentValue',
      aliases: ['current value', 'market value', 'total value'],
      required: true,
      description:
        "The institution's own market value for the position. Reconciliation only, except where no independent value can be computed.",
    },
    {
      field: 'dayGain',
      aliases: ["today's gain/loss dollar", "today's gain/loss $"],
      required: false,
      description:
        "Gain or loss for the institution's observed session, in dollars. A snapshot metric: it does not stay current.",
    },
    {
      field: 'dayGainPct',
      aliases: ["today's gain/loss percent", "today's gain/loss %"],
      required: false,
      description: 'The same figure in percentage points, as the institution computed it.',
    },
    {
      field: 'totalGain',
      aliases: ['total gain/loss dollar', 'total gain/loss $'],
      required: false,
      description:
        'Unrealised gain or loss on the position, in dollars, as of the export observation.',
    },
    {
      field: 'totalGainPct',
      aliases: ['total gain/loss percent', 'total gain/loss %'],
      required: false,
      description: 'The same figure in percentage points, as the institution computed it.',
    },
    {
      field: 'accountWeight',
      aliases: ['percent of account', 'percent of portfolio', '% of account'],
      required: false,
      description:
        "The institution's weight for this position within its account. A snapshot weight; it stops being true as prices move.",
    },
    {
      field: 'costBasis',
      aliases: ['cost basis total', 'cost basis', 'total cost basis'],
      required: false,
      description:
        'Position-level cost basis. Not tax-lot detail, and never treated as any — see the cost-basis rule.',
    },
    {
      field: 'costBasisPerShare',
      aliases: ['average cost basis', 'cost basis per share', 'average cost'],
      required: false,
      description:
        'Average cost per unit as the institution computed it. An average across lots, not an acquisition price.',
    },
    {
      field: 'type',
      aliases: ['type', 'security type'],
      required: false,
      description:
        "The institution's own classification label. A hint that ranks below every identifier and below the instrument registry; it never decides a class by itself.",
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

/**
 * How a file's columns differ from the profile's confirmed header.
 *
 * Empty when they match exactly. A non-empty variance does not stop an import
 * whose semantically required columns are all present, but it is carried
 * through to the preview so the owner sees that the export has changed shape
 * rather than the application quietly assuming compatibility.
 */
export interface FormatVariance {
  /** Confirmed columns the file did not have. */
  missing: readonly string[]
  /** Columns the file had that the confirmed header does not. */
  unexpected: readonly string[]
}

export interface FieldMap {
  profile: FormatProfile
  /** Field name → header exactly as it appeared in the file. */
  columns: ReadonlyMap<string, string>
  /** Optional fields the file did not carry. Not a problem, but worth saying. */
  missingOptional: readonly string[]
  /** Differences from the confirmed header, where the profile has one. */
  variance: FormatVariance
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
  const lowered = headers.map(normaliseHeader)
  const columns = new Map<string, string>()
  const missingRequired: string[] = []
  const missingOptional: string[] = []
  // One column cannot supply two fields. Without this, a file carrying both
  // `Cost basis total` and `Cost basis` could bind the same header twice and
  // one field would silently read another's numbers.
  const claimed = new Set<number>()

  for (const spec of profile.fields) {
    const index = lowered.findIndex((header, i) => !claimed.has(i) && spec.aliases.includes(header))
    if (index >= 0) {
      claimed.add(index)
      columns.set(spec.field, headers[index] as string)
    } else if (spec.required) {
      missingRequired.push(spec.field)
    } else {
      missingOptional.push(spec.field)
    }
  }

  return { columns, missingRequired, missingOptional }
}

/** Compare a file's headers against a confirmed profile signature. */
export function varianceFrom(headers: readonly string[], profile: FormatProfile): FormatVariance {
  if (!profile.signature) return { missing: [], unexpected: [] }

  const found = new Set(headers.map(normaliseHeader).filter((h) => h.length > 0))
  const expected = new Set(profile.signature)

  return {
    missing: profile.signature.filter((h) => !found.has(h)),
    unexpected: [...found].filter((h) => !expected.has(h)),
  }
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
      return {
        matched: true,
        map: {
          profile,
          columns,
          missingOptional,
          variance: varianceFrom(table.headers, profile),
        },
      }
    }
    attempts.push({ profile: profile.id, missingRequired })
  }

  return { matched: false, failure: refusal(table, profiles, attempts) }
}

/**
 * Why a file was refused, in terms someone can act on.
 *
 * When the file plainly *is* the institution's export but its columns have
 * moved, "unrecognised file" would send the reader looking for the wrong
 * problem. So a file carrying most of a confirmed profile's columns is named as
 * an unsupported *variant* of that profile, with the differences spelled out —
 * headers only, never a cell, because a cell is someone's position.
 */
function refusal(
  table: CsvTable,
  profiles: readonly FormatProfile[],
  attempts: ReadonlyArray<{ profile: string; missingRequired: readonly string[] }>,
): DetectionFailure {
  const headers = table.headers.filter((h) => h.trim().length > 0)
  const closest = profiles.find((profile) => {
    if (!profile.signature) return false
    const variance = varianceFrom(table.headers, profile)
    return variance.missing.length < profile.signature.length / 2
  })

  if (closest) {
    const variance = varianceFrom(table.headers, closest)
    const missing = variance.missing.length > 0 ? ` Missing: ${variance.missing.join(', ')}.` : ''
    const extra =
      variance.unexpected.length > 0 ? ` Unexpected: ${variance.unexpected.join(', ')}.` : ''
    return {
      headers: table.headers,
      attempts,
      message:
        `Unsupported ${closest.label} format. This looks like a ${closest.institutionName} export, ` +
        `but its columns differ from the one LES Markets has confirmed.${missing}${extra} ` +
        'Nothing was imported. See docs/ACCOUNT_IMPORTS.md.',
    }
  }

  return {
    headers: table.headers,
    attempts,
    message:
      'This file does not match any export format LES Markets recognises. ' +
      `It has ${table.headers.length} columns: ${headers.join(', ')}. ` +
      'If this is a genuine positions export, the column names need adding to the format profile — ' +
      'see docs/ACCOUNT_IMPORTS.md.',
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
