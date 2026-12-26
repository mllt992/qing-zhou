import { FilterChoices } from '@/components/shared/FilterChoices'
import React, { useEffect, useRef, useState } from 'react'
import { UserLedgerSummary56 } from './UserLedgerSummary56'
import { Download, RefreshCw, Undo2 } from 'lucide-react'
import { apiDownload, apiGet, apiPost } from '@/api'
import { formatDateTime } from '@/utils/format'
import { useToast } from '@/contexts/ToastContext'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Label } from '@/components/ui/label'
import { Input } from '@/components/ui/input'
import { useNavigate } from 'react-router-dom'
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
  refund_ratio?: number
  status: string
  created_at: number
}

interface UserOrderSummary {
  total_orders: number
  paid_orders: number
  total_spend: number
  refunded_orders: number
  total_refunded: number
  last_30d_orders: number
  last_30d_spend: number
}

interface UserOrdersPageResponse {
  orders?: UserOrder[]
  total?: number
  page?: number
  page_size?: number
  summary?: UserOrderSummary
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
  success: { label: '已完成', variant: 'ok' },
  paid: { label: '已完成', variant: 'ok' },
  completed: { label: '已完成', variant: 'ok' },
  refunded: { label: '已退款', variant: 'warn' },
  pending: { label: '待处理', variant: 'default' },
  cancelled: { label: '已取消', variant: 'danger' },
}

const orderType = (type?: string) => type === 'traffic' ? '流量包' : type === 'plan' ? '订阅套餐' : '其他'
const paid = (status:string) => ['success','paid','completed'].includes(status)

const RR_STATUS: Record<string, { label: string; variant: 'ok' | 'warn' | 'danger' | 'default' }> = {
  pending: { label: '待审核', variant: 'warn' },
  approved: { label: '已批准', variant: 'ok' },
  rejected: { label: '已驳回', variant: 'danger' },
}

