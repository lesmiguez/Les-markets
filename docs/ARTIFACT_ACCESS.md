# Artifact access

How to open LES | Markets from Claude on an iPhone or iPad, what that version
is, and what it is not.

**Your artifact:** <https://claude.ai/code/artifact/3523ed9f-16d9-48b8-8021-f2b82eeed0ab>

---

## 1. What this is

The same application, running as a single web page.

Not a screenshot, not a mockup, not a simplified rebuild. The sidebar, the
market ribbon, Today's Read, the Treasury curve, Company Intelligence with its
tabs, Watchlists, Portfolio, Teach Me and Settings are the files in `src/` —
byte for byte the same views, the same charts, the same stylesheets, the same
calculations. You can navigate it, switch Macro categories, open a company,
switch between Light, Dark and System, and change density, because it is the
product rather than a picture of it.

What it does not have is a server. That is the whole of the difference, and
everything below follows from it.

---

## 2. How to open it on your phone

1. Open **Claude** on your iPhone or iPad.
2. Tap your profile, then **Artifacts**.
3. Tap **LES | Markets**.

It opens full-screen and behaves like an app. To keep it one tap away, use the
share sheet in Safari and **Add to Home Screen**.

The link above works in any browser signed in to your Claude account. Artifacts
are private to you until you share them from the page's own share menu.

---

## 3. What is shared with the real application

Nearly everything. The artifact-specific code is three files and about 350
lines, against roughly 20,000 lines it reuses unchanged:

| Shared, unchanged | Where |
| --- | --- |
| Every view and panel | `src/views/`, `src/panels/` |
| The chart engine | `src/charts/` |
| The whole design system | `src/styles/` — same nine files, same cascade |
| Domain model and provenance | `src/domain/` |
| Every calculation | `src/calc/` |
| The demo engine | `src/providers/demo/` |
| Persistence and migrations | `src/persistence/` |
| The shell, router, reactive core | `src/shell/`, `src/core/` |

| Artifact-only | What it does |
| --- | --- |
| `src/artifact/transport.ts` | Answers the `/api` paths in-process from the demo engine |
| `src/artifact/location.ts` | Keeps the route in the page instead of the History API |
| `src/artifact/main.ts` | Wires those two in, then boots the unchanged application |

Nothing under `src/views`, `src/charts`, `src/calc` or `src/styles` knows the
artifact exists. That is deliberate: a preview that forked the interface would
be a second product to maintain, and would be wrong about the first one within
a month.

Two seams were added to the canonical application to make this possible. Both
are dependency injection with the existing behaviour as the default, so the
server build is unchanged:

- `setApiTransport()` in `src/providers/client.ts` — the default is still HTTP
  to this application's own server.
- A `LocationAdapter` parameter on `Router` — the default is still the History
  API.

---

## 4. What is demo-only, and why

**Everything.** All six provider slots serve the demo engine, and the interface
says so continuously: a `DEMO DATA` badge above the tab bar on every screen, a
`DEMO` chip on individual figures, and a per-slot explanation in Settings.

This is not a limitation that could be configured away. An artifact is a web
page that anyone with the link can read, including its source. Putting a FRED
key or an SEC contact string in it would mean publishing that credential. So
the live adapters are **not bundled into the artifact at all** — the build
fails if they are — and the status the artifact reports is the truth.

| Slot | In the canonical app | In the artifact |
| --- | --- | --- |
| Macro | **Live** — FRED + U.S. Treasury | Demo. Needs a key, and the browser cannot fetch the Treasury file cross-origin |
| Fundamentals | **Live** — SEC company facts | Demo. The SEC requires a contact string on every request |
| Filings | **Live** — SEC EDGAR | Demo. Same contact-string requirement |
| Market | Demo | Demo. No licensed vendor in either build |
| News | Demo | Demo. No licensed feed in either build |
| AI | Rule-based | Rule-based, running entirely in the page |

