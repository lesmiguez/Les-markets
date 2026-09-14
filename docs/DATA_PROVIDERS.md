# Data providers

How data reaches the terminal, which sources are legitimate for which purpose,
and what each one costs — in money and in licence terms.

**The governing rule:** no paid service is contacted unless you configure it
yourself. Where a capability genuinely requires a commercial licence, this
document says so rather than quietly adding a dependency or reaching for a
scraper.

**If you are setting this up rather than changing it**, read
[LIVE_DATA_SETUP.md](LIVE_DATA_SETUP.md) instead — same ground, written for
someone who does not work with code.

---

## 0. Live verification status

Last full run of `npm run verify:live` against production, from the owner's
machine with real credentials — **2026-09-14, nine sources verified, zero live-
source failures.**

| Source | Result |
| --- | --- |
| U.S. Treasury par curve | 175 rows, latest 2026-09-11, 14 tenors, 2s10s 0.33pp |
| FRED macro series | 30 registered series all resolve |
| SEC ticker index | 10,426 tickers, AAPL → 0000320193 |
| SEC company facts (AAPL) | 10 annual, 12 quarters, TTM logic succeeded |
| SEC company facts (CAT) | 10 annual, 12 quarters, TTM logic succeeded |
| Alpaca market data | Market open, free tier, `LIVE · IEX` single-venue, no SIP entitlement |
| FRED reference prices | 7/7 — S&P 500, Nasdaq-100, Nasdaq Composite, Dow, VIX, WTI, Broad Dollar |
| Mutual fund NAV | 3/3 — FXAIX 266.59, FSKAX 210.86, FZROX 26.71, all NAV 2026-09-11 |
| Instrument routing | alpaca, fred, nav, treasury configured; RUT and GC intentionally unsourced |

Re-run it after adding a key, and after any upstream announces a change. It
never prints a credential.

---

## 1. Slots

Six provider slots resolve independently. Running live macro data alongside
synthetic equities is a normal configuration, not a broken one.

| Slot | Serves | Status in this build |
| --- | --- | --- |
| `market` | Quotes, price history, sectors, movers, heat map, breadth | **Partly live, four routes.** Alpaca for US stocks and ETFs; FRED for index closes, VIX, WTI and gold; Tiingo for mutual fund NAV; the Treasury curve for the 10-year. Market-wide statistics stay demo — see §3 |
| `fundamentals` | Statements, valuation multiples, profiles | **Live-ready: SEC company facts.** Statements are real; multiples need a price source |
| `macro` | Treasury curve, macro catalogue | **Live-ready: FRED + U.S. Treasury** |
| `news` | Headlines and related securities | **Demo.** Needs a licensed feed |
| `filings` | 10-K, 10-Q, 8-K, DEF 14A, Form 4 | **Live-ready: SEC EDGAR** |
| `ai` | Market briefing, command bar | **Rule-based.** Deterministic and grounded |

Each slot is configured by `LES_PROVIDER_<SLOT>`:

- `auto` (default) — live when credentials are present, otherwise demo
- `live` — require the live adapter
- `demo` — pin to the demo engine

Settings → Data providers shows, per slot, the mode, the reason it is not live,
and the exact configuration change that would fix it.

---

## 2. Turn on what is already built

### Macro — FRED + U.S. Treasury

The two that need almost nothing.

```bash
# https://fredaccount.stlouisfed.org/apikeys — free, instant
FRED_API_KEY=your_key_here
TREASURY_ENABLED=true
```

**Treasury** publishes the daily par yield curve itself, in the public domain,
with no key. It is the *primary* source — FRED redistributes the same numbers a
step removed — so the registry composes them: Treasury serves the curve, FRED
serves everything else.

**FRED** redistributes BLS, BEA, Census and Federal Reserve releases with
stable identifiers and consistent vintaging. Attribution is required and is
rendered in Settings.

Two things the adapter does that a naive one would not:

