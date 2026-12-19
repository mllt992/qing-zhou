import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { AdminOverview } from '@/pages/admin/AdminOverview'
vi.setConfig({ testTimeout: 20000 })

const realDay = { date: '2026-12-17', up: 1024 ** 2, down: 2 * 1024 ** 2 }
const json = (data: unknown, status = 200) => new Response(JSON.stringify({ code: 0, data, msg: '没有权限读取' }), { status })

function setup(options: { deny?: boolean; defaultMachines?: boolean } = {}) {
  let running=0, maxRunning=0
  const fetchMock = vi.fn(async (input: string) => {
    const url = new URL(String(input), 'http://localhost')
    if (url.pathname === '/api/admin/stats/overview') return json({})
    if (url.pathname === '/api/admin/stats/usage/users') return json([{ id: 7, username: '林溪' }, { id: 8, username: '周舟' }])
    if (url.pathname === '/api/admin/stats/usage/packages') return json([{ id: 2, name: '标准版' }, { id: 3, name: '进阶版' }])
    if (url.pathname === '/api/admin/servers') return json(options.defaultMachines
      ? Array.from({length:10}, (_,i)=>({id:i+1,name:`机器 ${i+1}`}))
      : [{ id: 9, name: '东京机房' }])
    if (url.pathname === '/api/admin/stats/usage/nodes') return json({
      from: '2026-12-16', to: '2026-12-18', retention_days: 90, truncated: false,
      report: { nodes: [{ id: 28, name: '香港入口', up: realDay.up, down: realDay.down }], days: [realDay],
        coverage_first: '2026-12-17', coverage_last: '2026-12-17', unmapped_samples: 3 },
    })
    if (url.pathname === '/api/admin/stats/usage/machine') {
      const machine = url.searchParams.get('server')
      if (options.defaultMachines) {
        maxRunning=Math.max(maxRunning, ++running)
        await new Promise(resolve=>setTimeout(resolve, 8))
        running--
        if(machine==='10') return json(null,503)
      }
      return json({
        report: { coverage_start: options.defaultMachines && machine==='9' ? 0 : 1765990800, coverage_end: 1766077200, up: realDay.up, down: realDay.down, days: [realDay] },
        from: 1765990800, to: 1766077200, retention_days: 35,
      })
    }
    if (url.pathname === '/api/admin/stats/usage') {
      if (options.deny) return json(null, 403)
      const { up, down } = realDay
      return json({
        mode: 'window',
        from: '2026-12-01',
        to: '2026-12-18',
        coverage: { first: '2026-12-01', last: '2026-12-18' },
        by_user: [{ user_id: 7, username: '林溪', up, down }],
        by_package: [{ user_id: 7, package_id: 2, package_name: '标准版', up, down }, { user_id: 8, package_id: 2, package_name: '标准版', up, down }],
        series: [{ user_id: 7, username: '林溪', days: [realDay] }],
        total_series: [realDay],
      })
    }
    return json([])
  })
  vi.stubGlobal('fetch', fetchMock)
  render(<MemoryRouter><AdminOverview /></MemoryRouter>)
  const ui = userEvent.setup()
  const requests = () => fetchMock.mock.calls.map(([url]) => new URL(url, 'http://localhost'))
  return { ui, requests, maxParallel:()=>maxRunning }
}
afterEach(() => vi.unstubAllGlobals())

