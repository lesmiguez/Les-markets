# Account imports

How LES | Markets learns what you own, and the rules it follows while doing it.

> **Generated file.** `npm run docs` renders this from `src/accounts/formats.ts`
> and `src/accounts/classify.ts`. A test fails if the two disagree. Edit the
> code, not this file.

---

## 1. The separation this is built around

Two questions, two subsystems, and they are never allowed to answer each other's:

| Question | Answered by | Never answers |
| --- | --- | --- |
| **What do I own?** | `src/accounts/` — account connectivity | what it is worth |
| **What is it worth?** | `src/providers/` — market data | what you hold |

An institution reports a market value struck at its own time by its own method.
LES | Markets keeps that number **for reconciliation** and never as a price. If
it can price the instrument itself it does, through the same deterministic
routing every other quote goes through, and `src/accounts/reconcile.ts` reports
the difference between the two rather than picking a winner.

This is why a file import is not a "CSV feature". It is the first
implementation of an `AccountDataSource`, and the seam is deliberately
transport-neutral: an authorised API connection would implement the same
interface, return the same `AccountSnapshot`, and change nothing downstream.
`docs/FIDELITY_CONNECTIVITY.md` records why the manual path came first.

---

## 2. Recognised formats


### Fidelity — Portfolio Positions (CSV)

`fidelity-positions-csv` · institution `fidelity` · **Status: CONFIRMED**

> **Confirmed.** The column list below is the header of a real export,
> supplied by the account owner. It was provisional until that point, and the
> difference is recorded in the data (`confidence`) rather than only in prose:
> "we think this is the format" and "we have seen the format" are different
> claims, and only one of them should let an import proceed quietly.

| Field | Required | Column names accepted | What it is |
| --- | --- | --- | --- |
| `accountNumber` | **yes** | `account number`, `account #`, `acct`, `account id` | Which account the row belongs to. Masked at the parse boundary; the full value is never stored, logged or displayed. |
| `accountName` | no | `account name`, `account nickname`, `registration` | The institution's own name for the account, and the only evidence used to infer its type and tax treatment. |
| `symbol` | **yes** | `symbol`, `ticker`, `security symbol` | The ticker. Fidelity footnote asterisks are stripped before use — see the symbol-normalisation rule. |
| `description` | **yes** | `description`, `security description`, `security name` | Display name, and supporting evidence for classification. Never used to identify the security or to authorise pricing. |
| `quantity` | **yes** | `quantity`, `shares`, `qty`, `share quantity` | Units held. Legitimately blank on a core money-market position; blank means unknown, never zero. |
| `lastPrice` | no | `last price`, `price` | The institution's own price per unit. Retained for reconciliation, never used as the mark. |
| `lastPriceChange` | no | `last price change` | The institution's own price change for the session it observed. As-of the export, not a live figure. |
| `currentValue` | **yes** | `current value`, `market value`, `total value` | The institution's own market value for the position. Reconciliation only, except where no independent value can be computed. |
| `dayGain` | no | `today's gain/loss dollar`, `today's gain/loss $` | Gain or loss for the institution's observed session, in dollars. A snapshot metric: it does not stay current. |
| `dayGainPct` | no | `today's gain/loss percent`, `today's gain/loss %` | The same figure in percentage points, as the institution computed it. |
| `totalGain` | no | `total gain/loss dollar`, `total gain/loss $` | Unrealised gain or loss on the position, in dollars, as of the export observation. |
| `totalGainPct` | no | `total gain/loss percent`, `total gain/loss %` | The same figure in percentage points, as the institution computed it. |
| `accountWeight` | no | `percent of account`, `percent of portfolio`, `% of account` | The institution's weight for this position within its account. A snapshot weight; it stops being true as prices move. |
| `costBasis` | no | `cost basis total`, `cost basis`, `total cost basis` | Position-level cost basis. Not tax-lot detail, and never treated as any — see the cost-basis rule. |
| `costBasisPerShare` | no | `average cost basis`, `cost basis per share`, `average cost` | Average cost per unit as the institution computed it. An average across lots, not an acquisition price. |
| `type` | no | `type`, `security type` | The institution's own classification label. A hint that ranks below every identifier and below the instrument registry; it never decides a class by itself. |

A file is this format only when **every required column is present**. There is
no partial match and no closest guess: a positions export missing its quantity
column is not this format with a small problem, it is a different file, and
importing it would create holdings with no share counts.

Header matching is tolerant of exactly the things that carry no meaning — case,
surrounding and repeated whitespace, a byte-order mark, CRLF or LF line endings,
RFC 4180 quoting, and the curly apostrophe some exporters substitute in
`Today's`. It is intolerant of everything else, because a renamed column is a
different column.

