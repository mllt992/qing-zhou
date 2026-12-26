import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'

// Windows shells leave globs literal on Node 20. Keep the .ts component
// tests with Vitest even on newer Node versions that discover TypeScript.
const files = readdirSync('tests')
  .filter(name => name.endsWith('.test.mjs'))
  .sort()
  .map(name => join('tests', name))
if (!files.length) throw new Error('No unit tests found')
const result = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit' })
if (result.error) throw result.error
process.exitCode = result.status ?? 1
