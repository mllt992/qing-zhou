import React, { useEffect, useState } from 'react'
import { RefreshCw, Undo2 } from 'lucide-react'
import { apiGet, apiPost } from '@/api'
import { formatDateTime } from '@/utils/format'
import { useToast } from '@/contexts/ToastContext'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Pagination } from '@/components/shared/Pagination'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/EmptyState'

interface UserOrder {
  id: number
  name?: string
  type?: string
  price_points?: number
  refunded_points?: number
  status: string
  created_at: number
}

interface RefundRequest {
  id: number
  order_id: number
  package_name?: string
  order_price: number
  reason: string
  status: string
  refund_points: number
  admin_note: string
  resolved_at: number
  created_at: number
}

interface RefundQuote {
  refund_points: number
  ratio: number
  mode: string
  fee_percent: number
}

const STATUS_MAP: Record<string, { label: string; variant: 'ok' | 'warn' | 'danger' | 'default' }> = {
  paid: { label: '已完成', variant: 'ok' },
  completed: { label: '已完成', variant: 'ok' },
  refunded: { label: '已退款', variant: 'warn' },
  pending: { label: '待处理', variant: 'default' },
  cancelled: { label: '已取消', variant: 'danger' },
}

const RR_STATUS: Record<string, { label: string; variant: 'ok' | 'warn' | 'danger' | 'default' }> = {
  pending: { label: '待审核', variant: 'warn' },
  approved: { label: '已批准', variant: 'ok' },
  rejected: { label: '已驳回', variant: 'danger' },
}

