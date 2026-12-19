import { fireEvent, render, screen, waitFor, within, cleanup } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { AdminSingbox } from '@/pages/admin/AdminSingbox'
import { AdminCerts } from '@/pages/admin/AdminCerts'
import { AdminNodes } from '@/pages/admin/AdminNodes'
import { normalizeInboundOptions, relayEligible, versionAtLeast } from '@/pages/admin/inboundOptions881'

const api = vi.hoisted(() => ({
  apiGet:vi.fn(),apiGetRaw:vi.fn(),apiList:vi.fn(),apiPost:vi.fn(),apiPut:vi.fn(),apiDelete:vi.fn(),apiDownload:vi.fn(),
  toast:{success:vi.fn(),error:vi.fn()}
}))
vi.mock('@/api',()=>api)
vi.mock('@/contexts/ToastContext',()=>({useToast:()=>api.toast}))
const inbound={id:1,tag:'测试入站',type:'hysteria2',listen:'::',listen_port:443,enabled:true,server_id:2,options:'{"tcp_multi_path":true,"future_flag":{"ok":true}}'}
const cert={id:1,name:'测试证书',domain:'cert.example.invalid',source:'acme'}
const group={id:2,name:'甲组',description:'仅测试'}
const node={id:3,name:'甲节点',type:'self_built',inbound_tag:inbound.tag,enabled:true,group_ids:[2]}
beforeEach(()=>{
  vi.clearAllMocks()
  api.apiGet.mockResolvedValue({realm_min_version:'1.14.0',nodes:[{server_id:2,version:'v1.14.2+qz'}]})
  api.apiList.mockImplementation(async (path:string) => ({
    '/api/admin/sb/inbounds':[inbound],'/api/admin/inbounds':[inbound],
    '/api/admin/servers':[{id:2,name:'甲服务器'}],'/api/admin/certs':[cert],
    '/api/admin/node-groups':[group],'/api/admin/nodes':[node],
  } as Record<string, unknown[]>)[path] || [])
  api.apiPost.mockResolvedValue({})
  api.apiPut.mockResolvedValue({})
})
afterEach(cleanup)
describe('V8.8.1 网络页：只使用模拟 API',()=>{
  it('核对版本与落地条件，保留未编辑的协议数据',()=>{
    expect(versionAtLeast('v1.14.2+qz','1.14.0')).toBe(true)
    expect(versionAtLeast('','1.14.0')).toBe(false)
    expect(versionAtLeast('1.9','1.14.0')).toBe(false)
    expect(relayEligible(1,[{id:1,type:'vless',enabled:true},{id:2,type:'mixed',enabled:true},{id:3,type:'vless',enabled:false},{id:4,type:'vmess',enabled:true,upstream_inbound_id:1},{id:5,type:'trojan',enabled:true}]).map(x=>x.id)).toEqual([5])
    expect(normalizeInboundOptions('hysteria2',{realm:{server_url:'https://example.invalid ',realm_id:' example ',stun_servers:'stun.example.invalid:3478\nstun2.example.invalid:3478'},future:true})).toEqual({realm:{server_url:'https://example.invalid',realm_id:'example',stun_servers:['stun.example.invalid:3478','stun2.example.invalid:3478']},future:true})
  })
  it('真实表单 Realm 门禁与 options JSON 请求形状',async()=>{
    render(<MemoryRouter><AdminSingbox/></MemoryRouter>)
    const edit = await screen.findByRole('button',{name:/编辑测试入站|^编辑$/})
    fireEvent.click(edit)
    const sheet=within(await screen.findByRole('dialog'))
    expect(sheet.getByLabelText('协议')).toBeDisabled()
    fireEvent.click(sheet.getByRole('switch',{name:'Hysteria Realm'}))
    fireEvent.click(sheet.getByRole('button',{name:'保存入站'}))
    expect(api.apiPut).not.toHaveBeenCalled()
    fireEvent.change(sheet.getByLabelText('Realm 服务地址'),{target:{value:'https://realm.example.invalid'}})
    fireEvent.change(sheet.getByLabelText('Realm ID'),{target:{value:'room-a'}})
    fireEvent.click(sheet.getByRole('button',{name:'保存入站'}))
    await waitFor(()=>expect(api.apiPut).toHaveBeenCalledTimes(1))
    const [path, payload]=api.apiPut.mock.calls[0]
    expect(path).toBe('/api/admin/sb/inbounds/1')
    expect(JSON.parse(payload.options)).toMatchObject({realm:{server_url:'https://realm.example.invalid',realm_id:'room-a'},tcp_multi_path:true,future_flag:{ok:true}})
  }, 15000)
  it('入站详情只画所选链路，落地缺失不冒充直连，回列表保留筛选',async()=>{
    api.apiList.mockImplementation(async (path:string) => path==='/api/admin/sb/inbounds'?[{...inbound,upstream_inbound_id:1042},{...inbound,id:2,tag:'其他入站'}]:[])
    render(<MemoryRouter><AdminSingbox/></MemoryRouter>)
    fireEvent.change(await screen.findByRole('textbox',{name:'搜索入站'}),{target:{value:inbound.tag}})
    fireEvent.click(screen.getByRole('button',{name:'查看链路'}))
    const topology=await screen.findByRole('list',{name:'测试入站 链路方向'})
    expect(topology).toHaveTextContent('落地不可用')
    expect(topology).not.toHaveTextContent('直连出网')
    expect(topology).not.toHaveTextContent('其他入站')
    fireEvent.click(screen.getByRole('button',{name:'返回入站代理'}))
    expect(screen.getByRole('textbox',{name:'搜索入站'})).toHaveValue(inbound.tag)
  })
  it('HTTP 出口不会提交 UDP 透传或关闭证书校验',async()=>{
    render(<MemoryRouter><AdminSingbox/></MemoryRouter>)
    const topology=await screen.findByRole('tab',{name:/出口链路拓扑/})
    fireEvent.mouseDown(topology,{button:0,ctrlKey:false})
    fireEvent.click(await screen.findByRole('button',{name:'新建代理出口'}))
    const sheet=within(await screen.findByRole('dialog'))
    fireEvent.change(sheet.getByLabelText('出口名称'),{target:{value:'测试出口'}})
    fireEvent.change(sheet.getByLabelText('目标主机'),{target:{value:'out.example.invalid'}})
    fireEvent.change(sheet.getByLabelText('协议'),{target:{value:'http'}})
    expect(within(sheet.getByLabelText('UDP 策略')).queryByRole('option',{name:'透传'})).toBeNull()
    fireEvent.click(sheet.getByRole('switch',{name:'TLS 加密'}))
    fireEvent.change(sheet.getByLabelText('SNI'),{target:{value:'out.example.invalid'}})
    fireEvent.click(sheet.getByRole('button',{name:'保存出口'}))
    await waitFor(()=>expect(api.apiPost).toHaveBeenCalledWith('/api/admin/sb/egresses',expect.objectContaining({type:'http',tls_enabled:true,sni:'out.example.invalid'})))
    const payload=api.apiPost.mock.calls[api.apiPost.mock.calls.length-1]?.[1]
    expect(payload.tls_insecure).not.toBe(true)
  },15000)
  it('证书的 Webroot 表单发送明确验证方式及兼容策略',async()=>{
    render(<AdminCerts/>)
    fireEvent.click(await screen.findByRole('button',{name:/新建.*导入证书/}))
    const sheet=within(await screen.findByRole('dialog'))
    fireEvent.change(sheet.getByLabelText('域名'),{target:{value:'cert.example.invalid'}})
    fireEvent.change(sheet.getByLabelText('验证方式'),{target:{value:'webroot'}})
    fireEvent.change(sheet.getByLabelText('证书兼容策略'),{target:{value:'compatible'}})
    fireEvent.click(sheet.getByRole('button',{name:'创建证书'}))
    expect(api.apiPost).not.toHaveBeenCalled()
    fireEvent.change(sheet.getByLabelText('站点根目录'),{target:{value:'/srv/example'}})
    fireEvent.click(sheet.getByRole('button',{name:'创建证书'}))
    await waitFor(()=>expect(api.apiPost).toHaveBeenCalledWith('/api/admin/certs/acme',{name:'cert.example.invalid',domain:'cert.example.invalid',method:'webroot',webroot:'/srv/example',acme_profile:'compatible'},{timeoutMs:300000}))
  })
  it('节点分组编辑保留归属并走更新 API',async()=>{
    render(<AdminNodes/>)
    fireEvent.click(await screen.findByRole('button',{name:'编辑分组 甲组'}))
    const sheet=within(await screen.findByRole('dialog'))
    expect(sheet.getByLabelText('描述')).toHaveValue('仅测试')
    fireEvent.change(sheet.getByLabelText('描述'),{target:{value:'改后描述'}})
    fireEvent.click(sheet.getByRole('button',{name:'保存'}))
    await waitFor(()=>expect(api.apiPut).toHaveBeenCalledWith('/api/admin/node-groups/2',{name:'甲组',description:'改后描述',is_ai:false,sort_order:0}))
  })
})
