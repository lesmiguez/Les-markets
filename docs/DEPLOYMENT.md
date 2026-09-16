# Deploying LES | Markets

How to put this application on the internet, privately, so you can open it on a
phone without a laptop being switched on.

Written for you, not for a DevOps engineer. Every step says what to click and
what you should see afterwards. Where a term is unavoidable it is explained the
first time it appears.

---

## 1. What you are about to build

```
   your iPhone / iPad / Windows laptop
              │
              │  HTTPS
              ▼
   ┌────────────────────────────────┐
   │  Railway                       │   the hosting company
   │  ┌──────────────────────────┐  │
   │  │  a small Linux container │  │   one process, always on
   │  │                          │  │
   │  │  passphrase gate         │  │   ← nobody gets past this without it
   │  │  LES | Markets server    │  │   ← holds the API keys
   │  └──────────────────────────┘  │
   └────────────┬───────────────────┘
                │  server-to-server, with your API keys
                ▼
        Alpaca · Tiingo · FRED · SEC EDGAR · U.S. Treasury
```

**Your Fidelity holdings are not in this diagram.** They stay in the browser on
whichever device you imported them on, exactly as they do today. Section 9
explains what that means in practice.

---

## 2. Hosting: Railway, and why

The choice is forced by one unusual fact about this project: **it builds with
Bun and runs on Node.** `tools/build.mjs` uses Bun as a bundler, and
`server/index.ts` is run by Node directly (Node 22 strips TypeScript types as it
loads, which is why this repository has no compile step). Any host has to
provide both, which in practice means it has to accept a **Dockerfile** — a
recipe file, included in this repo, that says how to assemble the machine image.

| | Railway | Render | Fly.io | Cloudflare |
| --- | --- | --- | --- | --- |
| Dockerfile | ✅ detected automatically | ✅ | ✅ | ❌ Workers is a different runtime; this app cannot run on it |
| Always on | ✅ | ⚠️ free tier sleeps after 15 min, ~1 min to wake | ✅ configurable | — |
| Cost | **$5/mo** Hobby, usage-metered on top | $0 sleeping / $7+ awake | ~$2–4/mo | — |
| GitHub push → deploy | ✅ built in | ✅ built in | ⚠️ needs a GitHub Action | — |
| Health check | ✅ `railway.json` | ✅ | ✅ | — |
| Secrets | ✅ dashboard variables | ✅ | ✅ | — |
| Custom domain | ✅ one DNS record | ✅ | ✅ | — |
| Complexity for one person | **lowest** | low | medium (CLI, machines, regions) | high |

**Cloudflare is ruled out as the host** and kept for something else. Its Workers
platform is not Node: this application is a long-lived Node process that reads
files from disk and strips types at load time, and none of that exists there.
Cloudflare *Access* is still the right answer for private access later — §8.

**Render's free tier is ruled out** for one concrete reason: it sleeps. A
markets terminal that takes a minute to wake when you open it on a phone at the
bell is not a markets terminal. Paying Render $7 to stay awake costs more than
Railway's $5.

**Fly.io is cheaper and more capable**, and asks you to learn machines, regions
and a command-line tool to get there. For a personal application that is a worse
trade.

> **Nothing here locks you in.** The `Dockerfile` is the whole deployment. Render
> and Fly both accept the same file; moving means creating a project elsewhere
> and pasting the same environment variables.

---

## 3. Commands

These already existed. Deployment did not add new ones.

| | Command | Where it runs |
| --- | --- | --- |
| **Local development** | `npm run serve` | your laptop, `http://127.0.0.1:4317` |
| **Build** | `npm run build` | inside the Dockerfile |
| **Start** | `npm start` → `node server/index.ts` | inside the container |
| **Full check before pushing** | `npm run verify` | your laptop |

`npm run serve` is unchanged and still binds to `127.0.0.1`, which means it is
reachable from that laptop and from nothing else — not from other machines on
the same Wi-Fi. In production the server binds to `0.0.0.0` instead, because
there the only route in is Railway's proxy and binding to loopback would make it
unreachable even by the health check.

---

## 4. Environment variables

Set these in the Railway dashboard. **Never** put them in a file in the
repository — `.env` is in `.gitignore` and `.dockerignore` and must stay there.

### Required

| Variable | What it is |
| --- | --- |
| `LES_ACCESS_PASSPHRASE` | The passphrase you will type to get in. §7. |
| `NODE_ENV` | `production`. Turns on the HTTPS headers and the production cache policy. |

**If `LES_ACCESS_PASSPHRASE` is missing, the deployment refuses to serve
anything.** That is deliberate. A forgotten variable should not publish your
portfolio to the internet; it should produce a page that says what is wrong.

