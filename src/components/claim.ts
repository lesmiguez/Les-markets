/**
 * Claim rendering.
 *
 * Every sentence the AI layer produces is labelled with what kind of statement
 * it is. This is the visual half of that contract:
 *
 *   FACT           — grounded in retrieved data, with sources attached
 *   CALCULATION    — computed deterministically in our own code
 *   INTERPRETATION — a reading of the above, and identified as such
 *   HYPOTHESIS     — a conditional, explicitly not a claim about the present
 *
 * The reader should be able to tell, without reading carefully, which parts of
 * a briefing are observation and which are inference.
 */

import { h, type Child } from '../core/dom.ts'
import type { Claim, ClaimKind } from '../domain/types.ts'
import { provenanceChip } from './provenance.ts'

const KIND_LABEL: Record<ClaimKind, string> = {
  fact: 'Fact',
  calculation: 'Calculated',
  interpretation: 'Interpretation',
  hypothesis: 'Hypothesis',
}

const KIND_HINT: Record<ClaimKind, string> = {
  fact: 'Retrieved data. The sources are attached.',
  calculation: 'Computed in code from the retrieved data, not by a language model.',
  interpretation: 'A reading of the data. Reasonable people can disagree with it.',
  hypothesis:
    'A conditional statement about what would follow if something holds. Not an assertion about the present.',
}

export function claimBadge(kind: ClaimKind): HTMLElement {
  return h('span', {
    class: `claim-badge claim-${kind}`,
    title: KIND_HINT[kind],
    text: KIND_LABEL[kind],
  })
}

export interface ClaimOptions {
  /** Show the badge inline before the text rather than in the margin. */
  inline?: boolean
  /** Hide badges for fact/calculation claims to reduce noise in dense views. */
  quiet?: boolean
}

export function claimParagraph(claim: Claim, options: ClaimOptions = {}): HTMLElement {
  const showBadge = !options.quiet || claim.kind === 'interpretation' || claim.kind === 'hypothesis'

  return h(
    'div',
    {
      class: `claim claim-kind-${claim.kind}${options.inline ? ' is-inline' : ''}${
        showBadge ? '' : ' is-unbadged'
      }`,
    },
    showBadge ? claimBadge(claim.kind) : null,
    h('p', { class: 'claim-text prose', text: claim.text }),
    h(
      'div',
      { class: 'claim-footer' },
      claim.confidence && (claim.kind === 'interpretation' || claim.kind === 'hypothesis')
        ? h('span', {
            class: `claim-confidence is-${claim.confidence}`,
            title: 'How strongly the evidence supports this reading.',
            text: `${claim.confidence} confidence`,
          })
        : null,
      // One chip is attribution. Three is noise — the popover behind it
      // lists the full derivation chain anyway. In quiet mode the containing
      // panel already carries the attribution, so the paragraphs carry none.
      ...(options.quiet ? [] : (claim.sources ?? []).slice(0, 1)).map((source) =>
        provenanceChip(source, { compact: true }),
      ),
    ),
  )
}

export function claimList(claims: readonly Claim[], options: ClaimOptions = {}): Child {
  return claims.map((claim) => claimParagraph(claim, options))
}

/**
 * The "what matters" callout. Deliberately the most prominent piece of type on
 * the home page — it is the one sentence the page exists to deliver.
 */
export function whatMatters(claim: Claim): HTMLElement {
  return h(
    'div',
    { class: 'what-matters' },
    h(
      'div',
      { class: 'what-matters-head' },
      // The one place a small-caps label earns its keep: this callout is the
      // single sentence the page exists to deliver, and the treatment marks it
      // as different in kind from the panel labels around it.
      h('span', { class: 'eyebrow', text: 'What matters' }),
      claimBadge(claim.kind),
    ),
    h('p', { class: 'what-matters-text', text: claim.text }),
    claim.confidence
      ? h('span', {
          class: `claim-confidence is-${claim.confidence}`,
          text: `${claim.confidence} confidence`,
        })
      : null,
  )
}
