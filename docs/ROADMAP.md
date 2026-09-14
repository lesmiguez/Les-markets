# Roadmap

Ordered by what unblocks the most. Each phase states what it delivers, what it
depends on, and what already exists in the codebase to build on.

The principle throughout: **fewer things, done exceptionally**. Twenty
half-finished screens would be worth less than the five that work.

---

## Shipped — V1

**The terminal, the architecture, and honest data.**

- Premium application shell: sidebar, command bar, status bar, density control
- **Home** — market strip, Today's Read with ranked themes and typed claims,
  heat map, primary chart, indices, movers, news, yield curve, portfolio
  exposure, company entry
- **Market Pulse** — heat map at three granularities, sector table, breadth
- **Macro** — seven categories, Treasury par curve with 1D/1W/1M/1Y
  comparisons and derived spreads, ~30-series catalogue
- **Company Intelligence** — snapshot, full statements (annual / quarterly /
  TTM), valuation, quality of earnings, filings, news
- **Watchlists** — multiple persistent lists with valuation and thesis status
- **Portfolio** — lots → positions, summary, allocation
- **Teach Me** — twelve topics at three levels, reachable from any metric
- **Settings** — per-slot provider status with the reason each is not live
- Provider abstraction with visible degradation; deterministic demo engine;
  provenance through the data model; versioned persistence with migrations;
  responsive from 1920 to phone

---

## Shipped — Phase 1

**Authoritative public data, and a trust model that holds under failure.**

Three public sources, none of them paid, none of them scraped:

- **U.S. Treasury** — the daily par curve at all fourteen official tenors,
  with comparisons that resolve to real observation dates and four spreads
  computed as labelled calculations. A tenor the file does not carry is absent,
  never interpolated.
- **FRED** — 30 series behind a typed registry that is the only place in the
  codebase a FRED identifier may appear, each carrying its publishing agency,
  release schedule, units, seasonal adjustment, revision risk, transformation
  and an argument for its inclusion.
- **SEC EDGAR** — reported financial statements from XBRL company facts, with
  an explicit normalisation layer (preferred concepts, alternatives, legitimate
  derivations, sign conventions) and period disambiguation that will not put a
  nine-month figure in a quarterly column.

And the machinery around them:

- Five slot states — `live`, `stale`, `degraded`, `demo`, `unconfigured` —
  with last-known-good retention keyed per request, so a network blip serves
  the last real observation rather than a synthetic replacement
- Per-line reporting basis: which figures the filer reported and which are ours
- A freshness policy matched to how often each source actually publishes, with
  cache entries carrying provider, retrieval time, observation date and expiry
- `docs/DATA_DICTIONARY.md`, generated from the code and checked by a test
- `npm run verify:live` to confirm every source still serves what we expect

---

## Phase 2 — Real data, and comparison

*The single highest-value phase: everything downstream is more useful against
reported figures than against synthetic ones.*

### 2.1 Fundamentals from SEC company-facts — *shipped in Phase 1*

Delivered: the company-facts adapter, concept normalisation across taxonomies
and filer variations, period disambiguation, and full reported history.

What remains of the original scope:

- **Surface restatement history.** The current view of a period is served —
  the most recently filed value, with its accession — but a reader cannot yet
  see that a figure *was* restated, or by how much. The data to show it is in
  the index; the interface for it is not built.
- **Coverage beyond the common case.** The concept rules are written for
  operating companies. Banks, insurers and REITs tag differently and will
  produce more unavailable cells until rules are added for them.

### 2.2 Market data — *shipped in Phase 2 / 2B, live-verified*

Nine sources verified against production on 2026-09-14, zero live-source
failures:

- **Alpaca** — US stocks and ETFs, `LIVE · IEX` on the free tier, no SIP
  entitlement. Split-adjusted history; extended-hours sessions handled.
- **FRED** — daily published closes for the S&P 500, Nasdaq-100, Nasdaq
  Composite, Dow, VIX, WTI and the Fed broad dollar index, all `EOD`.
- **Tiingo** — mutual fund NAV, verified for FXAIX, FSKAX, FZROX.
- **U.S. Treasury** — the par yield curve, 14 tenors, and the 10-year tile.
- **SEC** — ticker index and company facts.

Two ribbon instruments have **no legitimate source** and say so rather than
showing a proxy: the Russell 2000 (FTSE Russell withdrew its series from FRED in
2019) and gold (ICE Benchmark Administration withdrew the LBMA price series).
Both are documented in [DATA_DICTIONARY.md](DATA_DICTIONARY.md) §8.

Market-wide statistics — breadth, sectors, the heat map, movers — remain
synthetic and name their universe, because no configured source covers the US
market.

### 2.3 Compare

The comparison workspace. Every metric it needs is implemented and tested
already (`src/calc/metrics.ts`); what is missing is the interface and
point-in-time history.

