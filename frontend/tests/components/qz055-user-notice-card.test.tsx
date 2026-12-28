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

it('keeps the current page on failure and finds the oldest unread item without marking other pages', async () => {
  let failed = false
  let read = false
  let all = false
  const first = {...inbox[0],id:101,title:'近期通知',read_at:1771234200}
  const old = {...inbox[0],id:1,title:'早期通知',content:'工单的完整回复'}
  vi.stubGlobal('fetch', vi.fn(async (url:string, opts?:RequestInit) => {
    if (url === '/api/user/notifications?before_id=2' && !failed) {
      failed = true
      return new Response(JSON.stringify({msg:'加载下一页失败'}),{status:503})
    }
    if (url.endsWith('/read')) {
      const body = JSON.parse(String(opts?.body))
      if (body.all) all=true
      if (body.ids?.[0]===1) read=true
    }
    const data = url.endsWith('/announcements') ? [] :
      url.endsWith('/read') ? {unread_count:all?0:1} :
      url.includes('?') ? {items:all ? [] : [old],unread_count:all ? 0 : 1,has_more:false} :
      {items:[first],unread_count:1,has_more:true,next_before_id:2}
    return new Response(JSON.stringify({data}))
  }))
  render(<MemoryRouter><ToastProvider><UserNotices /></ToastProvider></MemoryRouter>)
  const user=userEvent.setup()
  await user.click(await screen.findByRole('button',{name:/站内通知/}))
  await user.click(screen.getByRole('button',{name:'下一页'}))
  expect(await screen.findByText('加载下一页失败')).toBeVisible()
  expect(screen.getByText('近期通知')).toBeVisible()
  await user.click(screen.getByRole('button',{name:'下一页'}))
  expect(await screen.findByText('早期通知')).toBeVisible()
  await user.click(screen.getByRole('button',{name:'上一页'}))
  expect(await screen.findByText('近期通知')).toBeVisible()
  await user.click(screen.getByRole('button',{name:'仅看未读'}))
  await user.click(await screen.findByRole('button',{name:'查看详情：早期通知'}))
  expect(await screen.findByRole('dialog',{name:'早期通知'})).toHaveTextContent('工单的完整回复')
  await user.keyboard('{Escape}')
  expect(read).toBe(true)
  expect(screen.getByText(/第 1 页 · 未读 1/)).toBeVisible()
  await user.click(screen.getByRole('button',{name:'全部已读'}))
  expect(screen.getByText(/未加载的历史通知/)).toBeVisible()
  expect(all).toBe(false)
  await user.click(screen.getByRole('button',{name:'全部标为已读'}))
  expect(all).toBe(true)
  expect(await screen.findByText(/第 1 页 · 未读 0/)).toBeVisible()
},20000)
