import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AdminNodes } from '@/pages/admin/AdminNodes'
import { AdminCerts } from '@/pages/admin/AdminCerts'
import { AdminServers } from '@/pages/admin/AdminServers'
import { safeMachineFailure } from '@/pages/admin/machineFailure'

const api = vi.hoisted(() => ({
  apiGet: vi.fn(), apiList: vi.fn(), apiPost: vi.fn(), apiPut: vi.fn(), apiDelete: vi.fn(), apiGetRaw: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}))
vi.mock('@/api', () => api)
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => api.toast }))
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.resetAllMocks() })

it('node global order can be staged from a filtered group, then saves all node IDs in order', async () => {
  api.apiList.mockImplementation(async (path:string) => path.endsWith('/nodes') ? [{id:1,name:'甲',group_ids:[2]},{id:3,name:'乙'}] : path.endsWith('/node-groups') ? [{id:2,name:'测试组'}] : [])
  render(<AdminNodes />)
  fireEvent.click(await screen.findByRole('button', { name:'测试组' }))
  fireEvent.click(screen.getByRole('button', { name:'全局排序' }))
  const drawer = within(await screen.findByRole('dialog', {name:'节点全局排序'}))
  fireEvent.click(drawer.getByRole('button', {name:'上移 乙'}))
  expect(api.apiPost).not.toHaveBeenCalled()
  fireEvent.click(drawer.getByRole('button', {name:'保存全局顺序'}))
  await waitFor(()=>expect(api.apiPost).toHaveBeenCalledExactlyOnceWith('/api/admin/nodes/reorder',{ids:[3,1],expected_ids:[1,3]}))
})

it('displays existing certificate checks and downloads real PEM, never rendering key material', async () => {
  api.apiList.mockResolvedValue([{ id:7, name:'站点证书', source:'acme', actual_chain:'Test chain', actual_key_type:'ECDSA', verify_error:'fixture failed' }])
  api.apiGet.mockResolvedValue({certificate:'-----BEGIN CERTIFICATE-----\nfixture\n-----END CERTIFICATE-----',key:'-----BEGIN PRIVATE KEY-----\nsynthetic\n-----END PRIVATE KEY-----'})
  const clicked = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function(this: HTMLAnchorElement) {
    expect(this.download).toBe('certificate-7.chain.pem')
  })
  const create = vi.fn().mockReturnValue('blob:https://example.invalid/fixture')
  vi.stubGlobal('URL', class extends URL { static createObjectURL = create; static revokeObjectURL = vi.fn() })
  render(<AdminCerts />)
  expect(await screen.findByText('Test chain')).toBeVisible()
  expect(screen.getByText('ECDSA')).toBeVisible()
  fireEvent.click(screen.getByText('签发 / 核验异常'))
  expect(screen.getByText('证书核验：fixture failed')).toBeVisible()
  fireEvent.click(screen.getByRole('button', {name:'导出'}))
  const drawer = within(await screen.findByRole('dialog', {name:'导出：站点证书'}))
  expect(api.apiGet).not.toHaveBeenCalled()
  fireEvent.click(drawer.getByRole('button', {name:'下载证书链 PEM'}))
  await waitFor(()=>expect(clicked).toHaveBeenCalledTimes(1))
  expect(api.apiGet).toHaveBeenCalledExactlyOnceWith('/api/admin/certs/7/export')
  expect(create.mock.calls[0][0]).toBeInstanceOf(Blob)
  expect(drawer.queryByText(/synthetic/)).not.toBeInTheDocument()
})

const machine = { id:9,name:'运营机房',host:'192.0.2.9',status:'online',traffic_reset_day:7,traffic_reset_minute:615,traffic_accounting_mode:'max',metrics:{cpu_percent:2} }
const renderServers = (path: string, server = machine) => {
  api.apiList.mockImplementation(async (url:string) => url === '/api/admin/servers' || url === '/api/admin/monitor/servers' ? [server] : [])
  api.apiGet.mockImplementation(async (url:string) => url.endsWith('/traffic-analysis') ? {
    usage:{total:1048576,rx:1048576,tx:0,sample_count:3}, cycle_start:1720000000,next_reset:1722600000,limit_bytes:0,accounting_mode:'max',
    daily:[{date:'2024-07-01',rx:1048576,tx:0,total:1048576}],
    service:{user_coverage_complete:false,unallocated_total:0,users:[{user_id:2,name:'实测用户',direct_total:1048576,relay_total:0,total:1048576,billable_total:1048576}]},
    projection:{available:false,reason:'覆盖不足'},
  } : url.includes('/traffic-status?') ? {from:1720000000,to:1720003600,bucket_sec:60,sample_count:0,points:[],gaps:[]} : {machines:[],servers:[],nodes:[]})
  render(<MemoryRouter initialEntries={[path]}><Routes><Route path="/admin/servers" element={<AdminServers/>}/><Route path="/admin/monitor/:id" element={<AdminServers/>}/></Routes></MemoryRouter>)
}

