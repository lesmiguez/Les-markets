# Fidelity connectivity — feasibility

Can LES | Markets receive real Fidelity account and holding data through an
authorised connection, without ever touching a Fidelity password?

Short answer: **technically yes, commercially uncertain.** Every authorised path
ends at an approval gate that a one-person application has not yet passed, and
the gate Fidelity itself sponsors is the hardest of them. The detail is below.

---

## 0. What was and was not verified

This research was done from an environment with **no outbound network access to
any provider**. `api.akoya.com`, `production.plaid.com`,
`developer.mastercard.com` and the provider documentation sites are all blocked.

| | |
| --- | --- |
| **Verified** | Nothing against a live API. No sandbox was registered, no token obtained, no call made. |
| **Researched** | Current public documentation, provider pricing pages, developer help centres and industry reporting, via web search. Sources are named inline throughout. |
| **Not verified** | Every field list, price, limit and approval outcome below. They are the providers' published claims, not our observations. |

The one thing this document will not do is turn a vendor's marketing sentence
into an architectural commitment. Where a fact is load-bearing and unconfirmed,
it is marked.

**Nothing was built this pass.** No provider code, no connection UI, no
credentials. The reason is in §11.

---

## 1. Fidelity Access

**What it is.** Fidelity's programme for sharing customer data with third
parties through authorised APIs instead of screen scraping. Fidelity closed
credential-based third-party access on **1 October 2023** and replaced it with a
sanctioned feed delivered through Akoya.

**Does Fidelity expose a developer API directly to individuals?** No evidence
was found of a public, self-serve Fidelity data API that an individual can
register for. SnapTrade's own integration page states that "Fidelity has a
developer API which is made available to SnapTrade" and that Fidelity is among
the brokers requiring **an application to enable the integration** — i.e. the
API exists, and access to it is granted to vetted partners, not to the public.

**Do credentials stay at Fidelity?** Yes, on the authorised paths. Akoya uses
OAuth exclusively and does not rely on consumers sharing login credentials with
third parties. The user authenticates on Fidelity's own domain and returns a
token.

**Does Fidelity discourage scraping?** It does more than discourage it — it
switched it off. That is the central fact of this whole phase: the era where a
personal application could quietly log in as its owner is over at Fidelity, by
Fidelity's deliberate action, and LES | Markets would refuse to do it anyway
(§10).

---

## 2. Akoya

Akoya was spun out of Fidelity's parent (FMR) and is now owned by a consortium
of large US financial institutions. It is the channel Fidelity itself points at.

### What it offers

| | |
| --- | --- |
| **Products** | Accounts & Investments — balances, holdings and positions, **tax lots** (a dedicated `taxlots` endpoint), transactions |
| **Auth** | OAuth only. Credentials never leave the institution |
| **Tokens** | ID token + refresh token, with **refresh-token rotation** — each refresh issues a new pair. An expired ID token returns error `602`, which is the signal to refresh |
| **Consent** | Lasts until the user revokes it or the refresh token expires. Refresh-token expiry is provider-dependent: either perpetual, or a set period (commonly a year) after which the user must re-consent |
| **Sandbox** | **Free, self-service, no contract**, available since 2022 |
| **Pricing** | Standard plan up to 10,000 unique connections/month; Enterprise above. Reporting indicates data recipients receive a base level of service at no charge — the *financial institution* pays for volume. Price is not the barrier here |

### The production gate

This is the part that decides the phase. Akoya's own onboarding describes:

1. an onboarding questionnaire — including intended use case, number of users,
   and **anticipated monthly call volume**;
2. a **security and risk review** — SOC 2 certification, or a security
   questionnaire with follow-up from Akoya's security team;
3. a **legal agreement signed via DocuSign** — with explicit provision for
   forwarding the link to someone "authorised to sign **on behalf of your
   company**".

Every one of those assumes a company. A sandbox costs nothing and asks nothing;
production asks for a legal entity that can pass a third-party risk review.

### A specific limitation worth knowing now

Copilot Money's user-facing help documentation states that in **the Akoya
integration with Fidelity, transactions do not surface for investment
accounts** — Akoya surfaces investment, credit card, depository and loan
accounts, but investment *transactions* do not come through on that path.

