import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { ToastProvider } from '@/contexts/ToastContext'
import { AdminContent } from '@/pages/admin/AdminContent'

const url = 'https://example.test/' + 'a'.repeat(700)
const title = '站点维护公告'
const lastLine = '末尾的确认信息只应出现在完整正文。'
const content = `维护说明，影响范围与恢复时间。\n\n[访问维护说明](${url})\n\n${'长正文用于验证摘要。'.repeat(70)}\n\n${lastLine}`
const announcement = { id: 5, title, content, enabled: true, pinned: false, created_at: 1771234000, start_at: 1771234100, end_at: 1771234600 }

function setup() {
  const requests: { path: string; method: string; json?: unknown }[] = []
  vi.stubGlobal('fetch', vi.fn(async (key: string, options?: RequestInit) => {
    const path = String(key)
    const method = options?.method || 'GET'
    requests.push({ path, method, json: typeof options?.body === 'string' ? JSON.parse(options.body) : undefined })
    const data = path === '/api/admin/announcements' ? [announcement]
      : path === '/api/admin/settings/default-templates' ? { email: [] }
      : path === '/api/admin/settings' ? {}
      : path === '/api/admin/tickets' ? { items: [], counts: {} }
      : []
    return new Response(JSON.stringify({ code: 0, data }), { status: 200 })
  }))
  render(<ToastProvider><MemoryRouter initialEntries={['/admin/content']}><AdminContent /></MemoryRouter></ToastProvider>)
  return { requests, user: userEvent.setup() }
}

afterEach(() => vi.unstubAllGlobals())

describe('Admin announcement cards', () => {
  it('keeps the list compact and opens the complete markdown body by keyboard', async () => {
    const { user, requests } = setup()
    const card = await screen.findByRole('article', { name: title })
    expect(card).toHaveTextContent('维护说明，影响范围与恢复时间。')
    expect(card).not.toHaveTextContent(lastLine)
    expect(card).not.toHaveTextContent(url)
    const more = within(card).getByRole('button', { name: '查看详情：' + title })
    more.focus()
    await user.keyboard('{Enter}')
    const dialog = await screen.findByRole('dialog', { name: title })
    expect(within(dialog).getByText(lastLine)).toBeVisible()
    expect(within(dialog).getByRole('link', { name: '访问维护说明' })).toHaveAttribute('href', url)
    expect(requests.some((r) => r.method !== 'GET')).toBe(false)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(more).toHaveFocus()
  })

  it('opens editing in the same drawer and preserves the API-backed actions', async () => {
    const { user, requests } = setup()
    const card = await screen.findByRole('article', { name: title })
    await user.click(within(card).getByRole('button', { name: '查看详情：' + title }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '编辑公告' }))
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    const editor = screen.getByRole('dialog', { name: '编辑公告' })
    expect(within(editor).getByLabelText('正文（支持 Markdown）')).toHaveValue(content)
    await user.click(within(editor).getByRole('button', { name: '返回列表' }))
    const pin = within(card).getByRole('button', { name: '置顶公告 ' + title })
    await user.click(pin)
    expect(requests).toContainEqual({ path: '/api/admin/announcements/5', method: 'PUT', json: { ...announcement, pinned: true } })
    expect(within(card).getByRole('button', { name: '删除公告 ' + title })).toBeEnabled()
    expect(screen.getByRole('button', { name: '新建公告' })).toBeEnabled()
  })
})
