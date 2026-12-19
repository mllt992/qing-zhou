import { useEffect, useRef, useState } from 'react'
import { apiGet, apiList, apiPost } from '@/api'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Select } from '@/components/ui/select'
import { Pagination } from '@/components/shared/Pagination'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/EmptyState'
import { fmtDateTime } from '@/utils/format'
import { useToast } from '@/contexts/ToastContext'

type Order = {id: number; user_id?: number; name: string; status: string; price_points: number; created_at: number; refunded_points: number; refund_ratio: number; entitlement_status?: string; entitlement_expires_at?: number; order_source?: string; source_operator_id?: number}
const entitlementTags: Record<string, { label: string; variant: 'ok' | 'info' | 'warn' | 'default'; title?: string }> = {
  active: { label: '生效中', variant: 'ok' },
  queued: { label: '排队中', variant: 'info' },
  expired: { label: '已到期', variant: 'default' },
  ended: { label: '已结束', variant: 'default' },
  exhausted: { label: '额度耗尽', variant: 'warn' },
  refunded: { label: '已撤销', variant: 'default' },
  shared_pool: { label: '共享流量包', variant: 'default', title: '计入共享流量池，不单独跟踪每笔订单的套餐状态' },
  unknown: { label: '状态未知', variant: 'default', title: '未找到可确认的一对一套餐记录，可能为历史合并或已移除的权益' },
}

const sourceLabels: Record<string, string> = {
  admin_grant: '管理员分配',
  purchase: '用户购买',
  auto_renew: '自动续订',
}
export function OrderSourceTag({ source, operatorId }: { source?: string; operatorId?: number }) {
  const label = source ? sourceLabels[source] : undefined
  return <Badge variant={label ? 'info' : 'default'} title={source === 'admin_grant' && operatorId ? `操作人 ID：${operatorId}` : undefined}>
    {label || '来源未记录'}
  </Badge>
}

function OrderEntitlement({ order }: { order: Order }) {
  const meta = (order.entitlement_status && entitlementTags[order.entitlement_status]) || entitlementTags.unknown
  return <div className="flex flex-wrap items-center gap-1.5 text-xs">
    <span className="text-muted-foreground">套餐状态</span>
    <Badge variant={meta.variant} title={meta.title}>{meta.label}</Badge>
    {order.entitlement_expires_at ? <span className="text-muted-foreground">到期：{fmtDateTime(order.entitlement_expires_at)}</span> : null}
  </div>
}

type Mode = 'prorated' | 'full'
type Quote = { refund_points: number; already_refunded?: boolean }

