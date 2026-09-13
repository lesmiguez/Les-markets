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
there paints an ordinary day as a wall of colour carrying no information. A
tile shows its full name, a conventional abbreviation, or nothing — never a
fragment.

**Multi-series time chart.** The macro workspace's instrument. Series keep
their own dates and frequencies — nothing is resampled, because resampling
invents observations that were never published — and the crosshair reports each
series' most recent print at or before the hovered date, which is what the
number would have been that day. Series sharing a unit and a comparable
magnitude plot in native units; otherwise every series is rebased to 100 and
the panel says so. It opens on the longest window every series actually covers,
so a one-year daily series is never crushed into the right-hand fifth of a
five-year chart. Colour here identifies a series and is drawn from a palette
deliberately outside the green/red money vocabulary.

Axis ticks come from the 1 / 2 / 2.5 / 5 / 10 family, so labels read `4.20`
rather than `4.1873`. Time-tick granularity and label format are chosen from
the span, not from a fixed count.

---

## 10. The design system

The canonical direction is **Apple software × institutional finance**: the
restraint, materials and typography of first-party macOS software, carrying the
density and precision a capital-markets tool needs. The default appearance is
**light**. Dark is a fully supported alternative, not the house style.

> This supersedes the dark-terminal direction of V1. The earlier language was
> competent but generic — it looked like a trading terminal because trading
> terminals look like that, which is not a reason.

`src/styles/tokens.css` is the single source of truth. Components reference
tokens; they never hard-code a colour, radius or duration.

- **Five layers, felt not seen.** Canvas → navigation material → primary
  surface → secondary surface → floating. The reader should be able to tell
  which layer anything is on without ever looking for a border.
- **The canvas is not white.** `#eff3f9` — a soft blue-grey ground that white
  surfaces can sit on and read as surfaces. Pure white panels on a pure white
  page have nothing to lift away from.
- **Layering is material, not chrome.** Panels are white surfaces carrying a
  two-part shadow (a tight contact shadow plus a wide ambient one, both tinted
  with the text hue), a one-pixel top highlight, a near-imperceptible vertical
  sheen, and **no border**. The sidebar and top bar are translucent materials
  with a backdrop blur and opaque `@supports` fallbacks, separated from the
  workspace by a cast shadow rather than a rule.
- **Lines are hairlines that divide.** 0.5px separators between rows and
  sections. If a border reads as a box, it is wrong.
- **11px is the floor.** Nothing may be smaller, and 11px is reserved for chips
  and superscripts that are never the thing you came to read. Axis labels,
  timestamps and metadata start at 12.
- **Colour is information.** A restrained system blue means actionable. Green
  and red mean direction of money and are deliberately quiet — they should
  communicate movement, not dominate the page. Amber means attention. Nothing
  else is coloured.
- **Numbers are first-class.** Tabular figures everywhere, so digits align into
  columns and prices do not shimmer when they tick. A true minus sign, not a
  hyphen. An absolute change carries the precision of the level it moved.
- **Typography is hierarchy, not decoration.** SF where it is available, with a
  real fallback stack. Weight and size carry emphasis. Labels are sentence
  case; the uppercase small-caps treatment (`.eyebrow`) is reserved for the
  handful of places that genuinely need to read as a different kind of text.
- **Radii are generous but not soft** — 14–18px on containers, 8–12px on
  controls, 7–9px on small controls.
- **Motion is fast and purposeful** — 70–260ms, and honours
  `prefers-reduced-motion`.

### Composition

Three rules decide layout, and they matter more than any single component:

1. **Hierarchy is size, whitespace and typography — never more borders.** On
   Home the eye should travel market state → Today's Read → market structure →
   primary chart → movers and news → macro, portfolio and company. Panels that
   are not equally important are not equally sized.
2. **A page is composed, not filled.** Empty canvas is welcome when it is
   deliberate. A screen that is 70% empty because a panel had nothing to put
   there is a composition fault, and the answer is either to use the data
   already present more intelligently (the Macro history chart, the Market
   Pulse leadership band) or to state plainly what will populate it.
3. **Nothing is ever shown truncated to a fragment.** A heat-map tile renders
   its full name, a real abbreviation, or nothing at all; a table column wraps
   or is dropped; a list scrolls rather than clipping mid-row. "Real …" and
   "Ut…" carry less information than an empty tile with a tooltip, and they
   make the application look broken.

Appearance (light / dark / system) and density (compact / default /
comfortable) are user settings applied as `data-theme` and `data-density` on
the document element and resolved entirely through token overrides. An inline
script in `index.html` applies the stored appearance before first paint so the
window never flashes the wrong theme; the server allow-lists that one script by
SHA-256 hash rather than relaxing the CSP to `'unsafe-inline'`.

### Responsive

Desktop is the product, and the breakpoints are named after the machines the
design is validated on rather than round numbers. The rule at every size is to
reduce the *number* of things competing for attention before reducing the size
of any one of them.

| Width | What changes |
| --- | --- |
| ≥1680 | Wider gutters, larger briefing headline, 20-column home grid |
| ≤1600 | Strip drops the absolute change; home grid falls to 12 columns |
| ≤1440 | Tighter gutters and tile padding |
| ≤1366 | Heat map moves below the briefing; briefing takes the full width |
| ≤1180 | Market strip wraps to five across; briefing and themes stack |
| ≤1024 | Sidebar collapses to icons; controls grow to touch size |
| ≤720 | Sidebar becomes a bottom tab bar; single-column composition |

At phone widths the composition is rebuilt rather than squeezed, in priority
order: read → chart → indices → portfolio → company → heat map → movers →
macro → news. Dense tables scroll horizontally inside their own container
rather than wrapping into fragments.

`npm run qa:screens` captures every screen at 1920×1080, 1600×1000, 1440×900,
1366×768, iPad Pro landscape, iPad portrait and iPhone portrait, and fails
loudly on console errors, page errors or horizontal overflow. `--theme dark`
runs the same sweep against the dark appearance.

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
