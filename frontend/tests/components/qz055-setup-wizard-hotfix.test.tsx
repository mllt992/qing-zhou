import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { AdminSetup } from '@/pages/admin/AdminSetup'
const api=vi.hoisted(()=>({apiList:vi.fn(),apiPost:vi.fn(),apiPut:vi.fn(),apiGet:vi.fn(),toast:{success:vi.fn(),error:vi.fn()}}))
vi.mock('@/api',()=>api)
vi.mock('@/contexts/ToastContext',()=>({useToast:()=>api.toast}))
afterEach(()=>{cleanup();vi.resetAllMocks()})
const old={id:11,tag:'旧入站',server_id:7,type:'trojan',listen_port:443,tls_id:8,enabled:true,options:'{"secret":"placeholder"}',egress_id:7}
const setup=async(url:string)=>{
  api.apiList.mockImplementation(async (url:string)=>({
    '/api/admin/servers':[{id:7,name:'甲服务器',domain:'example.invalid'}],
    '/api/admin/sb/inbounds':[old],
    '/api/admin/sb/tls':[],
    '/api/admin/certs':[
      {id:21,name:'有效证书',domain:'example.invalid',status:'valid'},
      {id:22,name:'自签证书',domain:'example.invalid',status:'valid',self_signed:true},
      {id:23,name:'错误域名',domain:'other.example.invalid',status:'valid'},
    ],
  } as Record<string,unknown[]>)[url]||[])
  api.apiGet.mockImplementation(async (url:string)=>url.includes('sb/check')?{ok:true,stage:'check'}:{steps:[]})
  await act(async()=>{render(<MemoryRouter initialEntries={[url]}><AdminSetup/></MemoryRouter>)})
}
const next=()=>fireEvent.click(screen.getByRole('button',{name:'下一步'}))
const confirm=async()=>{fireEvent.click(screen.getByRole('button',{name:'核对并保存'}));const button=within(await screen.findByRole('dialog')).getByRole('button',{name:'确认保存'});await act(async()=>{fireEvent.click(button)})}
it('starts from the requested managed server, filters certificates, and saves a disabled inbound only after confirmation',async()=>{
  await setup('/admin/setup?from=servers&server=7')
  await screen.findByText('当前服务器：甲服务器')
  expect(screen.getByRole('link',{name:'返回服务器'})).toHaveAttribute('href','/admin/servers')
  next()
  expect(screen.getByRole('link', {name:'配置域名与 DNS'})).toHaveAttribute('href','/admin/servers?dns_server=7')
  expect(screen.getByRole('link', {name:'打开证书中心'})).toHaveAttribute('href','/admin/certs')
  expect(screen.getByRole('button',{name:'下一步'})).toBeDisabled()
  expect(screen.queryByRole('option',{name:'自签证书'})).not.toBeInTheDocument()
  expect(screen.queryByRole('option',{name:'错误域名'})).not.toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('选择受信证书'),{target:{value:'21'}})
  next()
  expect(api.apiPost).not.toHaveBeenCalled()
  api.apiPost.mockResolvedValueOnce({id:31}).mockResolvedValueOnce({id:32,server_id:7,tag:'https-proxy',enabled:false})
  await confirm()
  expect(await screen.findByText('入站「https-proxy」已保存')).toBeVisible()
  expect(api.apiPost).toHaveBeenNthCalledWith(1,'/api/admin/sb/tls/cert',{name:'example.invalid TLS',server_id:7,server_name:'example.invalid',cert_id:21,insecure:false})
  expect(api.apiPost).toHaveBeenNthCalledWith(2,'/api/admin/sb/inbounds',expect.objectContaining({server_id:7,tls_id:31,enabled:false}))
  expect(api.apiGet).not.toHaveBeenCalledWith('/api/admin/sb/check?server_id=7')
  await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'校验当前服务器配置'}))})
  expect(await screen.findByText('服务器配置通过校验；不代表已下发或客户端可达。')).toBeVisible()
  expect(api.apiGet).toHaveBeenCalledWith('/api/admin/sb/check?server_id=7')
})
it('contextually opens an existing managed inbound and updates only the entered fields',async()=>{
  await setup('/admin/setup?from=singbox&inbound=11')
  await screen.findByText('当前服务器：甲服务器')
  next()
  expect(screen.getByText(/保留已有证书/)).toBeVisible()
  next()
  expect(screen.getByLabelText('入站名称（tag）')).toHaveValue('旧入站')
  fireEvent.change(screen.getByLabelText('监听端口'),{target:{value:'444'}})
  api.apiPut.mockResolvedValue({...old,listen_port:444})
  await confirm()
  await waitFor(()=>expect(api.apiPut).toHaveBeenCalledExactlyOnceWith('/api/admin/sb/inbounds/11',{tag:'旧入站',listen_port:444}))
  expect(api.apiPost).not.toHaveBeenCalled()
})