**The access gate does not depend on `NODE_ENV`.** Setting
`LES_ACCESS_PASSPHRASE` is by itself enough to turn it on, and a deployment
running on a recognised hosting platform is gated whether or not either variable
is set — with no passphrase it refuses to serve rather than opening. `NODE_ENV`
still decides the HTTPS headers and the cache policy, so set it to `production`,
but no value of it can leave the gate off.

This used to be the other way round, and it was a live security bug: enforcement
was keyed on `NODE_ENV === 'production'`, an exact string match on a value typed
by hand into a dashboard. `production ` with a trailing space, or `Production`
with a capital P, silently served the entire terminal to anyone with the URL.
`tests/accessGate.e2e.test.ts` now starts a real server in each of those
environments and fails if an anonymous request gets a page.

### Provider keys — all optional, all server-side

| Variable | Without it |
| --- | --- |
| `ALPACA_API_KEY_ID` + `ALPACA_API_SECRET_KEY` | Stocks and ETFs show `DEMO` |
| `FRED_API_KEY` | Macro series and the index ribbon show `DEMO` |
| `TIINGO_API_KEY` | Mutual funds show no price at all (deliberate — see `docs/MUTUAL_FUNDS.md`) |
| `SEC_USER_AGENT` | Filings unavailable. SEC requires a descriptive contact string. |

`TREASURY_ENABLED` defaults to true and needs no key.

`PORT` is set by Railway automatically. Do not set it yourself.

The full list, with what each one does and where to get it, is in
`.env.example`. That file is committed and contains no values.

---

## 5. How secrets stay secret

1. Every key is read in exactly one file, `server/env.ts`, by the **server**.
2. The browser never receives one. It calls this server's `/api/...` routes, and
   the server calls the provider. That is the entire point of having a server.
3. The browser bundle is scanned at build time: `tools/build-artifact.mjs`
   refuses to emit a bundle containing a provider hostname or a credential
   header, and a test re-checks both built bundles.
4. Settings shows whether each key is **present**, never its value.
5. Logs record the request path and the failure, never the request contents and
   never a header.

---

## 6. First deployment — step by step

Do these in order. Each step says what you should see before moving on.

### Step 1 — Create the Railway account

Go to **railway.com** and sign up **with GitHub**. Signing in with GitHub is what
lets Railway see this repository later.

*You should see: the Railway dashboard, empty.*

### Step 2 — Create the project from this repository

Click **New Project → Deploy from GitHub repo**, authorise Railway for the
`lesmiguez/Les-markets` repository, and pick it.

Railway will find the `Dockerfile` on its own and start building. **This first
build will fail to go live, and that is expected** — the passphrase is not set
yet, so the app refuses traffic and the health check fails. Do not try to fix it
yet.

*You should see: a service tile with a build log scrolling.*

### Step 3 — Set the branch

In **Settings → Source**, set the deployment branch to
`claude/les-markets-build-c9w04x` (or `main`, once this work is merged there).

### Step 4 — Add the variables

Open the **Variables** tab and add, one per row:

```
NODE_ENV               production
LES_ACCESS_PASSPHRASE  <a long passphrase you choose — see §7>
```

Then add whichever provider keys you want live. **Paste them here and nowhere
else.**

*You should see: the service redeploy automatically after the variables are
saved.*

### Step 5 — Give it a URL

**Settings → Networking → Generate Domain.** Railway will offer something like
`les-markets-production.up.railway.app` on HTTPS.

*You should see: a green "Active" deployment and a clickable URL.*

### Step 6 — Check it is alive before opening it

Open `https://<your-url>/health` in a browser. You should get JSON like:

```json
{ "status": "ok", "access": { "enforced": true, "configured": true },
  "providers": { "market": "live", "macro": "live", ... } }
```

- `"configured": true` — the passphrase is set. If it says `false`, go back to
  Step 4.
- `providers` — `live` means a key is working; `unconfigured` means no key was
  supplied; `degraded` means the key is there but the provider is failing.

### Step 7 — Sign in

Open `https://<your-url>/`. You will be asked for the passphrase. Enter it. The
terminal opens and stays signed in on that device for 30 days.

---

## 7. Private access

### What it is now

One passphrase, held in `LES_ACCESS_PASSPHRASE`, exchanged once for a signed
cookie that lasts 30 days. Nobody reaches any page, asset or API route without
it — only `/health` answers first, because Railway has to be able to ask whether
the app is alive and it cannot sign in.

Choose a passphrase the way you would choose one for a password manager: long,
random, from a generator, stored in your password manager. It is the only thing
between the internet and your portfolio. Six random words is plenty.

### Checking the gate is really on

`GET https://<your-url>/health` answers without signing in — Railway needs it —
and it reports what the gate is doing. No secret appears in it, in any form:

