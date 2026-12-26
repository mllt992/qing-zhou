import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { AdminServers } from '@/pages/admin/AdminServers'
const api=vi.hoisted(()=>({apiGet:vi.fn(),apiList:vi.fn(),apiPut:vi.fn(),apiPost:vi.fn(),apiDelete:vi.fn(),toast:{success:vi.fn(),error:vi.fn()}}))
vi.mock('@/api',()=>api)
vi.mock('@/contexts/ToastContext',()=>({useToast:()=>api.toast}))
afterEach(()=>{cleanup();vi.resetAllMocks()})
it('shows no inline machine checklist and confirms all eligible machines for the current component', async()=>{
  const online={id:1,name:'演示甲',host:'192.0.2.1',status:'online',enabled:true,probe_enabled:true,probe_version:'1.0',probe_target_version:'v0.5.10',probe_outdated:false}
  const probe={...online,id:2,name:'演示乙',probe_outdated:true}
  const offline={...probe,id:3,name:'演示丙',status:'offline'}
  const noProbeTarget={...probe,id:4,name:'演示丁',probe_target_version:undefined}
  api.apiList.mockImplementation(async(path:string)=>path.endsWith('/servers')?[online,probe,offline,noProbeTarget]:[])
  api.apiGet.mockImplementation(async(path:string)=>path.endsWith('/singbox')?{current_release_version:'1.14.10',min_supported:'1.11.0',nodes:[{server_id:1,version:'1.14.5',checked_at:1000,upgradable:true},{server_id:2,version:'1.14.10',checked_at:1000,upgradable:true},{server_id:3,version:'1.14.4',checked_at:1000,upgradable:true}]}:{})
  api.apiPost.mockResolvedValue({started:false})
  render(<MemoryRouter initialEntries={['/admin/servers']}><AdminServers/></MemoryRouter>)
  const pane=within(await screen.findByRole('region',{name:'机器更新'}))
  expect(pane.getByRole('status')).toHaveTextContent('待升级 1 台')
  expect(pane.getByText('内核目标 1.14.10')).toBeVisible()
  const outdated = screen.getByLabelText('已检查的 sing-box 内核 1.14.5 低于发布目标 1.14.10')
  expect(outdated).toHaveTextContent('可升级')
  expect(screen.queryByText(/已检版本低于发布目标/)).not.toBeInTheDocument()
  expect(pane.queryByRole('checkbox')).not.toBeInTheDocument()
  expect(pane.queryByText('演示甲')).not.toBeInTheDocument()
  fireEvent.click(within(pane.getByRole('group',{name:'更新组件'})).getByRole('button',{name:'资源探针'}))
  expect(pane.getByRole('status')).toHaveTextContent('待升级 1 台')
  expect(pane.getByText('探针目标 v0.5.10')).toBeVisible()
  expect(pane.queryByText('演示丙')).not.toBeInTheDocument()
  fireEvent.click(pane.getByRole('button',{name:'一键升级'}))
  const confirm=within(await screen.findByRole('dialog',{name:/逐台更新 资源探针/}))
  expect(confirm.getByText(/本次更新全部符合条件的机器：演示乙。/)).toBeVisible()
  expect(confirm.queryByText(/演示丁/)).not.toBeInTheDocument()
  expect(api.apiPost).not.toHaveBeenCalled()
  fireEvent.click(confirm.getByRole('button',{name:'确认'}))
  await waitFor(()=>expect(api.apiPost).toHaveBeenCalledExactlyOnceWith('/api/admin/monitor/servers/2/probe/upgrade',undefined,expect.anything()))
  const result = await pane.findByText(/状态未确认，已停止队列 1 台/)
  expect(result).toBeVisible()
  expect(pane.getByText(/演示乙：状态未确认/)).not.toBeVisible()
  fireEvent.click(result)
  expect(pane.getByText(/演示乙：状态未确认/)).toBeVisible()
})

it('requires confirmation before changing local management and keeps monitoring available', async () => {
  let managed = false
  api.apiList.mockResolvedValue([])
  api.apiGet.mockImplementation(async (path: string) => path.endsWith('/singbox')
    ? {local_managed: managed, nodes: [{server_id: 0, name: '面板本机', upgradable: managed}]}
    : {})
  api.apiPut.mockImplementation(async (_, body) => ({ local_managed: managed = body.enabled }))
  render(<MemoryRouter initialEntries={['/admin/servers']}><AdminServers /></MemoryRouter>)
  const toggle = await screen.findByLabelText('托管本机 sing-box')
  expect(screen.getByRole('button', {name: '本机监控'})).toBeEnabled()
  expect(screen.getByRole('button', {name: '托管升级内核'})).toBeDisabled()
  fireEvent.click(toggle)
  expect(api.apiPut).not.toHaveBeenCalled()
  fireEvent.click(await screen.findByRole('button', {name: '确认开启'}))
  await waitFor(() => expect(api.apiPut).toHaveBeenCalledWith('/api/admin/nodes/singbox/local', {enabled:true, confirm:true}))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  fireEvent.click(toggle)
  expect(await screen.findByText(/旧凭据可能继续有效/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', {name: '确认关闭'}))
  await waitFor(() => expect(api.apiPut).toHaveBeenLastCalledWith('/api/admin/nodes/singbox/local', {enabled:false, confirm:true}))
})
