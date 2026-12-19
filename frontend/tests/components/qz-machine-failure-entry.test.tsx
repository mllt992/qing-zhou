import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { AdminServers } from '@/pages/admin/AdminServers'
const api=vi.hoisted(()=>({apiGet:vi.fn(),apiList:vi.fn(),apiPut:vi.fn(),apiPost:vi.fn(),apiDelete:vi.fn(),toast:{success:vi.fn(),error:vi.fn()}}))
vi.mock('@/api',()=>api)
vi.mock('@/contexts/ToastContext',()=>({useToast:()=>api.toast}))
afterEach(()=>{cleanup();vi.resetAllMocks()})
it('rehydrates server failure, keeps raw diagnostics private, and retries only the confirmed machine from persisted intent',async()=>{
  const nodes=[{id:9,name:'演示机房',host:'192.0.2.9',status:'online',enabled:true},{id:8,name:'另一台',host:'192.0.2.8',status:'online',enabled:true}]
  const secret='ssh: dial tcp fixture-secret host hidden.example.invalid'
  let accepted=false
  api.apiList.mockImplementation(async(path:string)=>path.endsWith('/servers')?nodes:[])
  api.apiGet.mockImplementation(async(path:string)=>path.endsWith('sync-status') ? {'9':accepted?{state:'pending',revision:10}:{state:'failed',error:secret,at:1000,revision:8,recovery:'restored'}} : path.endsWith('/singbox')?{nodes:[{server_id:9,upgrade_error:'permission denied '+secret,upgraded_at:1001}]}:{})
  api.apiPost.mockImplementation(async()=>{accepted=true;return {queued:9,ticket:{epoch:'isolated-fixture',revision:10}}})
  const mount=()=>render(<MemoryRouter initialEntries={['/admin/servers']}><AdminServers/></MemoryRouter>)
  const first=mount()
  expect(await screen.findByText('配置下发失败')).toBeVisible()
  expect(await screen.findByText('内核升级失败')).toBeVisible()
  first.unmount()
  mount()
  const summary=await screen.findByText('配置下发失败')
  fireEvent.click(summary)
  const details=within(summary.closest('details')!)
  expect(details.getByText(/核对机器在线状态/)).toBeVisible()
  expect(screen.queryByText(/fixture-secret|hidden.example.invalid/)).not.toBeInTheDocument()
  expect(details.getByText('已恢复原配置，并确认服务进程运行。')).toBeVisible()
  fireEvent.click(details.getByRole('button',{name:'重试此项'}))
  const confirm=within(await screen.findByRole('dialog',{name:'重试这台机器的配置下发？'}))
  expect(confirm.getByText(/只重新读取当前已保存的配置/)).toBeVisible()
  expect(api.apiPost).not.toHaveBeenCalled()
  fireEvent.click(confirm.getByRole('button',{name:'确认'}))
  await waitFor(()=>expect(api.apiPost).toHaveBeenCalledExactlyOnceWith('/api/admin/servers/9/rebuild/retry',{}))
  expect(await screen.findByText('配置下发处理中，等待结果')).toBeVisible()
})
