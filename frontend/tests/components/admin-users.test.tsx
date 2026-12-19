import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ToastProvider } from '@/contexts/ToastContext'
import { AdminUsers } from '@/pages/admin/AdminUsers'

describe('AdminUsers real Go backend contract', () => {
  it('renders users when plan_summary is an object (adminPlanRollup) without crashing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const u = String(url)
        if (u.includes('/api/admin/users')) {
          return new Response(
            JSON.stringify({
              code: 0,
              data: [
                {
                  id: 1,
                  username: 'alice',
                  email: 'alice@example.com',
                  role: 'user',
                  status: 'active',
                  points: 250,
                  online: true,
                  last_online_at: Math.floor(Date.now() / 1000) - 60,
                  sub_last_fetched_at: Math.floor(Date.now() / 1000) - 300,
                  group_ids: [10],
                  traffic: { used: 1024 ** 3, total: 100 * 1024 ** 3, remaining: 99 * 1024 ** 3 },
                  plan_summary: {
                    active: 1,
                    queued: 0,
                    finished: 0,
                    active_names: ['轻量月付'],
                    next_expiry_at: Math.floor(Date.now() / 1000) + 86400 * 20,
                    pool_limit: 0,
                    pool_used: 0,
                    final_expiry_at: Math.floor(Date.now() / 1000) + 86400 * 20,
                  },
                  expiry_at: Math.floor(Date.now() / 1000) + 86400 * 20,
                  created_at: Math.floor(Date.now() / 1000) - 86400 * 30,
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
        if (u.includes('/api/admin/user-groups')) {
          return new Response(
            JSON.stringify({ code: 0, data: [{ id: 10, name: 'VIP' }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
        if (u.includes('/api/admin/packages')) {
          return new Response(JSON.stringify({ code: 0, data: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        return new Response(JSON.stringify({ code: 0, data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }),
    )

    render(
      <ToastProvider>
        <MemoryRouter>
          <AdminUsers />
        </MemoryRouter>
      </ToastProvider>,
    )

    await waitFor(() => {
      expect(screen.getByText('alice')).toBeInTheDocument()
    })
    expect(screen.getByText('轻量月付')).toBeInTheDocument()
    expect(screen.getAllByText('VIP').length).toBeGreaterThanOrEqual(2)
    expect(screen.getByText('7 天内到期')).toBeInTheDocument()
    expect(screen.getByText('从未拉取订阅')).toBeInTheDocument()
  })
})
