import { expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { LocalInboundHealth } from '@/pages/admin/LocalInboundHealth'

it('keeps host heartbeat, listener failures and unverified protocols distinct and suppresses stale status', () => {
  const checked_at = 1700000100
  const items = Array.from({ length: 11 }, (_, index) => ({
    checked_at, inbound_id: index + 1, status: 'ok' as const, message: '本机 TCP 连接成功',
  }))
  const sample = { checked_at, items: [
    { checked_at, inbound_id: 22, status: 'failed' as const, message: 'TLS 握手失败' },
    { checked_at, inbound_id: 33, status: 'unknown' as const, message: '仅 UDP' }, ...items,
  ] }
  const view = render(<LocalInboundHealth sample={sample} />)
  expect(screen.getByText('异常 1')).toBeVisible()
  expect(screen.getByText('未验证 1')).toBeVisible()
  expect(screen.getByText('通过 11')).toBeVisible()
  expect(screen.getByText(/探针在线只表示/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '查看入站' }))
  expect(screen.getByText('入站 #22')).toBeVisible()
  expect(screen.getByText('TLS 握手失败')).toBeVisible()
  expect(screen.getAllByRole('listitem')).toHaveLength(10)
  fireEvent.click(screen.getByRole('button', { name: '下一页' }))
  expect(screen.getByText('入站 #11')).toBeVisible()
  view.rerender(<LocalInboundHealth sample={{ ...sample, stale: true }} />)
  expect(screen.getByText(/已过期/)).toBeVisible()
  expect(screen.queryByText('通过 11')).toBeNull()
})
