# LES | Markets

**Clarity. Context. Capital.**

A personal capital-markets intelligence terminal. Not a stock dashboard — a
workspace for answering *what is happening, why, what matters, and what is
changing*, with the provenance of every number visible and the difference
between an observation and an interpretation stated on the screen.

---

## Quick start

```bash
git clone <this repo>
cd Les-markets
cp .env.example .env      # optional: nothing is required to run
npm run build
npm start                 # → http://127.0.0.1:4317
```

Development, with rebuild-on-save:

```bash
npm run dev
```

There is no `npm install` step, because **this project has no dependencies** —
not one, in production or in development. See
[Why no dependencies](#why-no-dependencies).

### Requirements

- **Node.js 22.18 or newer** — for native TypeScript type stripping, the
  built-in test runner and built-in `fetch`.
- **Bun** — used only as a bundler binary at build time. If it is not
  installed, `npm run build` will say so; nothing else needs it.

### Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Build, serve, and rebuild on change |
| `npm run build` | Production bundle into `dist/` |
| `npm run build:artifact` | Claude Artifact bundle into `artifact/` — see [docs/ARTIFACT_ACCESS.md](docs/ARTIFACT_ACCESS.md) |
| `npm start` | Serve the built bundle and the API |
| `npm test` | Run the test suite |
| `npm run typecheck` | `tsc --noEmit` over `src/`, `server/` and `tests/` |
| `npm run docs` | Regenerate `docs/DATA_DICTIONARY.md` from the code |
| `npm run verify` | typecheck + docs check + test + both builds |
| `npm run verify:live` | Contact each configured public source once and check it still serves what the adapters expect |
| `npm run qa:screens` | Capture every screen at seven viewports into `qa/screens/` |
| `npm run format` | Prettier |

---

## What V1 does

| Screen | State |
| --- | --- |
| **Home** | Market strip, Today's Read with ranked themes, heat map, primary chart, equity indices, movers, news, yield curve, portfolio exposure, company entry |
| **Market Pulse** | Leadership band (leading, lagging, breadth), heat map at three granularities, sector table, and the gainers / losers / most-active lists side by side |
| **Macro** | Seven categories, each with a multi-series history chart, current prints, and where every series sits in its own range; Rates leads with the Treasury par curve and 1D/1W/1M/1Y comparisons |
| **Company Intelligence** | Header, chart, snapshot, full financial statements (annual / quarterly / TTM), valuation, quality of earnings, filings, news |
| **Watchlists** | Multiple persistent lists with price, valuation and thesis status |
| **Portfolio** | Lots → positions, summary, allocation by sector / industry / company |
| **Teach Me** | Twelve topics at three levels of depth, reachable from any metric |
| **Settings** | Per-slot provider status with the exact reason each is not live, appearance, density, data export/import |
| **Compare** | Two companies side by side on filed fundamentals — margins, returns on capital, leverage, cash generation — from the same SEC pipeline and the same `src/calc/metrics.ts` the company page uses. A row draws a comparison only when both companies reported the figure |
| **Research** | Thesis notes per company — bull, base and bear cases, catalysts, risks, open questions — with an append-only revision log. Stored in this browser only |
| **Screeners, Calendar, Alerts** | Not in V1. Each states what is missing, why, and that nothing simulated is shown. See [Known limitations](#known-limitations) |

### Data: authoritative where it can be, demo where it cannot — and it says which

Three public sources are wired up and need no paid vendor:

| Source | Serves | Configuration |
| --- | --- | --- |
| **U.S. Treasury** | The daily par yield curve, all fourteen official tenors | None. Public domain |
| **FRED** | 30 macro series across rates, inflation, growth, labor, commodities, FX and liquidity | `FRED_API_KEY` — free, instant |
| **SEC EDGAR** | Reported financial statements and the filing index | `SEC_USER_AGENT` — a contact string, no key |

Every series, every XBRL concept, every transformation and every cache window
is documented in [docs/DATA_DICTIONARY.md](docs/DATA_DICTIONARY.md), which is
generated from the code and checked by a test, so it cannot describe something
the application does not do.

Equity prices still have no free, redistribution-safe source, so quotes, the
heat map and every valuation multiple remain demo or unavailable. That is
stated wherever it applies rather than papered over: a real earnings figure
divided by a synthetic price would be neither reported nor demo.

### Nothing synthetic is ever implied to be live

Every provider slot resolves to one of five states — `live`, `stale`,
`degraded`, `demo`, `unconfigured` — and the interface says which, continuously:

- a **DEMO DATA** badge in the status bar, with the count of synthetic slots
- a per-value provenance chip that opens the full derivation chain
- `isDemo()` propagates through calculation, so a figure derived from
  synthetic inputs is itself flagged synthetic, however many layers deep

The demo engine is not noise. One market factor drives the session; each
instrument is that factor scaled by its beta plus an idiosyncratic move; sector
performance is the weighted aggregate of its constituents; the index move
equals the weighted aggregate of everything; the yield curve is anchored to the
ten-year on the market strip; and company cash-flow statements are *derived*
from the accrual statements rather than generated separately. Those invariants
are enforced by tests, which is why the heat map, the index, the movers list
and the briefing always agree with each other.

When a live provider fails there is an order of preference, and it never ends
in a silent substitution: the last real observation it returned is served and
marked `stale`, with its original retrieval time; only when nothing real is
retained does the demo engine take over, marked `degraded` with the reason.

To connect real data, see [docs/DATA_PROVIDERS.md](docs/DATA_PROVIDERS.md).
The short version: macro and SEC data need only a free key and a contact
string; equity pricing needs a licensed vendor, and this project will not
silently add one.

---

## Why no dependencies

This was a deliberate choice with real trade-offs, and it is worth stating
both sides.

**What it costs:** more code to own. The reactive core, the router, the chart
engine, the CSV parser and the HTTP server are all in this repository, and
maintaining them is on whoever maintains this.

**What it buys:**

- **Total control over rendering.** A dense financial table and a crosshair
  chart are exactly the cases where a general-purpose framework's abstractions
  cost the most. A price tick updates one text node here, not a diff.
- **No supply chain.** A personal terminal that holds portfolio data has no
  transitive dependency that can change under it.
- **No framework idioms in the visual system.** Nothing in the interface looks
  like a component library, because there is no component library.
- **It starts instantly and stays small.** ~190 kB of JavaScript and ~103 kB of
  CSS, minified, for the whole application.

The runtime that makes this practical is Node 22 (type stripping, test runner,
`fetch`, `node:http`) plus Bun as a build-time bundler.

---

## Architecture in one page

```
Browser                          Server (node:http)            Providers
─────────────────────────────    ──────────────────────        ──────────────────
views/      panels/              /api/market/*                 demo/    (synthetic)
  ↓            ↓                 /api/macro/*                  live/fred
components/  charts/             /api/company/*                live/treasury
  ↓            ↓                 /api/news                     live/edgar
core/ (signals, dom, router)     /api/ai/*                     …vendor adapters
  ↓                                  ↓
providers/client.ts  ──────────► registry.ts ─────────────────► the slot's provider
  (never talks to a vendor)      (holds the keys,               (falls back to demo,
                                  caches, coalesces)             marked `degraded`)
```

The visual language is **institutional intelligence × editorial capital**: the
workstation a research desk uses, drawn with the restraint of first-party Apple
software, carrying the typography of a financial publication where the screen is
making an argument rather than reporting a number. The workspace is paper and
the navigation is not; separation is a rule rather than a shadow; colour is rare
and means something; and a number is never set in the serif. Light is the
flagship appearance and dark is the same building lit differently, switchable in
Settings along with System. Every text token clears 4.5:1 in both. See
[§10 of the architecture notes](docs/ARCHITECTURE.md#10-the-design-system).

Four rules the codebase enforces:

1. **Code calculates, AI interprets.** Every financial metric is a tested pure
   function in `src/calc/`. No model is asked for a number that arithmetic can
   produce. The AI layer returns *claims*, each typed `fact` / `calculation` /
   `interpretation` / `hypothesis`, and the interface renders that type.
2. **Provenance is part of the data model.** You cannot construct a value
   without saying where it came from, when it was retrieved, what instant it
   describes, and what kind of thing it is.
3. **The UI knows interfaces, not vendors.** Swapping a market-data provider is
   one new file plus one line in the registry.
4. **Panels fail independently.** A dead news feed cannot blank the cockpit; a
   failed refresh keeps the last value on screen and marks it stale rather than
   presenting old data as current.

Full detail in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

## Keyboard

| Key | Action |
| --- | --- |
| `⌘K` / `Ctrl-K` | Focus the command bar |
| `1`–`7` | Jump to Home, Pulse, Macro, Company, Compare, Portfolio, Watchlists |
| `⌘\` / `Ctrl-\` | Collapse the sidebar |
| `↑ ↓ ↵ Esc` | Navigate the command bar |
| `Esc` | Close the Teach Me drawer |

---

## Your data

Watchlists, positions, research notes and settings live in **this browser
only**. Nothing is transmitted anywhere, including to this application's own
server. Persistence goes through a `StorageAdapter` interface with a versioned
schema and migrations, so moving to a server-side store later is an adapter
change; **Settings → Your data → Export** gives you the whole document as JSON,
and is the migration path that exists today.

Secrets are read only by the server process (`server/env.ts`), never sent to the
browser, and never logged. The Settings screen reports whether each key is
present, never its value.

---

## Known limitations

Stated plainly, because a terminal that overstates what it knows is worse than
one that does less:

- **No live market data in this build.** There is no free, redistribution-safe,
  real-time US equity feed; enabling one is a licensing decision, documented
  rather than made silently.
- **The AI layer is rule-based.** It is deterministic and grounded in the data
  on screen, and it says so. It cannot answer open-ended research questions.
  Setting `ANTHROPIC_API_KEY` does not yet change that — the orchestration
  layer is Phase 3.
- **Demo filings have no documents.** A filing calendar is generated; no
  synthetic filing has a body or a URL, because filing language is evidence
  and fabricating it would be indefensible.
- **The ISM surveys are not redistributable via FRED** and would need their own
  licensed source.
- **Portfolio analytics stop at observation.** Concentration and allocation are
  measured; factor exposure, rate sensitivity and stress testing are Phase 4
  and are absent rather than estimated.
- **Screeners, Calendar and Alerts are not in V1**, and show nothing rather than
  something plausible. A screener needs every company's filings warmed in one
  place and this build fetches them one at a time; a calendar needs a licensed
  events feed, because none of the four sources here publishes a forward
  schedule; alerts need a process that keeps running, a store that survives a
  restart and a delivery channel. Each screen says so on itself.
- **Valuation multiples are unavailable for companies whose fundamentals come
  from the SEC.** P/E, EV/EBITDA, market cap and the rest need a share price
  joined to a filed figure, and nothing here pairs a quote with a share count as
  of a date. They are blank on Company Intelligence and on Compare for the same
  reason.
- **Research notes live in one browser.** No sync, no accounts, no server copy.
  Settings → Your data → Export is the backup.
- **Single user, no authentication.** Bind to `127.0.0.1` (the default) unless
  you have added an authentication boundary.

---

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — how it is built and why
- [docs/DATA_PROVIDERS.md](docs/DATA_PROVIDERS.md) — provider interfaces, the
  legitimate source options, licensing, and how to connect one
- [docs/ACCOUNT_IMPORTS.md](docs/ACCOUNT_IMPORTS.md) — how the application
  learns what you own: recognised export formats, how a security is identified,
  why a money-market fund is not cash, and what is stored
- [docs/FIDELITY_CONNECTIVITY.md](docs/FIDELITY_CONNECTIVITY.md) — whether an
  authorised broker connection is feasible, what each provider would require,
  and why a manual import came first
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) — putting this on the internet
  privately: hosting, the access gate, secrets, health checks, and what happens
  to your imported portfolio when you open the app on a second device
- [docs/ROADMAP.md](docs/ROADMAP.md) — what comes next, in order
- [docs/ARCHITECTURE_CHECKPOINT.md](docs/ARCHITECTURE_CHECKPOINT.md) — an
  honest review of the zero-dependency architecture: what earns its keep, what
  only exists because a package registry was unreachable, and what to change
  first

---

*Markets create data. We create understanding.*
