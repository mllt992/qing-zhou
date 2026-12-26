import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, Check, RefreshCw, X } from 'lucide-react'
import { apiGet, apiPost } from '@/api'
import { formatDateTime } from '@/utils/format'
import { useToast } from '@/contexts/ToastContext'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/EmptyState'

interface RefundRequest {
  id: number
  order_id: number
  user_id: number
  username?: string
  package_name?: string
  package_type?: string
  order_price: number
  order_status?: string
  reason: string
  status: 'pending' | 'approved' | 'rejected'
  refund_points: number
  refund_ratio: number
  admin_note: string
  resolved_name?: string
  resolved_at: number
  created_at: number
}

export function AdminRefunds() {
  const navigate = useNavigate()
  const toast = useToast()
  const [items, setItems] = useState<RefundRequest[]>([])
  const [counts, setCounts] = useState<Record<string, number>>({})
  const [loading, setLoading] = useState(true)
  const [readError, setReadError] = useState('')

  const [reviewing, setReviewing] = useState<RefundRequest | null>(null)
  const [reviewAction, setReviewAction] = useState<'approve' | 'reject'>('approve')
  const [mode, setMode] = useState<'prorated' | 'full'>('prorated')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const writeLock = useRef(false)
  const [quote, setQuote] = useState<{orderId:number; mode:'prorated'|'full'; points:number} | null>(null)
  const [quoteError, setQuoteError] = useState('')
  const [quoteRefresh, reloadQuote] = useState(0)

  useEffect(() => {
    if (!reviewing || reviewAction !== 'approve') return
    const ctrl = new AbortController()
    void apiGet<{refund_points:number;already_refunded?:boolean}>(`/api/admin/orders/${reviewing.order_id}/refund-preview?mode=${mode}`, {signal:ctrl.signal})
      .then(data => {
        if (ctrl.signal.aborted) return
        if (data?.already_refunded || !Number.isFinite(data?.refund_points)) throw new Error('订单已经退款，或没有有效退款测算')
        setQuote({orderId:reviewing.order_id,mode,points:data.refund_points})
      })
      .catch(e=>{if(!ctrl.signal.aborted) setQuoteError(e?.message || '读取退款测算失败')})
    return ()=>ctrl.abort()
  },[mode,quoteRefresh,reviewAction,reviewing])

  const clearQuote = () => {setQuote(null);setQuoteError('')}
  const chooseMode = (next: typeof mode) => { if (next!==mode) {clearQuote();setMode(next)} }
  const quoteReady = !!reviewing && quote?.orderId === reviewing.order_id && quote.mode === mode


  const load = async () => {
    setLoading(true)
    setReadError('')
    try {
      const res = await apiGet<{ items?: RefundRequest[]; counts?: Record<string, number> }>(
        '/api/admin/refund-requests',
      )
      if (!Array.isArray(res?.items)) throw new Error('退款申请接口未返回有效列表')
      setItems(res.items)
      setCounts(res.counts || {})
    } catch (e: any) {
      setReadError(e?.message || '读取退款申请失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  const openReview = (r: RefundRequest, action: 'approve' | 'reject') => {
    clearQuote()
    setReviewing(r)
    setReviewAction(action)
    setMode('prorated')
    setNote('')
  }

  const submitReview = async () => {
    if (!reviewing || writeLock.current || (reviewAction === 'approve' && !quoteReady)) return
    writeLock.current = true
    setBusy(true)
    try {
      if (reviewAction === 'approve') {
        const res = await apiPost<{ refund_points?: number }>(
          `/api/admin/refund-requests/${reviewing.id}/approve`,
          { mode, note: note.trim() },
        )
        toast.success(`已批准退款，退回 ${res?.refund_points ?? 0} 积分`)
      } else {
        await apiPost(`/api/admin/refund-requests/${reviewing.id}/reject`, {
          note: note.trim(),
        })
        toast.success('已驳回退款申请')
      }
      setReviewing(null)
      load()
    } catch (e: any) {
      if (e?.status === 409) {
        clearQuote()
        setReviewing(null)
        await load()
        if (e.data?.status === 'approved' && Number.isFinite(e.data.refund_points)) {
          toast.error(`该订单已退款，实际退回 ${e.data.refund_points} 积分`)
          return
        }
      }
      toast.error(e?.message || '处理失败')
    } finally {
      writeLock.current = false
      setBusy(false)
    }
  }

  const pending = items.filter((r) => r.status === 'pending')
  const processed = items.filter((r) => r.status !== 'pending')

  if (loading && items.length === 0) return <LoadingState text="加载退款审批…" />
  if (readError) return <ErrorState message={readError} onRetry={load} />

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">退款审批</h1>
          <p className="text-xs text-muted-foreground">
            审核用户提交的退款申请，核对金额、原因与权益回收；直接退款请前往订单管理
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => navigate('/admin/orders')}>
            前往订单管理 <ArrowRight className="h-3.5 w-3.5" />
          </Button>
          <Button variant="outline" size="icon" onClick={load} aria-label="刷新">
            <RefreshCw className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <Tabs defaultValue="pending">
        <TabsList>
          <TabsTrigger value="pending">待处理 ({counts.pending ?? pending.length})</TabsTrigger>
          <TabsTrigger value="history">处理记录 ({processed.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="pending">
          {pending.length === 0 ? (
            <EmptyState
              title="暂无待处理的退款申请"
              description="当前没有等待审批的退款申请。如需直接退款可前往「订单管理」。"
            />
          ) : (
            <div className="space-y-2.5">
              {pending.map((r) => (
                <Card key={r.id} className="flex flex-wrap items-center justify-between gap-3 p-4 text-xs">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-muted-foreground">申请#{r.id}</span>
                      <span className="font-semibold">订单#{r.order_id} · {r.username || `UID ${r.user_id}`}</span>
                      <Badge variant="warn">待审核</Badge>
                    </div>
                    <div className="text-muted-foreground">
                      {r.package_name || '套餐订单'} · 原价 {r.order_price} 积分 · 预估可退{' '}
                      <strong className="text-foreground tabular-nums">{r.refund_points} 积分</strong>
                      （{Math.round(r.refund_ratio * 100)}%）· {formatDateTime(r.created_at)}
                    </div>
                    <div className="rounded bg-muted/50 px-2.5 py-1.5 text-foreground">
                      原因：{r.reason}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Button size="sm" onClick={() => openReview(r, 'approve')}>
                      <Check className="h-3.5 w-3.5" /> 批准退款
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => openReview(r, 'reject')}>
                      <X className="h-3.5 w-3.5" /> 驳回
                    </Button>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="history">
          {processed.length === 0 ? (
            <EmptyState title="暂无退款处理记录" />
          ) : (
            <Card className="overflow-x-auto">
              <table className="w-full min-w-[700px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-border bg-muted/60 text-muted-foreground">
                    <th className="px-4 py-2.5 font-medium">申请 / 订单</th>
                    <th className="px-4 py-2.5 font-medium">用户</th>
                    <th className="px-4 py-2.5 font-medium">商品</th>
                    <th className="px-4 py-2.5 font-medium">原因</th>
                    <th className="px-4 py-2.5 font-medium text-right">退回积分</th>
                    <th className="px-4 py-2.5 font-medium text-center">结果</th>
                    <th className="px-4 py-2.5 font-medium">备注 / 经办</th>
                    <th className="px-4 py-2.5 font-medium text-right">时间</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {processed.map((r) => (
                    <tr key={r.id}>
                      <td className="px-4 py-2.5 font-mono">#{r.id} / #{r.order_id}</td>
                      <td className="px-4 py-2.5 font-medium">{r.username || `UID ${r.user_id}`}</td>
                      <td className="px-4 py-2.5">{r.package_name || '—'}</td>
                      <td className="max-w-[160px] truncate px-4 py-2.5">{r.reason}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{r.refund_points}</td>
                      <td className="px-4 py-2.5 text-center">
                        <Badge variant={r.status === 'approved' ? 'ok' : 'danger'}>
                          {r.status === 'approved' ? '已批准' : '已驳回'}
                        </Badge>
                      </td>
                      <td className="max-w-[160px] truncate px-4 py-2.5 text-muted-foreground">
                        {r.admin_note || '—'}{r.resolved_name ? ` (${r.resolved_name})` : ''}
                      </td>
                      <td className="px-4 py-2.5 text-right text-muted-foreground tabular-nums">
                        {formatDateTime(r.resolved_at || r.created_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
        </TabsContent>
      </Tabs>

      <Sheet open={!!reviewing} onOpenChange={(o) => { if (!o && !writeLock.current) setReviewing(null) }}>
        <SheetContent size="sm">
          <SheetHeader>
            <SheetTitle>
              {reviewAction === 'approve' ? '确认批准退款' : '确认驳回退款'}（申请 #{reviewing?.id}）
            </SheetTitle>
            <SheetDescription>
              订单 #{reviewing?.order_id} · {reviewing?.username} · {reviewing?.package_name}
            </SheetDescription>
          </SheetHeader>
          <SheetBody className="space-y-4 text-xs">
            <div className="rounded-md border border-border bg-muted/40 p-3 space-y-1">
              <div>原价：{reviewing?.order_price} 积分</div>
              <div>用户预估可退：{reviewing?.refund_points} 积分（{Math.round((reviewing?.refund_ratio || 0) * 100)}%）</div>
              <div>退款原因：{reviewing?.reason}</div>
            </div>
            {reviewAction === 'approve' && (
              <div className="space-y-1.5">
                <Label>退款计算方式</Label>
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    type="button"
                    variant={mode === 'prorated' ? 'default' : 'outline'}
                    size="sm"
                    disabled={busy} onClick={() => chooseMode('prorated')}
                  >
                    按剩余比例
                  </Button>
                  <Button
                    type="button"
                    variant={mode === 'full' ? 'default' : 'outline'}
                    size="sm"
                    disabled={busy} onClick={() => chooseMode('full')}
                  >
                    全额退回
                  </Button>
                </div>
                {quoteReady && <p role="status">按当前方式预计退还 {quote?.points} 积分，并回收对应权益。</p>}
                {quoteError ? <div><p role="alert">{quoteError}</p><Button size="sm" variant="outline" onClick={() => {clearQuote();reloadQuote(n=>n+1)}}>重试退款测算</Button></div> : !quoteReady && <p role="status">读取当前退款测算…</p>}
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="rf-adm-note">审核备注（用户可见）</Label>
              <Textarea
                id="rf-adm-note"
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={reviewAction === 'approve' ? '可选：说明退款规则' : '请填写驳回原因'}
              />
            </div>
          </SheetBody>
          <SheetFooter>
            <Button variant="outline" disabled={busy} onClick={() => setReviewing(null)}>取消</Button>
            <Button
              variant={reviewAction === 'reject' ? 'destructive' : 'default'}
              disabled={busy || (reviewAction === 'approve' && !quoteReady)}
              onClick={submitReview}
            >
              {busy ? '处理中…' : reviewAction === 'approve' ? '确认批准并退款' : '确认驳回'}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </div>
  )
}
