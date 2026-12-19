import { afterEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { AdminSiteLayout055 } from '@/pages/admin/AdminSiteLayout055'
import { ConfigProvider } from '@/contexts/ConfigContext'
import { ThemeProvider } from '@/contexts/ThemeContext'
import { ToastProvider } from '@/contexts/ToastContext'

afterEach(() => vi.unstubAllGlobals())
it('previews locally and only sends the validated v1 config after confirmation', async () => {
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    const draft = init?.method === 'PUT' ? JSON.parse(String(init.body)) : null
    return new Response(JSON.stringify({ data: url === '/api/admin/site-layout'
      ? {revision:draft ? 4 : 3,current:draft?.config ?? null,can_rollback: !!draft}
      : {} }), {status:200})
  })
  vi.stubGlobal('fetch', fetcher)
  render(<ConfigProvider><ThemeProvider><ToastProvider><AdminSiteLayout055 /></ToastProvider></ThemeProvider></ConfigProvider>)
  await screen.findByText('已启用：轻舟内置布局')
  fireEvent.change(screen.getByLabelText('布局配置（JSON）'), {target:{value:JSON.stringify({
    version:1,name:'独立主题',base:'modern',layout:{nav:'side',density:'compact',width:'wide',cards:'double'},
  })}})
  fireEvent.click(screen.getByRole('button',{name:'试用布局'}))
  expect(fetcher.mock.calls.some(([,init]) => init?.method==='PUT')).toBe(false)
  fireEvent.click(screen.getByRole('button',{name:'保存并启用'}))
  expect(fetcher.mock.calls.some(([,init]) => init?.method==='PUT')).toBe(false)
  fireEvent.click(screen.getByRole('button',{name:'确认',exact:true}))
  await waitFor(() => {
    const req=fetcher.mock.calls.find(([url,init])=>url==='/api/admin/site-layout'&& init?.method==='PUT')
    expect(JSON.parse(String(req?.[1]?.body))).toEqual({revision:3,action:'activate',config:{version:1,name:'独立主题',base:'modern',layout:{nav:'left',density:'compact',width:'wide',cards:'2'}}})
  })
  expect(await screen.findByText('已启用：独立主题')).toBeVisible()
}, 18000)
