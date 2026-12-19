import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { CategoryBars, chartDay, chartScale, DAY_MS, HeatTimeAxis, TimeChart } from '@/components/shared/ChartAxes'

afterEach(cleanup)
const start = chartDay('2026-12-01')
const data = [4096, 0, null, 1024, 5120].map((value,i)=>({x:start+i*DAY_MS,value}))

it('shows visible date and numeric axes with one actual byte unit and keeps zero distinct from gaps',()=>{
  render(<TimeChart label="流量测试" xLabel="日期（按日）" yLabel="流量" unit="bytes" series={[{name:'测试',color:'blue',points:data}]}/>)
  const chart = screen.getByRole('img',{name:'流量测试'})
  const figure = chart.closest('figure')!
  expect(within(figure).getByText('流量（KB）')).toBeVisible()
  expect(within(figure).getByText('日期（按日）')).toBeVisible()
  expect(figure.querySelector('[data-chart-axis=y]')).toHaveTextContent('0')
  expect(figure.querySelector('[data-chart-axis=y] [data-axis-tick]')).toBeVisible()
  expect(figure.querySelectorAll('[data-chart-axis=x] [data-axis-tick]')).toHaveLength(3)
  expect(chart.querySelectorAll('[data-chart-segment]')).toHaveLength(2)
  expect(chart.querySelectorAll('[data-chart-sample]')).toHaveLength(4)
  expect(chart.querySelector('[data-chart-sample] title')?.textContent).toContain('KB')
})

it('keeps negative ledger values and true zero on a shared baseline',()=>{
  render(<TimeChart label="积分测试" yLabel="积分变动" unit="积分" mode="bars" series={[{name:'净变动',color:'blue',points:data.map((p,i)=>({...p,value:i===4?-3:p.value}))}]} />)
  const chart = screen.getByRole('img',{name:'积分测试'})
  expect(chart.querySelectorAll('[data-chart-bar]')).toHaveLength(3)
  expect(chart.querySelectorAll('[data-chart-zero]')).toHaveLength(1)
  expect(chart.closest('figure')?.querySelector('[data-chart-axis=y]')?.textContent).toMatch(/-/)
  expect(chartScale([6000, 0], 'bytes').unit).toBe('KB')
})

it('uses a category axis and count ticks for ranking and governs heatmap by time and hosts',()=>{
  render(<>
    <CategoryBars label="订单排行" category="套餐" valueLabel="订单数量" unit="单" rows={[{name:'测试套餐',value:4,text:'4 单'}]}/>
    <HeatTimeAxis times={[start,start+DAY_MS,start+2*DAY_MS]} />
  </>)
  const ranking = screen.getByRole('list',{name:'订单排行'}).closest('figure')!
  expect(within(ranking).getByText('套餐')).toBeVisible()
  expect(within(ranking).getByText('订单数量（单）')).toBeVisible()
  expect(ranking.querySelectorAll('[data-axis-tick]')).toHaveLength(3)
  expect(screen.getByText('服务器')).toBeVisible()
  expect(screen.getByText('时间（本地时区）')).toBeVisible()
})
