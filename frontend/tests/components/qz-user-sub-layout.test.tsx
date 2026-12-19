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
function open(historyCount = 0) {
  m.qr.mockResolvedValue('data:image/png;base64,fixture-only')
  m.copy.mockResolvedValue(true)
  m.get.mockImplementation(async (path: string) => {
    if (path === '/api/user/subscription') return {
      url: base, formats: { default: base, base64 }, creds_reset_enabled: true,
      profiles: {
        cn_direct: { url: base + '?profile=cn-direct', formats: { base64 } },
        proxy_all: { url: base + '?profile=proxy-all', formats: { clash, base64 } },
      },
    }
    if (path === '/api/user/plans') return [
      { id: 1, name: '当前套餐', status: 'active', used: 10, traffic_limit: 50 },
      ...Array.from({length:historyCount},(_, i) => ({
        id:i+2, name:`历史计划 ${i+1}`, status:'expired', expiry_at:2_000_000_000-i, used:i, traffic_limit:100,
      })),
    ]
    if (path === '/api/user/proxy-account') return { username: 'common-fixture', password: 'common-synthetic-only', uuid: 'test-id' }
    if (path === '/api/user/proxies') return [{
      tag: '测试线路', bucket_id: 20, host: 'proxy.fixture.invalid', port: 8443, tls: false,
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
  const detail = screen.getByRole('button',{name:'套餐代理账号详情'})
  expect(detail).toHaveAttribute('aria-expanded','false')
  expect(detail.querySelector('svg')).toBeInTheDocument()
  expect(document.querySelector('details, summary')).toBeNull()
  fireEvent.click(detail)
  expect(detail).toHaveAttribute('aria-expanded','true')
  expect(screen.getByText('账号：plan-fixture')).toBeVisible()
  expect(screen.queryByText('plan-synthetic-only')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button',{name:'复制套餐代理账号 测试线路'}))
  await waitFor(() => expect(m.copy).toHaveBeenLastCalledWith('plan-fixture'))
  fireEvent.click(screen.getByRole('button',{name:'复制套餐代理密码 测试线路'}))
  await waitFor(() => expect(m.copy).toHaveBeenLastCalledWith('plan-synthetic-only'))
  expect(screen.queryByText('common-synthetic-only')).not.toBeInTheDocument()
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
