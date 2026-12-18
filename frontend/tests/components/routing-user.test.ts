import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import axe from 'axe-core'
import UserRouting from '@/views/UserRouting.vue'
import { apiDelete, apiGet, apiPost, apiPut } from '@/api'

vi.mock('@/api', () => ({ apiGet: vi.fn(), apiPost: vi.fn(), apiPut: vi.fn(), apiDelete: vi.fn() }))
vi.mock('@/utils/clipboard', () => ({ copyText: vi.fn(async () => true) }))
vi.mock('naive-ui', async importOriginal => ({
  ...await importOriginal<typeof import('naive-ui')>(),
  useMessage: () => ({ error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() }),
  useDialog: () => ({ warning: ({ onPositiveClick }: { onPositiveClick?: () => void }) => onPositiveClick?.() }),
}))

const payload = {
  version: 7,
  enabled: true,
  permissions: { user_rules: true, user_import: true, user_url_import: false },
  has_ai_nodes: false,
  admin_rules: [
    { id: 1, rule_set_id: 11, name: '广告拦截', description: '', action: 'block', control: 'locked', enabled: true, entry_count: 32000, source: 'preset' },
    { id: 2, rule_set_id: 12, name: '流媒体', description: '', action: 'proxy', control: 'optional', enabled: false, entry_count: 4, source: 'admin' },
  ],
  my_rules: [
    { id: 3, rule_set_id: 13, name: '公司网站', description: '', action: 'direct', enabled: true, sort_order: 10, entry_count: 1, source_kind: 'manual', fetch_error: '' },
    { id: 4, rule_set_id: 14, name: '备用', description: '', action: 'proxy', enabled: true, sort_order: 20, entry_count: 1, source_kind: 'manual', fetch_error: '' },
  ],
}

async function render(mobile: boolean, data = payload) {
  vi.mocked(window.matchMedia).mockImplementation(query => ({
    matches: mobile && query.includes('768px'), media: query, onchange: null,
    addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(),
    removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
  }))
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/routing', component: UserRouting },
      { path: '/sub', component: { template: '<div>订阅</div>' } },
    ],
  })
  await router.push('/routing')
  await router.isReady()
  vi.mocked(apiGet).mockImplementation(async (path: string) => {
    if (String(path).includes('/entries')) return { total: 1, items: [{ type: 'domain_suffix', value: 'openai.com' }] }
    if (String(path).includes('/rules/')) return { ...data.my_rules[0], text: 'openai.com\n' }
    return structuredClone(data)
  })
  vi.mocked(apiPut).mockResolvedValue({ version: 8 })
  vi.mocked(apiPost).mockImplementation(async (path: string) => {
    if (String(path).includes('/parse')) return { rejected: false, stats: { accepted: 1, skipped: 0 }, issues: [] }
    return { version: 8 }
  })
  vi.mocked(apiDelete).mockResolvedValue({ version: 8 })
  const wrapper = mount(UserRouting, {
    attachTo: document.body,
    global: { plugins: [pinia, router] },
  })
  await flushPromises()
  Object.defineProperty(wrapper.element, 'clientWidth', { configurable: true, value: mobile ? 375 : 1024 })
  Object.defineProperty(wrapper.element, 'scrollWidth', { configurable: true, value: mobile ? 375 : 1024 })
  return wrapper
}

afterEach(() => { document.body.innerHTML = '' })

