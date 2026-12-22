import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ToastProvider } from '@/contexts/ToastContext'
import { AdminUsers } from '@/pages/admin/AdminUsers'

const group = { id: 42, name: '测试组', description: '说明', members: 2, sort_order: 15 }
let saved: any[]
function fake({ fail = false, failedRead = false } = {}) {
  saved = []
  let packages = [
    { id: 1, name: '仅本组套餐', user_group_ids: [42] },
    { id: 2, name: '共享套餐', user_group_ids: [42, 99] },
    { id: 3, name: '公开套餐', user_group_ids: [] },
    { id: 4, name: '别组套餐', user_group_ids: [99] },
  ]
  const reply = (data: any, status = 200) => new Response(JSON.stringify({ code: status === 200 ? 0 : status, data, msg: '测试冲突' }), { status })
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input)
    if (url === '/api/admin/user-groups') return reply([group])
    if (url === '/api/admin/packages') return failedRead ? reply(null, 503) : reply(packages)
    if (url === '/api/admin/user-groups/42' && init?.method === 'PUT') {
      const body = JSON.parse(String(init.body)); saved.push(body)
      if (fail) return reply(null, 409)
      if (body.package_ids) packages = packages.map(p => ({ ...p, user_group_ids: [...p.user_group_ids.filter(g => g !== 42), ...(body.package_ids.includes(p.id) ? [42] : [])] }))
      return reply({ ...group, ...body })
    }
    return reply([])
  }))
  render(<MemoryRouter initialEntries={['/admin/user-groups']}><ToastProvider><AdminUsers /></ToastProvider></MemoryRouter>)
}
afterEach(() => vi.unstubAllGlobals())
describe('用户分组专属商品编辑', () => {
  it('读回当前组商品，保持其他组关系，确认公开范围改变后统一保存', async () => {
    fake()
    fireEvent.click(await screen.findByRole('button', { name: '编辑分组 测试组' }))
    const d = await screen.findByRole('dialog')
    const q = within(d)
    expect(await q.findByRole('checkbox', { name: /仅本组套餐/ })).toBeChecked()
    expect(q.getByRole('checkbox', { name: /共享套餐/ })).toBeChecked()
    fireEvent.click(q.getByRole('checkbox', { name: /仅本组套餐/ }))
    fireEvent.click(q.getByRole('checkbox', { name: /共享套餐/ }))
    fireEvent.click(q.getByRole('checkbox', { name: /公开套餐/ }))
    fireEvent.click(q.getByRole('checkbox', { name: /别组套餐/ }))
    expect(q.getByText(/移除最后一个限制后将向所有用户开放/)).toBeVisible()
    expect(q.getByText(/从公开商品变为本组专属/)).toBeVisible()
    expect(q.getByRole('button', { name: '保存分组' })).toBeDisabled()
    fireEvent.click(q.getByRole('checkbox', { name: '我确认以上商品的购买权限变化' }))
    fireEvent.click(q.getByRole('button', { name: '保存分组' }))
    await waitFor(() => expect(saved[0]).toMatchObject({ package_ids: [3,4], expected_package_ids: [1,2], confirmed_access_change_ids: [1,3] }))
    await waitFor(() => expect(screen.getByText(/专属商品：公开套餐、别组套餐/)).toBeVisible())
  })
  it('冲突保留当前表单、不显示虚假保存成功', async () => {
    fake({ fail: true })
    fireEvent.click(await screen.findByRole('button', { name: '编辑分组 测试组' }))
    const q = within(await screen.findByRole('dialog'))
    fireEvent.click(await q.findByRole('checkbox', { name: /共享套餐/ }))
    fireEvent.click(q.getByRole('button', { name: '保存分组' }))
    await waitFor(() => expect(q.getByRole('alert')).toBeVisible())
    expect(q.getByRole('checkbox', { name: /仅本组套餐/ })).toBeChecked()
    expect(screen.getByText(/专属商品：仅本组套餐、共享套餐/)).toBeVisible()
  })
  it('商品读取失败只允许保存组资料，不会以空列表覆盖商品关系', async () => {
    fake({ failedRead: true })
    fireEvent.click(await screen.findByRole('button', { name: '编辑分组 测试组' }))
    const q = within(await screen.findByRole('dialog'))
    await q.findByRole('alert')
    expect(q.queryByRole('checkbox', { name: /仅本组套餐/ })).not.toBeInTheDocument()
    fireEvent.change(q.getByLabelText('分组名称'), { target: { value: '更新组' } })
    fireEvent.click(q.getByRole('button', { name: '保存分组' }))
    await waitFor(() => expect(saved[0]).toEqual({ name: '更新组', description: '说明', sort_order:15 }))
  })
})
