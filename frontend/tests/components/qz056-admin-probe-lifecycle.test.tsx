import { afterEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { ToastProvider } from '@/contexts/ToastContext'
import { AdminServers } from '@/pages/admin/AdminServers'

const local = { id: 0, name: '面板本机', local: true, status: 'online' }
const remote = { id: 9, name: '测试机器', host: '192.0.2.9', status: 'offline', probe_enabled: false }
const outdated = { id: 10, name: '旧版机器', host: '192.0.2.10', status: 'online', probe_enabled: true, probe_version:'v0.5.4', probe_outdated:true, probe_target_version:'v0.5.6' }
const done = 1789000000
const mount = (path: string, fail = false) => {
  const calls: Array<{ url:string; method:string }> = []
  let started = false
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?:RequestInit) => {
    const url = String(input), method=init?.method || 'GET'
    calls.push({url,method})
    let data: unknown = {}
    if (url==='/api/admin/servers') data=[remote,outdated]
    else if (url==='/api/admin/monitor/servers') data=[local,started ? {...remote, probe_enabled:true, probe_upgraded_at:done, probe_upgrade_error:fail ? 'never-render-secret-token-fixture' : ''} : remote,outdated]
    else if (url==='/api/admin/monitor/servers/9/probe/upgrade' && method==='POST') {started=true;data={started:true}}
    else if (url.includes('/alerts')) data=[]
    return new Response(JSON.stringify({data}), {status:200})
  }))
  render(<MemoryRouter initialEntries={[path]}><ToastProvider><Routes><Route path="/admin/servers" element={<AdminServers/>} /><Route path="/admin/monitor/:id" element={<AdminServers/>}/></Routes></ToastProvider></MemoryRouter>)
  return calls
}
afterEach(() => vi.unstubAllGlobals())

it('远端安装必须确认，仅调用已认证的单机接口，并按后台状态确认结束', async () => {
  const calls=mount('/admin/servers?tab=monitor')
  fireEvent.click(await screen.findByRole('button',{name:'安装探针：测试机器'}))
  expect(screen.queryByRole('button',{name:/探针：面板本机/})).not.toBeInTheDocument()
  const confirm=await screen.findByRole('dialog',{name:'确认安装探针？'})
  expect(within(confirm).getByText(/开启该机器的监控采样/)).toBeVisible()
  expect(calls.some(c=>c.method==='POST')).toBe(false)
  fireEvent.click(within(confirm).getByRole('button',{name:'确认提交探针任务'}))
  await waitFor(()=>expect(calls.filter(c=>c.method==='POST')).toEqual([{url:'/api/admin/monitor/servers/9/probe/upgrade',method:'POST'}]))
  expect(await screen.findByText(/探针任务已提交，正在等待安装结果/)).toBeVisible()
  expect(await screen.findByText(/探针安装任务已完成/,{},{timeout:2500})).toBeVisible()
  expect(screen.getByRole('button',{name:'升级探针：旧版机器'})).toBeEnabled()
})

it('单机详情预览后台失败，不泄漏探针 token 或开放主机密钥绕过', async () => {
  const calls=mount('/admin/monitor/9', true)
  fireEvent.click(await screen.findByRole('button',{name:'安装探针：测试机器'}))
  fireEvent.click(await screen.findByRole('button',{name:'确认提交探针任务'}))
  const failure = await screen.findByText('探针任务失败', {}, {timeout:2500})
  expect(failure).toBeVisible()
  fireEvent.click(failure)
  const details = within(failure.closest('details')!)
  expect(details.getByText(/请检查 SSH、面板访问地址和探针上报/)).toBeVisible()
  expect(details.getByRole('button',{name:'重试此项'})).toBeEnabled()
  expect(screen.queryByText(/never-render-secret-token-fixture/)).not.toBeInTheDocument()
  expect(calls.some(c=>c.url.includes('/clear-host-key'))).toBe(false)
})