- Three to six companies on normalised terms
- Answer the actual questions: cheapest, highest-quality earnings, most
  improved margins, cheapest against its own history, best business ignoring
  valuation
- Separate the business-quality question from the valuation question, because
  conflating them is how good businesses get bought at bad prices
- Saved comparison sets — the schema already stores them

### 2.4 Portfolio analytics

- Time-weighted and money-weighted returns
- Realised and unrealised gains with lot-level tax treatment
- Dividend income tracking and forward yield
- Benchmark comparison

---

## Phase 3 — Research, screening, and grounded AI

### 3.1 Filing intelligence

- Full document retrieval and section navigation (Item 1A, Item 7, notes)
- **Grounded summarisation only** — the model summarises retrieved text and
  never asserts filing language it has not been given
- Diff against the prior filing: changed risk factors, changed MD&A language.
  *What was removed is usually more informative than what was added.*
- Form 4 insider activity

### 3.2 Research notebook

- Thesis, bull/base/bear, catalysts, risks, valuation, open questions, notes
- Revision history viewer — the append-only log already exists in the store
- Link a thesis to the figures it rests on, so a change in those figures
  surfaces the thesis

### 3.3 Screeners

- Combined fundamental screens across growth, quality, leverage and valuation
- Screens stated the way an analyst states them
- Saved screens with entry/exit tracking over time — *what left the screen is
  the interesting half*
- Requires bulk fundamentals (2.1) and server-side execution

### 3.4 AI orchestration

- Model provider implementing `AIProvider`
- Retrieval over market data, macro, fundamentals, filings, portfolio and
  research notes
- The contract is already enforced by the interface: grounded context in,
  typed claims out, no metric a deterministic function can produce
- Teach Me connected to the live environment — *why this number moved today,
  given what else moved*

### 3.5 Calendar and alerts

- Earnings dates, economic releases with consensus, Treasury auctions
- Alert rules on price, valuation, macro levels and quality signals
- Thesis-linked alerts: tell me when something bears on what I wrote
- Background evaluation and delivery outside the terminal

---

## Phase 4 — Analytical depth

### 4.1 Portfolio intelligence

Beyond observation into estimation — and every output must distinguish
*observed data*, *historical relationship*, *model estimate* and *interpretation*.

- Factor exposure, interest-rate and commodity sensitivity, cyclicality
- Concentration by sector, name, factor and valuation

### 4.2 Stress testing

Scenarios — recession, oil to $120, ten-year to 5.5%, inflation to 5%, 200bp of
cuts, dollar surge, AI capex slowdown.

**These are not forecasts and must not be presented as such.** The output is
directional exposure, historical sensitivity with its estimation window, the
positions most affected, and the confidence and limitations of each estimate.
A scenario tool that outputs a single number is worse than none.

### 4.3 Historical scenario analysis

- "Show me the last five periods when the curve looked like this"
- Pattern matching on curve shape, spread levels and cross-asset relationships
- Honest about sample size: there have been roughly eight clean cycles since
  1970, and any confident statistical claim is being made on single-digit
  degrees of freedom

### 4.4 Valuation

- DCF with explicit assumptions and sensitivity tables
- Reverse DCF — *what does today's price imply you must believe?*, usually the
  more useful direction
- Multiple-based valuation against a company's own history

### 4.5 Thesis-change detection

- Detect when new information materially affects a stated thesis
- State direction and magnitude; never rewrite the user's thesis
- Preserve history always

---

## Phase 5 — Ambient intelligence

Deliberately last. Each item depends on everything above being trustworthy.

- Personal morning briefing, generated pre-open from the user's actual holdings
  and watchlists
- Push and email delivery
- Cross-asset intelligence: relationships across equities, rates, credit,
  commodities and FX
- A historical relationship engine with stated estimation windows and stability
- Multi-step research workflows

---

## Deliberately not planned

| Not doing | Why |
| --- | --- |
| Order execution | This is a research terminal. Execution belongs at a broker |
| Real-time streaming quotes | Expensive, licence-heavy, and no better for research than delayed data |
| Social / sentiment feeds | Noise at this time horizon |
| Technical-analysis indicator library | Out of scope for a fundamental workspace |
| Mobile-first redesign | Desktop is the product; phone is an intentionally simplified companion |
| Multi-user accounts | Single-user by design. Multi-user means authentication, authorisation and an audit trail — a different product |
| Scraping any provider | Breaks without notice, usually violates terms, and fails the day it matters |

---

## Standing principles

Any future work is held to these:

1. **Code calculates, AI interprets.** No model is asked for a number
   arithmetic can produce.
2. **Provenance is not optional.** A value without a source does not reach a
   screen.
3. **Degradation is visible.** Stale is labelled stale, demo is labelled demo,
   degraded is its own state.
4. **Uncertainty is stated.** A model estimate is never rendered as a
   measurement.
5. **Fewer things, done exceptionally.**
