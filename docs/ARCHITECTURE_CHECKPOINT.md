# Architecture checkpoint — V1.1

A review of the V1 architecture, written to a simple standard: **do not defend
a choice because it is already built, and do not replace working code because a
popular library exists.**

V1 was built with zero dependencies because every package registry was blocked
in the build environment (`registry.npmjs.org`, `jsr.io` and `pypi.org` all
returned `host_not_allowed`). That was a reasonable *execution* decision. It is
not automatically a sound *architectural* one, and this document separates the
two.

**Scope of this pass:** no framework migration was performed. Nothing here rises
to a severe architectural flaw. What follows is the recommendation for when
package installation becomes available.

---

## Summary

| Component | Verdict | Reason |
| --- | --- | --- |
| Domain model & provenance | **Keep — product advantage** | Framework-independent; the thing the product is actually about |
| Provider system | **Keep — product advantage** | Six interfaces, honest degradation; survives any migration untouched |
| Calculation library | **Keep — product advantage** | Pure functions, 100+ tests, zero UI coupling |
| Chart engine | **Keep rendering; adopt `d3-scale`/`d3-shape`** | The visual decisions are product decisions no library provides |
| Persistence schema & adapters | **Keep** | Sound design, framework-independent |
| Router | **Keep for now** | Genuinely small at 14 routes; migrate only if the stack moves |
| Application store | **Keep** | Fine in any stack; one import couples it to the reactive core |
| **Reactive core** | **Replace when possible** | Exists only because of the constraint; has two real defects |
| **DOM layer** | **Replace when possible** | Adequate today; will not scale to large tables |
| **Build pipeline** | **Replace with Vite — highest value/effort** | Depends on an undeclared external binary; has a latent correctness bug |
| **Server** | **Adopt a small framework** | Where the no-dependency rule costs most and buys least |
| Test architecture | **Keep `node:test`; add a DOM test layer** | The real gap is zero component-level tests |

---

## 1. What is genuinely advantageous and should remain custom

### Provider system — the strongest part of the codebase

`src/providers/` is UI-framework-independent TypeScript over the domain model.
Six interfaces, slot-independent resolution, and visible degradation (`live` /
`demo` / `degraded` as distinct states). No library does this; it is a product
decision expressed in code.

**Verified coupling:** `src/domain/` and `src/calc/` import *nothing* from
`src/core/`. `src/providers/client.ts` and `src/persistence/store.ts` each
import `signal` from the reactive core — two imports in total across the entire
non-UI codebase. These layers migrate to any stack untouched.

### Chart engine — where custom earns its keep

The decisions that make the charts good are not chart-library features:

- the yield curve's **square-root maturity axis** (a linear axis crushes the
  front end, which is where the policy information is)
- comparison-curve overlay at reduced contrast, so *shift and twist* are legible
- a **squarified treemap** with a `tanh`-clipped colour ramp tuned so an
  ordinary session does not saturate
- crosshair that snaps to a bar and reports that bar

Every general-purpose chart library (Chart.js, Recharts, ECharts, Highcharts)
imposes a visual idiom that is precisely the "generic dashboard" look this
product is defined against. You would spend more effort overriding a library
than the ~900 lines cost to write.

**One qualified change:** `src/charts/scale.ts` reimplements linear scales,
nice-number tick selection and time-tick granularity. `d3-scale` and `d3-shape`
do this better and are tree-shakeable toolkits, not chart libraries — they
impose no visual idiom. That is a targeted dependency worth taking; the
rendering layer stays ours.

### Calculation library

`src/calc/` is pure functions with explicit null semantics for
not-meaningful cases. It has no dependencies by nature, not by constraint.

### Persistence schema

The versioned-document-with-migrations design is correct and portable. One
future limit worth naming: `localStorage` is synchronous with a ~5 MB quota. If
filing text or long series are ever cached client-side, that needs IndexedDB —
which the `StorageAdapter` interface already permits without touching callers.

---

## 2. What exists only because installation was unavailable

Named plainly. None of these were chosen on merit.

### The reactive core (`src/core/signal.ts`, ~230 lines)

