import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ToastProvider } from '@/contexts/ToastContext'
import { AdminUsers } from '@/pages/admin/AdminUsers'

const user = { id: 42, username: 'alex', email: 'alex@example.test', role: 'user', status: 'active', points: 5, group_ids: [1, 2], remark: '原备注' }
const others = [{ id: 43, username: 'sam', role: 'user', status: 'active', points: 1, group_ids: [] }]
const groups = [{ id: 1, name: '运营组', sort_order: 1 }, { id: 2, name: '售后组', sort_order: 2 }]
function mount(view: 'card' | 'table', plansFail = false, groupConflict = false, includeBanned = false) {
  localStorage.setItem('qz_admin_users_view', view)
  const writes: { endpoint: string; body: any }[] = []
  let users = [user, ...others, ...(includeBanned ? [{ id: 44, username: 'suspended-example', role: 'user', status: 'banned', points: 0, group_ids: [] }] : [])]
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input), method = init?.method || 'GET'
    const reply = (data: any, status = 200) => new Response(JSON.stringify({ code: status === 200 ? 0 : status, data, msg: '模拟读取失败' }), { status })
    if (url === '/api/admin/user-groups') return reply(groups)
    if (url === '/api/admin/users' || (url.startsWith('/api/admin/users?') && !url.startsWith('/api/admin/users?q='))) return reply(users)
    if (url.startsWith('/api/admin/users?q=')) return reply(groupConflict ? [{ ...user, group_ids: [2] }] : users)
    if (url === '/api/admin/users/42/profile') return reply({ nickname: '', contact_qq: '12345', contact_wechat: '', contact_telegram: '', telegram_bot_bound: true })
    if (url === '/api/admin/users/42/plans') return plansFail ? reply(null, 503) : reply([{ id: 115, kind: 'plan', package_id: 0, traffic_limit: 2147483648, expiry_at: 1924991993 }])
    if (url === '/api/admin/users/42' && method === 'PUT') {
      const body = JSON.parse(String(init?.body))
      writes.push({ endpoint: url, body })
      const data = { ...user, ...body }
      users = [data, ...others]
      return reply(data)
    }
    return reply([])
  }))
  render(<MemoryRouter initialEntries={['/admin/users']}><ToastProvider><AdminUsers /></ToastProvider></MemoryRouter>)
  return writes
}
afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
})

