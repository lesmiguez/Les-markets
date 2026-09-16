# Data dictionary

Every live public series LES | Markets uses, what it is, who publishes it, and
what — if anything — this application does to it before you see it.

> **Generated file.** `npm run docs` renders this from the code that issues the
> requests — `src/providers/live/fredRegistry.ts`, `treasury.ts`,
> `secConcepts.ts`, `alpacaFeed.ts` and `alpacaNormalise.ts`.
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
| `LIVE` | Retrieved from the source, current |
| `DELAYED` | Real, but on a published delay |
| `EOD` | An end-of-day or as-of-date observation |
| `CALCULATED` | Derived by LES \| Markets from reported observations |
| `ESTIMATED` | Modelled, not observed |
| `DEMO` | Synthetic. Never shown as anything else |

And at the provider level: `live`, `stale` (the last real observation, kept
after a failure), `degraded` (falling back to demo, labelled), `demo`
(pinned by configuration), `unconfigured` (credentials missing).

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
| 1M | 0.0833 |
| 1.5M | 0.125 |
| 2M | 0.1667 |
| 3M | 0.25 |
| 4M | 0.3333 |
| 6M | 0.5 |
| 1Y | 1 |
| 2Y | 2 |
| 3Y | 3 |
| 5Y | 5 |
| 7Y | 7 |
| 10Y | 10 |
| 20Y | 20 |
| 30Y | 30 |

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
| 2s10s | `2s10s` | 10Y − 2Y | Ten-year par yield minus two-year. The standard measure of curve slope, and the one with the longest history as a cycle indicator. |
| 10Y − 3M | `3m10y` | 10Y − 3M | Ten-year minus three-month. The Federal Reserve’s own preferred recession-signal spread, because the front leg is closer to the policy rate than the two-year is. |
| 30Y − 5Y | `5s30s` | 30Y − 5Y | Thirty-year minus five-year. The belly-to-long-end slope, driven more by term premium and duration demand than by policy expectations. |
| 30Y − 10Y | `10s30s` | 30Y − 10Y | Thirty-year minus ten-year. The far end of the curve on its own, where pension and insurance liability matching dominates. |

---

## 2. FRED — Federal Reserve Bank of St. Louis

| | |
| --- | --- |
| **Source** | Federal Reserve Economic Data |
| **Reference** | <https://fred.stlouisfed.org> |
| **Credential** | `FRED_API_KEY` — free, instant, from <https://fredaccount.stlouisfed.org/apikeys> |
| **Attribution** | "Data retrieved from FRED®, Federal Reserve Bank of St. Louis." Rendered in Settings |
| **Terms** | <https://fred.stlouisfed.org/legal/> |

Without a key the macro slot reports `unconfigured` and the application runs on
the demo engine, labelled as such. It never claims the synthetic data is live.

FRED redistributes releases from the BLS, BEA, Census, the Board of Governors
and the Reserve Banks. **The publishing agency named in each entry below is the
agency that produced the statistic** — FRED is the distribution channel, not the
author.

30 series are used. FRED serves over 800,000; a series earns a place here
only if it changes what a reader would conclude on one of the macro screens.

### Rates

| Series | FRED ID | Frequency | Displayed as | Classification |
| --- | --- | --- | --- | --- |
| Fed Funds | `FEDFUNDS` | monthly | Percent | Reported |
| Target upper | `DFEDTARU` | daily | Percent | Reported |
| Target lower | `DFEDTARL` | daily | Percent | Reported |
| SOFR | `SOFR` | daily | Percent | Reported |
| 2Y Treasury | `DGS2` | daily | Percent | Reported |
| 10Y Treasury | `DGS10` | daily | Percent | Reported |
| HY Spread | `BAMLH0A0HYM2` | daily | Percent | Reported |

#### Fed Funds — `FEDFUNDS`

*Effective Federal Funds Rate*

The volume-weighted median rate at which depository institutions lend reserve balances overnight.

- **Publisher** — Board of Governors of the Federal Reserve System
- **Observation frequency** — monthly
- **Expected release** — monthly, early in the following month
- **Seasonal adjustment** — not applicable
- **Published in** — Percent
- **Displayed as** — Percent
- **Transformation** — Served as published.
- **Classification** — reported, served as the source publishes it
- **Revisions** — low
- **Reference** — <https://fred.stlouisfed.org/series/FEDFUNDS>

**Why it is here.** The anchor of the entire front end. Every other rate on this screen is, in part, a statement about where this one is going.

#### Target upper — `DFEDTARU`

*Federal Funds Target Range — Upper Limit*

The upper bound of the FOMC’s target range for the federal funds rate.

- **Publisher** — Board of Governors of the Federal Reserve System
- **Observation frequency** — daily
- **Expected release** — daily, each business day
- **Seasonal adjustment** — not applicable
- **Published in** — Percent
- **Displayed as** — Percent
- **Transformation** — Served as published.
- **Classification** — reported, served as the source publishes it
- **Revisions** — low
- **Reference** — <https://fred.stlouisfed.org/series/DFEDTARU>

**Why it is here.** The effective rate says where money actually traded; the target range says what the committee intended. The gap between them is itself information about funding conditions.

#### Target lower — `DFEDTARL`

*Federal Funds Target Range — Lower Limit*

The lower bound of the FOMC’s target range for the federal funds rate.

- **Publisher** — Board of Governors of the Federal Reserve System
- **Observation frequency** — daily
- **Expected release** — daily, each business day
- **Seasonal adjustment** — not applicable
- **Published in** — Percent
- **Displayed as** — Percent
- **Transformation** — Served as published.
- **Classification** — reported, served as the source publishes it
- **Revisions** — low
- **Reference** — <https://fred.stlouisfed.org/series/DFEDTARL>

**Why it is here.** The other half of the range; without it the band cannot be drawn.

#### SOFR — `SOFR`

*Secured Overnight Financing Rate*

The cost of borrowing cash overnight collateralised by Treasury securities, measured across roughly a trillion dollars of daily transactions.

- **Publisher** — Federal Reserve Bank of New York
- **Observation frequency** — daily
- **Expected release** — daily, each business day
- **Seasonal adjustment** — not applicable
- **Published in** — Percent
- **Displayed as** — Percent
- **Transformation** — Served as published.
- **Classification** — reported, served as the source publishes it
- **Revisions** — low
- **Reference** — <https://fred.stlouisfed.org/series/SOFR>

**Why it is here.** The reference rate that replaced LIBOR. Spikes here are the earliest visible sign of funding stress, and they precede anything the equity market notices.

