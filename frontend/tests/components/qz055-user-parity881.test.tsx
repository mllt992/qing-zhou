import { fireEvent, render, screen, waitFor, within, cleanup } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { UserShop } from '@/pages/user/UserShop'
import { UserSub } from '@/pages/user/UserSub'
import { UserHelp } from '@/pages/user/UserHelp'

const mock=vi.hoisted(()=>({
  apiGet:vi.fn(),apiPost:vi.fn(),apiPut:vi.fn(),
  toast:{success:vi.fn(),error:vi.fn()},fetchMe:vi.fn(),
  config:{help_docs_mode:'builtin',help_docs_url:''}
}))
vi.mock('@/api',()=>mock)
vi.mock('@/contexts/ToastContext',()=>({useToast:()=>mock.toast}))
vi.mock('@/contexts/AuthContext',()=>({useAuth:()=>({user:{points:999},fetchMe:mock.fetchMe})}))
vi.mock('@/contexts/ConfigContext',()=>({useConfig:()=>({config:mock.config})}))
beforeEach(()=>{vi.resetAllMocks();mock.config.help_docs_mode='builtin';mock.config.help_docs_url=''})
afterEach(cleanup)
const sub=()=>render(<MemoryRouter><UserSub/></MemoryRouter>)
describe('用户页 V8.8.1 API 兼容',()=>{
  it('商城选择第二档和重试保留订单键，新购产生另一把键',async()=>{
    mock.apiGet.mockResolvedValue([{id:4,name:'测试套餐',type:'plan',options:[{days:30,price_points:100,traffic_bytes:1024},{days:90,price_points:260,traffic_bytes:4096}]}])
    mock.apiPost.mockRejectedValueOnce(new Error('网络断开')).mockResolvedValueOnce({order_id:58,points:739}).mockResolvedValueOnce({order_id:59,points:639})
    render(<MemoryRouter><UserShop/></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button',{name:/90 天.*260 积分/}))
    const dialog=within(await screen.findByRole('dialog'))
    expect(dialog.getByText(/90 天 ·/)).toBeInTheDocument()
    fireEvent.click(dialog.getByRole('button',{name:'确认支付'}))
    await waitFor(()=>expect(mock.toast.error).toHaveBeenCalledWith('网络断开'))
    expect(mock.toast.success).not.toHaveBeenCalled()
    fireEvent.click(dialog.getByRole('button',{name:'确认支付'}))
    await waitFor(()=>expect(mock.toast.success).toHaveBeenCalledWith(expect.stringContaining('#58')))
    await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.click(screen.getByRole('button',{name:/30 天.*100 积分/}))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button',{name:'确认支付'}))
    await waitFor(()=>expect(mock.apiPost).toHaveBeenCalledTimes(3))
    const [first,retry,distinct]=mock.apiPost.mock.calls
    expect(first[1]).toMatchObject({package_id:4,duration_days:90,idempotency_key:expect.stringMatching(/^[a-f0-9]{32}$/)})
    expect(retry[1]).toEqual(first[1])
    expect(distinct[1].duration_days).toBe(30)
    expect(distinct[1].idempotency_key).not.toBe(first[1].idempotency_key)
  },15000)
  it('自动续订采用 enabled，并且节点暂不可读时显示真实原因',async()=>{
    const plan={id:17,name:'测试套餐',status:'active',kind:'plan',used:1,traffic_limit:20,expiry_at:2000000000,auto_renew:false}
    mock.apiGet.mockImplementation(async (url:string) => {
      if(url==='/api/user/nodes') throw Object.assign(new Error('请先完成邮箱验证'),{status:403})
      if(url==='/api/user/plans')return [{...plan,auto_renew:mock.apiPut.mock.calls.length>0}]
      return url==='/api/user/subscription'?{url:'https://example.invalid/s/demo'}:[]
    })
    mock.apiPut.mockResolvedValue({id:17,auto_renew:true})
    sub()
    const renew=await screen.findByRole('switch',{name:'测试套餐 自动续费'})
    expect(screen.getByRole('alert')).toHaveTextContent('节点：请先完成邮箱验证')
    fireEvent.click(renew)
    await waitFor(()=>expect(mock.apiPut).toHaveBeenCalledWith('/api/user/plans/17/auto-renew',{enabled:true}))
    await waitFor(()=>expect(renew).toBeChecked())
  },15000)
  it('帮助尊重外部模式且不请求内部文档',async()=>{
    mock.config.help_docs_mode='external';mock.config.help_docs_url='https://docs.example.invalid/guide'
    render(<UserHelp/>)
    expect(screen.getByRole('link',{name:'打开帮助文档'})).toHaveAttribute('href','https://docs.example.invalid/guide')
    expect(mock.apiGet).not.toHaveBeenCalled()
  },15000)
  it('内部帮助的前后翻篇依序切换',async()=>{
    mock.apiGet.mockResolvedValue([{id:1,title:'第一章',content:'甲'},{id:2,title:'第二章',content:'乙'}])
    render(<UserHelp/>)
    expect(await screen.findByRole('heading',{name:'第一章'})).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button',{name:'下一篇'}))
    expect(screen.getByRole('heading',{name:'第二章'})).toBeInTheDocument()
    expect(screen.getByRole('button',{name:'下一篇'})).toBeDisabled()
  },15000)
})
