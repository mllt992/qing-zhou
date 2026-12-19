import { afterEach, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { ToastProvider } from '@/contexts/ToastContext'
import { AdminRouting } from '@/pages/admin/AdminRouting'

afterEach(() => vi.unstubAllGlobals())

it('shows truthful per-strategy enabled counts including zero, without inventing unavailable counts', async () => {
  const items = [{id:1,name:'可选策略',action:'direct',enabled:true},{id:2,name:'停用策略',action:'direct',enabled:false},{id:3,name:'无统计策略',action:'direct',enabled:true}]
  vi.stubGlobal('fetch',vi.fn(async (input: string) => {
    const data=input.endsWith('/policies') ? {items,effective_enabled_counts:{1:18,2:0}} : {items:[]}
    return new Response(JSON.stringify({data}),{status:200})
  }))
  render(<ToastProvider><AdminRouting /></ToastProvider>)
  expect(await screen.findByText('已启用 18 人')).toHaveAttribute('title',expect.stringContaining('不代表客户端已刷新'))
  expect(screen.getByText('已启用 0 人')).toBeVisible()
  expect(screen.getAllByText(/已启用 \d+ 人/)).toHaveLength(2)
})
