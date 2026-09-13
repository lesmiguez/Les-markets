/**
 * LES | Markets — development runner.
 *
 * Builds once, starts the API/static server, then watches `src/` and rebuilds
 * on change. The browser polls `/api/system/build`; when the build id changes
 * it reloads. That keeps the dev loop dependency-free (no websocket library).
 */
import { watch } from 'node:fs'
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, ROOT } from './build.mjs'

const SRC = path.join(ROOT, 'src')
let server = null
let rebuildTimer = null
let building = false
let queued = false

function startServer() {
  server = spawn(process.execPath, [path.join(ROOT, 'server', 'index.ts')], {
    cwd: ROOT,
    stdio: 'inherit',
    env: { ...process.env, LES_DEV: '1' },
  })
  server.on('exit', (code) => {
    if (code !== 0 && code !== null) {
      console.error(`\n  server exited with code ${code}\n`)
      process.exit(code)
    }
  })
}

async function rebuild(reason) {
  if (building) {
    queued = true
    return
  }
  building = true
  try {
    const r = await build({ minify: false, sourcemap: true, quiet: true })
    console.log(`  rebuilt (${reason}) in ${r.ms}ms`)
  } catch (err) {
    console.error(`  build error: ${err.message}`)
  } finally {
    building = false
    if (queued) {
      queued = false
      void rebuild('queued')
    }
  }
}

async function main() {
  console.log('\n  LES | Markets — development\n')
  await build({ minify: false, sourcemap: true })
  startServer()

  watch(SRC, { recursive: true }, (_event, filename) => {
    if (!filename) return
    if (!/\.(ts|css|html)$/.test(filename)) return
    clearTimeout(rebuildTimer)
    rebuildTimer = setTimeout(() => void rebuild(filename), 40)
  })
}

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server?.kill(sig)
    process.exit(0)
  })
}

void fileURLToPath(import.meta.url) && main()
