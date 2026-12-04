# NEXUS — Personal Cyberdeck Operating System

An installable, offline-capable command console for situational awareness: weather, global events, orbital tracking, markets, network diagnostics, field tools, a personal knowledge graph and an internal command console. It is a static site — React, TypeScript and Vite — with no backend and no paid service required.

NEXUS lives in this `nexus/` folder and is independent of the LES | Markets app in the repository root.

## Run it

```
cd nexus
npm install
npm run dev        # http://localhost:5199
npm run build      # typecheck + production build into dist/
npm run preview    # serve the production build (service worker active)
npm test           # unit tests for coordinate and astronomy maths
npm run snapshot   # refresh public/data/markets.json from FRED
```

Node 22 or newer.

## Deploy to GitHub Pages

The workflow `.github/workflows/nexus-pages.yml` builds and publishes NEXUS.

1. Merge this branch into the repository's default branch (scheduled refreshes only run from the default branch).
2. In the repository: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. Run the **nexus-pages** workflow from the Actions tab, or push a change under `nexus/`.
4. The site appears at `https://<user>.github.io/<repository>/`.

The build uses relative asset paths (`base: './'`) and hash routes (`#/enviro`), so it works from any sub-path with no configuration, including a custom domain.

The workflow also runs twice each weekday to refresh the market snapshot. To include the economic release calendar, add a free FRED API key as the repository secret `FRED_API_KEY`. The key is used only inside the workflow and is never shipped to the page.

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
| Command Center | Clocks, position, link state, weather, warnings, intelligence highlights, market status, space weather, source health, a proximity radar of real events around you, and priority indicators you choose. |
| Global Intelligence | World map with layers for earthquakes, natural events, weather and marine alerts, internet outages, launches, space weather, technology and security items; filters by category, region, recency and significance. |
| Environmental | Current conditions, hourly and extended forecast, pressure trend, wind, precipitation radar, NWS alerts and forecast discussion, sun and moon. |
| Aerospace | Satellite tracking by on-device SGP4, ISS, pass predictions, launches, day/night Earth, solar and geomagnetic conditions, aircraft (when OpenSky answers). |
| Financial | Indices, Treasury curve, commodities, macro indicators, crypto, a documented risk-appetite composite, watchlists, calendars. Every figure is tagged real-time, delayed, end-of-day or unavailable. |
| Comms & Network | Link diagnostics, latency probes, public IP, connection history, outage reports, Starlink and Meshtastic reference and planning, GMRS and amateur radio reference, equipment profiles, topology. |
| Field Tools | Compass, GPS, coordinate converter, bearing and distance, waypoints, notes, inventory, checklists, battery / power / solar / fuel calculators, radio line of sight, units, time zones, reference library. All on-device. |
| Knowledge Graph | Force-directed graph of your own people, places, equipment, assets, events and notes. |
| Terminal | Internal console with real commands, history and completion, plus an assistant panel that can be pointed at your own backend. |
| Configuration | Themes, layout, modules, locations, refresh policy, provider keys, notifications, backup. |

## Data sources

All sources are free and public. Each is a small adapter in `src/sources/` with its own refresh interval, cache, back-off and attribution. Every panel shows the state of its data: live, cached, stale, or unavailable.

| Source | Used for | Access |
| --- | --- | --- |
| Open-Meteo | Weather, forecast, place search | Browser, no key |
| NOAA / NWS (api.weather.gov) | US alerts, forecasts, discussions | Browser, no key |
| RainViewer | Precipitation radar tiles | Browser, no key |
| USGS | Earthquakes | Browser, no key |
| NASA EONET | Wildfires, storms, volcanoes | Browser, no key |
| NOAA SWPC | Kp, X-ray flux, solar wind, alerts | Browser, no key |
| CelesTrak | Orbital elements | Browser, no key; rate-limited per address, so the snapshot job also publishes a fallback copy |
| The Space Devs — Launch Library 2 | Launch schedule | Browser, no key (15 requests/hour) |
| IODA (Georgia Tech) | Internet outage signals | Browser, no key |
| CISA KEV (GitHub mirror) | Exploited vulnerabilities | Browser, no key |
| Hacker News | Technology headlines | Browser, no key |
| GDELT | World and economy headlines | Browser, no key; often slow or rate-limited |
| Coinbase Exchange | Crypto prices and candles | Browser, no key |
| ipify | Public IP address | Browser, no key |
| FRED (St. Louis Fed) | Indices, yields, commodities, macro | **Snapshot job** — no CORS, fetched by the workflow into `public/data/markets.json` |
| OpenSky Network | Aircraft near you | Browser, anonymous; rate-limited and sometimes blocked |
| Finnhub / Twelve Data | Equity quotes, history, earnings | **Your own key**, entered in Configuration |

