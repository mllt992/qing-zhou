import { afterEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ThemeProvider } from '@/contexts/ThemeContext'
import { ConfigProvider } from '@/contexts/ConfigContext'
import { ToastProvider } from '@/contexts/ToastContext'
import { AdminSettings } from '@/pages/admin/AdminSettings'

const config = { enabled: false, client_secret: '***', redirect_url: '', auto_register: false }
const settings = { update_github_token: '***', default_traffic: String(1024 ** 3), free_group_id: '7' }
function mount() {
  const calls: { path: string; body?: any }[] = []
  vi.stubGlobal('fetch', vi.fn(async (path: string, init?: RequestInit) => {
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    calls.push({ path, body })
    const data = path === '/api/admin/oauth2' ? { ...config, ...body, client_secret: '***' }
      : path === '/api/admin/settings' ? { ...settings, ...body }
      : path === '/api/admin/node-groups' ? [{ id: 7, name: '原分组' }, { id: 9, name: '新分组' }]
      : path.endsWith('/detect-node-host') ? { candidates: [{ value: '192.0.2.2', label: '测试候选', recommended: true }] } : []
    return new Response(JSON.stringify({ code: 0, data }))
  }))
  render(<ThemeProvider><ConfigProvider><ToastProvider><MemoryRouter><AdminSettings /></MemoryRouter></ToastProvider></ConfigProvider></ThemeProvider>)
  return calls
}
afterEach(() => vi.unstubAllGlobals())
it('修改 OAuth2 回调与自动注册并回显，保留已保存密钥', async () => {
  const calls = mount()
  fireEvent.click(await screen.findByRole('button', { name: 'OAuth2 登录' }))
  fireEvent.change(screen.getByLabelText('OAuth2 回调地址'), { target: { value: 'https://panel.fixture.invalid/api/auth/oauth2/callback' } })
  fireEvent.click(screen.getByRole('switch', { name: '允许 OAuth2 自动注册' }))
  fireEvent.click(screen.getByRole('button', { name: '保存 OAuth2' }))
  await waitFor(() => expect(calls.find(v => v.path === '/api/admin/oauth2' && v.body)?.body).toMatchObject({
    client_secret: '***', redirect_url: 'https://panel.fixture.invalid/api/auth/oauth2/callback', auto_register: true,
  }))
  expect(screen.getByRole('switch', { name: '允许 OAuth2 自动注册' })).toBeChecked()
})
it('检测到的节点地址只在手动保存后提交', async () => {
  const calls = mount()
  fireEvent.click(await screen.findByRole('button', { name: '访问地址' }))
  fireEvent.click(screen.getByRole('button', { name: '检测候选地址' }))
  fireEvent.click(await screen.findByRole('button', { name: '采用 192.0.2.2' }))
  expect(screen.getByLabelText('节点对外地址')).toHaveValue('192.0.2.2')
  expect(calls.some(v => v.body)).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: '保存设置' }))
  await waitFor(() => expect(calls.find(v => v.path === '/api/admin/settings' && v.body)?.body).toEqual({ node_host_override: '192.0.2.2' }))
})
it('更新凭据保持掩码，管理员可显式清空', async () => {
  const calls = mount()
  fireEvent.click(await screen.findByRole('button', { name: '版本来源' }))
  const input = screen.getByLabelText('GitHub 更新 Token')
  expect(input).toHaveValue('***')
  fireEvent.change(input, { target: { value: '' } })
  fireEvent.click(screen.getByRole('button', { name: '保存设置' }))
  await waitFor(() => expect(calls.find(v => v.path === '/api/admin/settings' && v.body)?.body).toEqual({ update_github_token: '' }))
})

it('新用户流量、免费分组及允许重置按后端字段提交', async () => {
  const calls = mount()
  const traffic = await screen.findByLabelText('新用户默认流量（GB）')
  expect(traffic).toHaveValue(1)
  fireEvent.change(traffic, { target: { value: '2.5' } })
  fireEvent.change(screen.getByLabelText('免费节点分组'), { target: { value: '9' } })
  fireEvent.click(screen.getByRole('switch', { name: '允许用户重置节点凭据' }))
  fireEvent.click(screen.getByRole('button', { name: '保存设置' }))
  await waitFor(() => expect(calls.find(v => v.path === '/api/admin/settings' && v.body)?.body).toEqual({
    default_traffic: String(2.5 * 1024 ** 3), free_group_id: '9', node_creds_reset_enabled: 'true',
  }))
})
