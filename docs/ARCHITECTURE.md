# Architecture

How LES | Markets is built, and why each significant decision was made that
way. Where a decision has a real cost, the cost is stated.

---

## 1. The shape of the system

```
┌─────────────────────────────────────────────────────────────────────┐
│ Browser                                                             │
│                                                                     │
│  src/views/        screen composition                               │
│  src/panels/       reusable data panels (strip, heat map, curve…)    │
│  src/components/   panel, states, provenance, claims, Teach Me       │
│  src/charts/       bespoke SVG: price, sparkline, curve, treemap     │
│  src/core/         signals, DOM, router, formatting, async resources │
│  src/calc/         deterministic financial mathematics               │
│  src/persistence/  versioned local storage with migrations           │
│  src/providers/client.ts  ── the only thing that makes a request     │
└───────────────────────────────┬─────────────────────────────────────┘
                                │  /api/*   (same origin, no keys)
┌───────────────────────────────▼─────────────────────────────────────┐
│ Server — node:http, no framework                                    │
│                                                                     │
│  server/index.ts   routing, validation, security headers            │
│  server/env.ts     the only reader of secrets                       │
│  server/cache.ts   TTL cache with request coalescing                │
│  src/providers/registry.ts   slot resolution and degradation        │
└───────────────────────────────┬─────────────────────────────────────┘
                                │
      ┌─────────────────────────┼──────────────────────────┐
      ▼                         ▼                          ▼
  demo engine              live adapters             vendor adapters
  (deterministic,          FRED, Treasury,           (none enabled;
   always available)       SEC EDGAR                  see DATA_PROVIDERS)
```

The browser never holds a credential and never contacts a vendor. That is not
only a security property — it is what makes the provider abstraction real,
because the swap happens on one side of a boundary the UI cannot see across.

---

## 2. No dependencies

The project has an empty `dependencies` and an empty `devDependencies`.

**Why.** A dense financial interface is precisely the case where a general
framework earns least. The two hardest things here are a table that stays
aligned at eleven columns and a chart that redraws on a crosshair move; both
are direct-DOM problems. Beyond that: a personal terminal holding portfolio
data benefits from having no transitive supply chain, and an interface with no
component library cannot accidentally look like one.

**What it costs.** The reactive core, the router, the chart engine, the CSV
parser and the HTTP server are ours to maintain. That is a real ongoing cost
and it is the correct thing to weigh against the above.

**What makes it practical.** Node 22 supplies TypeScript type stripping, a test
runner, `fetch` and `node:http`. Bun is used purely as a build-time bundler.
`types/node-runtime.d.ts` declares — by hand — exactly the Node surface the
server uses, which doubles as an inventory: if that file grows, the server has
taken on a new runtime dependency, and that should be deliberate.

---

## 3. The reactive core

`src/core/signal.ts`, about 200 lines.

```ts
const price = signal(142.30)
const value = computed(() => price() * shares())
effect(() => { node.data = fmtPrice(price()) })   // touches one text node
```

Push-based with dynamic dependency tracking. No virtual DOM: `h()` builds real
elements once and reactive bindings update the specific attribute or text node
that changed. For a screen that repaints prices on a timer, that is both
simpler and faster than diffing.

**Ownership is separate from tracking.** `createRoot()` owns everything
reactive created inside it — effects, timers, observers — so a view unmounts
cleanly. It also *detaches from dependency tracking*, and that second property
is load-bearing:

> Building a view inside the router's effect reads many signals. Without
> detaching, those reads subscribe the *router* effect, so the first data
> arrival re-runs it, which disposes and rebuilds the view, which reads again —
> an unbounded rebuild loop. It presents as a permanently blank panel and a
> page that never goes network-idle.