#### 2Y Treasury — `DGS2`

*2-Year Treasury Constant Maturity Rate*

Par yield on the 2-year Treasury note, constant maturity.

- **Publisher** — U.S. Department of the Treasury, redistributed by FRED
- **Observation frequency** — daily
- **Expected release** — daily, each business day
- **Seasonal adjustment** — not applicable
- **Published in** — Percent
- **Displayed as** — Percent
- **Transformation** — Served as published.
- **Classification** — reported, served as the source publishes it
- **Revisions** — low
- **Reference** — <https://fred.stlouisfed.org/series/DGS2>

**Why it is here.** The front end’s read on where policy is going. The Treasury is the authoritative publisher and serves the curve panel directly; this FRED redistribution of the same numbers exists because the macro screen needs a series with history, and it is labelled as a redistribution rather than as a Treasury report.

#### 10Y Treasury — `DGS10`

*10-Year Treasury Constant Maturity Rate*

Par yield on the 10-year Treasury note, constant maturity.

- **Publisher** — U.S. Department of the Treasury, redistributed by FRED
- **Observation frequency** — daily
- **Expected release** — daily, each business day
- **Seasonal adjustment** — not applicable
- **Published in** — Percent
- **Displayed as** — Percent
- **Transformation** — Served as published.
- **Classification** — reported, served as the source publishes it
- **Revisions** — low
- **Reference** — <https://fred.stlouisfed.org/series/DGS10>

**Why it is here.** The global discount rate. Same redistribution caveat as the 2-year: the curve panel is sourced from the Treasury itself, and this series carries the history behind the card.

#### HY Spread — `BAMLH0A0HYM2`

*ICE BofA US High Yield Index Option-Adjusted Spread*

The option-adjusted spread of the US high-yield corporate index over the Treasury curve.

- **Publisher** — ICE Data Indices, via FRED
- **Observation frequency** — daily
- **Expected release** — daily, each business day
- **Seasonal adjustment** — not applicable
- **Published in** — Percent
- **Displayed as** — Percent
- **Transformation** — Served as published.
- **Classification** — reported, served as the source publishes it
- **Revisions** — low
- **Reference** — <https://fred.stlouisfed.org/series/BAMLH0A0HYM2>

**Why it is here.** The credit market’s price of corporate default risk. When equities and credit disagree, credit has historically been the one to believe.

---

### Inflation

| Series | FRED ID | Frequency | Displayed as | Classification |
| --- | --- | --- | --- | --- |
| CPI | `CPIAUCSL` | monthly | Percent change from a year ago | **Calculation** |
| Core CPI | `CPILFESL` | monthly | Percent change from a year ago | **Calculation** |
| PCE | `PCEPI` | monthly | Percent change from a year ago | **Calculation** |
| Core PCE | `PCEPILFE` | monthly | Percent change from a year ago | **Calculation** |

#### CPI — `CPIAUCSL`

*Consumer Price Index for All Urban Consumers: All Items*

Headline consumer price inflation, all items including food and energy.

- **Publisher** — U.S. Bureau of Labor Statistics
- **Observation frequency** — monthly
- **Expected release** — monthly, mid-month
- **Seasonal adjustment** — seasonally adjusted
- **Published in** — Index 1982-1984=100
- **Displayed as** — Percent change from a year ago
- **Transformation** — Percentage change against the observation twelve months earlier, computed by LES Markets from the published index 1982-1984=100.
- **Classification** — calculated by LES | Markets from the reported observations
- **Revisions** — low
- **Reference** — <https://fred.stlouisfed.org/series/CPIAUCSL>

**Why it is here.** The number the public means by "inflation", and the one indexed contracts and TIPS settle against.

#### Core CPI — `CPILFESL`

*Consumer Price Index for All Urban Consumers: All Items Less Food and Energy*

Consumer price inflation excluding food and energy.

- **Publisher** — U.S. Bureau of Labor Statistics
- **Observation frequency** — monthly
- **Expected release** — monthly, mid-month
- **Seasonal adjustment** — seasonally adjusted
- **Published in** — Index 1982-1984=100
- **Displayed as** — Percent change from a year ago
- **Transformation** — Percentage change against the observation twelve months earlier, computed by LES Markets from the published index 1982-1984=100.
- **Classification** — calculated by LES | Markets from the reported observations
- **Revisions** — low
- **Reference** — <https://fred.stlouisfed.org/series/CPILFESL>

**Why it is here.** Food and energy are volatile and largely outside policy’s reach; core is the better read on the trend the committee is actually responding to.

#### PCE — `PCEPI`

*Personal Consumption Expenditures Price Index*

Headline inflation on the consumption basket, with weights that update as households substitute.

- **Publisher** — U.S. Bureau of Economic Analysis
- **Observation frequency** — monthly
- **Expected release** — monthly, end of month
- **Seasonal adjustment** — seasonally adjusted
- **Published in** — Index 2017=100
- **Displayed as** — Percent change from a year ago
- **Transformation** — Percentage change against the observation twelve months earlier, computed by LES Markets from the published index 2017=100.
- **Classification** — calculated by LES | Markets from the reported observations
- **Revisions** — moderate
- **Reference** — <https://fred.stlouisfed.org/series/PCEPI>

**Why it is here.** Runs persistently below CPI because its weights adapt. Worth showing beside CPI precisely because the gap is structural rather than noise.

#### Core PCE — `PCEPILFE`

*Personal Consumption Expenditures Price Index Excluding Food and Energy*

Core inflation on the consumption basket.

- **Publisher** — U.S. Bureau of Economic Analysis
- **Observation frequency** — monthly
- **Expected release** — monthly, end of month
- **Seasonal adjustment** — seasonally adjusted
- **Published in** — Index 2017=100
- **Displayed as** — Percent change from a year ago
- **Transformation** — Percentage change against the observation twelve months earlier, computed by LES Markets from the published index 2017=100.
- **Classification** — calculated by LES | Markets from the reported observations
- **Revisions** — moderate
- **Reference** — <https://fred.stlouisfed.org/series/PCEPILFE>

**Why it is here.** The FOMC’s stated target variable. Whatever else is on this screen, this is the one the committee is answering to.

---

### Growth

| Series | FRED ID | Frequency | Displayed as | Classification |
| --- | --- | --- | --- | --- |
| Real GDP | `GDPC1` | quarterly | Percent change from a year ago | **Calculation** |
| Industrial Production | `INDPRO` | monthly | Index 2017=100 | Reported |
| Retail Sales | `RSAFS` | monthly | Percent change from a year ago | **Calculation** |
| Consumer Sentiment | `UMCSENT` | monthly | Index 1966:Q1=100 | Reported |
| Housing Starts | `HOUST` | monthly | Thousands of units, annual rate | Reported |

