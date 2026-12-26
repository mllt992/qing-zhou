import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { ToastProvider } from '@/contexts/ToastContext'
import { AdminOrders } from '@/pages/admin/AdminOrders'
import { AdminUsers } from '@/pages/admin/AdminUsers'
import { AdminCodes } from '@/pages/admin/AdminCodes'
import { AdminRefunds } from '@/pages/admin/AdminRefunds'

const order = {id: 103, user_id: 42, username: '样例用户', name: '月卡', price_points: 120, status: 'success', created_at: 1789000000}
const user = {id:42, username:'样例用户', role:'user', status:'active', group_ids:[]}
const admin = {id:43, username:'管理员样例', role:'admin', status:'active', group_ids:[]}
const mount = (ui: React.ReactNode, path?: string) => render(<MemoryRouter initialEntries={[path || '/admin/users']}><ToastProvider>{ui}</ToastProvider></MemoryRouter>)
const makeFetch = () => {
  let refunded = false
  const request = vi.fn(async (path: string, options?: RequestInit) => {
    const u = new URL(path, 'http://fixtures.invalid')
    let data: unknown = []
    if (u.pathname === '/api/admin/users') data = [user,admin]
    if (u.pathname === '/api/admin/user-groups') data = [{id:7,name:'专属用户组'}]
    if (u.pathname === '/api/admin/refund-requests') data = {items:[{id:25,order_id:103,user_id:42,username:'样例用户', package_name:'月卡',order_price:120,reason:'测试申请',status:'pending',refund_points:12,refund_ratio:0.1,created_at:1789000000}],counts:{pending:1}}
    if (u.pathname === '/api/admin/refund-requests/25/approve') data = {refund_points:120}
    if (u.pathname === '/api/admin/orders') data = {orders:[order],total:1,groups:[]}
    if (u.pathname === '/api/admin/users/42/orders') data = [refunded ? {...order, status:'refunded',refunded_points:120} : order, {...order,id:501,user_id:999,name:'其他用户私有订单'}]
    if (u.pathname.endsWith('/refund-preview')) data = {refund_points:u.searchParams.get('mode') === 'full' ? 120 : 45}
    if (u.pathname.endsWith('/refund')) {refunded=true; data={refund_points:120}}
    if (u.pathname === '/api/admin/reg-codes') {
      const q = u.searchParams.get('q')
      const status = u.searchParams.get('status')
      const items = [
        {id:11,code:'OLDER-FIXTURE',enabled:true,max_uses:1,used:1,note:'已使用批次',created_at:1789000000},
        {id:12,code:'AVAILABLE-FIXTURE',enabled:true,max_uses:1,used:0,note:'仍可使用批次',created_at:1786000000},
      ].filter(item => (!q || (q === '实际核销人' && item.id === 11)) && (status !== 'exhausted' || item.used === 1))
      data = { items, total: items.length }
    }
    if (u.pathname === '/api/admin/reg-codes/generate') data={codes:['NEW-ONE','NEW-TWO']}
    return new Response(JSON.stringify({data}), {status:200})
  })
  vi.stubGlobal('fetch',request)
  return request
}
afterEach(()=>{ localStorage.clear(); vi.unstubAllGlobals() })

it('主订单筛选、排序交给后端，确认的退款模式和测算一致', async () => {
  const calls = makeFetch()
  mount(<AdminOrders />)
  await screen.findByRole('table')
  fireEvent.click(within(screen.getByRole('group',{name:'订单状态'})).getByRole('button',{name:'成功'}))
  fireEvent.click(within(screen.getByRole('group',{name:'订单排序'})).getByRole('button',{name:'积分最低'}))
  await waitFor(() => expect(calls.mock.calls.some(([path])=>path.includes('status=success')&&path.includes('sort=price_points')&&path.includes('direction=asc'))).toBe(true))
  fireEvent.click(await screen.findByRole('button',{name:'详情 / 退款'}))
  const dialog = await screen.findByRole('dialog')
  fireEvent.change(within(dialog).getByLabelText('退款方式'),{target:{value:'full'}})
  expect(await within(dialog).findByText('120',{selector:'strong'})).toBeVisible()
  fireEvent.click(within(dialog).getByRole('button',{name:'直接退款'}))
  expect(calls.mock.calls.some(([path])=>path.endsWith('/refund'))).toBe(false)
  fireEvent.click(within(dialog).getByRole('button',{name:'确认退款'}))
  await waitFor(()=>expect(calls.mock.calls.find(([path])=>path.endsWith('/refund'))?.[1]?.body).toBe(JSON.stringify({mode:'full'})))
})

