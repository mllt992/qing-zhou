import { afterEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { ToastProvider } from '@/contexts/ToastContext'
import { AdminOrders } from '@/pages/admin/AdminOrders'
import { AdminPackages } from '@/pages/admin/AdminPackages'
import { AdminUsers } from '@/pages/admin/AdminUsers'

const json = (data: unknown, status = 200, msg = '') => new Response(JSON.stringify({ code: status === 200 ? 0 : status, data, msg }), { status })
const now = Math.floor(Date.now() / 1000)
const order = { id: 18, username: '访客', name: '续费套餐', type: 'plan', status: 'refunded', created_at: now, price_points: 32, refunded_points: 8, refund_ratio: 0.25 }

afterEach(() => { vi.unstubAllGlobals(); localStorage.clear() })
it('uses the exact cross-page filter snapshot for selection; ordinary selection actions never delete an order', async () => {
  const queries: URLSearchParams[] = []
  const mutations: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (raw: string, init?: RequestInit) => {
    const url = new URL(raw, 'http://localhost')
    if (init?.method && init.method !== 'GET') mutations.push(url.pathname)
    if (url.searchParams.has('selection')) {
      queries.push(url.searchParams)
      return json({ ids: Array.from({ length:18 }, (_,i) => i+1) })
    }
    return json({ orders:[order], total:18, groups:[] })
  }))
  render(<ToastProvider><AdminOrders /></ToastProvider>)
  fireEvent.change(screen.getByRole('textbox',{name:'搜索订单'}), {target:{value:' 续费 '}})
  fireEvent.click(screen.getByRole('button',{name:'已退款'}))
  await screen.findByRole('cell',{name:'8 积分（25%）'})
  expect(screen.getByText('订阅计划',{selector:'td'})).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button',{name:'全选筛选结果 18 单'}))
  await screen.findByRole('button',{name:'批量删除 (18)'})
  expect(Object.fromEntries(queries[0])).toMatchObject({selection:'ids',q:'续费',status:'refunded'})
  expect(queries[0].has('page')).toBe(false)
  expect(mutations).toEqual([])
  fireEvent.click(screen.getByRole('button',{name:'清空选择'}))
  expect(screen.queryByRole('button',{name:'批量删除 (18)'})).not.toBeInTheDocument()
  const table = within(screen.getByRole('table'))
  fireEvent.click(table.getByRole('button',{name:'详情 / 退款'}))
  const details = within(await screen.findByRole('dialog',{name:'订单详情：#18'}))
  expect(details.getByText('8 积分（25%）')).toBeInTheDocument()
  expect(details.queryByRole('button',{name:'直接退款'})).not.toBeInTheDocument()
})

it('renders only the mobile controls at narrow viewports', async () => {
  vi.stubGlobal('matchMedia', vi.fn(() => ({matches:true,addEventListener:vi.fn(),removeEventListener:vi.fn()})))
  vi.stubGlobal('fetch', vi.fn(async () => json({orders:[order],total:1,groups:[]})))
  render(<ToastProvider><AdminOrders /></ToastProvider>)
  expect(await screen.findByText('订阅计划',{selector:'dd'})).toBeInTheDocument()
  expect(screen.getByText('8 积分（25%）',{selector:'dd'})).toBeInTheDocument()
  expect(screen.queryByRole('table')).not.toBeInTheDocument()
  expect(screen.getAllByRole('button',{name:'详情 / 退款'})).toHaveLength(1)
})

it('expands visible groups independently and ignores a pending all-selection after changing filters', async () => {
  const ui = userEvent.setup()
  let resolveOld!: (value:Response) => void
  vi.stubGlobal('fetch', vi.fn(async (raw: string) => {
    const url = new URL(raw,'http://localhost'), group = url.searchParams.get('group')
    if (url.searchParams.has('selection')) return new Promise<Response>(resolve => { resolveOld = resolve })
    if (group) return json({ orders:[{...order,id:group === '甲' ? 18 : 19,name:group}],total:1 })
    if (url.searchParams.has('group_by')) return json({ orders:[],total:2,groups:[{key:'甲',count:1,points:32},{key:'乙',count:1,points:32}] })
    return json({orders:[order],total:18})
  }))
  render(<ToastProvider><AdminOrders /></ToastProvider>)
  await ui.click(await screen.findByRole('tab',{name:'按套餐分组'}))
  await ui.click(await screen.findByRole('button',{name:'展开本页分组'}))
  await waitFor(() => expect(screen.getAllByRole('table')).toHaveLength(2))
  await ui.click(screen.getByRole('button',{name:'收起 甲'}))
  expect(screen.getByRole('button',{name:'展开 甲'})).toHaveAttribute('aria-expanded','false')
  expect(screen.getByRole('button',{name:'收起 乙'})).toHaveAttribute('aria-expanded','true')
  await ui.click(screen.getByRole('button',{name:'全选筛选结果订单'}))
  await waitFor(() => expect(resolveOld).toBeTypeOf('function'))
  fireEvent.change(screen.getByRole('textbox',{name:'搜索订单'}),{target:{value:'新筛选'}})
  resolveOld(json({ids:[18,19]}))
  await screen.findByRole('button',{name:'全选筛选结果订单'})
  expect(screen.queryByRole('button',{name:'批量删除 (2)'})).not.toBeInTheDocument()
})