#### Real GDP — `GDPC1`

*Real Gross Domestic Product*

Inflation-adjusted output of the US economy.

- **Publisher** — U.S. Bureau of Economic Analysis
- **Observation frequency** — quarterly
- **Expected release** — quarterly, with revisions
- **Seasonal adjustment** — seasonally adjusted
- **Published in** — Billions of chained 2017 dollars
- **Displayed as** — Percent change from a year ago
- **Transformation** — Percentage change against the observation twelve months earlier, computed by LES Markets from the published billions of chained 2017 dollars.
- **Classification** — calculated by LES | Markets from the reported observations
- **Revisions** — high
- **Reference** — <https://fred.stlouisfed.org/series/GDPC1>

**Why it is here.** The denominator of most things. Slow, heavily revised, and unavoidable.

#### Industrial Production — `INDPRO`

*Industrial Production: Total Index*

Real output of manufacturing, mining and utilities.

- **Publisher** — Board of Governors of the Federal Reserve System
- **Observation frequency** — monthly
- **Expected release** — monthly, mid-month
- **Seasonal adjustment** — seasonally adjusted
- **Published in** — Index 2017=100
- **Displayed as** — Index 2017=100
- **Transformation** — Served as published.
- **Classification** — reported, served as the source publishes it
- **Revisions** — moderate
- **Reference** — <https://fred.stlouisfed.org/series/INDPRO>

**Why it is here.** Monthly rather than quarterly, and cyclically sensitive — it turns before GDP confirms.

#### Retail Sales — `RSAFS`

*Advance Retail Sales: Retail Trade and Food Services*

Nominal sales at retail and food-service establishments.

- **Publisher** — U.S. Census Bureau
- **Observation frequency** — monthly
- **Expected release** — monthly, mid-month
- **Seasonal adjustment** — seasonally adjusted
- **Published in** — Millions of dollars
- **Displayed as** — Percent change from a year ago
- **Transformation** — Percentage change against the observation twelve months earlier, computed by LES Markets from the published millions of dollars.
- **Classification** — calculated by LES | Markets from the reported observations
- **Revisions** — moderate
- **Reference** — <https://fred.stlouisfed.org/series/RSAFS>

**Why it is here.** Consumption is roughly two-thirds of the economy and this is the timeliest read on it. Note it is nominal: in an inflationary period it flatters real activity.

#### Consumer Sentiment — `UMCSENT`

*University of Michigan: Consumer Sentiment*

Survey measure of household expectations for their own and national conditions.

- **Publisher** — University of Michigan
- **Observation frequency** — monthly
- **Expected release** — monthly, end of month
- **Seasonal adjustment** — not seasonally adjusted
- **Published in** — Index 1966:Q1=100
- **Displayed as** — Index 1966:Q1=100
- **Transformation** — Served as published.
- **Classification** — reported, served as the source publishes it
- **Revisions** — low
- **Reference** — <https://fred.stlouisfed.org/series/UMCSENT>

**Why it is here.** A sentiment series, not an activity series. Kept because the divergence between what households say and what they spend is itself a recurring signal.

#### Housing Starts — `HOUST`

*New Privately-Owned Housing Units Started: Total Units*

Privately-owned housing units on which construction began, at an annual rate.

- **Publisher** — U.S. Census Bureau
- **Observation frequency** — monthly
- **Expected release** — monthly, mid-month
- **Seasonal adjustment** — seasonally adjusted
- **Published in** — Thousands of units, annual rate
- **Displayed as** — Thousands of units, annual rate
- **Transformation** — Served as published.
- **Classification** — reported, served as the source publishes it
- **Revisions** — high
- **Reference** — <https://fred.stlouisfed.org/series/HOUST>

**Why it is here.** The most rate-sensitive part of the real economy, and therefore the first place a change in policy shows up in activity rather than in prices.

---

### Labor

| Series | FRED ID | Frequency | Displayed as | Classification |
| --- | --- | --- | --- | --- |
| Unemployment | `UNRATE` | monthly | Percent | Reported |
| Nonfarm Payrolls | `PAYEMS` | monthly | Thousands of persons, change from prior month | **Calculation** |
| Participation | `CIVPART` | monthly | Percent | Reported |
| Avg Hourly Earnings | `CES0500000003` | monthly | Percent change from a year ago | **Calculation** |
| Jobless Claims | `ICSA` | weekly | Thousands of claims | Reported |

#### Unemployment — `UNRATE`

*Unemployment Rate*

Share of the labour force without work and actively seeking it.

- **Publisher** — U.S. Bureau of Labor Statistics
- **Observation frequency** — monthly
- **Expected release** — monthly, first Friday
- **Seasonal adjustment** — seasonally adjusted
- **Published in** — Percent
- **Displayed as** — Percent
- **Transformation** — Served as published.
- **Classification** — reported, served as the source publishes it
- **Revisions** — moderate
- **Reference** — <https://fred.stlouisfed.org/series/UNRATE>

**Why it is here.** Half of the Federal Reserve’s dual mandate. Read alongside participation, because the rate can fall for two opposite reasons.

#### Nonfarm Payrolls — `PAYEMS`

*All Employees, Total Nonfarm*

Net change in employment on nonfarm payrolls, from the establishment survey. FRED publishes the level; the monthly change is what the release is read for.

- **Publisher** — U.S. Bureau of Labor Statistics
- **Observation frequency** — monthly
- **Expected release** — monthly, first Friday
- **Seasonal adjustment** — seasonally adjusted
- **Published in** — Thousands of persons
- **Displayed as** — Thousands of persons, change from prior month
- **Transformation** — Absolute change against the prior published observation, computed by LES Markets from the published thousands of persons.
- **Classification** — calculated by LES | Markets from the reported observations
- **Revisions** — high
- **Reference** — <https://fred.stlouisfed.org/series/PAYEMS>

**Why it is here.** The single most market-moving monthly release. Revised substantially and repeatedly, which is itself worth a reader knowing.

#### Participation — `CIVPART`

*Labor Force Participation Rate*

Share of the civilian non-institutional population in the labour force.

- **Publisher** — U.S. Bureau of Labor Statistics
- **Observation frequency** — monthly
- **Expected release** — monthly, first Friday
- **Seasonal adjustment** — seasonally adjusted
- **Published in** — Percent
- **Displayed as** — Percent
- **Transformation** — Served as published.
- **Classification** — reported, served as the source publishes it
- **Revisions** — moderate
- **Reference** — <https://fred.stlouisfed.org/series/CIVPART>

