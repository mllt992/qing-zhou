import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import axe from 'axe-core'
import AdminRouting from '@/views/AdminRouting.vue'
import { apiDelete, apiGet, apiPost, apiPut } from '@/api'

vi.mock('@/api', () => ({ apiGet: vi.fn(), apiPost: vi.fn(), apiPut: vi.fn(), apiDelete: vi.fn() }))
vi.mock('naive-ui', async importOriginal => ({
  ...await importOriginal<typeof import('naive-ui')>(),
  useMessage: () => ({ error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() }),
  useDialog: () => ({ warning: ({ onPositiveClick }: { onPositiveClick?: () => void }) => onPositiveClick?.() }),
}))

const settings = {
  version: 3,
  overlay_enabled: true,
  user_rules_enabled: true,
  user_import_enabled: true,
  user_url_import_enabled: false,
  limits: {
    user: { max_rule_sets: 20, max_entries: 20000, max_import_bytes: 1048576, url_imports_per_hour: 10 },
    admin: { max_rule_sets: 500, max_entries: 200000, max_import_bytes: 5242880 },
  },
  stats: { users_with_rules: 0, user_rules: 0 },
}

function policy(id: number, name: string, tier: string) {
  return {
    id, rule_set_id: id, name, description: '', action: 'direct', tier,
    user_control: tier === 'admin_locked' ? 'locked_on' : 'optional_off',
    sort_order: id * 10, enabled: true, entry_count: 1, source_kind: 'manual',
    preset_key: '', ref_count: 1, fetch_error: '',
  }
}

async function render(mobile: boolean, items = [policy(1, '公司内网', 'admin_locked'), policy(2, '追踪域名', 'admin_locked')], ruleText = 'openai.com\n') {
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
      { path: '/admin/routing', component: AdminRouting },
      { path: '/admin/settings', component: { template: '<div>设置</div>' } },
    ],
  })
  await router.push('/admin/routing')
  await router.isReady()
  vi.mocked(apiGet).mockImplementation(async (path: string) => {
    if (path.startsWith('/api/admin/routing/settings')) return structuredClone(settings)
    if (path.includes('/rule-sets/')) return { text: ruleText }
    return { version: 3, overlay_enabled: true, items: structuredClone(items), stats: { rule_sets: items.length, locked: 1, optional: 1, users_with_rules: 0, user_rules: 0 } }
  })
  vi.mocked(apiPost).mockImplementation(async (path: string) => {
    if (String(path).includes('/parse')) return { rejected: false, stats: { accepted: 1, skipped: 0 }, issues: [] }
    if (String(path).includes('/reorder')) return { version: 4 }
    return { id: 9, version: 4 }
  })
  vi.mocked(apiPut).mockResolvedValue({ version: 4, overlay_enabled: false })
  vi.mocked(apiDelete).mockResolvedValue({ version: 4 })
  const wrapper = mount(AdminRouting, { attachTo: document.body, global: { plugins: [pinia, router] } })
  await flushPromises()
  return wrapper
}

afterEach(() => { document.body.innerHTML = '' })

