# Deploying Home OS

Everything here runs on Cloudflare's free plan. Plan on about 30 minutes, plus waiting for Google's approval if you use Nest.

## 1. Cloudflare

```bash
npm install
npx wrangler login
npx wrangler d1 create home-os          # copy the database_id into wrangler.toml
npx wrangler secret put SETUP_CODE      # any long random phrase; you type it once during setup
openssl rand -base64 32 | npx wrangler secret put ENCRYPTION_KEY
npm run deploy                          # builds, migrates the database, deploys
```

1. Open the `*.workers.dev` address that `npm run deploy` prints, or attach your own domain under **Workers → Settings → Domains**.
2. Enter the setup code, your name and the home's name, then create your passkey. You're now the owner.

> Choose the final address before anyone creates a passkey. Passkeys are tied to the domain, so moving to a new domain later means everyone has to register again.

To try the app with sample devices, set `DEMO_MODE = "true"` in `wrangler.toml` and deploy again. Turn it off for real use.

## 2. Samsung SmartThings

1. Subscribe to the **SmartThings API Developer Plan** in the SmartThings Developer Workspace.
2. Install the SmartThings CLI and create an OAuth-In app:

   ```bash
   npm i -g @smartthings/cli
   smartthings apps:create
   ```

   - Type: **OAuth-In App**
   - Scopes: `r:devices:*`, `x:devices:*`, `r:locations:*`
   - Redirect URI: `https://YOUR-DOMAIN/oauth/smartthings/callback`
3. Save the client ID and secret it prints:

   ```bash
   npx wrangler secret put SMARTTHINGS_CLIENT_ID
   npx wrangler secret put SMARTTHINGS_CLIENT_SECRET
   ```

4. In Home OS, go to **Settings → Services → SmartThings → Connect** and approve access.

## 3. Google Nest

1. Register at the [Device Access Console](https://console.nest.google.com/device-access) ($5, once).
2. In Google Cloud, create an **OAuth client** of type Web application, with this redirect URI:
   `https://YOUR-DOMAIN/oauth/nest/callback`
   - Publish the OAuth consent screen (**In production**). Otherwise Google expires the sign-in after 7 days.
3. In the Device Access Console, create a project with that OAuth client ID, then enable events.
4. In Google Cloud Pub/Sub, create a **push** subscription on the topic the console shows:
   - Endpoint: `https://YOUR-DOMAIN/hooks/nest?token=RANDOM_TOKEN`
   - `RANDOM_TOKEN` is a long random value that you also store in the next step.
5. Save the secrets:

   ```bash
   npx wrangler secret put NEST_PROJECT_ID      # the Device Access project ID
   npx wrangler secret put GOOGLE_CLIENT_ID
   npx wrangler secret put GOOGLE_CLIENT_SECRET
   npx wrangler secret put NEST_PUBSUB_TOKEN    # the same RANDOM_TOKEN
   ```

6. In Home OS, go to **Settings → Services → Google Nest → Connect** and choose which devices to share.

## 4. Household

1. In **Settings → People → Invite**, create a link for each person and send it privately.
2. Each person opens the link on their own phone and creates a passkey there.
3. Each person can add more passkeys, for example for a laptop, under **Settings → Your passkeys**.
4. To install the app, open Home OS on a phone and choose **Add to Home Screen**.

## Deploying from a restricted network

`wrangler deploy` uploads the web app's files with a short-lived upload token. Some corporate or sandboxed networks rewrite API credentials, and Cloudflare then rejects that upload with `401 Unauthorized`. If that happens to you:

1. Copy `wrangler.toml` to `wrangler.deploy.toml`. That file is gitignored, so it can hold your database ID.
2. In the copy, set `main = "src/worker/standalone.ts"`.
3. In the copy, remove the `[assets]` section.
4. Run `npm run deploy:embedded`.

This bundles the same files into the Worker, with the same security headers.

## Secrets reference

| Name | Purpose |
| --- | --- |
| `SETUP_CODE` | Required to create the first owner. Setup is locked without it. |
| `ENCRYPTION_KEY` | 32 random bytes, base64. Encrypts service sign-ins in the database. |
| `SMARTTHINGS_CLIENT_ID`, `SMARTTHINGS_CLIENT_SECRET` | SmartThings OAuth app. |
| `NEST_PROJECT_ID`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google Device Access and OAuth. |
| `NEST_PUBSUB_TOKEN` | Proves Nest event pushes come from your Pub/Sub subscription. |

A service appears in Settings only once its secrets are set.
