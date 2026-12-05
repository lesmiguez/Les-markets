# NEXUS — Personal Cyberdeck Operating System

An installable, offline-capable command console for situational awareness: a live globe, weather, the sky, orbital tracking, markets, network and radio tools, a workshop of calculators, a personal knowledge system, a simulation laboratory and an internal command console. It is a static site — React, TypeScript and Vite — with no backend and no paid service required.

NEXUS lives in this `nexus/` folder and is independent of the LES | Markets app in the repository root.

## Run it

```
cd nexus
npm install
npm run dev        # http://localhost:5199
npm run build      # typecheck + production build into dist/
npm run preview    # serve the production build (service worker active)
npm test           # unit tests (geo, astronomy, planets, finance, RF, QR, subnet, search…)
npm run snapshot   # refresh public/data/ (FRED market series, orbital fallback)
```

Node 22 or newer.

## Deploy to GitHub Pages

The workflow `.github/workflows/nexus-pages.yml` builds and publishes NEXUS.

1. In the repository: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
2. Run the **nexus-pages** workflow from the Actions tab, or push a change under `nexus/`.
3. The site appears at `https://<user>.github.io/<repository>/`.

The build uses relative asset paths (`base: './'`) and hash routes (`#/enviro`), so it works from any sub-path with no configuration, including a custom domain.

The workflow also runs twice each weekday to refresh the market snapshot. No key is needed. (Optionally, a free FRED API key stored as the repository secret `FRED_API_KEY` adds the economic release calendar; it is used only inside the workflow and never shipped to the page.) A commit whose message contains `[wip]` is not published.

Any static host works: upload `dist/`.

## Install on a phone

Open the deployed URL (it must be HTTPS), then:

- **Android — Chrome or Samsung Internet:** menu → *Install app* / *Add to Home screen*.
- **iPhone or iPad — Safari:** Share → *Add to Home Screen*.
- **Desktop — Chrome or Edge:** install icon in the address bar.

Installed, NEXUS opens fullscreen. The interface, the field tools and the last data it loaded keep working without a connection. Configuration → About shows whether the offline shell is active.

On a foldable, the layout follows the window: a single column with a bottom navigation bar when closed, a multi-column deck with a side rail when unfolded or in landscape.

## Modules

| Module | What it does |
| --- | --- |
| Command Center (Home) | Clocks, a plain-words briefing, a launcher for every screen, position, link state, weather, warnings, market status, space weather, a proximity radar of real events around you, and priority indicators you choose. |
| Global Intelligence (World) | A WebGL globe (with a flat chart fallback) showing day and night, earthquakes, natural events, storm tracks, weather and marine alerts, internet outages, launches and an optional aurora overlay. A timeline replays the last seven days. Any event or place opens a dossier: details, what is nearby, earthquake history since 1976, bookmarks and notes. "Nuclear near me" maps power reactors around you with their emergency planning zones and the current wind. |
| Environmental (Weather) | Current conditions, hourly and extended forecast, pressure tendency, precipitation radar, NWS alerts and discussion, sun and moon, an animated wind field at four heights, a timeline from three days back to a week ahead with twilight bands, an atmosphere profile, and a 92-day history. |
| Aerospace (Space) | Satellite tracking by on-device SGP4, ISS, pass predictions, launches, a star chart of your sky (1,018 stars), planet positions and a solar-system view, the NOAA aurora forecast, solar and geomagnetic conditions, aircraft (when OpenSky answers). |
| Financial (Markets) | A keyless board of 72 Federal Reserve series, cross-asset heatmaps, relative strength, drawdown, correlation, the Treasury curve, commodities, macro indicators, live crypto with order-book depth, calendars, nine calculators and a paper portfolio. Every figure is tagged real-time, delayed, end-of-day or unavailable. |
| Comms & Network | Link diagnostics, a continuous latency monitor, public IP, connection history, outage reports, a radio spectrum chart, RF calculators (antennas, line of sight, link budget, SWR, coax), HF propagation from NOAA solar indices, Starlink / Meshtastic / GMRS / amateur reference, equipment profiles, topology. |
| Field Operations (Tools) | 39 on-device tools with search: compass, GPS, coordinates, waypoints, notes, inventory, checklists; battery, solar, fuel, generator and inverter sizing; electronics (resistor codes, dividers, filters, wire gauge, dB); subnet calculator, encoders, hashing, password and passphrase generator, QR maker and scanner; aviation (density altitude, crosswind, wind triangle, fuel); time zones, dates, units, reference library. |
| Knowledge System | Force-directed graph, infinite canvas, notebooks with `[[linked]]` pages and backlinks, bookmarks, custom tables, and full-text search across everything saved on the device. Import and export as JSON or Markdown. |
| Simulation Laboratory | Ten interactive models: orbital mechanics, N-body gravity, radio link over terrain, solar energy, compound growth (Monte Carlo), gliding flight, double pendulum, wave interference, Lorenz attractor, network resilience. All are labelled as simulations and use no outside data. |
| System | The full briefing with "what changed since you last looked", a live log of every request the app really makes, source health, device capabilities and storage. |
| Terminal (Console) | About 80 real commands with history, completion, aliases, chaining (`a ; b`), inline usage hints and "did you mean". It works without any AI service; an assistant panel can optionally be pointed at your own backend. |
| Configuration | Themes, layout, modules, locations, refresh policy, optional provider keys, notifications, backup. |