The demo engine is not noise. One market factor drives the session, each
instrument is that factor scaled by its beta, sector performance is the
weighted aggregate of its constituents, and cash-flow statements are derived
from the accrual statements — which is why the heat map, the index, the movers
list and the briefing always agree with each other. It is useful for judging
the interface. It is not market data, and no decision should rest on it.

---

## 5. What cannot run inside the artifact

| | Why |
| --- | --- |
| Live FRED, SEC and Treasury data | No safe place for a credential; no server to hold one |
| The server-side response cache and freshness policy | There is no server. `/api/system/cache` reports no cache rather than an empty one |
| Provider degradation states (`live`, `stale`, `degraded`) | These describe a live provider failing. Nothing here is live, so every slot is `demo` |
| Real URLs and deep links | The page is served from a path the host chooses. The route lives in the fragment instead — see below |

---

## 6. What was simplified, and why

Two changes, both stated here because the brief asked for them to be:

**The route lives in the fragment.** Navigating to Macro sets `#/macro/rates`
rather than `/macro/rates`. An artifact is served from a path the host chooses,
so the History API would read that path on boot and match no route at all; and
a sandboxed frame may refuse to write the URL. The fragment is the one part a
framed page can always write, which is what makes the back button work and a
reload land where you left off.

**The phone status bar now keeps its DEMO badge.** It previously hid entirely
below 640px, on the reasoning that the per-value provenance chips carry the
same information. They do on Home, Market Pulse and Macro — but not on
Portfolio, Watchlists or Teach Me, which have no market figures to chip. On a
phone that left nowhere to learn the data was synthetic. The six provider chips
are still hidden at that width; the badge stays, and is now a link to Settings,
which is also how you reach the appearance control on a phone.

That second change is in the canonical application too, not just the artifact.
It was a truthfulness gap in both.

---

## 7. Persistence

State is stored in `localStorage`, **in the browser you opened the artifact
in**. Watchlists, portfolio lots, theme, density and research notes all persist
across sessions on that device.

It does **not** synchronise:

- not with the canonical application
- not between your iPhone and your iPad
- not between Safari and Chrome on the same device

Each is a separate store. A watchlist you build on your phone in the artifact
stays on your phone in the artifact. If your browser blocks site data — a
private window, or cleared storage — the application still runs, and starts
fresh each time.

Settings → Your data → **Export as JSON** works in the artifact, so state can
be moved by hand if you ever want to.

---

## 8. Keeping the artifact in step with the repository

The repository is the source of truth. The artifact is a build output of it,
the same way `dist/` is.

```bash
npm run build:artifact   # writes artifact/index.html, app.js, app.css
```

Then republish those three files to the **same artifact URL** — from Claude
Code, publishing the same file path updates the existing artifact rather than
creating a second one. Ask for "republish the LES Markets artifact" and pass
the URL at the top of this document.

`npm run verify` runs the artifact build alongside the canonical one, so a
change that breaks the preview fails the same check that guards the product.

Two tests keep the two from drifting:

- `tests/artifact.test.ts` walks every path the API client can produce and
  asserts the artifact transport answers all of them. An endpoint added to the
  client without one added to the transport fails the build, rather than
  404ing silently on a phone weeks later.
- The same file asserts every envelope and every slot comes back marked
  `demo`. If anything in the artifact ever claimed to be live, the suite fails.

And the artifact build itself refuses to emit a bundle containing the FRED
host, the SEC hosts, the Treasury host, or a credentialed query parameter.

---

## 9. If you want real data on your phone

The artifact cannot hold credentials. The proper long-term path is to deploy
the canonical application — the Node server in `server/`, with your `.env` — to
somewhere private, and open that from your phone instead. Then the macro,
fundamentals and filings slots are genuinely live, with the freshness policy
and last-known-good retention that only a server can provide.

The artifact remains useful alongside that: it is the version you can open
instantly, share with someone, and use to judge the interface without exposing
anything.
