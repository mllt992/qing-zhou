import { afterEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ThemeProvider } from '@/contexts/ThemeContext'
import { ConfigProvider } from '@/contexts/ConfigContext'
import { ToastProvider } from '@/contexts/ToastContext'
import { AdminSettings } from '@/pages/admin/AdminSettings'

const config = { enabled: false, client_secret: '***', redirect_url: '', auto_register: false }
const settings = { telegram_custom_commands: JSON.stringify([{command:'contact', description:'联系客服', response:'你好 {{username}}'}]), tg_tpl_sub: '自定义 {{username}}', update_github_token: '***', default_traffic: String(1024 ** 3), free_group_id: '7' }
function mount() {
  const calls: { path: string; body?: any }[] = []
  vi.stubGlobal('fetch', vi.fn(async (path: string, init?: RequestInit) => {
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    calls.push({ path, body })
    const data = path === '/api/admin/oauth2' ? { ...config, ...body, client_secret: '***' }
      : path === '/api/admin/settings/default-templates' ? { telegram: [{ key: 'sub', name: '订阅模板', body: '默认 {{username}}' }] }
      : path === '/api/admin/settings' ? { ...settings, ...body }
      : path === '/api/admin/node-groups' ? [{ id: 7, name: '原分组' }, { id: 9, name: '新分组' }]
      : path.endsWith('/detect-node-host') ? { candidates: [{ value: '192.0.2.2', label: '测试候选', recommended: true }] } : []
    return new Response(JSON.stringify({ code: 0, data }))
  }))
  render(<ThemeProvider><ConfigProvider><ToastProvider><MemoryRouter><AdminSettings /></MemoryRouter></ToastProvider></ConfigProvider></ThemeProvider>)
  return calls
}
afterEach(() => vi.unstubAllGlobals())

it('回显历史指令与模板，拒绝内置指令，规范化后才写入', async () => {
  const calls = mount()
  fireEvent.click(await screen.findByRole('button', { name: 'Telegram 机器人' }))
  expect(screen.getByLabelText('指令名称')).toHaveValue('contact')
  expect(screen.getByLabelText('菜单说明')).toHaveValue('联系客服')
  expect(screen.getByLabelText('回复内容')).toHaveValue('你好 {{username}}')
  expect(screen.getByText('自定义 示例用户')).toBeVisible()
  fireEvent.change(screen.getByLabelText('指令名称'), { target: { value: '/HELP' } })
  fireEvent.click(screen.getByRole('button', { name: '保存设置' }))
  expect(await screen.findByText('/help 是内置指令，不能覆盖')).toBeVisible()
  expect(calls.some(v => v.body)).toBe(false)
  fireEvent.change(screen.getByLabelText('指令名称'), { target: { value: ' /Contact_2 ' } })
  fireEvent.click(screen.getByRole('button', { name: '恢复内置模板' }))
  fireEvent.click(screen.getByRole('button', { name: '保存设置' }))
  await waitFor(() => expect(calls.find(v => v.body)?.body).toEqual({
    telegram_custom_commands: JSON.stringify([{command:'contact_2',description:'联系客服',response:'你好 {{username}}'}]),
    tg_tpl_sub: '',
  }))
  expect(await screen.findByText('默认 示例用户')).toBeVisible()
  expect(calls.some(v => v.path.includes('/test-telegram'))).toBe(false)
})
