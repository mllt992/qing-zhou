import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { ToastProvider } from '@/contexts/ToastContext'
import { UserSub } from '@/pages/user/UserSub'

const m = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), copy: vi.fn(), qr: vi.fn() }))
vi.mock('@/api', () => ({ apiGet: m.get, apiPost: m.post, apiPut: m.put }))
vi.mock('@/utils/clipboard', () => ({ copyText: m.copy }))
vi.mock('qrcode', () => ({ default: { toDataURL: m.qr } }))

const base = 'https://fixture.invalid/sub/not-live-fixture'
const clash = base + '?profile=proxy-all&format=clash'
const base64 = base + '?format=base64'
function open(historyCount = 0, extended = false, plan = {}, credsResetEnabled = true) {
  m.qr.mockResolvedValue('data:image/png;base64,fixture-only')
  m.copy.mockResolvedValue(true)
  m.get.mockImplementation(async (path: string) => {
    if (path === '/api/user/subscription') return {
      url: base, formats: { default: base, base64 }, creds_reset_enabled: credsResetEnabled,
      profiles: {
        cn_direct: { url: base + '?profile=cn-direct', formats: { base64 } },
        proxy_all: { url: base + '?profile=proxy-all', formats: { clash, base64 } },
      },
    }
    if (path === '/api/user/plans') return [
      { id: 1, name: '当前套餐', status: 'active', used: 10, traffic_limit: 50, ...plan },
      ...Array.from({length:historyCount},(_, i) => ({
        id:i+2, name:`历史计划 ${i+1}`, status:'expired', expiry_at:2_000_000_000-i, used:i, traffic_limit:100,
      })),
    ]
    if (path === '/api/user/proxy-account') return { username: 'common-fixture', password: 'common-synthetic-only', uuid: 'test-id' }
    if (extended && path === '/api/user/nodes') return Array.from({length: 22}, (_, i) => ({
      key: 'node-'+i, name: '测试节点 '+(i+1), protocol: i === 21 ? 'VLESS' : 'Hysteria2', plans: [{id: 1, name: '当前套餐'}],
      topo: { hops: [{kind: 'relay', name: '独立中转机', location: i === 20 ? '新加坡' : '洛杉矶'}] },
    }))
    if (path === '/api/user/proxies') return [{
      tag: '测试线路', bucket_id: 20, host: 'proxy.fixture.invalid', port: 8443, tls: extended,
      ...(extended ? {sni: 'tls.fixture.invalid', cert_names: ['tls.fixture.invalid', 'alt.fixture.invalid'], sha256: 'AB'.repeat(32), self_signed: true} : {}),
      username: 'common-fixture', password: 'common-synthetic-only', account: true,
      plan: {name:'测试套餐', bucket_id:20, username:'plan-fixture', password:'plan-synthetic-only'},
    }]
    if (path.startsWith('/api/user/subscription/content')) return { filename: 'fixture.yml', content: 'test config', format: 'clash' }
    return []
  })
  render(<MemoryRouter><ToastProvider><UserSub/></ToastProvider></MemoryRouter>)
}

afterEach(() => { cleanup(); vi.resetAllMocks() })