describe('admin routing page', () => {
  for (const mobile of [false, true]) {
    it(`passes axe on ${mobile ? '375-wide mobile' : 'desktop'} and can reorder`, async () => {
      const wrapper = await render(mobile)
      expect(wrapper.text()).toContain('分流规则')
      expect(wrapper.text()).toContain('公司内网')
      expect(wrapper.text()).toContain('全部代理')
      const result = await axe.run(wrapper.element, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa'] },
        rules: { 'color-contrast': { enabled: false } },
      })
      expect(result.violations.map(v => ({ id: v.id, nodes: v.nodes.map(n => n.html) }))).toEqual([])
      await wrapper.get('button[aria-label="公司内网 下移"]').trigger('click')
      await flushPromises()
      expect(apiPost).toHaveBeenCalledWith('/api/admin/routing/policies/reorder', expect.objectContaining({ tier: 'admin_locked', ids: [2, 1] }))
      wrapper.unmount()
    })
  }

  it('creates a rule from pasted lines and toggles the master switch', async () => {
    const wrapper = await render(false, [])
    expect(wrapper.text()).toContain('还没有分流规则')
    const create = wrapper.findAll('button').find(button => button.text() === '新建规则')
    expect(create).toBeTruthy()
    await create!.trigger('click')
    await flushPromises()
    const name = document.querySelector('input[placeholder="例如：公司内网域名"]') as HTMLInputElement | null
    const area = document.querySelector('textarea') as HTMLTextAreaElement | null
    expect(name).toBeTruthy()
    expect(area).toBeTruthy()
    name!.value = '公司内网'
    name!.dispatchEvent(new Event('input'))
    area!.value = 'openai.com'
    area!.dispatchEvent(new Event('input'))
    await new Promise(resolve => setTimeout(resolve, 450))
    await flushPromises()
    const save = Array.from(document.querySelectorAll('button')).find(button => button.textContent === '保存')
    expect(save).toBeTruthy()
    save!.click()
    await flushPromises()
    expect(apiPost).toHaveBeenCalledWith('/api/admin/routing/policies', expect.objectContaining({ name: '公司内网', text: 'DOMAIN-SUFFIX,openai.com' }))
    wrapper.unmount()
  })

  it('prefixes the selected match type and keeps mixed rules as raw text', async () => {
    const wrapper = await render(false, [])
    const create = wrapper.findAll('button').find(button => button.text() === '新建规则')
    await create!.trigger('click')
    await flushPromises()
    const select = document.querySelector('select[aria-label="匹配类型"]') as HTMLSelectElement
    expect(select).toBeTruthy()
    expect(select.value).toBe('domain_suffix')
    expect(Array.from(select.options).map(option => option.textContent)).toEqual(['域名后缀', '完整域名', '域名关键字', 'IP / 网段', 'GeoSite', 'GeoIP'])
    select.value = 'domain'
    select.dispatchEvent(new Event('change'))
    const name = document.querySelector('input[placeholder="例如：公司内网域名"]') as HTMLInputElement
    const area = document.querySelector('textarea') as HTMLTextAreaElement
    name.value = '完整域名'
    name.dispatchEvent(new Event('input'))
    area.value = 'www.openai.com'
    area.dispatchEvent(new Event('input'))
    await new Promise(resolve => setTimeout(resolve, 450))
    await flushPromises()
    const save = Array.from(document.querySelectorAll('button')).find(button => button.textContent === '保存')
    save!.click()
    await flushPromises()
    expect(apiPost).toHaveBeenCalledWith('/api/admin/routing/policies', expect.objectContaining({ text: 'DOMAIN,www.openai.com' }))
    wrapper.unmount()
  })

  it('restores one stored type and does not rewrite a mixed rule set', async () => {
    const mixed = 'DOMAIN-SUFFIX,openai.com\nIP-CIDR,91.108.4.0/22\n'
    const wrapper = await render(false, [policy(1, '公司内网', 'admin_locked'), policy(2, '追踪域名', 'admin_optional')], mixed)
    await wrapper.get('button[aria-label="追踪域名 编辑"]').trigger('click')
    await flushPromises()
    expect(document.body.textContent).toContain('这条规则不能用单一匹配类型表示')
    expect(document.querySelector('select[aria-label="匹配类型"]')).toBeNull()
    const mixedArea = document.querySelector('textarea') as HTMLTextAreaElement
    expect(mixedArea.value).toBe(mixed)

    vi.mocked(apiGet).mockImplementation(async (path: string) => {
      if (path.startsWith('/api/admin/routing/settings')) return structuredClone(settings)
      if (path.includes('/rule-sets/')) return { text: 'DOMAIN-KEYWORD,openai\nDOMAIN-KEYWORD,claude\n' }
      return { version: 3, overlay_enabled: true, items: [policy(1, '公司内网', 'admin_locked')], stats: { rule_sets: 1, locked: 1, optional: 0, users_with_rules: 0, user_rules: 0 } }
    })
    await wrapper.get('button[aria-label="公司内网 编辑"]').trigger('click')
    await flushPromises()
    const select = document.querySelector('select[aria-label="匹配类型"]') as HTMLSelectElement
    const area = document.querySelector('textarea') as HTMLTextAreaElement
    expect(select.value).toBe('domain_keyword')
    expect(area.value).toBe('openai\nclaude')
    area.value = 'openai\nclaude\napi'
    area.dispatchEvent(new Event('input'))
    await new Promise(resolve => setTimeout(resolve, 450))
    await flushPromises()
    const save = Array.from(document.querySelectorAll('button')).find(button => button.textContent === '保存')
    save!.click()
    await flushPromises()
    expect(apiPut).toHaveBeenCalledWith('/api/admin/routing/policies/1', expect.objectContaining({
      text: 'DOMAIN-KEYWORD,openai\nDOMAIN-KEYWORD,claude\nDOMAIN-KEYWORD,api',
    }))
    wrapper.unmount()
  })
})