#### When the export changes

Confirmation is not permanence. The profile carries the exact confirmed header
as a signature, and any difference is surfaced rather than assumed compatible:

- **A required column renamed or missing** → the file is refused as
  `Unsupported Fidelity — Portfolio Positions (CSV) format`, naming which columns are missing and
  which are new. Nothing is imported. Only column *names* appear in that
  message — never a cell, because a cell is someone's position.
- **An optional column added or removed** → the import proceeds with the columns
  that did match, and the preview shows **Confirmed — with differences** along
  with what changed, so nothing is assumed silently.

One file-level detail worth stating: Fidelity produces both a download covering
**every account** and one scoped to a **single account**. They carry the same
header, so there is one profile rather than two. Account grouping comes from the
`Account number` and `Account name` columns — **never from the filename**, which
is read only for an export date and is allowed to be absent or unparseable.


---

## 3. What happens to a file

1. **Parse.** Delimiter detected, quoting handled per RFC 4180, byte-order mark
   stripped, the title preamble and the disclosure trailer separated from the
   data. Nothing here throws for bad content.
2. **Detect.** Headers matched against the profiles above. No match, no import.
3. **Normalise.** Each row becomes a holding, or an outcome explaining why it
   did not.
4. **Preview.** A summary of what would be imported. **Nothing is written.**
5. **Accept.** A separate, deliberate step. Only this one persists anything.

Selecting a file changes nothing. That is a rule, not an implementation detail:
an import that mutated on file-select would make "let me look at what this
would do" impossible.

### Every row is accounted for

No row is silently skipped. Each one ends as `imported`, `needs_review` or
`rejected`, with a line number and a reason, and the counts add up to the
number of data rows in the file. Subtotal and pending-activity rows are
recognised and reported as skipped rather than imported — importing them would
double-count the account or create a position in a security that does not exist.

---

## 4. How a security is identified

In strict priority order. The first one present decides, and the basis is
recorded on the holding so it can be audited later:

1. The source's own security id
2. CUSIP
3. ISIN
4. Ticker symbol
5. Description — **display only**

**A description never authorises pricing.** "FIDELITY 500 INDEX FUND" is not an
identifier; matching on it would eventually price the wrong security with total
confidence. A holding identified only by description is kept, shown, and left
unvalued, marked `unclassified`.

Nothing is coerced into being an equity. A security that cannot be identified is
`unclassified` — not "probably a stock".

### Symbol normalisation

Fidelity appends trailing asterisks to a symbol to attach a statement footnote:
the core position exports as `FDRXX**`, not `FDRXX`. The asterisk is
typographic and carries no information about the security, so it is stripped
before the symbol is used for anything.

**Only trailing asterisks, and only asterisks.** No US ticker contains one, so
the rule cannot damage a legitimate symbol — whereas a rule that stripped
punctuation generally would turn `BRK.B` into `BRKB` and `BF-B` into `BFB`,
which are different securities or none at all. Surrounding whitespace is also
removed; anything that does not look like a US ticker afterwards yields no
symbol rather than a guess.

### The evidence ladder

Classification runs strongest-first, and the rung that decided is recorded on
the outcome so an import can be audited afterwards:

| Rank | Evidence | Example |
| --- | --- | --- |
| 1 | A security we know by name | `FDRXX` is a money-market fund |
| 2 | An explicit instrument-registry entry, where the class is ownable | — |
| 3 | A cash symbol | `FCASH`, `FDIC` |
| 4 | Ticker convention | `FXAIX` — four letters and an X is a US mutual fund |
| 5 | A known ETF ticker, or an unambiguous ETF word in the description | `IVV`, `QQQM` |
| 6 | A valid US listing with nothing better said about it | `NVDA` → equity |
| 7 | The institution's own `Type` label | the weakest thing that can decide |
| 8 | Nothing — `unclassified` | held, shown, never valued |

### `Type` is a hint, and can never produce cash

Fidelity's `Type` column carries the **account registration** — `Cash`,
`Margin` — not the security type. On a real export nearly every row says
`Cash` regardless of what it holds, so mapping that to a cash balance would
flatten an entire brokerage account into one number.

So registration words map to nothing at all, and the hint can only ever *refine*
a holding no stronger evidence could classify. There is deliberately no path by
which it returns `cash`. An `IVV` row with `Type=Cash` is an ETF; an
`FXAIX` row with `Type=Cash` is a mutual fund; an `NVDA` row with
`Type=Cash` is an equity.

### Cash is not a money-market fund

