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
import { CONCEPT_RULES } from '../src/providers/live/secConcepts.ts'
import { FEEDS, preferredFeed, createEntitlementState } from '../src/providers/live/alpacaFeed.ts'
import {
  INSTRUMENTS,
  RIBBON_SYMBOLS,
  describe as describeInstrument,
} from '../src/domain/instruments.ts'
import { HISTORY_LIMIT_YEARS, SERIES_ATTRIBUTION } from '../src/providers/live/fredMarket.ts'
import { BAR_POLICY } from '../src/providers/live/alpacaNormalise.ts'
import { freshnessPolicies, macroSeriesTtl } from '../server/freshness.ts'

/** Seconds as a person would say them. */
function duration(seconds: number): string {
  if (seconds < 60) return `${seconds} seconds`
  if (seconds < 3600) return `${Math.round(seconds / 60)} minutes`
  if (seconds < 86_400) {
    const hours = seconds / 3600
    return `${Number(hours.toFixed(1))} ${hours === 1 ? 'hour' : 'hours'}`
  }
  return `${Number((seconds / 86_400).toFixed(1))} days`
}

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

  const conceptRows = CONCEPT_RULES.map((rule) => {
    const preferred = rule.preferred.length > 0 ? `\`${rule.preferred[0]}\`` : '—'
    const alternatives =
      rule.preferred.slice(1).length + rule.alternatives.length > 0
        ? `${rule.preferred.slice(1).length + rule.alternatives.length} accepted`
        : '—'
    return `| ${cell(rule.label)} | ${preferred} | ${alternatives} | ${
      rule.derivation ? cell(rule.derivation.formula) : '—'
    } |`
  }).join('\n')

  const freshnessRows = freshnessPolicies()
    .map(
      (policy) =>
        `| ${cell(policy.label)} | ${duration(policy.ttl)} | ${cell(policy.cadence)} | ${cell(policy.rationale)} |`,
    )
    .join('\n')

  const feedRows = Object.values(FEEDS)
    .map(
      (f) =>
        `| \`${f.feed}\` | \`${f.delayMinutes === 0 ? 'LIVE' : 'DELAYED'} · ${f.label}\` | ${f.delayMinutes === 0 ? 'None' : `${f.delayMinutes} minutes`} | ${cell(f.coverage)} | ${cell(f.note)} |`,
    )
    .join('\n')

  // Both entitlement states, so the table says what a free account and a paid
  // one each actually get rather than describing only the one in use.
  const free = createEntitlementState()
  free.sip = false
  const paid = createEntitlementState()
  const intentRows = (['current', 'context'] as const)
    .map(
      (intent) =>
        `| \`${intent}\` | ${intent === 'current' ? 'A price on screen now' : 'Chart history, previous closes'} | \`${preferredFeed(intent, free)}\` | \`${preferredFeed(intent, paid)}\` |`,
    )
    .join('\n')

  const barRows = Object.entries(BAR_POLICY)
    .map(
      ([tf, policy]) =>
        `| ${tf} | ${policy.timeframe} | ${policy.lookbackDays} days | \`${policy.intent}\` |`,
    )
    .join('\n')

  const ROUTE_LABEL: Record<string, string> = {
    alpaca: 'Alpaca',
    fred: 'FRED',
    nav: 'NAV provider',
    treasury: 'U.S. Treasury',
    demo: 'Demo engine',
    unavailable: '—',
  }
  const BEHAVIOUR_LABEL: Record<string, string> = {
    continuous: 'Continuous last sale',
    nav: 'NAV, once per business day',
    daily_reference: 'Published daily level',
  }

  const ribbonRows = RIBBON_SYMBOLS.map((symbol) => {
    const d = describeInstrument(symbol)
    if (!d) return `| ${symbol} | — | — | — | — |`
    const provenance =
      d.route === 'unavailable'
        ? '`DEMO` / unavailable'
        : d.route === 'alpaca'
          ? '`LIVE · IEX` in session, `EOD · IEX` after'
          : `\`EOD · ${SERIES_ATTRIBUTION[d.providerSymbol ?? ''] ?? 'U.S. Treasury'}\``
    return `| ${cell(d.shortName)} | \`${d.symbol}\` | ${cell(d.definition)} | ${ROUTE_LABEL[d.route]}${d.providerSymbol && d.route === 'fred' ? ` \`${d.providerSymbol}\`` : ''} | ${provenance} |`
  }).join('\n')

  const instrumentRows = INSTRUMENTS.map(
    (d) =>
      `| \`${d.symbol}\` | ${cell(d.name)} | ${d.assetClass} | ${BEHAVIOUR_LABEL[d.quoteBehaviour]} | ${ROUTE_LABEL[d.route]} | ${d.providerSymbol ? `\`${d.providerSymbol}\`` : '—'} |`,
  ).join('\n')

  const notSameRows = INSTRUMENTS.filter((d) => d.notTheSameAs)
    .map((d) => `| ${cell(d.shortName)} | ${cell(d.notTheSameAs as string)} |`)
    .join('\n')

  const unavailableRows = INSTRUMENTS.filter((d) => d.route === 'unavailable')
    .map((d) => `| ${cell(d.name)} | ${cell(d.unavailableReason as string)} |`)
    .join('\n')

  const fredMarketRows = INSTRUMENTS.filter((d) => d.route === 'fred')
    .map((d) => {
      const id = d.providerSymbol as string
      const limit = HISTORY_LIMIT_YEARS[id]
      return `| \`${id}\` | ${cell(d.name)} | ${cell(SERIES_ATTRIBUTION[id] ?? 'Federal Reserve Bank of St. Louis')} | ${limit ? `${limit} years` : 'Full series'} |`
    })
    .join('\n')

  const macroFreshnessRows = (['daily', 'weekly', 'monthly', 'quarterly'] as const)
    .map((frequency) => `${frequency} ${duration(macroSeriesTtl(frequency))}`)
    .join(', ')

  return `# Data dictionary

Every live public series LES | Markets uses, what it is, who publishes it, and
what — if anything — this application does to it before you see it.

> **Generated file.** \`npm run docs\` renders this from the code that issues the
> requests — \`src/providers/live/fredRegistry.ts\`, \`treasury.ts\`,
> \`secConcepts.ts\`, \`alpacaFeed.ts\` and \`alpacaNormalise.ts\`.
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

## 4. SEC EDGAR — reported financial statements

| | |
| --- | --- |
| **Source** | XBRL company facts, from the filings themselves |
| **Reference** | <https://www.sec.gov/os/accessing-edgar-data> |
| **Credential** | \`SEC_USER_AGENT\` — no key, but the SEC requires a descriptive User-Agent carrying contact details on every request |
| **Rate** | At or below ten requests a second, as the SEC states. The adapter runs at eight |
| **Classification** | Reported, except where marked |

Companies are located through the SEC's own published ticker index, never a
hand-written map, and addressed by CIK padded to ten digits.

### Normalisation

A filer's own XBRL tags are not a common vocabulary. Revenue appears as
\`RevenueFromContractWithCustomerExcludingAssessedTax\`, \`Revenues\`,
\`SalesRevenueNet\` and more, depending on the filer and the year. Each line
item below declares the concepts it accepts, in order, and a derivation where
the identity is definitional.

**A metric that resolves from none of them is unavailable.** It is never filled
with an economically different concept that happens to be present, and never
with zero. An empty cell is a true statement about what the filing contained.

| Line item | Preferred concept | Alternatives | Derivation |
| --- | --- | --- | --- |
${conceptRows}

### Periods

| Period | What it is | Classification |
| --- | --- | --- |
| \`FY\` | A fiscal year, as the filer's own 10-K labels it | Reported |
| \`Qn\` | A discrete three-month quarter | Reported |
| \`TTM\` | Prior fiscal year + year to date − the same year to date a year ago | **Calculation** |

Year-to-date windows are used to build the trailing twelve months and are then
dropped: a nine-month figure sitting in a list of quarters is the single most
likely way to read a statement wrong.

The trailing twelve months is deliberately not four quarters added together.
Most filers never report a discrete fourth quarter — the 10-K carries the
fiscal year and the three 10-Qs carry the first three quarters — so that sum
either comes up short or invents the missing quarter by subtraction.

Where the same period appears more than once, as it does after a restatement or
a 10-K/A amendment, the most recently filed value wins and the accession that
supplied it is recorded.

### Not available from the SEC

Share prices, and therefore every valuation multiple. The valuation panel is
empty rather than showing a real earnings figure divided by a synthetic price,
which would be neither reported nor demo while looking like both. Headcount,
founding year, leadership and website are likewise absent rather than inferred.

---

## 5. Alpaca — US stocks and ETFs

Trades, quotes and bars for US equities and exchange-traded funds. This is the
only source of real prices in the application, and it is the source of no other
kind of figure.

### What is a price

| Field | Taken from | Why not the alternative |
| --- | --- | --- |
| Price | \`latestTrade.p\` — the last trade | Not the quote midpoint, which is where someone is willing to trade rather than where anyone did; not a bar close, which is a summary |
| Change | Last trade − \`prevDailyBar.c\` | "Up on the day" means against the previous session's close, not against today's open |
| Day range | \`dailyBar\` high and low, **only when that bar is the current trading day's** | A daily bar describes the session it belongs to. Attaching Friday's range to a Monday trade is silently wrong |
| Observation time | The trade's own timestamp | Not the retrieval time. Conflating them is what shows a Friday close on a Sunday as though it were happening now |

Where there is no previous close, no quote is produced. A change of zero would
be a claim, and the wrong one.

The quality label follows the observation rather than the feed. A real-time
feed only produces a real-time figure while the market is trading: the same IEX
print reads \`LIVE · IEX\` during its own session and \`EOD · IEX\` once that
session has ended. The number is identical; the claim about it is not.

### Feeds

The same endpoints serve three different data sources. They are not
interchangeable, and every figure records which one answered.

| Feed | Shown as | Delay | Coverage | Note |
| --- | --- | --- | --- | --- |
${feedRows}

Which one is requested follows from what the figure is for, and from what the
subscription covers:

| Intent | Used for | Free account | SIP subscription |
| --- | --- | --- | --- |
${intentRows}

No request is sent without a \`feed\` parameter. There is no endpoint that
reports what a subscription covers, so entitlement is learned by being refused:
SIP is attempted, a 403 mentioning a subscription or a feed is recorded, the
request is retried on the fallback feed and the real answer returned, and SIP
is not asked for again for six hours.

### Bars

| Timeframe | Bar interval | Lookback requested | Feed intent |
| --- | --- | --- | --- |
${barRows}

The lookback exceeds the window on purpose: the extra bars supply the previous
close that anchors a 1D chart's baseline, and cover holidays and weekends
inside the range. Bars are split-adjusted. Anything outside the displayed
window is discarded after the baseline is taken.

### Not available from Alpaca

Index levels — the S&P 500, Nasdaq-100, Dow, Russell 2000 and VIX are licensed
products of S&P Dow Jones, Nasdaq, FTSE Russell and CBOE. Futures, rates and
FX are not equities. An ETF that tracks an index is not that index and is never
displayed under its name; \`SPX\`, \`NDX\`, \`RUT\`, \`DJI\`, \`VIX\`, \`CL\`, \`GC\`,
\`US10Y\` and \`DXY\` are refused by name.

Market-wide statistics — breadth, sector performance, the heat map and top
movers — are claims about the whole market, and the free tier has no
market-wide screener. Computing them from the 89 companies this application
follows would produce a different statistic wearing the same name. They stay
synthetic and labelled \`DEMO\`.

---

## 6. Index levels, volatility and reference prices — FRED

FRED is not a market-data vendor and this section does not pretend otherwise.
What it supplies is the **published daily close** of a handful of series that
are otherwise licensed and expensive. Every figure sourced here is \`EOD\`:
there is no code path that produces \`live\`, no market session is attached
(a London gold auction does not happen inside a Nasdaq session), and \`asOf\`
is the date FRED reports rather than the date we asked.

FRED posts a session's close on the **following business morning**. During
Monday's session the newest S&P observation is Friday's close, and the change
shown is Friday-against-Thursday — a true statement about a completed session,
not a stale statement about today. The provenance note says so in as many words.

| Series | Instrument | Published by | History available |
| --- | --- | --- | --- |
${fredMarketRows}

The originating agency is named rather than FRED alone: the S&P 500 is S&P Dow
Jones Indices' product and attributing it to the Federal Reserve Bank of St.
Louis would be wrong in a way that matters. Where a licence caps how much
history FRED may redistribute, the chart says so rather than leaving a reader
to conclude the index began in that year.

---

## 7. Mutual fund NAV

A mutual fund is not a stock with a slower ticker. It has no continuous market,
no bid, no ask, no intraday high, and no volume in the sense a stock has one;
orders placed during the day all execute at the same price, the NAV struck after
the close from the fund's own holdings.

So a NAV observation carries only a level, a change against the previous NAV,
and the date it was struck. \`open\`, \`high\`, \`low\`, \`volume\` and
\`dayRange\` are absent rather than zero — they do not exist, and a zero would
suggest a failed fetch. Quality is \`eod\`, and there is no feed and no session.

The published (unadjusted) close is used rather than the distribution-adjusted
one: \`adjClose\` is right for computing a total return and wrong for
answering "what was the NAV on Tuesday", which is the number the fund published
and a brokerage statement shows.

**The provider is Tiingo**, live-verified on 2026-09-14 for the three funds the
verification script exercises — FXAIX, FSKAX and FZROX — which returned real EOD
NAVs dated 2026-09-11. That confirms those symbols on that account; it does not
confirm every Fidelity fund, and the provider abstraction stays for that reason.

It is unconfigured by default. Without \`TIINGO_API_KEY\` mutual funds report no
price at all, and a fund the provider does not carry reports none either. That
is deliberate: the demo engine has no mutual fund universe, and inventing a NAV
for a fund someone actually holds would produce a portfolio total wrong by an
amount nobody could see. \`docs/MUTUAL_FUNDS.md\` records the providers
considered and why.

**Current versus stale.** A fund strikes one NAV per trading day, so the newest
NAV on a Monday morning is Friday's — current, not stale. Staleness is measured
in *completed trading sessions* rather than elapsed time: two or more missed
strikes marks the row \`stale\`, one is within publication lag.

---

## 8. Instrument routing

LES | Markets decides what an instrument *is* before asking anyone what it is
worth. Routing is deterministic and total: every symbol resolves to exactly one
provider, decided by its class, with no "try the next source" fallthrough.

That ordering is the load-bearing part. An equity API answers for \`SPY\`,
\`DIA\` and \`GLD\` perfectly happily, and a router that discovered its source
by trying providers in turn would serve those answers under the labels
"S&P 500", "Dow Jones" and "Gold". Classifying first makes the refusal a
property of the symbol rather than an accident of which call failed.

| Symbol | Instrument | Class | What a price means | Route | Provider id |
| --- | --- | --- | --- | --- | --- |
${instrumentRows}

Symbols not listed are classified by convention: five letters ending in X is a
US mutual fund ticker (FXAIX, FSKAX, VTSAX) and routes to the NAV provider;
anything else matching a US listing pattern is treated as a stock or ETF and
routes to Alpaca. A symbol matching neither is refused rather than assumed.

### What each instrument is not

The substitutions below are all *nearly* right, which is what makes them
dangerous — nothing looks wrong. Each is refused by name.

| Instrument | Is not |
| --- | --- |
${notSameRows}

### Deliberate gaps

| Instrument | Why there is no source |
| --- | --- |
${unavailableRows}

An unavailable instrument keeps its place on the ribbon and in tables, showing
an em dash with the reason on hover. Dropping the tile would quietly narrow what
a reader believes they are watching.

---

## 9. The market ribbon, instrument by instrument

| Tile | Symbol | What it actually is | Source | Provenance shown |
| --- | --- | --- | --- | --- |
${ribbonRows}

---

## 10. Freshness

How long a retrieved value may be served before it is fetched again. The
governing question is not how fresh would be nice, but **how often does the
source actually publish**: caching a Treasury curve for five minutes does not
make it fresher, because the Treasury publishes it once a business day.

| Class | Window | Source cadence | Why |
| --- | --- | --- | --- |
${freshnessRows}

A macro series is held for a window derived from its own release frequency
rather than a flat figure: ${macroFreshnessRows}.

\`GET /api/system/cache\` reports the active policy for every class and, for
each value currently held: the request it answers, who supplied it, the state
that slot was in, when it was retrieved, and when it expires.

---

## 11. What is not here

News and AI commentary are served by the demo engine in this build, and so is
every market-wide statistic — breadth, sector performance, the heat map and
"top movers". No configured source covers the US market: Alpaca's free tier has
no screener and FRED publishes index levels rather than constituents. What
could be computed from the instruments that *are* covered is a statistic about
the companies this application follows, which is a different thing wearing the
same name, so those panels name their universe and stay \`DEMO\`.

Also absent: the Russell 2000 and the ICE U.S. Dollar Index, for the licensing
reasons in §8. See \`docs/DATA_PROVIDERS.md\` for what each slot would need to
go live.
`
}
