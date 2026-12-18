import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Check, CreditCard, RefreshCw, ShoppingBag } from 'lucide-react'
import { apiGet, apiPost } from '@/api'
import { formatBytes } from '@/utils/format'
import { useAuth } from '@/contexts/AuthContext'
import { useToast } from '@/contexts/ToastContext'
import { Card } from '@/components/ui/card'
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
  months?: number
  days?: number
  label?: string
  points: number
}

interface ShopPackage {
  id: number
  name: string
  description?: string
  features?: string[]
  traffic_limit?: number
  is_traffic_pack?: boolean
  duration_days?: number
  points?: number
  prices?: PriceTier[]
  tiers?: PriceTier[]
}

export function UserShop() {
  const { user, fetchMe } = useAuth()
  const toast = useToast()
  const navigate = useNavigate()

  const [packages, setPackages] = useState<ShopPackage[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<{ pkg: ShopPackage; tier: PriceTier } | null>(null)
  const [buying, setBuying] = useState(false)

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
    load()
  }, [])

  const getTiers = (pkg: ShopPackage): PriceTier[] => {
    const raw = pkg.prices || pkg.tiers
    if (raw && raw.length > 0) return raw
    return [
      {
        days: pkg.duration_days || 30,
        label: pkg.is_traffic_pack
          ? `${pkg.duration_days || 30} 天有效`
          : `${pkg.duration_days || 30} 天`,
        points: pkg.points ?? 0,
      },
    ]
  }

  const handlePurchase = async () => {
    if (!selected) return
    setBuying(true)
    try {
      await apiPost('/api/user/purchase', {
        package_id: selected.pkg.id,
        months: selected.tier.months,
        days: selected.tier.days,
      })
      toast.success(`已成功开通「${selected.pkg.name}」`)
      setSelected(null)
      await fetchMe()
      navigate('/sub')
    } catch (e: any) {
      toast.error(e?.message || '购买失败')
    } finally {
      setBuying(false)
    }
  }

  if (loading && packages.length === 0) return <LoadingState text="加载积分商城…" />
  if (error && packages.length === 0) return <ErrorState message={error} onRetry={load} />

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">积分商城</h1>
          <p className="text-xs text-muted-foreground">使用账户积分开通或续费订阅套餐与流量包</p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="h-8 px-3 text-xs tabular-nums">
            <CreditCard className="h-3.5 w-3.5" /> 当前积分：{user?.points ?? 0}
          </Badge>
          <Button variant="outline" size="sm" onClick={() => navigate('/points')}>
            兑换积分码
          </Button>
          <Button variant="outline" size="icon" onClick={load} aria-label="刷新商品">
            <RefreshCw className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {packages.length === 0 ? (
        <EmptyState title="暂无在售商品" description="管理员尚未上架可购买套餐。" />
      ) : (
        /* 同排商品卡等宽，顺序：名称 -> 描述和特点 -> 各档积分价格 -> 操作，价格与操作各自基线对齐 */
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {packages.map((pkg) => {
            const tiers = getTiers(pkg)
            return (
              <Card key={pkg.id} className="flex flex-col p-4">
                {/* 1. 名称 */}
                <div className="flex items-start justify-between gap-2">
                  <h2 className="text-base font-semibold leading-snug">{pkg.name}</h2>
                  <Badge variant={pkg.is_traffic_pack ? 'info' : 'default'}>
                    {pkg.is_traffic_pack ? '流量包' : '订阅套餐'}
                  </Badge>
                </div>

                {/* 2. 描述和特点（吸收高度差，保证下方价格与操作基线齐平） */}
                <div className="mt-2.5 flex-1 space-y-2 text-xs text-muted-foreground">
                  {pkg.description && <p className="leading-relaxed">{pkg.description}</p>}
                  <ul className="space-y-1 text-foreground/90">
                    {pkg.traffic_limit ? (
                      <li className="flex items-center gap-1.5">
                        <Check className="h-3.5 w-3.5 shrink-0 text-[var(--status-ok)]" />
                        <span>流量额度：{formatBytes(pkg.traffic_limit)}</span>
                      </li>
                    ) : null}
                    {pkg.is_traffic_pack && pkg.duration_days ? (
                      <li className="flex items-center gap-1.5">
                        <Check className="h-3.5 w-3.5 shrink-0 text-[var(--status-ok)]" />
                        <span>有效期：{pkg.duration_days} 天</span>
                      </li>
                    ) : null}
                    {(pkg.features || []).map((f, i) => (
                      <li key={i} className="flex items-center gap-1.5">
                        <Check className="h-3.5 w-3.5 shrink-0 text-[var(--status-ok)]" />
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* 3. 各档积分价格 */}
                <div className="mt-4 grid grid-cols-2 gap-2 pt-3 border-t border-border">
                  {tiers.map((tier, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setSelected({ pkg, tier })}
                      className="rounded-md border border-border bg-muted/50 px-2.5 py-2 text-left transition-colors hover:border-primary hover:bg-accent/60"
                    >
                      <div className="text-[11px] text-muted-foreground">
                        {tier.label || (tier.months ? `${tier.months} 个月` : `${tier.days || 30} 天`)}
                      </div>
                      <div className="mt-0.5 text-sm font-semibold text-foreground tabular-nums">
                        {tier.points} 积分
                      </div>
                    </button>
                  ))}
                </div>

                {/* 4. 操作基线 */}
                <div className="mt-3 pt-1">
                  <Button className="w-full" size="sm" onClick={() => setSelected({ pkg, tier: tiers[0] })}>
                    <ShoppingBag className="h-3.5 w-3.5" /> 立即购买
                  </Button>
                </div>
              </Card>
            )
          })}
        </div>
      )}

      <Dialog open={!!selected} onOpenChange={(o) => !o && setSelected(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>确认购买</DialogTitle>
            <DialogDescription>将从账户积分余额中扣除对应积分并立即开通权益</DialogDescription>
          </DialogHeader>
          {selected && (
            <dl className="space-y-2 rounded-md bg-muted/60 p-3 text-xs">
              <div className="flex justify-between">
                <dt className="text-muted-foreground">商品</dt>
                <dd className="font-medium">{selected.pkg.name}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">规格</dt>
                <dd className="font-medium">
                  {selected.tier.label ||
                    (selected.tier.months
                      ? `${selected.tier.months} 个月`
                      : `${selected.tier.days || 30} 天`)}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">需支付积分</dt>
                <dd className="font-semibold tabular-nums">{selected.tier.points} 积分</dd>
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
            <Button onClick={handlePurchase} disabled={buying}>
              {buying ? '处理中…' : '确认支付'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