The core position in a Fidelity account is a government money-market *fund* —
usually **SPAXX** or **FDRXX**. It is priced at NAV, it pays a yield, and it is
not cash. Flattening it into a cash balance would hide a yield-bearing holding
inside a number that looks like a chequing balance.

So the symbol is checked first, and it outranks the description: an `FDRXX**`
row described as `HELD IN MONEY MARKET` with `Type=Cash` is a **fund**.

**Known money-market funds:** `SPAXX`, `FDRXX`, `FZFXX`, `FZCXX`, `SPRXX`, `FDLXX`, `FZDXX`, `FNSXX`, `FGXXX`, `VMFXX`, `VMRXX`, `VUSXX`, `SWVXX`, `SNVXX`, `SNSXX`, `SWGXX`

A fund not on that list still classifies as a mutual fund by ticker convention;
it is simply not *known* to be a money-market fund. The list is a recognition
aid, not a universe.

**Cash symbols:** `CASH`, `FCASH`, `FDIC`

`FCASH` and `FDIC` are Fidelity's uninvested-cash and bank-sweep options.
They look exactly like tickers, so a cash holding is deliberately given **no
routable symbol** — the label survives on the holding's identifiers, but nothing
downstream can send `FCASH` to an equity API as a stock.

**Cash descriptions:** `CASH`, `USD`, `US DOLLAR`, `MONEY MARKET`, `CORE`, `CORE POSITION`, `CASH & CASH INVESTMENTS`, `CASH AND CASH INVESTMENTS`, `PENDING ACTIVITY`

Kept as a separate list on purpose. `USD` and `CORE` read as cash in a
*description* and are real tickers in a *symbol* column, so a single list checked
against both would misclassify a real holding as a balance. A cash description
decides only a row that carries no identifiable security at all.

### The core position with no quantity

A real export reports the core money-market position with a **blank quantity**,
a blank price, and a current value. Two recoveries are both refused:

- Rejecting the row would drop a real holding.
- Dividing the value by an assumed $1.00 NAV would invent the missing number —
  on precisely the instrument whose NAV must not be assumed, since a
  money-market fund is the one that can break the buck.

So the holding is kept with **no quantity** — absent, never zero — the reported
value is retained, and it stays a priceable instrument: if the NAV provider
covers it, it routes there like any other fund. What cannot be produced is an
independent *value*, because there is nothing to multiply. The interface says so
rather than showing a total that is quietly short.

### Exchange-traded funds

A US ETF ticker is indistinguishable from a common stock's — `IVV` and `IBM`
are the same shape, and no naming convention separates them. The instrument
registry classifies both as `equity`, which is correct for *routing* (they price
through the same API) and too coarse for an ownership record, where "I hold four
index funds" and "I hold four companies" are different portfolios.

So an ETF is recognised by ticker, or by an unambiguous `ETF` / `ETN` /
`EXCHANGE TRADED` word in the institution's description. Looser signals are
refused: "TRUST" appears in bank and REIT names, "INDEX" in index-provider names,
"FUND" in the names of companies that manage them.

**Recognised ETF tickers:** `SPY`, `IVV`, `VOO`, `SPLG`, `VTI`, `ITOT`, `SCHB`, `QQQ`, `QQQM`, `DIA`, `IWM`, `IWB`, `VUG`, `VTV`, `VO`, `VB`, `IJH`, `IJR`, `SCHG`, `SCHD`, `SPYG`, `SPYV`, `VIG`, `VYM`, `DGRO`, `VEA`, `VWO`, `VXUS`, `IEFA`, `IEMG`, `EFA`, `EEM`, `IXUS`, `VEU`, `AGG`, `BND`, `BNDX`, `LQD`, `HYG`, `JNK`, `TLT`, `IEF`, `SHY`, `BIL`, `SGOV`, `TIP`, `VCIT`, `VCSH`, `MUB`, `VTEB`, `XLK`, `XLF`, `XLE`, `XLV`, `XLY`, `XLP`, `XLI`, `XLU`, `XLB`, `XLRE`, `XLC`, `SMH`, `SOXX`, `VGT`, `VHT`, `VFH`, `VDE`, `VNQ`, `IYR`, `GLD`, `IAU`, `SLV`, `GLDM`, `JEPI`, `JEPQ`, `SCHP`

Being absent from that list never breaks pricing — it only means the holding
reads as an equity unless the description says otherwise.

### One more collision worth naming

The instrument registry describes market *references* as well as securities:
`CL` is the WTI Cushing spot assessment and `COMP` is the Nasdaq Composite.
Both are also real NYSE tickers — Colgate-Palmolive and Compass Inc. A positions
export lists things a person can own, and a spot commodity assessment is not one
of them, so for held positions the registry's answer is set aside whenever its
class is an index, a rate, a currency, a commodity or a volatility measure.