- **Transformations happen in the adapter.** FRED serves CPI as an index level;
  "CPI was 2.7%" is a year-over-year transformation of that level. Doing it at
  the boundary keeps units honest end to end, and the resulting figure is
  marked `calculated` with its formula attached rather than passed off as
  reported.
- **The curve is assembled from constant-maturity series**, because FRED has no
  curve endpoint, and comparison dates resolve to the latest observation at or
  before the target — markets are closed on many calendar days.

- **One registry names every series.** `src/providers/live/fredRegistry.ts` is
  the only file in the codebase that may contain a FRED identifier, and a test
  fails if one appears in the adapter or in a view. Each entry carries the
  publishing agency, the release schedule, source and display units, seasonal
  adjustment, revision risk, the transformation applied, and an argument for why
  the series is in the product at all.

> **`docs/DATA_DICTIONARY.md` documents every live public series**, and is
> generated from that registry by `npm run docs`. A test fails if the two have
> drifted, so a series cannot enter the product undocumented. A wrong identifier
> fails loudly with a 404, which is the desired behaviour — it never silently
> serves the wrong series — but the dictionary is where to check first.

**Not available through FRED:** the ISM Manufacturing and Services PMIs are not
redistributable and need a licensed source. They are in the demo catalogue and
marked accordingly.

### Market data — Alpaca

```bash
# https://app.alpaca.markets — API Keys section
ALPACA_API_KEY_ID=
ALPACA_API_SECRET_KEY=
```

US stocks and ETFs only, and the slot says so: Settings reports the market slot
as `LIVE · IEX` (or `DELAYED · SIP`, or `LIVE · SIP`) together with the scope
it covers, because "live" on its own would overstate it.

Which feed is used follows from the subscription, discovered by being refused:
the adapter asks for SIP, records a 403, falls back, and does not ask again for
six hours. Nothing is configured. Full detail, including what deliberately
stays synthetic and why, is in [ALPACA_MARKET_DATA.md](ALPACA_MARKET_DATA.md).

No orders are ever placed. The adapter reads `/v2/stocks` and nothing else.

### Index levels, volatility and reference prices — FRED

No extra configuration: the same `FRED_API_KEY` that serves the macro screens
also supplies the daily published closes behind the market ribbon.

| Ribbon tile | Series | Publisher |
| --- | --- | --- |
| S&P 500 | `SP500` | S&P Dow Jones Indices |
| Nasdaq 100 | `NASDAQ100` | Nasdaq OMX |
| Dow Jones | `DJIA` | S&P Dow Jones Indices |
| VIX | `VIXCLS` | CBOE |
| WTI Crude | `DCOILWTICO` | U.S. Energy Information Administration |
| Broad Dollar | `DTWEXBGS` | Federal Reserve Board |

Every one is `EOD`, never `live`: FRED posts a session's close on the following
business morning, so during a session these are the previous close and the
provenance note says so. No market session is attached — a London gold auction
does not happen inside a Nasdaq session.

Three tiles have **no source at all** and say so rather than showing a proxy:

- **Russell 2000** — FTSE Russell withdrew all 36 Russell series from FRED on
  4 October 2019 and licenses index levels commercially. IWM is not a substitute.
- **Gold** — ICE Benchmark Administration withdrew its data from FRED: the daily
  LBMA Gold Price series in January 2022, the remaining history in March 2025.
  `GOLDPMGBD228NLBM` now returns **HTTP 400** — the series no longer exists.
  FRED has no daily gold price to replace it, and the monthly IMF/World Bank
  commodity average is a different instrument at a different cadence, so it is
  not substituted. GLD is not a substitute either.
- **ICE U.S. Dollar Index (DXY)** — licensed by ICE. The Federal Reserve's Broad
  Dollar Index is a genuinely different index (26 currencies against six,
  reweighted annually against weights frozen in 1973), so it appears under its
  own name rather than standing in for DXY.

### Mutual fund NAV — Tiingo

```bash
# https://www.tiingo.com — free tier is sufficient
TIINGO_API_KEY=
```

