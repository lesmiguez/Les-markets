# Alpaca market data

What LES | Markets asks Alpaca for, what it refuses to ask for, and how every
figure that comes back is labelled.

Two sentences first, because they govern everything below.

**Alpaca carries US stocks and ETFs.** It does not carry index levels, futures
or FX, and no fund that tracks an index is displayed under that index's name.

**The feed is always stated.** A price is `LIVE · IEX`, `DELAYED · SIP` or
`LIVE · SIP`. Never just "live", because those three are materially different
claims and a reader cannot caveat a figure that does not say which it is.

---

## 1. Setting it up

Full step-by-step instructions, written for someone who does not work with
code, are in **[LIVE_DATA_SETUP.md](LIVE_DATA_SETUP.md)**. In short: put two
values in `.env` and restart.

```bash
ALPACA_API_KEY_ID=
ALPACA_API_SECRET_KEY=
```

Nothing else is configured. Which feed you get is decided by your Alpaca
subscription, and the adapter works that out for itself (§3).

---

## 2. What changes, and what does not

This is the part worth reading before you decide the integration is broken.
Several prominent parts of the interface stay marked `DEMO` **on purpose**.

### Live, from Alpaca

| Where | What |
| --- | --- |
| Company Intelligence | Last trade, session change, day range, volume, the price chart at every timeframe |
| Watchlists | Every row, batched into one request per hundred symbols |
| Portfolio | Position marks, and therefore value, cost basis and P&L |
| Search results | Prices on any US stock or ETF |

### Still demo, and why

| Where | Why |
| --- | --- |
| The market ribbon | Every tile is an index, a fixing, a rate or a currency, and Alpaca carries none of them. **These are no longer demo**: as of Phase 2B they come from FRED and the Treasury as `EOD` observations, or report no source at all. See [DATA_DICTIONARY.md](DATA_DICTIONARY.md) §6 and §9 |
| Market Pulse — breadth, sector performance, the heat map, top movers | These are claims about the whole market. This application follows 89 companies. The biggest riser among 89 names is not the day's top mover, and presenting it as one would be inventing a statistic |
| Today's Read | It narrates the market, using the figures above. Mixing a real AAPL print into a paragraph about a synthetic S&P move would produce a paragraph that is true in one clause and false in the next |

None of this is a limitation to work around. **SPY is not the S&P 500.** It is
a fund that tracks it, priced differently, trading at a different number, with
its own supply and demand. Swapping one for the other is the single most
common way a market application starts lying, and it is refused explicitly:
`isAlpacaEligible()` in `src/providers/live/alpaca.ts` lists `SPX`, `NDX`,
`RUT`, `DJI`, `VIX`, `CL`, `GC`, `US10Y` and `DXY` by name and sends them to
the demo engine whatever Alpaca would have answered.

Getting these genuinely *live* needs index data licensed from S&P Dow Jones,
Nasdaq, FTSE Russell and CBOE, or a vendor that resells it. That is a different
provider, not a different query. What Phase 2B added instead is the published
daily close of most of them, free, through FRED — a real `EOD` observation
rather than a synthetic live one.

Mutual funds are likewise outside Alpaca entirely; they are priced at NAV by a
separate route. See [MUTUAL_FUNDS.md](MUTUAL_FUNDS.md).

---

## 3. Feeds

Alpaca serves the same endpoints from three different data sources. They are
not interchangeable.

| Feed | What it is | Delay | Coverage |
| --- | --- | --- | --- |
| `sip` | The consolidated tape — every US exchange, the official national last sale | None | Consolidated |
| `delayed_sip` | The same consolidated tape, held back | 15 minutes | Consolidated |
| `iex` | Trades and quotes from the IEX exchange only | None | Single venue, roughly 2% of US volume |

**IEX is real but partial.** An IEX print is a genuine trade at a genuine
price. It is not the national last sale, and on a thinly traded name it can sit
noticeably away from where the stock is actually changing hands. That is why
the provenance popover on an IEX figure says *"Single venue — not the national
last sale"* rather than leaving the reader to assume consolidated coverage.

