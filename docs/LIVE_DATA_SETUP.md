# Turning on live data

This page is for setting up LES | Markets, not for changing it. No code is
involved. You will edit one text file, save it, and restart the application.

Everything here is optional. LES | Markets runs without any of it, on synthetic
data that is clearly labelled `DEMO` throughout. Nothing is ever presented as
real when it is not.

---

## The file you edit

There is one file, called **`.env`**, in the main project folder — the same
folder as `package.json`. It holds your keys and is never shared, never
uploaded, and never committed to git.

**If `.env` does not exist yet**, make a copy of `.env.example` and name the
copy `.env`. In a terminal, from the project folder:

```bash
cp .env.example .env
```

`.env.example` is the template. It contains every setting with the values left
blank, and a note above each one. Your real values go in `.env` and nowhere
else — not in `.env.example`, not in a source file, and not in a chat window
with anyone, including an AI assistant.

Lines in `.env` look like this:

```
ALPACA_API_KEY_ID=PK7EXAMPLE0000000000
```

The name, then `=`, then the value. No spaces around the `=`, and no quotes.

---

## Market prices — Alpaca

This is the one that makes stock prices real.

### 1. Get your two values

1. Sign in at **https://app.alpaca.markets**.
2. Find the **API Keys** section of your dashboard and generate a key.
3. Alpaca shows you two things:
   - a **Key ID** — shorter, and readable again later
   - a **Secret Key** — longer, and **shown only once**

Copy both now. If you lose the Secret Key, you cannot look it up; you generate
a new pair and use those instead. That is normal and costs nothing.

### 2. Put them in `.env`

Find these two lines and put your values after the `=`:

```
ALPACA_API_KEY_ID=your key id here
ALPACA_API_SECRET_KEY=your secret key here
```

Save the file.

### 3. Restart

Stop the application if it is running — press **Ctrl+C** in the terminal window
where it is running — and start it again:

```bash
npm run serve
```

Then open **http://localhost:4317**.

Restarting is required. The keys are read once, when the application starts, so
a running application will not notice a change to `.env`.

### 4. Check that it worked

Two ways, and the first takes five seconds.

**In the application.** Open **Settings → Data providers**. The row labelled
**Market** should say **LIVE**, followed by which feed it is using — most
likely `LIVE · IEX`. If it says `DEMO`, the reason is printed next to it,
along with the exact line to change.

**From the terminal.** Run:

```bash
npm run verify:live
```

This contacts each source once and prints a line for each. The Alpaca line
reports which feed your subscription entitles and the current price of four
well-known stocks. It never prints your keys.

A `✓` means it works. A `✗` prints what went wrong. The most common causes:

| What you see | What it means |
| --- | --- |
| *Alpaca rejected the credentials* | A typo, a stray space, or the Secret Key pasted into the Key ID line. Check both lines |
| *not set — see .env.example* | The lines are still blank, or you edited `.env.example` instead of `.env` |
| Settings still says `DEMO` | The application was not restarted |

---

## What you will and will not see

**Real prices** appear on company pages, watchlists, your portfolio, and every
price chart. Those are actual trades.

**Some things stay marked `DEMO`, and this is deliberate.** The strip along the
top — S&P 500, Nasdaq, Dow, VIX, oil, gold, the dollar, the 10-year — and the
whole Market Pulse page (sector performance, the heat map, top movers, breadth)
remain synthetic.

The reason is worth a paragraph, because otherwise it looks like something is
broken.

Alpaca sells data on **stocks and funds**. It does not sell the S&P 500 index
itself — that number is licensed by S&P Dow Jones, and the same is true of the
Nasdaq-100, the Dow, the Russell 2000 and the VIX. There *is* a fund called SPY
that tracks the S&P 500 closely, and a great many applications show SPY's price
under the heading "S&P 500". They are not the same number. This one will not do
that. Where the real thing is not available, the panel says `DEMO`.

The same goes for "Top Movers". A genuine top-movers list is drawn from
thousands of stocks. This application follows 89 companies. The biggest riser
among 89 is a real fact about a small list, not the day's top mover, and
labelling it as one would be inventing a statistic.

`docs/ALPACA_MARKET_DATA.md` has the full list of what changes and what does
not.

### About the feed label

Next to prices you will see `LIVE · IEX` or `DELAYED · SIP`. Both are real
data, and the difference is worth knowing:

- **`LIVE · IEX`** — a real trade, happening now, from the IEX exchange. IEX is
  one of many US exchanges, carrying roughly 2% of trading. So the price is
  genuine, but it is not necessarily the very last trade anywhere in the
  country. On a heavily traded stock like Apple the difference is pennies; on a
  quiet one it can be larger.
- **`DELAYED · SIP`** — every US exchange combined, which is the official
  number, but fifteen minutes behind.
- **`LIVE · SIP`** — both at once: every exchange, in real time. This requires
  a paid Alpaca subscription. If you have one, LES | Markets will find and use
  it automatically, with nothing to configure.

Outside market hours you will see `EOD · IEX` instead. That is the same real
trade — the last one before the market closed — labelled as what it is rather
than as something happening now.

Clicking any figure shows where it came from, including which feed, whether
that feed covers all exchanges, and the time of the trade itself — not the time
we fetched it.

---

## Economic data — FRED

Free, instant, and makes the Macro section real: inflation, employment, GDP,
rates and the rest.

1. Create an account at **https://fredaccount.stlouisfed.org/apikeys** and
   request an API key. It is issued immediately.
2. In `.env`:
   ```
   FRED_API_KEY=your key here
   ```
3. Restart.

The Treasury yield curve needs no key at all and is on by default.

---

## Company filings and financial statements — SEC

Free, and no key. The SEC asks only that requests identify who is making them,
so put your own email address in this line:

```
SEC_USER_AGENT="LES Markets Personal Research (you@example.com)"
```

Restart. Company financial statements and filings then come from the companies'
own SEC submissions.

---

## Keeping your keys safe

A few rules, and they are short because they matter.

- **`.env` is the only place keys belong.** It is excluded from git and is
  never uploaded anywhere.
- **Never paste a key into a chat**, an issue, a screenshot, or a message — to
  a person or to an AI assistant. Nobody needs to see it to help you. If one
  ever gets out, go to the provider's dashboard and regenerate it; the old one
  stops working immediately.
- **Keys never reach your browser.** The application's own server holds them
  and fetches data on the page's behalf. The page itself never sees them, which
  is why the build refuses to produce browser code that could carry one.
- **Settings shows presence, never values.** It will tell you a key is set. It
  will not show you the key.
- **The Claude Artifact version has no keys and no server.** It runs entirely
  on demo data, by design. See `docs/ARTIFACT_ACCESS.md`.

---

## If something is not working

1. **Check Settings → Data providers first.** Each slot says its state, why it
   is in that state, and what to change. That answers most questions without
   reading anything else.
2. **Run `npm run verify:live`.** It reports each source separately, so you can
   see that FRED works while Alpaca does not, rather than guessing.
3. **Confirm you edited `.env`, not `.env.example`.**
4. **Confirm you restarted.**
5. **A `STALE` label is not a failure.** It means a real figure is being shown
   from cache because the source cannot be reached at that moment. The popover
   says when it was retrieved. It will refresh itself when the source returns.
