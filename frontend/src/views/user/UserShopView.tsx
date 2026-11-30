/**
 * [INPUT]: depends on react, Button/Card/Chip/Spinner from @heroui/react, ConfirmModal, PointRedeemCard, apiList/apiPost, useAuthStore, fmtTotal/yuan
 * [OUTPUT]: exports UserShopView (/shop) points marketplace page
 * [POS]: user package catalog, multi-duration tier selection, idempotent purchase, and voucher redeem integration
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useCallback, useEffect, useState } from 'react'
import { Button, Card, Chip, Spinner } from '@heroui/react'
import { Check, RefreshCw, Ticket } from 'lucide-react'
import { apiList, apiPost } from '@/api/client'
import { ConfirmModal } from '@/components/ConfirmModal'
import { PointRedeemCard } from '@/components/PointRedeemCard'
import { appToast } from '@/components/ui/ToastProvider'
import { useAuthStore } from '@/stores/auth'
import { fmtTotal, yuan } from '@/utils/format'

function genIdempotencyKey(): string {
  try {
    if (crypto?.randomUUID) return crypto.randomUUID()
  } catch {}
  return `k-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

async function purchaseWithRetry(packageId: number, durationDays: number, key: string) {
  const body = { package_id: packageId, duration_days: durationDays, idempotency_key: key }
  try {
    return await apiPost('/api/user/purchase', body)
  } catch (err: any) {
    if (err && err.status === undefined) {
      return await apiPost('/api/user/purchase', body)
    }
    throw err
  }
}

export function UserShopView() {
  const user = useAuthStore((s) => s.user)
  const fetchMe = useAuthStore((s) => s.fetchMe)

  const [packages, setPackages] = useState<any[]>([])
  const [loading, setLoading] = useState(false)
  const [showRedeem, setShowRedeem] = useState(false)
  const [chosenDays, setChosenDays] = useState<Record<number, number>>({})
  const [heldActiveQueues, setHeldActiveQueues] = useState<Set<string>>(new Set())

  const [pendingBuyPkg, setPendingBuyPkg] = useState<any | null>(null)
  const [buying, setBuying] = useState(false)

  const loadHeld = useCallback(async () => {
    try {
      const plans = await apiList<any>('/api/user/plans')
      setHeldActiveQueues(
        new Set(
          plans
            .filter((p) => p.kind === 'plan' && p.status === 'active' && p.package_id > 0)
            .map((p) => p.queue_key || `pkg:${p.package_id}`),
        ),
      )
    } catch {}
  }, [])

  const loadPackages = useCallback(async () => {
    setLoading(true)
    try {
      const list = await apiList<any>('/api/user/packages')
      setPackages(list)
      const defaults: Record<number, number> = {}
      for (const p of list) {
        if (p.options?.length) defaults[p.id] = p.options[0].days
      }
      setChosenDays(defaults)
    } catch (err: any) {
      appToast.error(err?.message || '商品加载失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadPackages()
    void loadHeld()
  }, [loadPackages, loadHeld])

  function optOf(pkg: any) {
    const opts = pkg.options || []
    if (!opts.length) {
      return {
        days: pkg.duration_days,
        price_points: pkg.price_points,
        traffic_bytes: pkg.traffic_bytes,
      }
    }
    return opts.find((o: any) => o.days === chosenDays[pkg.id]) || opts[0]
  }

  function saveHint(pkg: any, o: any): string {
    const base = pkg.options?.[0]
    if (!base?.days || !base.price_points || o.days === base.days) return ''
    const full = (base.price_points / base.days) * o.days
    const off = Math.round((1 - o.price_points / full) * 100)
    return off >= 1 ? `省${off}%` : ''
  }

  function willQueue(pkg: any): boolean {
    const key = pkg.queue_key || `pkg:${pkg.id}`
    return pkg.type === 'plan' && heldActiveQueues.has(key)
  }

  function canAfford(pkg: any): boolean {
    return (user?.points || 0) >= (optOf(pkg).price_points || 0)
  }

  async function confirmBuy() {
    if (!pendingBuyPkg) return
    const pkg = pendingBuyPkg
    const opt = optOf(pkg)
    const queue = willQueue(pkg)
    setBuying(true)
    const key = genIdempotencyKey()
    try {
      await purchaseWithRetry(pkg.id, pkg.options?.length ? opt.days || 0 : 0, key)
      appToast.success(queue ? '已购买并加入队列，将在当前套餐结束后自动启用' : '购买成功，已生效！')
      setPendingBuyPkg(null)
      await fetchMe()
      await loadHeld()
    } catch (err: any) {
      appToast.error(err?.message || '购买失败')
    } finally {
      setBuying(false)
    }
  }

  const planCount = packages.filter((p) => p.type === 'plan').length
  const trafficCount = packages.filter((p) => p.type === 'traffic').length
  const affordableCount = packages.filter((p) => canAfford(p) && p.stock !== 0).length
  const userPoints = user?.points || 0

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-foreground">积分商城</h1>
          <p className="mt-1 text-xs text-muted">套餐、流量与时长逐项对比，购买前明确知道所得内容</p>
        </div>

        <div className="rounded-2xl border border-border bg-surface px-4 py-2.5 text-right shadow-surface">
          <div className="text-[11px] text-muted">可用积分</div>
          <div className="flex items-baseline justify-end gap-2">
            <span className="text-xl font-bold text-foreground tabular-nums">{userPoints}</span>
            <span className="text-xs text-muted">{yuan(userPoints)}</span>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <span className="rounded-full border border-border bg-surface-secondary/70 px-3 py-1">
            <strong className="text-foreground">{packages.length}</strong> 件在售商品
          </span>
          <span className="rounded-full border border-border bg-surface-secondary/70 px-3 py-1">
            <strong className="text-foreground">{planCount}</strong> 个订阅计划
          </span>
          <span className="rounded-full border border-border bg-surface-secondary/70 px-3 py-1">
            <strong className="text-foreground">{trafficCount}</strong> 个流量包
          </span>
          <span className="rounded-full border border-border bg-surface-secondary/70 px-3 py-1">
            <strong className="text-foreground">{affordableCount}</strong> 件当前可购买
          </span>
        </div>

        <Button size="sm" variant="secondary" onPress={() => setShowRedeem((v) => !v)}>
          <Ticket className="h-3.5 w-3.5" />
          使用兑换码获取积分
        </Button>
      </div>

      {showRedeem ? <PointRedeemCard onRedeemed={() => void fetchMe()} /> : null}

      {loading ? (
        <div className="flex justify-center py-16">
          <Spinner />
        </div>
      ) : packages.length ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {packages.map((pkg) => {
            const opt = optOf(pkg)
            const affordable = canAfford(pkg)
            const queue = willQueue(pkg)
            const typeBadge =
              pkg.type === 'traffic'
                ? { label: '流量包', color: 'accent' as const }
                : pkg.type === 'plan'
                  ? { label: '订阅计划', color: 'success' as const }
                  : { label: pkg.type || '套餐', color: 'warning' as const }

            return (
              <Card
                key={pkg.id}
                className={`flex flex-col rounded-[22px] border border-border bg-surface p-5 shadow-surface transition-all duration-200 hover:-translate-y-0.5 hover:border-accent/40 ${
                  !affordable ? 'opacity-80' : ''
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <h2 className="text-base font-bold text-foreground">{pkg.name}</h2>
                  <Chip size="sm" variant="soft" color={typeBadge.color}>
                    {typeBadge.label}
                  </Chip>
                </div>

                <p className={`mt-2 min-h-10 text-xs leading-relaxed ${pkg.description ? 'text-muted' : 'text-muted/60'}`}>
                  {pkg.description || '暂无套餐说明'}
                </p>

                {pkg.highlights?.length ? (
                  <ul className="mt-3 space-y-1.5">
                    {pkg.highlights.map((h: string, i: number) => (
                      <li key={i} className="flex items-start gap-2 text-xs text-foreground">
                        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />
                        <span>{h}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}

                {pkg.options?.length > 1 ? (
                  <div className="mt-4 grid grid-cols-3 gap-2">
                    {pkg.options.map((o: any) => {
                      const active = opt.days === o.days
                      const hint = saveHint(pkg, o)
                      return (
                        <button
                          key={o.days}
                          type="button"
                          onClick={() => setChosenDays((prev) => ({ ...prev, [pkg.id]: o.days }))}
                          className={`relative flex cursor-pointer flex-col items-center rounded-xl border px-2 py-2 text-center transition-colors ${
                            active
                              ? 'border-accent bg-accent/10 text-foreground'
                              : 'border-border bg-surface-secondary/50 text-muted hover:text-foreground'
                          }`}
                        >
                          <span className="text-xs font-semibold">{o.days} 天</span>
                          <span className="text-[11px] tabular-nums">{o.price_points} 分</span>
                          {hint ? (
                            <span className="absolute -top-2 right-1 rounded-full bg-accent px-1.5 py-0.5 text-[10px] font-semibold text-accent-foreground">
                              {hint}
                            </span>
                          ) : null}
                        </button>
                      )
                    })}
                  </div>
                ) : null}

                <div className="mt-4 space-y-2 border-t border-dashed border-separator pt-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-muted">流量</span>
                    <strong className="font-semibold text-foreground tabular-nums">{fmtTotal(opt.traffic_bytes)}</strong>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-muted">有效期</span>
                    <strong className="font-semibold text-foreground tabular-nums">
                      {opt.days ? `${opt.days} 天` : '永久'}
                    </strong>
                  </div>
                </div>

                <div className="mt-auto pt-4">
                  {queue ? (
                    <div className="mb-2.5 rounded-xl border border-success/30 bg-success/10 px-2.5 py-1.5 text-[11px] leading-relaxed text-success">
                      ✓ 同续期组正在使用 · 本次将排队，当前份结束后自动启用
                    </div>
                  ) : null}

                  <div className="flex flex-wrap items-baseline gap-1.5">
                    <span className="text-2xl font-bold text-accent tabular-nums">{opt.price_points || 0}</span>
                    <span className="text-xs text-muted">积分</span>
                    <span className="text-[11px] text-muted">{yuan(opt.price_points || 0)}</span>
                    {pkg.stock >= 0 ? (
                      <span
                        className={`ml-auto text-[11px] ${
                          pkg.stock <= 5 ? 'font-semibold text-warning' : 'text-muted'
                        }`}
                      >
                        {pkg.stock === 0 ? '已售罄' : `仅剩 ${pkg.stock} 件`}
                      </span>
                    ) : null}
                  </div>

                  <div className="mt-3 flex flex-col gap-1.5">
                    <Button
                      variant="primary"
                      fullWidth
                      isDisabled={!affordable || pkg.stock === 0}
                      onPress={() => setPendingBuyPkg(pkg)}
                    >
                      {pkg.stock === 0 ? '已售罄' : affordable ? '购买' : '积分不足'}
                    </Button>
                    {!affordable ? (
                      <button
                        type="button"
                        onClick={() => setShowRedeem(true)}
                        className="cursor-pointer self-center text-[11px] text-muted hover:text-accent hover:underline"
                      >
                        积分不足？使用兑换码
                      </button>
                    ) : null}
                  </div>
                </div>
              </Card>
            )
          })}
        </div>
      ) : (
        <Card className="mx-auto max-w-2xl rounded-2xl border border-border bg-surface p-8 text-center shadow-surface">
          <div className="text-sm font-semibold text-foreground">暂无可购买的商品</div>
          <div className="mt-3">
            <Button size="sm" variant="secondary" onPress={() => void loadPackages()}>
              <RefreshCw className="h-3.5 w-3.5" />
              重新加载
            </Button>
          </div>
          <div className="mt-6 grid grid-cols-1 gap-3 border-t border-separator pt-4 text-left sm:grid-cols-3">
            <div>
              <div className="text-xs font-semibold text-foreground">套餐</div>
              <div className="mt-0.5 text-[11px] text-muted">同时包含流量与有效期</div>
            </div>
            <div>
              <div className="text-xs font-semibold text-foreground">流量包</div>
              <div className="mt-0.5 text-[11px] text-muted">为账户追加独立流量额度</div>
            </div>
            <div>
              <div className="text-xs font-semibold text-foreground">购买记录</div>
              <div className="mt-0.5 text-[11px] text-muted">商品上架后会在这里逐项对比</div>
            </div>
          </div>
        </Card>
      )}

      <ConfirmModal
        open={pendingBuyPkg !== null}
        onOpenChange={(v) => !v && setPendingBuyPkg(null)}
        title="确认购买"
        tone="primary"
        loading={buying}
        onConfirm={confirmBuy}
        description={
          pendingBuyPkg
            ? (() => {
                const opt = optOf(pendingBuyPkg)
                const what = `「${pendingBuyPkg.name}」${
                  pendingBuyPkg.options?.length > 1 ? `（${opt.days} 天）` : ''
                }`
                return willQueue(pendingBuyPkg)
                  ? `确定花费 ${opt.price_points} 积分购买${what}？\n同一续期组已有套餐正在使用，本次购买将排队，在当前份用完或到期后自动启用（有效期届时才开始计算）。`
                  : `确定花费 ${opt.price_points} 积分购买${what}？\n购买成功后立即生效，有效期从购买成功时开始计算；只有同一续期组已有套餐时才会排队。`
              })()
            : ''
        }
      />
    </div>
  )
}
