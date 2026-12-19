import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ThemeProvider } from '@/contexts/ThemeContext'
import { ConfigProvider } from '@/contexts/ConfigContext'
import { ToastProvider } from '@/contexts/ToastContext'
import { AdminContent } from '@/pages/admin/AdminContent'
import { AdminSettings } from '@/pages/admin/AdminSettings'
import { AdminThemePackages055 } from '@/pages/admin/AdminThemePackages055'

const ann = { id: 1, title: '维护通知', content: '预计维护', pinned: true, enabled: true, start_at: 1771234567, end_at: 1771234801 }
const help = { id: 2, category: '连接指南', title: '帮助页例文', sort_order: 83, published: true, content: '正文' }
const settings = { site_name: '原站点名称', smtp_host: 'host-locked', _env_keys: 'smtp_host', refund_mode: 'prorated' }
function fakeFetch({ rejectSettings = false } = {}) {
  const calls: { url: string; method: string; body?: any }[] = []
  vi.stubGlobal('fetch', vi.fn(async (key: string, init?: RequestInit) => {
    const url = String(key), method = init?.method || 'GET'
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    calls.push({ url, method, body })
    const reply = (data: any, status = 200) => new Response(JSON.stringify({ code: status === 200 ? 0 : 1, data, message: 'mock' }), { status })
    if (url === '/api/admin/settings') return rejectSettings ? reply(null,503) : reply({ ...settings, ...body })
    if (url === '/api/admin/announcements') return reply([ann])
    if (url === '/api/admin/help') return reply([help])
    if (url === '/api/admin/help/2/revisions') return reply({items:[{ id: 22, title: '历史标题', category: '连接指南', recorded_at: 1771234567, published: false }], next_before: 0})
    if (url === '/api/admin/help/2/revisions/22') return reply({ id: 22, title: '历史标题', category: '连接指南', recorded_at: 1771234567, published: false, content: '历史正文不可替换现行正文' })
    if (url.startsWith('/api/admin/manual-notifications/users')) return reply([{ id: 7, username: '唯一接收人' }])
    if (url === '/api/admin/manual-notifications/vars') return reply([{ key: 'username', desc: '用户名' }])
    if (url === '/api/admin/themes') return reply({ installed: [{ id: 'ocean', name: '海湾主题', version: '1.0.0', verified: false }] })
    if (url === '/api/admin/settings/default-templates') return reply({ email: [] })
    return reply([])
  }))
  return calls
}

const wrap = (ui: React.ReactNode, url='/admin/content') => render(<ThemeProvider><ConfigProvider><ToastProvider><MemoryRouter initialEntries={[url]}>{ui}</MemoryRouter></ToastProvider></ConfigProvider></ThemeProvider>)
afterEach(() => vi.unstubAllGlobals())

