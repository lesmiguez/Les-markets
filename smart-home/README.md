# Home — one dashboard for SmartThings, Google Home and ADT+

A phone-friendly web app for your whole house: alarm, locks, garage, thermostats, lights, plugs, cameras and sensors. It connects to **Home Assistant**, which acts as the hub for everything else. There's nothing to build or install: it's six static files.

## Setup (about 20 minutes, one time)

### 1. Get Home Assistant running
The easiest way is a **Home Assistant Green** (about $99): plug it into your router and open `http://homeassistant.local:8123` on your phone or computer. Create your account when it asks.

### 2. Connect your stuff to Home Assistant
In Home Assistant, go to **Settings → Devices & services → Add integration**:

| What | How |
|---|---|
| **SmartThings** | Search "SmartThings" and sign in with your Samsung account. Everything SmartThings controls shows up. |
| **Google / Nest** | Devices that support Matter can be added straight to Home Assistant (Add integration → Matter). Nest thermostats and cameras use the "Google Nest" integration. |
| **Google voice control** | Optional: Settings → Home Assistant Cloud (about $65/yr) → Google Assistant. "Hey Google" can then control everything. |
| **ADT+** | ADT doesn't offer a public connection. If an alarm panel shows up (through SmartThings or another integration), the app gives you Disarm / Home / Away buttons. If not, the app says so and you keep using the ADT+ app for arming. Any sensors that do come through still show under **Sensors**. |

### 3. Put this app on Home Assistant
Copy this `smart-home` folder into Home Assistant's `www` folder, so you end up with `/config/www/smart-home/index.html`.

The easy way: in Home Assistant, **Settings → Add-ons → Add-on store → "File editor"** (or "Samba share" to drag and drop from your computer). Create the `www` folder if it doesn't exist. **If you just created `www`, restart Home Assistant once.**

### 4. Open it
Go to **`http://homeassistant.local:8123/local/smart-home/index.html`**, tap **Sign in with Home Assistant**, and log in with your normal Home Assistant username and password. You'll stay signed in.

On your phone, use **Share → Add to Home Screen** (iPhone) or **⋮ → Add to Home screen** (Android) to get an app icon.

Away from home? With Home Assistant Cloud, open the same path on your remote address: `https://<your-id>.ui.nabu.casa/local/smart-home/index.html`.

## Using it
- **Tap** a light, plug, lock or garage door to switch it. Unlocking, opening the garage and disarming always ask first.
- **Slide** to dim lights. **− / +** changes the thermostat; it sends one update when you stop tapping.
- **Tap a camera** to see it full-screen (live where the camera supports it).
- **⚙ Settings** lets you hide anything you don't want on the dashboard, and sign out.
- **Look around with demo data** on the sign-in screen shows the app with pretend devices. The demo alarm code is `1234`.

## Good to know
- The app only talks to your own Home Assistant. Your sign-in is stored in this browser and nowhere else.
- If you host the files somewhere other than Home Assistant, the browser will block the sign-in until that site's address is added to `http: cors_allowed_origins` in Home Assistant's `configuration.yaml`. Keeping the files inside Home Assistant avoids that.
- Rather paste a token? Under "Use an access token instead" on the sign-in screen. Create one in Home Assistant under your profile → Security → Long-lived access tokens.
