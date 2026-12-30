import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { PublicHome } from '@/pages/PublicHome'
import { StealthHome } from '@/pages/StealthHome'
import { AppRoutes } from '@/App'

const state = vi.hoisted(() => ({
  isLoggedIn: false,
  loaded: true,
  isAdmin: false,
  config: {} as Record<string, any>,
}))

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    isLoggedIn: state.isLoggedIn,
    isAdmin: state.isAdmin,
    loaded: state.loaded,
    user: null,
    login: vi.fn(),
    register: vi.fn(),
    fetchMe: vi.fn(),
    logout: vi.fn(),
    loginFromCookie: vi.fn(),
    token: '',
  }),
}))
vi.mock('@/contexts/ConfigContext', () => ({ useConfig: () => ({ config: state.config, fetchConfig: vi.fn(), updateLocalConfig: vi.fn() }) }))
vi.mock('@/contexts/ToastContext', () => ({ ToastProvider: ({ children }: any) => children, useToast: () => ({ success: vi.fn(), error: vi.fn() }) }))

const baseConfig = {
  site_name: '轻舟代理面板',
  site_description: '高速稳定机场订阅，专线节点不限速',
  homepage_mode: 'monitor',
  homepage_url: '',
  registration_open: true,
  register_mode: 'open',
  brand_icon_data_uri: '',
  site_layout: null,
}

const stealthConfig = (overrides: Record<string, any> = {}) => ({
  ...baseConfig,
  site_name: '某某工作室',
  site_description: '',
  homepage_mode: 'stealth',
  registration_open: false,
  register_mode: 'closed',
  stealth_homepage: {
    enabled: true,
    title: '某某工作室',
    message: '本站正在整理内容，稍后回来。',
    footer: '© 2026 某某工作室',
    show_login: false,
    login_path: '/portal-8f3a',
    ...overrides,
  },
})

const json = (data: unknown, status = 200) => new Response(JSON.stringify({ code: 0, data, msg: '失败' }), { status })

afterEach(() => {
  vi.unstubAllGlobals()
  state.isLoggedIn = false
  state.loaded = true
  state.isAdmin = false
  state.config = { ...baseConfig }
  window.location.hash = ''
})

describe('访客首页伪装（issue #265）', () => {
  it('未登录访客只看到管理员填写的普通文字，且完全不请求公开监控接口', async () => {
    state.config = stealthConfig()
    const fetch = vi.fn(async () => json([]))
    vi.stubGlobal('fetch', fetch)
    render(<MemoryRouter><PublicHome /></MemoryRouter>)

    expect(await screen.findByRole('heading', { name: '某某工作室' })).toBeVisible()
    expect(screen.getByText('本站正在整理内容，稍后回来。')).toBeVisible()
    expect(screen.getByText('© 2026 某某工作室')).toBeVisible()
    expect(fetch).not.toHaveBeenCalled()
    expect(screen.queryByText(/订阅|节点|线路|机场|sing-box|Clash/)).not.toBeInTheDocument()
  })

  it('关闭显示登录按钮时伪装页没有任何登录入口', async () => {
    state.config = stealthConfig()
    vi.stubGlobal('fetch', vi.fn(async () => json([])))
    render(<MemoryRouter><PublicHome /></MemoryRouter>)
    expect(await screen.findByRole('heading', { name: '某某工作室' })).toBeVisible()
    expect(screen.queryByRole('button', { name: /登录/ })).not.toBeInTheDocument()
  })

  it('开启显示登录按钮时可以直接打开登录框', async () => {
    state.config = stealthConfig({ show_login: true })
    vi.stubGlobal('fetch', vi.fn(async () => json([])))
    const user = userEvent.setup()
    render(<MemoryRouter><PublicHome /></MemoryRouter>)
    const button = await screen.findByRole('button', { name: /登录/ })
    await user.click(button)
    expect(await screen.findByLabelText('用户名或邮箱', undefined, { timeout: 4000 })).toBeVisible()
  })

  it('登录深链 /?login=1 在伪装模式下仍然直接打开登录框', async () => {
    state.config = stealthConfig()
    vi.stubGlobal('fetch', vi.fn(async () => json([])))
    render(<MemoryRouter initialEntries={['/?login=1']}><PublicHome /></MemoryRouter>)
    await new Promise(r => setTimeout(r, 50))
    // eslint-disable-next-line no-console
    expect(await screen.findByLabelText('用户名或邮箱')).toBeVisible()
  })

  it('已登录用户仍看到真实首页，不受伪装影响', async () => {
    state.config = stealthConfig()
    state.isLoggedIn = true
    const fetch = vi.fn(async () => json({ servers: [] }))
    vi.stubGlobal('fetch', fetch)
    render(<MemoryRouter><PublicHome /></MemoryRouter>)
    expect(await screen.findByText('进入工作台')).toBeVisible()
    expect(screen.queryByRole('heading', { name: '某某工作室' })).not.toBeInTheDocument()
  })

  it('伪装关闭时首页行为与历史一致', async () => {
    state.config = { ...baseConfig, stealth_homepage: { enabled: false, title: '', message: '', footer: '', show_login: false, login_path: '' } }
    const fetch = vi.fn(async () => json({ servers: [] }))
    vi.stubGlobal('fetch', fetch)
    render(<MemoryRouter><PublicHome /></MemoryRouter>)
    expect(await screen.findByText('连接清晰，')).toBeVisible()
    expect(fetch).toHaveBeenCalledWith('/api/monitor/public', expect.anything())
  })

  it('正文按纯文本渲染，尖括号不会被当作标签执行', async () => {
    state.config = stealthConfig({ message: '<img src=x onerror=alert(1)> 维护中' })
    vi.stubGlobal('fetch', vi.fn(async () => json([])))
    render(<MemoryRouter><StealthHome /></MemoryRouter>)
    expect(await screen.findByText('<img src=x onerror=alert(1)> 维护中')).toBeVisible()
    expect(document.querySelector('img')).toBeNull()
  })

  it('暗门路径渲染登录页并直接打开登录框，其它路径仍回首页', async () => {
    state.config = stealthConfig()
    vi.stubGlobal('fetch', vi.fn(async () => json([])))
    render(<MemoryRouter initialEntries={['/portal-8f3a']}><AppRoutes /></MemoryRouter>)
    expect(await screen.findByLabelText('用户名或邮箱')).toBeVisible()
  })

  it('暗门未配置时访问任意路径都不会意外渲染登录框', async () => {
    state.config = stealthConfig({ login_path: '' })
    vi.stubGlobal('fetch', vi.fn(async () => json([])))
    render(<MemoryRouter initialEntries={['/portal-8f3a']}><AppRoutes /></MemoryRouter>)
    await waitFor(() => expect(screen.queryByLabelText('用户名或邮箱')).not.toBeInTheDocument())
    expect(await screen.findByRole('heading', { name: '某某工作室' })).toBeVisible()
  })
})

