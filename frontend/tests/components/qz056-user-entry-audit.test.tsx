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

  it('总览最多展示三条公告，并打开所选公告而不是列表首条', async () => {
    const announcements = [1, 2, 3, 4].map(id => ({ id, title: `公告 ${id}`, content: `正文 ${id}`, created_at: 1760000000 }))
    m.apiList.mockImplementation(async (path: string) => path === '/api/user/announcements' ? announcements : [])
    m.apiGet.mockImplementation(async (path: string) => path === '/api/user/announcements' ? announcements : {})
    render(<MemoryRouter initialEntries={['/dashboard']}><Routes>
      <Route path="/dashboard" element={<UserDashboard/>}/>
      <Route path="/notices" element={<UserNotices/>}/>
    </Routes></MemoryRouter>)
    await screen.findByRole('button', {name: '查看公告：公告 1'})
    expect(screen.getByRole('region', {name: '最新公告'})).toBeVisible()
    expect(screen.queryByRole('button', {name: '查看公告：公告 4'})).toBeNull()
    fireEvent.click(screen.getByRole('button', {name: '查看公告：公告 2'}))
    expect(within(await screen.findByRole('dialog', {name: '公告 2'})).getByText('正文 2')).toBeVisible()
  })

  it('账户保留 Telegram 绑定时间', async () => {
    m.apiGet.mockImplementation(async (path: string) => path === '/api/user/telegram'
      ? { enabled: true, bound: true, username: 'fixture', bound_at: 1760000000 } : [])
    render(<UserAccount/>)
    expect(await screen.findByText(/绑定时间：/)).toBeVisible()
    expect(screen.getByText('已绑定 @fixture')).toBeVisible()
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

  it('个人中心可编辑并清空昵称和联系方式，不改变登录信息或 Bot 绑定', async () => {
    const old = { nickname: '原昵称', contact_qq: '12345', contact_wechat: 'old-wx', contact_telegram: '' }
    m.apiGet.mockImplementation(async (path: string) => path === '/api/user/profile' ? old : [])
    m.apiPut.mockImplementation(async (_path: string, patch) => ({ ...old, ...patch }))
    render(<UserAccount/>)
    const nickname = await screen.findByLabelText('昵称')
    expect(nickname).toHaveValue('原昵称')
    fireEvent.change(nickname, { target: { value: ' 新昵称 ' } })
    fireEvent.change(screen.getByLabelText('QQ'), { target: { value: '' } })
    fireEvent.change(screen.getByLabelText('Telegram'), { target: { value: '@my_name' } })
    fireEvent.click(screen.getByRole('button', { name: '保存资料' }))
    await waitFor(() => expect(m.apiPut).toHaveBeenCalledWith('/api/user/profile', { nickname: '新昵称', contact_qq: '', contact_telegram: '@my_name' }))
    await waitFor(() => expect(nickname).toHaveValue('新昵称'))
    expect(screen.getByLabelText('微信')).toHaveValue('old-wx')
    expect(screen.getByText('测试账号')).toBeVisible()
    expect(m.fetchMe).toHaveBeenCalledTimes(1)
    expect(m.apiPost).not.toHaveBeenCalled()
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

  it('解绑需单独确认并验证本地密码，失败后保留绑定，成功后回到绑定入口', async () => {
    m.apiGet.mockImplementation(async (path: string) => path === '/api/user/oauth2'
      ? { enabled: true, name: '测试认证中心', bound: true, can_unbind: true }
      : [])
    m.apiPost.mockRejectedValueOnce(new Error('当前本地密码错误'))
      .mockResolvedValueOnce({ enabled: true, name: '测试认证中心', bound: false, can_unbind: false })
    render(<UserAccount />)
    const trigger = await screen.findByRole('button', { name: '解绑', exact: true })
    fireEvent.click(trigger)
    let modal = within(await screen.findByRole('dialog', { name: '解绑认证中心' }))
    fireEvent.click(modal.getByRole('button', { name: '取消' }))
    expect(m.apiPost).not.toHaveBeenCalled()
    fireEvent.click(trigger)
    modal = within(await screen.findByRole('dialog', { name: '解绑认证中心' }))
    const password = modal.getByLabelText('本地登录密码')
    const submit = modal.getByRole('button', { name: '确认解绑' })
    expect(submit).toBeDisabled()
    fireEvent.change(password, { target: { value: 'wrong' } })
    fireEvent.click(submit)
    expect(await modal.findByRole('alert')).toHaveTextContent('当前本地密码错误')
    expect(password).toHaveValue('')
    expect(screen.getByText('已绑定，可使用认证中心登录此账号')).toBeInTheDocument()
    fireEvent.change(password, { target: { value: 'confirmed-local' } })
    fireEvent.click(modal.getByRole('button', { name: '确认解绑' }))
    await screen.findByRole('button', { name: '前往认证中心绑定' })
    expect(m.apiPost).toHaveBeenLastCalledWith('/api/user/oauth2/unbind', { password: 'confirmed-local', confirm: true })
    expect(screen.queryByRole('dialog', { name: '解绑认证中心' })).not.toBeInTheDocument()
  })

  it.each([true,false])('仅第三方登录时不允许解绑，按是否真实支持邮件重置提示 (%s)', async canReset => {
    m.apiGet.mockImplementation(async (path: string) => path === '/api/user/oauth2'
      ? { enabled: true, name: '测试认证中心', bound: true, can_unbind: false, can_reset_local_password: canReset }
      : [])
    render(<UserAccount />)
    expect(await screen.findByRole('button', { name: '解绑', exact: true })).toBeDisabled()
    expect(screen.getByText(canReset ? /通过登录页「找回密码」用已验证邮箱/ : /请联系管理员重置本地密码/)).toBeVisible()
    expect(m.apiPost).not.toHaveBeenCalled()
  })

  it('工单只请求对应端点，错误不显示假空状态，详情可由原生按钮进入', async () => {
    const row = { id: 23, status: 'replied', category: 'node', updated_at: 1760000000, subject: '连线工单' }
    m.apiGet.mockRejectedValueOnce(new Error('读取工单失败')).mockResolvedValueOnce({ items: [row] }).mockResolvedValueOnce({
      ticket: row, messages: [{ id: 4, body: '已经收到你的工单', created_at: 1760000000, author_role: 'admin', author_name: '测试客服' }],
    })
    render(<MemoryRouter><UserNotices ticketsOnly/></MemoryRouter>)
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
    render(<MemoryRouter><UserNotices ticketsOnly/></MemoryRouter>)
    fireEvent.click((await screen.findAllByRole('button', { name: '提交工单' }))[0])
    const form = within(await screen.findByRole('dialog'))
    fireEvent.change(form.getByLabelText('标题'), { target: { value: '账单确认' } })
    fireEvent.change(form.getByLabelText('分类'), { target: { value: 'billing' } })
    fireEvent.change(form.getByLabelText('优先级'), { target: { value: 'high' } })
    fireEvent.change(form.getByLabelText('问题描述'), { target: { value: '检查账单' } })
    fireEvent.click(form.getByRole('button', { name: '提交工单' }))
    await waitFor(() => expect(m.apiPost).toHaveBeenCalledWith('/api/user/tickets', { subject: '账单确认', category: 'billing', priority: 'high', body: '检查账单' }))
    const reply = await screen.findByLabelText('回复内容')
    fireEvent.change(reply, { target: { value: '补充参考资料' } })
    fireEvent.click(screen.getByRole('button', { name: '发送回复' }))
    await screen.findByText('补充参考资料')
    expect(m.apiPost).toHaveBeenCalledWith('/api/user/tickets/23/messages', { body: '补充参考资料' })
    fireEvent.click(screen.getByRole('button', { name: '关闭工单' }))
    await screen.findByText('工单已关闭，回复将重新开启')
    expect(m.apiPost).toHaveBeenCalledWith('/api/user/tickets/23/close', {})
  })

})
