import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { AdminSingbox } from '@/pages/admin/AdminSingbox'

const api=vi.hoisted(()=>({apiList:vi.fn(),apiGet:vi.fn(),apiGetRaw:vi.fn(),apiPost:vi.fn(),apiPut:vi.fn(),apiDelete:vi.fn(),toast:{success:vi.fn(),error:vi.fn()}}))
vi.mock('@/api',()=>api)
vi.mock('@/contexts/ToastContext',()=>({useToast:()=>api.toast}))
afterEach(()=>{cleanup();vi.resetAllMocks()})
const existing={id:8,name:'托管 TLS',mode:'tls',server_id:7,cert_id:21,ech_enabled:true,
  server_json:'{"enabled":true,"server_name":"example.invalid","alpn":["h2"],"min_version":"1.2","ech":{"enabled":true}}',
  client_json:'{"insecure":false,"utls":{"enabled":true,"fingerprint":"chrome"},"ech":{"enabled":true}}'}
async function setup(){
  api.apiList.mockImplementation(async (url:string)=>({
    '/api/admin/servers':[{id:7,name:'甲服务器'}],
    '/api/admin/sb/tls':[existing,{id:9,name:'旧 TLS',mode:'reality',server_json:'{"server_name":"legacy.invalid","private_key":"fake"}'}],
    '/api/admin/certs':[{id:21,name:'托管证书',status:'valid',domain:'example.invalid'}],
  } as Record<string,unknown[]>)[url]||[])
  api.apiGet.mockResolvedValue({nodes:[]})
  await act(async()=>{render(<MemoryRouter><AdminSingbox/></MemoryRouter>)})
}
it('edits real managed TLS via the cert endpoint, retaining policy and ECH without returning secrets',async()=>{
  await setup()
  fireEvent.mouseDown(screen.getByRole('tab',{name:/TLS 配置/}),{button:0,ctrlKey:false})
  expect(await screen.findByText('SNI: example.invalid')).toBeVisible()
  fireEvent.click(screen.getByRole('button',{name:'编辑'}))
  const form=within(await screen.findByRole('dialog'))
  fireEvent.change(form.getByLabelText('配置名称'),{target:{value:'新名称'}})
  api.apiPut.mockResolvedValue({...existing,name:'新名称'})
  await act(async()=>{fireEvent.click(form.getByRole('button',{name:'保存 TLS'}))})
  expect(api.apiPut).toHaveBeenCalledExactlyOnceWith('/api/admin/sb/tls/cert/8',{name:'新名称',server_name:'example.invalid',server_id:7,cert_id:21,insecure:false,ech_enabled:true,alpn:['h2'],min_version:'1.2',fingerprint:'chrome'})
  fireEvent.click(screen.getByRole('button',{name:'详情'}))
  const legacy=within(await screen.findByRole('dialog'))
  expect(legacy.getByText(/此处只读/)).toBeVisible()
  expect(legacy.getByRole('button',{name:'保存 TLS'})).toBeDisabled()
  expect(legacy.queryByDisplayValue('fake')).not.toBeInTheDocument()
})
it('redacts example credentials and runs check against the preview server without green-lighting structure-only validation',async()=>{
  await setup()
  api.apiGetRaw.mockResolvedValue({inbounds:[{tag:'demo',users:[{password:'fake-pw'}],tls:{key:'fake-key'}}]})
  await act(async()=>{fireEvent.mouseDown(screen.getByRole('tab',{name:'配置预览'}),{button:0,ctrlKey:false})})
  await act(async()=>{fireEvent.change(screen.getByRole('combobox',{name:'预览服务器'}),{target:{value:'7'}})})
  expect(api.apiGetRaw).toHaveBeenLastCalledWith('/api/admin/sb/preview?server_id=7')
  expect(screen.getByText(/已隐藏/,{selector:'pre'})).not.toHaveTextContent(/fake-pw|fake-key/)
  api.apiGet.mockResolvedValue({ok:true,stage:'no-binary'})
  await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'校验所选服务器'}))})
  expect(api.apiGet).toHaveBeenLastCalledWith('/api/admin/sb/check?server_id=7')
  expect(await screen.findByText('只完成结构检查，未执行 sing-box 校验。')).toBeVisible()
})