describe('v0.5.5 内容与系统契约', () => {
  it('公告修改保留秒级生效时间和置顶，不误清空字段', async () => {
    const calls = fakeFetch()
    wrap(<AdminContent />)
    fireEvent.click(await screen.findByRole('button', { name: '编辑公告 维护通知' }))
    fireEvent.change(screen.getByLabelText('标题'), { target: { value: '修改标题' } })
    fireEvent.click(screen.getByRole('button', { name: '保存', exact: true }))
    await waitFor(() => expect(calls.find((v) => v.method === 'PUT' && v.url === '/api/admin/announcements/1')?.body).toEqual({
      title: '修改标题', content: ann.content, enabled: true, pinned: true, start_at: ann.start_at, end_at: ann.end_at,
    }))
  })
  it('帮助正文更新保留原排序', async () => {
    const calls = fakeFetch()
    wrap(<AdminContent />, '/admin/help')
    fireEvent.click(await screen.findByRole('button', { name: '编辑', exact: true }))
    fireEvent.change(screen.getByLabelText('正文（支持 Markdown）'), { target: { value: '已更新正文' } })
    fireEvent.click(screen.getByRole('button', { name: '保存并发布', exact: true }))
    await waitFor(() => expect(calls.find((v) => v.method === 'PUT' && v.url === '/api/admin/help/2')?.body?.sort_order).toEqual(83))
  })
  it('章节内创建默认草稿，历史可查看且返回后仍显示现行正文', async () => {
    fakeFetch()
    wrap(<AdminContent />, '/admin/help')
    fireEvent.click(await screen.findByRole('button', { name: '在连接指南新建文档' }))
    expect(screen.getByLabelText('章节')).toHaveValue('连接指南')
    expect(screen.getByRole('switch', { name: '发布给用户' })).not.toBeChecked()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    fireEvent.click(screen.getByRole('button', { name: '版本历史' }))
    fireEvent.click(await screen.findByRole('button', { name: /历史标题/ }))
    expect(await screen.findByText('历史正文不可替换现行正文')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '返回正文' }))
    expect(screen.getByText('正文', { exact: true })).toBeVisible()
  })
  it('定时通知核对本地时间和明确选择的接收人，再提交时间戳', async () => {
    const calls = fakeFetch()
    wrap(<AdminContent />, '/admin/manual-notifications')
    fireEvent.click(await screen.findByRole('button', { name: '新建通知' }))
    fireEvent.change(screen.getByLabelText('标题'), { target: { value: '定时测试' } })
    fireEvent.change(screen.getByLabelText('正文（支持 Markdown）'), { target: { value: '不实际发送' } })
    fireEvent.click(await screen.findByRole('checkbox', { name: '唯一接收人' }))
    fireEvent.change(screen.getByLabelText('发送时间'), { target: { value: 'scheduled' } })
    const future = new Date(Date.now() + 3600000)
    const localDate = new Date(future.getTime() - future.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
    fireEvent.change(screen.getByLabelText('计划发送时间（本地时间）'), { target: { value: localDate } })
    fireEvent.click(screen.getByRole('button', { name: '核对接收范围' }))
    expect(calls.some(c => c.method === 'POST' && c.url === '/api/admin/manual-notifications')).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: '确认排期' }))
    await waitFor(() => expect(calls.find(c => c.method === 'POST' && c.url === '/api/admin/manual-notifications')?.body).toMatchObject({
      scheduled_at: Math.floor(Date.parse(localDate) / 1000), target_type: 'selected', user_ids: [7], channel: 'in_app',
    }))
  })
  it('先核对接收范围再发送，指定用户不变成全部用户', async () => {
    const calls = fakeFetch()
    wrap(<AdminContent />, '/admin/manual-notifications')
    fireEvent.click(await screen.findByRole('button', { name: '新建通知' }))
    fireEvent.change(screen.getByLabelText('标题'), { target: { value: '提醒标题' } })
    fireEvent.change(screen.getByLabelText('正文（支持 Markdown）'), { target: { value: '内容' } })
    fireEvent.click(await screen.findByRole('checkbox', { name: '唯一接收人' }))
    fireEvent.click(screen.getByRole('button', { name: '核对接收范围' }))
    expect(calls.some((v) => v.method === 'POST' && v.url === '/api/admin/manual-notifications')).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: '确认发送' }))
    await waitFor(() => expect(calls.find((v) => v.method === 'POST' && v.url === '/api/admin/manual-notifications')?.body).toMatchObject({ target_type: 'selected', user_ids: [7] }))
  })
  it('只提交改动并禁止修改运行环境锁定值', async () => {
    const calls = fakeFetch()
    wrap(<AdminSettings />)
    fireEvent.change(await screen.findByLabelText('站点名称'), { target: { value: '新站点名称' } })
    fireEvent.click(screen.getByRole('button', { name: '保存设置' }))
    await waitFor(() => expect(calls.find((v) => v.method === 'PUT' && v.url === '/api/admin/settings')?.body).toEqual({ site_name: '新站点名称' }))
    fireEvent.click(screen.getByRole('button', { name: 'SMTP 邮件' }))
    expect(screen.getByDisplayValue('host-locked')).toBeDisabled()
  })
  it('读取设置失败时不写入空配置', async () => {
    const calls = fakeFetch({ rejectSettings: true })
    wrap(<AdminSettings />)
    await screen.findByText(/读取系统设置失败/)
    expect(screen.getByRole('button', { name: '保存设置' })).toBeDisabled()
    expect(calls.some((v) => v.method === 'PUT' && v.url === '/api/admin/settings')).toBe(false)
  })
  it('未验证主题在明确确认前不请求启用；确认走服务器 API', async () => {
    const calls = fakeFetch()
    wrap(<AdminThemePackages055 />)
    fireEvent.click(await screen.findByRole('button', { name: '设为站点默认' }))
    expect(calls.some((v) => v.method === 'POST' && v.url === '/api/admin/themes/activate')).toBe(false)
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText(/尚未通过官方目录签名验证/)).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: '确认' }))
    await waitFor(() => expect(calls.find((v) => v.method === 'POST' && v.url === '/api/admin/themes/activate')?.body).toEqual({ id: 'ocean', version: '1.0.0', confirm: true }))
  })
})