**Why it is here.** The denominator behind the unemployment rate. Without it a falling jobless rate is uninterpretable — people finding work and people giving up look identical.

#### Avg Hourly Earnings — `CES0500000003`

*Average Hourly Earnings of All Employees, Total Private*

Average hourly earnings across all private employees.

- **Publisher** — U.S. Bureau of Labor Statistics
- **Observation frequency** — monthly
- **Expected release** — monthly, first Friday
- **Seasonal adjustment** — seasonally adjusted
- **Published in** — Dollars per hour
- **Displayed as** — Percent change from a year ago
- **Transformation** — Percentage change against the observation twelve months earlier, computed by LES Markets from the published dollars per hour.
- **Classification** — calculated by LES | Markets from the reported observations
- **Revisions** — moderate
- **Reference** — <https://fred.stlouisfed.org/series/CES0500000003>

**Why it is here.** The wage leg of the inflation question. Deliberately polarity-neutral: rising wages are good for households and awkward for the inflation path, and this application does not pretend to know which the reader cares about.

#### Jobless Claims — `ICSA`

*Initial Claims*

New filings for unemployment insurance in the week.

- **Publisher** — U.S. Employment and Training Administration
- **Observation frequency** — weekly
- **Expected release** — weekly, Thursdays
- **Seasonal adjustment** — seasonally adjusted
- **Published in** — Claims
- **Displayed as** — Thousands of claims
- **Transformation** — Published in claims; divided by one thousand for display in thousands of claims.
- **Classification** — reported, served as the source publishes it
- **Revisions** — low
- **Reference** — <https://fred.stlouisfed.org/series/ICSA>

**Why it is here.** Weekly, barely revised, and the fastest labour-market signal available. Noisy week to week; the four-week trend is what carries the information.

---

### Commodities

| Series | FRED ID | Frequency | Displayed as | Classification |
| --- | --- | --- | --- | --- |
| WTI Crude | `DCOILWTICO` | daily | Dollars per barrel | Reported |
| Natural Gas | `DHHNGSP` | daily | Dollars per million BTU | Reported |

#### WTI Crude — `DCOILWTICO`

*Crude Oil Prices: West Texas Intermediate (WTI) — Cushing, Oklahoma*

Spot price of WTI crude at Cushing.

- **Publisher** — U.S. Energy Information Administration
- **Observation frequency** — daily
- **Expected release** — daily, each business day
- **Seasonal adjustment** — not applicable
- **Published in** — Dollars per barrel
- **Displayed as** — Dollars per barrel
- **Transformation** — Served as published.
- **Classification** — reported, served as the source publishes it
- **Revisions** — low
- **Reference** — <https://fred.stlouisfed.org/series/DCOILWTICO>

**Why it is here.** The energy input that shows up in headline inflation within weeks and in industrial margins within a quarter.

#### Natural Gas — `DHHNGSP`

*Henry Hub Natural Gas Spot Price*

Spot price of natural gas at the Henry Hub benchmark.

- **Publisher** — U.S. Energy Information Administration
- **Observation frequency** — daily
- **Expected release** — daily, each business day
- **Seasonal adjustment** — not applicable
- **Published in** — Dollars per million BTU
- **Displayed as** — Dollars per million BTU
- **Transformation** — Served as published.
- **Classification** — reported, served as the source publishes it
- **Revisions** — low
- **Reference** — <https://fred.stlouisfed.org/series/DHHNGSP>

**Why it is here.** The other half of the energy input, and the one that drives utility bills and industrial power costs rather than pump prices.

---

### FX

| Series | FRED ID | Frequency | Displayed as | Classification |
| --- | --- | --- | --- | --- |
| Broad Dollar | `DTWEXBGS` | daily | Index Jan 2006=100 | Reported |

#### Broad Dollar — `DTWEXBGS`

*Nominal Broad U.S. Dollar Index*

The dollar against a trade-weighted basket of the currencies of the United States’ major trading partners.

- **Publisher** — Board of Governors of the Federal Reserve System
- **Observation frequency** — daily
- **Expected release** — daily, each business day
- **Seasonal adjustment** — not applicable
- **Published in** — Index Jan 2006=100
- **Displayed as** — Index Jan 2006=100
- **Transformation** — Served as published.
- **Classification** — reported, served as the source publishes it
- **Revisions** — low
- **Reference** — <https://fred.stlouisfed.org/series/DTWEXBGS>

**Why it is here.** The Federal Reserve’s own trade-weighted measure, which is the honest one for macro work. The widely-quoted DXY is a 1970s basket that is more than half euro and carries no Chinese renminbi at all.

---

### Liquidity and financial conditions

| Series | FRED ID | Frequency | Displayed as | Classification |
| --- | --- | --- | --- | --- |
| Fed Balance Sheet | `WALCL` | weekly | Trillions of dollars | Reported |
| Bank Reserves | `WRESBAL` | weekly | Billions of dollars | Reported |
| Overnight RRP | `RRPONTSYD` | daily | Billions of dollars | Reported |
| M2 | `M2SL` | monthly | Trillions of dollars | Reported |
| Federal Debt | `GFDEBTN` | quarterly | Trillions of dollars | Reported |
| Financial Conditions | `NFCI` | weekly | Index, zero is average | Reported |

#### Fed Balance Sheet — `WALCL`

*Assets: Total Assets: Total Assets (Less Eliminations from Consolidation)*

Total assets held by the Federal Reserve System.

- **Publisher** — Board of Governors of the Federal Reserve System
- **Observation frequency** — weekly
- **Expected release** — weekly, Thursdays
- **Seasonal adjustment** — not seasonally adjusted
- **Published in** — Millions of dollars
- **Displayed as** — Trillions of dollars
- **Transformation** — Published in millions of dollars; divided by one million for display in trillions of dollars.
- **Classification** — reported, served as the source publishes it
- **Revisions** — low
- **Reference** — <https://fred.stlouisfed.org/series/WALCL>

**Why it is here.** The size of the central bank’s footprint. The direction matters more than the level: the slope is quantitative tightening or easing made visible.

#### Bank Reserves — `WRESBAL`

*Reserve Balances with Federal Reserve Banks*

Deposits held by depository institutions at the Federal Reserve.

