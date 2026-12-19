import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ToastProvider } from '@/contexts/ToastContext'
import { AdminUsers } from '@/pages/admin/AdminUsers'

const member1 = { id: 901, username: '旧成员' }
const member2 = { id: 902, username: '新成员' }
const group = { id: 42, name: '核验组', description: '旧说明', members: 1, sort_order: 15 }
function fake({ fail = false, conflict = false, empty = false } = {}) {
  const requests: { url: string; method: string; body?: any }[] = []
  let reads = 0
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input), method = init?.method || 'GET'
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    requests.push({ url, method, body })
    const reply = (data: any, status = 200) => new Response(JSON.stringify({ code: status === 200 ? 0 : status, data, msg: 'members read failed' }), { status })
    if (url === '/api/admin/user-groups') return reply([group, { id: 8, name: '第二组', members: 0 }])
    if (url === '/api/admin/user-groups/42/members' && method === 'GET') return fail ? reply(null, 503) : reply(empty ? [] : conflict && ++reads > 1 ? [member1, { id: 903, username: '他人新增' }] : [member1])
    if (url === '/api/admin/user-groups/42/members' && method === 'PUT') return reply([member1, member2])
    if (url === '/api/admin/user-groups/42' && method === 'PUT') return reply({ ...group, ...body })
    if (url === '/api/admin/packages') return reply([{ id: 12, name: '目标套餐' }])
    if (url.startsWith('/api/admin/user-groups/42/candidates?')) {
      const q = new URLSearchParams(url.split('?')[1])
      const page = Number(q.get('page'))
      const filtered = q.get('package_id') === '12'
      const rows = filtered ? (page === 2 ? [{ id: 904, username: '次页用户' }] : [member2]) : empty ? [member1, member2] : [member2]
      return reply({ rows, total: filtered ? 21 : rows.length, page, page_size: 20 })
    }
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
    expect(within(sheet).queryByLabelText('搜索要加入的用户')).not.toBeInTheDocument()
    fireEvent.click(within(sheet).getByRole('button', { name: '添加组员', exact: true }))
    fireEvent.change(within(sheet).getByLabelText('搜索要加入的用户'), { target: { value: '新成员' } })
    fireEvent.click(await within(sheet).findByRole('button', { name: '添加组员 新成员' }))
    fireEvent.click(within(sheet).getByRole('button', { name: '返回组员管理', exact: true }))
    expect(within(sheet).getByText('当前组员 · 1 人')).toBeVisible()
    expect(within(sheet).getByRole('region', { name: '待添加组员' })).toHaveTextContent('新成员')
    fireEvent.click(within(sheet).getByRole('button', { name: '核对成员改动' }))
    expect(within(sheet).getByText(/添加 1 人、移除 0 人/)).toBeInTheDocument()
    expect(requests.some((r) => r.method === 'PUT')).toBe(false)
    fireEvent.click(within(sheet).getByRole('button', { name: '确认保存成员' }))
    await waitFor(() => expect(requests.filter((r) => r.method === 'PUT')).toEqual([{ url: '/api/admin/user-groups/42/members', method: 'PUT', body: { user_ids: [901, 902] } }]))
    expect(await screen.findByText('2 位成员')).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: '分组 (2)' })).toHaveAttribute('aria-selected', 'true')
  })

  it('空组只显示空态；同个抽屉批量选择候选且未保存前人数仍是零', async () => {
    const { requests } = fake({ empty: true })
    fireEvent.click(await screen.findByRole('button', { name: '查看及管理组员 核验组' }))
    const sheet = await screen.findByRole('dialog')
    expect(await within(sheet).findByText(/当前没有组员/)).toBeVisible()
    expect(within(sheet).getByText('当前组员 · 0 人')).toBeVisible()
    expect(within(sheet).queryByRole('region', { name: '候选用户' })).not.toBeInTheDocument()
    fireEvent.click(within(sheet).getByRole('button', { name: '添加组员', exact: true }))
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(within(sheet).getByText('尚未加入本组的用户')).toBeVisible()
    fireEvent.change(within(sheet).getByLabelText('搜索要加入的用户'), { target: { value: '成员' } })
    fireEvent.click(await within(sheet).findByRole('checkbox', { name: '选择候选 旧成员' }))
    fireEvent.click(within(sheet).getByRole('checkbox', { name: '选择候选 新成员' }))
    fireEvent.click(within(sheet).getByRole('button', { name: '加入所选（2 人）' }))
    fireEvent.click(within(sheet).getByRole('button', { name: '返回组员管理', exact: true }))
    expect(within(sheet).getByText('当前组员 · 0 人')).toBeVisible()
    expect(within(sheet).getByText('待添加 · 2 人（尚未保存）')).toBeVisible()
    expect(requests.some((r) => r.method === 'PUT')).toBe(false)
    fireEvent.click(within(sheet).getByRole('button', { name: '核对成员改动' }))
    fireEvent.click(within(sheet).getByRole('button', { name: '确认保存成员' }))
    await waitFor(() => expect(requests.filter((r) => r.method === 'PUT')).toEqual([{ url: '/api/admin/user-groups/42/members', method: 'PUT', body: { user_ids: [901, 902] } }]))
  })

  it('套餐和关键词组合查询；只全选当前结果，翻页不会带入未暂存选项', async () => {
    const { requests } = fake()
    fireEvent.click(await screen.findByRole('button', { name: '查看及管理组员 核验组' }))
    const sheet = await screen.findByRole('dialog')
    fireEvent.click(await within(sheet).findByRole('button', { name: '添加组员', exact: true }))
    await within(sheet).findByRole('option', { name: '目标套餐（#12）' })
    fireEvent.change(within(sheet).getByLabelText('按生效套餐筛选'), { target: { value: '12' } })
    fireEvent.change(within(sheet).getByLabelText('搜索要加入的用户'), { target: { value: '查找' } })
    await waitFor(() => expect(requests.some(({ url }) => {
      if (!url.includes('/candidates?')) return false
      const q = new URLSearchParams(url.split('?')[1])
      return q.get('q') === '查找' && q.get('package_id') === '12' && q.get('page') === '1'
    })).toBe(true))
    fireEvent.click(await within(sheet).findByRole('button', { name: '全选当前页' }))
    expect(within(sheet).getByRole('button', { name: '加入所选（1 人）' })).toBeVisible()
    fireEvent.click(within(sheet).getByRole('button', { name: '下一页' }))
    await within(sheet).findByText('次页用户')
    expect(within(sheet).queryByRole('button', { name: /加入所选/ })).not.toBeInTheDocument()
    fireEvent.click(within(sheet).getByRole('button', { name: '全选当前页' }))
    fireEvent.click(within(sheet).getByRole('button', { name: '加入所选（1 人）' }))
    fireEvent.click(within(sheet).getByRole('button', { name: '返回组员管理', exact: true }))
    const pending = within(sheet).getByRole('region', { name: '待添加组员' })
    expect(within(pending).getByText('次页用户')).toBeVisible()
    expect(within(pending).queryByText('新成员')).not.toBeInTheDocument()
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
