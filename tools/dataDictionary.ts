/**
 * Renders `docs/DATA_DICTIONARY.md` from the code that actually issues the
 * requests.
 *
 * A hand-written data dictionary is a document that was true once. This one is
 * generated from the series registry and the Treasury adapter, and a test
 * asserts the checked-in file matches what this renders — so a series cannot be
 * added, retired or re-transformed without the documentation moving with it.
 *
 * Run `npm run docs` to regenerate.
 */

import { SPREAD_DEFINITIONS } from '../src/providers/live/treasury.ts'
import {
  FRED_CURVE_SERIES,
  describeTransform,
  fredSeriesFor,
  fredSeriesUrl,
  isCalculated,
  type FredSeriesEntry,
} from '../src/providers/live/fredRegistry.ts'
import { TENOR_YEARS, TREASURY_TENORS, type MacroCategory } from '../src/domain/types.ts'

const CATEGORY_TITLES: Record<MacroCategory, string> = {
  rates: 'Rates',
  inflation: 'Inflation',
  growth: 'Growth',
  labor: 'Labor',
  commodities: 'Commodities',
  fx: 'FX',
  liquidity: 'Liquidity and financial conditions',
}

const CATEGORY_ORDER: readonly MacroCategory[] = [
  'rates',
  'inflation',
  'growth',
  'labor',
  'commodities',
  'fx',
  'liquidity',
]

/** Markdown tables break on unescaped pipes; nothing here should contain one. */
const cell = (text: string): string => text.replaceAll('|', '\\|')

const classification = (entry: FredSeriesEntry): string =>
  isCalculated(entry) ? '**Calculation**' : 'Reported'

function categorySection(category: MacroCategory): string {
  const entries = fredSeriesFor(category)
  if (entries.length === 0) return ''

  const rows = entries
    .map((e) =>
      [
        '',
        cell(e.shortName),
        `\`${e.seriesId}\``,
        cell(e.frequency),
        cell(e.displayUnits),
        classification(e),
        '',
      ].join(' | '),
    )
    .map((row) => row.trim())
    .join('\n')

  const detail = entries
    .map((e) =>
      [
        `#### ${e.shortName} — \`${e.seriesId}\``,
        '',
        `*${e.name}*`,
        '',
        e.description,
        '',
        `- **Publisher** — ${e.sourceAgency}`,
        `- **Observation frequency** — ${e.frequency}`,
        `- **Expected release** — ${e.updateCadence}`,
        `- **Seasonal adjustment** — ${e.seasonalAdjustment}`,
        `- **Published in** — ${e.sourceUnits}`,
        `- **Displayed as** — ${e.displayUnits}`,
        `- **Transformation** — ${describeTransform(e)}`,
        `- **Classification** — ${isCalculated(e) ? 'calculated by LES | Markets from the reported observations' : 'reported, served as the source publishes it'}`,
        `- **Revisions** — ${e.revisionRisk}`,
        `- **Reference** — <${fredSeriesUrl(e)}>`,
        '',
        `**Why it is here.** ${e.rationale}`,
      ].join('\n'),
    )
    .join('\n\n')

  return [
    `### ${CATEGORY_TITLES[category]}`,
    '',
    '| Series | FRED ID | Frequency | Displayed as | Classification |',
    '| --- | --- | --- | --- | --- |',
    rows,
    '',
    detail,
  ].join('\n')
}

