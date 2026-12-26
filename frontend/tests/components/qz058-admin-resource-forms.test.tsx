import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { AdminNodes } from '@/pages/admin/AdminNodes'
import { AdminServers } from '@/pages/admin/AdminServers'

const api=vi.hoisted(()=>({apiGet:vi.fn(),apiList:vi.fn(),apiPost:vi.fn(),apiPut:vi.fn(),apiDelete:vi.fn(),toast:{success:vi.fn(),error:vi.fn()}}))
vi.mock('@/api',()=>api)
vi.mock('@/contexts/ToastContext',()=>({useToast:()=>api.toast}))
afterEach(()=>{cleanup();vi.resetAllMocks()})

it('allows the backend to derive an external node name when creating from a link',async()=>{
  api.apiList.mockResolvedValue([])
  render(<MemoryRouter><AdminNodes/></MemoryRouter>)
  fireEvent.click(await screen.findByRole('button',{name:'添加节点'}))
  const pane=within(await screen.findByRole('dialog'))
  fireEvent.change(pane.getByLabelText('节点类型'),{target:{value:'external'}})
  fireEvent.change(pane.getByLabelText('分享链接'),{target:{value:'fixture://redacted#fixture'}})
  fireEvent.click(pane.getByRole('button',{name:'保存'}))
  await waitFor(()=>expect(api.apiPost).toHaveBeenCalledWith('/api/admin/nodes',expect.objectContaining({name:'',type:'external',share_link:'fixture://redacted#fixture'})))
})

it('loads mounted key names only; selected file is sent without credential payload',async()=>{
  api.apiList.mockResolvedValue([])
  api.apiGet.mockImplementation(async (url:string)=>url==='/api/admin/ssh-keys'?{configured:true,files:[{name:'fixture-file',readable:true,mode_ok:true},{name:'unsafe-mode',readable:true,mode_ok:false}]}:{})
  render(<MemoryRouter initialEntries={['/admin/servers']}><AdminServers/></MemoryRouter>)
  fireEvent.click((await screen.findAllByRole('button',{name:'新增服务器'}))[0])
  const pane=within(await screen.findByRole('dialog'))
  expect(await pane.findByRole('option',{name:'unsafe-mode（权限过松）'})).toBeDisabled()
  fireEvent.change(pane.getByLabelText('面板已挂载的私钥文件'),{target:{value:'fixture-file'}})
  fireEvent.change(pane.getByLabelText('名称'),{target:{value:'fixture server'}})
  fireEvent.change(pane.getByLabelText('主机 IP / 域名'),{target:{value:'192.0.2.7'}})
  fireEvent.click(pane.getByRole('button',{name:'保存'}))
  await waitFor(()=>expect(api.apiPost).toHaveBeenCalledWith('/api/admin/servers',expect.objectContaining({ssh_key_path:'fixture-file'})))
  expect(api.apiPost.mock.calls[0][1]).not.toHaveProperty('ssh_key')
})

it('向导 DNS 直达仅打开指定服务器，未确认前不修改域名或 DNS', async () => {
  api.apiList.mockImplementation(async (path: string) => path === '/api/admin/servers' ? [
    { id:7, name:'目标服务器', host:'192.0.2.7', domain:'right.example.invalid', domain_v6:'v6.example.invalid' },
    { id:8, name:'其他服务器', host:'192.0.2.8', domain:'other.example.invalid' },
  ] : [])
  api.apiGet.mockResolvedValue({})
  render(<MemoryRouter initialEntries={['/admin/servers?dns_server=7']}><AdminServers /></MemoryRouter>)
  const drawer = within(await screen.findByRole('dialog'))
  expect(drawer.getByLabelText('主子域名')).toHaveValue('right.example.invalid')
  expect(drawer.getByLabelText('IPv6 子域名')).toHaveValue('v6.example.invalid')
  expect(drawer.getByRole('switch',{name:'同步 Cloudflare A 记录'})).not.toBeChecked()
  expect(drawer.getByRole('switch',{name:'同步 Cloudflare AAAA 记录'})).not.toBeChecked()
  expect(api.apiPost).not.toHaveBeenCalled()
  fireEvent.click(drawer.getByRole('button',{name:'取消'}))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(api.apiPost).not.toHaveBeenCalled()
})
