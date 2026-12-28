import { afterEach, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ToastProvider } from '@/contexts/ToastContext'
import { UserRouting } from '@/pages/user/UserRouting'

afterEach(() => vi.unstubAllGlobals())
it('creates a disabled rule from the real form and does not send empty matchers', async () => {
  const calls = vi.fn(async (url: RequestInfo | URL, req?: RequestInit) => new Response(JSON.stringify({
    code: 0,
    data: url === '/api/user/subscription' ? { url: 'https://fixture.invalid/sub/synthetic?format=clash' } : url === '/api/user/routing/parse' ? { stats: { accepted: 1, skipped: 0 } } : req?.method === 'POST' ? { version: 2 } : { version: 1, enabled: true, permissions: { user_rules: true }, my_rules: [], admin_rules: [] },
  })))
  vi.stubGlobal('fetch', calls)
  render(<ToastProvider><UserRouting /></ToastProvider>)
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: '新建自定义规则' }))
  expect(screen.queryByRole("option", { name: /AI 专用/ })).not.toBeInTheDocument()
  await user.type(screen.getByRole('textbox', { name: '规则名称' }), '仅供核对')
  await user.click(screen.getByRole('button', { name: '保存规则' }))
  expect(calls.mock.calls.some(([, req]) => req?.method === 'POST')).toBe(false)
  await user.type(screen.getByRole('textbox', { name: '规则条目' }), 'DOMAIN,example.test')
  await user.click(screen.getByRole('switch', { name: '启用此规则' }))
  await user.click(screen.getByRole('button', { name: '保存规则' }))
  await waitFor(() => expect(calls.mock.calls.some(([url, req]) => url === '/api/user/routing/rules' && req?.method === 'POST' && JSON.parse(String(req.body)).enabled === false)).toBe(true))
  const copy = await screen.findByRole('button', {name: '复制智能分流订阅'})
  await user.click(copy)
  await waitFor(async () => expect(await navigator.clipboard.readText()).toBe('https://fixture.invalid/sub/synthetic?format=clash&profile=cn-direct'))

})

it('shows line-by-line parse issues and requires explicit duplicate confirmation', async () => {
  let reject = true
  const writes: Record<string, unknown>[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, req?: RequestInit) => {
    const respond = (data: unknown, status = 200, msg = '') => new Response(JSON.stringify({ code: status === 200 ? 0 : 1, data, msg }), { status })
    if (url === '/api/user/routing/parse') return respond({ rejected: reject, stats: { accepted: reject ? 0 : 1, skipped: 1 }, issues: [{ line: 2, message: '不是有效的域名' }] })
    if (url === '/api/user/routing/rules' && req?.method === 'POST') {
      const payload = JSON.parse(String(req.body))
      writes.push(payload)
      return payload.allow_duplicate === true ? respond({ version: 2 }) : respond(null, 409, '与已有规则集内容相同，仍要创建吗？')
    }
    return respond({ version: 1, enabled: true, permissions: { user_rules: true }, my_rules: [], admin_rules: [] })
  }))
  render(<ToastProvider><UserRouting /></ToastProvider>)
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: '新建自定义规则' }))
  expect(screen.queryByRole("option", { name: /AI 专用/ })).not.toBeInTheDocument()
  await user.type(screen.getByRole('textbox', { name: '规则名称' }), '测试规则')
  const text = screen.getByRole('textbox', { name: '规则条目' })
  await user.type(text, 'DOMAIN,example.test{enter}DOMAIN,!')
  await user.click(screen.getByRole('button', { name: '保存规则' }))
  expect(await screen.findByText('第 2 行：不是有效的域名')).toBeVisible()
  expect(writes).toHaveLength(0)
  expect(text).toHaveValue('DOMAIN,example.test\nDOMAIN,!')
  reject = false
  await user.click(screen.getByRole('button', { name: '保存规则' }))
  const confirm = await screen.findByRole('button', { name: '仍要保存相同规则' })
  expect(writes).toHaveLength(1)
  expect(writes[0]).not.toHaveProperty('allow_duplicate')
  await user.click(confirm)
  await waitFor(() => expect(writes[1]).toMatchObject({ allow_duplicate: true, version: 1, name: '测试规则' }))
})

it('shows each system rule action alongside the strategy default', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify({ code: 0, data: url.includes('/entries?')
    ? { total: 2, items: [{ type: 'domain', value: 'app.example.test', action: 'proxy' }, { type: 'domain_suffix', value: 'example.test' }] }
    : { version: 1, enabled: true, permissions: { user_rules: true }, my_rules: [], admin_rules: [{ policy_id: 1, name: '项目规则', rule_set_id: 2, action: 'direct', control: 'locked', enabled: true }] },
  }))))
  render(<ToastProvider><UserRouting /></ToastProvider>)
  expect(await screen.findByText('默认：直连')).toBeVisible()
  await userEvent.setup().click(screen.getByRole('button', { name: '查看条目' }))
  const pre = await screen.findByText(/完整域名 · app\.example\.test → 走代理/)
  expect(pre).toHaveTextContent(/域名后缀 · example\.test → 直连/)
})

it('identifies the source of both mandatory and optional rules', async () => {
  const admin_rules = [
    { id: 1, name: '办公策略', action: 'direct', control: 'locked', enabled: true, audience: { kind: 'user_group', id: 8, name: '办公' } },
    { id: 2, name: '视频规则', action: 'proxy', control: 'optional', enabled: true, audience: { kind: 'package', id: 4, name: '视频' } },
  ]
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: { enabled: true, admin_rules, my_rules: [], permissions: {} } }))))
  render(<ToastProvider><UserRouting /></ToastProvider>)
  expect(await screen.findByText('适用范围 · 用户组 · 办公 (#8)')).toBeVisible()
  expect(screen.getByText('适用范围 · 套餐 · 视频 (#4)')).toBeVisible()
  expect(screen.getByText(/强制系统规则、个人规则、可关闭系统规则/)).toBeVisible()
})