- **Publisher** — Board of Governors of the Federal Reserve System
- **Observation frequency** — weekly
- **Expected release** — weekly, Thursdays
- **Seasonal adjustment** — not seasonally adjusted
- **Published in** — Billions of dollars
- **Displayed as** — Billions of dollars
- **Transformation** — Served as published.
- **Classification** — reported, served as the source publishes it
- **Revisions** — low
- **Reference** — <https://fred.stlouisfed.org/series/WRESBAL>

**Why it is here.** The liability side of the balance sheet that actually constrains bank behaviour. When reserves get scarce, funding markets tell you before anything else does.

#### Overnight RRP — `RRPONTSYD`

*Overnight Reverse Repurchase Agreements: Treasury Securities Sold by the Federal Reserve*

Cash parked overnight at the Federal Reserve through the reverse repo facility.

- **Publisher** — Federal Reserve Bank of New York
- **Observation frequency** — daily
- **Expected release** — daily, each business day
- **Seasonal adjustment** — not applicable
- **Published in** — Billions of dollars
- **Displayed as** — Billions of dollars
- **Transformation** — Served as published.
- **Classification** — reported, served as the source publishes it
- **Revisions** — low
- **Reference** — <https://fred.stlouisfed.org/series/RRPONTSYD>

**Why it is here.** The drain that absorbed excess liquidity after 2021 and then emptied. Its balance is the clearest single read on whether there is still slack in the system.

#### M2 — `M2SL`

*M2 Money Stock*

Currency, deposits, and retail money-market balances.

- **Publisher** — Board of Governors of the Federal Reserve System
- **Observation frequency** — monthly
- **Expected release** — monthly, fourth Tuesday
- **Seasonal adjustment** — seasonally adjusted
- **Published in** — Billions of dollars
- **Displayed as** — Trillions of dollars
- **Transformation** — Published in billions of dollars; divided by one thousand for display in trillions of dollars.
- **Classification** — reported, served as the source publishes it
- **Revisions** — moderate
- **Reference** — <https://fred.stlouisfed.org/series/M2SL>

**Why it is here.** Included for the level and the rate of change, not as a forecasting variable — the money-to-inflation relationship is far weaker than its 1970s reputation suggests, and the product does not imply otherwise.

#### Federal Debt — `GFDEBTN`

*Federal Debt: Total Public Debt*

Total public debt outstanding, including intragovernmental holdings.

- **Publisher** — U.S. Department of the Treasury, Fiscal Service
- **Observation frequency** — quarterly
- **Expected release** — quarterly, with revisions
- **Seasonal adjustment** — not seasonally adjusted
- **Published in** — Millions of dollars
- **Displayed as** — Trillions of dollars
- **Transformation** — Published in millions of dollars; divided by one million for display in trillions of dollars.
- **Classification** — reported, served as the source publishes it
- **Revisions** — low
- **Reference** — <https://fred.stlouisfed.org/series/GFDEBTN>

**Why it is here.** The supply side of the Treasury market. Sits beside the balance sheet because the two together say who is holding the debt and who is financing it.

#### Financial Conditions — `NFCI`

*Chicago Fed National Financial Conditions Index*

A summary of over one hundred measures of risk, credit and leverage. Zero is the historical average; positive is tighter than average, negative is looser.

- **Publisher** — Federal Reserve Bank of Chicago
- **Observation frequency** — weekly
- **Expected release** — weekly, Wednesdays
- **Seasonal adjustment** — not applicable
- **Published in** — Index, zero is average
- **Displayed as** — Index, zero is average
- **Transformation** — Served as published.
- **Classification** — reported, served as the source publishes it
- **Revisions** — moderate
- **Reference** — <https://fred.stlouisfed.org/series/NFCI>

**Why it is here.** The one authoritative financial-conditions index published by a Reserve Bank rather than a sell-side desk. Positive readings are tighter conditions, which is why its polarity is negative.

---

## 3. Fallback yield curve

If the Treasury file is unreachable and a FRED key is present, the curve is
assembled from the constant-maturity series: `DGS1MO` (1M), `DGS3MO` (3M), `DGS6MO` (6M), `DGS1` (1Y), `DGS2` (2Y), `DGS3` (3Y), `DGS5` (5Y), `DGS7` (7Y), `DGS10` (10Y), `DGS20` (20Y), `DGS30` (30Y).

This path is deliberately incomplete. FRED carries no constant-maturity series
for 1.5M, 2M, 4M, so the fallback curve has
11 points rather than
14. The missing tenors are absent from the chart, not
interpolated into it.

---

## 4. SEC EDGAR — reported financial statements

| | |
| --- | --- |
| **Source** | XBRL company facts, from the filings themselves |
| **Reference** | <https://www.sec.gov/os/accessing-edgar-data> |
| **Credential** | `SEC_USER_AGENT` — no key, but the SEC requires a descriptive User-Agent carrying contact details on every request |
| **Rate** | At or below ten requests a second, as the SEC states. The adapter runs at eight |
| **Classification** | Reported, except where marked |

Companies are located through the SEC's own published ticker index, never a
hand-written map, and addressed by CIK padded to ten digits.

### Normalisation

A filer's own XBRL tags are not a common vocabulary. Revenue appears as
`RevenueFromContractWithCustomerExcludingAssessedTax`, `Revenues`,
`SalesRevenueNet` and more, depending on the filer and the year. Each line
item below declares the concepts it accepts, in order, and a derivation where
the identity is definitional.

**A metric that resolves from none of them is unavailable.** It is never filled
with an economically different concept that happens to be present, and never
with zero. An empty cell is a true statement about what the filing contained.

