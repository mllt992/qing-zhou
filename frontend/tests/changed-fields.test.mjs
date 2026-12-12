import { test } from 'node:test'
import assert from 'node:assert/strict'
import { changedFields } from '../src/utils/changedFields.mjs'

test('only keys that differ are submitted', () => {
  const saved = { site_name: '轻舟', register_mode: 'closed', port: 22, flags: [1] }
  const current = { site_name: '轻舟', register_mode: 'open', port: 22, flags: [1, 2] }
  assert.deepEqual(changedFields(current, saved), { register_mode: 'open', flags: [1, 2] })
})

test('an unchanged form submits nothing', () => {
  const saved = { a: '1', b: false }
  assert.deepEqual(changedFields({ ...saved }, saved), {})
})
