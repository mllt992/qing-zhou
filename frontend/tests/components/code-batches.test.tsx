import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { ToastProvider } from '@/contexts/ToastContext'
import { BatchActions } from '@/pages/admin/CodeBatchActions'
import { UserOrders } from '@/pages/user/UserOrders'
import { apiDownload, apiPost } from '@/api'

vi.mock('@/api', () => ({
  apiDownload: vi.fn(async () => {}),
  apiPost: vi.fn(),
  apiGet: vi.fn(async (url: string) => url.includes('refund-requests') ? [] : {
    orders: [{ id: 3, name: '示例套餐', type: 'plan', status: 'refunded', price_points: 300, refunded_points: 120, created_at: 1800000000 }],
    total: 42,
  }),
}))

afterEach(() => vi.clearAllMocks())

describe('commerce exports', () => {
  it.each(['reg', 'point'] as const)('confirms the whole %s batch, allows retry and reports the actual count', async kind => {
    const ui = userEvent.setup()
    const refresh = vi.fn()
    vi.mocked(apiPost).mockRejectedValueOnce(new Error('重试停用')).mockResolvedValueOnce({ disabled: 8 })
    render(<ToastProvider><BatchActions kind={kind} id={37} onDisabled={refresh} /></ToastProvider>)
    await ui.click(screen.getByRole('button', { name: /管理.*批次 #37/ }))
    expect(screen.getByText(/本批次所有页面/)).toBeVisible()
    await ui.click(screen.getByRole('button', { name: /导出.* CSV/ }))
    expect(apiDownload).toHaveBeenCalledWith(`/api/admin/code-batches/${kind}/37/export`, expect.any(String))
    await ui.click(screen.getByRole('button', { name: '停用此批次' }))
    await ui.click(screen.getByRole('button', { name: '取消' }))
    expect(apiPost).not.toHaveBeenCalled()
    await ui.click(screen.getByRole('button', { name: '停用此批次' }))
    await ui.click(screen.getByRole('button', { name: '确认停用此批次' }))
    expect(await screen.findByText('重试停用')).toBeVisible()
    expect(refresh).not.toHaveBeenCalled()
    await ui.click(screen.getByRole('button', { name: '确认停用此批次' }))
    expect(apiPost).toHaveBeenCalledWith(`/api/admin/code-batches/${kind}/37/disable`, { confirm: true })
    expect(refresh).toHaveBeenCalledOnce()
    expect(await screen.findByText(/实际停用 8 条/)).toBeVisible()
  })

  it('exports the same order filters without page boundaries', async () => {
    const ui = userEvent.setup()
    render(<MemoryRouter><ToastProvider><UserOrders embedded /></ToastProvider></MemoryRouter>)
    await ui.type(await screen.findByRole('searchbox', { name: /搜索套餐或订单号/ }), '#3')
    await waitFor(() => expect(screen.getByRole('button', { name: '导出筛选结果 CSV' })).toBeEnabled())
    await ui.click(screen.getByRole('button', { name: '导出筛选结果 CSV' }))
    expect(apiDownload).toHaveBeenCalledWith('/api/user/orders/export?q=%233', 'orders.csv')
  })
})
