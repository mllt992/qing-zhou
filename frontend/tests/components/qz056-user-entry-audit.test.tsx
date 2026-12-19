import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { HashRouter, MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PublicHome } from '@/pages/PublicHome'
import { OAuthCallback } from '@/pages/OAuthCallback'
import { AuthDialog } from '@/components/shared/AuthDialog'
import { UserAccount } from '@/pages/user/UserAccount'
import { UserDashboard } from '@/pages/user/UserDashboard'
import { UserNotices } from '@/pages/user/UserNotices'

const m = vi.hoisted(() => ({
  apiGet: vi.fn(), apiList: vi.fn(), apiPut: vi.fn(), apiPost: vi.fn(),
  user: { username: '测试账号', email: 'old@example.invalid', points: 43, email_verified: true, email_change_via_oidc: false },
  conf: { homepage_mode: 'monitor', homepage_url: '', registration_open: true, email_verify_required: true, register_mode: 'open', telegram_enabled: true, oauth2_enabled: true, oauth2_name: '测试认证中心' },
  loginFromCookie: vi.fn(), fetchMe: vi.fn(), login: vi.fn(), register: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}))
vi.mock('@/api', () => m)
vi.mock('@/contexts/ConfigContext', () => ({ useConfig: () => ({ config: m.conf }) }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => m }))
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => m.toast }))
vi.mock('@/components/shared/PaletteDialog', () => ({ PaletteDialog: () => null }))
beforeEach(() => {
  vi.resetAllMocks()
  m.user.email_change_via_oidc = false
  m.conf.register_mode = 'open'
  m.conf.homepage_mode = 'monitor'
  m.conf.homepage_url = ''
  m.apiList.mockResolvedValue([])
  m.loginFromCookie.mockResolvedValue(undefined)
  m.fetchMe.mockResolvedValue(undefined)
  m.apiGet.mockImplementation(async (path: string) => {
    if (path === '/api/user/oauth2') return { enabled: true, name: '测试认证中心', bound: false }
    if (path === '/api/user/telegram') return { enabled: true, bound: false }
    if (path === '/api/user/notifications/email') return { enabled: true, available: false }
    return []
  })
})
afterEach(cleanup)

