/**
 * Deployment.
 *
 * What changes when this application stops being a process on one laptop and
 * becomes a URL anyone could type. Three things have to hold, and each one
 * fails silently if it does not:
 *
 *  - **The gate is closed by default.** A production deployment with no
 *    passphrase configured must refuse to serve, not open to the internet.
 *  - **Nothing reaches an anonymous caller that should not.** The health check
 *    is the one endpoint that answers before the gate, so it is the one place
 *    a secret could escape without anyone signing in.
 *  - **Development is unchanged.** `npm run serve` on a laptop stays exactly as
 *    it was, or the deployment work has cost more than it bought.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { AccessGate, isSecureRequest, sweepAttempts, __testing } from '../server/access.ts'
import { applySecurityHeaders, NO_STORE } from '../server/security.ts'
import { loadConfig, secretsPresent } from '../server/env.ts'

const { mint, valid, safeNext, equal } = __testing

// -----------------------------------------------------------------------------
// Doubles
// -----------------------------------------------------------------------------

interface FakeRes {
  headers: Record<string, string | number | readonly string[]>
  status: number | null
  body: string
  ended: boolean
  setHeader(name: string, value: string | number | readonly string[]): FakeRes
  writeHead(status: number, headers?: Record<string, string | number>): FakeRes
  end(chunk?: string): void
}

const response = (): FakeRes => {
  const res: FakeRes = {
    headers: {},
    status: null,
    body: '',
    ended: false,
    setHeader(name, value) {
      res.headers[name.toLowerCase()] = value
      return res
    },
    writeHead(status, headers) {
      res.status = status
      for (const [k, v] of Object.entries(headers ?? {})) res.headers[k.toLowerCase()] = v
      return res
    },
    end(chunk) {
      res.body += chunk ?? ''
      res.ended = true
    },
  }
  return res
}

const request = (over: { headers?: Record<string, string>; method?: string } = {}) =>
  ({
    method: over.method ?? 'GET',
    url: '/',
    headers: over.headers ?? {},
    socket: { remoteAddress: '203.0.113.7' },
    on: () => undefined,
    destroy: () => undefined,
  }) as never

// -----------------------------------------------------------------------------

describe('the session token cannot be forged or replayed forever', () => {
  const secret = 'a-long-enough-passphrase-for-a-test'

  test('a token minted with the passphrase verifies against it', () => {
    assert.equal(valid(mint(secret), secret), true)
  })

  test('a token does not verify against a different passphrase', () => {
    // Which is what makes changing the passphrase revoke every open session —
    // the property someone changing a passphrase is relying on.
    assert.equal(valid(mint(secret), 'something-else-entirely'), false)
  })

  test('an expired token is refused', () => {
    const issued = mint(secret, Date.now() - 400 * 24 * 60 * 60 * 1000)
    assert.equal(valid(issued, secret), false)
  })

  test('a tampered expiry does not verify, because the signature covers it', () => {
    const token = mint(secret)
    const parts = token.split('.')
    const extended = `${parts[0]}.${Number(parts[1]) + 999_999_999}.${parts[2]}`
    assert.equal(valid(extended, secret), false)
  })

  test('malformed tokens are refused rather than throwing', () => {
    for (const bad of ['', 'nonsense', 'v1.abc', 'v1.123', 'v2.999999999999.sig', 'a.b.c.d']) {
      assert.equal(valid(bad, secret), false, JSON.stringify(bad))
    }
    assert.equal(valid(undefined, secret), false)
  })

  test('comparison is length-independent, so it cannot throw on a short guess', () => {
    assert.equal(equal('abc', 'abc'), true)
    assert.equal(equal('a', 'a-much-longer-value'), false)
    assert.equal(equal('', ''), true)
  })
})

describe('the post-login redirect cannot be pointed off-site', () => {
  test('a same-site path is kept', () => {
    assert.equal(safeNext('/portfolio'), '/portfolio')
    assert.equal(safeNext('/company/AAPL?tab=filings'), '/company/AAPL?tab=filings')
  })

  test('anything that leaves the origin falls back to the root', () => {
    // Without this the login page is an open redirect: a link to our own
    // domain that bounces the reader somewhere else after they sign in.
    for (const hostile of [
      '//evil.example.com',
      'https://evil.example.com',
      'http://evil.example.com',
      'evil.example.com',
      '',
      undefined,
    ]) {
      assert.equal(safeNext(hostile as string | undefined), '/', String(hostile))
    }
  })
})

describe('the gate is closed unless it was deliberately opened', () => {
  test('development is not gated at all', () => {
    // `npm run serve` binds to loopback and is reachable from one machine. A
    // passphrase in front of the thing you are editing buys nothing.
    const gate = new AccessGate({ enforced: false })
    const res = response()
    assert.equal(gate.check(request(), res as never, '/portfolio').allow, true)
    assert.equal(res.ended, false)
  })

  test('production with no passphrase refuses to serve anything', () => {
    // The failure this prevents: a deployment that opens to the internet
    // because one environment variable was forgotten.
    const gate = new AccessGate({ enforced: true })
    const res = response()
    assert.equal(gate.check(request(), res as never, '/').allow, false)
    assert.equal(res.status, 503)
    assert.match(res.body, /not configured/i)
    assert.match(res.body, /LES_ACCESS_PASSPHRASE/)
  })

  test('the health check answers even then, so the platform can see it is alive', () => {
    const gate = new AccessGate({ enforced: true })
    const res = response()
    assert.equal(gate.check(request(), res as never, '/health').allow, true)
  })

  test('a configured deployment sends an anonymous visitor to the login page', () => {
    const gate = new AccessGate({ passphrase: 'the-passphrase', enforced: true })
    const res = response()
    assert.equal(gate.check(request(), res as never, '/portfolio').allow, false)
    assert.equal(res.status, 303)
    assert.equal(res.headers['location'], '/login?next=%2Fportfolio')
  })

  test('an anonymous API call gets JSON, not a login page', () => {
    // The client fetches these. An HTML body would surface as a parse error
    // rather than as "you are signed out".
    const gate = new AccessGate({ passphrase: 'the-passphrase', enforced: true })
    const res = response()
    assert.equal(gate.check(request(), res as never, '/api/market/quotes').allow, false)
    assert.equal(res.status, 401)
    const body = JSON.parse(res.body) as { error: { code: string } }
    assert.equal(body.error.code, 'unauthenticated')
    assert.doesNotMatch(res.body, /the-passphrase/)
  })

  test('a valid session cookie is let through', () => {
    const secret = 'the-passphrase'
    const gate = new AccessGate({ passphrase: secret, enforced: true })
    const res = response()
    const req = request({ headers: { cookie: `les_session=${encodeURIComponent(mint(secret))}` } })
    assert.equal(gate.check(req, res as never, '/portfolio').allow, true)
    assert.equal(res.ended, false)
  })

  test('a cookie signed with the wrong passphrase is not', () => {
    const gate = new AccessGate({ passphrase: 'the-passphrase', enforced: true })
    const res = response()
    const req = request({ headers: { cookie: `les_session=${mint('some-other-value')}` } })
    assert.equal(gate.check(req, res as never, '/portfolio').allow, false)
  })

  test('the gate reports whether it is configured without reporting the value', () => {
    const gate = new AccessGate({ passphrase: 'the-passphrase', enforced: true })
    assert.equal(gate.configured, true)
    assert.equal(gate.active, true)
    // The two accessors are booleans, and the login page it renders never
    // echoes the value back — including on a failed attempt.
    assert.equal(typeof gate.configured, 'boolean')
    const res = response()
    gate.check(request({ headers: { cookie: 'les_session=bogus' } }), res as never, '/login')
    assert.doesNotMatch(res.body, /the-passphrase/)
  })

  test('a blank passphrase counts as unconfigured', () => {
    // `LES_ACCESS_PASSPHRASE=` in a dashboard is a mistake, not a decision.
    assert.equal(new AccessGate({ passphrase: '   ', enforced: true }).configured, false)
  })

  test('attempt counters are swept rather than accumulating forever', () => {
    assert.doesNotThrow(() => sweepAttempts(Date.now() + 10 ** 10))
  })
})

describe('HTTPS is detected through a platform proxy', () => {
  test('the forwarded protocol decides', () => {
    assert.equal(isSecureRequest(request({ headers: { 'x-forwarded-proto': 'https' } })), true)
    assert.equal(isSecureRequest(request({ headers: { 'x-forwarded-proto': 'http' } })), false)
    // Some proxies append rather than replace.
    assert.equal(
      isSecureRequest(request({ headers: { 'x-forwarded-proto': 'https, http' } })),
      true,
    )
  })

  test('a direct plain connection is not secure', () => {
    assert.equal(isSecureRequest(request()), false)
  })
})

describe('security headers', () => {
  const headersFor = (options: { secure: boolean; production: boolean }) => {
    const res = response()
    applySecurityHeaders(res as never, options)
    return res.headers
  }

  test('the always-on set is applied to every response', () => {
    const headers = headersFor({ secure: true, production: true })
    assert.equal(headers['x-content-type-options'], 'nosniff')
    assert.equal(headers['referrer-policy'], 'same-origin')
    assert.equal(headers['x-frame-options'], 'DENY')
    assert.match(String(headers['permissions-policy']), /camera=\(\)/)
  })

  test('HSTS is sent only over HTTPS in production', () => {
    // A browser that received this from http://127.0.0.1 would refuse to load
    // the development server afterwards, per-browser, until cleared by hand.
    assert.ok(headersFor({ secure: true, production: true })['strict-transport-security'])
    assert.equal(
      headersFor({ secure: false, production: true })['strict-transport-security'],
      undefined,
    )
    assert.equal(
      headersFor({ secure: true, production: false })['strict-transport-security'],
      undefined,
    )
  })

  test('the no-store policy is a single constant, so it cannot drift per route', () => {
    assert.match(NO_STORE, /no-store/)
  })
})

describe('the server binds where the environment requires', () => {
  const withEnv = <T>(vars: Record<string, string | undefined>, fn: () => T): T => {
    const before = { ...process.env }
    Object.assign(process.env, vars)
    for (const [k, v] of Object.entries(vars)) if (v === undefined) delete process.env[k]
    try {
      return fn()
    } finally {
      for (const key of Object.keys(process.env)) delete process.env[key]
      Object.assign(process.env, before)
    }
  }

  test('development binds to loopback, so a laptop is not on the café network', () => {
    const config = withEnv({ NODE_ENV: 'development', HOST: undefined }, () => loadConfig('/tmp'))
    assert.equal(config.host, '127.0.0.1')
    assert.equal(config.isProduction, false)
  })

  test('production binds to every interface, because the proxy is outside the container', () => {
    const config = withEnv({ NODE_ENV: 'production', HOST: undefined }, () => loadConfig('/tmp'))
    assert.equal(config.host, '0.0.0.0')
    assert.equal(config.isProduction, true)
  })

  test('an explicit HOST wins over both', () => {
    assert.equal(
      withEnv({ NODE_ENV: 'production', HOST: '::1' }, () => loadConfig('/tmp')).host,
      '::1',
    )
  })

  test('the platform PORT is respected', () => {
    assert.equal(withEnv({ PORT: '8080' }, () => loadConfig('/tmp')).port, 8080)
    assert.equal(withEnv({ PORT: undefined }, () => loadConfig('/tmp')).port, 4317)
  })

  test('the passphrase is read from the environment and reported only by presence', () => {
    const config = withEnv({ LES_ACCESS_PASSPHRASE: 'shhh' }, () => loadConfig('/tmp'))
    assert.equal(config.accessPassphrase, 'shhh')
    // `secretsPresent` is what Settings renders; it must be booleans only.
    const present = withEnv({ LES_ACCESS_PASSPHRASE: 'shhh' }, () => secretsPresent('/tmp'))
    assert.equal(present['LES_ACCESS_PASSPHRASE'], true)
    for (const value of Object.values(present)) assert.equal(typeof value, 'boolean')
  })
})

/**
 * Committed configuration that is scanned for credential-shaped values.
 *
 * Named once, because two tests need it: the scan itself, and the check that
 * `.dockerignore` lets all of it into the build context. Adding a file here
 * automatically asserts both.
 */