### Which feed is asked for

Requests declare an *intent*, and the feed follows from it and from what the
account is entitled to:

| Intent | Free account | Paid (SIP) account |
| --- | --- | --- |
| `current` — a price on screen now | `iex` — real-time matters more than completeness for a number that is about to change | `sip` |
| `context` — chart history, previous closes | `delayed_sip` — a chart wants the complete tape more than it wants the last fifteen minutes | `sip` |

No request is ever sent without a `feed` parameter. Letting Alpaca pick a
default would produce an answer nobody downstream could label.

### How entitlement is discovered

There is no endpoint that reports what a subscription covers. So the adapter
asks for `sip`, and a `403` is the answer:

1. The first request asks for `sip`.
2. A `403` whose body mentions a subscription or a feed is recorded as
   "not entitled", with the time.
3. The request is immediately retried on the fallback feed, and the *real*
   answer is returned. The user sees a price, not an error.
4. SIP is not asked for again for six hours (`SIP_RETRY_AFTER_MS`). Re-probing
   an endpoint that has already said no is both pointless and rude.
5. After six hours one request tries again, so upgrading the subscription is
   noticed without a restart.

A `403` that is *not* about a feed, and any `401`, are treated as what they
are: wrong credentials. That is a configuration problem the user has to fix, so
it is reported as one and not retried.

---

## 4. What a price actually is

A snapshot returns several prices. Which one is displayed matters.

- **The price is the last trade** (`latestTrade.p`) — a transaction that
  happened at a stated time. Not the quote midpoint, which is where someone is
  willing to trade rather than where anyone did. Not the last bar's close.
- **The change is against the previous session's close** (`prevDailyBar.c`),
  which is what "up on the day" means. Not against today's open.
- **No previous close, no quote.** A change of zero would be a claim, and the
  wrong one. The row shows unavailable instead.
- **Today's range is attributed only if the daily bar is today's.** A daily
  bar's high and low describe the session it belongs to. Attaching Friday's
  range to a Monday morning trade would be silently wrong in a way nobody would
  catch.

### Observation time, not retrieval time

The provenance `asOf` is **the trade's own timestamp**. `retrievedAt` is when
we asked. They are different numbers and conflating them produces the specific
failure this codebase is built to avoid: a real Friday closing print shown on a
Sunday afternoon beside a green arrow, implying it is happening now.

Because `asOf` carries the trade's time, both the session and the quality are
computed from *that* timestamp. The same Apple print reads `LIVE · IEX` while
Friday's session is running and `EOD · IEX` when it is read on Sunday, with a
note saying it is the most recent trade from a previous session rather than a
current price. **The number never changes; the claim about it does.** A
real-time feed only produces a real-time figure while the market is trading,
and a `LIVE` chip on a two-day-old print asserts a present tense that is
false.

The session itself comes from the US exchange calendar evaluated in Eastern
time — including daylight saving, the nine market holidays, and half days with
their 13:00 close — and is computed locally rather than requested. That means
the status chip stays correct when Alpaca is unreachable, and it is one fewer
request on every poll. `src/providers/live/marketSession.ts`, tested in
`tests/marketSession.test.ts`.

---

## 5. Provenance vocabulary

Every figure carries one of these. The first three come from Alpaca.

| Label | Meaning |
| --- | --- |
| `LIVE · IEX` | A real trade, from the IEX exchange, moments ago. Single venue |
| `DELAYED · SIP` | The consolidated tape, 15 minutes behind |
| `LIVE · SIP` | The consolidated tape, in real time. Requires a paid subscription |
| `EOD · IEX` / `EOD · SIP` | A real print from a previous session, read after that session ended. The feed is still real-time; the observation is not |
| `DEMO` | Synthetic. Internally coherent, and never presented as real |
| `STALE` | A real observation, served from cache because the source cannot currently be reached. The popover says when it was retrieved |
| `DEGRADED` | The slot is failing and is falling back |
| `UNAVAILABLE` | No honest answer exists. The panel says so rather than showing a number |

