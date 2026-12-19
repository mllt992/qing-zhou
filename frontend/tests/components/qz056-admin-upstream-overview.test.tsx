import { afterEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { AdminUpstreamOverview56 } from '@/pages/admin/AdminUpstreamOverview56'

const setup = (visible: string) => {
  const paths: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    paths.push(path)
    const data = path.endsWith('/settings')
      ? { admin_upstream_balance_visible: visible, admin_upstream_balance_order: 'cloudflare,oci' }
      : path.endsWith('/upstreams') ? [{ provider: 'oci', configured: true }, { provider: 'cloudflare', configured: true }]
        : { success: true, remaining: 150, limit: 500, used: 350 }
    return new Response(JSON.stringify({ data }), { headers: { 'Content-Type': 'application/json' } })
  }))
  render(<MemoryRouter><AdminUpstreamOverview56 /></MemoryRouter>)
  return paths
}
afterEach(() => vi.unstubAllGlobals())
it('shows configured providers in order, without an automatic upstream request', async () => {
  const paths = setup('true')
  const button = await screen.findByRole('button', { name: '查询 Cloudflare 余额' })
  expect(screen.getAllByRole('heading', { level: 3 }).map(h => h.textContent)).toEqual(['Cloudflare', 'Oracle Cloud Infrastructure'])
  expect(paths.some(path => path.endsWith('/refresh'))).toBe(false)
  fireEvent.click(button)
  await screen.findByText('参考余额：150 次')
  expect(paths.filter(path => path.endsWith('/refresh'))).toEqual(['/api/admin/upstreams/cloudflare/refresh'])
})
it('does not show or query balances when disabled', async () => {
  const paths = setup('false')
  await waitFor(() => expect(paths).toContain('/api/admin/settings'))
  expect(screen.queryByText('上游余额')).toBeNull()
  expect(paths.some(path => path.endsWith('/refresh'))).toBe(false)
})