If true, an Akoya-based LES | Markets would get holdings and balances but not
trade history from Fidelity. That is still most of what the Portfolio needs, but
it is exactly the kind of fact that should be confirmed before building on it,
not after. **Unverified — second-hand from another aggregator's help centre.**

---

## 3. Provider comparison

### Decision matrix

| | Akoya | Plaid | SnapTrade | MX | Finicity / Mastercard |
| --- | --- | --- | --- | --- | --- |
| Fidelity authorised connection | ✅ Fidelity's own sanctioned channel | ✅ Supported via OAuth (Aug 2026) | ✅ Via Fidelity's developer API | ❓ Not established | ❓ Not established |
| Holdings | ✅ | ✅ | ✅ | ❓ | ❓ |
| Mutual-fund holdings | ✅ implied by investments product | ✅ implied | ✅ implied | ❓ | ❓ |
| Tax lots | ✅ dedicated endpoint | ❓ not found | ❓ not found | ❓ | ❓ |
| Transactions | ✅ product exists, **but reportedly not for Fidelity investment accounts** | ✅ investment transactions | ✅ | ❓ | ❓ |
| OAuth / no credentials | ✅ OAuth only, by design | ✅ for Fidelity | ✅ | ❓ | ❓ |
| Sandbox without a contract | ✅ **free, self-service** | ✅ free dev tier | ✅ referenced, terms unverified | ✅ docs + sandbox without a sales call | ❓ |
| Personal-app feasibility | ❌ legal entity assumed throughout | ⚠️ self-serve production exists; company profile expected | ⚠️ markets to "individual investors"; **Fidelity requires an application** | ❌ no self-serve production | ❌ sales contact required |
| Production onboarding | ❌ Hardest — questionnaire + security/risk review + corporate signature | ⚠️ Compliance review at Plaid's **sole discretion**; MSA; security questionnaire | ⚠️ Plus a Fidelity-specific application | ❌ contract conversation | ❌ contract conversation |
| Pricing visibility | ⚠️ tiers named, recipient cost unclear | ⚠️ ~$0.10–$0.60/call; Investments **subscription-priced, billed while a token exists**; enterprise minimums $1k–$10k/mo | ❓ not published | ❌ | ❌ |
| Security model | ✅ Strongest — OAuth-only network, no scraping at all | ✅ OAuth for Fidelity | ✅ token-based | ❓ | ❓ |
| Architectural fit | ✅ cleanest data model | ✅ well-documented | ✅ brokerage-shaped, closest to our domain | — | — |
| **Status** | **POSSIBLE** | **POSSIBLE** | **PREFERRED (to try first)** | **REJECTED** | **REJECTED** |

### Why each classification

**SnapTrade — PREFERRED to try first.** It is the only provider whose own
marketing names *individual investors* alongside fintech teams, and its domain
model is brokerage-shaped rather than bank-shaped, which is a closer fit for a
portfolio application than a generalised open-banking API. It reaches Fidelity
through Fidelity's own developer API. Two caveats, both real: Fidelity requires
an application to enable the integration, and SnapTrade's pricing for a
single-user personal app is not published. Preferred means *ask first*, not
*proven*.

**Plaid — POSSIBLE.** Technically the best-documented option, and Fidelity
support is current: as of August 2026 Fidelity is available across Link,
`/institutions/get` and the Dashboard, with pay-as-you-go customers requesting
access through the OAuth Institutions tab. Holdings quality is good — Plaid
reports that over 95% of holdings carry a security name, a security type and at
least two identifiers among CUSIP, ISIN and ticker, which is precisely what the
normalisation pipeline in §7 wants. What holds it at POSSIBLE: production access
requires passing compliance reviews that are explicitly at Plaid's sole
discretion, registration expects company information, and Investments is
subscription-priced with billing that **continues while a valid access token
exists, even with no API calls**. For one user that could be an unbounded
monthly cost for a single connection.

**Akoya — POSSIBLE, and the irony of this phase.** It is Fidelity's own
channel, has the best data model (tax lots!), the strongest security posture and
a genuinely free sandbox. It is also the least attainable: three separate
gates, each of which assumes a company with a risk posture to review. Worth
building the *sandbox* against only if the production path is plausible, and for
a personal application it currently is not.