it('counts actual holders before allowing retire; provides duration shortcuts without changing product type', async () => {
  const ui = userEvent.setup()
  const mutations: string[] = []
  let resolvePreview!: (value:Response) => void
  vi.stubGlobal('fetch', vi.fn(async (raw: string, init?:RequestInit) => {
    const url = new URL(raw,'http://localhost')
    if (url.pathname.endsWith('/retire-preview')) return new Promise<Response>(resolve => { resolvePreview = resolve })
    if (init?.method && init.method !== 'GET') { mutations.push(url.pathname); return json({}) }
    if (url.pathname === '/api/admin/packages') return json([{id:3,name:'月租套餐',type:'plan',duration_days:30,options:[{days:30,price_points:5,traffic_bytes:1}],subscribers:12,enabled:true}])
    return json([])
  }))
  render(<ToastProvider><AdminPackages /></ToastProvider>)
  await ui.click(await screen.findByRole('button',{name:'下架',exact:true}))
  let modal = within(await screen.findByRole('dialog',{name:'确认下架「月租套餐」？'}))
  expect(modal.getByRole('button',{name:'确认下架'})).toBeDisabled()
  resolvePreview(json({holders:4}))
  expect(await modal.findByText(/4 位持有人.*不可撤销/)).toBeInTheDocument()
  await ui.click(modal.getByRole('button',{name:'取消'}))
  expect(mutations).toEqual([])
  await ui.click(screen.getByRole('button',{name:'下架',exact:true}))
  modal = within(await screen.findByRole('dialog',{name:'确认下架「月租套餐」？'}))
  resolvePreview(json(null,403,'禁止读取持有人'))
  expect(await modal.findByText(/读取失败/)).toBeInTheDocument()
  expect(modal.getByRole('button',{name:'确认下架'})).toBeDisabled()
  await ui.click(modal.getByRole('button',{name:'取消'}))
  await ui.click(screen.getByRole('button',{name:'编辑',exact:true}))
  const form = within(await screen.findByRole('dialog',{name:/编辑/}))
  expect(form.getByRole('switch',{name:'流量包模式'})).toBeDisabled()
  expect(form.getByRole('button',{name:'+ 30 天'})).toBeDisabled()
  await ui.click(form.getByRole('button',{name:'+ 365 天'}))
  expect(form.getByRole('spinbutton',{name:'档位 2 有效期（天）'})).toHaveValue(365)
  expect(mutations).toEqual([])
})

it('shows effective usage, client and format and safely opens points for the same user', async () => {
  const ui = userEvent.setup()
  localStorage.setItem('qz_admin_users_view','card')
  const writes: Array<{path:string; body:unknown}> = []
  let finish!: (value:Response) => void
  vi.stubGlobal('fetch', vi.fn(async (raw:string, init?:RequestInit) => {
    const path = new URL(raw,'http://localhost').pathname
    if (path === '/api/admin/users') return json([{id:4,username:'真实用户',role:'user',status:'active',points:7,last_online_at:now-61,
      sub_last_fetched_at:now,sub_last_client:'mihomo',sub_last_format:'base64',traffic:{used:250,total:1000,remaining:750}}])
    if (path === '/api/admin/users/4/plans') return json([{id:17,kind:'plan',package_id:3,name:'正在使用',status:'active',traffic_limit:1000,used:250,life_used:1500},
      {id:18,kind:'plan',package_id:3,name:'已经结束',status:'expired',traffic_limit:900,used:10}])
    if (init?.method === 'POST') { writes.push({path,body:JSON.parse(String(init.body))}); return new Promise<Response>(resolve => { finish = resolve }) }
    return json([])
  }))
  render(<ToastProvider><MemoryRouter><AdminUsers /></MemoryRouter></ToastProvider>)
  expect(await screen.findByText('Mihomo · 通用')).toBeInTheDocument()
  expect(screen.getByRole('progressbar',{name:'真实用户 当前用量'})).toHaveAttribute('aria-valuenow','25')
  await ui.click(screen.getByRole('button',{name:'套餐管理',exact:true}))
  const plans = within(await screen.findByRole('dialog',{name:'套餐管理：真实用户'}))
  const summary = within(await plans.findByRole('group',{name:'套餐概览'}))
  expect(summary.getByText('生效 1 · 排队 0 · 已结束 1')).toBeInTheDocument()
  expect(summary.getByText('1.47 KB')).toBeInTheDocument()
  await ui.click(plans.getByRole('button',{name:'聚合同套餐'}))
  const aggregate = plans.getByRole('button',{name:'正在使用 · 1 份'})
  expect(aggregate).toHaveAttribute('aria-expanded','true')
  await ui.click(aggregate)
  expect(aggregate).toHaveAttribute('aria-expanded','false')
  expect(plans.queryByRole('button',{name:'调整额度'})).not.toBeInTheDocument()
  await ui.click(plans.getByRole('button',{name:'关闭抽屉'}))
  await ui.click(screen.getByRole('button',{name:'调整积分 真实用户'}))
  const points = within(await screen.findByRole('dialog',{name:'调整积分：真实用户'}))
  const amount = points.getByRole('spinbutton',{name:'变动积分'})
  fireEvent.change(amount,{target:{value:'1.25'}})
  const confirm = points.getByRole('button',{name:'确认调整'})
  expect(confirm).toBeDisabled()
  fireEvent.change(amount,{target:{value:'5'}})
  fireEvent.click(confirm)
  fireEvent.click(confirm)
  expect(writes).toEqual([{path:'/api/admin/users/4/points',body:{amount:5,note:'管理员调整'}}])
  finish(json({balance:12}))
  await waitFor(() => expect(screen.queryByRole('dialog',{name:'调整积分：真实用户'})).not.toBeInTheDocument())
})