**And such a holding is not priced at all.** Classification is only half of it:
`routeFor('CL')` still answers "WTI, via FRED", and thirty shares of a
household-products company marked at the price of a barrel of oil is a
confidently wrong number — worse than no number. So a colliding ticker is never
sent for pricing. The holding keeps the institution's value, labelled as theirs,
and the interface says why. Resolving the ambiguity properly needs security
reference data this application does not have.

---

## 5. Money and percentages

Deterministic, and the two are parsed by different functions on purpose.

| In the file | Parsed as | Why |
| --- | --- | --- |
| `$266.59` | `266.59` | |
| `"$14,114.07 "` | `14114.07` | quoted, thousands separator, trailing space |
| `($17.85)` | `-17.85` | **accounting parentheses are a negative sign** |
| `0.87%` | `0.87` | **percentage points**, the convention across this codebase |
| `-5.81%` | `-5.81` | |
| `` (empty), `--`, `n/a` | `undefined` | |

Two rules carry the weight:

**Nothing blank becomes zero.** A zero cost basis is a *claim* — it means the
position was free — and inventing one distorts every gain calculation
downstream. Absent is absent.

**The two parsers refuse each other's input.** A `%` in a money column, or a
`$` in a percent column, means the columns are misaligned; returning
`undefined` surfaces that rather than hiding it behind a plausible number.

Percentages are stored as **points, not ratios**: `0.87` for 0.87%. That matches
`Position.gainLossPct`, `PortfolioSummary.dayPnlPct` and `fmtPct` throughout
the application. Mixing the two representations is the error that shows a 5.81%
loss as a 581% one.

---

## 6. Cost basis is position-level

A positions export gives `Cost basis total` and `Average cost basis`. Both are
**aggregates across however many purchases there were**, with no dates.

They are stored as a position-level cost basis and used as one. **No synthetic
lot is created.** A manufactured acquisition date is not a display artefact: it
decides long- versus short-term treatment, and it would be wrong.

Real lots are recorded only when a source actually supplies lot-level
acquisition records — a future Fidelity lot export, or an authorised provider.
Until then, an imported position has an accurate cost basis and honestly no lot
detail, and the Portfolio shows the two kinds of holding side by side rather than
pretending they are the same.

---

## 7. Reconciliation, not error-reporting

The institution's value and the calculated value will rarely match exactly, and
that is usually correct. At 10:30 on a Tuesday a mutual fund marked at last
night's NAV *should* differ from a brokerage statement.

| Status | Means |
| --- | --- |
| `agrees` | Within tolerance. |
| `differs` | A real gap with a plausible timing or methodology cause, which is named. |
| `incomparable` | One side has no value. Nothing to compare. |
| `impossible` | Arithmetic no timing explains — a price off by more than fiftyfold, or a gap of effectively the whole position. |

**No quantity, no reconciliation.** Where the export gave a value with no unit
count, there is nothing to multiply and the status is `incomparable`. The
institution's figure is shown and labelled as theirs; a unit count is never
manufactured to make the arithmetic work.

The language is deliberate. A difference is a **reconciliation difference**, not
a **pricing error**, unless it is genuinely impossible. A label that cried wolf
would be ignored within a week.

The portfolio reconciliation also reports `unpricedReportedValue`: the
institution's value for everything LES | Markets could not price. It is the
honest measure of how incomplete the calculated total is, and it stops that
total reading as "portfolio value" when it is short.

---

## 8. Privacy and what is stored

- Parsing happens in the browser. **The file is never uploaded** — it does not
  transit the network at all, is not sent to any third party, and is never sent
  to an AI API.
- The original file is **not retained**. It is parsed, normalised, and the text
  discarded.
- **Full account numbers are never stored.** An account number is reduced to a
  masked tail (`····1234`) at the parse boundary. Account identifiers are
  derived from the institution plus that masked tail, so they are stable across
  re-imports without ever being an account number.
- No raw imported row is logged. No account number appears in an error message,
  a row outcome, or a removal confirmation.
- Fixtures are synthetic and obviously so. **No real export is ever committed to
  this repository.**

### Storage and removal

Imports live in the application's existing versioned document alongside
watchlists and research — schema v2 added an `accounts` branch, and the
migration from v1 is purely additive, so nothing that existed before an upgrade
changes.

