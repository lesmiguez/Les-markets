/**
 * LES | Markets — build pipeline.
 *
 * Deliberately dependency-free. Bun is used purely as a bundler binary
 * (it ships with the toolchain); nothing is installed from a registry.
 *
 *   1. Bundle `src/app.ts` -> `dist/app.<hash>.js`
 *   2. Concatenate the design-system stylesheets in a deterministic cascade
 *      order -> `dist/app.<hash>.css`
 *   3. Emit `dist/index.html` with content-hashed asset references
 *
 * Content hashing gives us immutable far-future caching on assets while
 * index.html stays no-store.
 */
import { mkdir, rm, readFile, writeFile, rename, readdir, copyFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
export const ROOT = path.resolve(here, '..')
const DIST = path.join(ROOT, 'dist')
const STYLES = path.join(ROOT, 'src', 'styles')

/**
 * Cascade order matters — later files intentionally override earlier ones.
 * Keep this list explicit rather than globbing so the cascade is reviewable.
 */
export const CSS_CASCADE = [
  'tokens.css',
  'reset.css',
  'typography.css',
  'shell.css',
  'primitives.css',
  'tables.css',
  'charts.css',
  'views.css',
  'responsive.css',
]

export const STYLE_DIR = STYLES

/** Concatenate the design system in cascade order. One definition, two builds. */
export async function bundleCss({ minify = true } = {}) {
  const parts = []
  for (const file of CSS_CASCADE) {
    const src = await readFile(path.join(STYLES, file), 'utf8')
    parts.push(`/* ${file} */\n${src}`)
  }
  const css = parts.join('\n\n')
  return minify ? minifyCss(css) : css
}

export function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], ...opts })
    let out = ''
    let err = ''
    child.stdout?.on('data', (d) => (out += d))
    child.stderr?.on('data', (d) => (err += d))
    child.on('error', reject)
    child.on('close', (code) =>
      code === 0 ? resolve(out) : reject(new Error(`${cmd} exited ${code}\n${err || out}`)),
    )
  })
}

const hash8 = (buf) => createHash('sha256').update(buf).digest('hex').slice(0, 8)

/**
 * Minimal CSS minifier: strips comments and collapses whitespace.
 *
 * Deliberately a scanner rather than a chain of regexes. The regex version of
 * this function shipped a real bug: stripping whitespace around `+` turned
 * `calc(100% + 8px)` into `calc(100%+8px)`, which is invalid — `calc` requires
 * whitespace around `+` and `-` — so the declaration was dropped silently at
 * parse time. The same applies to `;` and `:` inside a quoted string.
 *
 * The rule that makes this safe: whitespace is only removed next to a
 * structural character when we are at paren depth zero and outside a string.
 * Everything inside `calc(...)`, `url(...)`, a media query or a quoted value is
 * left alone apart from collapsing runs of whitespace to one space.
 *
 * We avoid clever transforms beyond that — the stylesheet is hand-authored and
 * the gzip win from aggressive minification is marginal.
 */
export function minifyCss(css) {
  const STRUCTURAL = '{}:;,>~+'
  let out = ''
  let depth = 0
  let quote = null

  for (let i = 0; i < css.length; i++) {
    const ch = css[i]

    if (quote) {
      out += ch
      if (ch === '\\') {
        out += css[++i] ?? ''
      } else if (ch === quote) {
        quote = null
      }
      continue
    }

    if (ch === '"' || ch === "'") {
      quote = ch
      out += ch
      continue
    }

    // Comments. `/*` inside a string was handled above.
    if (ch === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2)
      i = end === -1 ? css.length : end + 1
      continue
    }

    if (ch === '(') depth++
    else if (ch === ')') depth = Math.max(0, depth - 1)

    if (/\s/.test(ch)) {
      // Collapse the run, then decide whether it can be dropped entirely.
      while (i + 1 < css.length && /\s/.test(css[i + 1])) i++
      const next = css[i + 1]
      if (next === undefined) break
      const previous = out[out.length - 1]
      const droppable =
        depth === 0 &&
        ((previous !== undefined && STRUCTURAL.includes(previous)) || STRUCTURAL.includes(next))
      if (!droppable && previous !== undefined) out += ' '
      continue
    }

    // A semicolon immediately before the closing brace is redundant.
    if (ch === ';' && depth === 0) {
      let j = i + 1
      while (j < css.length && /\s/.test(css[j])) j++
      if (css[j] === '}') continue
    }

    out += ch
  }

  return out.trim()
}

export async function build({ minify = true, sourcemap = false, quiet = false } = {}) {
  const started = Date.now()
  await rm(DIST, { recursive: true, force: true })
  await mkdir(DIST, { recursive: true })

  // ---- JavaScript -----------------------------------------------------------
  const bunArgs = [
    'build',
    'src/app.ts',
    '--outfile',
    'dist/app.js',
    '--target',
    'browser',
    '--format',
    'esm',
  ]
  if (minify) bunArgs.push('--minify')
  if (sourcemap) bunArgs.push('--sourcemap=linked')
  await run('bun', bunArgs)

  const jsPath = path.join(DIST, 'app.js')
  const js = await readFile(jsPath)
  const jsHash = hash8(js)
  const jsName = `app.${jsHash}.js`
  await rename(jsPath, path.join(DIST, jsName))

  // ---- CSS ------------------------------------------------------------------
  const css = await bundleCss({ minify })
  const cssName = `app.${hash8(css)}.css`
  await writeFile(path.join(DIST, cssName), css, 'utf8')

  // ---- Static assets --------------------------------------------------------
  // Everything in `public/` is served from the site root exactly as named:
  // the manifest and icons are referenced by fixed paths from the document and
  // from iOS, so unlike the bundles they cannot be content-hashed.
  await copyPublic()

  // ---- HTML -----------------------------------------------------------------
  const template = await readFile(path.join(ROOT, 'src', 'index.html'), 'utf8')
  const html = template
    .replaceAll('{{CSS}}', cssName)
    .replaceAll('{{JS}}', jsName)
    .replaceAll('{{BUILD}}', new Date().toISOString())
  await writeFile(path.join(DIST, 'index.html'), html, 'utf8')

  const result = {
    js: jsName,
    css: cssName,
    jsBytes: js.length,
    cssBytes: Buffer.byteLength(css),
    ms: Date.now() - started,
  }

  if (!quiet) {
    const kb = (n) => `${(n / 1024).toFixed(1)} kB`
    console.log(
      `  build  ${result.js}  ${kb(result.jsBytes)}\n` +
        `         ${result.css}  ${kb(result.cssBytes)}\n` +
        `         done in ${result.ms}ms`,
    )
  }
  return result
}

/** Copy `public/` into `dist/`, if it exists. Absent is not an error. */
async function copyPublic() {
  const source = path.join(ROOT, 'public')
  if (!existsSync(source)) return []
  const names = await readdir(source)
  for (const name of names) {
    await copyFile(path.join(source, name), path.join(DIST, name))
  }
  return names
}

const invokedDirectly =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invokedDirectly) {
  build({ minify: !process.argv.includes('--no-minify') }).catch((err) => {
    console.error(`\n  build failed\n  ${err.message}\n`)
    process.exit(1)
  })
}
