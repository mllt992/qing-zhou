import { expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ToastProvider } from '@/contexts/ToastContext'
import { AdminUsers } from '@/pages/admin/AdminUsers'

it('opens the selected user’s observed daily traffic and switches ranges without inventing days', async () => {
  const json = (data: unknown, status = 200) => new Response(
    JSON.stringify({ code: status === 200 ? 0 : status, data }),
    { status, headers: { 'Content-Type': 'application/json' } },
  )
  let failNext = true
  const fetch = vi.fn(async (url: string) => {
    if (url.includes('/api/admin/stats/user/42/traffic?range=7d&observed=1')) {
      if (failNext) { failNext = false; return json(null, 503) }
      return json([{ date: '2026-12-17', up: 2048, down: 4096 }, { date: '2026-12-19', up: 0, down: 1024 }])
    }
    if (url.includes('/api/admin/stats/user/42/traffic?range=30d&observed=1')) return json([])
    if (url.startsWith('/api/admin/users')) return json([
      { id: 42, username: '采样用户', role: 'user', status: 'active', points: 0, group_ids: [] },
    ])
    return json([])
  })
  vi.stubGlobal('fetch', fetch)
  render(<ToastProvider><MemoryRouter><AdminUsers /></MemoryRouter></ToastProvider>)
  await screen.findByText('采样用户')
  expect(fetch.mock.calls.every(([url]) => !url.includes('/stats/user/'))).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: '详情', exact: true }))
  const trend = await screen.findByRole('region', { name: '流量用量趋势' })
  expect(await within(trend).findByText('读取该用户逐日用量失败')).toBeVisible()
  fireEvent.click(within(trend).getByRole('button', { name: '重试' }))
  expect(await within(trend).findByText('2026-12-17')).toBeVisible()
  expect(within(trend).getByText('2026-12-19')).toBeVisible()
  expect(within(trend).queryByText('2026-12-18')).not.toBeInTheDocument()
  expect(within(trend).getByText('上传 2.00 KB · 下载 4.00 KB')).toBeVisible()
  fireEvent.click(within(trend).getByRole('button', { name: '近 30 天' }))
  expect(await within(trend).findByText('所选时段暂无逐日流量记录')).toBeVisible()
  expect(within(trend).queryByText('2026-12-17')).not.toBeInTheDocument()
})