it('单用户历史与管理员保护、节点凭据确认均走对应真实路径', async () => {
  localStorage.setItem('qz_admin_users_view','table')
  const calls = makeFetch()
  mount(<AdminUsers />)
  expect(await screen.findByRole('checkbox',{name:'选择 管理员样例'})).toBeDisabled()
  fireEvent.click(screen.getByRole('button',{name:'查看用户订单 样例用户'}))
  let sheet = await screen.findByRole('dialog')
  fireEvent.click(await within(sheet).findByRole('button',{name:'退款订单 #103'}))
  expect(within(sheet).queryByText('其他用户私有订单')).not.toBeInTheDocument()
  expect(await within(sheet).findByText(/预计退还 45 积分/)).toBeVisible()
  fireEvent.click(within(sheet).getByRole('button',{name:'核对退款'}))
  expect(calls.mock.calls.some(([path])=>path.endsWith('/refund'))).toBe(false)
  fireEvent.click(within(sheet).getByRole('button',{name:'确认退款并回收权益'}))
  expect(await within(sheet).findByText(/已退 120 积分/)).toBeVisible()
  fireEvent.keyDown(document,{key:'Escape'})
  const row = await screen.findByRole('row',{name:/样例用户.*离线.*订单/})
  fireEvent.click(within(row).getByRole('button',{name:'详情'}))
  sheet = await screen.findByRole('dialog')
  fireEvent.click(within(sheet).getByRole('button',{name:'重置节点凭据'}))
  expect(calls.mock.calls.some(([path])=>path.endsWith('/reset-node-creds'))).toBe(false)
  fireEvent.click(await screen.findByRole('button',{name:'确认重置节点凭据'}))
  await waitFor(()=>expect(calls.mock.calls.some(([path,init])=>path==='/api/admin/users/42/reset-node-creds' && init?.method==='POST')).toBe(true))
})

it('注册码可按已用尽和核销人筛选，并可只复制本批新码', async () => {
  const ui = userEvent.setup()
  const copy = vi.fn(async (_text: string)=>{})
  Object.defineProperty(navigator.clipboard,'writeText',{configurable:true,value:copy})
  makeFetch()
  mount(<AdminCodes />,'/admin/reg-codes')
  expect(await screen.findByText('已使用批次')).toBeVisible()
  await ui.click(within(screen.getByRole('group',{name:'注册码状态'})).getByRole('button',{name:'已用尽'}))
  expect(await screen.findByText('已使用批次')).toBeVisible()
  expect(screen.queryByText('仍可使用批次')).not.toBeInTheDocument()
  await ui.type(screen.getByLabelText('搜索注册码'),'实际核销人')
  expect(await screen.findByText('已使用批次')).toBeVisible()
  await ui.click(screen.getByRole('button',{name:'批量签发'}))
  await ui.click(screen.getByRole('button',{name:'确认签发'}))
  await ui.click(await screen.findByRole('button',{name:'复制全部新注册码'}))
  expect(copy).toHaveBeenCalledWith('NEW-ONE\nNEW-TWO')
})

it('新增用户可直接设置原有初始积分、所属组及管理员备注', async () => {
  const calls = makeFetch()
  mount(<AdminUsers />)
  fireEvent.click(await screen.findByRole('button',{name:'新增用户'}))
  const sheet = await screen.findByRole('dialog')
  fireEvent.change(within(sheet).getByLabelText('用户名'),{target:{value:'new_user'}})
  fireEvent.change(within(sheet).getByLabelText('初始密码'),{target:{value:'fixture-password'}})
  fireEvent.change(within(sheet).getByLabelText('初始积分'),{target:{value:'52'}})
  fireEvent.change(within(sheet).getByLabelText('备注（仅管理员可见）'),{target:{value:'迁移测试'}})
  fireEvent.click(within(sheet).getByRole('checkbox',{name:'专属用户组'}))
  fireEvent.click(within(sheet).getByRole('button',{name:'保存',exact:true}))
  await waitFor(()=>expect(calls.mock.calls.find(([path,init])=>path==='/api/admin/users' && init?.method==='POST')?.[1]?.body).toBe(JSON.stringify({username:'new_user',password:'fixture-password',points:52,group_ids:[7],remark:'迁移测试'})))
})

it('退款审批以当前所选模式重新测算，不用申请时旧的快照金额', async () => {
  const calls = makeFetch()
  mount(<AdminRefunds />,'/admin/refunds')
  fireEvent.click(await screen.findByRole('button',{name:/批准/}))
  const sheet = await screen.findByRole('dialog')
  expect(await within(sheet).findByText(/当前方式预计退还 45 积分/)).toBeVisible()
  fireEvent.click(within(sheet).getByRole('button',{name:'全额退回'}))
  expect(await within(sheet).findByText(/当前方式预计退还 120 积分/)).toBeVisible()
  fireEvent.click(within(sheet).getByRole('button',{name:'确认批准并退款'}))
  await waitFor(()=>expect(calls.mock.calls.find(([path])=>path.endsWith('/25/approve'))?.[1]?.body).toBe(JSON.stringify({mode:'full',note:''})))
})