Computed on the device, with no network: satellite positions and passes (SGP4), sun and moon, coordinate conversions, all calculators.

## What NEXUS does not do

These are limits of a browser application, stated in the interface where they apply.

- **Equity prices need your key.** No keyless public source serves stock quotes to a browser. Add a free Finnhub or Twelve Data key in Configuration → Data providers. It is stored only in that browser.
- **Indices, yields, commodities and macro series are end-of-day**, from the scheduled snapshot, and are labelled with their date.
- **No radio or dish hardware access.** A browser cannot talk to a Starlink dish (gRPC on the local network) or, in most browsers, to a Meshtastic radio. Those sections are reference, planning and configuration tools. The gateway setting is the integration point for a bridge.
- **No maritime AIS.** There is no free, keyless, browser-readable AIS feed. The Maritime layer shows NWS marine warnings only.
- **Compass and GPS depend on the device** and on permission. Without them NEXUS says so and uses the saved fallback location (Zachary, Louisiana by default).
- **Latency figures are HTTPS round-trip times** measured from the browser, not ICMP ping.
- **Notifications fire only while NEXUS is open.** Background push needs a push server.
- **NWS data covers the United States only.**
- **The assistant is not an AI unless you connect one.** Without a backend it only maps keywords to console commands and shows their real output.

## Architecture

```
src/
  core/       store (IndexedDB + localStorage), data engine, settings, location,
              router, geo and astronomy maths, orbit propagation, console commands
  sources/    one adapter per provider: weather, space, intel, finance, net
  ui/         panels, controls, charts, icons
  viz/        bundled world geometry
  modules/    one folder per module, lazy-loaded
  styles/     tokens and themes, UI kit, shell
  sw.js       service worker: precached shell, runtime cache for radar tiles
scripts/      snapshot.mjs (FRED → markets.json), icons.mjs
```

**Data engine** (`core/data.ts`). `defineSource` declares a feed: how to fetch it, its refresh interval, and whether it is live, delayed, a snapshot or computed. The engine caches the last good result in IndexedDB, serves it immediately on the next start, backs off after failures, honours `Retry-After`, and refreshes only feeds that are on screen while the app is visible.

**Persistence** (`core/store.ts`). Settings sit in localStorage so the theme applies before first paint. Everything else is in IndexedDB. Configuration → Backup exports and imports all of it as one JSON file.

**Themes.** Obsidian (graphite and cyan), Phantom (monochrome), Signal (black and emerald) are sets of CSS custom properties in `styles/base.css`.

## Extension points

- **A new data source:** add a `defineSource` in `src/sources/`. It appears in source health automatically.
- **A new module:** add an entry to `MODULES` in `core/registry.ts` with a lazy view.
- **A new console command:** add an entry to `COMMANDS` in `core/commands.ts`.
- **A new priority indicator:** add an entry to `INDICATORS` in `modules/command/indicators.ts`.
- **Gateway** (Configuration → Data providers). When set, the market snapshot is read from `{gateway}/markets.json`. The same base URL is the intended home for a Starlink telemetry bridge, a Meshtastic bridge or an AIS relay.
- **Assistant backend.** `POST {"messages":[{role,content}],"context":{…}}` → `{"reply":"…"}`. Keep the model API key on that server.
- **Push notifications.** `core/watch.ts` holds the alert rules; a push server would run the same rules and send Web Push to the service worker.

Never put a private API key in this codebase: everything in it is shipped to the browser.