describe('user routing page', () => {
  for (const mobile of [false, true]) {
    it(`passes axe at ${mobile ? '375px' : 'desktop'} and keeps locked rules without a switch`, async () => {
      const wrapper = await render(mobile)
      expect(wrapper.text()).toContain('管理员设定 · 始终生效')
      expect(wrapper.text()).toContain('公司网站')
      expect(wrapper.get('[aria-label="流媒体：开启或关闭"]').exists()).toBe(true)
      expect(wrapper.find('[aria-label="广告拦截：开启或关闭"]').exists()).toBe(false)
      expect(wrapper.element.scrollWidth).toBeLessThanOrEqual(wrapper.element.clientWidth)
      const result = await axe.run(wrapper.element, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa'] },
        rules: { 'color-contrast': { enabled: false } },
      })
      expect(result.violations.map(v => ({ id: v.id, nodes: v.nodes.map(n => n.html) }))).toEqual([])
      await wrapper.get('button[aria-label="公司网站 下移"]').trigger('click')
      await flushPromises()
      expect(apiPost).toHaveBeenCalledWith('/api/user/routing/rules/reorder', expect.objectContaining({ ids: [4, 3] }))
      wrapper.unmount()
    })
  }

  it('turns the optional switch into a preference write', async () => {
    const wrapper = await render(false)
    await wrapper.get('[aria-label="流媒体：开启或关闭"]').trigger('click')
    await flushPromises()
    expect(apiPut).toHaveBeenCalledWith('/api/user/routing/policies/2/pref', expect.objectContaining({ enabled: true, version: 7 }))
    wrapper.unmount()
  })

  it('is read-only when self-built rules are disabled', async () => {
    const paused = structuredClone(payload)
    paused.permissions.user_rules = false
    const wrapper = await render(false, paused)
    expect(wrapper.text()).toContain('管理员已关闭自建规则')
    expect(wrapper.text()).toContain('公司网站')
    expect(wrapper.find('button[aria-label="公司网站 下移"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('添加')
    wrapper.unmount()
  })

  it('prefixes a chosen match type and restores an existing one', async () => {
    const wrapper = await render(false)
    const add = wrapper.findAll('button').find(button => button.text() === '添加')
    await add!.trigger('click')
    await flushPromises()
    const select = document.querySelector('select[aria-label="匹配类型"]') as HTMLSelectElement
    expect(Array.from(select.options).map(option => option.textContent)).toEqual(['域名后缀', '完整域名', '域名关键字', 'IP / 网段', 'GeoSite', 'GeoIP'])
    select.value = 'ip_cidr'
    select.dispatchEvent(new Event('change'))
    const name = document.querySelector('input[placeholder="例如：公司网站"]') as HTMLInputElement
    const area = document.querySelector('textarea') as HTMLTextAreaElement
    name.value = '网段'
    name.dispatchEvent(new Event('input'))
    area.value = '91.108.4.0/22'
    area.dispatchEvent(new Event('input'))
    await new Promise(resolve => setTimeout(resolve, 450))
    await flushPromises()
    const save = Array.from(document.querySelectorAll('button')).find(button => button.textContent === '保存')
    save!.click()
    await flushPromises()
    expect(apiPost).toHaveBeenCalledWith('/api/user/routing/rules', expect.objectContaining({ text: 'IP-CIDR,91.108.4.0/22' }))
    wrapper.unmount()
  })

  it('keeps mixed rule text in the original editor', async () => {
    const mixed = 'GEOSITE,openai\nGEOIP,cn\n'
    const wrapper = await render(false)
    vi.mocked(apiGet).mockImplementation(async (path: string) => {
      if (String(path).includes('/entries')) return { total: 1, items: [{ type: 'domain_suffix', value: 'openai.com' }] }
      if (String(path).includes('/effective')) return { items: [], note: '' }
      if (String(path).includes('/rules/')) return { ...payload.my_rules[0], text: mixed }
      return structuredClone(payload)
    })
    const edit = wrapper.findAll('button').find(button => button.text() === '编辑')
    await edit!.trigger('click')
    await flushPromises()
    expect(document.body.textContent).toContain('这条规则不能用单一匹配类型表示')
    expect(document.querySelector('select[aria-label="匹配类型"]')).toBeNull()
    const area = document.querySelector('textarea') as HTMLTextAreaElement
    expect(area.value).toBe(mixed)
    area.value = mixed + 'DOMAIN,www.openai.com\n'
    area.dispatchEvent(new Event('input'))
    await new Promise(resolve => setTimeout(resolve, 450))
    await flushPromises()
    const name = document.querySelector('input') as HTMLInputElement
    if (!name.value) {
      name.value = '公司网站'
      name.dispatchEvent(new Event('input'))
    }
    const save = Array.from(document.querySelectorAll('button')).find(button => button.textContent === '保存')
    save!.click()
    await flushPromises()
    expect(apiPut).toHaveBeenCalledWith('/api/user/routing/rules/3', expect.objectContaining({
      text: mixed + 'DOMAIN,www.openai.com\n',
    }))
    wrapper.unmount()
  })
})
