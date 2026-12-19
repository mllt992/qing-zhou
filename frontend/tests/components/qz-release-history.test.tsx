import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { AdminUpdate } from '@/pages/admin/AdminUpdate'
import { ToastProvider } from '@/contexts/ToastContext'

const m = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('@/api', () => ({ apiGet: m.get, apiDownload: vi.fn(), apiPost: vi.fn() }))

const tags = ['v0.5.12', 'v0.5.11', 'v0.5.10', 'v0.5.9', 'v0.5.8', 'v0.5.7']
beforeEach(() => {
  m.get.mockReset().mockImplementation(async (path: string) => {
    if (path.endsWith('/check')) return { current: tags[1], latest: tags[0], notes: '修复 #0', update_available: true, downloadable: true }
    if (path.endsWith('/releases')) return {
      current: tags[1],
      releases: tags.map((tag, index) => ({
        tag, notes: index === 2 ? '' : `**修复 #${index}**`,
        published_at: '2026-12-19T00:00:00Z', downloadable: true,
      })),
    }
    return {}
  })
})
const mount = () => render(<ToastProvider><AdminUpdate /></ToastProvider>)

it('shows the latest five versions with separate notes and keeps update action', async () => {
  mount()
  await screen.findByText('最近版本更新')
  const versions = [...document.querySelectorAll('details')]
  expect(versions).toHaveLength(5)
  expect(versions.map(version => version.querySelector('summary > span')!.textContent)).toEqual(tags.slice(0, 5))
  expect(versions.every(version => version.open)).toBe(true)
  expect(versions.every(version => ['disclosure-expand', 'disclosure-collapse'].every(
    icon => version.querySelector(`summary svg[data-slot="${icon}"]`),
  ))).toBe(true)
  expect(screen.getAllByText('修复 #0')).toHaveLength(1)
  expect(within(versions[1]).getByText('当前版本')).toBeInTheDocument()
  fireEvent.click(versions[1].querySelector('summary')!)
  expect(versions[1].open).toBe(false)
  expect(versions[0].open).toBe(true)
  fireEvent.click(versions[1].querySelector('summary')!)
  expect(versions[1].open).toBe(true)
  expect(within(versions[1]).getByText('修复 #1')).toBeVisible()
  expect(within(versions[2]).getByText('暂无更新说明')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '立即更新' })).toBeEnabled()
})

it('keeps latest notes and upgrade action if history fails independently', async () => {
  const fixture = m.get.getMockImplementation()!
  m.get.mockImplementation(async (path: string) => {
    if (path.endsWith('/releases')) throw new Error('offline')
    return fixture(path)
  })
  mount()
  expect(await screen.findByText('修复 #0')).toBeVisible()
  expect(screen.getByRole('alert')).toHaveTextContent('无法读取历史版本')
  expect(screen.getByRole('button', { name: '立即更新' })).toBeEnabled()
})
