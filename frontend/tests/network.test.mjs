import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { getEventListeners } from 'node:events'
import ts from 'typescript'

function moduleURL(source) {
  const js = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText
  return 'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
}

const networkURL = moduleURL(await readFile(new URL('../src/api/network.ts', import.meta.url), 'utf8'))
const { withRequestDeadline } = await import(networkURL)

test('withRequestDeadline applies 45s default timeout and cleans up timers/listeners', async (t) => {
  let delay
  let cleared
  t.mock.method(globalThis, 'setTimeout', (_fn, ms) => {
    delay = ms
    return 321
  })
  t.mock.method(globalThis, 'clearTimeout', (id) => {
    cleared = id
  })
  const parent = new AbortController()
  const value = await withRequestDeadline({ signal: parent.signal }, async () => 99)
  assert.equal(value, 99)
  assert.equal(delay, 45_000)
  assert.equal(cleared, 321)
  assert.equal(getEventListeners(parent.signal, 'abort').length, 0)
})

test('withRequestDeadline rejects invalid timeoutMs', async () => {
  await assert.rejects(withRequestDeadline({ timeoutMs: -1 }, async () => 1), RangeError)
  await assert.rejects(withRequestDeadline({ timeoutMs: Number.NaN }, async () => 1), RangeError)
})

test('withRequestDeadline propagates timeout abort and parent abort', async () => {
  await assert.rejects(
    withRequestDeadline({ timeoutMs: 15 }, (signal) => {
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
    }),
    (err) => err?.name === 'TimeoutError',
  )

  const parent = new AbortController()
  parent.abort(new Error('caller cancelled'))
  await assert.rejects(
    withRequestDeadline({ signal: parent.signal }, async () => 1),
    /caller cancelled/,
  )
})
