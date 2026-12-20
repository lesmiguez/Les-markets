# Home OS

A calm, verified home operating system for SmartThings, Google Nest and ADT+ households.
It runs entirely in the cloud on Cloudflare's free plan, with no hub and no always-on computer, and opens like a native app on any phone or desktop.

## What it does

| Module | What you get |
| --- | --- |
| **Home** | What needs attention first (leaks, smoke, unlocked doors, an open garage, open windows while heating, offline devices, low batteries, services needing reconnection, commands that weren't confirmed), then a verified summary and your scenes. |
| **Security & Access** | Locks and garage doors. You hold to unlock or open, and Home OS can ask for your passkey first. Safety sensors, doors and windows, and motion are also here. ADT+ is linked, never guessed. |
| **Climate** | Thermostat dial, setpoints and modes, limited to what the thermostat's API supports. Eco mode is respected. Room readings are listed too. |
| **Lighting & Devices** | Lights and plugs by room: on/off, brightness where supported, and room-wide off. |
| **Cameras** | Nest live view over WebRTC when the camera offers it, plus person, motion, sound and doorbell events. |
| **Activity & Intelligence** | A timeline with filters showing who or what made each change. After seven days of history, Home OS shows patterns (each one names its source) and can turn a pattern into a routine. |
| **Automations** | Time, device and manual triggers. Pinned routines become scenes. Routines never unlock doors or open the garage. |
| **Settings & Integrations** | Household, people and roles, invitations, your passkeys and signed-in devices, connected services with API usage, and hiding devices. |

### Principles

- **Verified state.** Every value shows when Home OS last checked it and which service reported it.
  - A command shows as *Locking…* until the device reports the change. If it never does, it shows as *Not confirmed*, never as done.
  - An offline device shows its last known values, labelled as such.
- **Only what the APIs support.** Home OS offers a control only when the device's own API reports that it supports it.
  - ADT+ has no public API, so Home OS never shows an alarm state.
- **Secure household access.** Sign-in uses passkeys only.
  - The first owner needs a setup code. Other people join through single-use invitation links that expire in 48 hours.
  - Roles: owner, member, guest.
  - Unlocking and opening ask for a passkey (this can be turned off).
  - Service sign-ins are encrypted at rest.
  - Requests from other sites and cross-site requests are refused.
- **Modular integrations.** Each service is one module (`src/worker/integrations/*`) that implements a single contract. To add one, write a module and register it.

## Architecture

```
Phone / desktop browser ──► Cloudflare Worker (API, passkeys, OAuth callbacks, Nest push hook)
                                 │       ├─ D1 (SQLite): household, people, devices, activity, routines
                                 │       └─ HomeHub Durable Object: live WebSocket updates, fast
                                 │          read-back after commands, polling while the app is open
                                 └─ Cron (every minute): routines, command deadlines, slow background sync
SmartThings API ◄─ OAuth ─┤   Google Nest SDM API ◄─ OAuth + Pub/Sub push   ADT+ ◄─ link only
```

- **Freshness.** SmartThings has no reliable push for this kind of app, so Home OS polls it about every 30 seconds while someone has the app open and every 15 minutes otherwise. Polling slows down automatically as the monthly API allowance runs low. Nest events arrive by push.
- **Frontend.** Plain ES modules with no build step and no third-party requests. Fonts and the passkey library are self-hosted, and the Content-Security-Policy is strict.

## Develop

```bash
npm install
cp .dev.vars.example .dev.vars      # set SETUP_CODE, ENCRYPTION_KEY, DEMO_MODE=true
npm run db:migrate:local
npm run dev                         # http://localhost:8787
```

With `DEMO_MODE=true`, Settings offers a **Sample home**: a simulated household with nine days of history. Every screen labels it as sample data.

```bash
npm test                            # unit tests
npm run typecheck
node test/e2e.cjs [screenshot-dir]  # end-to-end, against `npm run dev` on a fresh local database
```

The end-to-end test uses a virtual passkey authenticator and checks:

- setup, including a wrong setup code;
- the attention items;
- lock confirmation and unlocking with passkey step-up;
- refusals: no step-up, cross-site requests, unsupported commands, guest access to locks, reused invites;
- lighting, climate, cameras, activity patterns and routines;
- joining as a guest, signing in again, and the desktop layout.

See [DEPLOY.md](DEPLOY.md) to put it online.

## Limits

- **SmartThings** requires its API Developer Plan ($4.99/month for 100,000 calls). Updates arrive by polling, not instantly.
- **Google Nest** requires a Device Access registration ($5, once).
  - Live view works only for cameras that offer WebRTC.
  - Recordings stay in the Google Home app.
- **ADT+** has no public API. Use the ADT+ app to arm, disarm and check alarm status.
- **Notifications.** No push notifications yet. Attention items appear when you open the app.
- **Real vendor accounts.** The SmartThings and Nest modules follow the vendors' published APIs but were developed without access to real accounts, so expect to verify them during your first connection.
