import { describe, expect, it } from 'vitest'
import { changedFields } from '@/utils/changedFields'

describe('changedFields', () => {
  it('submits only keys that differ', () => {
    const saved = { site_name: '轻舟', register_mode: 'closed', port: 22, flags: [1] }
    const current = { site_name: '轻舟', register_mode: 'open', port: 22, flags: [1, 2] }
    expect(changedFields(current, saved)).toEqual({ register_mode: 'open', flags: [1, 2] })
  })

  it('submits nothing when the form is unchanged', () => {
    const saved = { a: '1', b: false }
    expect(changedFields({ ...saved }, saved)).toEqual({})
  })
})
