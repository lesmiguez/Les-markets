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

> ### ✓ Live-verified — 11 September 2026 NAVs, read 14 September 2026
>
> `npm run verify:live` on the owner's machine, against the production API with
> a valid `TIINGO_API_KEY`, returned end-of-day NAV for all three funds:
>
> | Fund | NAV | NAV date | Rows |
> | --- | --- | --- | --- |
> | FXAIX — Fidelity 500 Index Fund | 266.59 | 2026-09-11 | 9 |
> | FSKAX — Fidelity Total Market Index Fund | 210.86 | 2026-09-11 | 9 |
> | FZROX — Fidelity ZERO Total Market Index Fund | 26.71 | 2026-09-11 | 9 |
>
> **What that establishes, exactly:** Tiingo serves EOD NAV history for *these
> three symbols* on the account in use. It does **not** establish that every
> Fidelity fund is covered, and this document does not claim it does — the
> provider abstraction stays in place precisely because any further fund is an
> open question until it is asked. A fund Tiingo does not carry reports no NAV
> and says why; it is never estimated.
>
> The NAV date is Friday's, read on a Monday, and that is correct rather than
> stale: a fund strikes one NAV per trading day and Monday's does not exist
> until Monday evening. See §5 on how the two are told apart.

### Selected — Tiingo

| | |
| --- | --- |
| **Coverage** | ~33,000 US mutual funds and closed-end funds |
| **History** | NAV back to the 1970s, adjusted and unadjusted |
| **Freshness** | NAV updated overnight, around 00:00 ET, for the previous session |
| **Cost** | Free tier for personal, non-commercial use; ~$30/month for the personal paid tier; ~$50/month commercial |
| **Limits** | Metered per hour and per day. The published free-tier ceilings have moved more than once — see the caution below |
| **Fidelity funds** | **Live-verified for FXAIX, FSKAX, FZROX** (2026-09-14). Other funds unverified — the abstraction stays for that reason |
| **Distributions / splits** | Available through separate corporate-actions endpoints; not used here |
| **Auth** | Token, sent as an `Authorization` header |

**Why it was chosen, and what has since been confirmed.** It was the only
candidate simultaneously free at personal scale, deep in history, explicit about
non-commercial use, and claiming to carry these funds. The last of those has now
been checked rather than assumed: the endpoint this adapter calls returns real
published NAVs for the three funds above, on the plan in use.

Its NAV is a real published NAV — not a tracking ETF's price, not a modelled
figure. The unadjusted close is used, which is the number the fund published and
a brokerage statement shows; `adjClose` back-adjusts for distributions, which is
right for a return calculation and wrong for "the NAV on Friday".

**Still taken on the vendor's word:** the ~33,000-fund catalogue size, the
1970s history depth, and the exact free-tier request ceiling. Those have not
been exercised here and are not load-bearing for this application.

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

## 5. Current NAV versus stale NAV

A fund strikes one NAV per trading day, published that evening. So the newest
NAV in existence on a Monday morning is **Friday's** — which is exactly what
live verification returned, and it is current rather than stale.

Elapsed time cannot make this distinction: Friday to Monday is three days and
zero missed strikes, while Monday to Thursday is three days and two. So the
test counts **completed trading sessions** since the NAV date
(`completedSessionsSince` in `src/providers/live/marketSession.ts`, which knows
the exchange calendar including holidays and half days).

| Sessions closed since the NAV date | Reading | Shown as |
| --- | --- | --- |
| 0 | The newest NAV that exists | `NAV Sep 11` |
| 1 | A strike may not have posted yet — within publication lag | `NAV Sep 11` |
| 2 or more | Strikes have been missed | `NAV Sep 11 · stale` |

The threshold is two rather than one deliberately. Publication lags by hours and
can slip past midnight; flagging every such case would train the reader to
ignore the flag, which costs more than it saves. A portfolio holding a stale NAV
says so under the totals, separately from the ordinary NAV-priced note.

---

## 6. Caching and rate limits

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

## 7. Verifying it

```bash
npm run verify:live
```

The mutual fund line reports each fund tested, its NAV and the date it was
struck — or, for any fund that failed, the HTTP status and **Tiingo's own
sentence about why**. It never prints the key.

---

## 8. How the diagnosis was fixed

This section records a resolved failure, because the way it failed is worth
keeping.

### What happened

`npm run verify:live` first reported:

```
✗ Mutual fund NAV
  none of FXAIX, FSKAX, FZROX returned a NAV
```

The real cause was a mistyped `TIINGO_API_KEY`. Tiingo answered
`403 {"detail":"Invalid token."}` — but this adapter reported it as
`[not_permitted]`, an entitlement limitation, sending the owner to check a plan
that was never at fault while the actual problem went unnamed. Once the key was
corrected, all three funds priced on the first attempt.

So there were two defects: the message was useless, and when it stopped being
useless it was wrong.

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

### Why it was then wrong

Classifying by HTTP status alone cannot separate "your key is bad" from "your
plan does not cover this", because Tiingo returns **403 for both**. Status is a
transport fact; the meaning is in the body.

`classifyFailure(status, message)` now reads Tiingo's own sentence and lets it
override the status where the meaning is unambiguous, falling back to the status
where it is not. Signals are broad patterns rather than exact strings, so a
vendor rewording "Invalid token." to "The supplied token is invalid" does not
silently reclassify the failure:

| Signal in the message | Classified as | Precedence |
| --- | --- | --- |
| invalid / bad / expired / missing **token, API key, credential**; authentication failed | `bad_credentials` | First — most actionable, and wins even inside a sentence that also mentions access |
| permission, entitlement, subscription, plan, upgrade, paid | `not_permitted` | Second |
| not found, unknown ticker, unsupported ticker | `not_covered` | Third |
| rate limit, too many requests, throttled | `rate_limited` | Fourth |
| *nothing recognised* | falls back to the status code (401 → credentials, 403 → entitlement, 404 → coverage, 429 → rate limit) | Last |

### What now happens

- **`403 {"detail":"Invalid token."}` → `bad_credentials`**, pointing at
  `TIINGO_API_KEY` — the case that actually occurred.
- A genuine `403` about permission or plan still reports `not_permitted`.
- An empty response raises `no_data`, naming the symbol and the window.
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

### If a fund turns out not to be served

Tiingo is verified for FXAIX, FSKAX and FZROX. Another fund may still be
uncovered — that is what the abstraction is for. Do not work around it. In
order of preference:

1. **EODHD** — 20,000+ US funds with NAV. Free tier is 20 calls/day; mutual fund
   fundamentals sit on a paid tier from roughly $20–60/month. The closest
   drop-in: the adapter interface would not change, only the transport.
2. **Twelve Data** — supports mutual funds, but the useful depth is paid.
3. **Financial Modeling Prep** — fund endpoints exist; NAV history depth and
   quality are unverified.
4. **A paid Tiingo tier** — if the free plan is the only obstacle, this is the
   smallest change of all.

Not acceptable: scraping Fidelity or Yahoo, deriving a NAV from a tracking ETF,
or carrying yesterday's NAV forward as though it were today's. Where a fund
cannot be priced, the correct state is the one the application already
implements — it reports **no price**, and the portfolio total is short by the
value of that holding rather than wrong by an invisible amount.