| Line item | Preferred concept | Alternatives | Derivation |
| --- | --- | --- | --- |
| Revenue | `RevenueFromContractWithCustomerExcludingAssessedTax` | 6 accepted | — |
| Cost of revenue | `CostOfRevenue` | 4 accepted | — |
| Gross profit | `GrossProfit` | — | Revenue − cost of revenue |
| Research and development | `ResearchAndDevelopmentExpense` | 2 accepted | — |
| Selling, general and administrative | `SellingGeneralAndAdministrativeExpense` | 3 accepted | — |
| Operating expenses | `OperatingExpenses` | 2 accepted | — |
| Operating income | `OperatingIncomeLoss` | — | Gross profit − operating expenses |
| Depreciation and amortisation | `DepreciationDepletionAndAmortization` | 4 accepted | — |
| EBITDA | — | — | Operating income + depreciation and amortisation |
| Interest expense | `InterestExpense` | 4 accepted | — |
| Pre-tax income | `IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest` | 2 accepted | — |
| Income tax expense | `IncomeTaxExpenseBenefit` | 1 accepted | — |
| Net income | `NetIncomeLoss` | 3 accepted | — |
| Basic earnings per share | `EarningsPerShareBasic` | 1 accepted | — |
| Diluted earnings per share | `EarningsPerShareDiluted` | 2 accepted | — |
| Weighted average shares, basic | `WeightedAverageNumberOfSharesOutstandingBasic` | 1 accepted | — |
| Weighted average shares, diluted | `WeightedAverageNumberOfDilutedSharesOutstanding` | 1 accepted | — |
| Cash and equivalents | `CashAndCashEquivalentsAtCarryingValue` | 2 accepted | — |
| Short-term investments | `ShortTermInvestments` | 2 accepted | — |
| Accounts receivable | `AccountsReceivableNetCurrent` | 2 accepted | — |
| Inventory | `InventoryNet` | 2 accepted | — |
| Total current assets | `AssetsCurrent` | — | — |
| Total assets | `Assets` | — | — |
| Accounts payable | `AccountsPayableCurrent` | 2 accepted | — |
| Total current liabilities | `LiabilitiesCurrent` | — | — |
| Short-term debt | `LongTermDebtCurrent` | 4 accepted | — |
| Long-term debt | `LongTermDebtNoncurrent` | 2 accepted | — |
| Total debt | `DebtLongtermAndShorttermCombinedAmount` | — | Short-term debt + long-term debt |
| Total equity | `StockholdersEquity` | 1 accepted | — |
| Total liabilities | `Liabilities` | — | Total assets − total equity |
| Operating cash flow | `NetCashProvidedByUsedInOperatingActivities` | 1 accepted | — |
| Capital expenditure | `PaymentsToAcquirePropertyPlantAndEquipment` | 3 accepted | — |
| Free cash flow | — | — | Operating cash flow − capital expenditure |
| Stock-based compensation | `ShareBasedCompensation` | 2 accepted | — |
| Change in working capital | `IncreaseDecreaseInOperatingCapital` | 1 accepted | — |
| Dividends paid | `PaymentsOfDividendsCommonStock` | 2 accepted | — |
| Share repurchases | `PaymentsForRepurchaseOfCommonStock` | 2 accepted | — |

### Periods

| Period | What it is | Classification |
| --- | --- | --- |
| `FY` | A fiscal year, as the filer's own 10-K labels it | Reported |
| `Qn` | A discrete three-month quarter | Reported |
| `TTM` | Prior fiscal year + year to date − the same year to date a year ago | **Calculation** |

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
| Price | `latestTrade.p` — the last trade | Not the quote midpoint, which is where someone is willing to trade rather than where anyone did; not a bar close, which is a summary |
| Change | Last trade − `prevDailyBar.c` | "Up on the day" means against the previous session's close, not against today's open |
| Day range | `dailyBar` high and low, **only when that bar is the current trading day's** | A daily bar describes the session it belongs to. Attaching Friday's range to a Monday trade is silently wrong |
| Observation time | The trade's own timestamp | Not the retrieval time. Conflating them is what shows a Friday close on a Sunday as though it were happening now |

Where there is no previous close, no quote is produced. A change of zero would
be a claim, and the wrong one.

The quality label follows the observation rather than the feed. A real-time
feed only produces a real-time figure while the market is trading: the same IEX
print reads `LIVE · IEX` during its own session and `EOD · IEX` once that
session has ended. The number is identical; the claim about it is not.

### Feeds

The same endpoints serve three different data sources. They are not
interchangeable, and every figure records which one answered.

| Feed | Shown as | Delay | Coverage | Note |
| --- | --- | --- | --- | --- |
| `sip` | `LIVE · SIP` | None | consolidated | Consolidated US tape, real time. Every exchange, which is what a quoted price normally means. |
| `delayed_sip` | `DELAYED · SIP` | 15 minutes | consolidated | Consolidated US tape, delayed 15 minutes. Complete coverage, but not the current price. |
| `iex` | `LIVE · IEX` | None | single-venue | Real-time trades from the IEX exchange only — roughly 2% of US volume. A real print, but not the national last sale; on a thinly traded name it can differ materially from the consolidated price. |

Which one is requested follows from what the figure is for, and from what the
subscription covers:

| Intent | Used for | Free account | SIP subscription |
| --- | --- | --- | --- |
| `current` | A price on screen now | `iex` | `sip` |
| `context` | Chart history, previous closes | `delayed_sip` | `sip` |

No request is sent without a `feed` parameter. There is no endpoint that
reports what a subscription covers, so entitlement is learned by being refused:
SIP is attempted, a 403 mentioning a subscription or a feed is recorded, the
request is retried on the fallback feed and the real answer returned, and SIP
is not asked for again for six hours.

### Bars

| Timeframe | Bar interval | Lookback requested | Feed intent |
| --- | --- | --- | --- |
| 1D | 5Min | 4 days | `current` |
| 5D | 15Min | 9 days | `current` |
| 1M | 1Hour | 35 days | `context` |
| 6M | 1Day | 190 days | `context` |
| YTD | 1Day | 370 days | `context` |
| 1Y | 1Day | 380 days | `context` |
| 5Y | 1Week | 1835 days | `context` |
| MAX | 1Month | 7300 days | `context` |

The lookback exceeds the window on purpose: the extra bars supply the previous
close that anchors a 1D chart's baseline, and cover holidays and weekends
inside the range. Bars are split-adjusted. Anything outside the displayed
window is discarded after the baseline is taken.

### Not available from Alpaca

Index levels — the S&P 500, Nasdaq-100, Dow, Russell 2000 and VIX are licensed
products of S&P Dow Jones, Nasdaq, FTSE Russell and CBOE. Futures, rates and
FX are not equities. An ETF that tracks an index is not that index and is never
displayed under its name; `SPX`, `NDX`, `RUT`, `DJI`, `VIX`, `CL`, `GC`,
`US10Y` and `DXY` are refused by name.

Market-wide statistics — breadth, sector performance, the heat map and top
movers — are claims about the whole market, and the free tier has no
market-wide screener. Computing them from the 89 companies this application
follows would produce a different statistic wearing the same name. They stay
synthetic and labelled `DEMO`.

---

## 6. Index levels, volatility and reference prices — FRED

FRED is not a market-data vendor and this section does not pretend otherwise.
What it supplies is the **published daily close** of a handful of series that
are otherwise licensed and expensive. Every figure sourced here is `EOD`:
there is no code path that produces `live`, no market session is attached
(a London gold auction does not happen inside a Nasdaq session), and `asOf`
is the date FRED reports rather than the date we asked.

