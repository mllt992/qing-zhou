import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { ToastProvider } from '@/contexts/ToastContext'
import { AdminUsers } from '@/pages/admin/AdminUsers'

afterEach(() => { localStorage.clear(); vi.unstubAllGlobals() })

it('labels package state and recorded source separately in each same-product order', async () => {
  localStorage.setItem('qz_admin_users_view', 'table')
  const users = [{ id: 42, username: '套餐购买者', role: 'user', status: 'active', group_ids: [] }]
  const order = { user_id: 42, name: '同名套餐', status: 'success', price_points: 0, created_at: 1789000000 }
  const data = {
    '/api/admin/users': users,
    '/api/admin/users/42/orders': [
      { ...order, id: 1, entitlement_status: 'active', order_source: 'purchase' },
      { ...order, id: 2, entitlement_status: 'queued', order_source: 'admin_grant', source_operator_id: 97 },
      { ...order, id: 3, entitlement_status: 'expired', entitlement_expires_at: 1789100000, order_source: 'auto_renew' },
      { ...order, id: 4, entitlement_status: 'refunded', status: 'refunded', refunded_points: 12, order_source: 'purchase' },
      { ...order, id: 5, entitlement_status: 'shared_pool', order_source: 'purchase' },
      { ...order, id: 6, entitlement_status: 'unknown', order_source: 'unknown' },
      { ...order, id: 7, user_id: 123 },
    ],
    '/api/admin/users/42/plans': [
      { id: 21, package_id: 9, kind: 'plan', name: '套餐卡片样例', order_id: 2, order_source: 'admin_grant', source_operator_id: 97, status: 'active', used: 5, traffic_limit: 100, expiry_at: 1789100000 },
    ],
  } as Record<string, unknown>
  vi.stubGlobal('fetch', vi.fn(async (path: string) => new Response(JSON.stringify({ code: 0, data: data[path] ?? data[path.split('?')[0]] ?? [] }), { status: 200 })))
  render(<MemoryRouter><ToastProvider><AdminUsers /></ToastProvider></MemoryRouter>)
  fireEvent.click(await screen.findByRole('button', {name: '查看用户订单 套餐购买者'}))
  const sheet = await screen.findByRole('dialog')
  const active = (await within(sheet).findByText('生效中')).closest('li')!
  expect(within(active).getByText('用户购买')).toBeVisible()
  expect(within(active).getByText(/订单成功/)).toBeVisible()
  const queued = within(sheet).getByText('排队中').closest('li')!
  expect(within(queued).getByText('管理员分配')).toHaveAttribute('title', '操作人 ID：97')
  const expired = within(sheet).getByText('已到期').closest('li')!
  expect(within(expired).getByText(/到期：/)).toBeVisible()
  expect(within(expired).getByText('自动续订')).toBeVisible()
  const refunded = within(sheet).getByText('已撤销').closest('li')!
  expect(within(refunded).getByText(/订单已退款/)).toBeVisible()
  expect(within(refunded).queryByRole('button', {name: /退款订单/})).not.toBeInTheDocument()
  expect(within(sheet).getByText('共享流量包')).toBeVisible()
  expect(within(sheet).getByText('状态未知')).toBeVisible()
  expect(within(sheet).getByText('来源未记录')).toBeVisible()
  expect(within(sheet).getAllByRole('listitem')).toHaveLength(6)
  fireEvent.click(within(sheet).getByRole('button', {name:'关闭抽屉'}))
  fireEvent.click(screen.getByRole('button', {name: '详情', exact: true}))
  const detail = await screen.findByRole('dialog', {name: /用户详情/})
  fireEvent.click(within(detail).getByRole('button', {name: '套餐管理', exact: true}))
  const card = (await screen.findByText('套餐卡片样例')).closest('strong')!.parentElement!
  expect(within(card).getByText('管理员分配')).toBeVisible()
})
