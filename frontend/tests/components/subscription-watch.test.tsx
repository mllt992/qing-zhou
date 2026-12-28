import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { SubscriptionWatch } from '@/pages/admin/SubscriptionWatch'

const get = vi.hoisted(() => vi.fn())
vi.mock('@/api', () => ({ apiGet: get }))
afterEach(cleanup)
it('loads on demand and recovers from a failed snapshot', async () => {
  get.mockRejectedValueOnce(new Error('failure')).mockResolvedValueOnce({
    warnings: [{ id: 78, count: 24, networks: 3, clients: 2, frequent: true, diverse: true, at: 1762000000 }],
    distribution: [{ client: 'mihomo', version: '1.19.8', users: 6 }],
  })
  render(<SubscriptionWatch clients={{mihomo:'Mihomo'}} />)
  expect(get).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('订阅拉取与异常预警'))
  await screen.findByRole('alert')
  fireEvent.click(screen.getByText('刷新统计'))
  await waitFor(() => expect(screen.getByText('Mihomo')).toBeTruthy())
  expect(screen.getByText('1.19.8')).toBeTruthy()
  expect(screen.getByText('用户 ID 78').parentElement?.textContent).toContain('来源异常')
  expect(screen.getByText('用户 ID 78').parentElement?.textContent).toContain('高频拉取')
})
