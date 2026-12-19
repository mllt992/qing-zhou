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
    if (!path.includes('/stats/users?')) return {}
    const q = new URLSearchParams(path.split('?')[1])
    return { rows:[row], total:22,range_days:Number(q.get('range')?.slice(0,-1)) }
  })
  render(<MemoryRouter><AdminOverview/></MemoryRouter>)
}

it('calculates package share against all revenue and average against plan buckets, not orders',async()=>{
  launch()
  expect(await screen.findByText('收入占比：75% · 份均用量：50.0 KB')).toBeVisible()
  expect(screen.getByText('收入占比：25% · 份均用量：—')).toBeVisible()
})

it('hides retired package rows without changing the share denominator or headline totals',async()=>{
  launch(user, [packages[0], {...packages[1], name:'已下架示例套餐', enabled:false}])
  expect(await screen.findByText('收入占比：75% · 份均用量：50.0 KB')).toBeVisible()
  expect(screen.queryByText('已下架示例套餐')).not.toBeInTheDocument()
  expect(screen.getByText(/收入占比按全部套餐历史收入计算/)).toBeVisible()
  expect(screen.getByText('120 积分')).toBeVisible()
  expect(screen.getByText('10 笔订单 · 在售商品 1 个')).toBeVisible()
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
