import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { AdminPackages } from '@/pages/admin/AdminPackages'

const api = vi.hoisted(() => ({ apiList: vi.fn(), apiPut: vi.fn(), apiPost: vi.fn(), apiDelete: vi.fn() }))
vi.mock('@/api', () => api)
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }))
afterEach(() => { cleanup(); vi.resetAllMocks() })

it('edits, adds, confirms removing, reorders and saves independent highlights in displayed order', async () => {
  api.apiList.mockImplementation(async (path: string) => path === '/api/admin/packages' ? [{
    id: 4, name: '回归测试商品', type: 'plan', description: '原说明', enabled: true,
    highlights: ['原特点甲', '原特点乙', '原特点丙'], traffic_bytes: 10737418240, duration_days: 30, price_points: 5,
  }] : [])
  api.apiPut.mockResolvedValue({})
  render(<AdminPackages />)
  fireEvent.click(await screen.findByRole('button', { name: '编辑' }))
  const dialog = within(await screen.findByRole('dialog', { name: '编辑商品：回归测试商品' }))
  expect(dialog.getByRole('textbox', { name: '特点 1' })).toHaveValue('原特点甲')
  expect(dialog.getByRole('textbox', { name: '特点 2' })).toHaveValue('原特点乙')
  expect(dialog.getByRole('button', { name: '拖动特点 1' })).toBeEnabled()

  fireEvent.click(dialog.getByRole('button', { name: '添加特点' }))
  expect(dialog.getByRole('textbox', { name: '特点 4' })).toHaveFocus()
  fireEvent.change(dialog.getByRole('textbox', { name: '特点 4' }), { target: { value: ' 新增特点 ' } })
  fireEvent.click(dialog.getByRole('button', { name: '上移特点 4' }))
  expect(dialog.getByRole('textbox', { name: '特点 3' })).toHaveValue(' 新增特点 ')

  fireEvent.click(dialog.getByRole('button', { name: '删除特点 2' }))
  let ask = within(await screen.findByRole('dialog', { name: '删除这条商品特点？' }))
  fireEvent.click(ask.getByRole('button', { name: '取消' }))
  expect(dialog.getByRole('textbox', { name: '特点 2' })).toHaveValue('原特点乙')
  fireEvent.click(dialog.getByRole('button', { name: '删除特点 2' }))
  ask = within(await screen.findByRole('dialog', { name: '删除这条商品特点？' }))
  fireEvent.click(ask.getByRole('button', { name: '删除' }))
  expect(dialog.getByRole('textbox', { name: '特点 2' })).toHaveValue(' 新增特点 ')
  expect(api.apiPut).not.toHaveBeenCalled()
  fireEvent.click(dialog.getByRole('button', { name: '添加特点' }))
  fireEvent.click(dialog.getByRole('button', { name: '保存商品' }))
  await waitFor(() => expect(api.apiPut).toHaveBeenCalledWith('/api/admin/packages/4', expect.objectContaining({
    description: '原说明', highlights: ['原特点甲', '新增特点', '原特点丙'], price_points: 5,
  })))
})

it('uses the same item editor when creating a new product', async () => {
  api.apiList.mockResolvedValue([])
  api.apiPost.mockResolvedValue({})
  render(<AdminPackages />)
  fireEvent.click((await screen.findAllByRole('button', { name: '新增商品' }))[0])
  const dialog = within(await screen.findByRole('dialog', { name: '新建商品' }))
  fireEvent.change(dialog.getByRole('textbox', { name: '商品名称' }), { target: { value: '新建测试商品' } })
  fireEvent.click(dialog.getByRole('button', { name: '添加特点' }))
  fireEvent.change(dialog.getByRole('textbox', { name: '特点 1' }), { target: { value: '第一项' } })
  fireEvent.click(dialog.getByRole('button', { name: '保存商品' }))
  await waitFor(() => expect(api.apiPost).toHaveBeenCalledWith('/api/admin/packages', expect.objectContaining({ highlights: ['第一项'] })))
})