it('同一选择驱动订阅地址、复制和二维码；节点列表格式不冒充分流', async () => {
  open()
  const region = within(await screen.findByRole('region', {name:'订阅链接与客户端配置'}))
  expect(region.getByLabelText('当前订阅地址')).toHaveValue(base)
  const sections = screen.getAllByText(/订阅地址与配置|我的套餐/)
  expect(sections[0]).toHaveTextContent('订阅地址与配置')
  fireEvent.click(region.getByRole('button',{name:'全局代理'}))
  fireEvent.change(region.getByLabelText('客户端格式'), { target: { value: 'clash' } })
  expect(region.getByLabelText('当前订阅地址')).toHaveValue(clash)
  await waitFor(() => expect(m.qr).toHaveBeenLastCalledWith(clash, expect.anything()))
  fireEvent.click(region.getByRole('button',{name:'复制地址'}))
  await waitFor(() => expect(m.copy).toHaveBeenLastCalledWith(clash))
  fireEvent.click(region.getByRole('button',{name:'放大二维码'}))
  const qrDialog = within(await screen.findByRole('dialog',{name:'订阅二维码'}))
  expect(qrDialog.getByRole('img',{name:'订阅二维码'})).toBeVisible()
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  fireEvent.change(region.getByLabelText('客户端格式'), { target: { value:'base64' } })
  expect(region.getByLabelText('当前订阅地址')).toHaveValue(base64)
  expect(region.getByText(/仅包含节点/)).toBeVisible()
  expect(region.getByRole('button',{name:'全局代理'})).toHaveAttribute('aria-pressed','true')
})

it('完整配置保留预览和下载，套餐用户名和密码分别复制且默认遮挡', async () => {
  open()
  const full = await screen.findByRole('button',{name:'完整配置（预览、复制或下载）'})
  expect(full).toHaveAttribute('aria-expanded','false')
  fireEvent.click(full)
  fireEvent.click(screen.getByRole('button',{name:'预览 mihomo 配置'}))
  const drawer = within(await screen.findByRole('dialog', {name:'fixture.yml'}))
  expect(drawer.getByRole('button',{name:'下载文件'})).toBeEnabled()
  expect(drawer.getByText('test config')).toBeVisible()
  fireEvent.click(drawer.getByRole('button',{name:'关闭抽屉'}))
  const detail = screen.getByRole('button',{name:'展开 测试线路 的连接详情'})
  expect(detail).toHaveAttribute('aria-expanded','false')
  expect(detail.querySelector('svg')).toBeInTheDocument()
  expect(document.querySelector('details, summary')).toBeNull()
  expect(screen.queryByRole('button',{name:'复制服务器地址 · 测试线路'})).not.toBeInTheDocument()
  expect(screen.queryByText('plan-fixture')).not.toBeInTheDocument()
  fireEvent.click(detail)
  expect(detail).toHaveAttribute('aria-expanded','true')
  expect(detail).toHaveAccessibleName('收起 测试线路 的连接详情')
  expect(screen.getByRole('button',{name:'复制服务器地址 · 测试线路'})).toBeVisible()
  expect(screen.getByText('plan-fixture')).toBeVisible()
  expect(screen.queryByText('plan-synthetic-only')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button',{name:'复制套餐代理账号 测试线路'}))
  await waitFor(() => expect(m.copy).toHaveBeenLastCalledWith('plan-fixture'))
  fireEvent.click(screen.getByRole('button',{name:'复制套餐代理密码 测试线路'}))
  await waitFor(() => expect(m.copy).toHaveBeenLastCalledWith('plan-synthetic-only'))
  expect(screen.queryByText('common-synthetic-only')).not.toBeInTheDocument()
  fireEvent.click(detail)
  expect(detail).toHaveAttribute('aria-expanded','false')
  expect(screen.queryByRole('button',{name:'复制服务器地址 · 测试线路'})).not.toBeInTheDocument()
  expect(screen.queryByText('plan-fixture')).not.toBeInTheDocument()
})

it('历史套餐在独立抽屉分页，不把过长历史列表挂到正在使用的套餐下', async () => {
  open(25)
  expect(await screen.findByText('当前套餐')).toBeVisible()
  expect(screen.queryByText('历史计划 1')).not.toBeInTheDocument()
  const trigger = screen.getByRole('button', {name:'历史套餐（25）'})
  fireEvent.click(trigger)
  const drawer = within(await screen.findByRole('dialog',{name:'历史套餐'}))
  expect(drawer.getAllByRole('listitem')).toHaveLength(20)
  expect(drawer.getByText('历史计划 1')).toBeVisible()
  expect(drawer.queryByText('历史计划 25')).not.toBeInTheDocument()
  fireEvent.click(drawer.getByRole('button',{name:'下一页'}))
  expect(drawer.getAllByRole('listitem')).toHaveLength(5)
  expect(drawer.getByText('历史计划 25')).toBeVisible()
  fireEvent.click(drawer.getByRole('button',{name:'关闭抽屉'}))
  await waitFor(() => expect(trigger).toHaveFocus())
  expect(screen.queryByText('历史计划 25')).not.toBeInTheDocument()
})

it('重置订阅地址和节点凭据前后都有可展开的问号说明', async () => {
  open()
  const subHelp = await screen.findByRole('button', { name: '重置订阅地址说明' })
  expect(subHelp).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByRole('note')).not.toBeInTheDocument()
  fireEvent.click(subHelp)
  expect(subHelp).toHaveAttribute('aria-expanded', 'true')
  const note = screen.getByRole('note')
  expect(note).toHaveTextContent('只作废当前账号已有的订阅链接')
  expect(note).toHaveTextContent('已下载到客户端的节点配置和节点凭据仍然有效')
  expect(note).toHaveTextContent('再操作「重置节点凭据」')
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(subHelp).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByRole('note')).not.toBeInTheDocument()

  const credsHelp = screen.getByRole('button', { name: '重置节点凭据说明' })
  fireEvent.click(credsHelp)
  expect(screen.getByRole('note')).toHaveTextContent('30 天内只能重置一次')
})