export function UserOrders({ embedded = false }: { embedded?: boolean } = {}) {
  const toast = useToast()
  const navigate = useNavigate()
  const [query,setQuery] = useState('')
  const [statusFilter,setStatusFilter] = useState('')
  const [typeFilter,setTypeFilter] = useState('')
  const [tab, setTab] = useState<'orders' | 'refunds'>('orders')
  const [orders, setOrders] = useState<UserOrder[]>([])
  const [serverTotal, setServerTotal] = useState<number | null>(null)
  const [serverSummary, setServerSummary] = useState<UserOrderSummary | null>(null)
  const [requests, setRequests] = useState<RefundRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)
  const loadSeq = useRef(0)

  const [refundOrder, setRefundOrder] = useState<UserOrder | null>(null)
  const quoteSequence = useRef(0)
  const submitLock = useRef(false)
  const [quoteError,setQuoteError] = useState('')
  const [quoteBusy,setQuoteBusy] = useState(false)
  const [readWarn,setReadWarn] = useState('')
  const [quote, setQuote] = useState<RefundQuote | null>(null)
  const [reason, setReason] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const [exporting, setExporting] = useState(false)
  function orderFilters(params = new URLSearchParams()) {
    if (statusFilter) params.set('status', statusFilter)
    if (typeFilter) params.set('type', typeFilter)
    if (query.trim()) params.set('q', query.trim())
    return params
  }
  const exportOrders = async () => {
    setExporting(true)
    try {
      await apiDownload(`/api/user/orders/export?${orderFilters()}`, 'orders.csv')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '订单导出失败')
    } finally {
      setExporting(false)
    }
  }

  const load = async (targetPage = page, targetPageSize = pageSize) => {
    const seq = ++loadSeq.current
    setLoading(true)
    setError('')
    setReadWarn('')
    try {
      const params = new URLSearchParams({
        summary: '1',
        page: String(targetPage),
        page_size: String(targetPageSize),
      })
      orderFilters(params)
      const [oRes, rRes] = await Promise.allSettled([
        apiGet<UserOrder[] | UserOrdersPageResponse>(`/api/user/orders?${params.toString()}`),
        apiGet<RefundRequest[]>('/api/user/refund-requests'),
      ])
      if (seq !== loadSeq.current) return
      if (oRes.status === 'fulfilled') {
        const val = oRes.value
        if (Array.isArray(val)) {
          setOrders(val)
          setServerTotal(null)
          setServerSummary(null)
        } else {
          setOrders(Array.isArray(val?.orders) ? val.orders : [])
          setServerTotal(typeof val?.total === 'number' ? val.total : null)
          setServerSummary(val?.summary || null)
        }
      }
      if (rRes.status === 'fulfilled' && Array.isArray(rRes.value)) setRequests(rRes.value)
      else setReadWarn('退款申请列表暂不可用，可刷新重试。')
      if (oRes.status === 'rejected') setError(oRes.reason?.message || '加载订单记录失败')
    } catch (e: any) {
      if (seq === loadSeq.current) setError(e?.message || '加载订单记录失败')
    } finally {
      if (seq === loadSeq.current) setLoading(false)
    }
  }

  useEffect(() => {
    void load(page, pageSize)
  }, [page, pageSize, statusFilter, typeFilter, query]) // eslint-disable-line react-hooks/exhaustive-deps

  const closeRefund = () => {
    if (submitLock.current) return
    quoteSequence.current++
    setRefundOrder(null)
  }
  const openRefund = async (o: UserOrder) => {
    const sequence = ++quoteSequence.current
    setRefundOrder(o)
    setReason('')
    setQuote(null)
    setQuoteError('')
    setQuoteBusy(true)
    try {
      const q = await apiGet<RefundQuote>(`/api/user/orders/${o.id}/refund-preview`)
      if(sequence!==quoteSequence.current) return
      if(typeof q?.refund_points !== 'number' || !Number.isFinite(q.refund_points)) throw new Error('未取得退款测算')
      setQuote(q)
    } catch(e:any) {
      if(sequence===quoteSequence.current) setQuoteError(e?.message || '退款测算失败')
    } finally {
      if(sequence===quoteSequence.current) setQuoteBusy(false)
    }
  }

  const submitRefund = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!refundOrder || !reason.trim() || !quote || quoteBusy || submitLock.current) return
    submitLock.current = true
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
      submitLock.current = false
      setSubmitting(false)
    }
  }

  if (loading && orders.length === 0) return <LoadingState text="加载我的订单…" />
  if (error && orders.length === 0) return <ErrorState message={error} onRetry={load} />

  const pendingOrderIds = new Set(requests.filter((r) => r.status === 'pending').map((r) => r.order_id))
  const isServerPaged = serverTotal !== null
  const filtered = isServerPaged
    ? orders
    : orders.filter(o=>(!statusFilter || (statusFilter==='success' ? paid(o.status) : o.status===statusFilter)) &&
        (!typeFilter || o.type===typeFilter) && (!query.trim() || `#${o.id} ${o.name || ''}`.toLowerCase().includes(query.trim().toLowerCase())))
  const totalFiltered = isServerPaged ? serverTotal : filtered.length
  const shownPage = Math.min(page, Math.max(1, Math.ceil(totalFiltered / pageSize)))
  const paged = isServerPaged ? orders : filtered.slice((shownPage-1)*pageSize, shownPage*pageSize)
  const spend=(rows:UserOrder[])=>rows.reduce((n,o)=>n+(o.price_points||0),0)
  const paidCount = serverSummary ? serverSummary.paid_orders : orders.filter(o=>paid(o.status)).length
  const totalSpend = serverSummary ? serverSummary.total_spend : spend(orders.filter(o=>paid(o.status)))
  const totalOrderCount = serverSummary ? serverSummary.total_orders : orders.length
  const refundedCount = serverSummary ? serverSummary.refunded_orders : orders.filter(o=>o.status==='refunded').length
  const totalRefunded = serverSummary ? serverSummary.total_refunded : orders.filter(o=>o.status==='refunded').reduce((n,o)=>n+(o.refunded_points||0),0)
  const thirtyDays=Date.now()/1000-30*86400
  const lastMonth=orders.filter(o=>paid(o.status)&&o.created_at>=thirtyDays)
  const last30dSpend = serverSummary ? serverSummary.last_30d_spend : spend(lastMonth)
  const last30dCount = serverSummary ? serverSummary.last_30d_orders : lastMonth.length

  return (
    <div className="space-y-4">
      {!embedded && <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">我的订单</h1>
          <p className="text-xs text-muted-foreground">查看套餐购买记录与退款申请进度</p>
        </div>
        <div className="flex flex-wrap gap-2"><Button variant="ghost" size="sm" onClick={()=>navigate('/shop')}>去商城</Button><Button variant="outline" size="sm" onClick={()=>void load()}>
          <RefreshCw className="h-3.5 w-3.5" /> 刷新
        </Button></div>
      </div>}

      <div className="flex items-center gap-1 border-b border-border pb-2">
        <button
          type="button"
          onClick={() => setTab('orders')}
          className={`rounded-md px-3 py-1.5 text-xs font-medium ${
            tab === 'orders' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'
          }`}
        >
          全部订单 ({totalOrderCount})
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

      {(error || readWarn) && <p role="alert" className="text-sm text-destructive">{[error,readWarn].filter(Boolean).join('；')}</p>}
      {tab === 'orders' && totalOrderCount > 0 && <>
        <section aria-label={serverSummary ? '全部订单统计' : '最近订单统计'} className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          {[
            [`累计消费 ${totalSpend} 积分`, `成功 ${paidCount} 单`],
            [`订单总数 ${totalOrderCount} 单`, serverSummary ? '全量历史汇总' : '最多展示最近 100 单'],
            [`已退 ${totalRefunded} 积分`, `退款 ${refundedCount} 单`],
            [`近 30 天消费 ${last30dSpend} 积分`, serverSummary ? `${last30dCount} 单` : `${last30dCount} 单（限已读取订单）`],
          ].map(([big,small])=><Card key={big} className="grid gap-1 p-3 text-sm"><strong>{big}</strong><small className="text-muted-foreground">{small}</small></Card>)}
        </section>
        <UserLedgerSummary56 ledger="订单" entries={orders.filter(o=>paid(o.status)).map(o=>({date:o.created_at,label:orderType(o.type),value:o.price_points||0}))} />
        <div className="flex min-w-0 flex-wrap items-end gap-2">
          <FilterChoices showLabel label="订单状态" value={statusFilter} onChange={value=>{setStatusFilter(value);setPage(1)}} options={[["", "全部"], ["success", "已完成"], ["refunded", "已退款"]]} />
          <FilterChoices showLabel label="商品类型" value={typeFilter} onChange={value=>{setTypeFilter(value);setPage(1)}} options={[["", "全部"], ["plan", "订阅套餐"], ["traffic", "流量包"]]} />
          <label className="grid min-w-44 flex-1 basis-52 gap-1.5 text-xs sm:flex-none">搜索套餐或订单号<Input type="search" value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}} /></label>
          <Button variant="ghost" onClick={()=>{setQuery('');setTypeFilter('');setStatusFilter('');setPage(1)}}>重置筛选</Button>
          <Button variant="outline" disabled={loading || exporting || !totalFiltered} onClick={exportOrders}>
            <Download size={16} />{exporting ? '正在导出' : '导出筛选结果 CSV'}
          </Button>
        </div>
      </>}
      {tab === 'orders' && (
        filtered.length === 0 ? (
          <EmptyState title={orders.length ? '没有符合筛选条件的订单' : '暂无订单记录'} description={orders.length?'请调整筛选条件。':'在积分商城购买套餐后将在此显示。'} />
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
                    const canRefund = paid(o.status) && !hasPending && !readWarn
                    return (
                      <tr key={o.id} className="hover:bg-muted/30">
                        <td className="px-4 py-3 font-mono">#{o.id}</td>
                        <td className="px-4 py-3 font-medium">{o.name || '套餐订单'} <small className="text-muted-foreground">{orderType(o.type)}</small></td>
                        <td className="px-4 py-3 text-right tabular-nums">{o.price_points ?? 0}{o.status==='refunded'&&<small className="block text-muted-foreground">已退 {o.refunded_points ?? 0}</small>}</td>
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
              page={shownPage}
              pageSize={pageSize}
              total={totalFiltered}
              onPageChange={setPage}
              onPageSizeChange={(size) => { setPageSize(size); setPage(1) }}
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

      <Sheet open={!!refundOrder} onOpenChange={(o) => !o && closeRefund()}>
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
                {quoteBusy && <p role="status">正在测算退款…</p>}
                {quoteError && <p role="alert">{quoteError} <Button size="sm" variant="ghost" onClick={()=>refundOrder&&openRefund(refundOrder)}>重试测算</Button></p>}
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
                <Button type="button" variant="outline" onClick={closeRefund} disabled={submitting}>
                  取消
                </Button>
                <Button type="submit" disabled={submitting || quoteBusy || !quote || !reason.trim()}>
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