describe('用户编辑与真实分组视图', () => {
  it.each(['card', 'table'] as const)('%s 默认只展示正常用户，仍可切换到全部和已封禁', async (view) => {
    mount(view, false, false, true)
    expect((await screen.findAllByRole('button', { name: '编辑用户 alex' }))[0]).toBeVisible()
    const stats = within(screen.getByLabelText('用户统计'))
    expect(stats.getByRole('button', { name: '2 正常' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('button', { name: '编辑用户 suspended-example' })).not.toBeInTheDocument()
    fireEvent.click(stats.getByRole('button', { name: '3 全部' }))
    expect(screen.getByRole('button', { name: '编辑用户 suspended-example' })).toBeVisible()
    fireEvent.click(stats.getByRole('button', { name: '1 已封禁' }))
    expect(screen.getByRole('button', { name: '编辑用户 suspended-example' })).toBeVisible()
    expect(screen.queryByRole('button', { name: '编辑用户 alex' })).not.toBeInTheDocument()
  })

  it('卡片显示两个真实组和未分组；多组显示但只有一个勾选状态', async () => {
    mount('card')
    const first = await screen.findByRole('region', { name: '运营组' })
    const second = screen.getByRole('region', { name: '售后组' })
    const ungrouped = screen.getByRole('region', { name: '未分组' })
    expect(within(ungrouped).getByRole('button', { name: '编辑用户 sam' })).toBeVisible()
    fireEvent.click(within(first).getByRole('checkbox', { name: '选择 alex' }))
    expect(within(second).getByRole('checkbox', { name: '选择 alex' })).toBeChecked()
    expect(screen.getByText('已选 1 人')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '按分组显示' }))
    expect(screen.getAllByRole('button', { name: '编辑用户 alex' })).toHaveLength(1)
    expect(screen.getByText('已选 1 人')).toBeInTheDocument()
  })

  it('卡片直接编辑，保留现有过滤；额度读失败不清空或重置其它字段', async () => {
    const writes = mount('card', true)
    const section = await screen.findByRole('region', { name: '运营组' })
    fireEvent.click(within(section).getByRole('button', { name: '编辑用户 alex' }))
    const modal = await screen.findByRole('dialog')
    expect(await within(modal).findByText(/未能读取原额度，不会修改/)).toBeVisible()
    fireEvent.change(within(modal).getByLabelText('备注'), { target: { value: '新备注' } })
    fireEvent.click(within(modal).getByRole('button', { name: '保存用户' }))
    await waitFor(() => expect(writes).toEqual([{ endpoint: '/api/admin/users/42', body: { remark: '新备注' } }]))
    expect(await screen.findByRole('region', { name: '运营组' })).toBeVisible()
  })

  it('用户编辑使用私人资料接口，显示真实 Bot 状态，提交只传改动', async () => {
    const writes = mount('table')
    expect((await screen.findAllByText('alex@example.test'))[0]).toBeVisible()
    fireEvent.click((await screen.findAllByRole('button', { name: '编辑用户 alex' }))[0])
    const modal = within(await screen.findByRole('dialog'))
    const qq = await modal.findByLabelText('QQ')
    expect(qq).toHaveValue('12345')
    expect(modal.getByText('当前版本不支持')).toBeVisible()
    expect(modal.getByText('已绑定')).toBeVisible()
    fireEvent.change(qq, { target: { value: '' } })
    fireEvent.change(modal.getByLabelText('微信'), { target: { value: ' wx-name ' } })
    fireEvent.change(modal.getByLabelText('昵称'), { target: { value: '小艾' } })
    fireEvent.click(modal.getByRole('button', { name: '保存用户' }))
    await waitFor(() => expect(writes).toEqual([{ endpoint: '/api/admin/users/42', body: { nickname: '小艾', contact_qq: '', contact_wechat: 'wx-name' } }]))
    expect((await screen.findAllByText('小艾'))[0]).toBeVisible()
    expect(screen.getAllByText('账号：alex')[0]).toBeVisible()
    expect(screen.getAllByText('alex@example.test')[0]).toBeVisible()
  })

  it('用户组被别的操作修改后，不覆盖服务器成员关系', async () => {
    const writes = mount('table', false, true)
    fireEvent.click((await screen.findAllByRole('button', { name: '编辑用户 alex' }))[0])
    const modal = await screen.findByRole('dialog')
    fireEvent.click(within(modal).getByRole('checkbox', { name: '售后组' }))
    fireEvent.click(within(modal).getByRole('button', { name: '保存用户' }))
    fireEvent.click(within(modal).getByRole('button', { name: '确认保存' }))
    expect(await within(modal).findByRole('alert')).toHaveTextContent('所属用户组已更新')
    expect(writes).toHaveLength(0)
  })

  it('表格直接编辑，改手动额度前需确认，保留原到期秒数且不改其他字段', async () => {
    const writes = mount('table')
    expect(await screen.findByRole('table')).toBeVisible()
    expect(screen.getByRole('rowheader', { name: /未分组/ })).toBeVisible()
    fireEvent.click(screen.getAllByRole('button', { name: '编辑用户 alex' })[0])
    const modal = await screen.findByRole('dialog')
    const input = await within(modal).findByLabelText('额度（GiB）')
    expect(input).toHaveValue(2)
    fireEvent.change(input, { target: { value: '3' } })
    fireEvent.click(within(modal).getByRole('button', { name: '保存用户' }))
    expect(writes).toHaveLength(0)
    expect(within(modal).getByText('更新独立手动额度，不改变购买的套餐')).toBeVisible()
    fireEvent.click(within(modal).getByRole('button', { name: '确认保存' }))
    await waitFor(() => expect(writes).toEqual([{ endpoint: '/api/admin/users/42', body: { manual_enabled: true, manual_traffic: 3221225472, manual_expiry: 1924991993 } }]))
  })
})