const AUDITED_FILES = [
  'Dockerfile',
  'railway.json',
  '.dockerignore',
  '.github/workflows/verify.yml',
] as const

/**
 * Whether `.dockerignore` keeps a path out of the build context.
 *
 * BuildKit's semantics, to the extent this project uses them: patterns are
 * matched against the context-relative path, a directory pattern excludes
 * everything beneath it, `*` matches within one segment, and the last matching
 * line wins — so a later `!` line re-includes.
 */
function excludedFromContext(ignore: string, filePath: string): boolean {
  let excluded = false
  for (const raw of ignore.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const negate = line.startsWith('!')
    const pattern = (negate ? line.slice(1) : line).replace(/^\.\//, '').replace(/\/$/, '')
    const source = pattern
      .split('*')
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('[^/]*')
    if (new RegExp(`^${source}(/.*)?$`).test(filePath)) excluded = !negate
  }
  return excluded
}

describe('the deployment configuration matches the application', () => {
  const read = (file: string): string => readFileSync(file, 'utf8')

  test('the Dockerfile runs the server the same way package.json does', () => {
    const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string> }
    assert.equal(pkg.scripts['start'], 'node server/index.ts')
    assert.match(read('Dockerfile'), /CMD \["node", "server\/index\.ts"\]/)
  })

  test('the runtime image ships the source tree the server loads from', () => {
    // Node strips types at load time, so the server runs from `src/` directly.
    // An image with only `dist/` would build cleanly and fail on first request.
    const dockerfile = read('Dockerfile')
    for (const dir of ['/app/server', '/app/src', '/app/types', '/app/dist']) {
      assert.match(dockerfile, new RegExp(`COPY --from=build ${dir}`), dir)
    }
  })

  test('the build gate refuses a broken bundle or a failing test', () => {
    const dockerfile = read('Dockerfile')
    assert.match(dockerfile, /tools\/build\.mjs/)
    assert.match(dockerfile, /tools\/build-artifact\.mjs/)
    assert.match(dockerfile, /tools\/test\.mjs/)
  })

  test('the image never runs as root and sets production', () => {
    const dockerfile = read('Dockerfile')
    assert.match(dockerfile, /^USER node$/m)
    assert.match(dockerfile, /ENV NODE_ENV=production/)
  })

  test('.dockerignore keeps .env out of the build context', () => {
    // The one file whose presence in an image would undo the whole secrets model.
    const ignore = read('.dockerignore')
    assert.match(ignore, /^\.env$/m)
    assert.match(ignore, /^\.git$/m)
  })

  test('the platform health check points at the endpoint that exists', () => {
    const railway = JSON.parse(read('railway.json')) as {
      deploy: { healthcheckPath: string; startCommand: string }
    }
    assert.equal(railway.deploy.healthcheckPath, '/health')
    assert.equal(railway.deploy.startCommand, 'node server/index.ts')
  })

  test('no deployment file contains a credential-shaped value', () => {
    // A committed workflow file is a plausible place for someone to paste a
    // token, which is exactly why it is on this list alongside the Dockerfile.
    for (const file of AUDITED_FILES) {
      const text = read(file)
      assert.doesNotMatch(text, /API_KEY\s*=\s*\S/, file)
      assert.doesNotMatch(text, /PASSPHRASE\s*=\s*\S/, file)
      assert.doesNotMatch(text, /(sk|pk)_[A-Za-z0-9]{8,}/, file)
    }
  })

  test('the build context contains every file the suite audits', () => {
    // The first production build failed here, and the failure was structural
    // rather than accidental: `.dockerignore` excluded `.github`, and a test
    // read `.github/workflows/verify.yml`. Two files disagreed, nothing
    // compared them, and the contradiction only surfaced inside a build log on
    // someone else's machine.
    //
    // This is that comparison. A file cannot be audited by a test that runs in
    // the image unless the image's build context carries it, so the two lists
    // are checked against each other here rather than trusted to stay in step.
    const ignore = read('.dockerignore')
    for (const file of AUDITED_FILES) {
      assert.equal(
        excludedFromContext(ignore, file),
        false,
        `.dockerignore excludes ${file}, which a test in this file reads — ` +
          'the Docker build will fail with ENOENT',
      )
    }
  })

  test('the runtime image copies only what the server loads', () => {
    // The context is broad; the image is not. Nothing reaches the final image
    // by being in the context — it gets there by being named in a COPY.
    const runtime = read('Dockerfile').split('AS runtime')[1] ?? ''
    for (const excluded of [
      '/app/tests',
      '/app/tools',
      '/app/.github',
      '/app/.env',
      '/app/public',
    ]) {
      assert.doesNotMatch(runtime, new RegExp(excluded.replace(/[.]/g, '\\.')), excluded)
    }
  })
})

