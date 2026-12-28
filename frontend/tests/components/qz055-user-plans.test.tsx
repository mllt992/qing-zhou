import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { ToastProvider } from '@/contexts/ToastContext'
import { AdminUsers } from '@/pages/admin/AdminUsers'
vi.setConfig({ testTimeout: 20000 })

const buck = { id: 17, kind: 'plan', status: 'active', package_id: 3, name: '测试月付', queue_key: 'renew-demo', used: 3, traffic_limit: 1000, expiry_at: 1798610000, line_end_at: 1801610000, next_reset_at: 1796610000, periodic: true, period_quota: 500 }
const users = [
  { id: 1, username: 'Alice', role: 'user', status: 'active', points: 7 },
  { id: 2, username: 'Bob', role: 'user', status: 'active', points: 9 },
]
const json = (data: unknown, status = 200) => new Response(JSON.stringify({ code: 0, data, msg: '套餐接口拒绝访问' }), { status })
function setup(planRead: (id: number) => Promise<Response> = async () => json([buck]), change = false) {
  const writes: Array<{ method: string; path: string; body?: any }> = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    const path = new URL(String(url), 'http://localhost').pathname
    const method = init?.method ?? 'GET'
    if (method !== 'GET') {
      writes.push({ method, path, body: init.body ? JSON.parse(String(init.body)) : undefined })
      if (change && path.endsWith('/change')) return json({
        name: '套餐商品', limit: 200 * 1024 ** 3, used: 40 * 1024 ** 3, remaining: 160 * 1024 ** 3,
        expiry_at: 1801610000, revision: 'preview-version', applied: !!writes.at(-1)?.body?.revision,
      })
      return json({})
    }
    if (path === '/api/admin/users') return json(users)
    if (path === '/api/admin/packages') return json([
      { id: 3, name: '套餐商品', type: 'plan', enabled: true, duration_days: 90, options: [{ days: 120 }] },
      { id: 4, name: '通用流量', type: 'traffic' },
    ])
    const match = /^\/api\/admin\/users\/(\d+)\/plans$/.exec(path)
    if (match) return planRead(Number(match[1]))
    return json([])
  }))
  render(<ToastProvider><MemoryRouter><AdminUsers /></MemoryRouter></ToastProvider>)
  const ui = userEvent.setup()
  const open = async (name: string) => {
    const row = await screen.findByRole('row', { name: new RegExp(name) })
    await ui.click(within(row).getByRole('button', { name: '套餐', exact: true }))
    return screen.findByRole('dialog', { name: `套餐管理：${name}` })
  }
  return { ui, open, writes }
}
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear() })

