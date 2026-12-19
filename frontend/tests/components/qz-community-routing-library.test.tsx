import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { AdminRoutingLibraryReview } from '@/pages/admin/AdminRoutingLibraryReview'
import { UserRoutingLibrary } from '@/pages/user/UserRoutingLibrary'

const api = vi.hoisted(() => ({ apiGet: vi.fn(), apiList: vi.fn(), apiPost: vi.fn() }))
vi.mock('@/api', () => api)
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ success: vi.fn() }) }))
const entry = { type: 'DOMAIN', value: 'example.invalid', action: 'direct' }
const approved = { id: 7, name: '示例规则集', status: 'approved', version: 2, entry_count: 1, entries: [entry] }
const pending = { id: 8, name: '审核示例', status: 'pending', version: 1, entry_count: 1, entries: [entry] }
const rules = [{ id: 30, name: '我的分流规则' }]
const mount = (saved = vi.fn()) => render(<UserRoutingLibrary rules={rules} editable version={42} onSaved={saved} />)

beforeEach(() => {
  vi.resetAllMocks()
  api.apiList.mockImplementation(async (path: string) => path.startsWith('/api/admin') ? [pending] : path.endsWith('/submissions') ? [pending] : [approved])
  api.apiGet.mockImplementation(async (path: string) => path.startsWith('/api/admin') ? pending : approved)
  api.apiPost.mockResolvedValue({})
})

it('submits the selected personal rules only after confirming what will be public', async () => {
  mount()
  fireEvent.click(screen.getByRole('button', { name: '规则库' }))
  const dlg = within(await screen.findByRole('dialog'))
  expect(await dlg.findByText('示例规则集')).toBeVisible()
  expect(dlg.queryByText('审核示例')).not.toBeInTheDocument()
  fireEvent.click(dlg.getByRole('button', { name: '投稿规则集' }))
  fireEvent.change(dlg.getByLabelText('选择自己的规则集'), { target: { value: '30' } })
  const submit = dlg.getByRole('button', { name: '提交审核' })
  expect(submit).toBeDisabled()
  fireEvent.click(dlg.getByRole('checkbox'))
  fireEvent.click(submit)
  await waitFor(() => expect(api.apiPost).toHaveBeenCalledWith('/api/user/routing/library/submissions', { rule_id: 30, name: '我的分流规则', description: '' }))
  expect(await dlg.findByText('待审核')).toBeVisible()
})

it('previews approved rules and adds a disabled personal copy through the server', async () => {
  const saved = vi.fn()
  mount(saved)
  fireEvent.click(screen.getByRole('button', { name: '规则库' }))
  fireEvent.click(await screen.findByRole('button', { name: '查看规则集：示例规则集' }))
  expect(await screen.findByText('example.invalid')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '添加到我的规则' }))
  await waitFor(() => expect(api.apiPost).toHaveBeenCalledWith('/api/user/routing/library/7/install', { version: 42 }))
  expect(saved).toHaveBeenCalledTimes(1)
})

it('requires seeing the diff and refuses in-place overwrite when the installed copy was edited', async () => {
  api.apiList.mockResolvedValue([{ ...approved, installed_version: 1 }])
  api.apiGet.mockImplementation(async (path: string) => path.endsWith('/changes')
    ? { from_version: 1, to_version: 2, local_modified: true, added: [entry], removed: [], modified: [] }
    : { ...approved, installed_version: 1 })
  mount()
  fireEvent.click(screen.getByRole('button', { name: '规则库' }))
  expect(await screen.findByText('有新版本')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '查看规则集：示例规则集' }))
  fireEvent.click(await screen.findByRole('button', { name: '查看版本差异' }))
  expect(await screen.findByText('第 1 版到第 2 版')).toBeVisible()
  expect(screen.queryByRole('button', { name: '确认升级' })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '另存为停用副本' }))
  await waitFor(() => expect(api.apiPost).toHaveBeenCalledWith('/api/user/routing/library/7/install', { version: 42, as_copy: true }))
})

it('admin reviews actual entries and confirms before publishing a pending version', async () => {
  render(<AdminRoutingLibraryReview />)
  fireEvent.click(await screen.findByRole('button', { name: '查看投稿：审核示例' }))
  expect(await screen.findByText('example.invalid')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '通过' }))
  expect(api.apiPost).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '确认上架' }))
  await waitFor(() => expect(api.apiPost).toHaveBeenCalledWith('/api/admin/routing/library/submissions/8/review', { decision: 'approve', note: '' }))
})