describe('访客首页伪装：路由与深链的边界', () => {
  it('未登录访客访问受保护路径（如 #/admin）不会被送上登录框，而是留在伪装页', async () => {
    state.config = stealthConfig()
    vi.stubGlobal('fetch', vi.fn(async () => json([])))
    render(<MemoryRouter initialEntries={['/admin']}><AppRoutes /></MemoryRouter>)
    expect(await screen.findByRole('heading', { name: '某某工作室' })).toBeVisible()
    await waitFor(() => expect(screen.queryByLabelText('用户名或邮箱')).not.toBeInTheDocument())
  })

  it('伪装关闭时未登录访问受保护路径仍然照旧跳到登录深链', async () => {
    state.config = { ...baseConfig, stealth_homepage: { enabled: false, title: '', message: '', footer: '', show_login: false, login_path: '' } }
    vi.stubGlobal('fetch', vi.fn(async () => json({ servers: [] })))
    render(<MemoryRouter initialEntries={['/admin']}><AppRoutes /></MemoryRouter>)
    expect(await screen.findByLabelText('用户名或邮箱', undefined, { timeout: 4000 })).toBeVisible()
  })

  it('暗门路径带查询串时仍会打开登录框（通配路由不能把参数丢掉）', async () => {
    state.config = stealthConfig()
    vi.stubGlobal('fetch', vi.fn(async () => json([])))
    render(<MemoryRouter initialEntries={['/portal-8f3a?from=mail']}><AppRoutes /></MemoryRouter>)
    expect(await screen.findByLabelText('用户名或邮箱')).toBeVisible()
  })

  it('暗门路径未配置时访问它只会回到伪装页，不出现登录框', async () => {
    state.config = stealthConfig({ login_path: '' })
    vi.stubGlobal('fetch', vi.fn(async () => json([])))
    render(<MemoryRouter initialEntries={['/portal-8f3a']}><AppRoutes /></MemoryRouter>)
    expect(await screen.findByRole('heading', { name: '某某工作室' })).toBeVisible()
    await waitFor(() => expect(screen.queryByLabelText('用户名或邮箱')).not.toBeInTheDocument())
  })

  it('配置尚未落地时不先渲染真实首页，也不请求公开监控接口', async () => {
    state.config = stealthConfig()
    // 真实的 ConfigProvider 在 /api/config 返回前 configLoaded=false，PublicHome 必须按兵不动。
    vi.doMock('@/contexts/ConfigContext', () => ({
      useConfig: () => ({ config: baseConfig, configLoaded: false, fetchConfig: vi.fn(), updateLocalConfig: vi.fn() }),
    }))
    const fetch = vi.fn(async () => json({ servers: [] }))
    vi.stubGlobal('fetch', fetch)
    vi.resetModules()
    const { PublicHome: FreshPublicHome } = await import('@/pages/PublicHome')
    render(<MemoryRouter><FreshPublicHome /></MemoryRouter>)
    expect(screen.queryByText('连接清晰，')).not.toBeInTheDocument()
    expect(screen.queryByText('轻舟 · 网络接入服务')).not.toBeInTheDocument()
    await new Promise(r => setTimeout(r, 50))
    expect(fetch).not.toHaveBeenCalled()
    vi.doUnmock('@/contexts/ConfigContext')
  })
})