**Live-verified 2026-09-14** for the three funds the verification script
exercises — FXAIX, FSKAX and FZROX — which returned real EOD NAVs for
2026-09-11. That establishes coverage for those symbols on that account, not for
every Fidelity fund; any other fund is an open question until asked, which is
why the provider abstraction stays.

Unconfigured by default. Without a key mutual funds report no price rather than
a fabricated one. Full provider comparison in
[MUTUAL_FUNDS.md](MUTUAL_FUNDS.md).

### Filings — SEC EDGAR

```bash
SEC_USER_AGENT="Your Name Personal Research (you@example.com)"
```

Free and authoritative. The SEC requires two things, and the adapter honours
both rather than working around them: a descriptive User-Agent with contact
details on every request, and a rate at or below ten per second (the adapter
uses a token bucket at eight).

The ticker→CIK map is fetched once and cached for a day, because EDGAR is
addressed by CIK and users think in tickers. It comes from the SEC's own
published index rather than a hand-written list, which would be wrong within a
month and wrong silently.

With this set, the Filings tab shows real filings with working links to the
primary documents.

### Fundamentals — SEC company facts

The same `SEC_USER_AGENT`, the same client, the same rate limiter. Setting it
turns on **both** slots: reported financial statements replace the synthetic
ones, with each line item traceable to the filing it came from.

What it does **not** turn on is valuation. Every multiple on that panel is a
ratio of a share price to a reported figure, and there is no price source in
this build. The panel says so rather than dividing real earnings by a demo
price — a hybrid that would be neither reported nor synthetic while looking
like both.

`docs/DATA_DICTIONARY.md` documents the normalisation: which XBRL concepts each
line item accepts, which figures are derived rather than reported, and how
fiscal years, quarters, year-to-date windows and the trailing twelve months are
told apart.

### Checking that it works

```bash
npm run verify:live
```

Contacts each configured source once — the Treasury file, every registered FRED
series, the SEC ticker index, and two companies' worth of company facts — and
reports whether each still serves what the adapters expect. Nothing is written
and no credential is printed.

This is the half the test suite cannot cover. The tests run against fixtures on
purpose: the edge cases they defend against (a missing 1.5-month Treasury
column, a nine-month year-to-date figure sharing an end date with a quarter)
occur on specific historical dates and cannot be summoned from a live endpoint.
What `verify:live` adds is that the endpoints are still where we think they
are, and that the keys work.

Run it after adding a key, and after any upstream announces a change.

---

## 3. Equity pricing

This is the genuinely hard one, and the reason nothing ships enabled. Note what
it blocks: not just the price on the chart, but every valuation multiple, since
each one is a ratio of a price to a reported figure.

**There is no free, real-time, redistribution-safe US equity feed.** Exchanges
licence their data; vendors that resell it pass the terms through. The options
below differ in what they permit as much as in what they cost, and the licence
is usually the deciding factor.

| Source | Cost | Data | Licence reality |
| --- | --- | --- | --- |
| **Alpaca** | Free tier; ~$99/mo for SIP | US stocks and ETFs: trades, quotes, bars | **Wired up; see §2.** Free tier gives real-time IEX and 15-minute consolidated SIP. No index, futures or FX data at any tier |
| **FRED** | Free | Daily closes for the S&P 500, Nasdaq-100, Dow, VIX, WTI, LBMA gold, Fed broad dollar | **Wired up; see §2.** EOD only, published next business morning. S&P Dow Jones caps redistributed history at 10 years. No Russell series since 2019 |
| **Tiingo** | Free (non-commercial); ~$30/mo personal | ~33,000 US mutual funds and CEFs, NAV to the 1970s | **Wired up and live-verified; see §2.** Confirmed serving EOD NAV for FXAIX, FSKAX and FZROX on the free tier |
| **EODHD** | Free 20 calls/day; from ~$60/mo | 20,000+ US funds with NAV and fundamentals | Viable second choice for mutual funds; see MUTUAL_FUNDS.md |
| **SEC `companyfacts`** | Free | Reported financials, XBRL, full history | Public domain. **Statements only — no prices.** Already wired up; see §2 |
| **IEX (DEEP/TOPS)** | Free tier | IEX-only trades and quotes | Real, but a single venue — not consolidated tape. Fine for a sanity check, not for valuation |
| **Nasdaq Data Link** | Free and paid tables | EOD prices, fundamentals | Per-table licences; some prohibit redistribution. Read the specific table's terms |
| **Polygon.io** | ~$30–200/mo | Consolidated tape, delayed to real-time, fundamentals | Clear personal-use tiers. The most common fit for a build like this |
| **Alpha Vantage** | Free tier, paid above | EOD and intraday, fundamentals | Free tier is heavily rate-limited; usable for a watchlist, not a screener |
| **Tiingo** | ~$10–50/mo | EOD, fundamentals, news | Personal tier is inexpensive and explicit about what it covers |
| **Financial Modeling Prep** | ~$20–60/mo | Prices, statements, estimates | Broad coverage; verify statement quality against the filings before relying on it |
| **Bloomberg / Refinitiv / FactSet** | Institutional | Everything | Terminal licences generally prohibit this kind of application entirely |