**MX — REJECTED for now.** Documentation and sandbox are available without a
sales call, but there is no self-serve pay-as-you-go path at production scale;
pricing is volume-tiered and requires a contract conversation. No evidence found
either way on Fidelity investment support. Not rejected on quality — rejected on
reachability.

**Finicity / Mastercard Open Finance — REJECTED for now.** Production engagement
runs through a sales contact. Same reasoning.

### A distinction the matrix cannot make for you

The prompt asked to flag where a provider's Fidelity connection is still
credential-based rather than authorised OAuth. **For Fidelity specifically this
distinction has been settled by Fidelity**: since October 2023 there is no
credential path to accept. Any provider claiming Fidelity connectivity today is
either using the authorised channel or not connecting.

---

## 4. Account data fields

Grouped by how much we actually know. **None of this has been observed** — it is
what the providers document.

### Confirmed by provider documentation

| Field | Source |
| --- | --- |
| Institution | All |
| Account identifier (masked) | All |
| Account type | Akoya, Plaid |
| Balances | Akoya, Plaid, SnapTrade |
| Holdings / positions | Akoya, Plaid, SnapTrade |
| Market value per holding | Akoya |
| Security name | Plaid (>95% of holdings) |
| Security type | Plaid (>95% of holdings) |
| Ticker / CUSIP / ISIN | Plaid — at least two of the three on >95% of holdings |
| Quantity | Implied by all holdings products |
| Tax lots | Akoya — dedicated `taxlots` endpoint |
| Transactions | Akoya, Plaid, SnapTrade — **but see the Fidelity investment-account caveat in §2** |

### Likely, provider-dependent

Cost basis · acquisition dates · unrealised gain/loss · cash balance as distinct
from total balance · account nickname · dividends as a transaction category.

These are all standard in investment-aggregation products and none was found
documented field-by-field for the Fidelity path specifically.

### Unknown or unavailable

Realised gain/loss · contributions · retirement-account specifics (contribution
year, vesting, employer match) · Fidelity proprietary position types. No
documentation was found confirming these flow through for Fidelity. Assume
absent until observed.

---

## 5. Refresh behaviour

| | |
| --- | --- |
| **Freshness** | Not real time. Plaid checks investment data **at least once per market day**, up to 2–4 times depending on institution, typically after the close once prices settle. Data is cached between refreshes |
| **On demand** | Plaid offers `/investments/refresh`, **as a paid add-on** |
| **Webhooks** | Plaid has investment webhooks for "new data available". Akoya webhook support was not established |
| **Token expiry** | Akoya: ID token expires (error `602`); refresh with rotation |
| **Consent expiry** | Akoya: perpetual or a set period, commonly a year, depending on the provider. On expiry the user re-consents |

**The design consequence.** Aggregated holdings are an **EOD-shaped** feed, not a
live one. That fits what LES | Markets already believes: a holding's *quantity*
changes rarely and is retrieved daily; its *price* comes from the market
providers and is as live as they are. Those two facts have different timestamps
and the interface already knows how to say so.

---

## 6. Security model

### Never stored, under any circumstance

Fidelity username · Fidelity password · MFA codes · security answers. There is
no code path that could accept them, because there is no form that asks.

### Token handling

| Concern | Design |
| --- | --- |
| Where tokens live | Server-side only. The browser receives normalised holdings, never a token — the same boundary the market-data keys already sit behind |
| At rest (local dev) | Encrypted with a key from `.env`, alongside the existing provider secrets. Never in the state document the browser syncs |
| At rest (deployed) | A managed secret store (cloud KMS-backed) holding the encryption key; tokens in the application's own store, encrypted. Deliberately not designed further — that decision belongs to whenever a deployment actually exists |
| Refresh | Server-side, on `602` or equivalent. Rotation means the old refresh token dies with each use; storage must be atomic or a crash mid-rotation loses the connection |
| Revocation | Explicit disconnect calls the provider's revoke endpoint, **then** deletes local tokens — in that order, so a failed revoke does not leave a live token orphaned at the provider |
| Logs | Tokens pass through the existing `scrub()` used for every other provider secret. No token in an error message, a degradation reason, or a log line |
| Scopes | Read-only, holdings and balances. No trading scope is ever requested — not "requested and unused", not requested |

### What the artifact gets