describe('AdminUsers plan management targets the selected account only', () => {
  it('shows the reset and expiry separately, changes quota using bytes, and requires explicit cancellation or confirmation for revoke', async () => {
    const { ui, open, writes } = setup()
    const drawer = await open('Alice')
    expect(await within(drawer).findByText('下次重置')).toBeVisible()
    expect(within(drawer).getByText('续期线最终到期')).toBeVisible()
    await ui.click(within(drawer).getByRole('button', { name: '调整额度', exact: true }))
    await ui.type(within(drawer).getByRole('spinbutton', { name: /变动额度/ }), '0.5')
    await ui.click(within(drawer).getByRole('button', { name: '确认保存' }))
    await waitFor(() => expect(writes[0]).toEqual({ method: 'POST', path: '/api/admin/users/1/plans/17/traffic', body: { delta_bytes: 512 * 1024 ** 2 } }))
    await ui.click(await within(drawer).findByRole('button', { name: '撤销', exact: true }))
    const confirm = within(drawer).getByRole('region', { name: '确认套餐操作' })
    expect(within(confirm).getByText(/不退还积分/)).toBeVisible()
    await ui.click(within(confirm).getByRole('button', { name: '取消' }))
    expect(writes).toHaveLength(1)
    await ui.click(within(drawer).getByRole('button', { name: '撤销', exact: true }))
    await ui.click(within(drawer).getByRole('button', { name: '确认撤销' }))
    await waitFor(() => expect(writes[1]).toMatchObject({ method: 'DELETE', path: '/api/admin/users/1/plans/17' }))
  })

  it('defaults to active plans, prioritizes them even when grouped, and shows actual usage without fake zero-quota percentages', async () => {
    const active = {...buck, name: '同名续期套餐', used: 250 }
    const expired = {...active, id: 18, status: 'expired', used: 1500 }
    const secondActive = {...active, id: 19, package_id: 4, name: '另一份在用套餐', traffic_limit: 0, used: 0 }
    const queued = {...active, id: 20, status: 'queued', used: 0, activate_by: 1801610000 }
    const {ui, open, writes} = setup(async () => json([expired, queued, active, secondActive]))
    const drawer = await open('Alice')
    const panel = within(drawer)
    const filter = panel.getByRole('group', {name: '已有套餐状态'})
    expect(within(filter).getByRole('button', {name:'生效中'})).toHaveAttribute('aria-pressed','true')
    const meter = await panel.findByRole('progressbar', {name: '同名续期套餐已用流量'})
    expect(meter).toHaveAttribute('aria-valuenow', '25')
    expect(meter.firstElementChild).toHaveStyle({width: '25%'})
    expect(panel.getByText('已用 25%')).toBeVisible()
    expect(panel.getByText('无流量额度')).toBeVisible()
    expect(panel.queryByText('已到期')).not.toBeInTheDocument()
    expect(panel.queryByText('预计最晚生效')).not.toBeInTheDocument()

    await ui.click(within(filter).getByRole('button', {name:'全部套餐'}))
    expect(panel.getAllByText('同名续期套餐')).toHaveLength(3)
    await ui.click(panel.getByRole('button', {name: '聚合同套餐'}))
    expect(panel.getAllByRole('region').map(section => section.getAttribute('aria-label'))).toEqual([
      '同名续期套餐 · 生效中',
      '另一份在用套餐 · 生效中',
      '同名续期套餐 · 排队中',
      '同名续期套餐 · 已结束',
    ])
    await ui.click(within(filter).getByRole('button', {name:'已结束'}))
    expect(panel.getByText('已到期')).toBeVisible()
    const historical = panel.getByRole('progressbar', {name: '同名续期套餐已用流量'})
    expect(historical).toHaveAttribute('aria-valuenow', '100')
    expect(panel.getByText('已用 150%')).toBeVisible()
    expect(panel.queryByText('另一份在用套餐')).not.toBeInTheDocument()
    await ui.click(panel.getByRole('button', { name: '关闭抽屉' }))
    const bobDrawer = await open('Bob')
    expect(within(within(bobDrawer).getByRole('group', {name: '已有套餐状态'})).getByRole('button', {name:'生效中'})).toHaveAttribute('aria-pressed','true')
    expect(writes).toHaveLength(0)
  })

  it('aligns the history controls and preserves both grant flows with explicit duration units', async () => {
    const {ui, open, writes} = setup()
    const panel = within(await open('Alice'))
    const filter = await panel.findByRole('group', {name: '已有套餐状态'})
    const aggregate = panel.getByRole('button', {name: '聚合同套餐'})
    const tools = panel.getByRole('group', {name: '套餐筛选和分组'})
    expect(tools).toContainElement(filter)
    expect(tools).toContainElement(aggregate)
    expect(within(filter).getByRole('button', {name:'生效中'})).toHaveClass('h-9')
    expect(aggregate).toHaveClass('h-9')
    const product = panel.getByRole('combobox', {name: '发放的商品套餐'})
    const submit = panel.getByRole('button', {name: '确认发放'})
    expect(submit).toBeDisabled()
    expect(panel.getByText('有效期（天）')).toBeVisible()
    const days = panel.getByRole('spinbutton', {name: '发放天数'})
    expect(days).toHaveValue(30)
    await ui.selectOptions(product, '3')
    expect(days).toHaveValue(90)
    await ui.click(panel.getByRole('button', {name: '120 天'}))
    expect(days).toHaveValue(120)
    await ui.click(submit)
    await waitFor(() => expect(writes[0]).toEqual({
      method: 'POST', path: '/api/admin/users/1/assign-plan', body: {package_id: 3, duration_days: 120},
    }))
    await waitFor(() => expect(product).toBeEnabled())
    await ui.selectOptions(product, '4')
    expect(panel.queryByRole('spinbutton', {name: '发放天数'})).not.toBeInTheDocument()
    expect(panel.getByText('流量包补入共享池，不单独设置天数。')).toBeVisible()
    await ui.click(panel.getByRole('button', {name: '确认发放'}))
    await waitFor(() => expect(writes[1]).toEqual({
      method: 'POST', path: '/api/admin/users/1/assign-plan', body: {package_id: 4, duration_days: 0},
    }))
  })

  it('ignores a delayed previous account response, distinguishes permission failure and retries', async () => {
    let finishAlice: (value: Response) => void = () => {}
    let timesBob = 0
    const { ui, open } = setup(async (id) => {
      if (id === 1) return new Promise<Response>((resolve) => { finishAlice = resolve })
      if (++timesBob === 1) return json(null, 403)
      return json([{ ...buck, id: 42, name: 'Bob 专属套餐' }])
    })
    const drawer = await open('Alice')
    expect(within(drawer).getByText('正在读取该用户套餐…')).toBeVisible()
    await ui.click(within(drawer).getByRole('button', { name: '关闭抽屉' }))
    const bobDrawer = await open('Bob')
    finishAlice(json([{ ...buck, name: 'Alice 专属套餐' }]))
    expect(await within(bobDrawer).findByText('套餐接口拒绝访问')).toBeVisible()
    expect(within(bobDrawer).queryByText('Alice 专属套餐')).not.toBeInTheDocument()
    await ui.click(within(bobDrawer).getByRole('button', { name: '重试' }))
    expect(await within(bobDrawer).findByText('Bob 专属套餐')).toBeVisible()
    expect(within(bobDrawer).queryByText('Alice 专属套餐')).not.toBeInTheDocument()
  })
  it('lets an admin explicitly reset an eligible grant but never offers the operation on a paid monthly plan', async () => {
    const manual = {...buck,id:23,package_id:0,name:'管理员额度',periodic:false,manual_editable:true,queue_key:''}
    const {ui,open,writes}=setup(async()=>json([buck,manual]))
    const drawer=await open('Alice')
    expect(await within(drawer).findAllByRole('button',{name:'清零本份用量'})).toHaveLength(1)
    await ui.click(within(drawer).getByRole('button',{name:'清零本份用量'}))
    expect(writes).toHaveLength(0)
    await ui.click(within(drawer).getByRole('button',{name:'确认清零'}))
    await waitFor(()=>expect(writes[0]).toMatchObject({
      method:'POST',path:'/api/admin/users/1/plans/23/entitlement',
      body:{reset_used:true,expected_used:3,expected_expiry:manual.expiry_at,operation_id:expect.stringMatching(/^[a-f0-9]{32}$/)},
    }))
  })

})

it('变更预览不发放新套餐，确认时带上原套餐、目标档位和版本', async () => {
  const {ui,open,writes}=setup(async()=>json([{...buck,package_id:2,order_id:12,duration_days:30}]),true)
  const drawer=within(await open('Alice'))
  await ui.click(await drawer.findByRole('button',{name:'变更套餐'}))
  const change=within(drawer.getByRole('region',{name:'变更套餐'}))
  const target=change.getByRole('combobox',{name:'目标套餐'})
  expect(within(target).queryByText('通用流量')).toBeNull()
  await ui.selectOptions(target,'3')
  expect(change.queryByRole('button',{name:'确认变更'})).toBeNull()
  await ui.click(change.getByRole('button',{name:'预览变更'}))
  expect(await change.findByText(/160/)).toBeVisible()
  const path='/api/admin/users/1/plans/17/change'
  const body={from_package_id:2,package_id:3,duration_days:120}
  expect(writes).toEqual([{method:'POST',path,body}])
  await ui.click(change.getByRole('button',{name:'确认变更'}))
  await waitFor(()=>expect(writes[1]).toEqual({method:'POST',path,body:{...body,revision:'preview-version'}}))
  expect(writes).toHaveLength(2)
})
