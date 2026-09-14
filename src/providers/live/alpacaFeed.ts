/**
 * Alpaca feed policy and entitlement state.
 *
 * Alpaca serves the same endpoints from three different data feeds, and which
 * one answered is the single most important thing to know about the number that
 * comes back:
 *
 *   - **IEX** — real-time trades and quotes from the IEX exchange alone. A real
 *     market print, but IEX is roughly 2% of US consolidated volume. The last
 *     IEX trade is not the national last sale, and on a thin name it can be
 *     minutes old and several cents away from the consolidated price.
 *   - **SIP** — the consolidated tape: every US exchange, which is what "the
 *     price" means. Requires a paid subscription.
 *   - **Delayed SIP** — the same consolidated tape, 15 minutes behind. Included
 *     with the free tier.
 *
 * The product consequence, and the reason this module exists: a figure sourced
 * from IEX must never be presented in the same words as one sourced from SIP.
 * "LIVE" alone would be true of both and would mislead about the first. So the
 * feed travels with every observation, and the interface renders `LIVE · IEX`
 * or `DELAYED · SIP` rather than a bare quality label.
 *
 * Nothing here lets Alpaca pick the feed by default. A request that did not say
 * which feed it wanted would silently get whatever the account is entitled to,
 * and the answer would be unlabelled.
 */

/** The feeds Alpaca serves, in the order a reader should prefer them. */
export type AlpacaFeed = 'sip' | 'iex' | 'delayed_sip'

/** What an observation from each feed actually represents. */
export interface FeedDescriptor {
  feed: AlpacaFeed
  /** How the interface names it: the second half of `LIVE · IEX`. */
  label: string
  /** Real-time, or behind by a stated number of minutes. */
  delayMinutes: number
  /** Whether this feed is the consolidated tape or a single venue. */
  coverage: 'consolidated' | 'single-venue'
  /** One sentence a reader can act on, shown in the provenance popover. */
  note: string
}

export const FEEDS: Record<AlpacaFeed, FeedDescriptor> = {
  sip: {
    feed: 'sip',
    label: 'SIP',
    delayMinutes: 0,
    coverage: 'consolidated',
    note: 'Consolidated US tape, real time. Every exchange, which is what a quoted price normally means.',
  },
  delayed_sip: {
    feed: 'delayed_sip',
    label: 'SIP',
    delayMinutes: 15,
    coverage: 'consolidated',
    note: 'Consolidated US tape, delayed 15 minutes. Complete coverage, but not the current price.',
  },
  iex: {
    feed: 'iex',
    label: 'IEX',
    delayMinutes: 0,
    coverage: 'single-venue',
    note: 'Real-time trades from the IEX exchange only — roughly 2% of US volume. A real print, but not the national last sale; on a thinly traded name it can differ materially from the consolidated price.',
  },
}

/**
 * The value Alpaca's `feed` query parameter takes.
 *
 * Delayed SIP is requested as `sip` on a free account — the entitlement, not the
 * parameter, decides that the answer arrives 15 minutes late. Sending
 * `feed=delayed_sip` is how newer accounts request it explicitly, and Alpaca
 * accepts both; this keeps our internal vocabulary distinct from the wire's.
 */
export function feedParam(feed: AlpacaFeed): string {
  return feed === 'delayed_sip' ? 'delayed_sip' : feed
}

/**
 * Which feed to ask for, given what the account has turned out to be entitled
 * to, and what the request is for.
 *
 * The two intents genuinely want different answers on a free account:
 *
 *   - `current` — a price shown as the current one. IEX is real time, so it is
 *     preferred over a consolidated tape that is a quarter of an hour stale.
 *     The interface says `LIVE · IEX` and the coverage caveat rides along.
 *   - `context` — history, previous closes, anything where completeness matters
 *     more than the last few minutes. The consolidated tape wins, delay and all.
 *
 * On a paid account both collapse to `sip`, which is better on both axes, and
 * no code above this function changes.
 */
export type FeedIntent = 'current' | 'context'

export function preferredFeed(intent: FeedIntent, entitled: EntitlementState): AlpacaFeed {
  if (entitled.sip) return 'sip'
  return intent === 'current' ? 'iex' : 'delayed_sip'
}

/**
 * What the account has proved it can reach.
 *
 * Starts optimistic — assume the subscription might be there — and is corrected
 * by the first 403. Corrected rather than guessed, because there is no endpoint
 * that reports entitlements: the only way to learn is to ask and be refused.
 */
export interface EntitlementState {
  /** False once SIP has refused us. */
  sip: boolean
  /** When the refusal happened, so it can be re-tried after an upgrade. */
  sipDeniedAt?: string
}

/**
 * How long to believe a SIP refusal.
 *
 * An entitlement change is a billing action the user takes deliberately, so
 * re-probing every few minutes would be pointless traffic against an endpoint
 * that has already said no. Six hours means an upgrade is picked up the same
 * day without a restart, and a free account probes four times a day rather than
 * on every request.
 */
export const SIP_RETRY_AFTER_MS = 6 * 60 * 60 * 1000

export function createEntitlementState(): EntitlementState {
  return { sip: true }
}

/** Record that SIP refused us, so the next request does not ask again. */
export function denySip(state: EntitlementState, at: string = new Date().toISOString()): void {
  state.sip = false
  state.sipDeniedAt = at
}

/** Whether enough time has passed to try SIP again after a refusal. */
export function shouldReprobeSip(state: EntitlementState, now: number = Date.now()): boolean {
  if (state.sip) return false
  if (!state.sipDeniedAt) return true
  return now - Date.parse(state.sipDeniedAt) > SIP_RETRY_AFTER_MS
}

/**
 * How a feed maps onto the product's own data-quality vocabulary.
 *
 * `delayed` and `live` are the words already used across every provider; the
 * feed is the qualifier that makes them precise.
 */
export function feedQuality(feed: AlpacaFeed): 'live' | 'delayed' {
  return FEEDS[feed].delayMinutes > 0 ? 'delayed' : 'live'
}