it('opens existing read-only cycle analysis, separates measured user attribution, and reports incomplete coverage', async () => {
  renderServers('/admin/servers')
  fireEvent.click(await screen.findByRole('button', {name:'流量分析'}))
  const pane = within(await screen.findByRole('dialog', {name:'流量分析：运营机房'}))
  expect(await pane.findByText('周期已用：1.00 MB')).toBeVisible()
  expect(pane.getByText('实测用户')).toBeVisible()
  expect(pane.getByText(/未采集的流量不会按 0/)).toBeVisible()
  expect(api.apiGet).toHaveBeenCalledWith('/api/admin/monitor/servers/9/traffic-analysis',expect.objectContaining({signal:expect.any(AbortSignal)}))
  expect(api.apiPut).not.toHaveBeenCalled()
})

it('hydrates saved monitor asset policy and explicitly calibrates only the current saved cycle',async()=>{
  renderServers('/admin/monitor/9')
  fireEvent.click(await screen.findByRole('button',{name:'编辑资产'}))
  const assetDialog = await screen.findByRole('dialog',{name:'编辑资产：运营机房'})
  const pane = within(assetDialog)
  const assetGrid = assetDialog.querySelector('.grid.content-start')
  expect(assetGrid).toHaveClass('items-start', 'gap-3', 'grid-cols-1', 'sm:grid-cols-2', 'overflow-y-auto')
  expect(assetGrid).not.toContainElement(pane.getByRole('button',{name:'保存资产'}))
  expect(pane.getByLabelText('每月流量重置日')).toHaveValue(7)
  expect(pane.getByLabelText('流量重置时间（服务器时区）')).toHaveValue('10:15')
  expect(pane.getByLabelText('流量计费口径')).toHaveValue('max')
  fireEvent.change(pane.getByLabelText('校准当前周期已用流量 (GiB)'),{target:{value:'1.5'}})
  fireEvent.click(pane.getByRole('button',{name:'校准流量'}))
  expect(api.apiPut).not.toHaveBeenCalled()
  const dialog = within(await screen.findByRole('dialog',{name:'确认校准机器周期流量？'}))
  fireEvent.click(dialog.getByRole('button',{name:'确认'}))
  await waitFor(()=>expect(api.apiPut).toHaveBeenCalledExactlyOnceWith('/api/admin/servers/9/traffic-calibration',{used_bytes:1610612736}))
})

it('saves the full selected group independently of node search and reopens persisted group order', async () => {
  let groups=[{id:2,name:'测试组'},{id:5,name:'其他组'}]
  api.apiList.mockImplementation(async (path:string)=>path.endsWith('/nodes')?
    [{id:1,name:'甲',group_ids:[2]},{id:3,name:'乙',group_ids:[5]},{id:4,name:'丙',group_ids:[2,5]}]:path.endsWith('/node-groups')?groups:[])
  api.apiPost.mockImplementation(async (path:string,body:{ids:number[]})=>{
    if(path.endsWith('/node-groups/reorder')) groups=body.ids.map(id=>groups.find(g=>g.id===id)!)
    return {count:body.ids.length}
  })
  render(<AdminNodes />)
  fireEvent.click(await screen.findByRole('button',{name:'测试组'}))
  fireEvent.change(screen.getByRole('textbox',{name:'搜索节点'}),{target:{value:'甲'}})
  fireEvent.click(screen.getByRole('button',{name:'组内节点排序'}))
  let drawer=within(await screen.findByRole('dialog',{name:'组内节点排序'}))
  expect(drawer.queryByRole('button',{name:'上移 乙'})).not.toBeInTheDocument()
  fireEvent.click(drawer.getByRole('button',{name:'上移 丙'}))
  fireEvent.click(drawer.getByRole('button',{name:'保存组内顺序'}))
  await waitFor(()=>expect(api.apiPost).toHaveBeenCalledWith('/api/admin/nodes/reorder',{ids:[4,1],expected_ids:[1,4],group_id:2}))
  fireEvent.click(await screen.findByRole('button',{name:'分组排序'}))
  drawer=within(await screen.findByRole('dialog',{name:'分组排序'}))
  fireEvent.click(drawer.getByRole('button',{name:'上移 其他组'}))
  fireEvent.click(drawer.getByRole('button',{name:'保存分组顺序'}))
  await waitFor(()=>expect(api.apiPost).toHaveBeenCalledWith('/api/admin/node-groups/reorder',{ids:[5,2],expected_ids:[2,5]}))
  fireEvent.click(await screen.findByRole('button',{name:'分组排序'}))
  drawer=within(await screen.findByRole('dialog',{name:'分组排序'}))
  expect(drawer.getByRole('button',{name:'上移 其他组'})).toBeDisabled()
})

