import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { MachineAlertHistory } from '@/pages/admin/MachineAlertHistory'

const api = vi.hoisted(() => ({ list: vi.fn() }))
vi.mock('@/api', () => ({ apiList: api.list }))

it('keeps read episodes accessible, with status, details, and additional pages', async () => {
  const row = { server_id: 7, ts: 1_700_000_100, first_ts: 1_700_000_000, hits: 3, resolved: false, read: true }
  api.list.mockImplementation(async (url: string) => url.endsWith('=0')
    ? Array.from({ length: 26 }, (_, id) => ({ ...row, id, message: `连接故障 ${id}` }))
    : [{ ...row, id: 25, message: '第二页告警', resolved: true }])
  render(<MachineAlertHistory open onOpenChange={() => {}} serverNames={{ 7: '示例机器' }} />)
  expect(await screen.findByText('连接故障 0')).toBeVisible()
  expect(screen.getAllByText('已读')).toHaveLength(25)
  fireEvent.click(screen.getByRole('button', { name: '查看详情：连接故障 0' }))
  expect(screen.getByRole('heading', { name: '告警详情' })).toBeVisible()
  expect(screen.getByText('未恢复')).toBeVisible()
  expect(screen.getByText('3 次')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '返回告警记录' }))
  fireEvent.click(screen.getByRole('button', { name: '下一页' }))
  expect(await screen.findByText('第二页告警')).toBeVisible()
  expect(screen.getByText('已恢复')).toBeVisible()
  expect(screen.getByRole('button', { name: '下一页' })).toBeDisabled()
})