Two genuine defects, not just "a library would be nicer":

1. **`computed` is eager, not lazy.** It is implemented as an effect that writes
   to a signal, so it recomputes on every dependency change *whether or not
   anything reads it*. A real implementation is pull-based and memoised. With
   deep derived chains this does unnecessary work.
2. **The flush has no topological ordering.** Effects run sorted by creation
   sequence, not by dependency depth. Where two signals feed one computed, an
   effect can observe an inconsistent intermediate state — a classic glitch.
   The application batches its writes, which is why this has not surfaced, but
   it is latent.

Preact Signals (~3 kB) or Solid's reactivity solve both, are glitch-free by
construction, and are far better tested than 230 lines ever will be.

**Migration cost is low.** The app uses seven functions: `signal`, `computed`,
`effect`, `batch`, `untrack`, `createRoot`, `onCleanup`. A shim keeping those
names makes this close to a one-file change.

*(One custom behaviour must be preserved: `createRoot` detaches from dependency
tracking as well as owning its children. Without that, building a view inside
the router's effect subscribes the router to everything the view reads, causing
an unbounded rebuild loop. This was a real bug in V1; it is pinned by a
regression test in `tests/reactive.test.ts`. Solid's `createRoot` has this
property; a naive shim might not.)*

### The DOM layer (`src/core/dom.ts`, ~330 lines)

Adequate for the current screens and genuinely fast for the case it was built
for — a price tick touching one text node. The limits are real:

- **`each()` does not reorder DOM nodes.** It caches rendered nodes by key, but
  the enclosing reactive region re-appends the whole array, so a re-sort
  detaches and re-appends every node. At 8 rows this is invisible; at 500 rows
  in a screener it would not be.
- A reactive region **clears and rebuilds its entire range** rather than
  diffing.
- There is no virtualisation, so a large table is a large DOM.

It also has no ecosystem: no devtools, no conventions, and nobody can read it
without reading it.

### Build pipeline (`tools/build.mjs`)

The most uncomfortable finding in this review:

- **It shells out to `bun`, which is an undeclared, unpinned, out-of-band
  dependency.** That is arguably *worse* than an npm dependency, because it is
  invisible to `package.json` and unversioned. The "zero dependencies" claim is
  true of the runtime and not quite true of the build.
- **The CSS minifier is a regex.** It works on this hand-written CSS but would
  corrupt a stylesheet containing `content: "a;b"` or a semicolon inside a
  `url()`. A latent correctness bug, not a style preference.
- No production source maps, no code splitting, no compression at build time.
- **The dev reload loop is documented but not wired.** `tools/dev.mjs` describes
  the browser polling `/api/system/build` to detect a rebuild; nothing in `src/`
  polls it. The endpoint exists and is unused. Rebuild currently requires a
  manual refresh.

### The server (`server/index.ts`)

Where the no-dependency rule costs most and buys least:

- Routing is a linear chain of `if (pathname === …)` — stringly typed, and
  every route is another branch.
- **No gzip or brotli.** 177 kB of JavaScript ships uncompressed. This is the
  single largest performance miss in the project.
- **No ETag or conditional requests** on API responses.
- ~40 lines of security-sensitive path-traversal handling that a maintained
  library does better. (It is tested, including traversal attempts, but this is
  exactly the code one should prefer not to own.)

### `types/node-runtime.d.ts`

175 lines hand-declaring the Node API surface because `@types/node` could not be
installed. Pure workaround. It has one accidental benefit — it is an inventory
of what the server touches outside the web platform — but that does not justify
maintaining it.

### Absence of component tests

309 tests cover calculations, providers, persistence, the reactive core, chart
geometry and the API over real HTTP. **Zero tests cover the component layer**,
because no DOM implementation (jsdom, happy-dom) could be installed. The UI is
verified by Playwright screenshots and by eye. That is the largest testing gap
in the project and it is a direct consequence of the constraint.

---

## 3. Meaningful long-term maintenance risk

Ranked by expected cost:

1. **`each()` reconciliation** — a correctness-adjacent performance cliff that
   arrives exactly when screeners land (Phase 3).