### What is deliberately not done

- **No scraping.** Not of Yahoo, not of Google, not of a broker's undocumented
  endpoints. It breaks without notice, it usually violates terms, and building
  a research process on it means the process fails the day it matters.
- **No undocumented endpoints**, even where they are widely used.
- **No "free" provider whose terms forbid the use.** Free and permitted are
  different questions.
- **No ETF standing in for an index.** SPY is not the S&P 500, QQQ is not the
  Nasdaq-100, and DIA is not the Dow. Index levels are licensed products; where
  one is not licensed, the tile stays `DEMO` rather than showing a tracking
  fund under the index's name.
- **No market-wide statistic computed from a watchlist.** Breadth, sector
  performance, the heat map and "top movers" are claims about the whole market.
  Deriving them from the 89 companies this application follows would produce a
  different statistic wearing the same name.

### Adding a vendor

1. Write `src/providers/live/<vendor>.ts` implementing `MarketDataProvider`.
   The interface is in `src/providers/types.ts`.
2. Translate into the domain model at the boundary — vendor field names, units
   and sign conventions stop there.
3. Attach honest provenance. A fifteen-minute feed is
   `quality: 'delayed', delayMinutes: 15`. Never `live`.
4. Throw `ProviderError` with a `code`, a `message` and an `impact` describing
   what the user loses. The registry handles the rest.
5. Register it in `resolveMarket()` in `src/providers/registry.ts`.
6. Set `MARKET_DATA_VENDOR` and `MARKET_DATA_API_KEY` in `.env`.

Nothing in `src/views/`, `src/panels/` or `src/calc/` changes.

A useful first integration is **SEC `companyfacts` for fundamentals**: free,
authoritative, no licence question, and it replaces synthetic statements with
reported ones. Prices can stay demo while that is validated — the slots are
independent.

---

## 4. News

```bash
NEWS_VENDOR=your_vendor
NEWS_API_KEY=...
NEWS_BASE_URL=...
```

Provider-agnostic by design. Supply a licensed feed; the application does not
scrape publishers.

The demo provider generates headlines from the same world state that drives
prices — so the news column agrees with the tape — and attributes every item to
**"LES Demo Wire"**, a service that does not exist. Putting synthetic copy
under a real publisher's name would be fabrication, and no amount of DEMO
badging would make it acceptable.

---

## 5. The AI slot

```bash
ANTHROPIC_API_KEY=...
LES_AI_MODEL=claude-sonnet-5
```

**Setting this does not yet change behaviour.** The orchestration layer is
Phase 3, and Settings says so rather than implying the key enabled something.

The contract the model provider will be held to is already in the code:

- It receives a **grounded context** assembled by the server from the other
  providers. It cannot reach a provider itself. That is the mechanism that
  stops it inventing market data.
- It may not compute a metric this codebase computes deterministically.
  `src/calc/` is the authority on every number.
