/**
 * Response headers that hold in production.
 *
 * The document already carried a strict Content-Security-Policy — computed from
 * the bytes being served, with the one inline script hashed rather than allowed
 * wholesale. What it did not carry were the headers that matter once the origin
 * is a public HTTPS URL instead of a laptop's loopback address.
 *
 * Nothing here is speculative hardening. Each one answers a specific way this
 * application could be misused now that anyone can reach it:
 *
 *   HSTS               a phone on a café network following an http:// link
 *   X-Frame-Options    someone framing the terminal to harvest a passphrase
 *   Referrer-Policy    a URL with a ticker in it leaking to a third party
 *   nosniff            a JSON response being executed as script
 *   Permissions-Policy a page that has no business asking for a camera
 *
 * The CSP is not here: it is derived per-document in `index.ts` because it
 * depends on the document's own inline script hash, and a policy that drifted
 * from the bytes it describes would be worse than none.
 */

import type { ServerResponse } from 'node:http'

export interface SecurityOptions {
  /** True when the connection reaching the reader is HTTPS. */
  secure: boolean
  /** True in production. HSTS on a development origin is a trap. */
  production: boolean
}

/**
 * Headers applied to every response, including static assets and errors.
 *
 * Applied at the socket rather than per route, because the route that forgets
 * them is the one that matters.
 */
export function applySecurityHeaders(res: ServerResponse, options: SecurityOptions): void {
  res.setHeader('x-content-type-options', 'nosniff')
  res.setHeader('referrer-policy', 'same-origin')
  res.setHeader('x-frame-options', 'DENY')
  res.setHeader('cross-origin-opener-policy', 'same-origin')
  res.setHeader('cross-origin-resource-policy', 'same-origin')
  res.setHeader('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=()')

  // Two years, subdomains included. Only ever sent over HTTPS: a browser that
  // received this from an http:// origin on localhost would refuse to load the
  // development server afterwards, and clearing it is a per-browser chore.
  if (options.production && options.secure) {
    res.setHeader('strict-transport-security', 'max-age=63072000; includeSubDomains')
  }
}

/**
 * Cache-Control for a response that must not be stored.
 *
 * Every API response already sets `no-store`; this exists for the paths that
 * are not JSON — the document, the login page, the health check — where a
 * shared cache holding a personalised response is the failure to avoid.
 */
export const NO_STORE = 'no-store, no-cache, must-revalidate'