export function UserOrders({ embedded = false }: { embedded?: boolean } = {}) {
  const toast = useToast()
  const [tab, setTab] = useState<'orders' | 'refunds'>('orders')
  const [orders, setOrders] = useState<UserOrder[]>([])
  const [requests, setRequests] = useState<RefundRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)

  const [refundOrder, setRefundOrder] = useState<UserOrder | null>(null)
  const [quote, setQuote] = useState<RefundQuote | null>(null)
  const [reason, setReason] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const load = async () => {
    setLoading(true)
    setError('')
    try {
      const [oRes, rRes] = await Promise.allSettled([
        apiGet<UserOrder[] | { orders?: UserOrder[] }>('/api/user/orders'),
        apiGet<RefundRequest[]>('/api/user/refund-requests'),
      ])
      if (oRes.status === 'fulfilled') {
        setOrders(Array.isArray(oRes.value) ? oRes.value : oRes.value?.orders || [])
      }
      if (rRes.status === 'fulfilled' && Array.isArray(rRes.value)) {
        setRequests(rRes.value)
      }
    } catch (e: any) {
      setError(e?.message || '加载订单记录失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  const openRefund = async (o: UserOrder) => {
    setRefundOrder(o)
    setReason('')
    setQuote(null)
    try {
      const q = await apiGet<RefundQuote>(`/api/user/orders/${o.id}/refund-preview`)
      setQuote(q)
    } catch {}
  }

  const submitRefund = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!refundOrder || !reason.trim()) return
    setSubmitting(true)
    try {
      await apiPost(`/api/user/orders/${refundOrder.id}/refund-request`, { reason: reason.trim() })
      toast.success('退款申请已提交，请等待管理员审核')
      setRefundOrder(null)
      await load()
      setTab('refunds')
    } catch (err: any) {
      toast.error(err?.message || '提交退款申请失败')
    } finally {
      setSubmitting(false)
    }
  }

  if (loading && orders.length === 0) return <LoadingState text="加载我的订单…" />
  if (error && orders.length === 0) return <ErrorState message={error} onRetry={load} />

  const pendingOrderIds = new Set(requests.filter((r) => r.status === 'pending').map((r) => r.order_id))
  const paged = orders.slice((page - 1) * pageSize, page * pageSize)

  return (
    <div className="space-y-4">
      {!embedded && <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">我的订单</h1>
          <p className="text-xs text-muted-foreground">查看套餐购买记录与退款申请进度</p>
        </div>
        <Button variant="outline" size="sm" onClick={load}>
          <RefreshCw className="h-3.5 w-3.5" /> 刷新
        </Button>
      </div>}

      <div className="flex items-center gap-1 border-b border-border pb-2">
        <button
          type="button"
          onClick={() => setTab('orders')}
          className={`rounded-md px-3 py-1.5 text-xs font-medium ${
            tab === 'orders' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'
          }`}
        >
          全部订单 ({orders.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('refunds')}
          className={`rounded-md px-3 py-1.5 text-xs font-medium ${
            tab === 'refunds' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'
          }`}
        >
          退款申请 ({requests.length})
        </button>
      </div>

      {tab === 'orders' && (
        orders.length === 0 ? (
          <EmptyState title="暂无订单记录" description="在积分商城购买套餐后将在此显示。" />
        ) : (
          <>
            <Card className="overflow-x-auto">
              <table className="w-full min-w-[660px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-border bg-muted/60 text-muted-foreground">
                    <th className="px-4 py-2.5 font-medium">订单号</th>
                    <th className="px-4 py-2.5 font-medium">商品名称</th>
                    <th className="px-4 py-2.5 font-medium text-right">积分</th>
                    <th className="px-4 py-2.5 font-medium text-center">状态</th>
                    <th className="px-4 py-2.5 font-medium text-right">创建时间</th>
                    <th className="px-4 py-2.5 font-medium text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {paged.map((o) => {
                    const st = STATUS_MAP[o.status] || { label: o.status, variant: 'default' as const }
                    const hasPending = pendingOrderIds.has(o.id)
                    const canRefund = o.status !== 'refunded' && !hasPending
                    return (
                      <tr key={o.id} className="hover:bg-muted/30">
                        <td className="px-4 py-3 font-mono">#{o.id}</td>
                        <td className="px-4 py-3 font-medium">{o.name || '套餐订单'}</td>
                        <td className="px-4 py-3 text-right tabular-nums">{o.price_points ?? 0}</td>
                        <td className="px-4 py-3 text-center">
                          <Badge variant={st.variant}>{st.label}</Badge>
                        </td>
                        <td className="px-4 py-3 text-right text-muted-foreground tabular-nums">
                          {formatDateTime(o.created_at)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {hasPending ? (
                            <Badge variant="warn">退款审核中</Badge>
                          ) : canRefund ? (
                            <Button variant="outline" size="sm" className="h-7 px-2 text-xs" onClick={() => openRefund(o)}>
                              <Undo2 className="h-3 w-3" /> 申请退款
                            </Button>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </Card>
            <Pagination
              page={page}
              pageSize={pageSize}
              total={orders.length}
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
            />
          </>
        )
      )}

      {tab === 'refunds' && (
        requests.length === 0 ? (
          <EmptyState title="暂无退款申请" description="如需退款，可在订单列表中点击「申请退款」。" />
        ) : (
          <Card className="overflow-x-auto">
            <table className="w-full min-w-[660px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/60 text-muted-foreground">
                  <th className="px-4 py-2.5 font-medium">申请/订单</th>
                  <th className="px-4 py-2.5 font-medium">商品</th>
                  <th className="px-4 py-2.5 font-medium">原因</th>
                  <th className="px-4 py-2.5 font-medium text-right">预估/实退</th>
                  <th className="px-4 py-2.5 font-medium text-center">状态</th>
                  <th className="px-4 py-2.5 font-medium">审核备注</th>
                  <th className="px-4 py-2.5 font-medium text-right">时间</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {requests.map((r) => {
                  const st = RR_STATUS[r.status] || { label: r.status, variant: 'default' as const }
                  return (
                    <tr key={r.id} className="hover:bg-muted/30">
                      <td className="px-4 py-3 font-mono">#{r.id} / 订单#{r.order_id}</td>
                      <td className="px-4 py-3 font-medium">{r.package_name || '套餐订单'}</td>
                      <td className="max-w-[180px] truncate px-4 py-3">{r.reason}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{r.refund_points} 积分</td>
                      <td className="px-4 py-3 text-center">
                        <Badge variant={st.variant}>{st.label}</Badge>
                      </td>
                      <td className="max-w-[180px] truncate px-4 py-3 text-muted-foreground">
                        {r.admin_note || '—'}
                      </td>
                      <td className="px-4 py-3 text-right text-muted-foreground tabular-nums">
                        {formatDateTime(r.resolved_at || r.created_at)}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </Card>
        )
      )}

      <Sheet open={!!refundOrder} onOpenChange={(o) => !o && setRefundOrder(null)}>
        <SheetContent size="sm">
          <SheetHeader>
            <SheetTitle>申请退款（订单 #{refundOrder?.id}）</SheetTitle>
            <SheetDescription>提交后将由管理员审核，批准后退回对应积分并回收未用权益</SheetDescription>
          </SheetHeader>
          <SheetBody>
            <form onSubmit={submitRefund} className="space-y-4 text-xs">
              <div className="rounded-md border border-border bg-muted/40 p-3 space-y-1">
                <div className="font-medium">{refundOrder?.name || '套餐订单'}</div>
                <div className="text-muted-foreground">原价：{refundOrder?.price_points ?? 0} 积分</div>
                {quote && (
                  <div className="text-foreground">
                    当前策略预估可退：<strong className="tabular-nums">{quote.refund_points} 积分</strong>
                    {' '}（比例 {Math.round(quote.ratio * 100)}%，手续费 {quote.fee_percent}%）
                  </div>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rf-reason">退款原因</Label>
                <Textarea
                  id="rf-reason"
                  rows={4}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="请简要说明退款原因"
                  required
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setRefundOrder(null)}>
                  取消
                </Button>
                <Button type="submit" disabled={submitting || !reason.trim()}>
                  {submitting ? '提交中…' : '提交申请'}
                </Button>
              </div>
            </form>
          </SheetBody>
        </SheetContent>
      </Sheet>
    </div>
  )
}