Re-importing adds a snapshot; it does not edit the previous one. The last
4 imports per institution are kept so "what changed since last
time" stays answerable. Accounts are matched across imports by their stable id,
so a re-import updates an account rather than duplicating it — and an account
absent from a later export is **not** deleted, because absence from one file is
not evidence that an account was closed.

Removal is available at three levels: one import, one account, or an institution
and everything from it. It is two deliberate steps — a plan that states exactly
what will be destroyed, then the removal — and it genuinely deletes rather than
hides. Watchlists, research notes, thesis history and hand-entered positions are
never touched by it.

---

## 9. Imported gain/loss, and what it is not

The export carries `Today's gain/loss dollar`, `Today's gain/loss percent`,
`Total gain/loss dollar`, `Total gain/loss percent` and `Percent of account`.
All of them are retained — and all of them live in one clearly-named box on the
holding (`reported`) rather than spread across it, for a single reason:

**They are observations the institution made at the moment of the export, not
current facts.** A reader who sees `dayGain` sitting on a holding might
reasonably take it for today's move; after an overnight it would be a week old.

So they are never presented as live P&L. Where the application shows them it
labels them as imported and as-of; where it can compute the figure itself from
its own mark it does that instead, and the two are not mixed. The same applies to
`Percent of account`: it is a **snapshot weight** and stops being true the
moment prices move, so the Portfolio computes current weights from current marks
and keeps the institution's number as a separate, dated fact.

---

## 10. The Portfolio, with two provenances

Every position carries two attributions and they are never merged:

| | Answers | Example | Goes stale |
| --- | --- | --- | --- |
| **Ownership** | where the holding came from | `FIDELITY · IMPORTED` | as of the export |
| **Price** | where the mark came from | `LIVE · IEX`, `EOD · NAV` | seconds to a day |

A single label cannot carry both, and the one it would lose is the one that says
"these share counts are a week out of date". An imported position with a live
price is exactly that: current pricing of a possibly-stale holding, and the
interface says so.

The Portfolio supports **all accounts** and filtering to one. The same fund held
in a taxable account and in a Roth is **two positions**, not one — collapsing
them would destroy the tax distinction the account dimension exists to preserve.

Where a value could not be computed independently, the position shows the
institution's figure marked *as reported*, and the summary states how much of the
total that accounts for. "Total value" should never read as "we checked all of
this" when part of it is somebody else's number.

### Allocation

Four bases: **asset class**, **sector**, **industry** and **holding**.

Asset class is the one that exists for imported books. A portfolio of index
funds has no sector data at all, and a sector view of it reads *100%
Unclassified* — which teaches the reader that the panel is broken rather than
that the data is absent. So the default follows the data: asset class unless
something on screen actually carries a sector.

Under the sector and industry views, **every fund and ETF is one slice**:
`Funds (no look-through)`. LES Markets has no look-through data for what a fund holds,
and splitting one across sectors would mean inventing the split — an invented
60%-technology reading is worse than an honest "not available". Only a single
company carries a sector; one with no sector data says *Unclassified* rather
than borrowing a neighbour's. The panel states what share of the book this
covers, so the slice is never mistaken for a real sector.

The fourth basis is called **holding**, not "company": an ETF is not a company.

### Correcting an account

A positions export states an account's *name* and nothing else about it. The
type and tax treatment are inferred from that name, and where the name implies
nothing they stay **Unknown** rather than being guessed — the tax treatment of a
retirement account is exactly the thing not to be confidently wrong about.

So both can be set by hand, from the Imported accounts panel. Two rules:

- **Holdings are never touched.** Changing an account from Unknown to Roth IRA
  says something about the wrapper, not about what is inside it.
- **The correction survives the next import.** An edited account is marked
  `manual`, and a re-import refreshes everything the file actually states while
  leaving the type and tax treatment alone. Without that, the fix would come
  undone on the next export, silently. It can be put back to what the import
  inferred at any time.

### Importing the same file twice

An export whose content digest matches one already stored cannot be accepted
through the normal action: the primary button reads **Already imported** and is
disabled. The common way to import the same file twice is by accident — it is
still in Downloads, and the button is where the muscle memory is.

Storing a second identical snapshot is still possible, behind a separate
control and a confirmation, because occasionally it is what someone means.

---

## 11. What would change this document

The Fidelity profile is confirmed against a real export. If Fidelity changes it,
the import refuses rather than guesses (see *When the export changes* above), and
the fix is usually one alias — a data change, not a rewrite.

If you need a format LES | Markets does not recognise, the **header row alone**
is enough to add it:

1. Open the export in a text editor
2. Copy the **single line of column headings**

That line contains no positions, no balances and no account numbers. **Do not
paste account data** — the header is the entire ask.
