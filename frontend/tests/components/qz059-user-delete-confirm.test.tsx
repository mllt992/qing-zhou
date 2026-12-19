import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { UserAccount } from '@/pages/user/UserAccount'

const m = vi.hoisted(() => ({ apiGet: vi.fn(), apiPost: vi.fn(), apiPut: vi.fn(), success: vi.fn(), error: vi.fn() }))
vi.mock('@/api', () => m)
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 1, email: 'demo@example.invalid' }, fetchMe: vi.fn() }) }))
vi.mock('@/contexts/ConfigContext', () => ({ useConfig: () => ({ config: { telegram_enabled: true } }) }))
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => m }))
vi.mock('@/components/shared/PaletteDialog', () => ({ PaletteDialog: () => null }))

beforeEach(() => {
  vi.clearAllMocks()
  m.apiGet.mockImplementation(async (path: string) => {
    if (path === '/api/user/telegram') return { enabled: true, bound: true, username: 'fixture_bot' }
    if (path === '/api/user/sessions') return [{ id: 'sess-001', current: true }, { id: 'sess-002', ip: '192.0.2.23', user_agent: '测试浏览器' }]
    return {}
  })
  m.apiPost.mockResolvedValue({})
})

it('names the Telegram binding and only unbinds after a second confirmation', async () => {
  render(<UserAccount />)
  const open = await screen.findByRole('button', { name: '解除绑定' })
  fireEvent.click(open)
  const dialog = screen.getByRole('dialog')
  expect(within(dialog).getByText(/@fixture_bot/)).toBeVisible()
  expect(m.apiPost).not.toHaveBeenCalled()
  fireEvent.click(within(dialog).getByRole('button', { name: '取消' }))
  expect(m.apiPost).not.toHaveBeenCalled()
  fireEvent.click(open)
  fireEvent.click(screen.getByRole('button', { name: '确认解绑' }))
  await waitFor(() => expect(m.apiPost).toHaveBeenCalledExactlyOnceWith('/api/user/telegram/unbind'))
})

it('names the exact device session; cancelling never sends a request', async () => {
  render(<UserAccount />)
  const open = await screen.findByRole('button', { name: '下线' })
  fireEvent.click(open)
  const dialog = screen.getByRole('dialog')
  expect(within(dialog).getByText(/sess-002.*测试浏览器.*192.0.2.23/)).toBeVisible()
  expect(m.apiPost).not.toHaveBeenCalled()
  fireEvent.click(within(dialog).getByRole('button', { name: '取消' }))
  expect(m.apiPost).not.toHaveBeenCalled()
  fireEvent.click(open)
  fireEvent.click(screen.getByRole('button', { name: '确认下线' }))
  await waitFor(() => expect(m.apiPost).toHaveBeenCalledExactlyOnceWith('/api/user/sessions/sess-002/revoke'))
})