```json
{
  "access": {
    "enforced": true,
    "configured": true,
    "reason": "passphrase-configured",
    "mode": "production",
    "production": true,
    "platform": "railway"
  }
}
```

- **`enforced: false` is the one to act on.** It means the deployment is serving
  anonymously. `reason` and `mode` say why — `mode` is the `NODE_ENV` the process
  actually received, which is the thing you cannot see from a browser.
- `configured: false` means `LES_ACCESS_PASSPHRASE` is not set; the site will be
  refusing traffic with a 503 rather than opening.
- `mode` is an environment *name*. The passphrase is never reported, not its
  value, not its length, not a hash of it.

To sign out on a device, visit `https://<your-url>/logout`.
To sign everyone out everywhere, change `LES_ACCESS_PASSPHRASE` in Railway —
every existing session is invalidated immediately, because the cookie is signed
with the passphrase itself.

### What it should become, once you have a domain

**Cloudflare Access**, free for personal use. It puts a Cloudflare login in
front of the whole site: you enter your e-mail address, Cloudflare e-mails you a
six-digit code, and only the addresses you list can get in. No identity provider
to configure, no passwords, and it works identically on an iPhone.

It requires the site to be on a domain you have added to Cloudflare, which is
why it is not the day-one answer. When you get there, §11 has the steps. The
passphrase gate stays on underneath as a second lock.

---

## 8. Updating the app afterwards

```
you push to the deployment branch on GitHub
        ↓
Railway builds the Dockerfile
        ↓
inside that build:  client bundle → Artifact bundle → the full test suite
        ↓             (any failure here stops the image existing)
health check on /health
        ↓
the new version goes live; the old one is replaced
```

**The gate is real.** If the bundle fails to build or a single test fails, the
image is never produced and Railway keeps serving the previous version. Nothing
broken can reach the live URL by pushing.

The typecheck runs separately, in GitHub Actions (`.github/workflows/verify.yml`),
because it needs TypeScript from npm and the image build is deliberately
offline — a registry outage should not be able to block a deploy.

**Before you push, run `npm run verify` on your laptop.** It does everything the
deploy does plus the typecheck, in about fifteen seconds, and finding a problem
there is much faster than finding it in a build log.

### Rollback

Railway keeps every previous deployment. **Deployments tab → find the last good
one → ⋯ → Redeploy.** It is live again in about a minute. You do not need to
revert anything in Git to do this; do that afterwards, calmly.

---

## 9. Your Fidelity data, and what "device-local" means

**Nothing about your portfolio is uploaded, ever.** The CSV is read in the
browser, parsed in the browser, and discarded. The normalised holdings are
stored in that browser's local storage. The server has no database, writes no
files, and has never seen a holding.

The consequence, stated plainly:

> **A portfolio imported on your laptop will not appear on your iPhone.**
> Each device keeps its own copy. To see your holdings on a new device, import
> the export again on that device.

Also:

- The portfolio you have today at `127.0.0.1:4317` will **not** appear at the
  live URL. A browser keeps storage separate per site, and those are two
  different sites. Import the export once at the live URL.
- Clearing site data for the live URL clears your imported holdings on that
  device. Watchlists and research notes go with them.
- Settings → Export downloads everything as JSON, and Import reads it back. That
  is the way to move a portfolio between devices deliberately.

Cross-device sync is not in this phase. It would mean a server-side database
holding your positions, which is a much bigger decision than a deployment.

---

## 10. Home screen on iPhone and iPad

The live site is installable. In Safari: **Share → Add to Home Screen**. It
opens full-screen with its own icon, without Safari's address bar.

There is deliberately **no offline mode**. A cached price you cannot tell is
stale is precisely the failure this application's provenance labelling exists to
prevent, so the app always loads live and says `DEMO`, `EOD` or `LIVE` for every
figure.

---

## 11. Custom domain, when you want one

1. In Railway: **Settings → Networking → Custom Domain**, enter
   `markets.yourdomain.com`. Railway shows you a `CNAME` record.
2. At your DNS provider (or Cloudflare, if the domain is there), add that CNAME.
3. Wait a few minutes. Railway issues the HTTPS certificate itself.

Nothing in the application needs changing — it generates no absolute URLs.

**Then, to add Cloudflare Access:**

1. Move the domain's DNS to Cloudflare if it is not there already (free).
2. Cloudflare dashboard → **Zero Trust → Access → Applications → Add an
   application → Self-hosted**. Domain: `markets.yourdomain.com`.
3. Add a policy: **Action: Allow**, **Include: Emails →** your e-mail address.
4. Leave login methods at the default; **One-time PIN** needs no setup.

From then on, opening the site e-mails you a code. The passphrase gate stays
behind it.

---

## 12. Credential rotation — do this before you go live

