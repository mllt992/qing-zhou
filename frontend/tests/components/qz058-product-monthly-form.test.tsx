import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { AdminPackages } from '@/pages/admin/AdminPackages'
import { UserShop } from "@/pages/user/UserShop"
import { AuthProvider } from "@/contexts/AuthContext"
import { ConfigProvider } from "@/contexts/ConfigContext"
import { ToastProvider } from '@/contexts/ToastContext'

afterEach(() => vi.unstubAllGlobals())

it('商品编辑保存每档月额度，失败保留输入，重开回显服务端结果', async () => {
  const G = 1024 ** 3
  let pkg = { id: 21, name: '隔离套餐', type: 'plan', enabled: true, monthly_reset: true, duration_days: 90, traffic_bytes: G * 150, price_points: 80, options: [{ days: 90, traffic_bytes: G * 150, price_points: 80, monthly_bytes: G * 50 }] }
  const changes: unknown[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/admin/packages/21' && init?.method === 'PUT') {
      const body = JSON.parse(String(init.body))
      changes.push(body)
      if (changes.length === 1) return Response.json({ msg: '隔离写入失败' }, { status: 500 })
      pkg = { ...pkg, ...body }
      return Response.json({ data: pkg })
    }
    return Response.json({ data: url === '/api/admin/packages' ? [pkg] : [] })
  }))
  render(<MemoryRouter initialEntries={['/admin/packages']}><ToastProvider><AdminPackages/></ToastProvider></MemoryRouter>)
  fireEvent.click(await screen.findByRole('button', { name: '编辑' }))
  const sheet = within(await screen.findByRole('dialog'))
  const field = sheet.getByLabelText('档位 1 每月额度（GB）')
  expect(field).toHaveValue(50)
  expect(sheet.getByLabelText('上传限速（Mbps）')).toHaveValue(0)
  fireEvent.change(sheet.getByLabelText('下载限速（Mbps）'), {target:{value:'100'}})
  fireEvent.change(field, { target: { value: '51.5' } })
  fireEvent.click(sheet.getByRole('button', { name: '保存商品' }))
  await screen.findByText('隔离写入失败')
  expect(field).toHaveValue(51.5)
  fireEvent.click(sheet.getByRole('button', { name: '保存商品' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(changes).toHaveLength(2)
  expect(changes[1]).toMatchObject({ upload_mbps: 0, download_mbps: 100, options: [{ days: 90, traffic_bytes: G * 150, monthly_bytes: G * 51.5 }] })
  fireEvent.click(await screen.findByRole('button', { name: '编辑' }))
  expect(within(await screen.findByRole('dialog')).getByLabelText('下载限速（Mbps）')).toHaveValue(100)
  expect(within(await screen.findByRole('dialog')).getByLabelText('档位 1 每月额度（GB）')).toHaveValue(51.5)
})

it('商城兑换码失败保留内容，重新兑换成功后刷新账户余额', async () => {
  const redeem: unknown[] = []
  const requests: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    requests.push(url)
    if (url === '/api/user/points/redeem') {
      redeem.push(JSON.parse(String(init?.body)))
      if (redeem.length === 1) return Response.json({ msg: '隔离兑换失败' }, { status: 400 })
      return Response.json({ data: { points: 125 } })
    }
    const data = url === '/api/auth/me' ? { id: 42, username: 'fixture', points: redeem.length > 1 ? 125 : 100 } : url === '/api/config' ? {} : []
    return Response.json({ data })
  }))
  render(<MemoryRouter initialEntries={['/shop']}><ConfigProvider><AuthProvider><ToastProvider><UserShop/></ToastProvider></AuthProvider></ConfigProvider></MemoryRouter>)
  fireEvent.click(await screen.findByRole('button', { name: '兑换码' }))
  let dialog = within(await screen.findByRole('dialog'))
  const input = dialog.getByLabelText('积分兑换码')
  fireEvent.change(input, { target: { value: ' FIXTURE ' } })
  fireEvent.click(dialog.getByRole('button', { name: '立即兑换' }))
  await screen.findByText('隔离兑换失败')
  expect(input).toHaveValue(' FIXTURE ')
  fireEvent.click(dialog.getByRole('button', { name: '立即兑换' }))
  await screen.findByText('积分兑换成功')
  await waitFor(() => expect(requests.filter(path => path === '/api/auth/me').length).toBe(2))
  expect(redeem).toEqual([{ code: 'FIXTURE' }, { code: 'FIXTURE' }])
  fireEvent.click(await screen.findByRole('button', { name: '兑换码' }))
  dialog = within(await screen.findByRole('dialog'))
  expect(dialog.getByLabelText('积分兑换码')).toHaveValue('')
})
