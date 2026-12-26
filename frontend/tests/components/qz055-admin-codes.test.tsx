import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { ToastProvider } from '@/contexts/ToastContext'
import { AdminCodes } from '@/pages/admin/AdminCodes'

vi.setConfig({ testTimeout: 20000 })
const json = (data: unknown, status = 200) => new Response(JSON.stringify({ code: 0, data, msg: '注册码读取失败' }), { status })
const point = (id: number) => ({ id, hint: '尾号' + id, points: 20, status: 'unused', expires_at: 1800000000 })
function setup({ regError = false, cursor = false } = {}) {
  const requests: Array<{ url: URL; body?: any }> = []
  const clipboard = vi.fn(async (_text: string) => {})
  const ui = userEvent.setup()
  Object.defineProperty(navigator.clipboard, 'writeText', { configurable: true, value: clipboard })
  let issued = false
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    requests.push({ url, body: init?.body && JSON.parse(String(init.body)) })
    if (url.pathname === '/api/admin/point-codes/generate') {
      issued = true
      return json({ codes: [{ ...point(101), code: 'FRESH-SAFE-FIXTURE' }] })
    }
    if (url.pathname === '/api/admin/reg-codes/generate') return json({ codes: ['REG-FIXTURE'] })
    if (url.pathname === '/api/admin/point-codes') {
      if (cursor && url.searchParams.get('before') === '101') return json([point(100)])
      if (cursor) return json(Array.from({ length: 100 }, (_, i) => point(200 - i)))
      return json(issued ? [point(101)] : [point(1)])
    }
    if (url.pathname === '/api/admin/reg-codes') {
      if (regError) return json(null, 403)
      const query = url.searchParams.get('q')
      if (query === 'old') {
        await new Promise(resolve => setTimeout(resolve, 650))
        return json({ items: [{ id: 3, note: '旧结果' }], total: 1 })
      }
      if (query === 'new') return json({ items: [{ id: 5, note: '新结果' }], total: 1 })
      const id = url.searchParams.get('page') === '2' ? 1 : 21
      return json({ items: [{ id, code: 'REG-FIXTURE', note: '记录' + id }], total: 21 })
    }
    if (url.pathname === '/api/admin/reg-codes/1/uses') {
      return json({ items: [{ user_id: 18, username: '核销账号' + url.searchParams.get('page') }], total: 10000 })
    }
    if (url.pathname === '/api/admin/user-groups') return json([{ id: 18, name: '内测组' }])
    return json({})
  }))
  render(<ToastProvider><MemoryRouter><AdminCodes /></MemoryRouter></ToastProvider>)
  return { ui, requests, clipboard }
}
afterEach(() => vi.unstubAllGlobals())