Search (`Ctrl/⌘ K`, `/`, or the magnifier) finds screens, tools, commands, bookmarks and your own notes, answers arithmetic in place, and runs a console command when the query starts with `>`.

The briefing is produced by fixed rules in `core/briefing.ts` from data the app has actually loaded. It involves no language model, and each line records which feed it is based on.

## Data sources

Everything works on first open with no key and no account. Each source is a small adapter in `src/sources/` with its own refresh interval, cache, back-off and attribution. Every panel shows the state of its data: live, cached, stale, or unavailable.

| Source | Used for | Access |
| --- | --- | --- |
| Open-Meteo | Weather, forecast, wind field, atmosphere profile, 92-day history, place search | Browser, no key (free tier: per-address daily limit) |
| NOAA / NWS (api.weather.gov) | US alerts, forecasts, discussions | Browser, no key |
| RainViewer | Precipitation radar tiles | Browser, no key |
| USGS | Earthquakes, and the historical catalogue for dossiers | Browser, no key |
| NASA EONET | Wildfires, storms and storm tracks, volcanoes | Browser, no key |
| NOAA SWPC | Kp, X-ray flux, solar wind, alerts, OVATION aurora forecast, solar flux and sunspot number, 3-day and 27-day outlooks, solar cycle, D-RAP and SUVI images | Browser, no key |
| CelesTrak | Orbital elements | Browser, no key; rate-limited per address, so the snapshot job also publishes a fallback copy |
| The Space Devs — Launch Library 2 | Launch schedule | Browser, no key (15 requests/hour) |
| GeoNuclearData (WNA / IAEA) | Nuclear power reactor locations and status for "Nuclear near me" | **Snapshot job** → `public/data/nuclear.json`; a reference list last edited 2024-03, not a live feed |
| IODA (Georgia Tech) | Internet outage signals | Browser, no key |
| CISA KEV (GitHub mirror) | Exploited vulnerabilities | Browser, no key |
| Hacker News | Technology headlines | Browser, no key |
| GDELT | World and economy headlines | Browser, no key; often slow or rate-limited |
| Coinbase Exchange | Crypto prices, candles, order book | Browser, no key |
| ipify | Public IP address | Browser, no key |
| FRED (St. Louis Fed) | Indices, yields, commodities, currencies, macro (72 series) | **Snapshot job** — no CORS, fetched by the workflow into `public/data/markets.json` |
| OpenSky Network | Aircraft near you | Browser, anonymous; rate-limited and sometimes blocked |
| Finnhub / Twelve Data | Individual equity quotes | **Optional.** Only if you choose to add your own key in Configuration |

Computed on the device, with no network: satellite positions and passes (SGP4), sun, moon, planets and the star chart, the day/night terminator, coordinate conversions, every calculator, QR codes, hashes, and every simulation.

Bundled reference data: Natural Earth land outlines (public domain, via world-atlas); bright-star and constellation data from d3-celestial (BSD 3-Clause, © Olaf Frohn), derived from the Hipparcos and Yale catalogues; the EFF Long Wordlist for passphrases (CC BY 3.0 US); reactor data © GeoNuclearData contributors (Open Database License); planetary elements from JPL's approximate-positions tables.

## What NEXUS does not do

These are limits of a browser application with no backend, stated in the interface where they apply.

