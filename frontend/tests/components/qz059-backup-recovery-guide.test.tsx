import { afterEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ThemeProvider } from '@/contexts/ThemeContext'
import { ConfigProvider } from '@/contexts/ConfigContext'
import { ToastProvider } from '@/contexts/ToastContext'
import { AdminSettings } from '@/pages/admin/AdminSettings'

function mount(recovery: unknown) {
  const calls: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push(init?.method || 'GET')
    const data = url === '/api/admin/backups/config' ? { config: {}, recovery } : url === '/api/admin/settings' ? {} : []
    return new Response(JSON.stringify({ code: 0, data }))
  }))
  render(<ThemeProvider><ConfigProvider><ToastProvider><MemoryRouter><AdminSettings /></MemoryRouter></ToastProvider></ConfigProvider></ThemeProvider>)
  return calls
}
afterEach(() => vi.unstubAllGlobals())

it('按真实备份契约显示归档风险和范围，不产生写入操作', async () => {
  const calls = mount({ enabled: true, format: 'tar.gz', encrypted: false, sources: [
    { path: '/fixture/panel.env' }, { path: '/fixture/optional.pem', optional: true },
  ] })
  fireEvent.click(await screen.findByRole('button', { name: '备份与恢复' }))
  const guide = within(screen.getByRole('complementary', { name: '备份恢复指引' }))
  expect(guide.getByText(/未额外加密/)).toBeVisible()
  expect(guide.getByText('/fixture/panel.env')).toBeVisible()
  expect(guide.getByText(/可选，缺失会记入清单/)).toBeVisible()
  expect(guide.getByText(/不会执行恢复或覆盖数据库/)).toBeVisible()
  expect(guide.queryByRole('button')).not.toBeInTheDocument()
  expect(calls.every(method => method === 'GET')).toBe(true)
})
it('区分仅数据库快照和灾备清单不可用', async () => {
  const first = mount({ enabled: false, format: 'db', encrypted: false })
  fireEvent.click(await screen.findByRole('button', { name: '备份与恢复' }))
  expect(screen.getByText('远端备份：仅数据库')).toBeVisible()
  expect(screen.getByText(/原 QZ_SECRET_KEY/)).toBeVisible()
  expect(first.every(method => method === 'GET')).toBe(true)
})
it('灾备清单错误不误报可用', async () => {
  mount({ enabled: true, format: 'tar.gz', encrypted: false, error: '模拟清单无效' })
  fireEvent.click(await screen.findByRole('button', { name: '备份与恢复' }))
  expect(screen.getByRole('alert')).toHaveTextContent('模拟清单无效')
  expect(screen.queryByText(/远端备份：灾备恢复包/)).not.toBeInTheDocument()
})
