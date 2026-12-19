import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { PublicHome } from '@/pages/PublicHome'
import { ToastProvider } from '@/contexts/ToastContext'
import { AdminServers } from '@/pages/admin/AdminServers'
import { groupHealthCells, healthCellLabel } from '@/utils/monitorTimeline'

const config = vi.hoisted(() => ({ homepage_network_monitor: false, homepage_server_cards: false, brand_icon_data_uri: '', site_name: '轻舟' }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ isLoggedIn: false, isAdmin: false }) }))
vi.mock('@/contexts/ConfigContext', () => ({ useConfig: () => ({ config }) }))
vi.mock('@/components/shared/AuthDialog', () => ({ AuthDialog: () => null }))

const json = (data: unknown, status = 200) => new Response(JSON.stringify({ code: 0, data, msg: '失败' }), { status })

afterEach(() => {
  vi.unstubAllGlobals()
  config.homepage_network_monitor = false
  config.homepage_server_cards = false
})

describe('真实监控契约', () => {
  it('公开首页分别读取状态、网络时间线与卡片，仅画服务端允许的流量点', async () => {
    config.homepage_network_monitor = true
    config.homepage_server_cards = true
    const fetch = vi.fn(async (p: string) => {
      if (p === '/api/monitor/public') return json({ servers: [{ name: '香港 A', location: '香港', status: 'online', traffic: { used_bytes: 1048576, limit_bytes: 0, sample_count: 1 } }, { name: '不公开流量', status: 'offline' }] })
      if (p.startsWith('/api/monitor/public/health-timeline?')) return json({ machines: [{ key: 'node-1', name: '香港 A', cells: [{ ts: 100, state: 'gap' }, { ts: 200, state: 'online', known: true }] }] })
      return json([])
    })
    vi.stubGlobal('fetch', fetch)
    const user = userEvent.setup()
    render(<MemoryRouter><PublicHome /></MemoryRouter>)
    expect(await screen.findByText('1 / 2 公开节点在线')).toBeVisible()
    const net = await screen.findByRole('region', { name: '公开网络监控' })
    expect(within(net).getByRole('img', { name: /探针中断/ })).toBeVisible()
    expect(within(net).getByRole('img', { name: /无明显流量/ })).toBeVisible()
    expect(within(net).queryByText('不公开流量')).not.toBeInTheDocument()
    const publicCard = (await screen.findAllByRole('heading', { name: '香港 A' }))[0].closest('article')!
    expect(within(publicCard).getByText('周期流量')).toBeVisible()
    expect(within(publicCard).getByText('1.00 MB')).toBeVisible()
    await user.click(within(net).getByRole('button', { name: '近 30d' }))
    expect(fetch.mock.calls.some(([url]) => {
      if (!url.includes('health-timeline')) return false
      const q = new URL(url, 'http://localhost').searchParams
      return Number(q.get('to')) - Number(q.get('from')) === 2592000
    })).toBe(true)
  })

  it('从不把公开状态接口故障或缺采样当正常', async () => {
    const fetch = vi.fn(async () => json(null, 503))
    vi.stubGlobal('fetch', fetch)
    render(<MemoryRouter><PublicHome /></MemoryRouter>)
    expect(await screen.findByText('状态暂不可用')).toBeVisible()
    expect(screen.queryByText(/服务运行正常/)).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: '公开网络监控' })).not.toBeInTheDocument()
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(healthCellLabel({ ts: 0, state: 'bridge' })).toBe('该时段缺采样')
  })

  it('服务器卡片与网络监控互不影响，长时间轴不过度挤占窄屏', async () => {
    config.homepage_server_cards = true
    const fetch = vi.fn(async () => json({ servers: [{ name: '北美', status: 'online' }] }))
    vi.stubGlobal('fetch', fetch)
    render(<MemoryRouter><PublicHome /></MemoryRouter>)
    expect(await screen.findByText('北美')).toBeVisible()
    expect(screen.queryByRole('region', { name: '公开网络监控' })).not.toBeInTheDocument()
    expect(fetch).toHaveBeenCalledTimes(1)
    const cells = groupHealthCells(Array.from({ length: 1440 }, (_, i) =>
      ({ ts: i * 60, state: i === 9 ? 'gap' : i === 10 ? 'online' : 'bridge', ...(i === 10 ? { bytes: 99, known: true } : {}) })
    ))
    expect(cells).toHaveLength(48)
    expect(cells[0]).toMatchObject({ state: 'gap', bytes: 99, partial: true, hasMissing: true })
    expect(cells[1]).toMatchObject({ state: 'bridge', known: false })
  })

  it('机器卡使用公开资源数据，允许点开详情，不把缺采样或未公开流量显示成零', async () => {
    config.homepage_server_cards = true
    vi.stubGlobal('fetch', vi.fn(async () => json({ servers: [
      {
        name: '已公开机器', provider: '示例提供商', location: '东京', spec: '2 核 4 GB',
        status: 'online', last_seen: 1700000000, days_left: 6, cpu_trend: [0, 22, null, 40],
        metrics: { cpu_percent: 37, mem_used: 1073741824, mem_total: 4294967296, disk_used: 2147483648, disk_total: 8589934592, uptime: 7200, tcp_connections: 0, process_count: 25, platform: 'Linux' },
      },
      { name: '无采样机器', status: 'offline', metrics: null },
    ] })))
    const user = userEvent.setup()
    render(<MemoryRouter><PublicHome /></MemoryRouter>)
    const card = (await screen.findByRole('heading', { name: '已公开机器' })).closest('article')!
    expect(within(card).getByText(/示例提供商/)).toBeVisible()
    expect(within(card).getByRole('progressbar', { name: 'CPU' })).toHaveAttribute('aria-valuenow', '37')
    expect(within(card).getByRole('progressbar', { name: '内存' })).toHaveAttribute('aria-valuenow', '25')
    expect(within(card).getByText('剩余 6 天')).toBeVisible()
    const cpuChart = within(card).getByRole('img', { name: /CPU 使用率趋势/ })
    expect(cpuChart.querySelectorAll('[data-chart-segment]')).toHaveLength(1)
    expect(cpuChart.querySelectorAll('[data-chart-sample]')).toHaveLength(3)
    expect(cpuChart.closest('figure')).toHaveTextContent('CPU 使用率（%）')
    expect(cpuChart.closest('figure')).toHaveTextContent('距现在（分钟）')
    const monitorDetails = within(card).getByRole('button', { name: '监控详情' })
    expect(monitorDetails).toHaveAttribute('aria-expanded', 'false')
    expect(monitorDetails.querySelector('svg')).toBeInTheDocument()
    expect(card.querySelector('summary')).toBeNull()
    monitorDetails.focus()
    await user.keyboard('{Enter}')
    expect(monitorDetails).toHaveAttribute('aria-expanded', 'true')
    const details = within(await screen.findByRole('dialog', { name: '已公开机器 · 监控详情' }))
    expect(details.getByText('TCP 连接')).toBeVisible()
    expect(details.getByText('Linux')).toBeVisible()
    expect(details.queryByText('上行')).not.toBeInTheDocument()
    expect(within(card).queryByText('周期流量')).not.toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(monitorDetails).toHaveFocus()
    expect(monitorDetails).toHaveAttribute('aria-expanded', 'false')
    expect(within(card).queryByText('TCP 连接')).not.toBeInTheDocument()
    const empty = screen.getByRole('heading', { name: '无采样机器' }).closest('article')!
    expect(within(empty).getByText('暂无资源采样')).toBeVisible()
    expect(within(empty).getByText('该时段暂无 CPU 采样')).toBeVisible()
    expect(within(empty).queryByRole('progressbar')).not.toBeInTheDocument()
  })

  it('区分已到期、仍有效、不设到期及旧接口无法分辨的记录', async () => {
    config.homepage_server_cards = true
    vi.stubGlobal('fetch', vi.fn(async () => json({ servers: [
      { name: '已到期机器', days_left: 0, expired: true },
      { name: '当天仍有效机器', days_left: 1, expired: false },
      { name: '旧接口的零天机器', days_left: 0 },
      { name: '未设到期机器', days_left: null },
    ] })))
    render(<MemoryRouter><PublicHome /></MemoryRouter>)
    const card = async (name: string) => within((await screen.findByRole('heading', { name })).closest('article')!)
    expect((await card('已到期机器')).getByText('已到期')).toBeVisible()
    expect((await card('当天仍有效机器')).getByText('剩余 1 天')).toBeVisible()
    expect((await card('旧接口的零天机器')).queryByText(/已到期|剩余 0 天/)).not.toBeInTheDocument()
    expect((await card('未设到期机器')).queryByText(/已到期|剩余/)).not.toBeInTheDocument()
  })

  it('公开卡片开关已打开但没有符合条件的机器时明确提示', async () => {
    config.homepage_server_cards = true
    vi.stubGlobal('fetch', vi.fn(async () => json({ servers: [] })))
    render(<MemoryRouter><PublicHome /></MemoryRouter>)
    expect(await screen.findByText('暂无允许在访客首页显示的机器。')).toBeVisible()
  })

  it('服务器列表绑定真实版本、保留单机操作，并且子域名只经 DNS 抽屉提交', async () => {
    const fetch = vi.fn(async (p: string, _init?: RequestInit) => {
      if (p === '/api/admin/servers') return json([{ id: 9, name: '东京', host: '192.0.2.9', domain: 'old.example.invalid', enabled: true }, { id: 10, name: '香港', host: '192.0.2.10' }])
      if (p === '/api/admin/nodes/singbox') return json({ nodes: [{ server_id: 9, version: '1.12.4', checked_at: 10 }], min_supported: '1.12.0' })
      return json([])
    })
    vi.stubGlobal('fetch', fetch)
    const user = userEvent.setup()
    render(<ToastProvider><MemoryRouter initialEntries={['/admin/servers']}><AdminServers /></MemoryRouter></ToastProvider>)
    expect(await screen.findByText('1.12.4')).toBeVisible()
    await user.click(screen.getByRole('button', { name: '下移 东京' }))
    expect(fetch.mock.calls.some(([url, init]) => url.endsWith('/servers/reorder') && init?.body === '{"ids":[10,9]}')).toBe(true)
    const card = screen.getByRole('heading', { name: '东京' }).closest('article')!
    await user.click(within(card).getByRole('button', { name: '子域名' }))
    const editor = await screen.findByRole('dialog', { name: '配置子域名：东京' })
    const domain = within(editor).getByRole('textbox', { name: '主子域名' })
    await user.clear(domain)
    await user.type(domain, 'new.example.invalid')
    await user.click(within(editor).getByRole('button', { name: '仅保存域名' }))
    expect(fetch.mock.calls.some(([url, init]) => url.endsWith('/servers/9/dns') && init?.body === '{"domain":"new.example.invalid","domain_v6":"","sync_v4":false,"sync_v6":false}')).toBe(true)
  })

  it('只手动检测已启用服务器，区分 TCP 结果与 SSH，批量先确认', async () => {
    const fetch = vi.fn(async (p: string, _init?: RequestInit) => {
      if (p === '/api/admin/servers') return json([
        { id: 9, name: '已配置服务器', host: 'server.example.invalid', enabled: true },
        { id: 10, name: '停用服务器', host: 'disabled.example.invalid', enabled: false },
        { id: 11, name: '无 TCP 入站', host: 'quic.example.invalid', enabled: true },
      ])
      if (p === '/api/admin/servers/9/tcp-check') return json({ state: 'reachable', ms: 17, port: 443, checked_at: 100 })
      if (p === '/api/admin/servers/11/tcp-check') return json({ state: 'unavailable', reason: 'no_tcp_inbound', checked_at: 100 })
      return json([])
    })
    vi.stubGlobal('fetch', fetch)
    const user = userEvent.setup()
    render(<ToastProvider><MemoryRouter initialEntries={['/admin/servers']}><AdminServers /></MemoryRouter></ToastProvider>)
    expect(await screen.findByRole('button', { name: 'TCP 检测：停用服务器' })).toBeDisabled()
    const calls = () => fetch.mock.calls.filter(([p]) => p.endsWith('/tcp-check'))
    expect(calls()).toHaveLength(0)
    await user.click(screen.getByRole('button', { name: '全部 TCP 检测' }))
    const dialog = await screen.findByRole('dialog', { name: '检测已启用的服务器？' })
    expect(calls()).toHaveLength(0)
    await user.click(within(dialog).getByRole('button', { name: '开始检测' }))
    expect(await screen.findByText('TCP 可达 · 17 ms')).toBeVisible()
    expect(await screen.findByText('没有支持检测的已启用 TCP 入站')).toBeVisible()
    expect(calls().map(([p, r]) => [p, r?.method, r?.body])).toEqual([
      ['/api/admin/servers/9/tcp-check', 'POST', undefined],
      ['/api/admin/servers/11/tcp-check', 'POST', undefined],
    ])
  })

  it('管理端区分真实网络中断和机器负载矩阵；单机详情与资产抽屉可直达', async () => {
    const fetch = vi.fn(async (p: string) => {
      if (p === '/api/admin/servers') return json([{ id: 9, name: '东京机房', host: '192.0.2.9' }])
      if (p === '/api/admin/monitor/servers') return json([{ id: 9, name: '东京机房', status: 'online', metrics: { cpu_percent: 12, tcp_connections: 42 }, month_traffic: { total: 2097152, sample_count: 2 } }])
      if (p === '/api/admin/monitor/dashboard') return json({ online: 1, offline: 0, alerts_unread: 0, summary: { total_mem_total: 1048576 } })
      if (p.includes('/heatmap?')) return json({ servers: [{ id: 9, name: '东京机房' }], buckets: [50, 60], matrix: [[2,3]] })
      if (p.includes('/health-timeline?')) return json({ machines: [{ server_id: 9, name: '东京机房', cells: [{ ts: 100, state: 'gap' }] }] })
      if (p.includes('/9/traffic-status?')) {
        const q = new URLSearchParams(p.split('?')[1])
        const from = Number(q.get('from')), to = Number(q.get('to'))
        const first = Math.floor(from / 60) * 60
        return json({ server_id: 9, from, to, bucket_sec: 60, sample_count: 1, delta_samples: 1,
          rx_bytes: 1048576, tx_bytes: 0, peak_connections: 42,
          points: [{ ts: first, samples: 1, rx_bytes: 1048576, tx_bytes: 0, connections: 42, totals_valid: true }],
          gaps: [{ from: from + 60, to: from + 7200, seconds: 7140 }] })
      }
      return json([])
    })
    vi.stubGlobal('fetch', fetch)
    const user = userEvent.setup()
    render(<ToastProvider><MemoryRouter initialEntries={['/admin/monitor/9']}><Routes><Route path="/admin/monitor/:id" element={<AdminServers />} /></Routes></MemoryRouter></ToastProvider>)
    expect(await screen.findByRole('img', { name: /探针中断/ })).toBeVisible()
    expect(await screen.findByRole('img', { name: '严重负载' })).toBeVisible()
    expect(await screen.findByText(/最近采样 TCP 连接数：42/)).toBeVisible()
    expect(screen.getByText(/期间整机流量：1.00 MB/)).toBeVisible()
    await user.click(screen.getByText('查看分段记录与中断时间'))
    expect(screen.getByText(/^探针中断：/)).toBeVisible()
    expect(screen.getAllByText(/流量未知/).length).toBeGreaterThan(0)
    await user.click(screen.getByRole('button', { name: '近 30d' }))
    await screen.findByText(/最近采样 TCP 连接数：42/)
    const calls = fetch.mock.calls.filter(([p]) => p.includes('/9/traffic-status?'))
    const q = new URLSearchParams(calls.at(-1)?.[0].split('?')[1])
    expect(Number(q.get('to')) - Number(q.get('from'))).toBe(30 * 86400)
    expect(await screen.findByText(/本周期流量：2.00 MB/)).toBeVisible()
    await user.click(await screen.findByRole('button', { name: '编辑资产' }))
    expect(await screen.findByRole('dialog', { name: '编辑资产：东京机房' })).toBeVisible()
    expect(screen.getByRole('switch', { name: '公开流量' })).toBeChecked()
  })
})