FRED posts a session's close on the **following business morning**. During
Monday's session the newest S&P observation is Friday's close, and the change
shown is Friday-against-Thursday — a true statement about a completed session,
not a stale statement about today. The provenance note says so in as many words.

| Series | Instrument | Published by | History available |
| --- | --- | --- | --- |
| `SP500` | S&P 500 Index | S&P Dow Jones Indices LLC | 10 years |
| `NASDAQ100` | Nasdaq-100 Index | Nasdaq OMX Group | 10 years |
| `NASDAQCOM` | Nasdaq Composite Index | Nasdaq OMX Group | 10 years |
| `DJIA` | Dow Jones Industrial Average | S&P Dow Jones Indices LLC | 10 years |
| `VIXCLS` | CBOE Volatility Index | CBOE | Full series |
| `DCOILWTICO` | WTI Crude Oil — Cushing spot | U.S. Energy Information Administration | Full series |
| `DTWEXBGS` | Nominal Broad U.S. Dollar Index | Board of Governors of the Federal Reserve System | Full series |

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
and the date it was struck. `open`, `high`, `low`, `volume` and
`dayRange` are absent rather than zero — they do not exist, and a zero would
suggest a failed fetch. Quality is `eod`, and there is no feed and no session.

The published (unadjusted) close is used rather than the distribution-adjusted
one: `adjClose` is right for computing a total return and wrong for
answering "what was the NAV on Tuesday", which is the number the fund published
and a brokerage statement shows.

**The provider is Tiingo**, live-verified on 2026-09-14 for the three funds the
verification script exercises — FXAIX, FSKAX and FZROX — which returned real EOD
NAVs dated 2026-09-11. That confirms those symbols on that account; it does not
confirm every Fidelity fund, and the provider abstraction stays for that reason.

It is unconfigured by default. Without `TIINGO_API_KEY` mutual funds report no
price at all, and a fund the provider does not carry reports none either. That
is deliberate: the demo engine has no mutual fund universe, and inventing a NAV
for a fund someone actually holds would produce a portfolio total wrong by an
amount nobody could see. `docs/MUTUAL_FUNDS.md` records the providers
considered and why.

**Current versus stale.** A fund strikes one NAV per trading day, so the newest
NAV on a Monday morning is Friday's — current, not stale. Staleness is measured
in *completed trading sessions* rather than elapsed time: two or more missed
strikes marks the row `stale`, one is within publication lag.

---

## 8. Instrument routing

LES | Markets decides what an instrument *is* before asking anyone what it is
worth. Routing is deterministic and total: every symbol resolves to exactly one
provider, decided by its class, with no "try the next source" fallthrough.

That ordering is the load-bearing part. An equity API answers for `SPY`,
`DIA` and `GLD` perfectly happily, and a router that discovered its source
by trying providers in turn would serve those answers under the labels
"S&P 500", "Dow Jones" and "Gold". Classifying first makes the refusal a
property of the symbol rather than an accident of which call failed.

| Symbol | Instrument | Class | What a price means | Route | Provider id |
| --- | --- | --- | --- | --- | --- |
| `SPX` | S&P 500 Index | index | Published daily level | FRED | `SP500` |
| `NDX` | Nasdaq-100 Index | index | Published daily level | FRED | `NASDAQ100` |
| `COMP` | Nasdaq Composite Index | index | Published daily level | FRED | `NASDAQCOM` |
| `DJI` | Dow Jones Industrial Average | index | Published daily level | FRED | `DJIA` |
| `RUT` | Russell 2000 Index | index | Published daily level | — | — |
| `VIX` | CBOE Volatility Index | volatility | Published daily level | FRED | `VIXCLS` |
| `CL` | WTI Crude Oil — Cushing spot | commodity | Published daily level | FRED | `DCOILWTICO` |
| `GC` | Gold — LBMA PM auction price | commodity | Published daily level | — | — |
| `DXY` | ICE U.S. Dollar Index | currency | Continuous last sale | — | — |
| `DTWEXBGS` | Nominal Broad U.S. Dollar Index | currency | Published daily level | FRED | `DTWEXBGS` |
| `US10Y` | U.S. 10-Year Treasury Par Yield | rate | Published daily level | U.S. Treasury | — |

Symbols not listed are classified by convention: five letters ending in X is a
US mutual fund ticker (FXAIX, FSKAX, VTSAX) and routes to the NAV provider;
anything else matching a US listing pattern is treated as a stock or ETF and
routes to Alpaca. A symbol matching neither is refused rather than assumed.

### What each instrument is not

The substitutions below are all *nearly* right, which is what makes them
dangerous — nothing looks wrong. Each is refused by name.

| Instrument | Is not |
| --- | --- |
| S&P 500 | SPY, IVV or VOO. Those are funds that track this index; they trade at their own prices, carry expense ratios, and are worth roughly a tenth of the index level. |
| Nasdaq 100 | The Nasdaq Composite (COMP), which covers every Nasdaq listing and sits at a different level, nor QQQ, which is a fund tracking this index. |
| Nasdaq Composite | The Nasdaq-100 (NDX), a 100-name subset at a different level. |
| Dow Jones | DIA, the fund that tracks it. |
| Russell 2000 | IWM, the fund that tracks it. |
| VIX | VIXY, VXX or UVXY. Those hold VIX futures and decay over time; they do not track the index level. |
| WTI Crude | The NYMEX front-month WTI futures contract, which is a dated contract with its own roll behaviour, nor USO, which is a fund holding those futures. |
| Gold | COMEX front-month gold futures, spot XAU/USD as quoted intraday, or GLD, which is a fund holding bullion. |
| Dollar (DXY) | The Federal Reserve's Broad Dollar Index (DTWEXBGS), which covers 26 currencies with annually updated weights and sits at a different level, nor UUP, a fund tracking DXY futures. |
| Broad Dollar | The ICE U.S. Dollar Index (DXY), which uses six currencies with weights frozen in 1973 and sits at a materially different level. |
| 10Y Treasury | The 10-year note's traded price, or a constant-maturity yield from a different vendor's curve. |

### Deliberate gaps

