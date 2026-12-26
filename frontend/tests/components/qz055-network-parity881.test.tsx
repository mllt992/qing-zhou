import { fireEvent, render, screen, waitFor, within, cleanup } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { AdminSingbox } from '@/pages/admin/AdminSingbox'
import { AdminCerts } from '@/pages/admin/AdminCerts'
import { AdminNodes } from '@/pages/admin/AdminNodes'
import { normalizeInboundOptions, relayEligible, versionAtLeast } from '@/pages/admin/inboundOptions881'

const api = vi.hoisted(() => ({
  apiGet:vi.fn(),apiGetRaw:vi.fn(),apiList:vi.fn(),apiPost:vi.fn(),apiPut:vi.fn(),apiDelete:vi.fn(),apiDownload:vi.fn(),
  toast:{success:vi.fn(),error:vi.fn(),warning:vi.fn()}
}))
vi.mock('@/api',()=>api)
vi.mock('@/contexts/ToastContext',()=>({useToast:()=>api.toast}))
const inbound={id:1,tag:'测试入站',type:'hysteria2',listen:'::',listen_port:443,enabled:true,server_id:2,options:'{"tcp_multi_path":true,"future_flag":{"ok":true}}'}
const cert={id:1,name:'测试证书',domain:'cert.example.invalid',source:'acme'}
const group={id:2,name:'甲组',description:'仅测试',is_ai:true}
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
    const dialog=await screen.findByRole('dialog')
    const topology=within(dialog).getByRole('list',{name:'测试入站 链路方向'})
    expect(within(dialog).queryByText('配置同步状态')).not.toBeInTheDocument()
    expect(topology).toHaveTextContent('落地不可用')
    expect(topology).not.toHaveTextContent('直连出网')
    expect(topology).not.toHaveTextContent('其他入站')
    fireEvent.click(within(dialog).getByRole('button',{name:'返回入站配置'}))
    expect(screen.getByRole('textbox',{name:'搜索入站'})).toHaveValue(inbound.tag)
    const tab=screen.getByRole('tab',{name:'出口链路拓扑'})
    expect(tab).not.toHaveTextContent('(0)')
    fireEvent.mouseDown(tab,{button:0,ctrlKey:false})
    fireEvent.click(await screen.findByRole('button',{name:'返回入站配置'}))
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
    expect(sheet.getByText('历史 AI 分组。保存不会变更原有路由。')).toBeVisible()
    fireEvent.change(sheet.getByLabelText('描述'),{target:{value:'改后描述'}})
    fireEvent.click(sheet.getByRole('button',{name:'保存'}))
    await waitFor(()=>expect(api.apiPut).toHaveBeenCalledWith('/api/admin/node-groups/2',{name:'甲组',description:'改后描述',sort_order:0}))
  })
})

it('renders counts, custom listener and old structured masquerade without posting unchanged options',async()=>{
  const row={...inbound,listen:'192.0.2.6',account_count:3,credential_count:8,repair_note:'需核对落地',options:{masquerade:{type:'proxy',url:'https://example.invalid',rewrite_host:true},up_mbps:67}}
  api.apiList.mockImplementation(async (url:string)=>url.endsWith('/inbounds')?[row]:url.endsWith('/servers')?[{id:2,name:'甲服务器'}]:[])
  render(<MemoryRouter><AdminSingbox/></MemoryRouter>)
  expect(await screen.findByText('需核对落地')).toBeVisible()
  expect(screen.getByText('3')).toBeVisible()
  expect(screen.getByText('8')).toBeVisible()
  fireEvent.click(screen.getByRole('button',{name:'编辑'}))
  const pane=within(await screen.findByRole('dialog'))
  expect(pane.getByLabelText('监听地址')).toHaveValue('192.0.2.6')
  expect(pane.getByLabelText('伪装 URL')).toHaveValue('https://example.invalid')
  expect(pane.getByLabelText('上行 Mbps')).toHaveValue(67)
  fireEvent.click(pane.getByRole('button',{name:'保存入站'}))
  await waitFor(()=>expect(api.apiPut).toHaveBeenCalled())
  expect(api.apiPut.mock.calls[0][1]).not.toHaveProperty('options')
})

