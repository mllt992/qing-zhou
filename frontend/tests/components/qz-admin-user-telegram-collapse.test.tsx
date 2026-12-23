import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { ToastProvider } from '@/contexts/ToastContext'
import { AdminUsers } from '@/pages/admin/AdminUsers'

afterEach(() => { localStorage.clear(); vi.unstubAllGlobals() })

it('shows the linked bot icon beside the login account, and folds each group without losing selection', async () => {
  localStorage.setItem('qz_admin_users_view', 'table')
  const users = [
    { id: 1, username: '绑定账号', nickname: '绑定昵称', group_ids: [10], telegram_bot_bound: true },
    { id: 2, username: '无绑定账号', group_ids: [20], telegram_bot_bound: false },
    { id: 3, username: '未分组账号', group_ids: [] },
  ].map(user => ({ ...user, role: 'user', status: 'active', points: 0 }))
  vi.stubGlobal('fetch', vi.fn(async (path: string) => new Response(JSON.stringify({ code: 0, data:
    path.split('?')[0] === '/api/admin/users' ? users : path === '/api/admin/user-groups' ? [{ id: 10, name: '甲组' }, { id: 20, name: '乙组' }] : []
  }), { status: 200 })))
  render(<MemoryRouter><ToastProvider><AdminUsers /></ToastProvider></MemoryRouter>)

  const alpha = () => screen.getByRole('button', { name: /甲组.*1 人/ })
  const beta = () => screen.getByRole('button', { name: /乙组.*1 人/ })
  const ungrouped = () => screen.getByRole('button', { name: /未分组.*1 人/ })
  await screen.findByText('账号：绑定账号')
  const linked = screen.getByRole('img', { name: '已绑定 Telegram Bot' })
  expect(linked).toHaveAttribute('title', '已绑定 Telegram Bot')
  expect(linked.previousElementSibling).toHaveTextContent('账号：绑定账号')
  expect(within(screen.getByRole('row', { name: /无绑定账号/ })).queryByRole('img', { name: '已绑定 Telegram Bot' })).not.toBeInTheDocument()
  expect(alpha()).toHaveAttribute('aria-expanded', 'true')
  expect(beta()).toHaveAttribute('aria-expanded', 'true')
  expect(ungrouped()).toHaveAttribute('aria-expanded', 'true')
  fireEvent.click(screen.getByRole('checkbox', { name: '选择 绑定账号' }))
  fireEvent.click(alpha())
  expect(alpha()).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByText('账号：绑定账号')).not.toBeInTheDocument()
  expect(screen.getByText('无绑定账号', { exact: true })).toBeVisible()
  expect(screen.getByText('已选 1 人')).toBeVisible()
  fireEvent.click(ungrouped())
  expect(ungrouped()).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByText('未分组账号', { exact: true })).not.toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: '卡片视图' }))
  expect(alpha()).toHaveAttribute('aria-expanded', 'false')
  expect(ungrouped()).toHaveAttribute('aria-expanded', 'false')
  expect(beta()).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByText('无绑定账号', { exact: true })).toBeVisible()
  fireEvent.click(alpha())
  expect(screen.getByRole('checkbox', { name: '选择 绑定账号' })).toBeChecked()
  expect(screen.getByRole('img', { name: '已绑定 Telegram Bot' }).previousElementSibling).toHaveTextContent('账号：绑定账号')
  fireEvent.click(ungrouped())
  expect(screen.getByText('未分组账号', { exact: true })).toBeVisible()
})
