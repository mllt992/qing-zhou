import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { ToastProvider } from '@/contexts/ToastContext'
import { UserSub } from '@/pages/user/UserSub'
import { UserOrders } from '@/pages/user/UserOrders'
import { UserPoints } from '@/pages/user/UserPoints'
import { UserRouting } from '@/pages/user/UserRouting'

vi.mock('@/contexts/AuthContext',()=>({useAuth:()=>({user:{points:900},fetchMe:vi.fn()})}))
vi.setConfig({testTimeout: 20000})
const json=(data: unknown,status=200,msg='读取失败')=>new Response(JSON.stringify({code:0,data,msg}),{status})
const mount=(el:React.ReactNode)=>render(<MemoryRouter><ToastProvider>{el}</ToastProvider></MemoryRouter>)
afterEach(()=>{cleanup();vi.unstubAllGlobals()})

describe('用户实际页面：v0.5.6 功能回归',()=>{
  it('分套餐节点读取真实对象，选中后只修改明确选择的节点',async()=>{
    const fetch=vi.fn(async (path:string, _r?:RequestInit)=>{
      if(path==='/api/user/nodes')return json([
        {key:'one',name:'线路甲',plans:[{id:17,name:'海鸥套餐'}],disabled:false},
        {key:'two',name:'线路乙',plans:[{id:29,name:'灯塔套餐'}],disabled:false},
      ])
      return json([])
    })
    vi.stubGlobal('fetch',fetch)
    mount(<UserSub />)
    const section=await screen.findByRole('region',{name:'海鸥套餐节点'})
    expect(within(section).getByText('来源套餐：海鸥套餐')).toBeVisible()
    fireEvent.click(within(section).getByRole('checkbox',{name:'选择节点 线路甲'}))
    fireEvent.click(screen.getByRole('button',{name:'停用已选'}))
    await waitFor(()=>expect(fetch.mock.calls.find(([p])=>p==='/api/user/nodes/bulk')?.[1]?.body).toBe(JSON.stringify({enable:[],disable:['one']})))
    expect(screen.getByRole('switch',{name:'启用节点 线路乙'})).toBeChecked()
  })
  it('恢复通用代理编辑，现有密码不显示，取消无写且保存仅走自身 API',async()=>{
    const fetch=vi.fn(async (path:string, r?:RequestInit)=>path==='/api/user/proxy-account'&&(!r?.method || r.method==='GET')?json({username:'current-account',password:'fixture-not-real',expires_at:0}):json([]))
    vi.stubGlobal('fetch',fetch)
    mount(<UserSub />)
    const open=await screen.findByRole('button',{name:'编辑通用代理账号'})
    fireEvent.click(open)
    let d=within(await screen.findByRole('dialog'))
    expect(d.getByLabelText('新代理密码')).toHaveValue('')
    fireEvent.click(d.getByRole('button',{name:'取消'}))
    expect(fetch.mock.calls.some(([,r])=>r?.method==='PUT')).toBe(false)
    fireEvent.click(open)
    d=within(await screen.findByRole('dialog'))
    fireEvent.change(d.getByLabelText('代理用户名'),{target:{value:'updated-account'}})
    fireEvent.click(d.getByRole('button',{name:'确认保存'}))
    await waitFor(()=>expect(fetch.mock.calls.find(([p,r])=>p==='/api/user/proxy-account'&&r?.method==='PUT')?.[1]?.body)
      .toBe(JSON.stringify({username:'updated-account',password:'fixture-not-real',expires_at:0})))
  })
  it('订单按真实 success 状态显示和筛选，测算失败阻止退款申请',async()=>{
    const fetch=vi.fn(async (path:string,_r?:RequestInit)=>{
      if(path==='/api/user/orders'||path.startsWith('/api/user/orders?'))return json([{id:1,name:'测试订单',status:'success',type:'plan',price_points:100},{id:2,name:'旧订单',status:'refunded',type:'traffic',refunded_points:50}])
      if(path.endsWith('/refund-preview')) return json(null,500,'测算暂不可用')
      return json([])
    })
    vi.stubGlobal('fetch',fetch);mount(<UserOrders />)
    await screen.findByText('测试订单')
    fireEvent.click(within(screen.getByRole('group',{name:'订单状态'})).getByRole('button',{name:'已完成'}))
    expect(screen.queryByText('旧订单')).not.toBeInTheDocument()
    expect(screen.getByText('已完成',{selector:'td *'})).toBeVisible()
    fireEvent.click(screen.getByRole('button',{name:'申请退款'}))
    expect(await screen.findByText('测算暂不可用',{exact:false})).toBeVisible()
    fireEvent.change(screen.getByLabelText('退款原因'),{target:{value:'测试'}})
    expect(screen.getByRole('button',{name:'提交申请'})).toBeDisabled()
    expect(fetch.mock.calls.some(([,r])=>r?.method==='POST')).toBe(false)
  })
  it('积分按正式流水类型与收支筛选，并按当前范围计算',async()=>{
    vi.stubGlobal('fetch',vi.fn(async()=>json({transactions:[
      {id:1,type:'purchase',amount:-10,balance_after:90,note:'购买测试',created_at:1766210000},
      {id:2,type:'redeem',amount:25,balance_after:115,note:'兑换测试',created_at:1766210060},
    ]})))
    mount(<UserPoints />)
    expect(await screen.findByText('兑换测试')).toBeVisible()
    fireEvent.click(within(screen.getByRole('group',{name:'收支'})).getByRole('button',{name:'支出'}))
    expect(screen.queryByText('兑换测试')).not.toBeInTheDocument()
    expect(screen.getByText('购买测试')).toBeVisible()
    expect(within(screen.getByRole('region',{name:'筛选结果积分收支'})).getByText('−10')).toBeVisible()
  })
  it('分流遵循后端控制字段，屏蔽动作为 block、删除带版本，并区分导入预览和确认',async()=>{
    const view={version:1000000001,enabled:true,permissions:{user_rules:true,user_import:true},has_ai_nodes:false,
      my_rules:[{id:9,name:'旧规则',action:'block',enabled:true}],
      admin_rules:[{id:3,name:'强制规则',control:'locked',enabled:false},{id:4,name:'可选规则',control:'optional',enabled:true}]}
    const fetch=vi.fn(async(path:string,r?:RequestInit)=>path==='/api/user/routing'?json(view):
      path.endsWith('/routing/parse')?json({stats:{accepted:1,skipped:0},issues:[]}):path.endsWith('/rules/import')&&String(r?.body).includes('dry_run')?json({preview_id:'fake-preview',stats:{accepted:1},sample:[]}):json({}))
    vi.stubGlobal('fetch',fetch);mount(<UserRouting/>)
    expect(await screen.findByText('停用（系统锁定）')).toBeVisible()
    expect(screen.queryByRole('switch',{name:'启用系统规则 强制规则'})).not.toBeInTheDocument()
    expect(screen.getByRole('switch',{name:'启用系统规则 可选规则'})).toBeChecked()
    const u = userEvent.setup()
    await u.click(screen.getByRole('button',{name:'新建自定义规则'}))
    let d=within(await screen.findByRole('dialog'))
    fireEvent.change(d.getByLabelText('规则名称'),{target:{value:'阻止外部测试域名'}})
    fireEvent.change(d.getByLabelText('执行动作'),{target:{value:'block'}})
    fireEvent.change(d.getByLabelText('规则条目'),{target:{value:'DOMAIN,example.invalid'}})
    await u.click(d.getByRole('button',{name:'保存规则'}))
    await waitFor(()=>expect(fetch.mock.calls.find(([p,r])=>p.endsWith('/routing/rules')&&r?.method==='POST')?.[1]?.body).toContain('"action":"block"'))
    await u.click(await screen.findByRole('button',{name:'删除 旧规则'}))
    expect(fetch.mock.calls.some(([,r])=>r?.method==='DELETE')).toBe(false)
    await u.click(within(await screen.findByRole('dialog')).getByRole('button',{name:'确认',exact:true}))
    await waitFor(()=>expect(fetch.mock.calls.some(([p,r])=>p.endsWith('/rules/9?version=1000000001')&&r?.method==='DELETE')).toBe(true))
    await u.click(await screen.findByRole('button',{name:'导入规则'}))
    d=within(await screen.findByRole('dialog'))
    fireEvent.change(d.getByLabelText('规则文本'),{target:{value:'DOMAIN,fixture.invalid'}})
    await u.click(d.getByRole('button',{name:'解析并预览'}))
    await d.findByText(/accepted/)
    expect(fetch.mock.calls.filter(([p])=>p.endsWith('/rules/import'))).toHaveLength(1)
    fireEvent.change(d.getByLabelText('规则名称'),{target:{value:'导入测试'}})
    await u.click(d.getByRole('button',{name:'确认导入'}))
    await waitFor(()=>expect(fetch.mock.calls.some(([p,r])=>p.endsWith('/rules/import')&&JSON.parse(String(r?.body)).preview_id==='fake-preview')).toBe(true))
  })
})