describe('AdminCodes Go response contracts and history', () => {
  it('keeps the tab usable on another-tab failure, and preserves group ids and unlimited count', async () => {
    const { ui, requests } = setup({ regError: true })
    expect(await screen.findByText(/尾号1.*不可恢复/)).toBeVisible()
    expect(screen.queryByText('注册码读取失败')).not.toBeInTheDocument()
    expect(requests.some(r => r.url.pathname === '/api/admin/reg-codes')).toBe(false)
    await ui.click(screen.getByRole('tab', { name: '注册码' }))
    expect(await screen.findByText('注册码读取失败')).toBeVisible()
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument()
    await ui.click(screen.getByRole('button', { name: '批量签发' }))
    await ui.type(screen.getByRole('searchbox', { name: /查找用户组/ }), '内测')
    const uses = screen.getByRole('spinbutton', { name: /可用次数/ })
    await ui.clear(uses)
    await ui.type(uses, '0')
    await ui.click(await screen.findByRole('checkbox', { name: '内测组' }))
    expect(screen.getByText(/已选 1 个/)).toBeVisible()
    await ui.click(screen.getByRole('button', { name: '确认签发' }))
    await waitFor(() => expect(requests.find((r) => r.url.pathname === '/api/admin/reg-codes/generate')?.body).toMatchObject({ max_uses: 0, group_ids: [18] }))
  })

  it('requests bounded registration pages and only loads usage snapshots on demand', async () => {
    const { ui, requests } = setup()
    await ui.click(screen.getByRole('tab', { name: '注册码' }))
    expect(await screen.findByText('记录21')).toBeVisible()
    await ui.click(screen.getByRole('button', { name: '下一页' }))
    expect(await screen.findByText('记录1')).toBeVisible()
    expect(requests.filter(r => r.url.pathname === '/api/admin/reg-codes').map(r => r.url.searchParams.get('page_size'))).toEqual(['20', '20'])
    expect(requests.some(r => r.url.pathname.endsWith('/uses'))).toBe(false)
    await ui.click(screen.getByRole('button', { name: '使用记录' }))
    expect(await screen.findByText('核销账号1')).toBeVisible()
    await ui.click(within(screen.getByRole('dialog')).getByRole('button', { name: '下一页' }))
    expect(await screen.findByText('核销账号2')).toBeVisible()
    await ui.keyboard('{Escape}')
    expect(screen.getByText('记录1')).toBeVisible()
  })

  it('ignores a delayed search response even when the fetch mock ignores abort', async () => {
    const { ui, requests } = setup()
    await ui.click(screen.getByRole('tab', { name: '注册码' }))
    const search = screen.getByLabelText('搜索注册码')
    await ui.type(search, 'old')
    await waitFor(() => expect(requests.some(r => r.url.searchParams.get('q') === 'old')).toBe(true))
    await ui.clear(search)
    await ui.type(search, 'new')
    expect(await screen.findByText('新结果')).toBeVisible()
    await new Promise(resolve => setTimeout(resolve, 700))
    expect(screen.queryByText('旧结果')).not.toBeInTheDocument()
    expect(screen.getByText('新结果')).toBeVisible()
  })

  it('uses regular next-page navigation for the cursor and never reports first 100 as total', async () => {
    const { ui, requests } = setup({ cursor: true })
    const pageSize = await screen.findByRole('combobox', { name: '每页条数' })
    expect(screen.getByText(/已载入 100 条.*总数未知/)).toBeVisible()
    await ui.selectOptions(pageSize, '100')
    await ui.click(screen.getByRole('button', { name: '下一页' }))
    expect(await screen.findByText(/第 2 \/ 2 页 · 共 101 条/)).toBeVisible()
    expect(requests.some((r) => r.url.searchParams.get('before') === '101')).toBe(true)
    expect(screen.getByText(/尾号100.*不可恢复/)).toBeVisible()
    await ui.click(screen.getByRole('button', { name: '上一页' }))
    expect(await screen.findByText(/第 1 \/ 2 页 · 共 101 条/)).toBeVisible()
  })

  it('restores the keyboard trigger, filter, page and selection on ordinary cancellation', async () => {
    const { ui } = setup({ cursor: true })
    await ui.type(await screen.findByLabelText('搜索已载入记录'), '尾号')
    await ui.click(screen.getByRole('button', { name: '下一页' }))
    const selection = await screen.findByLabelText('选择积分码 #180')
    await ui.click(selection)
    const trigger = screen.getByRole('button', { name: '批量签发' })
    trigger.focus()
    await ui.keyboard('{Enter}')
    expect(await screen.findByRole('dialog')).toBeVisible()
    await ui.keyboard('{Escape}')
    await waitFor(() => expect(trigger).toHaveFocus())
    expect(screen.getByLabelText('搜索已载入记录')).toHaveValue('尾号')
    expect(screen.getByLabelText('选择积分码 #180')).toBeChecked()
  })

  it('handles generated point-code objects with per-row show/copy and no persistence', async () => {
    const { ui, clipboard } = setup()
    expect(await screen.findByText(/尾号1.*不可恢复/)).toBeVisible()
    await ui.click(screen.getByRole('button', { name: '批量签发' }))
    await ui.click(screen.getByRole('button', { name: '确认签发' }))
    const table = await screen.findByRole('table')
    await ui.click(await within(table).findByRole('button', { name: '复制积分码' }))
    expect(clipboard).toHaveBeenCalledWith('FRESH-SAFE-FIXTURE')
    expect(within(table).queryByText('FRESH-SAFE-FIXTURE')).not.toBeInTheDocument()
    await ui.click(within(table).getByRole('button', { name: '显示积分码' }))
    expect(within(table).getByText('FRESH-SAFE-FIXTURE')).toBeVisible()
    expect(JSON.stringify(localStorage)).not.toContain('FRESH-SAFE-FIXTURE')
    await ui.click(screen.getByRole('button', { name: '批量签发' }))
    expect(screen.getByText(/请先复制或导出/)).toBeVisible()
    await ui.keyboard('{Escape}')
    expect(screen.getByText('FRESH-SAFE-FIXTURE')).toBeVisible()
    await ui.click(screen.getByRole('button', { name: '关闭明文结果' }))
    await ui.click(screen.getByRole('button', { name: '已保存，关闭明文' }))
    expect(screen.queryByText('FRESH-SAFE-FIXTURE')).not.toBeInTheDocument()
  })
})
