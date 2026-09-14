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

`fidelity-positions-csv` · institution `fidelity` · **confidence: provisional**

> **Provisional.** This profile was assembled from public documentation and
> third-party tooling, not from a real export. The column names below are the
> ones sources agreed on; a real file may spell them differently. See
> [What we still need](#what-we-still-need) — confirming it is a matter of
> adding aliases to the table, not rewriting anything.

| Field | Required | Column names accepted | What it is |
| --- | --- | --- | --- |
| `accountNumber` | **yes** | `account number`, `account`, `account #`, `acct`, `account id` | Which account the row belongs to. Masked immediately; never stored in full. |
| `accountName` | no | `account name`, `account nickname`, `registration` | The institution's own name for the account. |
| `symbol` | **yes** | `symbol`, `ticker`, `security symbol` | The ticker. Footnote asterisks are stripped. |
| `description` | no | `description`, `security description`, `security name`, `name` | Display name. Never used to identify the security. |
| `quantity` | **yes** | `quantity`, `shares`, `qty`, `share quantity` | Share or unit count. A row without one cannot become a holding. |
| `lastPrice` | no | `last price`, `price`, `last price change` | The institution's own price. Retained for reconciliation, never used as the mark. |
| `currentValue` | no | `current value`, `market value`, `value`, `total value` | The institution's own market value. Retained for reconciliation only. |
| `costBasis` | no | `cost basis total`, `cost basis`, `total cost basis`, `cost` | Position-level cost basis, where supplied. |
| `costBasisPerShare` | no | `average cost basis`, `cost basis per share`, `average cost` | Average cost per share, where supplied. |
| `type` | no | `type`, `security type`, `account type` | The institution's own type label, used as a hint only. |

A file is this format only when **every required column is present**. There is
no partial match and no closest guess: a positions export missing its quantity
column is not this format with a small problem, it is a different file, and
importing it would create holdings with no share counts. A file that matches
nothing is refused and the headers it actually had are reported back.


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

### Cash is not a money-market fund

The core position in a Fidelity account is usually **SPAXX**, a government
money-market *fund*. It is priced at NAV, it pays a yield, and it is not cash.
Flattening it into a cash balance would hide a yield-bearing holding inside a
number that looks like a chequing balance.

So the symbol is checked first, and it outranks the description — a SPAXX row
described as "MONEY MARKET" is a fund.

**Known money-market funds:** `SPAXX`, `FDRXX`, `FZFXX`, `FZCXX`, `SPRXX`, `FDLXX`, `FZDXX`, `FNSXX`, `FGXXX`, `VMFXX`, `VMRXX`, `VUSXX`, `SWVXX`, `SNVXX`, `SNSXX`, `SWGXX`

A fund not on that list still classifies as a mutual fund by ticker convention;
it is simply not *known* to be a money-market fund. The list is a recognition
aid, not a universe.

**Cash markers:** `CASH`, `FCASH`, `FDIC`, `USD`, `MONEY MARKET`, `CORE`, `CASH & CASH INVESTMENTS`, `PENDING ACTIVITY`

`FCASH` and `FDIC` are Fidelity's uninvested-cash and bank-sweep options.
They look exactly like tickers, so a cash holding is deliberately given **no
routable symbol** — the label survives on the holding's identifiers, but nothing
downstream can send `FCASH` to an equity API as a stock.

---

## 5. Tax lots

Lots are recorded **only when the source supplies them**.

A position-level cost basis divided by a share count is an average, not a lot.
Calling it one invents an acquisition date, and an invented acquisition date has
tax consequences. Where only a position total is available it is kept as a
position-level cost basis and labelled as such.

---

## 6. Reconciliation, not error-reporting

The institution's value and the calculated value will rarely match exactly, and
that is usually correct. At 10:30 on a Tuesday a mutual fund marked at last
night's NAV *should* differ from a brokerage statement.

| Status | Means |
| --- | --- |
| `agrees` | Within tolerance. |
| `differs` | A real gap with a plausible timing or methodology cause, which is named. |
| `incomparable` | One side has no value. Nothing to compare. |
| `impossible` | Arithmetic no timing explains — a price off by more than fiftyfold, or a gap of effectively the whole position. |

The language is deliberate. A difference is a **reconciliation difference**, not
a **pricing error**, unless it is genuinely impossible. A label that cried wolf
would be ignored within a week.

The portfolio reconciliation also reports `unpricedReportedValue`: the
institution's value for everything LES | Markets could not price. It is the
honest measure of how incomplete the calculated total is, and it stops that
total reading as "portfolio value" when it is short.

---

## 7. Privacy and what is stored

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

## 8. What we still need

The Fidelity profile above is **provisional**: it was built without sight of a
real export, because inventing a column layout is precisely the failure this
module exists to prevent. A wrong column mapping does not fail — it produces a
portfolio that is confidently, silently wrong.

To confirm it, we need the **header row only**:

1. Fidelity → **Positions** → **Download**
2. The file is named something like `Portfolio_Positions_Mon-DD-YYYY.csv`
3. Open it in a text editor and copy the **single line of column headings** —
   the one starting `Account Number,...`

That line contains no positions, no balances and no account numbers. **Do not
paste account data.** If a column is spelled differently from the table above,
the fix is to add the alias — a data change, not a rewrite.
