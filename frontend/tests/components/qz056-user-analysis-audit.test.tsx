import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { AdminOverview } from '@/pages/admin/AdminOverview'

const api = vi.hoisted(()=>({ apiGet:vi.fn(), apiList:vi.fn() }))
vi.mock('@/api',()=>api)
afterEach(()=>{cleanup();vi.resetAllMocks()})
const user = { id:9, username:'测试用户', status:'active', packages:'套餐甲', range_traffic:8192, traffic:10000, traffic_limit:20000, expiry_at:0, last_online_at:0, online:true, spend:12, points:20, created_at:1720000000 }
const launch=()=>{
  api.apiList.mockImplementation(async (path:string) => path.endsWith('/stats/packages') ?
    [{package_id:1,name:'套餐甲',revenue:90,traffic:102400,buckets:2,orders:7},{package_id:2,name:'套餐乙',revenue:30,traffic:2048,buckets:0,orders:3}]
    : path.endsWith('/usage/packages') ? [{id:1,name:'套餐甲'}]
    : path.includes('/stats/user/9/traffic') ? [{date:'2024-07-03',up:2048,down:4096}] : [])
  api.apiGet.mockImplementation(async (path:string) => {
    if (!path.includes('/stats/users?')) return {}
    const q = new URLSearchParams(path.split('?')[1])
    return { rows:[user], total:22,range_days:Number(q.get('range')?.slice(0,-1)) }
  })
  render(<MemoryRouter><AdminOverview/></MemoryRouter>)
}

it('calculates package share against all revenue and average against plan buckets, not orders',async()=>{
  launch()
  expect(await screen.findByText('收入占比：75% · 份均用量：50.0 KB')).toBeVisible()
  expect(screen.getByText('收入占比：25% · 份均用量：—')).toBeVisible()
})

it('uses server filters, returns to page 1 on range change, and requests actual recorded daily traffic',async()=>{
  launch()
  fireEvent.mouseDown(await screen.findByRole('tab',{name:'用户分析'}),{button:0,ctrlKey:false})
  await screen.findByText('测试用户')
  fireEvent.change(screen.getByRole('textbox',{name:'用户名或邮箱'}),{target:{value:'fixture@example.invalid'}})
  fireEvent.click(screen.getByRole('button',{name:'搜索'}))
  await screen.findByText('测试用户')
  fireEvent.change(screen.getByRole('combobox',{name:'账号状态'}),{target:{value:'active'}})
  fireEvent.change(screen.getByRole('combobox',{name:'套餐'}),{target:{value:'1'}})
  fireEvent.change(screen.getByRole('combobox',{name:'账号到期'}),{target:{value:'expiring_7d'}})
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
