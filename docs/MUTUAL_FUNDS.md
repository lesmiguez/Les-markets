# Mutual funds

How LES | Markets prices a mutual fund, which providers were considered, and
why the one chosen was chosen.

---

## 1. What a mutual fund is, for our purposes

Everything below follows from one fact: **a mutual fund is not a stock with a
slower ticker.**

There is no continuous market in fund shares. There is no bid and no ask. There
is no intraday high, low or volume. Every order placed during the day —
whether at 09:31 or 15:59 — executes at the same price: the net asset value
struck after the close, computed from the fund's own holdings and published that
evening.

So the interface must not show, for a fund:

| Never shown | Because |
| --- | --- |
| An intraday price | There isn't one. The NAV is struck once |
| A bid, ask or spread | Shares are bought from and sold to the fund, not on a venue |
| Volume | Fund shares are created and redeemed, not traded |
| A day range | There is one price per day, so a range is a single point |
| A market session | A fund is not listed on an exchange and has no session |
| `LIVE`, or any feed label | It is `EOD` by construction, and `LIVE · IEX` would be false twice over |

What it does show: the NAV, the date it was struck, and the change against the
previous NAV. `src/providers/live/nav.ts` populates those three and deliberately
nothing else — a missing field means "does not exist", not "we failed to fetch
it", and every consumer treats it that way.

**Fidelity funds specifically.** FXAIX, FSKAX, FZROX and the rest behave exactly
as above. They are named here because they are the funds this work was built
for; nothing in the implementation is Fidelity-specific.

---

## 2. Provider research

The requirement: current and historical NAV for US open-end mutual funds,
including Fidelity's index funds, from a source that permits this use, without
scraping.

> ### ⚠ Live verification has not yet succeeded
>
> On the owner's machine, with a valid `TIINGO_API_KEY`, `npm run verify:live`
> reported **no NAV for FXAIX, FSKAX or FZROX**. The adapter at the time
> swallowed the reason, so the cause is not yet known — see §7, which records
> what was wrong with the diagnosis and what to run now. Treat the coverage
> claims below as the vendor's, not as verified by us.

### Selected — Tiingo

| | |
| --- | --- |
| **Coverage** | ~33,000 US mutual funds and closed-end funds |
| **History** | NAV back to the 1970s, adjusted and unadjusted |
| **Freshness** | NAV updated overnight, around 00:00 ET, for the previous session |
| **Cost** | Free tier for personal, non-commercial use; ~$30/month for the personal paid tier; ~$50/month commercial |
| **Limits** | Metered per hour and per day. The published free-tier ceilings have moved more than once — see the caution below |
| **Fidelity funds** | Covered |
| **Distributions / splits** | Available through separate corporate-actions endpoints; not used here |
| **Auth** | Token, sent as an `Authorization` header |

**Why it was chosen.** It is the only candidate that is simultaneously free at
personal scale, deep in history, explicit about non-commercial use, and — per
its own coverage statements — carrying the funds in question. Its NAV is a real
published NAV rather than a fund's tracking ETF or a modelled price.

**What is not yet confirmed.** Every figure in the table above comes from
Tiingo's published coverage and pricing material. None of it has been confirmed
against the live API for these three tickers, and the one live attempt returned
nothing. Vendor coverage pages describe the whole catalogue; what a *particular
plan* may request is a separate question, and it is the question §7 exists to
settle.

**A caution about the free tier.** Reports of Tiingo's free allowance differ —
figures seen while researching this ranged from 1,000 requests a day down to 25.
That range matters less than it looks: a NAV changes once a day, and the cache
policy holds one for an hour (`server/freshness.ts`), so a portfolio of a dozen
funds makes a handful of requests a day. But **verify the current limit on your
own account** rather than trusting a number in this file.

### Considered and rejected

| Provider | Why not |
| --- | --- |
| **EODHD** | Genuinely viable: 20,000+ US funds with NAV, yields, expense ratios and holdings. Rejected on the free tier's 20 calls/day and fundamentals pricing from ~$60/month. Reasonable second choice if Tiingo's coverage disappoints — the adapter interface would not change |
| **Financial Modeling Prep** | Has ETF and mutual fund information endpoints, but NAV history depth and quality are less clear, and the free plan is described by its own documentation as suitable for testing rather than use |
| **Twelve Data** | Supports mutual fund queries, but the useful depth sits on paid tiers and the free allowance is aimed at equities |
| **Alpha Vantage** | No mutual fund NAV |
| **Alpaca** | No mutual funds at any tier. It is an equity and ETF API, and asking it for a fund ticker risks an answer about an entirely different instrument |
| **Polygon.io** | Stocks, options, FX and crypto. No open-end funds |
| **SEC N-PORT / N-CEN** | Authoritative and free, and the right answer to a different question. Fund holdings and NAV are reported monthly or quarterly with a lag of up to 60 days — useless for "what is this fund worth today" |
| **NASDAQ Mutual Fund Quotation Service (MFQS)** | The actual source of record: funds report their NAV to it nightly. No free public API; access is a commercial arrangement |
| **Fidelity** | No public API for fund NAV |
| **Yahoo Finance scraping** | Excluded by policy, and correctly so. It breaks without notice, it violates terms, and a research process built on it fails on the day it matters |

---

## 3. Setting it up

One line in `.env`, then restart:

```
TIINGO_API_KEY=
```

Get a key by registering at **https://www.tiingo.com** — the free tier is
sufficient. The token is read only by the server process, sent as a request
header (never as the `?token=` query parameter Tiingo also accepts, because a
URL reaches logs and error messages in ways a header does not), and never
returned to the browser.

