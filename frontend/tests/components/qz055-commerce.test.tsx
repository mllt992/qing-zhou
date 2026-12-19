import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '@/contexts/ToastContext'
import { AdminPackages } from '@/pages/admin/AdminPackages'
import { AdminOrders } from '@/pages/admin/AdminOrders'
import { AdminUpdate } from '@/pages/admin/AdminUpdate'

const order = { id: 7, username: '体验用户', name: '试用套餐', status: 'paid', price_points: 500, created_at: 1765432100 }
function fixture(refundStatus = 200) {
  const request = vi.fn(async (input: string, init?: RequestInit) => {
    const u = new URL(input, 'http://fixture.invalid')
    let data: unknown = []
    let status = 200
    if (u.pathname === '/api/admin/packages') data = [{
      id: 2, name: '试用套餐', type: 'plan', description: '现有描述', enabled: true, stock: -1,
      traffic_bytes: 1024 ** 3, duration_days: 30, user_group_ids: [10], options: [
        { days: 30, price_points: 100, traffic_bytes: 1024 ** 3 }, { days: 90, price_points: 250, traffic_bytes: 3 * 1024 ** 3 },
      ],
    }]
    if (u.pathname === '/api/admin/user-groups') data = [{ id: 10, name: '指定组' }]
    if (u.pathname === '/api/admin/users') data = [{ id: 23, username: '体验用户' }, { id: 51, username: '另一位用户' }]
    if (u.pathname === '/api/admin/package-entitlements') {
      const page = Number(u.searchParams.get('page'))
      const item = { id: 8, user_id: 23, username: '体验用户', name: '五月权益', status: 'active', used: 0, traffic_limit: 1024 ** 3 }
      const other = { ...item, id: 9, user_id: 51, username: '另一位用户', name: '六月权益' }
      const next = { ...item, id: 10, user_id: 77, username: '下一页用户', name: '七月权益' }
      data = { items: u.searchParams.get('q') ? [other] : page > 1 ? [next] : [item, other], total: u.searchParams.get('q') ? 1 : 21, page, page_size: 20 }
    }
    if (u.pathname === '/api/admin/orders') data = u.searchParams.has('group_by') && !u.searchParams.has('group')
      ? {orders:[],total:0,groups:[{key:'试用套餐',count:19,points:9500}]}
      : {orders:[order],total:420,groups:[]}
    if (u.pathname.endsWith('/refund-preview')) { data = { refund_points: 320 }; status = refundStatus }
    if (u.pathname.endsWith('/update/check')) { data = { current:'v0.5.4',latest:'v0.5.5',notes:'真实变更记录',update_available:true,downloadable:true }; status = refundStatus }
    return new Response(JSON.stringify({data,msg:'请求暂不可用'}),{status})
  })
  vi.stubGlobal('fetch',request)
  return request
}
afterEach(() => vi.unstubAllGlobals())
describe('v0.5.5 商品、权益、订单与版本接口', () => {
  it('呈现真实多档价格，普通保存不提交未改的可购范围', async () => {
    const fetch = fixture()
    render(<ToastProvider><AdminPackages /></ToastProvider>)
    expect(await screen.findByText('250 积分')).toBeVisible()
    fireEvent.click(screen.getByRole('button',{name:'编辑',exact:true}))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByLabelText('指定组')).toBeChecked()
    fireEvent.change(within(dialog).getByLabelText('商品描述'),{target:{value:'更新描述'}})
    fireEvent.click(within(dialog).getByRole('button',{name:'保存商品'}))
    await waitFor(() => {
      const call = fetch.mock.calls.find(([url, init]) => url==='/api/admin/packages/2' && init?.method==='PUT')
      expect(call).toBeTruthy()
      const payload = JSON.parse(String(call?.[1]?.body))
      expect(payload).toMatchObject({description:'更新描述',options:[{days:30,price_points:100},{days:90,price_points:250}]})
      expect(payload).not.toHaveProperty('user_group_ids')
    })
  }, 15000)
  it('已开通权益显示真实用户的记录，明确确认前不撤销', async () => {
    const fetch = fixture()
    render(<ToastProvider><AdminPackages /></ToastProvider>)
    await screen.findByText('250 积分')
    fireEvent.mouseDown(screen.getByRole('tab',{name:'已开通权益'}),{button:0,ctrlKey:false})
    const first = await screen.findByText('五月权益')
    expect(screen.getByText('六月权益')).toBeVisible()
    expect(screen.getByLabelText('开通 / 赠送给')).toHaveValue('')
    expect(fetch.mock.calls.some(([url]) => url.includes('/plans'))).toBe(false)
    await screen.findByRole('option',{name:'另一位用户'})
    fireEvent.change(screen.getByLabelText('开通 / 赠送给'),{target:{value:'51'}})
    const row = first.closest<HTMLElement>('[data-slot="card"]')!
    fireEvent.click(within(row).getByRole('button',{name:'撤销'}))
    expect(within(screen.getByRole('dialog')).getByText('体验用户 · 五月权益')).toBeVisible()
    expect(fetch.mock.calls.some(([, arg]) => arg?.method==='DELETE')).toBe(false)
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'确认操作'}))
    await waitFor(() => expect(fetch.mock.calls.some(([url,arg]) => url==='/api/admin/users/23/plans/8' && arg?.method==='DELETE')).toBe(true))
  }, 15000)
  it('权益列表按服务器分页和搜索', async () => {
    const fetch = fixture()
    render(<ToastProvider><AdminPackages /></ToastProvider>)
    await screen.findByText('250 积分')
    fireEvent.mouseDown(screen.getByRole('tab',{name:'已开通权益'}),{button:0,ctrlKey:false})
    expect(await screen.findByText(/共 21 条/)).toBeVisible()
    fireEvent.click(screen.getByRole('button',{name:'下一页'}))
    expect(await screen.findByText('七月权益')).toBeVisible()
    fireEvent.change(screen.getByLabelText('搜索用户'),{target:{value:'另一位用户'}})
    expect(await screen.findByText('六月权益')).toBeVisible()
    expect(screen.queryByText('七月权益')).not.toBeInTheDocument()
    expect(fetch.mock.calls.some(([url]) => url.includes('page=1&page_size=20&q='))).toBe(true)
  }, 15000)
  it('订单分页读服务器总数；测算失败不允许退款', async () => {
    const fetch = fixture(503)
    render(<ToastProvider><AdminOrders /></ToastProvider>)
    expect(await screen.findByText(/共 420 条/)).toBeVisible()
    fireEvent.click(screen.getByRole('button',{name:'下一页'}))
    await waitFor(() => expect(fetch.mock.calls.some(([url]) => url.includes('page=2&page_size=10'))).toBe(true))
    fireEvent.click(await screen.findByRole('button',{name:'详情 / 退款'}))
    expect(await screen.findByRole('alert')).toHaveTextContent('退款测算失败')
    expect(screen.getByRole('button',{name:'直接退款'})).toBeDisabled()
    expect(fetch.mock.calls.some(([url,arg]) => url.endsWith('/refund') && arg?.method==='POST')).toBe(false)
  }, 15000)
  it('版本检查读取 notes，不把失败说成最新版', async () => {
    fixture(503)
    const app = render(<ToastProvider><AdminUpdate /></ToastProvider>)
    expect(await screen.findByRole('alert')).toHaveTextContent('版本检查失败')
    expect(screen.queryByText('已是最新版本')).not.toBeInTheDocument()
    app.unmount()
    fixture()
    render(<ToastProvider><AdminUpdate /></ToastProvider>)
    expect(await screen.findByText('真实变更记录')).toBeVisible()
    expect(screen.getByRole('button',{name:'立即更新'})).toBeEnabled()
  }, 15000)
})
