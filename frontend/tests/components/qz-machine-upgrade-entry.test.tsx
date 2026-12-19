import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { AdminServers } from '@/pages/admin/AdminServers'
const api=vi.hoisted(()=>({apiGet:vi.fn(),apiList:vi.fn(),apiPut:vi.fn(),apiPost:vi.fn(),apiDelete:vi.fn(),toast:{success:vi.fn(),error:vi.fn()}}))
vi.mock('@/api',()=>api)
vi.mock('@/contexts/ToastContext',()=>({useToast:()=>api.toast}))
afterEach(()=>{cleanup();vi.resetAllMocks()})
it('only queues matching confirmed selection, with independent core and probe choices', async()=>{
  const online={id:1,name:'演示甲',host:'192.0.2.1',status:'online',enabled:true,probe_enabled:true,probe_version:'1.0',probe_outdated:false}
  const probe={...online,id:2,name:'演示乙',probe_outdated:true}
  const offline={...probe,id:3,name:'演示丙',status:'offline'}
  api.apiList.mockImplementation(async(path:string)=>path.endsWith('/servers')?[online,probe,offline]:[])
  api.apiGet.mockImplementation(async(path:string)=>path.endsWith('/singbox')?{current_release_version:'1.14.10',min_supported:'1.11.0',nodes:[{server_id:1,version:'1.14.5',checked_at:1000,upgradable:true},{server_id:2,version:'1.14.10',checked_at:1000,upgradable:true},{server_id:3,version:'1.14.4',checked_at:1000,upgradable:true}]}:{})
  api.apiPost.mockResolvedValue({started:false})
  render(<MemoryRouter initialEntries={['/admin/servers']}><AdminServers/></MemoryRouter>)
  const pane=within(await screen.findByRole('region',{name:'机器更新'}))
  fireEvent.click(pane.getByRole('checkbox',{name:'演示甲'}))
  fireEvent.change(pane.getByRole('combobox',{name:'更新组件'}),{target:{value:'probe'}})
  expect(pane.queryByRole('checkbox',{name:'演示甲'})).toBeNull()
  expect(pane.queryByRole('checkbox',{name:'演示丙'})).toBeNull()
  expect(pane.getByRole('button',{name:'批量更新所选（0）'})).toBeDisabled()
  fireEvent.click(pane.getByRole('checkbox',{name:'演示乙'}))
  fireEvent.click(pane.getByRole('button',{name:'批量更新所选（1）'}))
  const confirm=within(await screen.findByRole('dialog',{name:/逐台更新 资源探针/}))
  expect(confirm.getByText(/仅更新所选机器：演示乙/)).toBeVisible()
  expect(api.apiPost).not.toHaveBeenCalled()
  fireEvent.click(confirm.getByRole('button',{name:'确认'}))
  await waitFor(()=>expect(api.apiPost).toHaveBeenCalledExactlyOnceWith('/api/admin/monitor/servers/2/probe/upgrade',undefined,expect.anything()))
  expect(await pane.findByText(/演示乙：状态未确认/)).toBeVisible()
})
