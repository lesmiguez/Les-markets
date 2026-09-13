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
  309 tests; responsive from 1920 to phone

---

## Phase 2 — Real data, and comparison

*The single highest-value phase: everything downstream is more useful against
reported figures than against synthetic ones.*

### 2.1 Fundamentals from SEC company-facts

The best first integration: free, authoritative, no licence question.

- XBRL company-facts adapter implementing `FundamentalsProvider`
- Concept mapping across taxonomies and filer variations — the real work
- Restatement handling: report as-filed, flag where a period was restated
- Full reported history rather than a vendor's truncated window

**Unblocks:** genuine quality-of-earnings review, screening, comparison against
a company's own history.

### 2.2 Equity market data

- A vendor adapter (see [DATA_PROVIDERS.md](DATA_PROVIDERS.md) for the
  comparison). Delayed data is acceptable and must be labelled `delayed`.
- Corporate-action adjustment, so a split does not read as a crash
- Extended-hours handling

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
