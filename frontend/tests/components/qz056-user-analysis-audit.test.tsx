import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { AdminOverview } from '@/pages/admin/AdminOverview'

const api = vi.hoisted(()=>({ apiGet:vi.fn(), apiList:vi.fn() }))
vi.mock('@/api',()=>api)
afterEach(()=>{cleanup();vi.resetAllMocks()})
const user = { id:9, username:'测试用户', status:'active', packages:'套餐甲', range_traffic:8192, traffic:10000, traffic_limit:20000, expiry_at:0, last_online_at:0, online:true, spend:12, points:20, created_at:1720000000 }
const packages = [
  {package_id:1,name:'套餐甲',enabled:true,revenue:90,traffic:102400,buckets:2,orders:7},
  {package_id:2,name:'套餐乙',enabled:true,revenue:30,traffic:2048,buckets:0,orders:3},
]
const launch=(row = user, stats = packages)=>{
  api.apiList.mockImplementation(async (path:string) => path.endsWith('/stats/packages') ?
    stats
    : path.endsWith('/usage/packages') ? [{id:1,name:'套餐甲'}]
    : path.includes('/stats/user/9/traffic') ? [{date:'2024-07-03',up:2048,down:4096}] : [])
  api.apiGet.mockImplementation(async (path:string) => {
    if (path.includes('/api/admin/stats/overview')) return { packages_on: stats.filter(p => p.enabled).length, period: { revenue: 120, orders: 10 } }
    if (path.includes('/stats/distribution?')) return { distribution: { status_active:2, expire_7d:1, expire_30d:2, expired:0 } }
    if (!path.includes('/stats/users?')) return {}
    const q = new URLSearchParams(path.split('?')[1])
    return { rows:[row], total:22,range_days:Number(q.get('range')?.slice(0,-1)) }
  })
  render(<MemoryRouter><AdminOverview/></MemoryRouter>)
}

async function openPackageDetail() {
  fireEvent.click(await screen.findByRole('button', {name:'明细'}))
  return within(await screen.findByRole('dialog', {name:'在售套餐统计明细'}))
}

it('calculates package share against all revenue and average against plan buckets, not orders',async()=>{
  launch()
  const detail=await openPackageDetail()
  const first=within(detail.getByRole('row',{name:/套餐甲/}))
  const second=within(detail.getByRole('row',{name:/套餐乙/}))
  expect(first.getByText('75%')).toBeVisible()
  expect(first.getByText('50.0 KB')).toBeVisible()
  expect(second.getByText('25%')).toBeVisible()
  expect(second.getByText('—')).toBeVisible()
})

it('hides retired package rows without changing the share denominator or headline totals',async()=>{
  launch(user, [packages[0], {...packages[1], name:'已下架示例套餐', enabled:false}])
  expect(await screen.findByText('套餐甲')).toBeVisible()
  expect(screen.queryByText('已下架示例套餐')).not.toBeInTheDocument()
  expect(screen.getByText('120 积分')).toBeVisible()
  expect(screen.getByText('10 笔订单 · 在售商品 1 个')).toBeVisible()
  const detail=await openPackageDetail()
  expect(detail.getByText('75%')).toBeVisible()
  expect(detail.queryByText('已下架示例套餐')).not.toBeInTheDocument()
  expect(detail.getByText(/收入占比按全部套餐历史收入计算/)).toBeVisible()
})

it('ranks in-sale packages by actual traffic by default and never invents bars for zero revenue',async()=>{
  const ranked=[...Array.from({length:7},(_,i)=>({...packages[0],name:`展示测试 ${i+1}`,package_id:i+1,revenue:0,traffic:(i+1)*1024,orders:7-i})),
     {...packages[0],name:'不应渲染的下架套餐',enabled:false,package_id:66,traffic:3000000}]
  launch(user, ranked)
  const list=within(await screen.findByRole('list',{name:'在售套餐流量排行'}))
  expect(list.getAllByRole('listitem')).toHaveLength(5)
  expect(list.getAllByRole('listitem').map(row=>row.querySelector('span')?.textContent)).toEqual(['展示测试 7','展示测试 6','展示测试 5','展示测试 4','展示测试 3'])
  const metrics=within(screen.getByRole('group',{name:'套餐排行指标'}))
  fireEvent.click(metrics.getByRole('button',{name:'积分收入'}))
  expect(screen.getByText('暂无积分收入')).toBeVisible()
  expect(screen.queryByRole('list',{name:/在售套餐.*排行/})).not.toBeInTheDocument()
  fireEvent.click(metrics.getByRole('button',{name:'订单'}))
  expect(within(screen.getByRole('list',{name:'在售套餐订单排行'})).getAllByRole('listitem')[0]).toHaveTextContent('展示测试 1')
})

it('shows a specific empty state when all historical packages are off shelf',async()=>{
  launch(user, packages.map(p=>({...p, enabled:false})))
  expect(await screen.findByText('暂无在售套餐')).toBeVisible()
  expect(screen.queryByText('套餐甲')).not.toBeInTheDocument()
  expect(screen.getByText('120 积分')).toBeVisible()
})