describe('v0.5.6 用户入口真实 API 合同', () => {
  it('首页锚点进到正文而非离开 HashRouter；注册按钮直接打开注册', async () => {
    window.history.replaceState({}, '', '/#/')
    render(<HashRouter><Routes><Route path="/" element={<PublicHome/>}/></Routes></HashRouter>)
    fireEvent.click(screen.getByRole('link', { name: '跳到正文' }))
    expect(screen.getByRole('main')).toHaveFocus()
    fireEvent.click(screen.getByRole('link', { name: '使用指引' }))
    expect(document.getElementById('qzpublic-start')).toHaveFocus()
    expect(window.location.hash).toBe('#/')
    fireEvent.click(screen.getByRole('button', { name: /^注册$/ }))
    expect(within(await screen.findByRole('dialog')).getByRole('tab', { name: '注册' })).toHaveAttribute('aria-selected', 'true')
  })

  it('旧站点的 custom 首页模式保留嵌入页和独立访问方式', async () => {
    m.conf.homepage_mode = 'custom'
    m.conf.homepage_url = 'https://example.invalid/home'
    render(<MemoryRouter><PublicHome/></MemoryRouter>)
    expect(screen.getByTitle('站点首页')).toHaveAttribute('src', 'https://example.invalid/home')
    expect(screen.getByTitle('站点首页').getAttribute('sandbox')).not.toContain('allow-same-origin')
    expect(screen.getByRole('link', { name: '在新窗口打开首页' })).toHaveAttribute('href', 'https://example.invalid/home')
    expect(m.apiGet).not.toHaveBeenCalledWith('/api/monitor/public')
  })

  it('总览区分当前和排队套餐，保留上下载和预支流量', async () => {
    m.apiGet.mockResolvedValue({ traffic: { used: 5, total: 800 }, advanced: 20, current_expiry_at: 1900000000, final_expiry_at: 2000000000, queued_count: 1, plans: [{ name: '排队套餐', status: 'queued' }, { name: '在用套餐', status: 'active' }] })
    m.apiList.mockImplementation(async (path: string) => path.includes('stats/traffic') ? [{ date: '2026-12-18', up: 12, down: 8 }] : [])
    render(<MemoryRouter><UserDashboard/></MemoryRouter>)
    expect(await screen.findByText('在用套餐')).toBeVisible()
    expect(screen.queryByText('排队套餐')).toBeNull()
    expect(screen.getByText('排队续期：1 份')).toBeVisible()
    expect(screen.getByText(/当前到期/)).toBeVisible()
    expect(screen.getByText(/已预支下期 20 B/)).toBeVisible()
    expect(await screen.findByText('上传 12 B')).toBeVisible()
    expect(screen.getByText('下载 8 B')).toBeVisible()
  })

  it('邀请码注册按 Go 的 code 模式请求，邮箱不强制', async () => {
    m.conf.register_mode = 'code'
    m.register.mockResolvedValue({ need_verify: true })
    render(<MemoryRouter><AuthDialog open defaultTab="register" onOpenChange={vi.fn()}/></MemoryRouter>)
    fireEvent.change(screen.getByLabelText('注册邀请码'), { target: { value: 'fixture-code' } })
    expect(screen.getByLabelText('邮箱（可选）')).not.toBeRequired()
    fireEvent.change(screen.getByLabelText('用户名'), { target: { value: 'fixture_user' } })
    fireEvent.change(screen.getByLabelText('密码', { exact: true }), { target: { value: 'fixture-pw' } })
    fireEvent.click(screen.getByRole('button', { name: '创建账户' }))
    await waitFor(() => expect(m.register).toHaveBeenCalledWith('fixture_user', 'fixture-pw', 'fixture-code', undefined))
  })

  it('OAuth 登录读取 authorization_url，缺失时给错误并恢复按钮', async () => {
    m.apiPost.mockResolvedValueOnce({}).mockResolvedValueOnce({ authorization_url: '#auth-fixture' })
    render(<MemoryRouter><AuthDialog open onOpenChange={vi.fn()}/></MemoryRouter>)
    const button = screen.getByRole('button', { name: /测试认证中心/ })
    fireEvent.click(button)
    await screen.findByText('认证中心未返回授权地址')
    expect(button).toBeEnabled()
    fireEvent.click(button)
    await waitFor(() => expect(window.location.hash).toBe('#auth-fixture'))
    expect(m.apiPost).toHaveBeenCalledWith('/api/auth/oauth2/start', {})
  })

  it('OAuth 绑定、换绑回调进账户页而非新登录；取消授权不触发读取 cookie', async () => {
    const mount = (url: string) => render(<MemoryRouter initialEntries={[url]}><Routes>
      <Route path="/oauth2/callback" element={<OAuthCallback/>}/>
      <Route path="/account" element={<h1>账户页夹具</h1>}/>
    </Routes></MemoryRouter>)
    const first = mount('/oauth2/callback?bound=1')
    await screen.findByText('账户页夹具')
    expect(m.fetchMe).toHaveBeenCalledTimes(1)
    expect(m.loginFromCookie).not.toHaveBeenCalled()
    first.unmount()
    const second = mount('/oauth2/callback?email_sent=1')
    await screen.findByText('账户页夹具')
    expect(m.toast.success).toHaveBeenCalledWith(expect.stringContaining('换绑生效'))
    second.unmount()
    mount('/oauth2/callback?error=denied')
    await screen.findByText('你已取消授权，可返回重新登录。')
    expect(m.loginFromCookie).not.toHaveBeenCalled()
  })

  it('本地邮箱验证提交密码；OAuth-only 换绑不用本地密码并跳授权', async () => {
    m.apiPost.mockResolvedValueOnce({ message: '请查收验证邮件' }).mockResolvedValueOnce({ authorization_url: '#email-fixture' })
    const page = render(<UserAccount/>)
    fireEvent.change(screen.getByLabelText('邮箱地址'), { target: { value: 'new@example.invalid' } })
    fireEvent.change(screen.getByLabelText('验证邮箱所需的当前密码'), { target: { value: 'fixture-pw' } })
    fireEvent.click(screen.getByRole('button', { name: '验证新邮箱' }))
    await waitFor(() => expect(m.apiPost).toHaveBeenCalledWith('/api/user/email', { email: 'new@example.invalid', password: 'fixture-pw' }))
    await waitFor(() => expect(m.toast.success).toHaveBeenCalledWith('请查收验证邮件'))
    m.user.email_change_via_oidc = true
    page.rerender(<UserAccount/>)
    expect(screen.queryByLabelText('验证邮箱所需的当前密码')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '通过认证中心确认邮箱' }))
    await waitFor(() => expect(window.location.hash).toBe('#email-fixture'))
    expect(m.apiPost).toHaveBeenLastCalledWith('/api/user/email', { email: 'new@example.invalid' })
  })

  it('账户认证绑定和 Telegram 绑定读取各自不同链接字段', async () => {
    m.apiPost.mockImplementation(async (path: string) => path.includes('telegram') ? { url: 'https://t.me/fake?start=fixture' } : { authorization_url: '#bind-fixture' })
    render(<UserAccount/>)
    fireEvent.click(screen.getByRole('button', { name: '生成绑定链接' }))
    expect(await screen.findByRole('link', { name: '打开绑定链接' })).toHaveAttribute('href', 'https://t.me/fake?start=fixture')
    fireEvent.change(screen.getByLabelText('绑定所需的当前密码'), { target: { value: 'fixture-pw' } })
    fireEvent.click(screen.getByRole('button', { name: '前往认证中心绑定' }))
    await waitFor(() => expect(window.location.hash).toBe('#bind-fixture'))
    expect(m.apiPost).toHaveBeenCalledWith('/api/user/oauth2/bind', { password: 'fixture-pw' })
  })

  it('工单只请求对应端点，错误不显示假空状态，详情可由原生按钮进入', async () => {
    const row = { id: 23, status: 'replied', category: 'node', updated_at: 1760000000, subject: '连线工单' }
    m.apiGet.mockRejectedValueOnce(new Error('读取工单失败')).mockResolvedValueOnce({ items: [row] }).mockResolvedValueOnce({
      ticket: row, messages: [{ id: 4, body: '已经收到你的工单', created_at: 1760000000, author_role: 'admin', author_name: '测试客服' }],
    })
    render(<UserNotices ticketsOnly/>)
    await screen.findByText('读取工单失败')
    expect(screen.queryByText('暂无工单')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /重试/ }))
    const button = await screen.findByRole('button', { name: '查看工单：连线工单' })
    button.focus()
    fireEvent.click(button)
    await within(await screen.findByRole('dialog')).findByText('已经收到你的工单')
    expect(m.apiGet.mock.calls.map(([path]) => path)).toEqual(['/api/user/tickets','/api/user/tickets','/api/user/tickets/23'])
  })
  it('工单创建、回复、关闭用 Go 请求字段并更新详情', async () => {
    const row = { id: 23, status: 'open', category: 'billing', priority: 'high', updated_at: 1760000000, subject: '账单确认' }
    const sent = { id: 4, body: '补充参考资料', created_at: 1760000000, author_role: 'user', author_name: '测试账号' }
    m.apiGet.mockImplementation(async (url: string) => url.endsWith('/23') ? { ticket: row, messages: [sent] } : { items: [] })
    m.apiPost.mockImplementation(async (url: string) => url.endsWith('/tickets') ? { ticket: row, messages: [] } : sent)
    render(<UserNotices ticketsOnly/>)
    fireEvent.click((await screen.findAllByRole('button', { name: '提交工单' }))[0])
    const form = within(await screen.findByRole('dialog'))
    fireEvent.change(form.getByLabelText('标题'), { target: { value: '账单确认' } })
    fireEvent.change(form.getByLabelText('分类'), { target: { value: 'billing' } })
    fireEvent.change(form.getByLabelText('优先级'), { target: { value: 'high' } })
    fireEvent.change(form.getByLabelText('问题描述'), { target: { value: '检查账单' } })
    fireEvent.click(form.getByRole('button', { name: '提交工单' }))
    await waitFor(() => expect(m.apiPost).toHaveBeenCalledWith('/api/user/tickets', { subject: '账单确认', category: 'billing', priority: 'high', body: '检查账单' }))
    const reply = await screen.findByPlaceholderText('输入补充说明或回复…')
    fireEvent.change(reply, { target: { value: '补充参考资料' } })
    fireEvent.click(screen.getByRole('button', { name: '发送回复' }))
    await screen.findByText('补充参考资料')
    expect(m.apiPost).toHaveBeenCalledWith('/api/user/tickets/23/messages', { body: '补充参考资料' })
    fireEvent.click(screen.getByRole('button', { name: '关闭工单' }))
    await screen.findByText('工单已关闭，回复将重新开启')
    expect(m.apiPost).toHaveBeenCalledWith('/api/user/tickets/23/close', {})
  })

})
