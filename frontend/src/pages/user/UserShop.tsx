import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Check, CreditCard, RefreshCw } from 'lucide-react'
import { rateSummary } from '@/components/shared/PlanBandwidth'
import { apiGet, apiPost } from '@/api'
import { formatBytes } from '@/utils/format'
import { useAuth } from '@/contexts/AuthContext'
import { useToast } from '@/contexts/ToastContext'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { UserOrders } from './UserOrders'
import { UserPoints } from './UserPoints'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/EmptyState'

interface PriceTier {
  days?: number
  duration_days?: number
  label?: string
  price_points: number
  traffic_bytes?: number
  monthly_bytes?: number
}

interface ShopPackage {
  upload_mbps?: number
  download_mbps?: number
  id: number
  name: string
  type?: string
  description?: string
  highlights?: string[]
  traffic_bytes?: number
  duration_days?: number
  stock?: number
  monthly_reset?: boolean
  monthly_bytes?: number
  price_points?: number
  options?: PriceTier[]
  queue_key?: string
  quote_versions?: Record<number, string>
  allow_advance?: boolean
}

type Selection = { pkg: ShopPackage; tier: PriceTier }
type Checkout = Selection & { key: string; previous?: Selection }
type OwnedPlan = { kind?: string; status?:string; package_id?:number; queue_key?:string }
export function UserShop() {
  const { user, fetchMe } = useAuth()
  const toast = useToast()
  const navigate = useNavigate()

  const [ownedLines, setOwnedLines] = useState<Set<string> | null>(null)
  const [plansLoadError, setPlansLoadError] = useState(false)
  const [packages, setPackages] = useState<ShopPackage[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<Checkout | null>(null)
  const [buying, setBuying] = useState(false)
  const [tab, setTab] = useState('buy')
  const [history, setHistory] = useState('orders')
  const [chosen, setChosen] = useState<Record<number, number>>({})
  const [redeemOpen, setRedeemOpen] = useState(false)
  const [code, setCode] = useState('')
  const [redeeming, setRedeeming] = useState(false)
  const redeemPending = useRef(false)
  const redeemCode = async () => {
    if (!code.trim() || redeemPending.current) return
    redeemPending.current = true
    setRedeeming(true)
    try {
      await apiPost('/api/user/points/redeem', { code: code.trim() })
      setCode('')
      setRedeemOpen(false)
      toast.success('积分兑换成功')
      await fetchMe()
    } catch (e: any) {
      toast.error(e?.message || '兑换失败')
    } finally {
      setRedeeming(false)
      redeemPending.current = false
    }
  }
  const requestPending = useRef(false)
  const openCheckout = (pkg: ShopPackage, tier: PriceTier) => {
    if (requestPending.current || pkg.stock === 0 || (typeof user?.points === 'number' && user.points < tier.price_points)) return
    const random = new Uint8Array(16)
    try { crypto.getRandomValues(random) } catch { toast.error('无法生成安全的订单标识，请刷新后重试。'); return }
    const key = Array.from(random, x=>x.toString(16).padStart(2,'0')).join('')
    setSelected({pkg,tier,key})
  }
  const labelFor = (pkg:ShopPackage,tier:PriceTier) => tier.label || (tier.days ? `${tier.days} 天` : pkg.type==='traffic'?'流量补充':'默认时长')
  const quotaFor = (pkg:ShopPackage,tier:PriceTier) => {
    const total = tier.traffic_bytes ?? pkg.traffic_bytes
    if (!total) return ''
    if (!pkg.monthly_reset) return formatBytes(total)
    const monthly = tier.monthly_bytes || (pkg.options?.length ? 0 : pkg.monthly_bytes) || Math.floor(total/Math.max(1,Math.ceil((tier.days||30)/30)))
    return `${formatBytes(monthly)} / 30 天`
  }


  const load = async () => {
    setLoading(true)
    setError('')
    try {
      const res = await apiGet<ShopPackage[] | { packages?: ShopPackage[] }>('/api/user/packages')
      setPackages(Array.isArray(res) ? res : res?.packages || [])
    } catch (e: any) {
      setError(e?.message || '加载商品列表失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
    const req = new AbortController()
    setPlansLoadError(false)
    apiGet<OwnedPlan[]>('/api/user/plans',{signal:req.signal}).then(result=>{
      if(req.signal.aborted || !Array.isArray(result)) return
      const rows=result.filter(p=>p.kind==='plan'&&p.status==='active'&&!!p.package_id)
      setOwnedLines(new Set(rows.map(p=>p.queue_key || `pkg:${p.package_id}`)))
    }).catch(()=>{
      if (!req.signal.aborted) setPlansLoadError(true)
    })
    return ()=>req.abort()
  }, [])
  const queues = (pkg:ShopPackage) => pkg.type==='plan' && ownedLines?.has(pkg.queue_key || `pkg:${pkg.id}`) === true

  const getTiers = (pkg: ShopPackage): PriceTier[] => {
    if (pkg.options?.length) return pkg.options.map(tier=>({...tier, days:tier.days ?? tier.duration_days ?? 0}))
    return [{ days:pkg.duration_days||0, price_points:pkg.price_points??0, traffic_bytes:pkg.traffic_bytes, monthly_bytes:pkg.monthly_bytes }]
  }

  const handlePurchase = async () => {
    if (!selected || requestPending.current || (typeof user?.points === 'number' && user.points < selected.tier.price_points)) return
    if (selected.pkg.options?.length&&!selected.tier.days) {
      toast.error('商品档位信息不完整，请刷新后重新选择。')
      return
    }
    requestPending.current = true
    setBuying(true)
    try {
      const order = await apiPost<{
        order_id?: number
        points?: number
        entitlement_status?: 'active' | 'queued' | 'pool' | string
      }>('/api/user/purchase', {
        package_id: selected.pkg.id,
        duration_days: selected.tier.days||0,
        idempotency_key: selected.key,
        quote_version: selected.pkg.quote_versions?.[selected.tier.days ?? 0] ?? '',
      })
      if (typeof order?.order_id !== 'number'||order.order_id<=0) {
        toast.error('暂未确认订单结果，请对同一笔订单重试。')
        return
      }
      const statusText =
        order.entitlement_status === 'active'
          ? '已立即生效'
          : order.entitlement_status === 'queued'
            ? '已进入排队（当前同续期组套餐结束后自动生效）'
            : order.entitlement_status === 'pool'
              ? '流量已到账生效'
              : '生效状态请以订阅页为准'
      toast.success(`购买成功 · 订单 #${order.order_id} · ${statusText}${typeof order.points==='number'?` · 剩余 ${order.points} 积分`:''}`)
      setSelected(null)
      await fetchMe()
      navigate('/sub')
    } catch (e: any) {
      const offer: ShopPackage | undefined = e?.status === 409 ? e.data?.offer : undefined
      if (offer && offer.id === selected.pkg.id) {
        const tiers = getTiers(offer)
        const tier = tiers.find(option => option.days === selected.tier.days)
        setPackages(current => current.map(p => p.id === offer.id ? offer : p))
        if (!tier) {
          setSelected(null)
          setChosen(current => ({ ...current, [offer.id]: 0 }))
          toast.error('所选时长已下架，本次未扣款。请重新选择档位。')
          return
        }
        setChosen(current => ({ ...current, [offer.id]: tiers.indexOf(tier) }))
        setSelected({ pkg: offer, tier, key: selected.key, previous: { pkg: selected.pkg, tier: selected.tier } })
        return
      }
      toast.error(e?.message || '购买未确认，请重试。')
    } finally {
      requestPending.current = false
      setBuying(false)
    }
  }

  if (loading && packages.length === 0) return <LoadingState text="加载积分商城…" />
  if (error && packages.length === 0) return <ErrorState message={error} onRetry={load} />

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">积分商城</h1>
          <p className="text-xs text-muted-foreground">对比额度和时长，再决定购买哪一档</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="inline-flex items-center gap-1.5 tabular-nums">
            <CreditCard className="size-4" /> {typeof user?.points === 'number' ? `${user.points} 积分` : '积分暂未读取'}
          </span>
          <Button variant="outline" size="sm" onClick={() => { setCode(''); setRedeemOpen(true) }}>兑换码</Button>
          <Button variant="ghost" size="icon" onClick={load} aria-label="刷新商品"><RefreshCw className="size-4" /></Button>
        </div>
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList aria-label="积分商城页面">
          <TabsTrigger value="buy">选购</TabsTrigger>
          <TabsTrigger value="history">交易记录</TabsTrigger>
        </TabsList>
        <TabsContent value="buy" className="mt-3">
          {error && packages.length > 0 && <ErrorState message={error} onRetry={load} />}
          {packages.length === 0 ? <EmptyState title="暂无在售商品" description="管理员尚未上架可购买套餐。" /> : (
            <div className="tiles products qz-shop-cards">
              {packages.map(pkg => {
                const tiers = getTiers(pkg)
                const index = Math.min(chosen[pkg.id] ?? 0, tiers.length - 1)
                const tier = tiers[index]
                const sold = pkg.stock === 0
                const insufficient = typeof user?.points === 'number' && user.points < tier.price_points
                const scope = pkg.type === 'traffic' ? '账户流量补充' : '以套餐绑定的节点为准'
                const timing = pkg.type === 'traffic'
                  ? '补充额度到账后生效'
                  : plansLoadError
                    ? '预计生效/排队状态待确认，以订单结果为准'
                    : queues(pkg)
                      ? '预计排队（同续期组正在使用）'
                      : '同续期组已有有效套餐时排队'
                return <Card key={pkg.id} className="panel product7 qz-shop-product">
                  <header className="flex min-h-7 items-start justify-between gap-2">
                    <h2 className="min-w-0 text-sm font-semibold [overflow-wrap:anywhere]">{pkg.name}</h2>
                    <Badge className="shrink-0" variant={pkg.type === 'traffic' ? 'info' : 'default'}>{pkg.type === 'traffic' ? '流量包' : '订阅套餐'}</Badge>
                  </header>
                  <div className="qz-shop-intro">
                    <p className="min-h-11 text-xs text-muted-foreground [overflow-wrap:anywhere]">{pkg.description || ' '}</p>
                    <ul className="features82" aria-label="套餐亮点">
                      {Array.from({length: Math.max(3, pkg.highlights?.length ?? 0)}, (_,i) => <li key={i} aria-hidden={!pkg.highlights?.[i] || undefined}>
                        {pkg.highlights?.[i] && <><Check className="size-3.5 shrink-0 text-[var(--status-ok)]" /><span className="[overflow-wrap:anywhere]">{pkg.highlights[i]}</span></>}
                      </li>)}
                    </ul>
                  </div>
                  <div className="terms82" role="group" aria-label={pkg.name + '有效期选项'}>
                    {tiers.map((option,i)=><Button key={i} size="sm" variant={i===index?'secondary':'outline'} aria-pressed={i===index}
                      onClick={()=>setChosen(previous=>({...previous,[pkg.id]:i}))}>
                      <strong>{labelFor(pkg,option)}</strong><span>{option.price_points} 积分</span>
                    </Button>)}
                  </div>
                  <p className="my-2 text-xs text-muted-foreground">所选档位：{labelFor(pkg,tier)} · 库存 {pkg.stock == null ? '未提供' : pkg.stock < 0 ? '不限' : pkg.stock}</p>
                  <dl className="mb-2 rounded-lg bg-muted p-2">
                    {[['流量', quotaFor(pkg,tier) || '未标明'], ['有效期', labelFor(pkg,tier)], ...(pkg.type === 'plan' ? [['自建入口限速', rateSummary(pkg)]] : []), ['适用范围', scope], ['生效规则', timing]].map(([key,value])=>
                      <div key={key} className="tightline flex flex-wrap justify-between gap-x-2 py-1 text-xs"><dt className="text-muted-foreground">{key}</dt><dd className="min-w-0 text-right font-medium">{value}</dd></div>)}
                  </dl>
                  <footer className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
                    <span className="tabular-nums"><strong className="text-xl">{tier.price_points}</strong> <span className="text-xs">积分</span></span>
                    <Button size="sm" disabled={sold || insufficient} aria-label={`${pkg.name} ${sold ? '售罄' : insufficient ? '积分不足' : '购买'}`} onClick={()=>openCheckout(pkg,tier)}>
                      {sold?'售罄':insufficient?'积分不足':'购买'}
                    </Button>
                  </footer>
                </Card>
              })}
            </div>
          )}
        </TabsContent>
        <TabsContent value="history" className="mt-3">
          <Tabs value={history} onValueChange={setHistory}>
            <TabsList aria-label="交易记录分类"><TabsTrigger value="orders">订单与退款</TabsTrigger><TabsTrigger value="points">积分收支</TabsTrigger></TabsList>
            <TabsContent value="orders" className="mt-3"><UserOrders embedded /></TabsContent>
            <TabsContent value="points" className="mt-3"><UserPoints embedded /></TabsContent>
          </Tabs>
        </TabsContent>
      </Tabs>

      <Dialog open={redeemOpen} onOpenChange={o => { if (!redeeming) setRedeemOpen(o) }}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>兑换积分</DialogTitle><DialogDescription>输入管理员签发的兑换码，兑换成功后积分立即到账。</DialogDescription></DialogHeader>
          <form onSubmit={e=>{ e.preventDefault(); void redeemCode() }} className="space-y-4">
            <label className="grid gap-1.5 text-sm">积分兑换码<Input autoComplete="off" value={code} onChange={e=>setCode(e.target.value)} disabled={redeeming} /></label>
            <DialogFooter><Button variant="outline" disabled={redeeming} onClick={()=>setRedeemOpen(false)}>取消</Button><Button type="submit" disabled={redeeming || !code.trim()}>{redeeming?'兑换中…':'立即兑换'}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={!!selected} onOpenChange={(o) => !o && !requestPending.current && setSelected(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>确认购买</DialogTitle>
            <DialogDescription>将扣除对应积分。{selected && selected.pkg.type !== 'traffic' && plansLoadError ? '当前未能核对已有套餐，是否立即生效或排队以服务端订单结果为准。' : selected && queues(selected.pkg) ? '预计进入排队（同续期组正在使用），实际以服务端订单结果为准。' : '实际生效或排队状态以服务端订单结果为准。'}</DialogDescription>
          </DialogHeader>
          {selected?.previous && (
            <div role="alert" className="space-y-1 rounded-md border border-border p-3 text-sm [overflow-wrap:anywhere]">
              <strong>报价已变化，本次未扣款</strong>
              <p>原报价 {selected.previous.pkg.name} · {labelFor(selected.previous.pkg, selected.previous.tier)} · {quotaFor(selected.previous.pkg, selected.previous.tier)} · {selected.previous.tier.price_points} 积分</p>
              {selected.previous.pkg.queue_key !== selected.pkg.queue_key && <p>续期组已变更，排队规则可能不同。</p>}
              {selected.previous.pkg.allow_advance !== selected.pkg.allow_advance && <p>流量预支已{selected.pkg.allow_advance ? '开放' : '关闭'}。</p>}
              <p>请核对下方新报价，取消不会扣除积分。</p>
            </div>
          )}
          {selected && (
            <dl className="space-y-2 rounded-md bg-muted/60 p-3 text-xs">
              <div className="flex justify-between">
                <dt className="text-muted-foreground">商品</dt>
                <dd className="min-w-0 text-right font-medium [overflow-wrap:anywhere]">{selected.pkg.name}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">规格</dt>
                <dd className="font-medium">
                  {labelFor(selected.pkg, selected.tier)}{quotaFor(selected.pkg,selected.tier)&&` · ${quotaFor(selected.pkg,selected.tier)}`}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">需支付积分</dt>
                <dd className="font-semibold tabular-nums">{selected.tier.price_points} 积分</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">当前可用积分</dt>
                <dd className="tabular-nums">{user?.points ?? 0} 积分</dd>
              </div>
            </dl>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setSelected(null)} disabled={buying}>
              取消
            </Button>
            <Button onClick={handlePurchase} disabled={buying || (!!selected && typeof user?.points === 'number' && user.points < selected.tier.price_points)}>
              {buying ? '处理中…' : selected?.previous ? '按新报价确认支付' : '确认支付'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
