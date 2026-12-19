import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { AdminSingbox } from '@/pages/admin/AdminSingbox'

const api=vi.hoisted(()=>({apiList:vi.fn(),apiGet:vi.fn(),apiGetRaw:vi.fn(),apiPost:vi.fn(),apiPut:vi.fn(),apiDelete:vi.fn(),toast:{success:vi.fn(),error:vi.fn()}}))
vi.mock('@/api',()=>api)
vi.mock('@/contexts/ToastContext',()=>({useToast:()=>api.toast}))
afterEach(()=>{cleanup();vi.resetAllMocks()})
const existing={id:8,name:'托管 TLS',mode:'tls',server_id:7,cert_id:21,ech_enabled:true,ech_public_name:'outer.invalid',ech_config:'public-fixture',
  server_json:'{"enabled":true,"server_name":"example.invalid","alpn":["h2"],"min_version":"1.2","ech":{"enabled":true}}',
  client_json:'{"insecure":false,"utls":{"enabled":true,"fingerprint":"chrome"},"ech":{"enabled":true}}'}
async function setup(){
  api.apiList.mockImplementation(async (url:string)=>({
    '/api/admin/servers':[{id:7,name:'甲服务器'}],
    '/api/admin/sb/tls':[existing,{id:9,name:'旧 TLS',mode:'reality',server_json:'{"server_name":"legacy.invalid","private_key":"fake"}'}, {id:10,name:'标准 Reality',mode:'reality',server_id:7,server_json:'{"enabled":true,"server_name":"reality.invalid","reality":{"enabled":true,"private_key":"hidden-fixture","short_id":["hidden-short"],"handshake":{"server":"target.invalid","server_port":8443}}}',client_json:'{"utls":{"enabled":true,"fingerprint":"firefox"}}'}],
    '/api/admin/certs':[{id:21,name:'托管证书',status:'valid',domain:'example.invalid'}],
  } as Record<string,unknown[]>)[url]||[])
  api.apiGet.mockResolvedValue({nodes:[]})
  await act(async()=>{render(<MemoryRouter><AdminSingbox/></MemoryRouter>)})
}
it('edits real managed TLS via the cert endpoint, retaining policy and ECH without returning secrets',async()=>{
  await setup()
  fireEvent.mouseDown(screen.getByRole('tab',{name:/TLS 配置/}),{button:0,ctrlKey:false})
  expect(await screen.findByText(/SNI：example.invalid/)).toBeVisible()
  fireEvent.click(screen.getByRole('button',{name:'编辑 TLS 托管 TLS'}))
  const form=within(await screen.findByRole('dialog'))
  expect(form.getByLabelText('ALPN（逗号分隔）')).toHaveValue('h2')
  expect(form.getByLabelText('最低 TLS 版本')).toHaveValue('1.2')
  expect(form.getByLabelText('uTLS 指纹')).toHaveValue('chrome')
  fireEvent.change(form.getByLabelText('配置名称'),{target:{value:'新名称'}})
  api.apiPut.mockResolvedValue({...existing,name:'新名称'})
  await act(async()=>{fireEvent.click(form.getByRole('button',{name:'保存 TLS'}))})
  expect(api.apiPut).toHaveBeenCalledExactlyOnceWith('/api/admin/sb/tls/cert/8',{name:'新名称',server_name:'example.invalid',server_id:7,cert_id:21,insecure:false,ech_enabled:true,alpn:['h2'],min_version:'1.2',max_version:'',fingerprint:'chrome'})
  fireEvent.click(screen.getByRole('button',{name:'查看 TLS 旧 TLS'}))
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

it('filters grouped TLS, safely pre-fills Reality and never submits or renders key material',async()=>{
  await setup()
  fireEvent.mouseDown(screen.getByRole('tab',{name:/TLS 配置/}),{button:0,ctrlKey:false})
  fireEvent.change(await screen.findByRole('textbox',{name:'搜索 TLS 配置'}),{target:{value:'reality.invalid'}})
  const group=within(screen.getByRole('region',{name:'甲服务器'}))
  expect(group.queryByText('托管 TLS')).not.toBeInTheDocument()
  fireEvent.click(group.getByRole('button',{name:'编辑 TLS 标准 Reality'}))
  const form=within(await screen.findByRole('dialog'))
  expect(form.getByLabelText('握手目标')).toHaveValue('target.invalid')
  expect(form.getByLabelText('握手端口')).toHaveValue(8443)
  expect(form.queryByDisplayValue(/hidden/)).not.toBeInTheDocument()
  api.apiPut.mockResolvedValue({id:10})
  await act(async()=>{fireEvent.click(form.getByRole('button',{name:'保存 TLS'}))})
  expect(api.apiPut).toHaveBeenCalledExactlyOnceWith('/api/admin/sb/tls/reality/10',{name:'标准 Reality',server_id:7,server_name:'reality.invalid',fingerprint:'firefox',handshake_server:'target.invalid',handshake_port:8443})
})
it.each(['reality','selfsigned'] as const)('creates %s without posting key material or weakening verification',async(kind)=>{
  await setup()
  fireEvent.mouseDown(screen.getByRole('tab',{name:/TLS 配置/}),{button:0,ctrlKey:false})
  fireEvent.click(await screen.findByRole('button',{name:'在 甲服务器 新建 TLS'}))
  const form=within(await screen.findByRole('dialog'))
  fireEvent.change(form.getByLabelText('创建类型'),{target:{value:kind}})
  fireEvent.change(form.getByLabelText('配置名称'),{target:{value:'新配置'}})
  fireEvent.change(form.getByLabelText(/SNI/),{target:{value:'new.invalid'}})
  api.apiPost.mockImplementation(async path=>({id:path==='/api/admin/certs/self-signed'?91:92}))
  await act(async()=>{fireEvent.click(form.getByRole('button',{name:'保存 TLS'}))})
  const common={name:'新配置',server_id:7,server_name:'new.invalid'}
  if(kind==='reality'){
    expect(api.apiPost).toHaveBeenCalledExactlyOnceWith('/api/admin/sb/tls/reality',{...common,fingerprint:'',handshake_server:'',handshake_port:443})
  }else{
    expect(api.apiPost.mock.calls).toEqual([['/api/admin/certs/self-signed',{name:'新配置',server_name:'new.invalid',days:365}],['/api/admin/sb/tls/cert',{...common,cert_id:91,insecure:false,ech_enabled:false,fingerprint:'',alpn:[],min_version:'',max_version:''}]])
  }
})
it('shows saved public ECH info and saves an outer name update without sending key material', async()=>{
  await setup()
  fireEvent.mouseDown(screen.getByRole('tab',{name:/TLS 配置/}),{button:0,ctrlKey:false})
  fireEvent.click(await screen.findByRole('button',{name:'编辑 TLS 托管 TLS'}))
  const form=within(await screen.findByRole('dialog'))
  expect(form.getByLabelText('ECH 公开名称')).toHaveValue('outer.invalid')
  expect(form.getByLabelText('已保存 ECH 公共配置')).toHaveValue('public-fixture')
  fireEvent.change(form.getByLabelText('ECH 公开名称'),{target:{value:'new-outer.invalid'}})
  api.apiPut.mockResolvedValue({id:8})
  await act(async()=>{fireEvent.click(form.getByRole('button',{name:'保存 TLS'}))})
  expect(api.apiPut).toHaveBeenCalledWith('/api/admin/sb/tls/cert/8',expect.objectContaining({ech_enabled:true,ech_public_name:'new-outer.invalid',insecure:false}))
  expect(api.apiPut.mock.calls[0][1]).not.toHaveProperty('ech_key_token')
})
it('retains a legacy inline certificate and SNI without copying its private key into the form or request',async()=>{
  api.apiList.mockImplementation(async path=>path==='/api/admin/sb/tls'?[{id:12,name:'内联旧证书',mode:'tls',server_json:'{"enabled":true,"server_name":"old.invalid","certificate":"stored-cert","key":"stored-private"}',client_json:'{"insecure":false}'}]:[])
  api.apiGet.mockResolvedValue({nodes:[]})
  await act(async()=>{render(<MemoryRouter><AdminSingbox/></MemoryRouter>)})
  fireEvent.mouseDown(screen.getByRole('tab',{name:/TLS 配置/}),{button:0,ctrlKey:false})
  fireEvent.click(await screen.findByRole('button',{name:'编辑 TLS 内联旧证书'}))
  const form=within(await screen.findByRole('dialog'))
  expect(form.getByLabelText(/SNI/)).toHaveAttribute('readonly')
  expect(form.queryByDisplayValue('stored-private')).not.toBeInTheDocument()
  fireEvent.change(form.getByLabelText('ALPN（逗号分隔）'),{target:{value:'h2'}})
  api.apiPut.mockResolvedValue({id:12})
  await act(async()=>{fireEvent.click(form.getByRole('button',{name:'保存 TLS'}))})
  expect(api.apiPut).toHaveBeenCalledWith('/api/admin/sb/tls/cert/12',expect.objectContaining({server_name:'old.invalid',insecure:false,alpn:['h2']}))
  expect(JSON.stringify(api.apiPut.mock.calls[0][1])).not.toMatch(/stored-private|stored-cert/)
})
it('replaces Reality Short ID only with explicitly entered valid values',async()=>{
  await setup()
  fireEvent.mouseDown(screen.getByRole('tab',{name:/TLS 配置/}),{button:0,ctrlKey:false})
  fireEvent.click(await screen.findByRole('button',{name:'编辑 TLS 标准 Reality'}))
  const form=within(await screen.findByRole('dialog'))
  const input=form.getByLabelText(/新的 Reality Short ID/)
  expect(input).toHaveValue('')
  fireEvent.change(input,{target:{value:'abc'}})
  fireEvent.click(form.getByRole('button',{name:'保存 TLS'}))
  expect(api.apiPut).not.toHaveBeenCalled()
  fireEvent.change(input,{target:{value:'AB12, ef34'}})
  api.apiPut.mockResolvedValue({id:10})
  await act(async()=>{fireEvent.click(form.getByRole('button',{name:'保存 TLS'}))})
  expect(api.apiPut).toHaveBeenCalledWith('/api/admin/sb/tls/reality/10',expect.objectContaining({short_ids:['ab12','ef34']}))
  expect(JSON.stringify(api.apiPut.mock.calls[0][1])).not.toMatch(/hidden-short|hidden-fixture/)
})