| Instrument | Why there is no source |
| --- | --- |
| Russell 2000 Index | FTSE Russell withdrew all 36 Russell series from FRED on 4 October 2019, and licenses index levels commercially. No free, redistribution-safe source exists. A licensed FTSE Russell feed, or a vendor that resells one, would be needed. IWM is not a substitute. |
| Gold — LBMA PM auction price | ICE Benchmark Administration withdrew its data from FRED — the daily LBMA Gold Price series went in January 2022 and the remaining history was removed in March 2025 at IBA's request. GOLDPMGBD228NLBM now returns HTTP 400 because the series no longer exists. FRED carries no daily gold price to replace it; the monthly IMF/World Bank commodity series is a different instrument at a different cadence and is not substituted here. A licensed LBMA or World Gold Council feed would be needed. GLD is not a substitute. |
| ICE U.S. Dollar Index | ICE licenses the index commercially and there is no free, redistribution-safe source. The Federal Reserve Broad Dollar Index is available under its own name (DTWEXBGS) and is a genuinely different index, so it is offered as a distinct instrument rather than substituted for this one. |

An unavailable instrument keeps its place on the ribbon and in tables, showing
an em dash with the reason on hover. Dropping the tile would quietly narrow what
a reader believes they are watching.

---

## 9. The market ribbon, instrument by instrument

| Tile | Symbol | What it actually is | Source | Provenance shown |
| --- | --- | --- | --- | --- |
| S&P 500 | `SPX` | The S&P 500 index level at the close, as published by S&P Dow Jones Indices and redistributed by FRED. A float-adjusted market-cap weighted index of 500 large US companies. | FRED `SP500` | `EOD · S&P Dow Jones Indices LLC` |
| Nasdaq 100 | `NDX` | The Nasdaq-100 index level at the close: the 100 largest non-financial companies listed on Nasdaq, modified market-cap weighted. Published by Nasdaq, redistributed by FRED. | FRED `NASDAQ100` | `EOD · Nasdaq OMX Group` |
| Russell 2000 | `RUT` | The Russell 2000 index level: the smallest 2,000 companies in the Russell 3000, market-cap weighted. Published by FTSE Russell. | — | `DEMO` / unavailable |
| Dow Jones | `DJI` | The Dow Jones Industrial Average at the close: 30 large US companies, price-weighted. Published by S&P Dow Jones Indices, redistributed by FRED. | FRED `DJIA` | `EOD · S&P Dow Jones Indices LLC` |
| 10Y Treasury | `US10Y` | The 10-year point on the U.S. Treasury daily par yield curve, published each business day by the Treasury from bid-side quotes at approximately 15:30 ET. | U.S. Treasury | `EOD · U.S. Treasury` |
| VIX | `VIX` | CBOE's Volatility Index at the close: 30-day expected volatility of the S&P 500, implied by SPX option prices, in annualised percentage points. Published by CBOE, redistributed by FRED. | FRED `VIXCLS` | `EOD · CBOE` |
| WTI Crude | `CL` | Cushing, Oklahoma WTI spot price FOB, US dollars per barrel, as assessed daily by the U.S. Energy Information Administration and redistributed by FRED. | FRED `DCOILWTICO` | `EOD · U.S. Energy Information Administration` |
| Gold | `GC` | The LBMA Gold Price PM auction result, US dollars per troy ounce, administered by ICE Benchmark Administration. Struck once daily in London at 15:00 BST. | — | `DEMO` / unavailable |
| Broad Dollar | `DTWEXBGS` | The Federal Reserve Board's nominal broad trade-weighted dollar index: the dollar against 26 partner currencies, weighted by each partner's share of US goods and services trade, reweighted annually. Index, January 2006 = 100. | FRED `DTWEXBGS` | `EOD · Board of Governors of the Federal Reserve System` |

---

## 10. Freshness

How long a retrieved value may be served before it is fetched again. The
governing question is not how fresh would be nice, but **how often does the
source actually publish**: caching a Treasury curve for five minutes does not
make it fresher, because the Treasury publishes it once a business day.

| Class | Window | Source cadence | Why |
| --- | --- | --- | --- |
| Quotes | 15 seconds | continuous during market hours | The only class where the source genuinely changes second to second. Short enough that a displayed price is current, long enough that a page with eight panels does not make eight identical requests. |
| Quotes, market closed | 10 minutes | not at all — the last print is final until the next session | Once the session has closed the last trade cannot change, so polling every fifteen seconds spends an entire rate-limit budget re-fetching a number that is settled. Ten minutes is enough to notice the next session opening. |
| Mutual fund NAV | 1 hour | once per business day, struck after the close | A fund computes its NAV once, in the evening, from that day's closing holdings. Polling it like an equity quote would make 240 requests a day against a number that changes once — and against a provider whose free tier is metered in requests per hour. An hour is short enough that the evening strike appears the same evening. |
| Index levels and daily fixings | 30 minutes | once per business day, published the following morning | FRED posts a session's close on the next business morning, so the value is settled and cannot change until then. Half an hour exists only so the morning publication appears without a restart — refetching faster returns an identical number. |
| Price history | 5 minutes | continuous, but only the last bar moves | Everything before the current bar is settled history. Only the most recent bar can change, and not by enough to matter inside five minutes. |
| Sectors, movers, breadth | 2 minutes | continuous during market hours | Aggregates over many instruments. They move, but a ranking that reshuffles every fifteen seconds is noise rather than information. |
| Treasury par curve | 30 minutes | once each business day, published around 18:00 ET | The Treasury publishes one file a day. Refetching more often than this returns the identical file; the half hour exists only so the evening publication appears without a restart. |
| Macro series | 1 hour | varies by series — see the per-series policy | A default for series whose release cadence is not declared. Where the registry knows the frequency, `macroSeriesTtl` is used instead. |
| Financial statements | 6 hours | quarterly, when a 10-K or 10-Q is filed | Statements change four times a year. Six hours means a filing appears the same day without asking the SEC for a multi-megabyte document on every page view. |
| Filing index | 1 hour | continuously, but any one company files rarely | EDGAR accepts filings through the day. An hour is responsive enough for an 8-K while keeping request volume proportionate to how often a given company actually files. |
| Headlines | 3 minutes | continuous | Headlines are only useful while they are current, and arrive in bursts. |
| Market briefing | 5 minutes | derived from everything above | Regenerated from whatever the other classes are currently serving. Shorter than its inputs would be pointless; longer would let it describe a market that has moved on. |
| Reference data | 1 days | occasionally — listings, delistings, index changes | Ticker indexes and instrument metadata. Stable for weeks at a time; a day is already conservative. |

A macro series is held for a window derived from its own release frequency
rather than a flat figure: daily 30 minutes, weekly 2 hours, monthly 6 hours, quarterly 12 hours.

`GET /api/system/cache` reports the active policy for every class and, for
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
same name, so those panels name their universe and stay `DEMO`.

Also absent: the Russell 2000 and the ICE U.S. Dollar Index, for the licensing
reasons in §8. See `docs/DATA_PROVIDERS.md` for what each slot would need to
go live.