- **Individual stock prices are not included by default.** No keyless public source serves stock quotes to a browser. The Board shows index, rate, commodity and currency levels from the Federal Reserve instead. Adding your own free Finnhub or Twelve Data key is optional; it is stored only in that browser.
- **Only crypto is live.** Indices, yields, commodities and macro series are end-of-day from the scheduled snapshot and are labelled with their date. Nothing delayed is presented as real time.
- **Simulations are models.** The Simulation Laboratory, the paper portfolio, the battery-bank simulator, HF band estimates and every calculator work from inputs and equations, and say so on screen. They are not telemetry.
- **Sky positions are computed, not observed.** Star, planet and satellite positions come from published elements and the device clock. Planet positions are good to a fraction of a degree; they are not for navigation.
- **No radio or dish hardware access.** A browser cannot talk to a Starlink dish or, in most browsers, to a Meshtastic radio. Those sections are reference and planning tools. The spectrum chart is a rounded summary of US allocations; the FCC table is the authority.
- **No live nuclear-threat, missile or radiation feed exists** that a web page can read, so none is shown. "Nuclear near me" shows power-plant locations, the two NRC emergency planning distances (10 and 50 miles), the current surface wind, and any NWS radiological or civil-emergency warning. Reactor status comes from a reference list and can be out of date; military and research sites are not included. Its what-if calculator is a simulation using textbook scaling (Glasstone & Dolan), accurate to roughly ±20%, with no fallout model.
- **No maritime AIS.** There is no free, keyless, browser-readable AIS feed. The Maritime layer shows NWS marine warnings only.
- **Compass, GPS and the QR scanner depend on the device** and on permission. The QR scanner needs the browser's `BarcodeDetector` (Chrome on Android; not Firefox or desktop Safari). Where something is missing NEXUS says so instead of showing a dead control.
- **Latency figures are HTTPS round-trip times** measured from the browser, not ICMP ping. IPv6 reachability is not tested.
- **Notifications fire only while NEXUS is open.** Background push needs a push server.
- **NWS data covers the United States only.**
- **The assistant is not an AI unless you connect one.** Without a backend it only maps keywords to console commands and shows their real output.
- **The Fed meeting dates in the calendar are entered by hand** and marked "confirm at federalreserve.gov".
- **Not fully confirmed from the build environment:** GDELT headlines and OpenSky aircraft never answered there. Open-Meteo rate-limited that environment, so the wind, timeline and atmosphere requests were confirmed to return valid data but those three screens were not seen drawn with it (the 92-day history was). Camera QR scanning and touch gestures were not tested on a physical phone.

## Architecture

```
src/
  core/       store (IndexedDB + localStorage), data engine, settings, location,
              router, activity log, briefing rules, dossier, knowledge and search,
              maths (geo, astronomy, planets, orbits, finance, RF, engineering,
              subnets, QR, codecs), console commands
  sources/    one adapter per provider: weather, space, sky, planet, intel,
              finance, net, signals
  ui/         panels, controls, charts, icons
  viz/        bundled world geometry, orthographic projection, mini globe
  dossier/    the entity sheet that opens over any module
  modules/    one folder per module, lazy-loaded (lab uses Web Workers)
  styles/     tokens and themes, UI kit, shell
  sw.js       service worker: precached shell, runtime cache for radar tiles
scripts/      snapshot.mjs (FRED → markets.json, CelesTrak → orbits-*.json), icons.mjs
```

**Data engine** (`core/data.ts`). `defineSource` declares a feed: how to fetch it, its refresh interval, and whether it is live, delayed, a snapshot or computed. The engine caches the last good result in IndexedDB, serves it immediately on the next start, backs off after failures, honours `Retry-After`, and refreshes only feeds that are on screen while the app is visible.

**Persistence** (`core/store.ts`). Settings sit in localStorage so the theme applies before first paint. Everything else is in IndexedDB. Configuration → Backup exports and imports all of it as one JSON file.

**Themes.** Obsidian (graphite and cyan), Phantom (monochrome), Signal (black and emerald) are sets of CSS custom properties in `styles/base.css`.

## Extension points

- **A new data source:** add a `defineSource` in `src/sources/`. It appears in source health automatically.
- **A new module:** add an entry to `MODULES` in `core/registry.ts` with a lazy view.
- **A new console command:** add a `def({...})` in `core/commands-extra.ts`.
- **A new simulation:** add an entry to the list in `modules/lab/index.tsx`.
- **A new tool:** add an entry to `FIELD_TOOLS` in `core/registry.ts` and a view in `modules/field/`.
- **A new priority indicator:** add an entry to `INDICATORS` in `modules/command/indicators.ts`.
- **Gateway** (Configuration → Data providers). When set, the market snapshot is read from `{gateway}/markets.json`. The same base URL is the intended home for a Starlink telemetry bridge, a Meshtastic bridge or an AIS relay.
- **Assistant backend.** `POST {"messages":[{role,content}],"context":{…}}` → `{"reply":"…"}`. Keep the model API key on that server.
- **Push notifications.** `core/watch.ts` holds the alert rules; a push server would run the same rules and send Web Push to the service worker.

Never put a private API key in this codebase: everything in it is shipped to the browser.
