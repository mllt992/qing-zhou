import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { MachineAlertHistory } from '@/pages/admin/MachineAlertHistory'

const api = vi.hoisted(() => ({ list: vi.fn(), get: vi.fn(), put: vi.fn() }))
vi.mock('@/api', () => ({ apiList: api.list, apiGet: api.get, apiPut: api.put }))

it('keeps read episodes accessible, with status, details, and additional pages', async () => {
  const row = { server_id: 7, ts: 1_700_000_100, first_ts: 1_700_000_000, hits: 3, resolved: false, read: true }
  api.list.mockImplementation(async (url: string) => url.endsWith('=0')
    ? Array.from({ length: 26 }, (_, id) => ({ ...row, id, message: `连接故障 ${id}` }))
    : [{ ...row, id: 25, message: '第二页告警', resolved: true, resolved_at: 1700000200, archived_at: 1781000200 }])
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
  expect(api.list).toHaveBeenLastCalledWith('/api/admin/monitor/alerts?before_ts=1700000100&before_id=24', expect.anything())
  expect(screen.getByText('已归档')).toBeVisible()
  expect(screen.getByText('已恢复')).toBeVisible()
  expect(screen.getByRole('button', { name: '下一页' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: '查看详情：第二页告警' }))
  expect(screen.getByText('恢复时间')).toBeVisible()
  expect(screen.getByText('归档时间')).toBeVisible()
  expect(screen.queryByText('留存此告警')).not.toBeInTheDocument()
})

it('estimates archival and holds an event without acknowledging it', async () => {
  api.list.mockResolvedValue([{ id: 5, message: '高负载', read: false, ts: 1700000000 }])
  api.get.mockResolvedValue({ candidates: 218, batch_size: 100, retention_days: 90 })
  api.put.mockResolvedValue({ retained: true })
  render(<MachineAlertHistory open onOpenChange={() => {}} serverNames={{}} />)
  fireEvent.click(await screen.findByText('估算待归档数量'))
  expect(await screen.findByText(/待归档 218 条/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '查看详情：高负载' }))
  fireEvent.click(screen.getByText('留存此告警'))
  expect(await screen.findByText('留存中')).toBeVisible()
  expect(api.put).toHaveBeenCalledWith('/api/admin/monitor/alerts/5/retention', { retained: true })
  fireEvent.click(screen.getByText('返回告警记录'))
  expect(screen.getByText('未读')).toBeVisible()
  expect(screen.queryByText(/待归档 218 条/)).not.toBeInTheDocument()
})