describe('AdminOverview uses actual reporting contracts', () => {
  it('uses the report endpoint, preserves real amounts, merges package totals and filters by scope', async () => {
    const { ui, requests } = setup()
    await ui.click(await screen.findByRole('tab', { name: '用量分析' }))
    const firstTable = await screen.findByRole('table')
    const trend = (await screen.findByRole('img',{name:'已记录每日流量对比'})).closest('figure')!
    expect(within(trend).getByText('流量（MB）')).toBeVisible()
    expect(within(trend).getByText('日期（按日）')).toBeVisible()
    expect(trend.querySelector('[data-chart-axis=y] [data-axis-tick]')).toBeVisible()
    expect(within(firstTable).getByText('林溪')).toBeVisible()
    expect(within(firstTable).getByText(/3(\.\d+)? MB/)).toBeVisible()
    expect(requests().some((req) => req.pathname === '/api/admin/stats/usage' && req.searchParams.get('preset') === '30d')).toBe(true)

    await ui.click(screen.getByRole('button', { name: '展开用户选项' }))
    await ui.click(screen.getByRole('button', { name: '林溪' }))
    await ui.keyboard('{Escape}')
    await ui.click(screen.getByRole('button', { name: '展开套餐选项' }))
    await ui.click(screen.getByRole('button', { name: '标准版' }))
    await ui.keyboard('{Escape}')
    await ui.click(screen.getByRole('button', { name: '按套餐' }))
    const planTable = await screen.findByRole('table')
    expect(within(planTable).getAllByText('标准版')).toHaveLength(1)
    expect(within(planTable).getByText(/6(\.\d+)? MB/)).toBeVisible()
    expect(requests().some((req) => req.pathname === '/api/admin/stats/usage' && req.searchParams.get('users') === '7' && req.searchParams.get('packages') === '2')).toBe(true)
    expect(screen.getByRole('button', { name: '移除 林溪' })).toBeVisible()
    await ui.type(screen.getByRole('searchbox', { name: '关键词' }), '不匹配名称')
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('shows invalid date and unsupported scope explicitly without returning misleading zeroes', async () => {
    const { ui, requests } = setup()
    await ui.click(await screen.findByRole('tab', { name: '用量分析' }))
    await screen.findByRole('table')
    await ui.selectOptions(screen.getByRole('combobox', { name: '时间范围' }), 'custom')
    expect(screen.getByText(/请选择有效的起止日期/)).toBeVisible()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(requests().some((url) => url.searchParams.get('preset') === 'custom')).toBe(false)
    await ui.click(screen.getByRole('button', { name: '重置' }))
    await screen.findByRole('table')
    await ui.click(screen.getByRole('button', { name: '展开机器选项' }))
    await ui.click(screen.getByRole('button', { name: '东京机房' }))
    await ui.keyboard('{Escape}')
    expect(screen.getByText(/清除机器筛选后/)).toBeVisible()
    await ui.click(screen.getByRole('button', { name: '按机器' }))
    const machineTable = await screen.findByRole('table')
    expect(within(machineTable).getByText('东京机房')).toBeVisible()
    expect(requests().some((url) => url.pathname.endsWith('/usage/machine') && url.searchParams.get('server') === '9' && url.searchParams.get('days') === '30')).toBe(true)
    await ui.click(screen.getByRole('button', { name: '按节点' }))
    expect(screen.getByText(/节点采样不支持机器或套餐交叉筛选/)).toBeVisible()
    expect(requests().some(url => url.pathname.endsWith('/usage/nodes'))).toBe(false)
    expect(screen.getByRole('button', { name: '移除 东京机房' })).toBeVisible()
  })

  it('queries all machines by default with limited concurrency and omits failed or unobserved rows', async () => {
    const { ui, requests, maxParallel }=setup({ defaultMachines:true })
    await ui.click(await screen.findByRole('tab',{name:'用量分析'}))
    await screen.findByRole('table')
    await ui.click(screen.getByRole('button',{name:'按机器'}))
    const note=await screen.findByText(/已查询全部 10 台机器/)
    expect(note).toHaveTextContent('1 台读取失败')
    expect(note).toHaveTextContent('1 台无采样')
    const table=await screen.findByRole('table')
    expect(within(table).getByText('机器 8')).toBeVisible()
    expect(within(table).queryByText('机器 9')).not.toBeInTheDocument()
    expect(within(table).queryByText('机器 10')).not.toBeInTheDocument()
    expect(new Set(requests().filter(url=>url.pathname.endsWith('/usage/machine')).map(url=>url.searchParams.get('server'))).size).toBe(10)
    expect(maxParallel()).toBeLessThanOrEqual(4)
  })

  it('uses from/to for custom periods and explicitly labels the observed node subset', async () => {
    const { ui, requests } = setup()
    await ui.click(await screen.findByRole('tab', { name: '用量分析' }))
    await screen.findByRole('table')
    await ui.selectOptions(screen.getByRole('combobox', { name: '时间范围' }), 'custom')
    fireEvent.change(screen.getByLabelText('开始日期'), { target: { value: '2026-12-16' } })
    fireEvent.change(screen.getByLabelText('结束日期'), { target: { value: '2026-12-18' } })
    await waitFor(() => expect(requests().some((req) => req.pathname === '/api/admin/stats/usage'
      && req.searchParams.get('preset') === 'custom' && req.searchParams.get('from') === '2026-12-16'
      && req.searchParams.get('to') === '2026-12-18')).toBe(true))
    await ui.click(screen.getByRole('button', { name: '按节点' }))
    const table = await screen.findByRole('table')
    expect(within(table).getByText('香港入口')).toBeVisible()
    expect(within(table).getByText('采样合计')).toBeVisible()
    expect(screen.getByText(/3 条入口采样无法归到节点/)).toBeVisible()
    expect(requests().some((req) => req.pathname.endsWith('/usage/nodes') && req.searchParams.get('from') === '2026-12-16')).toBe(true)
    expect(screen.getByLabelText('开始日期')).toHaveValue('2026-12-16')
    expect(screen.getByLabelText('结束日期')).toHaveValue('2026-12-18')
  })

  it('separates API errors from empty usage', async () => {
    const { ui } = setup({ deny: true })
    await ui.click(await screen.findByRole('tab', { name: '用量分析' }))
    expect(await screen.findByText('没有权限读取')).toBeVisible()
    expect(screen.queryByText(/暂无流量记录/)).not.toBeInTheDocument()
  })
})
