# Data dictionary

Every live public series LES | Markets uses, what it is, who publishes it, and
what — if anything — this application does to it before you see it.

> **Generated file.** `npm run docs` renders this from
> `src/providers/live/fredRegistry.ts` and `src/providers/live/treasury.ts`.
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

## 4. What is not here

Equity quotes, company fundamentals, news and AI commentary are served by the
demo engine in this build and are labelled `DEMO` wherever they appear. They
are not documented in this file because nothing in them is an observation of the
world. See `docs/DATA_PROVIDERS.md` for what each slot would need to go live.
