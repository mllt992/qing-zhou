import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ToastProvider } from '@/contexts/ToastContext'
import { UserSub } from '@/pages/user/UserSub'
import { UserOrders } from '@/pages/user/UserOrders'
import { UserShop } from '@/pages/user/UserShop'
import { AdminOverview } from '@/pages/admin/AdminOverview'
import { AdminServers } from '@/pages/admin/AdminServers'

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 1, username: 'tester', points: 999 }, fetchMe: vi.fn() }),
}))

const json = (data: unknown, status = 200, msg = '模拟失败') =>
  new Response(JSON.stringify({ code: status === 200 ? 0 : status, data, msg }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('Issue regressions (#173, #174, #175, #176)', () => {
  it('#173 UserSub shows error states instead of empty states when plans/nodes fail', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string) => {
      const url = String(input)
      if (url === '/api/user/subscription') return json({ url: 'https://panel.example/sub/tok', formats: {} })
      if (url === '/api/user/plans') return json(null, 503, '套餐服务超时')
      if (url === '/api/user/nodes') return json(null, 503, '节点服务超时')
      return json([])
    }))

    render(<MemoryRouter><ToastProvider><UserSub /></ToastProvider></MemoryRouter>)

    expect(await screen.findByText('套餐服务超时')).toBeVisible()
    expect(await screen.findByText('节点服务超时')).toBeVisible()
    expect(screen.queryByText('暂无有效套餐')).not.toBeInTheDocument()
    expect(screen.queryByText('暂无匹配节点')).not.toBeInTheDocument()
  })

  it('#174 UserOrders renders authoritative server full-history totals beyond 100 orders', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string) => {
      const url = String(input)
      if (url.startsWith('/api/user/orders?')) {
        return json({
          orders: [{ id: 105, name: '轻舟月付', type: 'plan', price_points: 100, status: 'success', created_at: 1700000000 }],
          total: 105,
          page: 1,
          page_size: 10,
          summary: {
            total_orders: 105,
            paid_orders: 103,
            total_spend: 12500,
            refunded_orders: 2,
            total_refunded: 120,
            last_30d_orders: 5,
            last_30d_spend: 500,
          },
        })
      }
      return json([])
    }))

    render(<MemoryRouter><ToastProvider><UserOrders /></ToastProvider></MemoryRouter>)

    expect(await screen.findByText('累计消费 12500 积分')).toBeVisible()
    expect(screen.getByText('订单总数 105 单')).toBeVisible()
    expect(screen.getByText('全量历史汇总')).toBeVisible()
  })

  it('#175 UserShop displays server-confirmed queued entitlement status after purchase', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input)
      if (url === '/api/user/packages') {
        return json([{ id: 7, name: '旗舰月付', type: 'plan', price_points: 100, duration_days: 30, traffic_bytes: 10 << 30, stock: -1 }])
      }
      if (url === '/api/user/plans') return json(null, 503, '读取套餐失败')
      if (url === '/api/user/purchase' && init?.method === 'POST') {
        return json({ order_id: 88, points: 899, entitlement_status: 'queued', plan_id: 9 })
      }
      return json([])
    }))

    render(<MemoryRouter><ToastProvider><UserShop /></ToastProvider></MemoryRouter>)

    expect(await screen.findByText('预计生效/排队状态待确认，以订单结果为准')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '旗舰月付 购买' }))
    fireEvent.click(await screen.findByRole('button', { name: '确认支付' }))

    expect(await screen.findByText(/订单 #88.*已进入排队/)).toBeVisible()
  })

  it('#176 AdminOverview renders core KPIs without waiting for slow secondary endpoints or analysis catalogs', async () => {
    const called: string[] = []
    vi.stubGlobal('fetch', vi.fn((input: string) => {
      const url = String(input)
      called.push(url)
      if (url.startsWith('/api/admin/stats/overview')) {
        return Promise.resolve(json({ total_users: 42, active_users: 30, online: 5, total_traffic: 1024, period: { traffic: 512, orders: 3, revenue: 300 } }))
      }
      // Simulate slow distribution / packages endpoints that never resolve immediately
      return new Promise(() => {})
    }))

    render(<MemoryRouter><ToastProvider><AdminOverview /></ToastProvider></MemoryRouter>)

    await waitFor(() => expect(screen.getByText(/42/)).toBeVisible())
    // Analysis-tab catalogs must NOT be requested on initial overview load
    expect(called.some((u) => u.includes('/api/admin/stats/usage/users'))).toBe(false)
    expect(called.some((u) => u.includes('/api/admin/stats/usage/packages'))).toBe(false)
  })

  it('#224 AdminServers pauses background diagnostic polling when tab is hidden and refreshes when visible', async () => {
    vi.useFakeTimers()
    let visibility: DocumentVisibilityState = 'visible'
    const originalDescriptor = Object.getOwnPropertyDescriptor(document, 'visibilityState')
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    })
    let syncCalls = 0
    vi.stubGlobal('fetch', vi.fn(async (input: string) => {
      const url = String(input)
      if (url.includes('/api/admin/sb/sync-status')) {
        syncCalls += 1
        return json({})
      }
      if (url.includes('/api/admin/nodes/singbox')) return json({})
      if (url.includes('/api/admin/monitor/dashboard')) return json({})
      if (url.includes('/api/admin/relay-metering')) return json({})
      return json([])
    }))

    try {
      render(<MemoryRouter><ToastProvider><AdminServers /></ToastProvider></MemoryRouter>)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10)
      })
      const initialCalls = syncCalls
      expect(initialCalls).toBeGreaterThanOrEqual(1)

      // Hide tab and advance 15s (3 intervals) — must not poll.
      visibility = 'hidden'
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'))
        await vi.advanceTimersByTimeAsync(15000)
      })
      expect(syncCalls).toBe(initialCalls)

      // Restore visibility — must immediately refresh once.
      visibility = 'visible'
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'))
        await vi.advanceTimersByTimeAsync(10)
      })
      expect(syncCalls).toBe(initialCalls + 1)
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(document, 'visibilityState', originalDescriptor)
      }
      vi.useRealTimers()
    }
  })
})
