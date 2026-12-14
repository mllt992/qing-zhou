import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import RoutingEntries from '@/components/RoutingEntries.vue'
import { apiGet } from '@/api'

vi.mock('@/api', () => ({ apiGet: vi.fn(), apiPost: vi.fn() }))

const items = Array.from({ length: 80 }, (_, i) => ({ type: 'domain_suffix', value: `d${i}.example` }))

afterEach(() => { document.body.innerHTML = '' })

describe('routing entry browser', () => {
  it('keeps fewer than 100 row nodes while the set has 200000 entries', async () => {
    vi.mocked(apiGet).mockResolvedValue({ total: 200000, items, opaque: false })
    const wrapper = mount(RoutingEntries, { props: { setId: 9, admin: true }, attachTo: document.body })
    await flushPromises()
    expect(wrapper.text()).toContain('200000')
    expect(wrapper.findAll('.entry-row').length).toBeLessThan(100)
    expect(wrapper.findAll('.entry-row').length).toBeGreaterThan(0)
    wrapper.unmount()
  })
})