Some development credentials were visible during setup on your laptop. Treat
them as compromised and replace them. **Rotate first, then paste the new values
into Railway** — that way the old ones never go near the live deployment.

- [ ] **Alpaca** — app.alpaca.markets → API Keys → regenerate. Alpaca shows the
      secret once. Copy it straight into Railway.
- [ ] **Tiingo** — tiingo.com → your account page → regenerate the API token.
- [ ] **FRED** — fredaccount.stlouisfed.org/apikeys → request a new key, delete
      the old one.
- [ ] **`SEC_USER_AGENT`** — this is not a secret, but it must be a real
      contact. The SEC requires it and blocks requests that use a placeholder.
      `.env.example` ships `LES Markets Personal Research (you@example.com)` —
      **replace `you@example.com` with your actual address.**
- [ ] **`LES_ACCESS_PASSPHRASE`** — generate a fresh one for production. Do not
      reuse anything you have typed into a terminal.

None of these are rotated by this repository or by anyone but you. After
rotating, update `.env` on your laptop too, or local live data stops working.

---

## 13. Logging and privacy

What the server prints:

- one startup block: build id, which port, whether access is configured, and how
  each provider slot resolved;
- one line per failed API call: the cache key (`quotes:AAPL,MSFT`) and the error
  message;
- one line per failed sign-in attempt, with no detail at all.

What it never prints: a credential, a header, a cookie, an account number, a
holding, or the contents of a CSV. There is no analytics of any kind, no
third-party script in the page, and the browser makes no cross-origin request —
the Content-Security-Policy forbids it.

---

## 14. Caching, and what a restart costs

The server cache is **in memory only**. No Redis, no Postgres, no disk.

A restart — a deploy, a platform migration, a crash — empties it. The cost is
that the next request for each panel goes upstream instead of being served from
memory: a few hundred milliseconds, and a handful of API calls against
allowances measured in thousands per day. Nothing is lost, because nothing in
the cache is anything but a copy of what a provider already said.

This is why there is no database in the deployment. Adding one would mean
running, backing up and paying for a service whose only job would be to avoid a
few seconds of latency after a deploy.

`GET /api/system/cache` reports every entry currently held, who supplied it,
when, and under which policy.

---

## 15. Health check

`GET /health` — open, unauthenticated, because the platform must be able to ask.

```json
{
  "status": "ok",
  "build": "f30f3ac",
  "startedAt": "2026-09-14T20:00:00.000Z",
  "uptimeSeconds": 412,
  "time": "2026-09-14T20:06:52.000Z",
  "access": { "enforced": true, "configured": true },
  "providers": { "market": "live", "macro": "live", "filings": "unconfigured" }
}
```

It reports the state of things and never a value: no keys, no environment
variables, no account or portfolio data. `build` is the commit SHA when the
platform supplies one, which makes "has my push gone live?" answerable at a
glance.

---

## 16. Security headers

Applied to every response in production:

| Header | Why |
| --- | --- |
| `Content-Security-Policy` | No third-party scripts, styles, frames or connections. The one inline script in the document is allow-listed by hash, computed from the bytes being served. |
| `Strict-Transport-Security` | A phone that follows an `http://` link is upgraded before it leaves. Sent only over HTTPS in production, so it cannot break local development. |
| `X-Frame-Options: DENY` | Nobody frames the terminal to capture a passphrase. |
| `Referrer-Policy: same-origin` | A URL containing a ticker never leaves with a click. |
| `X-Content-Type-Options: nosniff` | A JSON response is never executed as script. |
| `Permissions-Policy` | Camera, microphone, geolocation and payment are refused outright. |
| `Cache-Control: no-store` | The document, the login page and every API response. No shared cache holds a personalised response. |

Verified against a real browser: the policy is strict and the application loads
with no console errors.

---

## 17. Known limitations

- **No cross-device portfolio sync.** By design, this phase. §9.
- **The cache empties on every deploy.** §14.
- **One passphrase, not accounts.** Fine for one reader; it is not a
  multi-user system and should not become one without a real identity provider.
- **Railway's generated domain is a public hostname.** It is unguessable and
  gated, but it exists on the internet. A custom domain plus Cloudflare Access
  (§11) is the stronger position.
- **The Docker image cannot be built in the environment this was written in** —
  no Docker daemon is available there. The build *context* is reproduced from
  `.dockerignore` and every command inside the image is run against it, which is
  what caught the first build's failure; but the image layers themselves are
  first assembled on Railway.

  The first production build did fail, for a reason worth recording: a test
  audits `.github/workflows/verify.yml` for credential-shaped values, and
  `.dockerignore` excluded `.github` from the build context. Two files
  disagreed and nothing compared them. A test now does — see *the build context
  contains every file the suite audits* in `tests/deployment.test.ts`.
