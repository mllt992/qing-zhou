import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import userEvent from '@testing-library/user-event'
import { ToastProvider } from '@/contexts/ToastContext'
import { UserNotices } from '@/pages/user/UserNotices'

const external = 'https://example.test/' + 'a'.repeat(850)
const longTitle = '使用说明'
const shortTitle = '售后'
const inboxTitle = '账单进度'
const tail = '完整正文结尾'
const announce = [
  { id: 21, title: longTitle, content: `# 标题\n\n[查看文档](${external})\n\n${'说明段落，'.repeat(65)}\n\n${tail}`, pinned: true, read: false, created_at: 1771234000 },
  { id: 22, title: shortTitle, content: '**工作日处理**', read: true, created_at: 1771234000 },
]
const inbox = [
  { id: 33, title: inboxTitle, content: '**结果已更新**\n\n' + external, category: 'refund', read_at: 0, created_at: 1771234200 },
]
function setup(url = '/notices') {
  const requests: { path: string; method: string; body?: unknown }[] = []
  vi.stubGlobal('fetch', vi.fn(async (key: string, opts?: RequestInit) => {
    const path = String(key)
    requests.push({ path, method: opts?.method || 'GET', body: typeof opts?.body === 'string' ? JSON.parse(opts.body) : undefined })
    const data = path === '/api/user/announcements' ? { announcements: announce }
      : path === '/api/user/notifications' ? { items: inbox, unread_count: 1 }
      : path === '/api/user/tickets' ? { items: [] }
      : {}
    return new Response(JSON.stringify({ code: 0, data }), { status: 200 })
  }))
  render(<MemoryRouter initialEntries={[url]}><ToastProvider><UserNotices /></ToastProvider></MemoryRouter>)
  return { requests, user: userEvent.setup() }
}
afterEach(() => vi.unstubAllGlobals())

describe('User notices summary and detail', () => {
  it('gives short and long announcements the same keyboard-accessible detail without raw link markup', async () => {
    const { requests, user } = setup()
    const card = await screen.findByRole('article', { name: longTitle })
    expect(card).toHaveTextContent('查看文档')
    expect(card).not.toHaveTextContent('[查看文档]')
    expect(card).not.toHaveTextContent('https://example.test/')
    expect(card).not.toHaveTextContent(tail)
    const opener = within(card).getByRole('button', { name: '查看详情：' + longTitle })
    opener.focus()
    await user.keyboard('{Enter}')
    const details = await screen.findByRole('dialog', { name: longTitle })
    expect(within(details).getByRole('link', { name: '查看文档' })).toHaveAttribute('href', external)
    expect(within(details).getByText(tail)).toBeVisible()
    await user.keyboard('{Escape}')
    expect(opener).toHaveFocus()
    await user.click(screen.getByRole('button', { name: '查看详情：' + shortTitle }))
    expect(within(screen.getByRole('dialog', { name: shortTitle })).getByText('工作日处理')).toBeVisible()
    expect(requests.some(r => r.method !== 'GET')).toBe(false)
  })

  it('opens in-app detail and preserves the existing per-item read action', async () => {
    const { requests, user } = setup()
    await user.click(await screen.findByRole('button', { name: /站内通知/ }))
    const card = screen.getByRole('article', { name: inboxTitle })
    expect(card).toHaveTextContent('未读')
    expect(card).toHaveTextContent('结果已更新')
    expect(card).not.toHaveTextContent('**结果已更新**')
    await user.click(within(card).getByRole('button', { name: '查看详情：' + inboxTitle }))
    const dialog = screen.getByRole('dialog', { name: inboxTitle })
    expect(within(dialog).getByText('结果已更新')).toBeVisible()
    await waitFor(() => expect(requests.filter(({ method }) => method === 'POST')).toEqual([
      { path: '/api/user/notifications/read', method: 'POST', body: { ids: [33] } },
    ]))
    await user.click(within(dialog).getByRole('button', { name: '返回列表' }))
    await waitFor(() => expect(card).not.toHaveTextContent('未读'))
  })
})

it('opens the requested active announcement directly without marking unrelated notices', async () => {
  const { requests, user } = setup('/notices?announcement=22')
  const dialog = await screen.findByRole('dialog', { name: shortTitle })
  expect(within(dialog).getByText('工作日处理')).toBeVisible()
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(requests.every(request => request.method === 'GET')).toBe(true)
})