export function AdminUserOrderHistory({ userId, onRefunded }: { userId: number; onRefunded: () => void }) {
  const toast = useToast()
  const [rows, setRows] = useState<Order[] | null>(null)
  const [error, setError] = useState('')
  const [revision, refresh] = useState(0)
  const [filter, setFilter] = useState('')
  const [page, setPage] = useState(1)
  const [size, setSize] = useState(10)
  const [order, setOrder] = useState<Order | null>(null)
  const [mode, setMode] = useState<Mode>('prorated')
  const [quote, setQuote] = useState<{orderId: number; mode: Mode; points: number} | null>(null)
  const [quoteError, setQuoteError] = useState('')
  const [quoteRevision, refreshQuote] = useState(0)
  const [confirmed, setConfirmed] = useState(false)
  const [writing, setWriting] = useState(false)
  const writeLock = useRef(false)

  useEffect(() => {
    const ctrl = new AbortController()
    setError('')
    setRows(null)
    void apiList<Order>(`/api/admin/users/${userId}/orders`, {signal: ctrl.signal})
      .then(items => {if (!ctrl.signal.aborted) setRows(items.filter(o => o.user_id == null || o.user_id === userId))})
      .catch(e => {if (!ctrl.signal.aborted) setError(e?.message || '读取用户订单失败')})
    return () => ctrl.abort()
  }, [userId, revision])

  useEffect(() => {
    if (!order) return
    const ctrl = new AbortController()
    void apiGet<Quote>(`/api/admin/orders/${order.id}/refund-preview?mode=${mode}`, {signal: ctrl.signal})
      .then(data => {
        if (ctrl.signal.aborted) return
        if (data?.already_refunded || !Number.isFinite(data?.refund_points)) throw new Error('该订单已退款或未收到有效测算')
        setQuote({orderId: order.id, mode, points: data.refund_points})
      })
      .catch(e => { if (!ctrl.signal.aborted) setQuoteError(e?.message || '退款测算失败') })
    return () => ctrl.abort()
  }, [order, mode, quoteRevision])
  const resetQuote = () => {setQuote(null); setQuoteError(''); setConfirmed(false)}
  const commit = async () => {
    if (!order || quote?.orderId !== order.id || quote.mode !== mode || writeLock.current) return
    if (!confirmed) {setConfirmed(true); return}
    writeLock.current = true
    setWriting(true)
    try {
      const result = await apiPost<{refund_points?: number}>(`/api/admin/orders/${order.id}/refund`, {mode})
      toast.success(typeof result?.refund_points === 'number' ? `已退还 ${result.refund_points} 积分` : '订单已完成退款')
      resetQuote(); setOrder(null); refresh(n => n + 1); onRefunded()
    } catch (e: any) { setQuoteError(e?.message || '退款失败'); setConfirmed(false); setQuote(null) }
    finally {writeLock.current = false; setWriting(false)}
  }
  if (error) return <ErrorState message={error} onRetry={() => refresh(n => n + 1)} />
  if (!rows) return <LoadingState text="读取用户订单…" />
  const matched = rows.filter(o => !filter || o.status === filter)
  const shownPage = Math.min(page, Math.max(1, Math.ceil(matched.length / size)))
  if (order) return <section className="space-y-3" aria-label="用户订单退款">
    <Button type="button" variant="outline" size="sm" disabled={writing} onClick={() => { resetQuote(); setOrder(null) }}>返回用户订单</Button>
    <p>#{order.id} · {order.name} · 实付 {order.price_points} 积分</p>
    <label className="grid max-w-xs gap-1">退款方式<Select disabled={writing} value={mode} onChange={e => { resetQuote(); setMode(e.target.value as Mode) }}><option value="prorated">按比例退款</option><option value="full">全额退款</option></Select></label>
    {quote ? <p role="status">预计退还 {quote.points} 积分，并回收该单对应权益。{quote.points === 0 ? '本次不退积分，仍撤销权益。' : ''}</p> :
      quoteError ? <div><p role="alert">退款测算或处理失败：{quoteError}</p><Button size="sm" variant="outline" onClick={() => { resetQuote(); refreshQuote(n => n + 1) }}>重新测算</Button></div> : <LoadingState text="测算退款…" />}
    <Button variant="destructive" size="sm" disabled={writing || quote?.orderId !== order.id || quote.mode !== mode} onClick={commit}>{writing ? '退款处理中…' : confirmed ? '确认退款并回收权益' : '核对退款'}</Button>
  </section>
  return <section className="space-y-3">
    <label className="grid max-w-xs gap-1">用户订单状态<Select value={filter} onChange={e => {setFilter(e.target.value); setPage(1)}}><option value="">全部</option><option value="success">成功</option><option value="refunded">已退款</option></Select></label>
    {matched.length === 0 ? <EmptyState title={rows.length ? '没有匹配的订单' : '暂无订单'} /> :
      <ul className="divide-y divide-border">{matched.slice((shownPage-1)*size, shownPage*size).map(o => <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
        <div className="min-w-0 space-y-1"><div className="flex flex-wrap items-center gap-1.5"><strong className="break-words">{o.name || '—'}</strong><OrderSourceTag source={o.order_source} operatorId={o.source_operator_id} /></div><p className="text-xs text-muted-foreground">#{o.id} · {fmtDateTime(o.created_at)}</p><OrderEntitlement order={o} /><p className="text-xs">{o.price_points} 积分 · 订单{o.status === 'refunded' ? `已退款 · 已退 ${o.refunded_points} 积分` : o.status === 'success' ? '成功' : `状态：${o.status}`}</p></div>
        {o.status === 'success' && <Button size="sm" variant="outline" aria-label={`退款订单 #${o.id}`} onClick={() => {resetQuote(); setMode('prorated'); setOrder(o)}}>退款</Button>}
      </li>)}</ul>}
    {matched.length > 0 && <Pagination page={shownPage} pageSize={size} total={matched.length} onPageChange={setPage} onPageSizeChange={n=>{setSize(n); setPage(1)}} />}
  </section>
}