Nothing. The Claude Artifact build has no server and therefore nowhere to put a
token. It stays demo-only, and the existing build guard already refuses to emit
a bundle containing a credentialed host — any aggregator host joins that list
the day an adapter is written. The artifact must never show a "connected" state,
real or simulated.

---

## 7. Provider-neutral connection layer (design only)

The market-data side already demonstrates the shape: a registry that knows what
an instrument *is*, and a router that sends it to exactly one provider. The
account side wants the same discipline, and — importantly — **most of it already
exists**.

```
AccountConnectionProvider        ← one per aggregator, none written yet
  beginAuthorisation()           → redirect URL + state
  completeAuthorisation(code)    → tokens (server-side only)
  refresh() / disconnect()
  listAccounts() / getBalances() / getHoldings() / getTransactions()
```

Normalised, provider-neutral domain objects:

`ConnectedInstitution` · `InvestmentAccount` · `AccountBalance` ·
`PortfolioHolding` · `TaxLot` · `ConnectionStatus`

**What is deliberately not new.** The instrument taxonomy is not duplicated.
`PortfolioHolding` carries a `symbol` and identifiers; what that symbol *is*
remains `src/domain/instruments.ts`'s answer, and what it is worth remains the
`MarketRouter`'s.

**The happy accident.** `Position` is already built from `Lot[]`
(`src/calc/portfolio.ts`), and a `Lot` is `{ id, symbol, shares, costBasis,
acquiredAt }` — which is a tax lot. An aggregator's tax lots map onto the
existing model directly rather than needing a parallel one. Better still,
`buildPositions` already returns symbols with no quote so the holding stays
visible, because dropping it would understate the book. The "unknown security is
retained but never priced" rule the prompt asks for is **already implemented and
tested**.

---

## 8. Holding normalisation pipeline

```
aggregator holding
  → identifier resolution      (§8.1)
  → instrument classification  src/domain/instruments.ts
  → routeFor()                 src/providers/live/marketRouter.ts
  → pricing provider           Alpaca / Tiingo / FRED / none
  → Lot[] → buildPositions()   src/calc/portfolio.ts
```

### 8.1 Identifier priority

Deterministic, most specific first. Symbol is **third**, not first, because
symbols are ambiguous across venues and reused over time while a CUSIP is not.

1. **Provider security ID** — stable within that provider; the right key for
   "is this the same holding as yesterday".
2. **CUSIP** (then ISIN) — globally unambiguous. The correct basis for deciding
   *what the security is*.
3. **Ticker** — only where 1 and 2 are absent, and only after checking it
   resolves to exactly one instrument.
4. **Description** — never used to identify a security for pricing. Display
   only. A name match is a guess, and a guess that prices a position is the
   failure mode this codebase exists to prevent.

### 8.2 Worked routing

| Holding | Class | Priced by |
| --- | --- | --- |
| AAPL | `equity` | Alpaca — `LIVE · IEX` |
| SPY | `etf` | Alpaca — priced as SPY, never labelled "S&P 500" |
| FXAIX | `mutual_fund` | Tiingo — `EOD` NAV |
| FZROX | `mutual_fund` | Tiingo — `EOD` NAV |
| Cash | `cash` | No provider. Value is the balance |
| Unrecognised | unclassified | **Nothing.** Held, shown, unpriced, and the total says it is short |

---

## 9. Cash and money-market positions

Fidelity's "core position" is the trap here, and it deserves its own section
because getting it wrong is silently wrong.

A Fidelity brokerage core position is frequently **SPAXX** (Fidelity Government
Money Market Fund) or a similar fund — which is a *mutual fund with a NAV and a
ticker*, not literal cash. It usually trades at $1.00, which is exactly why it is
easy to treat as cash and easy to be wrong about: it has a yield, it can in
principle break the buck, and it is a holding rather than a balance.

The rule:

| Upstream says | LES Markets records |
| --- | --- |
| A cash balance with no security | `cash` — no quote needed |
| A position with a money-market fund ticker (SPAXX, FDRXX, SPRXX…) | `mutual_fund`, priced at NAV like any other fund |
| A "core position" with no identifier and no type | **`unclassified`** — shown, counted at the provider-reported value, and flagged |

Guessing is the one thing not permitted. `unclassified` with a visible flag is
better than a confident wrong answer, and it matches how the ribbon already
handles an instrument with no legitimate source.

---

## 10. Explicitly refused