**Without it**, mutual funds report no price. That is the intended behaviour
rather than a limitation: the demo engine has no mutual fund universe, and
inventing a NAV for a fund someone actually holds would produce a portfolio
total that is wrong by an amount nobody could see.

---

## 4. How a fund behaves in the application

### Watchlists

A fund row shows its NAV, the NAV date, and the change against the previous NAV.
The valuation columns — market cap, P/E, EV/EBITDA, free cash flow yield — are
empty, because those describe a company and a fund is not one. The `52W range`
column is empty for the same reason the day range is: it would need intraday
extremes that do not exist.

### Portfolio

A fund position is valued at its most recent NAV, and the portfolio total
includes it. What the total additionally carries is a statement of what it is
made of: when any holding is NAV-priced, a line under the summary says so and
names the NAV date.

This matters most for **Day P&L**. In a portfolio holding both, that figure is
a stock's move since this morning plus a fund's move since the night before
last. It is a real number; it is not "today's move", and presenting it without
qualification would imply that it is.

### Charts

A fund's price history is one point per day. Intraday timeframes collapse to the
same daily series rather than interpolating — there is no five-minute NAV, and
drawing a smooth line between two daily points would be drawing data that does
not exist.

### Company pages

A fund has no filings, no financial statements and no sector. Those panels
report unavailable rather than showing a company's worth of empty rows.

---

## 5. Caching and rate limits

A NAV changes once per business day, so it is cached for an hour rather than
for the fifteen seconds an equity quote gets (`server/freshness.ts`, class
`nav`). Concurrent requests for the same fund share one round trip, and the
adapter is rate-limited to one request per second — far below any published
Tiingo ceiling, and a NAV does not reward going faster.

If the request allowance is exhausted, the error says so and the last retrieved
NAV continues to be served, marked `STALE`. That is correct rather than a
compromise: a NAV retrieved this morning is still last night's NAV, whatever the
allowance is doing.

---

## 6. Verifying it

```bash
npm run verify:live
```

The mutual fund line reports each fund tested, its NAV and the date it was
struck — or, for any fund that failed, the HTTP status and **Tiingo's own
sentence about why**. It never prints the key.

---

## 7. The failed live verification, and how it is now diagnosed

### What happened

`npm run verify:live` on the owner's machine, with a valid key, reported:

```
✗ Mutual fund NAV
  none of FXAIX, FSKAX, FZROX returned a NAV
```

That message is useless, and that was a defect in this adapter rather than a
fact about Tiingo.

### Why it was useless

Three faults, all now fixed:

1. **An empty `200` was silent.** Tiingo answering `[]` parsed to zero
   observations, which produced a `null` quote, which was filtered out. A fund
   could disappear with no error raised anywhere.
2. **`quotes()` discarded every rejection.** It settles each symbol
   independently so that one bad fund does not empty a watchlist — correct —
   but it threw the reason away with the row.
3. **Tiingo's own explanation was read and dropped.** `describeFailure` read the
   response body and then ignored it. A `403` was reported as "check your key",
   which is actively misleading if the key is fine and the *plan* is the
   problem.

### What now happens

- An empty response raises `no_data`, naming the symbol and the window.
- A `403` raises `not_permitted` — "the key was accepted but this request is not
  permitted" — and is no longer confused with a bad key.
- Every error carries Tiingo's own sentence: `Tiingo said: "…"`.
- `NavProvider.probe()` exists for verification and swallows nothing.
- `verify:live` probes each fund separately and prints the status per fund.

### What to run next

```bash
npm run verify:live
```

The mutual fund line will now say which of these it is:

| What you see | What it means | What to do |
| --- | --- | --- |
| `[not_permitted] … 403 …` | The key works; the plan does not cover this request | Check the plan's entitlements, or move to the replacement path below |
| `[not_covered] … Ticker not found …` | Tiingo does not carry this ticker | Replacement path below |
| `[no_data] … no NAV rows …` | Ticker accepted, no rows in the window | Likely a coverage gap; report the exact message |
| `[rate_limited] …` | Allowance exhausted | Wait for the reset and re-run |
| `[bad_credentials] … 401 …` | The key really is wrong | Re-copy it from the Tiingo account page |

To check one fund by hand without this application (replace `$TOKEN`; the
command reads it from your environment rather than printing it):

```bash
curl -s -o /dev/null -w "%{http_code}\n" \
  -H "Authorization: Token $TIINGO_API_KEY" \
  "https://api.tiingo.com/tiingo/daily/fxaix/prices?startDate=2026-08-01"
```

### If Tiingo turns out not to serve these funds

Do not work around it. In order of preference:

1. **EODHD** — 20,000+ US funds with NAV. Free tier is 20 calls/day; mutual fund
   fundamentals sit on a paid tier from roughly $20–60/month. The closest
   drop-in: the adapter interface would not change, only the transport.
2. **Twelve Data** — supports mutual funds, but the useful depth is paid.
3. **Financial Modeling Prep** — fund endpoints exist; NAV history depth and
   quality are unverified.
4. **A paid Tiingo tier** — if the free plan is the only obstacle, this is the
   smallest change of all.

Not acceptable: scraping Fidelity or Yahoo, deriving a NAV from a tracking ETF,
or carrying yesterday's NAV forward as though it were today's. Until a provider
is confirmed, the correct state is the one the application already implements —
mutual funds report **no price**, and the portfolio total is short by the value
of those holdings rather than wrong by an invisible amount.