That bug existed during development and is now pinned by a regression test in
`tests/reactive.test.ts` ("does NOT subscribe the enclosing effect to what it
reads").

Effects are also isolated: one that throws is logged and the flush continues,
so a broken panel cannot freeze the terminal. The flush loop has a pass limit
so a cyclic write cannot hang the tab.

---

## 4. Asynchronous data and failure

`src/core/async.ts` — every panel owns a `Resource`:

```
idle → loading → ready
               ↘ error
```

Three behaviours matter more than the state machine:

- **A refresh over existing data keeps the data on screen.** A panel that
  empties itself every poll is unusable for watching a market.
- **A failed refresh keeps the last value and marks it stale**, with a banner
  saying how old it is. Old data presented as current is the failure mode this
  application is built to avoid.
- **Panels fail independently.** A dead news feed does not blank the cockpit.

`createResource` pauses polling on a hidden tab, refreshes on return, aborts
superseded requests, and ignores out-of-order responses by generation number.

---

## 5. Provenance

`src/domain/provenance.ts`.

```ts
interface Provenance {
  provider: string          // 'FRED', 'SEC EDGAR', 'LES Demo Engine'
  source: string            // series id, accession number, symbol
  retrievedAt: string       // when we fetched it
  asOf: string              // the instant it describes
  quality: 'live' | 'delayed' | 'eod' | 'estimated' | 'calculated' | 'demo'
  formula?: string          // for calculated values
  derivedFrom?: Provenance[]
}
```

You cannot construct a value without saying where it came from. Two consequences:

- `calculated()` attributes derived figures to *this application*, records the
  formula, keeps every input, and takes the **oldest** input as its `asOf` — a
  derived figure is only as current as its stalest input.
- `isDemo()` walks the derivation tree, so a metric computed from synthetic
  inputs is itself flagged synthetic however many layers deep. Tested in
  `tests/provenance.test.ts`.

Freshness budgets differ by kind: a live quote is stale in two minutes, a
monthly CPI print is fresh for weeks.

---

## 6. Providers

Six interfaces in `src/providers/types.ts`: `MarketDataProvider`,
`FundamentalsProvider`, `MacroDataProvider`, `NewsProvider`, `FilingsProvider`,
`AIProvider`. The application is written against these and never against a
vendor.

Every adapter must (a) translate into the domain model — vendor field names,
units and sign conventions stop at the adapter boundary — and (b) attach honest
provenance. A fifteen-minute feed says `delayed` with `delayMinutes: 15`. It
never says `live`.

### Slot resolution and visible degradation

`ProviderRegistry` resolves each slot independently from configuration, so live
macro alongside demo equities is a normal state, not a broken one. Every call
goes through `execute()`, which returns an envelope:

| mode | meaning |
| --- | --- |
| `live` | a real provider answered |
| `demo` | no live provider is configured; the reason is attached |
| `degraded` | a live provider **failed** and demo data was substituted |

`degraded` is deliberately distinct from both. Substituting synthetic data
unlabelled would be the worst possible outcome, so the mode reaches the status
bar and the Settings screen, along with the last error.

### The demo engine

Synthetic, but coherent — which is the whole point. `src/providers/demo/world.ts`
generates one market factor per session; each instrument is that factor scaled
by its beta plus an idiosyncratic move; sector performance is the weighted
aggregate of its constituents; the index is the weighted aggregate of
everything; the yield curve and the rates catalogue are anchored to the
ten-year on the market strip; company operating cash flow is *derived* from the
accrual statements (`NI + D&A + SBC − ΔWC`) rather than generated separately.

Those invariants are asserted in `tests/providers.test.ts`. They are why the
heat map, the index, the movers list and the briefing never contradict each
other — and why the quality-of-earnings module produces meaningful flags rather
than noise, since the same numbers produced both the receivable build and the
fall in cash conversion.

Determinism comes from seeded PRNGs keyed by symbol and date (`demo/random.ts`),
so the same day produces the same world on every machine and every restart.

Two deliberate refusals in the demo data:

- **News is attributed to "LES Demo Wire"**, a wire service that does not
  exist. Putting synthetic copy under a real publisher's name would be
  fabrication that no amount of DEMO badging would excuse.
- **Synthetic filings have no document body and no URL.** Filing language is
  evidence.

---

## 7. Calculation: code calculates, AI interprets

`src/calc/` holds every financial metric as a tested pure function. No model is
asked for a number arithmetic can produce.

Conventions: every function returns `number | null`; `null` means *not
meaningful from these inputs* and renders as an em dash; NaN and Infinity never
escape. Margins, growth rates and yields are returned in **percentage points**,
matching how they are displayed.

The interesting work is in refusing to answer:

| Case | Behaviour | Why |
| --- | --- | --- |
| Growth from a negative base | `null` | "Revenue grew 340%" from a loss is the classic screening artefact |
| P/E on negative earnings | `null` | A negative P/E is not a valuation |
| ROE on negative equity | `null` | Computable, and misleading — a large negative reads as good to a careless eye |
| Net debt / EBITDA when net cash | `0` | The conventional reading |
| Net debt / EBITDA on negative EBITDA | `null` | The ratio is undefined there |
| Effective tax rate outside 0–60% | `null` | Signals a one-off item that would distort NOPAT |
| FCF conversion on a loss | `null` | A loss-maker can show spectacular "conversion" |

### Quality of earnings

`src/calc/quality.ts` emits *observations*, each with the arithmetic attached,
never a verdict. Seven checks — cash conversion, accrual ratio, receivables vs
revenue, inventory vs revenue, gross margin trend, stock compensation, share
count — each with a stated threshold a reader can disagree with. The module
reports how many checks it could actually run, so absence of flags is not
mistaken for a clean bill of health. Deliberately rule-based: an opaque model
score would be worse than useless in a review that has to stand up to
challenge.

---

## 8. The AI layer

`AIProvider` receives a grounded context assembled by the server from the other
providers. It cannot reach a provider itself — that is the mechanism that stops
it inventing market data.

Output is typed as claims:

| Kind | Meaning | Requirement |
| --- | --- | --- |
| `fact` | Retrieved data | Must carry the provenance that grounds it |
| `calculation` | Computed in our code | Must carry its inputs |
| `interpretation` | A reading of the above | Carries a confidence; rendered as inference |
| `hypothesis` | A conditional | Never presented as a statement about the present |

The interface renders the kind, so a reader can see without reading carefully
which sentences are observation and which are inference.

The V1 implementation (`demo/narrative.ts`) is **rule-based and says so**. It
classifies the equity/bond quadrant, then checks whether sector leadership
corroborates it — and when it does not, it says so and lowers its confidence
rather than telling a tidy story. Swapping in a model provider changes where
the prose comes from; it does not change the contract.

---

## 9. Charts

`src/charts/` — hand-built SVG, no library.

**Price chart.** Price axis on the right, where a trading screen puts it.
Volume behind the price at low contrast — it is context, not a second subject.
The crosshair snaps to the nearest bar by binary search and reports *that bar's*
values; a crosshair floating between data points invites misreading. Colour
encodes the period's direction against its own baseline.

**Yield curve.** Plotted against a **square-root maturity axis**. On a linear
axis the eight tenors from one month to thirty years crush the entire front end
into a few pixels — precisely the part carrying the policy information.
Comparison curves render behind at reduced contrast so shift and twist are
legible, which is the question the panel exists to answer.

**Heat map.** A squarified treemap (Bruls–Huizing–van Wijk), because area has
to mean market weight; a grid of equal tiles says a 3% sector matters as much
as a 32% one. Colour intensity is `tanh`-clipped against a ±2.4% reference with
a low ceiling: most sessions move sectors under 1%, and a scale that saturates
there paints an ordinary day as a wall of colour carrying no information.

Axis ticks come from the 1 / 2 / 2.5 / 5 / 10 family, so labels read `4.20`
rather than `4.1873`. Time-tick granularity and label format are chosen from
the span, not from a fixed count.

---

## 10. The design system

`src/styles/tokens.css` is the single source of truth. Components reference
tokens; they never hard-code a colour, radius or duration.

- **Surfaces** are a five-step tonal ladder on a deep charcoal-navy ground —
  never pure black, which crushes the layering and makes white text vibrate.
  Separation comes from tone, not from boxes.
- **Lines** are hairlines that *divide*. If a border reads as a box, it is
  wrong.
- **Colour is information.** Blue means actionable. Green and red mean
  direction of money. Amber means attention. Nothing else is coloured.
- **Numbers are first-class.** Tabular figures everywhere, so digits align into
  columns and prices do not shimmer when they tick. A true minus sign, not a
  hyphen.
- **Radii are small** (2–8px); large radii read as consumer software.
- **Motion is fast and purposeful** — 70–260ms, and honours
  `prefers-reduced-motion`.

Density is a user setting (compact / default / comfortable) that adjusts row
height, panel padding and type size through token overrides.

### Responsive

Desktop is the product. Below the tablet breakpoint the composition is rebuilt
rather than squeezed: the sidebar becomes a bottom bar, the home grid becomes
a single column in priority order (read → chart → indices → macro → heat map →
movers → news → portfolio → company), and dense tables scroll horizontally
inside their own container rather than wrapping into fragments.

`npm run qa:screens` captures every screen at 1920×1080, 1440×900, iPad
landscape and phone, and fails loudly on console errors or horizontal overflow.

---

## 11. The server

`node:http`, no framework. The routing surface is small enough that a table
beats a library.

- **Validation before providers.** Symbols match `^[A-Z0-9.\-^]{1,12}$`;
  timeframes and categories are checked against sets; limits are clamped. A
  symbol list is *filtered*, not rejected wholesale, so one bad entry does not
  fail a watchlist.
- **Static serving is confined to `dist/`** by normalising and re-checking the
  resolved path.
- **Strict CSP** — no inline script or style is used, so none is permitted.
- **Content-hashed assets** are immutable-cacheable; the shell is `no-store`.
- **TTL cache with request coalescing.** Coalescing matters more than the TTL:
  the home page asks for eight things at once and several derive from the same
  upstream call, so a rate-limited provider sees one request rather than a
  burst.
- **Errors name their impact.** A provider failure is a 502 whose body says
  what is unavailable and that other panels are unaffected.

---

## 12. Persistence

One versioned document, written through a `StorageAdapter` interface.

A single document keeps writes atomic — no half-saved portfolio — and makes
migration a pure function from one shape to the next, which matters because
this data has no backup beyond the browser it lives in.

`migrate()` never throws. A newer schema than the build understands is left
untouched with a warning rather than downgraded. A malformed document degrades
**field by field**: valid settings survive, well-formed lots are kept, broken
sections fall back to defaults.

Thesis history is **append-only**. Updating a thesis records the previous text
of every changed field, because a thesis you cannot audit is a thesis you will
rewrite to match the outcome.

`LocalStorageAdapter` guards every access — Safari private mode throws on
write, enterprise policy can disable storage — and falls back to memory with
the interface saying so rather than silently losing data.

---

## 13. Testing

309 tests, `node --test`, no framework.

The weight is on the places where a bug is invisible and expensive:

| File | Focus |
| --- | --- |
| `metrics.test.ts` | Every metric, concentrating on denominators, negative bases and sign conventions; a sweep asserting no metric ever leaks NaN or Infinity |
| `quality.test.ts` | Flags fire only when the arithmetic supports them; clean statements raise no concerns; degraded inputs reduce coverage rather than produce false flags |
| `portfolio.test.ts` | Share-weighted average cost, weights summing to 100, day P&L against prior close, an unpriced holding staying visible |
| `providers.test.ts` | The world's self-consistency — index equals weighted constituents, curve equals the strip, cash flow ties to accruals — plus registry degradation |
| `provenance.test.ts` | Demo detection surviving arbitrary derivation depth |
| `persistence.test.ts` | Migration of corrupt, partial and future documents; append-only thesis history |
| `reactive.test.ts` | The core, including the `createRoot` tracking regression |
| `api.test.ts` | Real HTTP against a spawned server: envelopes, input validation, path traversal, CSP |
| `charts.test.ts` | Scales, tick selection, treemap area/overlap/aspect invariants |
| `format.test.ts` | Every renderer, including the double-minus bug this suite caught |

---

## 14. Where to change things

| Task | Where |
| --- | --- |
| Add a market-data vendor | New file in `src/providers/live/`, one line in `registry.ts` |
| Add a macro series | `demo/macro.ts` catalogue and `live/fred.ts` catalogue (keep them aligned) |
| Add a financial metric | `src/calc/metrics.ts` plus a test; then surface it |
| Add a screen | `src/views/`, a route in `shell/app.ts`, an entry in `shell/navigation.ts` |
| Add a Teach Me topic | `src/teach/topics.ts`, and map the metric key in `TOPIC_FOR_KEY` |
| Change the look | `src/styles/tokens.css` first; component CSS only if the token does not exist |
