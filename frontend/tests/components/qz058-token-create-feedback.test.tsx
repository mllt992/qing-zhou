import { afterEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ThemeProvider } from '@/contexts/ThemeContext'
import { ConfigProvider } from '@/contexts/ConfigContext'
import { ToastProvider } from '@/contexts/ToastContext'
import { AdminSettings } from '@/pages/admin/AdminSettings'

afterEach(() => vi.unstubAllGlobals())
it('keeps the one-time response and does not describe a refresh failure as a failed issuance', async () => {
  const response = (data: unknown, status = 200) => new Response(JSON.stringify({ code: status === 200 ? 0 : 1, msg: '列表临时无法读取', data }), { status })
  let issued = false
  let posts = 0
  vi.stubGlobal('fetch', vi.fn(async (url: string, req?: RequestInit) => {
    if (url === '/api/admin/tokens' && req?.method === 'POST') { issued = true; posts++; return response({ token: 'fixture-only' }) }
    if (url === '/api/admin/tokens') return issued ? response(null, 503) : response([])
    return response({})
  }))
  render(<ThemeProvider><ConfigProvider><ToastProvider><MemoryRouter initialEntries={['/admin/api-tokens']}><AdminSettings /></MemoryRouter></ToastProvider></ConfigProvider></ThemeProvider>)
  fireEvent.change(await screen.findByLabelText('令牌名称'), { target: { value: '测试令牌' } })
  fireEvent.click(screen.getByRole('button', { name: '创建', exact: true }))
  expect(await screen.findByText('fixture-only')).toBeVisible()
  expect(await screen.findByText(/令牌已签发，但列表刷新失败/)).toBeVisible()
  expect(posts).toBe(1)
})
