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

**Why it wins.** It is the only candidate that is simultaneously free at
personal scale, deep in history, explicit about non-commercial use, and actually
carrying the funds in question. Its NAV is a real published NAV rather than a
fund's tracking ETF or a modelled price.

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

The mutual fund line reports the fund tested, the NAV, and the date it was
struck — or `SKIP` if no key is configured, which is not a failure. It never
prints the key.