LES | Markets will not automate fidelity.com login, scrape Fidelity pages, drive
a browser as the account owner, store a Fidelity password, bypass MFA, reverse
engineer private Fidelity APIs, or call undocumented endpoints with session
cookies.

This is not only policy. Fidelity closed that door in October 2023, and the
correct reading is that it *should* be closed. A manual import is strictly
preferable to insecure automation — see §12.

---

## 11. Commercial reality

### Rating: 🟡 **YELLOW** — technically feasible, gated on an approval that has not been sought and whose outcome for a personal application is genuinely uncertain.

**Why not GREEN.** There is no path to production Fidelity holdings today that
does not require a third party to approve LES | Markets first. Akoya wants a
corporate signature and a security review. Plaid's compliance review is at its
sole discretion and expects company information. SnapTrade needs a
Fidelity-specific application. None of these has been attempted, and none can be
attempted from here.

**Why not RED.** The technical pieces all exist and are current. Fidelity
sanctions authorised access rather than resisting it. Plaid added Fidelity
across Link and the Dashboard as recently as August 2026 with a self-serve
request path for pay-as-you-go customers. SnapTrade explicitly markets to
individual investors. Free sandboxes exist at Akoya and Plaid with no contract.
A determined individual has a real chance — this is an onboarding question, not
a technology question.

### Confidence: **70%**

Tied to what is unknown, not to a feeling:

| Known unknown | Effect if it resolves badly |
| --- | --- |
| Whether Plaid or SnapTrade approves an individual with no legal entity | The strongest reason this could be RED. Unresolvable without applying |
| What Investments actually costs for one user | Plaid bills while a token exists; an unbounded monthly fee for one connection would make it economically RED even if approved |
| Whether SnapTrade's Fidelity application is open to personal apps | Would remove the PREFERRED option |
| Whether Fidelity investment *transactions* flow at all (§2) | Narrows scope; does not change the rating |
| Nothing was tested live | Every field list here could be wrong in detail |

The 30% that is not confidence sits almost entirely in the first two rows. If
either resolves badly the rating drops; nothing plausible found in this research
would raise it to GREEN without an approval in hand.

---

## 12. Fallbacks

| Option | Security | Automation | Accuracy | Tax lots | Maintenance | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| **A. CSV positions import** | ✅ No credentials, no tokens, no third party | ❌ Manual | ✅ Fidelity's own figures | ⚠️ Positions export carries cost basis; a separate tax-lot file exists | ✅ Low — one parser | **Best fallback** |
| **B. OFX/QFX import** | ✅ Same | ❌ Manual | ✅ Richer than CSV | ✅ Better lot fidelity | ⚠️ Fiddlier format; reporting conflicts on whether Fidelity still offers QFX | Second |
| **C. Periodic export** | ✅ Same | ⚠️ Still manual, just scheduled | ✅ | — | ✅ | A habit, not a feature |
| **D. Manual entry** | ✅ | ❌ | ⚠️ Transcription errors | ✅ if typed | ❌ Highest | Already possible today |

Fidelity's positions export reportedly includes ticker, quantity, cost basis,
current value and gain/loss per position — which is every field
`buildPositions()` needs. A tax-lot file is also referenced. Both unverified.

**What makes the fallback genuinely attractive** is not that it is easier. It is
that it exercises *the same pipeline*: an import adapter satisfies the same
`AccountConnectionProvider` shape an aggregator would, feeds the same
normalisation in §8, and produces the same `Lot[]`. Build it, and the aggregator
becomes a transport swap rather than a new subsystem — exactly how the artifact
transport relates to the HTTP one today.

---

## 13. Privacy and retention

Retain: normalised account metadata, holdings, tax lots, encrypted tokens,
retrieval timestamps. Nothing else.

Do not retain raw API payload history. If raw capture is ever needed for
debugging it is **off by default**, redacts account identifiers, never includes
tokens, and never leaves the machine.

**Fixtures are synthetic, always.** No test fixture may be generated from a real
account. A committed fixture containing a real account number or holding is a
disclosure that cannot be undone, and git makes it permanent.

---

## 14. Recommendation

### **D — build a manual secure holdings import first, and apply to a provider in parallel.**

The reasoning, in order:

1. **It delivers real holdings now.** Everything else is gated on somebody
   else's approval decision, on an unknown timeline, with an unknown answer.
