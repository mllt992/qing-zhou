import test from 'node:test'
import assert from 'node:assert/strict'
import { withRequestDeadline } from '../src/api/network.ts'

test('withRequestDeadline resolves normally within timeout', async () => {
  const val = await withRequestDeadline({ timeoutMs: 2000 }, async (signal) => {
    assert.equal(signal.aborted, false)
    return 'ok'
  })
  assert.equal(val, 'ok')
})

test('withRequestDeadline aborts when timeout expires', async () => {
  await assert.rejects(
    () =>
      withRequestDeadline(
        { timeoutMs: 20 },
        (signal) =>
          new Promise((_, reject) => {
            signal.addEventListener('abort', () => reject(signal.reason))
          }),
      ),
    (err) => err?.name === 'TimeoutError',
  )
})

test('withRequestDeadline rejects invalid negative timeout', async () => {
  await assert.rejects(
    () => withRequestDeadline({ timeoutMs: -1 }, async () => 'nope'),
    RangeError,
  )
})