it('部分接口失败不阻断其他页签，并可重试后恢复缺失数据', async () => {
  let tlsUnavailable = true
  api.apiList.mockImplementation(async (path: string) => {
    if (path === '/api/admin/sb/inbounds') return [inbound]
    if (path === '/api/admin/sb/tls') {
      if (tlsUnavailable) throw new Error('server unavailable')
      return [{ id: 4, name: '恢复的 TLS', mode: 'tls', server_id: 2 }]
    }
    if (path === '/api/admin/servers') return [{ id: 2, name: '甲服务器' }]
    return []
  })
  render(<MemoryRouter><AdminSingbox/></MemoryRouter>)
  expect(await screen.findByRole('alert')).toHaveTextContent('未能更新：TLS 配置')
  expect(await screen.findByText(inbound.tag)).toBeVisible()
  fireEvent.mouseDown(screen.getByRole('tab',{name:/TLS 配置/}),{button:0,ctrlKey:false})
  tlsUnavailable = false
  fireEvent.click(within(screen.getByRole('alert')).getByRole('button',{name:'重试'}))
  expect(await screen.findByText('恢复的 TLS')).toBeVisible()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

it('显示完整分组链路与出口实际默认值，地址默认遮盖', async () => {
  api.apiList.mockImplementation(async (path: string) => ({
    '/api/admin/sb/inbounds': [{...inbound,upstream_inbound_id:3},{...inbound,id:3,server_id:5,tag:'落地入站',egress_id:4}],
    '/api/admin/servers':[{id:2,name:'入口机器'},{id:5,name:'落地机器'}],
    '/api/admin/sb/egresses':[{id:4,name:'测试出口',type:'socks',host:'out.example.invalid',port:1080,udp_mode_effective:'passthrough',connect_timeout_effective_ms:10000,inbound_count:1,password:'***'}],
  } as Record<string,unknown[]>)[path]||[])
  render(<MemoryRouter><AdminSingbox/></MemoryRouter>)
  fireEvent.mouseDown(await screen.findByRole('tab',{name:/出口链路拓扑/}),{button:0,ctrlKey:false})
  const chain=await screen.findByRole('list',{name:'测试入站 链路方向'})
  expect(chain).toHaveTextContent(/客户端.*入口机器.*落地机器.*测试出口.*互联网/)
  expect(chain).not.toHaveTextContent('out.example.invalid')
  expect(screen.getByText(/UDP：透传.*10000 ms/)).toBeVisible()
  expect(screen.getByText(/1 个直接绑定入站/)).toBeVisible()
  fireEvent.click(screen.getByRole('button',{name:'显示连接信息'}))
  expect(chain).toHaveTextContent('out.example.invalid')
  fireEvent.click(screen.getByRole('button',{name:'编辑',exact:true}))
  expect(within(await screen.findByRole('dialog')).getByLabelText('密码')).toHaveValue('')
})

it('keeps machine cards expanded and scopes group create, preview, and reorder',async()=>{
  let rows=[{...inbound,id:1,tag:'甲一'},{...inbound,id:2,tag:'乙一',server_id:4},{...inbound,id:3,tag:'甲二'}]
  api.apiList.mockImplementation(async (url:string)=>url.endsWith('/inbounds')?rows:url.endsWith('/servers')?[{id:2,name:'甲服务器'},{id:4,name:'乙服务器'}]:[])
  api.apiPost.mockImplementation(async (path:string, body:{server_id:number; previous_ids:number[]; ids:number[]})=>{
    expect(path).toBe('/api/admin/sb/inbounds/reorder')
    expect(body).toEqual({server_id:2,previous_ids:[1,3],ids:[3,1]})
    rows=[rows[2]!,rows[1]!,rows[0]!]
    return {count:2}
  })
  api.apiGetRaw.mockResolvedValue({inbounds:[]})
  render(<MemoryRouter><AdminSingbox/></MemoryRouter>)
  const group=within(await screen.findByRole('region',{name:'甲服务器'}))
  expect(group.getByText('2 / 2 已启用')).toBeVisible()
  fireEvent.click(group.getByRole('button',{name:'下移 甲一'}))
  await waitFor(()=>expect(api.apiPost).toHaveBeenCalledWith('/api/admin/sb/inbounds/reorder',{server_id:2,previous_ids:[1,3],ids:[3,1]}))
  await waitFor(()=>expect(group.getByRole('button',{name:'上移 甲一'})).toBeEnabled())
  fireEvent.click(group.getByRole('button',{name:'在 甲服务器 新建入站'}))
  const pane=within(await screen.findByRole('dialog'))
  expect(pane.getByLabelText('所属服务器')).toHaveValue('2')
  fireEvent.click(pane.getByRole('button',{name:'取消'}))
  fireEvent.click(group.getByRole('button',{name:'预览 甲服务器 配置'}))
  await waitFor(()=>expect(api.apiGetRaw).toHaveBeenCalledWith('/api/admin/sb/preview?server_id=2'))
})

it('只在二次确认后重新下发指定机器，不触发全量重建', async () => {
  render(<MemoryRouter><AdminSingbox/></MemoryRouter>)
  fireEvent.mouseDown(await screen.findByRole('tab',{name:/出口链路拓扑/}),{button:0,ctrlKey:false})
  fireEvent.click(await screen.findByRole('button',{name:'重新下发 甲服务器'}))
  expect(api.apiPost).not.toHaveBeenCalled()
  api.apiPost.mockResolvedValue({queued:2})
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button',{name:'确认重新下发'}))
  await waitFor(()=>expect(api.apiPost).toHaveBeenCalledExactlyOnceWith('/api/admin/sb/resync',{server_id:2}))
})

it('自检只传登记编号，灰度确认披露全量范围并支持取消',async()=>{
  api.apiPost.mockImplementation(async (url:string)=>url.endsWith('/listener-check')
    ? {server_id:2,checks:[{inbound_id:1,status:'unknown',message:'无可验证的回环 TCP 监听'}]}
    : {canary_id:2,queued:'all',revision:1})
  render(<MemoryRouter><AdminSingbox/></MemoryRouter>)
  fireEvent.mouseDown(await screen.findByRole('tab',{name:/出口链路拓扑/}),{button:0,ctrlKey:false})
  fireEvent.click(await screen.findByRole('button',{name:'自检入站 测试入站'}))
  expect(await screen.findByText('无可验证的回环 TCP 监听')).toBeVisible()
  expect(api.apiPost).toHaveBeenCalledExactlyOnceWith('/api/admin/sb/listener-check',{server_id:2,inbound_id:1})
  const launch=screen.getByRole('button',{name:'以 甲服务器 灰度下发'})
  fireEvent.click(launch)
  const pane=within(await screen.findByRole('dialog'))
  expect(pane.getByText(/自动下发全部托管机器/)).toBeVisible()
  fireEvent.click(pane.getByRole('button',{name:'取消'}))
  expect(api.apiPost).toHaveBeenCalledTimes(1)
  fireEvent.click(launch)
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button',{name:'确认灰度并全量下发'}))
  await waitFor(()=>expect(api.apiPost).toHaveBeenLastCalledWith('/api/admin/sb/canary',{server_id:2}))
})

it('restores single egress paste as a parse-only operation and writes only after save',async()=>{
  render(<MemoryRouter><AdminSingbox/></MemoryRouter>)
  fireEvent.mouseDown(await screen.findByRole('tab',{name:/出口链路拓扑/}),{button:0,ctrlKey:false})
  fireEvent.click(await screen.findByRole('button',{name:'新建代理出口'}))
  const sheet=within(await screen.findByRole('dialog'))
  api.apiPost.mockResolvedValueOnce({items:[{name:'测试来源',type:'http',host:'example.invalid',port:443,tls_enabled:true,password:'fixture-only'}],errors:[],truncated:0}).mockResolvedValueOnce({id:88})
  fireEvent.change(sheet.getByLabelText(/粘贴代理出口地址/),{target:{value:'https://example.invalid:443'}})
  fireEvent.click(sheet.getByRole('button',{name:'解析并填入'}))
  await waitFor(()=>expect(sheet.getByLabelText('目标主机')).toHaveValue('example.invalid'))
  expect(api.apiPost).toHaveBeenCalledExactlyOnceWith('/api/admin/sb/egresses/parse',{text:'https://example.invalid:443'})
  expect(sheet.getByLabelText(/粘贴代理出口地址/)).toHaveValue('')
  fireEvent.click(sheet.getByRole('button',{name:'保存出口'}))
  await waitFor(()=>expect(api.apiPost).toHaveBeenLastCalledWith('/api/admin/sb/egresses',expect.objectContaining({host:'example.invalid',tls_enabled:true,tls_insecure:false})))
})

it('creates a landing once, separately confirms attachment, and retries attachment without recreating',async()=>{
  const source={...inbound,type:'vless',options:'{}'}
  const landing={...source,id:99,tag:source.tag+'-landing',listen_port:444,upstream_inbound_id:0,egress_id:0}
  let created=false
  api.apiList.mockImplementation(async (url:string)=>url.endsWith('/inbounds')?(created?[source,landing]:[source]):url.endsWith('/servers')?[{id:2,name:'甲服务器'}]:[])
  api.apiPost.mockImplementation(async()=>{created=true;return landing})
  api.apiPut.mockRejectedValueOnce(new Error()).mockResolvedValueOnce({...source,upstream_inbound_id:99})
  render(<MemoryRouter><AdminSingbox/></MemoryRouter>)
  fireEvent.keyDown(await screen.findByRole('button',{name:'更多操作 测试入站'}),{key:'Enter'})
  const chainAction = await screen.findByRole('menuitem',{name:'串联新落地'})
  expect(chainAction.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  fireEvent.click(chainAction)
  const pane=within(await screen.findByRole('dialog'))
  fireEvent.change(pane.getByLabelText('监听端口'),{target:{value:'444'}})
  fireEvent.click(pane.getByRole('switch',{name:'启用',exact:true}))
  fireEvent.click(pane.getByRole('button',{name:'保存新落地'}))
  await pane.findByText(/已保存。点击确认串联/)
  expect(api.apiPut).not.toHaveBeenCalled()
  fireEvent.click(pane.getByRole('button',{name:'确认串联'}))
  await waitFor(()=>expect(api.toast.error).toHaveBeenCalledWith(expect.stringContaining('未确认串联')))
  fireEvent.click(pane.getByRole('button',{name:'确认串联'}))
  await waitFor(()=>expect(api.toast.success).toHaveBeenCalledWith(expect.stringContaining('落地已串联')))
  expect(api.apiPost).toHaveBeenCalledTimes(1)
  expect(api.apiPut).toHaveBeenLastCalledWith('/api/admin/sb/inbounds/1/landing',{upstream_inbound_id:99})
})

it('keeps a conflicting inbound draft open without retrying or replacing its captured revision',async()=>{
  api.apiList.mockImplementation(async(url:string)=>url.endsWith('/inbounds')?[{...inbound,revision:4}]:url.endsWith('/servers')?[{id:2,name:'甲服务器'}]:[])
  api.apiPut.mockRejectedValueOnce(Object.assign(new Error('入站配置已更新。'),{status:409}))
  render(<MemoryRouter><AdminSingbox/></MemoryRouter>)
  fireEvent.click(await screen.findByRole('button',{name:/^编辑$/}))
  const pane=within(await screen.findByRole('dialog'))
  fireEvent.change(pane.getByLabelText('入站标识 (tag)'),{target:{value:'my-local-draft'}})
  fireEvent.click(pane.getByRole('button',{name:'保存入站'}))
  expect(await pane.findByRole('alert')).toHaveTextContent('当前草稿保留')
  expect(pane.getByLabelText('入站标识 (tag)')).toHaveValue('my-local-draft')
  expect(pane.getByRole('button',{name:'保存入站'})).toBeDisabled()
  expect(api.apiPut).toHaveBeenCalledTimes(1)
  expect(api.apiPut).toHaveBeenCalledWith('/api/admin/sb/inbounds/1',expect.objectContaining({revision:4,tag:'my-local-draft'}))
})

it('alerts once about inbounds disabled by a missing certificate without exposing paths', async () => {
  const row = { ...inbound, enabled: false, repair_note: '证书路径无法加载，已停用' }
  api.apiList.mockImplementation(async (url: string) => url.endsWith('/inbounds') ? [row] : [])
  render(<MemoryRouter><AdminSingbox /></MemoryRouter>)
  expect(await screen.findByText('需修复')).toBeVisible()
  expect(api.toast.warning).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('1 个入站的证书路径不可用'))
})