2. **It de-risks the part that is actually ours.** The hard, interesting
   problems in this phase are normalisation, identifier priority, the SPAXX
   question, and reconciliation — none of which depends on which aggregator
   answers. Building against a CSV proves all of it with zero approval and zero
   credential risk.
3. **It makes the aggregator a transport swap.** If SnapTrade or Plaid later
   says yes, the pipeline is already built and tested; only the source changes.
4. **It is the only option with no downside if the answer is no.** Building an
   Akoya sandbox integration first would mean building against the least
   attainable production path of the four.

**In parallel, and starting now because it costs nothing but time:** apply to
SnapTrade (asking directly whether a single-user personal application can enable
the Fidelity integration, and what it costs), and register a free Plaid
development account to confirm whether Fidelity access can be requested without
a company profile. Those two answers convert the 30% uncertainty in §11 into a
decision.

What I would not do yet: sign anything, pay anything, or write provider code
before one of them says yes.

---

## 15. What I need from you

Nothing technical. Two questions, whenever convenient:

1. Do you want the CSV import built next, or would you rather wait for a
   provider answer first?
2. Are you willing to apply to SnapTrade and/or Plaid as an individual? If you
   would rather not put your name into an onboarding process at all, that is a
   legitimate answer and it makes the manual import the permanent design rather
   than the interim one.

---

## 16. Status — what has since been built

> Added after recommendation **D** was accepted. Everything above this line is
> the original research and is unchanged.

**There is no authorised Fidelity API connection.** Nothing in this application
talks to Fidelity, holds a Fidelity credential, or has been granted access to
Fidelity Access, Akoya, SnapTrade, Plaid, MX or Finicity. The ratings in §11
stand exactly as written, and no approval has been sought or obtained.

What exists is the **first `AccountDataSource`**: a manual file import, in
`src/accounts/`, documented in `docs/ACCOUNT_IMPORTS.md`.

The important thing about it is what it is *not*. It is not a CSV feature with a
portfolio attached. The transport — a file the owner exported themselves — is
the only part of it that is CSV-shaped, and it sits behind the
`AccountDataSource` interface designed in §7. Everything past that boundary is
the provider-neutral pipeline this document specified:

| §7–§9 design | Built as |
| --- | --- |
| Provider-neutral connection layer | `src/accounts/types.ts` — `AccountDataSource`, `AccountSnapshot` |
| Identifier priority (§8.1) | `identify()` in `src/accounts/classify.ts` |
| Holding normalisation (§8) | `src/accounts/importSource.ts` |
| Cash vs money-market (§9) | `classifyHolding()` — SPAXX is a fund, `FCASH` is cash |
| Retention rules (§13) | Masked account numbers only; the file is discarded after parsing |

An authorised provider, if one ever approves, implements the same interface and
returns the same `AccountSnapshot`. Nothing downstream of that type knows how the
holdings arrived, so the swap is a new class rather than a rewrite — which was
the entire argument for recommendation D, now held to.

**The format profile is now confirmed.** It was provisional while it had been
assembled from documentation rather than read from a file; the account owner
supplied the header of a real Fidelity Positions export, the profile was mapped
against it, and `confidence` moved to `'confirmed'` in the data rather than only
in prose. A file whose columns differ is refused as an unsupported *variant*,
naming the differences — column names only, never a cell.

| | |
| --- | --- |
| **Manual Fidelity Positions import** | **IMPLEMENTED** — confirmed format, preview, accept, Portfolio integration |
| **Authorised automatic connection** | **Not implemented.** Still gated on an onboarding decision nobody has applied for. |

The second row is the one that matters. Nothing in this application talks to
Fidelity. There is no OAuth token, no aggregator agreement, no scheduled refresh
and no password anywhere in the system. An import is a file the owner exported
themselves, and it goes stale the moment they trade — the interface says
`FIDELITY · IMPORTED` with the export's own date, never `CONNECTED`.

The parallel track in §14 is unchanged and still worth starting: applying to
SnapTrade and Plaid costs nothing but time, and the manual import is what makes
waiting for their answer cheap. When one of them says yes, it implements
`AccountDataSource`, returns the same `AccountSnapshot`, and the only visible
change is that the ownership chip stops saying `IMPORTED`.
