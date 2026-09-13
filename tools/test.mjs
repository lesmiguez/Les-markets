/**
 * Test runner. Node's built-in test runner + native TypeScript type stripping,
 * so no transpiler or test framework is installed.
 */
import { readdir } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TESTS = path.join(ROOT, 'tests')

async function collect(dir) {
  const out = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...(await collect(full)))
    else if (entry.name.endsWith('.test.ts')) out.push(full)
  }
  return out.sort()
}

const files = await collect(TESTS)
if (files.length === 0) {
  console.error('  no test files found')
  process.exit(1)
}

const child = spawn(process.execPath, ['--test', '--test-reporter=spec', ...files], {
  cwd: ROOT,
  stdio: 'inherit',
  env: { ...process.env, NODE_NO_WARNINGS: '1', LES_TEST: '1' },
})
child.on('exit', (code) => process.exit(code ?? 1))
