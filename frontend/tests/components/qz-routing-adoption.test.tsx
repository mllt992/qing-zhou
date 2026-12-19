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

it('uses readable Chinese origin names in the policy list instead of internal source codes', async () => {
  const sourceKinds = ['preset', 'manual', 'text', 'file', 'url', 'future']
  const items = sourceKinds.map((source_kind, index) => ({
    id: index + 1, name: `策略 ${index + 1}`, action: 'direct', enabled: true, source_kind,
  }))
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const data = input.endsWith('/policies') ? { items } : { items: [] }
    return new Response(JSON.stringify({ data }), { status: 200 })
  }))
  render(<ToastProvider><AdminRouting /></ToastProvider>)
  expect(await screen.findByText('来源：内置预设')).toBeVisible()
  for (const label of ['手工维护', '文本导入', '文件导入', '链接导入', '其他来源']) {
    expect(screen.getByText(`来源：${label}`)).toBeVisible()
  }
  expect(screen.queryByText('来源：preset')).not.toBeInTheDocument()
  expect(screen.queryByText('来源：manual')).not.toBeInTheDocument()
})