export function renderDataDictionary(): string {
  const tenorRows = TREASURY_TENORS.map(
    (tenor) => `| ${tenor} | ${Number(TENOR_YEARS[tenor].toFixed(4))} |`,
  ).join('\n')

  const spreadRows = SPREAD_DEFINITIONS.map(
    (s) => `| ${cell(s.label)} | \`${s.key}\` | ${s.long} − ${s.short} | ${cell(s.description)} |`,
  ).join('\n')

  const fallbackTenors = Object.entries(FRED_CURVE_SERIES)
    .map(([tenor, id]) => `\`${id}\` (${tenor})`)
    .join(', ')

  const missingFromFred = TREASURY_TENORS.filter((t) => !(t in FRED_CURVE_SERIES)).join(', ')

  const total = CATEGORY_ORDER.reduce((sum, c) => sum + fredSeriesFor(c).length, 0)

  return `# Data dictionary

Every live public series LES | Markets uses, what it is, who publishes it, and
what — if anything — this application does to it before you see it.

> **Generated file.** \`npm run docs\` renders this from
> \`src/providers/live/fredRegistry.ts\` and \`src/providers/live/treasury.ts\`.
> A test fails if the two disagree, so a series cannot enter the product
> undocumented. Edit the registry, not this file.

---

## How to read an entry

Two different questions get two different answers, and this document keeps them
apart deliberately.

**Where did the number come from?** Every entry names the publishing agency, the
official identifier, and a link to the source. Nothing in this document is
sourced from a scraper or a third-party mirror.

**Was it reported, or did we compute it?** A series marked *Reported* is served
as the source publishes it — a unit conversion (millions to trillions) is still
reported, because it is the same fact in different units. A series marked
*Calculation* is arithmetic this application performs on reported observations:
a year-over-year rate, a month-over-month change, a spread. Calculations carry
their formula and their inputs' provenance through to the interface, and are
never attributed to the publishing agency.

The same vocabulary appears on screen:

| Label | Meaning |
| --- | --- |
| \`LIVE\` | Retrieved from the source, current |
| \`DELAYED\` | Real, but on a published delay |
| \`EOD\` | An end-of-day or as-of-date observation |
| \`CALCULATED\` | Derived by LES \\| Markets from reported observations |
| \`ESTIMATED\` | Modelled, not observed |
| \`DEMO\` | Synthetic. Never shown as anything else |

And at the provider level: \`live\`, \`stale\` (the last real observation, kept
after a failure), \`degraded\` (falling back to demo, labelled), \`demo\`
(pinned by configuration), \`unconfigured\` (credentials missing).

---

## 1. U.S. Department of the Treasury — daily par yield curve

| | |
| --- | --- |
| **Source** | Daily Treasury Par Yield Curve Rates |
| **Reference** | <https://home.treasury.gov/policy-issues/financing-the-government/interest-rate-statistics> |
| **Credential** | None. Public domain |
| **Cadence** | Each business day, published by approximately 18:00 ET |
| **Classification** | Reported |

The Treasury publishes the par curve itself, which makes it the primary source;
FRED redistributes the same numbers a step removed.

### Tenors

The full official column set. A point is emitted **only** where the source
carries a value for that date — Treasury added the 4-month column in 2022 and
the 1.5-month in 2024, and does not publish every column on every date. Missing
tenors are absent, never interpolated from their neighbours.

| Tenor | Maturity in years |
| --- | --- |
${tenorRows}

### Comparison dates

"Prior trading day", "one month ago" and "one year ago" resolve to the most
recent **actual observation** on or before the target date, and the resolved
curve carries that observation's real date. A weekend or a holiday therefore
returns the preceding business day's curve, labelled with the date it truly is.
Where no observation is old enough, the comparison is omitted rather than
approximated.

### Spreads — calculations

Treasury reports yields. It does not report spreads. Each of these is computed
by LES | Markets from two reported par yields, carries both legs' provenance,
and is omitted entirely if either leg is unpublished for that date.

| Displayed as | Key | Formula | What it is |
| --- | --- | --- | --- |
${spreadRows}

---

## 2. FRED — Federal Reserve Bank of St. Louis

| | |
| --- | --- |
| **Source** | Federal Reserve Economic Data |
| **Reference** | <https://fred.stlouisfed.org> |
| **Credential** | \`FRED_API_KEY\` — free, instant, from <https://fredaccount.stlouisfed.org/apikeys> |
| **Attribution** | "Data retrieved from FRED®, Federal Reserve Bank of St. Louis." Rendered in Settings |
| **Terms** | <https://fred.stlouisfed.org/legal/> |

Without a key the macro slot reports \`unconfigured\` and the application runs on
the demo engine, labelled as such. It never claims the synthetic data is live.

FRED redistributes releases from the BLS, BEA, Census, the Board of Governors
and the Reserve Banks. **The publishing agency named in each entry below is the
agency that produced the statistic** — FRED is the distribution channel, not the
author.

${total} series are used. FRED serves over 800,000; a series earns a place here
only if it changes what a reader would conclude on one of the macro screens.

${CATEGORY_ORDER.map(categorySection).filter(Boolean).join('\n\n---\n\n')}

---

## 3. Fallback yield curve

If the Treasury file is unreachable and a FRED key is present, the curve is
assembled from the constant-maturity series: ${fallbackTenors}.

This path is deliberately incomplete. FRED carries no constant-maturity series
for ${missingFromFred}, so the fallback curve has
${Object.keys(FRED_CURVE_SERIES).length} points rather than
${TREASURY_TENORS.length}. The missing tenors are absent from the chart, not
interpolated into it.

---

## 4. What is not here

Equity quotes, company fundamentals, news and AI commentary are served by the
demo engine in this build and are labelled \`DEMO\` wherever they appear. They
are not documented in this file because nothing in them is an observation of the
world. See \`docs/DATA_PROVIDERS.md\` for what each slot would need to go live.
`
}