- Output is typed as claims — `fact`, `calculation`, `interpretation`,
  `hypothesis` — and the interface renders the type. A `fact` must carry the
  provenance that grounds it.
- If the data needed to answer is not in the context, the correct answer is
  that it is not available.

The V1 rule-based engine already satisfies this contract, which is why swapping
in a model is an implementation change rather than a redesign.

---

## 6. Demo data

The fallback for every slot. Deterministic, internally consistent, and
labelled everywhere.

**What makes it worth having** is coherence, not volume. One market factor
drives the session; each instrument is that factor scaled by its beta plus an
idiosyncratic move; sector performance is the weighted aggregate of its
constituents; the index is the weighted aggregate of everything; the yield
curve and the rates catalogue are anchored to the ten-year on the market strip;
and company operating cash flow is derived from the accrual statements rather
than generated separately.

Those invariants are asserted in `tests/providers.test.ts`. They are what makes
the quality-of-earnings module meaningful on demo data: when receivables build
faster than revenue, cash conversion genuinely falls, because the same numbers
produced both facts.

**How it is labelled:**

- a DEMO badge in the status bar with the count of synthetic slots
- a provenance chip on values, opening the full derivation chain
- `quality: 'demo'` on every provenance record
- `isDemo()` propagating through calculation, to any depth
- a note on the Settings screen stating that no decision should rest on it

Reference data — ticker, company name, sector, industry — is factual. Every
*number* is synthetic.

---

## 7. Reliability and caching

Server-side TTLs (`.env`):

```bash
CACHE_TTL_QUOTES=15
CACHE_TTL_SERIES=300
CACHE_TTL_MACRO=3600
CACHE_TTL_NEWS=180
CACHE_TTL_FILINGS=3600
```

The cache coalesces concurrent requests for the same key, which matters more
than the TTL: the home page asks for eight things at once and several derive
from the same upstream call, so a rate-limited provider sees one request rather
than a burst.

`src/providers/live/http.ts` handles timeouts, retry with backoff on 5xx,
`Retry-After` on 429, and a token-bucket rate limiter.

When a live provider fails, the registry substitutes demo data and marks the
response **`degraded`** — distinct from both `live` and `demo` — which surfaces
in the status bar and Settings with the last error. Serving synthetic data
unlabelled would be the worst available outcome.

---

## 8. Secrets

- Read only by the server process, in `server/env.ts`.
- Never sent to the browser. The browser talks only to same-origin `/api`.
- Never logged. Failures log the route and the message, not the request.
- Settings reports **presence only** — a boolean per key, never a value. This
  is asserted in `tests/api.test.ts`.
- Never present in an error message. A provider failure is shown in the
  interface as a degradation reason, so every message — including an upstream
  response body and the text of a network error — passes through `scrub` before
  it leaves the adapter.
- Never in browser-delivered JavaScript. `tools/build-artifact.mjs` refuses to
  emit a bundle containing a credentialed host or a credential header, and
  `tests/artifact.test.ts` searches every built file in `dist/` and `artifact/`
  for both.
- `.env` is git-ignored; `.env.example` documents every variable with no values.

---

## 9. Attribution

Required attributions are rendered in Settings → Data providers from each
adapter's `identity.attribution`:

- **FRED** — "Data retrieved from FRED®, Federal Reserve Bank of St. Louis."
- **U.S. Treasury** — "Daily Treasury Par Yield Curve Rates, U.S. Department of
  the Treasury."
- **SEC EDGAR** — "Filing data from the U.S. Securities and Exchange Commission."
- **Alpaca** — "Market data provided by Alpaca Markets."
- **Tiingo** — "Mutual fund NAV data provided by Tiingo."

Index levels redistributed through FRED are attributed to their originating
publisher — S&P Dow Jones Indices, Nasdaq OMX, CBOE, the EIA, ICE Benchmark
Administration — rather than to FRED, which is the pipe rather than the
author.

Any vendor you add should declare its own, and its `termsUrl`.