describe('the home-screen manifest is real', () => {
  test('it parses, and every icon it names exists', () => {
    const manifest = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8')) as {
      name: string
      display: string
      icons: Array<{ src: string; sizes: string; purpose: string }>
    }
    assert.equal(manifest.name, 'LES | Markets')
    assert.equal(manifest.display, 'standalone')
    for (const icon of manifest.icons) {
      assert.doesNotThrow(
        () => readFileSync(`public${icon.src}`, 'utf8'),
        `${icon.src} is named in the manifest but not in public/`,
      )
    }
    // Android crops to a circle; something has to survive that.
    assert.ok(manifest.icons.some((i) => i.purpose === 'maskable'))
  })

  test('the document points iOS at an apple-touch-icon that exists', () => {
    const html = readFileSync('src/index.html', 'utf8')
    assert.match(html, /rel="apple-touch-icon" href="\/icon-180\.png"/)
    assert.match(html, /rel="manifest" href="\/manifest\.webmanifest"/)
    assert.match(html, /apple-mobile-web-app-title" content="LES Markets"/)
    assert.doesNotThrow(() => readFileSync('public/icon-180.png', 'utf8'))
  })

  test('there is no service worker, deliberately', () => {
    // An offline cache of a markets terminal serves a stale price the reader
    // cannot see is stale — the exact failure the provenance model prevents.
    const html = readFileSync('src/index.html', 'utf8')
    assert.doesNotMatch(html, /serviceWorker/)
  })

  test('the build copies the manifest and icons to where the document asks for them', () => {
    for (const file of ['manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'robots.txt']) {
      assert.doesNotThrow(() => readFileSync(`dist/${file}`, 'utf8'), `dist/${file} is missing`)
    }
  })
})
