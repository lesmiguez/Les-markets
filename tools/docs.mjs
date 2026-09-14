/**
 * Regenerates the generated documentation.
 *
 *   node tools/docs.mjs          write the files
 *   node tools/docs.mjs --check  fail if they are out of date
 *
 * The check mode is what CI would run; the test suite asserts the same thing,
 * so the documentation cannot drift from the code that issues the requests.
 */
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { renderDataDictionary } from './dataDictionary.ts'
import { renderAccountImports } from './accountImports.ts'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const GENERATED = [
  { file: 'docs/DATA_DICTIONARY.md', render: renderDataDictionary },
  { file: 'docs/ACCOUNT_IMPORTS.md', render: renderAccountImports },
]

const check = process.argv.includes('--check')
let stale = 0

for (const { file, render } of GENERATED) {
  const target = path.join(ROOT, file)
  const next = render()
  const current = await readFile(target, 'utf8').catch(() => null)

  if (current === next) {
    console.log(`  up to date  ${file}`)
    continue
  }

  if (check) {
    console.error(`  STALE       ${file} — run \`npm run docs\``)
    stale++
    continue
  }

  await writeFile(target, next, 'utf8')
  console.log(`  written     ${file}`)
}

process.exit(stale > 0 ? 1 : 0)