it('uses server filters, returns to page 1 on range change, and requests actual recorded daily traffic',async()=>{
  launch()
  fireEvent.mouseDown(await screen.findByRole('tab',{name:'用户分析'}),{button:0,ctrlKey:false})
  await screen.findByText('测试用户')
  fireEvent.change(screen.getByRole('textbox',{name:'用户名或邮箱'}),{target:{value:'fixture@example.invalid'}})
  fireEvent.click(screen.getByRole('button',{name:'搜索'}))
  await screen.findByText('测试用户')
  fireEvent.click(within(screen.getByRole('group',{name:'账号状态'})).getByRole('button',{name:'正常'}))
  fireEvent.change(screen.getByRole('combobox',{name:'套餐'}),{target:{value:'1'}})
  fireEvent.click(within(screen.getByRole('group',{name:'账号到期'})).getByRole('button',{name:'7 天内到期'}))
  fireEvent.change(screen.getByRole('combobox',{name:'用户分析排序'}),{target:{value:'last_online'}})
  fireEvent.click(screen.getByRole('button',{name:'排序：降序'}))
  fireEvent.click(screen.getByRole('checkbox',{name:'仅在线'}))
  expect(await screen.findByText('近 7 天流量',{selector:'th'})).toBeVisible()
  fireEvent.click(screen.getByRole('button',{name:'下一页'}))
  await waitFor(()=>expect(api.apiGet.mock.calls.some(([path])=>path.includes('/stats/users?') && path.includes('offset=20'))).toBe(true))
  fireEvent.click(screen.getByRole('button',{name:'近 90 天'}))
  expect(await screen.findByText('近 90 天流量',{selector:'th'})).toBeVisible()
  const params = new URLSearchParams(api.apiGet.mock.calls.filter(([path])=>path.includes('/stats/users?')).at(-1)![0].split('?')[1])
  expect(Object.fromEntries(params)).toEqual({range:'90d',q:'fixture@example.invalid',sort:'last_online',desc:'0',limit:'20',offset:'0',status:'active',package_id:'1',expiry:'expiring_7d',online:'1'})
  fireEvent.click(screen.getByRole('button',{name:'查看 测试用户 的逐日流量'}))
  expect(await screen.findByText('2024-07-03')).toBeVisible()
  expect(api.apiList).toHaveBeenCalledWith('/api/admin/stats/user/9/traffic?range=90d&observed=1',expect.objectContaining({signal:expect.any(AbortSignal)}))
})


it('keeps filters in a responsive toolbar and shows package summaries without expanding table rows', async () => {
  launch({ ...user, packages:'不要渲染旧的套餐长串', package_names:[
    { name:'跨区、长名称的套餐甲', count:2 }, { name:'套餐乙', count:1 }, { name:'套餐丙', count:4 },
  ] } as typeof user)
  fireEvent.mouseDown(await screen.findByRole('tab',{name:'用户分析'}),{button:0,ctrlKey:false})
  const toolbar=within(screen.getByRole('group',{name:'用户分析筛选'}))
  expect(toolbar.getByRole('textbox',{name:'用户名或邮箱'})).toHaveClass('h-9')
  expect(toolbar.getByRole('button',{name:'搜索'})).toHaveClass('h-9')
  expect(toolbar.getAllByRole('combobox').every(control => control.classList.contains('h-9'))).toBe(true)
  const summary=await screen.findByRole('button',{name:'查看 测试用户 的套餐'})
  expect(summary).toHaveTextContent('跨区、长名称的套餐甲')
  expect(summary).toHaveTextContent('2 份')
  expect(summary).toHaveTextContent('另 2 种')
  expect(screen.queryByText('套餐丙')).not.toBeInTheDocument()
  expect(screen.queryByText('不要渲染旧的套餐长串')).not.toBeInTheDocument()
  fireEvent.click(summary)
  const dialog=within(await screen.findByRole('dialog',{name:'测试用户 的套餐'}))
  expect(dialog.getByText('跨区、长名称的套餐甲')).toBeVisible()
  expect(dialog.getByText('套餐乙')).toBeVisible()
  expect(dialog.getByText('套餐丙')).toBeVisible()
  expect(dialog.getByText('4 份')).toBeVisible()
  expect(api.apiGet.mock.calls.some(([path])=>path.includes('/stats/user/'))).toBe(false)
})

it('总览状态、在线和套餐明细分别下钻到服务端过滤过的用户', async () => {
  launch()
  const latestQuery = () => api.apiGet.mock.calls.filter(([path]) => path.includes('/stats/users?')).at(-1)?.[0]
  fireEvent.click(await screen.findByRole('button',{name:'查看8 至 30 天内到期用户：2 人'}))
  await waitFor(() => expect(latestQuery()).toContain('expiry=expiring_8_30d'))
  fireEvent.mouseDown(screen.getByRole('tab',{name:'总览'}),{button:0,ctrlKey:false})
  fireEvent.click(screen.getByRole('button',{name:'查看在线用户'}))
  await waitFor(() => expect(latestQuery()).toContain('online=1'))
  fireEvent.mouseDown(screen.getByRole('tab',{name:'总览'}),{button:0,ctrlKey:false})
  const detail = await openPackageDetail()
  fireEvent.click(detail.getByRole('button',{name:'订单'}))
  fireEvent.click(detail.getByRole('button',{name:'订单'}))
  expect(detail.getAllByRole('rowheader').map(cell => cell.textContent)).toEqual(['套餐乙','套餐甲'])
  fireEvent.click(detail.getByRole('button',{name:'查看 套餐乙 用户'}))
  await waitFor(() => expect(latestQuery()).toContain('package_id=2'))
})