it('hides topology addresses until expressly enabled and acknowledges only the broken inbound', async () => {
  api.apiList.mockImplementation(async (url:string)=>({
    '/api/admin/nodes':[{id:1,name:'演示节点',type:'self_built',enabled:true,inbound_tag:'edge'}],
    '/api/admin/inbounds':[{id:17,tag:'edge',enabled:true,server_id:9,upstream_broken:true}],
    '/api/admin/servers':[{id:9,name:'演示机器',host:'192.0.2.1',host_v6:'2001:db8::1'}],
  })[url] ?? [])
  render(<AdminNodes />)
  fireEvent.mouseDown(await screen.findByRole('tab',{name:'链路拓扑'}),{button:0,ctrlKey:false})
  const panel=within(await screen.findByRole('tabpanel',{name:'链路拓扑'}))
  expect(panel.queryByText(/192\.0\.2\.1/)).not.toBeInTheDocument()
  fireEvent.click(panel.getByRole('switch',{name:'显示链路地址'}))
  expect(panel.getByText(/192\.0\.2\.1/)).toBeVisible()
  fireEvent.click(panel.getByRole('button',{name:'确认已知晓落地断开：edge'}))
  expect(api.apiPost).not.toHaveBeenCalled()
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'确认已知晓'}))
  await waitFor(()=>expect(api.apiPost).toHaveBeenCalledExactlyOnceWith('/api/admin/sb/inbounds/17/ack-upstream',{}))
  expect(api.apiPut).not.toHaveBeenCalled()
  await waitFor(()=>expect(panel.queryByRole('button',{name:'确认已知晓落地断开：edge'})).not.toBeInTheDocument())
})

it('copies the existing install command only on an explicit action without exposing the token in the page', async () => {
  const token='synthetic-probe-token'
  const clipboard=vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', Object.create(navigator, {clipboard:{value:{writeText:clipboard}}}))
  renderServers('/admin/monitor/9',{...machine,...{probe_token:token}})
  const button=await screen.findByRole('button',{name:'复制探针安装命令'})
  expect(screen.queryByText(token)).not.toBeInTheDocument()
  expect(clipboard).not.toHaveBeenCalled()
  fireEvent.click(button)
  await waitFor(()=>expect(clipboard).toHaveBeenCalledExactlyOnceWith("bash <(curl -fsSL "+location.origin+"/api/monitor/install.sh) '"+token+"'"))
  expect(screen.queryByText(token)).not.toBeInTheDocument()
})

it('adds to the chosen group and reuses an existing inbound without writing until saved', async () => {
  api.apiList.mockImplementation(async (url:string)=>({
    '/api/admin/nodes':[{id:1,name:'旧节点',type:'self_built',enabled:true,inbound_tag:'edge',group_ids:[2]}],
    '/api/admin/node-groups':[{id:2,name:'测试组'}],
    '/api/admin/inbounds':[{id:17,tag:'edge',type:'vless',enabled:true,server_id:9}],
  })[url] ?? [])
  render(<AdminNodes />)
  fireEvent.click(await screen.findByRole('button',{name:'添加节点到 测试组'}))
  let editor=within(await screen.findByRole('dialog',{name:'添加节点'}))
  expect(editor.getByRole('checkbox',{name:'测试组'})).toBeChecked()
  fireEvent.click(editor.getByRole('button',{name:'返回列表'}))
  fireEvent.click(screen.getByRole('button',{name:'复用入口到 测试组'}))
  fireEvent.click(within(await screen.findByRole('dialog',{name:'复用入口：测试组'})).getByRole('button',{name:'使用入口 edge'}))
  editor=within(await screen.findByRole('dialog',{name:'添加节点'}))
  expect(editor.getByLabelText('入口入站')).toHaveValue('edge')
  expect(editor.getByRole('checkbox',{name:'测试组'})).toBeChecked()
  expect(api.apiPost).not.toHaveBeenCalled()
  expect(api.apiPut).not.toHaveBeenCalled()
})

