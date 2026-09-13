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
import { mkdir, rm, readFile, writeFile, rename } from 'node:fs/promises'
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
const CSS_CASCADE = [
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

function run(cmd, args, opts = {}) {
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
 * Minimal, safe CSS minifier: strips comments and collapses whitespace.
 * We avoid clever transforms — the stylesheet is hand-authored and the
 * gzip win from aggressive minification is marginal.
 */
function minifyCss(css) {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s*([{}:;,>~+])\s*/g, '$1')
    .replace(/;}/g, '}')
    .replace(/\s+/g, ' ')
    .trim()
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
  const parts = []
  for (const file of CSS_CASCADE) {
    const src = await readFile(path.join(STYLES, file), 'utf8')
    parts.push(`/* ${file} */\n${src}`)
  }
  let css = parts.join('\n\n')
  if (minify) css = minifyCss(css)
  const cssName = `app.${hash8(css)}.css`
  await writeFile(path.join(DIST, cssName), css, 'utf8')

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

const invokedDirectly =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invokedDirectly) {
  build({ minify: !process.argv.includes('--no-minify') }).catch((err) => {
    console.error(`\n  build failed\n  ${err.message}\n`)
    process.exit(1)
  })
}
