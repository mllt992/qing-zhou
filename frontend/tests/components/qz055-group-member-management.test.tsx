import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ToastProvider } from '@/contexts/ToastContext'
import { AdminUsers } from '@/pages/admin/AdminUsers'

const member1 = { id: 901, username: '旧成员' }
const member2 = { id: 902, username: '新成员' }
const group = { id: 42, name: '核验组', description: '旧说明', members: 1, sort_order: 15 }
function fake({ fail = false, conflict = false } = {}) {
  const requests: { url: string; method: string; body?: any }[] = []
  let reads = 0
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input), method = init?.method || 'GET'
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    requests.push({ url, method, body })
    const reply = (data: any, status = 200) => new Response(JSON.stringify({ code: status === 200 ? 0 : status, data, msg: 'members read failed' }), { status })
    if (url === '/api/admin/user-groups') return reply([group, { id: 8, name: '第二组', members: 0 }])
    if (url === '/api/admin/user-groups/42/members' && method === 'GET') return fail ? reply(null, 503) : reply(conflict && ++reads > 1 ? [member1, { id: 903, username: '他人新增' }] : [member1])
    if (url === '/api/admin/user-groups/42/members' && method === 'PUT') return reply([member1, member2])
    if (url === '/api/admin/user-groups/42' && method === 'PUT') return reply({ ...group, ...body })
    if (url.startsWith('/api/admin/users?q=')) return reply([member2])
    return reply([])
  }))
  const app = render(<MemoryRouter initialEntries={['/admin/user-groups']}><ToastProvider><AdminUsers /></ToastProvider></MemoryRouter>)
  return { requests, app }
}
afterEach(() => vi.unstubAllGlobals())

describe('分组真实成员契约与返回', () => {
  it('旧分组路由打开分组，直接查看/管理成员，确认后一次提交完整 id 集合', async () => {
    const { requests } = fake()
    expect(await screen.findByRole('tab', { name: '分组 (2)' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText('1 位成员')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '查看及管理组员 核验组' }))
    const sheet = await screen.findByRole('dialog')
    expect(await within(sheet).findByText('旧成员')).toBeInTheDocument()
    fireEvent.change(within(sheet).getByLabelText('搜索要加入的用户'), { target: { value: '新成员' } })
    fireEvent.click(await within(sheet).findByRole('button', { name: '添加组员 新成员' }))
    fireEvent.click(within(sheet).getByRole('button', { name: '核对成员改动' }))
    expect(within(sheet).getByText(/添加 1 人、移除 0 人/)).toBeInTheDocument()
    expect(requests.some((r) => r.method === 'PUT')).toBe(false)
    fireEvent.click(within(sheet).getByRole('button', { name: '确认保存成员' }))
    await waitFor(() => expect(requests.filter((r) => r.method === 'PUT')).toEqual([{ url: '/api/admin/user-groups/42/members', method: 'PUT', body: { user_ids: [901, 902] } }]))
    expect(await screen.findByText('2 位成员')).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: '分组 (2)' })).toHaveAttribute('aria-selected', 'true')
  })

  it('成员读取失败不暴露空集合覆盖按钮', async () => {
    const { requests } = fake({ fail: true })
    fireEvent.click(await screen.findByRole('button', { name: '查看及管理组员 核验组' }))
    const sheet = await screen.findByRole('dialog')
    expect(await within(sheet).findByRole('alert')).toHaveTextContent('members read failed')
    expect(within(sheet).queryByRole('button', { name: /保存成员|核对成员改动/ })).not.toBeInTheDocument()
    expect(requests.some((r) => r.method === 'PUT')).toBe(false)
  })

  it('确认前服务端名单改变时拒绝覆盖', async () => {
    const { requests } = fake({ conflict: true })
    fireEvent.click(await screen.findByRole('button', { name: '查看及管理组员 核验组' }))
    const sheet = await screen.findByRole('dialog')
    fireEvent.click(await within(sheet).findByRole('button', { name: '移除组员 旧成员' }))
    fireEvent.click(within(sheet).getByRole('button', { name: '核对成员改动' }))
    fireEvent.click(within(sheet).getByRole('button', { name: '确认保存成员' }))
    expect(await within(sheet).findByRole('alert')).toHaveTextContent('成员列表已被其他操作更新')
    expect(requests.some((r) => r.method === 'PUT')).toBe(false)
  })

  it('编辑资料保留排序，返回分组页；删除提示前不发请求', async () => {
    const { requests } = fake()
    fireEvent.click(await screen.findByRole('button', { name: '编辑分组 核验组' }))
    const sheet = await screen.findByRole('dialog')
    fireEvent.change(within(sheet).getByLabelText('分组名称'), { target: { value: '已改名' } })
    fireEvent.click(within(sheet).getByRole('button', { name: '保存分组' }))
    expect(await screen.findByRole('button', { name: '编辑分组 已改名' })).toBeInTheDocument()
    expect(requests.find((r) => r.method === 'PUT')?.body).toEqual({ name: '已改名', description: '旧说明', sort_order: 15 })
    fireEvent.click(screen.getByRole('button', { name: '删除分组 已改名' }))
    expect(await screen.findByText(/唯一购买限制/)).toBeInTheDocument()
    expect(requests.some((r) => r.method === 'DELETE')).toBe(false)
  })
})