2. **Regex CSS minifier** — silent corruption on valid CSS the author has not
   anticipated.
3. **Bun as an invisible dependency** — the build breaks on a machine that does
   not have it, with no declaration explaining why.
4. **Eager computeds / unordered flush** — latent glitches that will be hard to
   diagnose when they appear.
5. **Hand-rolled static file serving** — security-sensitive code with no
   external review.

---

## 4. Would React / Vite / Next provide material benefit?

**Vite — yes, clearly. Recommended first.**

It replaces `build.mjs`, `dev.mjs` and the undeclared bun dependency with one
standard, versioned tool, and adds HMR, real CSS processing, source maps, code
splitting and compression. This is the highest value-to-effort change available
and it is independent of any UI-framework decision.

**React — qualified yes, and not urgent.**

The honest benefit is *ecosystem and continuity*, not rendering quality. React
would bring component tests (Testing Library), devtools, virtualised tables
(TanStack Virtual) for Phase 3 screeners, and the ability for anyone to read the
code. It would cost a rewrite of `src/components/`, `src/panels/`, `src/views/`
and `src/shell/` — roughly 40% of the codebase — while `src/domain/`,
`src/calc/`, `src/providers/`, `src/persistence/` and `src/charts/` carry over
essentially unchanged.

Note honestly: React's reconciliation is *worse* than direct DOM for the
specific case of a ticking price. That is a small loss against a large
ecosystem gain. The chart engine would stay imperative behind a thin wrapper
either way.

**Next.js — no.**

SSR, file-system routing, server components and image optimisation buy nothing
for a single-user, client-rendered, authenticated-by-being-localhost terminal.
It would add build complexity and a deployment model this product does not want.

**A pragmatic middle path:** Vite + Preact Signals + `d3-scale`, keeping the
current DOM layer. That removes the two worst defects and the build risk for a
fraction of a React migration's cost, and leaves the React decision open.

---

## 5. Can the domain / data / provider layers survive a migration?

**Yes — verified, not assumed.**

`src/domain/` and `src/calc/` import nothing from `src/core/`. Across the whole
non-UI codebase there are exactly two imports of the reactive core:
`providers/client.ts` and `persistence/store.ts`, both importing only `signal`.

Those layers — the domain model, provenance, the calculation library, all six
providers, the registry, the persistence schema and the server — move to any
stack unchanged.

---

## 6. Is the UI layer sufficiently separated from domain logic?

**Largely yes, with one real violation.**

`src/providers/client.ts` holds module-level mutable signals (`providerModes`,
`transportProblem`) that exist purely so the status bar can render degradation.
That is **UI state living in the data layer**, and it is the one place the
separation leaks. It should move to a UI-owned store that subscribes to
transport events.

Everything else holds: views never format numbers inline (they call
`components/value.ts`), never compute metrics inline (they call `src/calc/`),
and never construct a provider (they call `providers/client.ts`).

---

## Recommendation, in order

1. **Adopt Vite.** Removes the undeclared bun dependency, the regex minifier and
   the unwired dev-reload loop. Adds HMR and compression. No product risk.
2. **Add compression to the server**, or put it behind one that has it. The
   largest single performance win available.
3. **Replace the reactive core with Preact Signals** behind the existing seven
   function names — preserving `createRoot`'s tracking detachment.
4. **Adopt `d3-scale` / `d3-shape`** for chart mathematics; keep the rendering.
5. **Add happy-dom and component tests** for `src/components/` and `src/panels/`.
6. **Move `providerModes` / `transportProblem`** out of the data layer.
7. **Revisit React** when Phase 3 screeners need virtualised tables — that is
   the moment the DOM layer's limits become real rather than theoretical.

Nothing above is urgent. Nothing above is a reason to stop building product.

---

## What this checkpoint deliberately does not recommend

- Rewriting the chart engine. The custom visual decisions *are* the product.
- Rewriting the provider system. It is the best code here.
- Moving to Next.js, or to any SSR framework.
- Replacing `node:test`. It is a genuine standard, and 309 tests run in ~1s.
