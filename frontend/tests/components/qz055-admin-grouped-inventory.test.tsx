import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { AdminNodes } from '@/pages/admin/AdminNodes'
import { AdminSingbox } from '@/pages/admin/AdminSingbox'

const api = vi.hoisted(() => ({
  apiGet: vi.fn(), apiList: vi.fn(), apiPost: vi.fn(), apiPut: vi.fn(), apiDelete: vi.fn(), apiGetRaw: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}))
vi.mock('@/api', () => api)
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => api.toast }))
afterEach(() => { cleanup(); vi.resetAllMocks() })

it('groups node cards by actual memberships, preserves selected group and actions, and filters each section', async () => {
  api.apiList.mockImplementation(async (url: string) => ({
    '/api/admin/nodes': [
      { id: 1, name: '双组节点', protocol: 'vless', enabled: true, group_ids: [1, 2], type: 'external' },
      { id: 2, name: '组内停用节点', protocol: 'trojan', enabled: false, group_id: 1 },
      { id: 3, name: '独立节点', protocol: 'ss', enabled: true },
      { id: 4, name: '待修正节点', group_ids: [9] },
    ],
    '/api/admin/node-groups': [{ id: 1, name: '华东' }, { id: 2, name: '备用' }],
  })[url] || [])
  render(<MemoryRouter><AdminNodes /></MemoryRouter>)
  const search = await screen.findByRole('textbox', { name: '搜索节点' })
  const grouped = (name: string) => within(screen.getByText(name, { selector: 'summary span' }).closest('details')!)
  expect(grouped('华东').getByRole('article', { name: '双组节点' })).toBeVisible()
  expect(grouped('备用').getByRole('article', { name: '双组节点' })).toBeVisible()
  expect(grouped('未分组').getByRole('article', { name: '独立节点' })).toBeVisible()
  expect(grouped('分组不可用').getByRole('article', { name: '待修正节点' })).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '华东' }))
  expect(screen.getByRole('button', { name: '华东' })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.queryByRole('article', { name: '独立节点' })).not.toBeInTheDocument()
  fireEvent.change(search, { target: { value: 'trojan' } })
  expect(screen.queryByRole('article', { name: '双组节点' })).not.toBeInTheDocument()
  const node = within(screen.getByRole('article', { name: '组内停用节点' }))
  expect(node.getByText('停用')).toBeVisible()
  fireEvent.click(node.getByRole('button', { name: '编辑' }))
  expect(await screen.findByRole('dialog')).toBeVisible()
  expect(api.apiPut).not.toHaveBeenCalled()
})

function SetupDestination() { return <p>{useLocation().search}</p> }

it('groups inbounds by machine identity even with identical addresses and keeps selection/filter scope', async () => {
  const servers = [{ id: 8, name: '东京一区', host: '192.0.2.1' }, { id: 9, name: '东京二区', host: '192.0.2.1' }]
  const base = { type: 'vless', enabled: true, listen_port: 443 }
  api.apiList.mockImplementation(async (url: string) => ({
    '/api/admin/servers': servers,
    '/api/admin/sb/inbounds': [
      { ...base, id: 1, tag: '二号先列', server_id: 9 },
      { ...base, id: 2, tag: '一区一', server_id: 8 },
      { ...base, id: 3, tag: '本机一', server_id: 0 },
      { ...base, id: 4, tag: '一区二', server_id: 8 },
      { ...base, id: 5, tag: '失联配置', server_id: 64 },
    ],
  })[url] || [])
  api.apiGet.mockResolvedValue({ nodes: [] })
  render(<MemoryRouter initialEntries={['/admin/singbox']}><Routes><Route path="/admin/singbox" element={<AdminSingbox />} /><Route path="/admin/setup" element={<SetupDestination />} /></Routes></MemoryRouter>)
  const first = within(await screen.findByRole('region', { name: '东京一区' }))
  expect(first.getAllByRole('checkbox').map(el => el.getAttribute('aria-label'))).toEqual(['选择入站 一区一', '选择入站 一区二'])
  expect(within(screen.getByRole('region', { name: '东京二区' })).getByText('二号先列')).toBeVisible()
  expect(within(screen.getByRole('region', { name: '面板本机' })).getByText('本机一')).toBeVisible()
  expect(within(screen.getByRole('region', { name: '服务器 #64（未找到配置）' })).getByText('失联配置')).toBeVisible()
  expect(screen.queryByText('192.0.2.1')).not.toBeInTheDocument()

  fireEvent.click(first.getByRole('checkbox', { name: '选择入站 一区一' }))
  fireEvent.change(screen.getByRole('combobox', { name: '筛选服务器' }), { target: { value: '9' } })
  expect(screen.queryByRole('region', { name: '东京一区' })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('checkbox', { name: '全选当前结果' }))
  expect(screen.getByRole('button', { name: '批量操作（2）' })).toBeVisible()
  fireEvent.change(screen.getByRole('combobox', { name: '筛选服务器' }), { target: { value: 'all' } })
  fireEvent.change(screen.getByRole('textbox', { name: '搜索入站' }), { target: { value: '面板本机' } })
  expect(screen.getByRole('region', { name: '面板本机' })).toBeVisible()
  expect(screen.queryByRole('region', { name: '东京二区' })).not.toBeInTheDocument()
  fireEvent.keyDown(screen.getByRole('button', { name: '更多操作 本机一' }), { key: 'Enter' })
  fireEvent.click(await screen.findByRole('menuitem', { name: '打开此入站的配置向导' }))
  expect(await screen.findByText('?from=singbox&inbound=3')).toBeVisible()
  expect(api.apiPut).not.toHaveBeenCalled()
})
