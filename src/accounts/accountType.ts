/**
 * What kind of account this is, from what the institution called it.
 *
 * Its own module rather than a corner of the file-import adapter, because the
 * inference is not about files. An authorised API would hand over the same
 * registration string and need the same answer — and, more immediately, the
 * store needs it in order to undo a manual correction. Importing it from
 * `importSource.ts` would pull the CSV parser and every format profile along
 * with it, into every bundle that touches the store, including the published
 * preview that must not contain them.
 */

import type { AccountType, TaxTreatment } from './types.ts'

/**
 * Registrations, most specific first.
 *
 * "Roth IRA" contains "IRA", and matching the looser pattern first would
 * tax-treat a Roth as deferred — an error with real consequences that nothing
 * downstream could detect.
 */
const ACCOUNT_PATTERNS: ReadonlyArray<{
  pattern: RegExp
  type: AccountType
  tax: TaxTreatment
}> = [
  { pattern: /\broth\s*401\s*\(?k\)?/i, type: '401k', tax: 'tax_free' },
  { pattern: /\broth\b/i, type: 'roth_ira', tax: 'tax_free' },
  { pattern: /\brollover\b/i, type: 'rollover_ira', tax: 'tax_deferred' },
  { pattern: /\bsep[-\s]?ira\b/i, type: 'sep_ira', tax: 'tax_deferred' },
  { pattern: /\bsimple[-\s]?ira\b/i, type: 'simple_ira', tax: 'tax_deferred' },
  { pattern: /\b401\s*\(?k\)?/i, type: '401k', tax: 'tax_deferred' },
  { pattern: /\b403\s*\(?b\)?/i, type: '403b', tax: 'tax_deferred' },
  { pattern: /\bhsa\b|health savings/i, type: 'hsa', tax: 'tax_advantaged' },
  { pattern: /\btraditional\b.*\bira\b|\bira\b/i, type: 'ira', tax: 'tax_deferred' },
  { pattern: /cash management|\bcma\b/i, type: 'cash_management', tax: 'taxable' },
  { pattern: /\btrust\b/i, type: 'trust', tax: 'unknown' },
  { pattern: /\bcustodial\b|\butma\b|\bugma\b/i, type: 'custodial', tax: 'unknown' },
  { pattern: /individual|joint|brokerage|\btod\b/i, type: 'brokerage', tax: 'taxable' },
]

/**
 * Infer the account type from whatever the institution called it.
 *
 * Anything unrecognised is `unknown`, which is honest and common. A registration
 * label says how an account is titled, not how it is taxed — and the owner can
 * correct it, which is the only reason a wrong guess here would not be
 * permanent.
 */
export function inferAccountType(name: string | undefined): {
  type: AccountType
  taxTreatment: TaxTreatment
} {
  if (!name) return { type: 'unknown', taxTreatment: 'unknown' }
  for (const { pattern, type, tax } of ACCOUNT_PATTERNS) {
    if (pattern.test(name)) return { type, taxTreatment: tax }
  }
  return { type: 'unknown', taxTreatment: 'unknown' }
}