The provenance popover on any figure shows the feed, the coverage
(*consolidated* or *single venue*), the market session at the time of
observation, and both timestamps.

---

## 6. Requests

- **Batched.** Up to 100 symbols per snapshot request, so a fifty-name
  watchlist is one round trip.
- **Partial failure is partial.** Batches are settled independently
  (`Promise.allSettled`): one failing batch costs its own symbols, not the
  whole watchlist.
- **Coalesced.** Concurrent requests for the same URL share one round trip —
  the company page, the watchlist and the portfolio all wanting AAPL in the
  same tick is one request, not three.
- **Rate limited** to 3 requests/second. Alpaca's free tier allows 200/minute;
  this leaves headroom for a first paint without approaching the limit.
- **Cached** by class: 15 seconds for a quote while the market is open, 10
  minutes once it has closed (the last print cannot change), 5 minutes for
  price history. `server/freshness.ts` declares each with its reasoning.
- **A symbol Alpaca has no data for is absent from the response**, and
  therefore absent from the result. The row shows unavailable. Nothing is
  filled in.

---

## 7. Trading

**This application places no orders.** There is no order endpoint, no order
code, no Buy or Sell control, no ticket, no execution path, and no connection
to account balances or positions. It reads `data.alpaca.markets/v2/stocks` and
nothing else.

Paper and live Alpaca accounts share the same market-data credentials, so
supplying a live account's key does not expose it to anything here.

---

## 8. Credentials

- Read by `server/env.ts` only, in the Node process.
- Sent as the `APCA-API-KEY-ID` and `APCA-API-SECRET-KEY` request headers,
  never as query parameters.
- Never returned by an API route. Settings reports **presence** — a boolean per
  key — and never a value.
- Never present in a thrown error. Every failure message, including the body of
  an upstream response and the text of a network error, passes through `scrub`,
  which replaces any configured secret with `«redacted»`. This matters because
  a degradation message is shown in the interface: an unscrubbed error is a
  leaked secret.
- Never in browser-delivered JavaScript. `tools/build-artifact.mjs` refuses to
  emit a bundle containing `data.alpaca.markets` or either credential header,
  and `tests/artifact.test.ts` searches every built file for them.

**The Claude Artifact build never receives them.** An artifact is a page anyone
with the link can open, and it has no server to hold a credential. It runs on
the demo engine, entirely and visibly, and that is not a limitation to work
around — see [ARTIFACT_ACCESS.md](ARTIFACT_ACCESS.md).

---

## 9. Files

| File | Responsibility |
| --- | --- |
| `src/providers/live/alpacaFeed.ts` | Feed descriptors, intent → feed policy, entitlement state |
| `src/providers/live/alpacaClient.ts` | Transport: headers, rate limiting, coalescing, failure classification, scrubbing |
| `src/providers/live/alpacaNormalise.ts` | Wire shapes → domain model; snapshot → quote; bars → series; timeframe policy |
| `src/providers/live/alpaca.ts` | The provider: eligibility, batching, and what it refuses to answer |
| `src/providers/live/marketSession.ts` | US exchange calendar in Eastern time |
| `tests/alpaca.test.ts` | Normalisation and policy, against fixtures |
| `tests/alpacaClient.test.ts` | Transport, failure handling, credential boundary |
| `tests/marketSession.test.ts` | Sessions, DST, holidays, half days |

The unit tests never touch the network. The cases that matter are specific
market states — a half day, a weekend, a stock that has not traded since Friday
— and none of them can be summoned from a live endpoint on demand.

`npm run verify:live` is the other half: it contacts Alpaca once, reports which
feed the subscription actually entitles, checks that four liquid symbols come
back with a feed on their provenance and an observation time that is not the
retrieval time, and confirms that `SPX` is refused rather than answered.
