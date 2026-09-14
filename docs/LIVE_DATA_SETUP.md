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

**The strip along the top is real too, but it is yesterday's close.** The S&P
500, Nasdaq 100, Dow, VIX, WTI crude and the broad dollar index come from the
Federal Reserve's FRED service using the same free key as the Macro screens —
so they need no extra setup, and they are labelled `EOD` rather than `LIVE`.

That distinction is worth understanding. FRED publishes a day's closing level
on the *following* business morning. So while the market is open, the S&P tile
shows Friday's close, and the move shown is Friday against Thursday. It is a
true statement about a completed session, not a stale statement about today,
and the tooltip says exactly that.

**Three tiles stay empty, showing a dash.** This is deliberate and permanent:

- **Russell 2000** — FTSE Russell stopped allowing FRED to carry its index
  levels in 2019, and licenses them commercially. IWM is a fund that tracks the
  Russell 2000; it is not the Russell 2000, so it is not shown under that name.
- **Gold** — the London gold auction price used to be on FRED. Its administrator
  withdrew it: the daily series in 2022, the remaining history in March 2025.
  There is no free daily gold price left on FRED. GLD is a fund that holds
  bullion, not the gold price, so it is not shown under that name either.
- **Dollar (DXY)** — the ICE Dollar Index is licensed by ICE. The Federal
  Reserve publishes its own dollar index, which is genuinely different: 26
  currencies instead of six, reweighted every year instead of frozen since 1973,
  sitting at a different level. That one *is* shown, under its own name, "Broad
  Dollar" — not as a stand-in for DXY.

**Market Pulse stays synthetic.** Sector performance, the heat map, breadth and
the movers lists are claims about the whole US market, and no free source covers
it: Alpaca's free tier has no screener and FRED publishes index levels rather
than constituents. What could be computed is a ranking within the ~90 companies
LES | Markets follows, which is a real fact about a small list and a false one
about the market — so those panels name their universe and stay `DEMO`.

`docs/ALPACA_MARKET_DATA.md` and `docs/DATA_DICTIONARY.md` have the full detail.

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

## Mutual funds — Tiingo

Only needed if you hold mutual funds — Fidelity index funds and the like.
Everything else works without it.

1. Register at **https://www.tiingo.com**. The free tier is enough.
2. Copy the API token from your account page.
3. In `.env`:
   ```
   TIINGO_API_KEY=your token here
   ```
4. Restart.

A mutual fund works differently from a stock, and LES | Markets shows it
differently. There is no continuous market in fund shares: the fund computes one
price — its net asset value — after the close each business day, and every order
placed that day executes at it. So a fund row shows the NAV and the date it was
struck, and shows no intraday price, no bid or ask, no volume and no day range.
Those are not missing; they do not exist.

In your portfolio, a line under the totals tells you when any holding is
NAV-priced. That matters most for Day P&L: in a portfolio holding both, that
figure is your stocks' move since this morning plus your funds' move since the
night before last.

A fund's NAV date is normally **yesterday's, or Friday's on a Monday** — that is
correct, not a fault. The fund has not struck today's NAV yet. If a NAV falls
two or more trading days behind, the row says `stale` so you can tell the two
apart without counting days yourself.

**Without a key, mutual funds show no price at all** rather than a made-up one —
a fabricated NAV would make your portfolio total wrong by an amount you could
not see. `docs/MUTUAL_FUNDS.md` explains the provider choice.

This has been checked against the live service: FXAIX, FSKAX and FZROX all
returned real NAVs. Another fund may not be covered — if so, it will say so
rather than guessing.

---

## Economic data — FRED

Free, instant, and does two jobs: it makes the Macro section real — inflation,
employment, GDP, rates — **and** it supplies the index levels, VIX, oil and gold
on the strip at the top of every screen.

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