it('fills both DNS drafts from a managed root without publishing any records',async()=>{
  renderServers('/admin/servers',{...machine,...{host_v6:'2001:db8::9'}})
  const existing=api.apiGet.getMockImplementation()!
  api.apiGet.mockImplementation(async (url:string)=>url==='/api/admin/cf/zones'?{zones:[{name:'example.invalid'}]}:existing(url))
  fireEvent.click(await screen.findByRole('button',{name:'子域名'}))
  const form=within(await screen.findByRole('dialog'))
  fireEvent.change(await form.findByLabelText('根域'),{target:{value:'example.invalid'}})
  fireEvent.change(form.getByLabelText('子域名前缀'),{target:{value:'edge'}})
  fireEvent.click(form.getByRole('button',{name:'填入域名'}))
  expect(form.getByLabelText('IPv6 子域名')).toHaveValue('edge-v6.example.invalid')
  expect(form.getByRole('switch',{name:'同步 Cloudflare AAAA 记录'})).not.toBeChecked()
  expect(api.apiPost).not.toHaveBeenCalled()
})

it('initializes the same IPv4/IPv6 draft helper from the wizard and does not sync records', async () => {
  renderServers('/admin/servers?dns_server=9',{...machine,host_v6:'2001:db8::9'})
  const existing=api.apiGet.getMockImplementation()!
  api.apiGet.mockImplementation(async (url:string)=>url==='/api/admin/cf/zones'?{zones:[{name:'example.invalid'}]}:existing(url))
  const form=within(await screen.findByRole('dialog',{name:'配置子域名：运营机房'}))
  fireEvent.change(await form.findByLabelText('根域'),{target:{value:'example.invalid'}})
  expect(form.getByLabelText('子域名前缀')).toHaveValue('node-9')
  fireEvent.click(form.getByRole('button',{name:'填入域名'}))
  expect(form.getByLabelText('主子域名')).toHaveValue('node-9.example.invalid')
  expect(form.getByLabelText('IPv6 子域名')).toHaveValue('node-9-v6.example.invalid')
  expect(form.getByRole('switch',{name:'同步 Cloudflare A 记录'})).not.toBeChecked()
  expect(form.getByRole('switch',{name:'同步 Cloudflare AAAA 记录'})).not.toBeChecked()
  expect(api.apiPost).not.toHaveBeenCalled()
  expect(api.apiPut).not.toHaveBeenCalled()
})

it('saves only the changed server field without stale DNS or SSH values', async () => {
  renderServers('/admin/servers')
  fireEvent.click(await screen.findByRole('button', { name: '编辑' }))
  const editor = within(await screen.findByRole('dialog'))
  fireEvent.change(editor.getByLabelText('地区标签'), { target: { value: '新地区' } })
  fireEvent.click(editor.getByRole('button', { name: '保存' }))
  await waitFor(() => expect(api.apiPut).toHaveBeenCalledExactlyOnceWith('/api/admin/servers/9', { location: '新地区' }))
})

it('does not overwrite probe settings when editing a traffic cycle', async () => {
  renderServers('/admin/monitor/9')
  fireEvent.click(await screen.findByRole('button', { name: '编辑资产' }))
  const editor = within(await screen.findByRole('dialog'))
  fireEvent.change(editor.getByLabelText('每月流量重置日'), { target: { value: '15' } })
  fireEvent.click(editor.getByRole('button', { name: '保存资产' }))
  await waitFor(() => expect(api.apiPut).toHaveBeenCalledExactlyOnceWith('/api/admin/servers/9/monitor', { traffic_reset_day: 15 }))
})

it('renaming a node preserves group membership, publication switches and the link', async () => {
  api.apiList.mockImplementation(async (path: string) => path.endsWith('/nodes') ? [{
    id: 3, name: '旧名', type: 'external', group_ids: [9], enabled: true, protocol: 'trojan', share_link: 'trojan://fixture@test.invalid:443',
  }] : [])
  render(<AdminNodes />)
  fireEvent.click(await screen.findByRole('button', { name: '编辑' }))
  const editor = within(await screen.findByRole('dialog'))
  fireEvent.change(editor.getByLabelText('名称'), { target: { value: '新名' } })
  fireEvent.click(editor.getByRole('button', { name: '保存' }))
  await waitFor(() => expect(api.apiPut).toHaveBeenCalledExactlyOnceWith('/api/admin/nodes/3', { name: '新名' }))
})

it('distinguishes missing units and unstable restarts without echoing remote output', () => {
  const missing = safeMachineFailure('push', 'restart service: Unit private-name.service not found. secret')
  expect(missing).toContain('找不到')
  expect(missing).not.toMatch(/secret|private-name/)
  expect(safeMachineFailure('push', 'restart service: sing-box 未在 10 秒内就绪')).toContain('10 秒')
})
