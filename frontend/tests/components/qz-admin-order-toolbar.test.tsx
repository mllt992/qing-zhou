import { afterEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ToastProvider } from '@/contexts/ToastContext'
import { AdminOrders } from '@/pages/admin/AdminOrders'

afterEach(() => vi.unstubAllGlobals())
it('orders status and sorting always expose all choices without changing request parameters', async () => {
  const queries: URLSearchParams[] = []
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    queries.push(new URL(path, 'https://fixture.invalid').searchParams)
    return new Response(JSON.stringify({ code: 0, data: { orders: [], total: 0, groups: [] } }))
  }))
  render(<ToastProvider><AdminOrders /></ToastProvider>)
  const toolbar = within(screen.getByRole('group', { name: '订单筛选与排序' }))
  const statuses = within(toolbar.getByRole('group', { name: '订单状态' }))
  const sorts = within(toolbar.getByRole('group', { name: '订单排序' }))
  expect(statuses.getAllByRole('button')).toHaveLength(3)
  expect(sorts.getAllByRole('button')).toHaveLength(4)
  expect(sorts.getByRole('button', { name: '最新' })).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(statuses.getByRole('button', { name: '已退款' }))
  fireEvent.click(sorts.getByRole('button', { name: '积分最低' }))
  fireEvent.change(toolbar.getByRole('textbox', { name: '搜索订单' }), { target: { value: ' fixture ' } })
  await waitFor(() => expect(Object.fromEntries(queries.at(-1)!)).toMatchObject({ page: '1', status: 'refunded', sort: 'price_points', direction: 'asc', q: 'fixture' }))
  expect(sorts.getByRole('button', { name: '积分最低' })).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(statuses.getByRole('button', { name: '全部状态' }))
  await waitFor(() => expect(queries.at(-1)?.has('status')).toBe(false))
})