it('未开启自助重置节点凭据时，问号说明引导联系管理员', async () => {
  open(0, false, {}, false)
  expect(await screen.findByRole('button', { name: '重置订阅地址说明' })).toBeVisible()
  expect(screen.queryByRole('button', { name: '重置节点凭据' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '重置节点凭据说明' })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '重置订阅地址说明' }))
  const note = screen.getByRole('note')
  expect(note).toHaveTextContent('节点凭据仍然有效')
  expect(note).toHaveTextContent('未开启用户自助「重置节点凭据」')
  expect(note).toHaveTextContent('请联系管理员处理')
})

it('TLS details can be copied individually and proxy edit needs an explicit expiry selection', async () => {
  open(0, true)
  expect(await screen.findByText('证书需核对')).toBeVisible()
  expect(screen.queryByRole('button', {name: '复制服务器地址 · 测试线路'})).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', {name: '展开 测试线路 的连接详情'}))
  const copyHost = screen.getByRole('button', {name: '复制服务器地址 · 测试线路'})
  fireEvent.click(copyHost)
  await waitFor(() => expect(m.copy).toHaveBeenLastCalledWith('proxy.fixture.invalid'))
  fireEvent.click(screen.getByRole('button', {name: '复制端口 · 测试线路'}))
  await waitFor(() => expect(m.copy).toHaveBeenLastCalledWith('8443'))
  fireEvent.click(screen.getByRole('button', {name: '复制证书 SHA-256 指纹 · 测试线路'}))
  await waitFor(() => expect(m.copy).toHaveBeenLastCalledWith('AB'.repeat(32)))
  expect(screen.getByText('tls.fixture.invalid、alt.fixture.invalid')).toBeVisible()
  expect(screen.getByText(/使用自签证书/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', {name: '编辑通用代理账号'}))
  const dialog = within(await screen.findByRole('dialog'))
  const password = dialog.getByLabelText('新代理密码')
  expect(password).toHaveAttribute('type', 'password')
  fireEvent.click(dialog.getByRole('button', {name: '生成密码'}))
  expect(password).toHaveAttribute('type', 'text')
  expect((password as HTMLInputElement).value).toMatch(/^[A-Za-z0-9_-]{32}$/)
  fireEvent.click(dialog.getByRole('button', {name: '隐藏新密码'}))
  expect(password).toHaveAttribute('type', 'password')
  fireEvent.change(dialog.getByLabelText('有效期'), {target: {value: 'expiry'}})
  expect(dialog.getByLabelText('到期时间')).toBeRequired()
  fireEvent.click(dialog.getByRole('button', {name: '确认保存'}))
  expect(m.put).not.toHaveBeenCalled()
  fireEvent.change(dialog.getByLabelText('有效期'), {target: {value: 'permanent'}})
  fireEvent.click(dialog.getByRole('button', {name: '确认保存'}))
  await waitFor(() => expect(m.put).toHaveBeenLastCalledWith('/api/user/proxy-account',
    expect.objectContaining({username: 'common-fixture', expires_at: 0})))
})

it('paginates within a plan and intersects protocol with machine or location search', async () => {
  open(0, true)
  const group = within(await screen.findByRole('region', {name:'当前套餐节点'}))
  expect(group.getByText('测试节点 20')).toBeVisible()
  expect(group.queryByText('测试节点 21')).not.toBeInTheDocument()
  fireEvent.click(group.getByRole('button', {name:'下一页'}))
  expect(group.getByText('测试节点 21')).toBeVisible()
  expect(group.getByText('测试节点 22')).toBeVisible()
  fireEvent.change(screen.getByLabelText('节点协议'), {target:{value:'Hysteria2'}})
  fireEvent.change(screen.getByLabelText('查找节点'), {target:{value:'新加坡'}})
  expect(group.getByText('测试节点 21')).toBeVisible()
  expect(group.queryByText('测试节点 22')).not.toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('查找节点'), {target:{value:'独立中转机'}})
  expect(group.getByText('测试节点 1')).toBeVisible()
  expect(group.queryByText('测试节点 22')).not.toBeInTheDocument()
})

it('专属地址、二维码、配置预览保持同一套餐，用户只能收紧两个方向的限速', async () => {
  const url = 'https://fixture.invalid/sub/only-this-line'
  m.put.mockResolvedValue({ id: 1 })
  open(0, false, { package_id: 17, kind: 'plan', plan_url: url,
    admin_rate: { upload_mbps: 0, download_mbps: 80 },
    personal_rate: { upload_mbps: 0, download_mbps: 0 },
    effective_rate: { upload_mbps: 0, download_mbps: 80 } })
  fireEvent.change(await screen.findByLabelText('订阅范围'), { target: { value: '17' } })
  fireEvent.click(screen.getByRole('button', { name: '全局代理' }))
  fireEvent.change(screen.getByLabelText('客户端格式'), { target: { value: 'clash' } })
  const scoped = url + '?profile=proxy-all&format=clash'
  expect(screen.getByLabelText('当前订阅地址')).toHaveValue(scoped)
  await waitFor(() => expect(m.qr).toHaveBeenLastCalledWith(scoped, expect.anything()))
  fireEvent.click(screen.getByRole('button', {name:'完整配置（预览、复制或下载）'}))
  fireEvent.click(screen.getByRole('button', {name:'预览 mihomo 配置'}))
  await screen.findByRole('dialog', { name:'fixture.yml' })
  expect(m.get.mock.calls.some(([s]) => s.includes('package_id=17') && s.includes('profile=proxy-all'))).toBe(true)
  fireEvent.keyDown(document.activeElement!, {key:'Escape'})
  fireEvent.click(await screen.findByRole('button', { name:/限速设置/ }))
  const down = screen.getByLabelText('下载限速（Mbps）')
  expect(down).toHaveValue(0)
  fireEvent.change(down, {target: {value:'81'}})
  fireEvent.click(screen.getByRole('button', { name:'保存限速' }))
  expect(m.put).not.toHaveBeenCalled()
  fireEvent.change(down, {target: {value:'25'}})
  fireEvent.click(screen.getByRole('button', { name:'保存限速' }))
  await waitFor(() => expect(m.put).toHaveBeenCalledWith('/api/user/plans/1/bandwidth', {upload_mbps:0,download_mbps:25}))
})
