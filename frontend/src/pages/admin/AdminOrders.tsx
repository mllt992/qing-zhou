import { useEffect, useRef, useState } from 'react'
import { RefreshCw, RotateCcw, Search, Trash2 } from 'lucide-react'
import { apiDelete, apiGet, apiPost } from '@/api'
import { formatDateTime } from '@/utils/format'
import { useToast } from '@/contexts/ToastContext'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Select } from '@/components/ui/select'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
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
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { Pagination } from '@/components/shared/Pagination'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/EmptyState'

interface AdminOrder {
  id: number
  username?: string
  user_id?: number
  name?: string
  type?: string
  price_points?: number
  refunded_points?: number
  refund_ratio?: number
  status: string
  created_at: number
}

export function AdminOrders() {
  const toast = useToast()
  const [orders, setOrders] = useState<AdminOrder[]>([])
  const [groups, setGroups] = useState<Array<{ key: string; count: number; points: number }>>([])
  const [total, setTotal] = useState(0)
  const [selectedGroup, setSelectedGroup] = useState<string | null>(null)
  const [groupPage, setGroupPage] = useState(1)
  const [revision, refresh] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [groupTab, setGroupTab] = useState<'list' | 'package' | 'status'>('list')
  const [query, setQuery] = useState('')
  const [orderStatus, setOrderStatus] = useState('')
  const [orderSort, setOrderSort] = useState('created_at:desc')
  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)

  const [detailOrder, setDetailOrder] = useState<AdminOrder | null>(null)
  const [refundMode, setRefundMode] = useState<'prorated' | 'full'>('prorated')
  const [refundPreview, setRefundPreview] = useState<{ orderId: number; mode: 'prorated' | 'full'; points: number } | null>(null)
  const [quoteRevision, refetchQuote] = useState(0)
  const [quoteError, setQuoteError] = useState('')
  const [confirmRefund, setConfirmRefund] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<AdminOrder | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [refunding, setRefunding] = useState(false)
  const [batchDeleteTargets, setBatchDeleteTargets] = useState<number[]>([])
  const batchDeleteLock = useRef(false)

  const load = () => refresh(n => n + 1)
  useEffect(() => {
    const ctrl = new AbortController()
    setLoading(true)
    setError('')
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ page: String(page), page_size: String(pageSize), q: query.trim() })
      const [sort, direction] = orderSort.split(':')
      params.set('sort', sort)
      params.set('direction', direction)
      if (orderStatus) params.set('status', orderStatus)
      if (groupTab !== 'list') params.set('group_by', groupTab)
      if (selectedGroup !== null) params.set('group', selectedGroup)
      apiGet<{ orders: AdminOrder[]; total: number; groups: Array<{ key: string; count: number; points: number }> }>('/api/admin/orders?' + params, { signal: ctrl.signal })
        .then(data => {
          if (ctrl.signal.aborted) return
          if (!Array.isArray(data?.orders)) throw new Error('订单接口未返回分页数据')
          const lastPage = Math.max(1, Math.ceil(data.total / pageSize))
          if (page > lastPage) { setPage(lastPage); return }
          setOrders(data.orders)
          setGroups(data.groups ?? [])
          setTotal(data.total)
        })
        .catch(e => { if (!ctrl.signal.aborted) setError(e?.message || '加载订单列表失败') })
        .finally(() => { if (!ctrl.signal.aborted) setLoading(false) })
    }, query ? 180 : 0)
    return () => { window.clearTimeout(timer); ctrl.abort() }
  }, [query, page, pageSize, groupTab, selectedGroup, revision, orderStatus, orderSort])

  const openDetail = (o: AdminOrder) => {
    setDetailOrder(o)
    setRefundMode('prorated')
    setRefundPreview(null)
    setQuoteError('')
    setConfirmRefund(false)
  }

  useEffect(() => {
    if (!detailOrder || detailOrder.status === 'refunded') return
    const controller = new AbortController()
    const orderId = detailOrder.id
    apiGet<{ refund_points: number; already_refunded?: boolean }>(`/api/admin/orders/${orderId}/refund-preview?mode=${refundMode}`, { signal: controller.signal })
      .then((preview) => {
        if (controller.signal.aborted) return
        if (preview?.already_refunded) throw new Error('该订单已退款，请刷新')
        if (!preview || !Number.isFinite(preview.refund_points)) throw new Error('未收到有效退款测算')
        setRefundPreview({ orderId, mode: refundMode, points: preview.refund_points })
      })
      .catch((e) => {
        if (!controller.signal.aborted) setQuoteError(e?.message || '读取退款测算失败')
      })
    return () => controller.abort()
  }, [detailOrder, refundMode, quoteRevision])

  const handleDirectRefund = async () => {
    if (!detailOrder || refundPreview?.orderId !== detailOrder.id || refundPreview.mode !== refundMode || !confirmRefund || refunding) return
    setRefunding(true)
    try {
      await apiPost(`/api/admin/orders/${detailOrder.id}/refund`, { mode: refundMode })
      toast.success('订单已直接退款并同步回收对应权益')
      setDetailOrder(null)
      load()
    } catch (e: any) {
      toast.error(e?.message || '退款失败')
    } finally {
      setRefunding(false)
    }
  }

  const handleDelete = async (id: number) => {
    try {
      await apiDelete(`/api/admin/orders/${id}`)
      toast.success('已删除订单')
      setSelectedIds((prev) => prev.filter((x) => x !== id))
      load()
    } catch (e: any) {
      toast.error(e?.message || '删除失败')
    }
  }

  const handleBatchDelete = async () => {
    if (deleting || batchDeleteLock.current || !batchDeleteTargets.length) return
    batchDeleteLock.current = true
    const targets = batchDeleteTargets
    setDeleting(true)
    const failed: number[] = []
    for (const id of targets) {
      try {
        await apiDelete(`/api/admin/orders/${id}`)
      } catch {
        failed.push(id)
      }
    }
    const deleted = targets.length - failed.length
    if (deleted > 0) toast.success(`已删除 ${deleted} 条订单`)
    if (failed.length) toast.error(`${failed.length} 条订单未删除，已保留勾选`)
    setSelectedIds(prev => prev.filter(id => !targets.includes(id) || failed.includes(id)))
    setBatchDeleteTargets([])
    batchDeleteLock.current = false
    setDeleting(false)
    load()
  }

  const paged = orders
  const groupList = groupTab !== 'list' && selectedGroup === null

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">订单管理</h1>
          <p className="text-xs text-muted-foreground">搜索全部订单、管理员直接退款、按套餐或状态分组</p>
        </div>
        <Button variant="outline" size="sm" onClick={load}>
          <RefreshCw className="h-3.5 w-3.5" /> 刷新
        </Button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative w-64">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => { setQuery(e.target.value); setPage(1); setSelectedGroup(null); setSelectedIds([]) }}
            placeholder="搜索订单号、用户名或套餐…"
            className="pl-8"
          />
        </div>
        <Select aria-label="订单状态" className="w-32" value={orderStatus} onChange={e => { setOrderStatus(e.target.value); setPage(1); setSelectedGroup(null); setSelectedIds([]) }}>
          <option value="">全部状态</option><option value="success">成功</option><option value="refunded">已退款</option>
        </Select>
        <Select aria-label="订单排序" className="w-40" value={orderSort} onChange={e => { setOrderSort(e.target.value); setPage(1); setSelectedGroup(null); setSelectedIds([]) }}>
          <option value="created_at:desc">时间 · 新到旧</option><option value="created_at:asc">时间 · 旧到新</option>
          <option value="price_points:desc">积分 · 高到低</option><option value="price_points:asc">积分 · 低到高</option>
        </Select>
        {!loading && !error && selectedIds.length > 0 && (
          <Button variant="destructive" size="sm" onClick={() => setBatchDeleteTargets([...new Set(selectedIds)])}>
            <Trash2 className="h-3.5 w-3.5" /> 批量删除 ({selectedIds.length})
          </Button>
        )}
      </div>

      <Tabs value={groupTab} onValueChange={(v) => { setGroupTab(v as typeof groupTab); setSelectedGroup(null); setSelectedIds([]); setPage(1) }}>
        <TabsList>
          <TabsTrigger value="list">订单列表</TabsTrigger>
          <TabsTrigger value="package">按套餐分组</TabsTrigger>
          <TabsTrigger value="status">按状态分组</TabsTrigger>
        </TabsList>

        <TabsContent value={groupTab}>
          {selectedGroup !== null && <Button variant="outline" size="sm" className="mb-3" onClick={() => { setSelectedGroup(null); setPage(groupPage); setSelectedIds([]) }}>返回分组 · {selectedGroup}</Button>}
          {loading ? <LoadingState text="正在加载订单…" /> : error ? <ErrorState message={error} onRetry={load} /> : groupList ? (
            groups.length ? <div className="space-y-2">{groups.map(group =>
              <Card key={group.key} className="flex flex-wrap items-center justify-between gap-2 p-3 text-xs">
                <strong>{group.key}</strong><span className="text-muted-foreground">{group.count} 单 · 实付 {group.points} 积分</span>
                <Button variant="outline" size="sm" onClick={() => { setGroupPage(page); setSelectedGroup(group.key); setPage(1) }}>查看订单</Button>
              </Card>)}<Pagination page={page} pageSize={pageSize} total={total} onPageChange={setPage} onPageSizeChange={setPageSize} /></div> : <EmptyState title="暂无匹配分组" />
          ) : orders.length === 0 ? (
            <EmptyState title="暂无匹配订单" />
          ) : (
            <>
              <Card className="overflow-x-auto">
                <table className="w-full min-w-[760px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-border bg-muted/60 text-muted-foreground">
                      <th className="w-10 px-3 py-2.5 text-center">
                        <Checkbox
                          aria-label="全选当前页订单"
                          checked={paged.length > 0 && paged.every((o) => selectedIds.includes(o.id))}
                          onCheckedChange={(checked) => {
                            if (checked) {
                              setSelectedIds((prev) =>
                                Array.from(new Set([...prev, ...paged.map((o) => o.id)])),
                              )
                            } else {
                              const set = new Set(paged.map((o) => o.id))
                              setSelectedIds((prev) => prev.filter((id) => !set.has(id)))
                            }
                          }}
                        />
                      </th>
                      <th className="px-3 py-2.5 font-medium">订单号</th>
                      <th className="px-3 py-2.5 font-medium">用户</th>
                      <th className="px-3 py-2.5 font-medium">商品</th>
                      <th className="px-3 py-2.5 font-medium text-right">积分</th>
                      <th className="px-3 py-2.5 font-medium text-center">状态</th>
                      <th className="px-3 py-2.5 font-medium text-right">创建时间</th>
                      <th className="px-3 py-2.5 font-medium text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {paged.map((o) => (
                      <tr key={o.id} className="hover:bg-muted/30">
                        <td className="px-3 py-2.5 text-center">
                          <Checkbox
                            aria-label={`选择订单 #${o.id}`}
                            checked={selectedIds.includes(o.id)}
                            onCheckedChange={() =>
                              setSelectedIds((prev) =>
                                prev.includes(o.id)
                                  ? prev.filter((x) => x !== o.id)
                                  : [...prev, o.id],
                              )
                            }
                          />
                        </td>
                        <td className="px-3 py-2.5 font-mono">#{o.id}</td>
                        <td className="px-3 py-2.5 font-medium">{o.username || `#${o.user_id}`}</td>
                        <td className="px-3 py-2.5">{o.name || '—'}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{o.price_points ?? 0}</td>
                        <td className="px-3 py-2.5 text-center">
                          <Badge
                            variant={
                              o.status === 'success' || o.status === 'paid' || o.status === 'completed'
                                ? 'ok'
                                : o.status === 'refunded'
                                  ? 'warn'
                                  : 'default'
                            }
                          >
                            {o.status === 'success' ? '成功' : o.status === 'refunded' ? '已退款' : o.status}
                          </Badge>
                        </td>
                        <td className="px-3 py-2.5 text-right text-muted-foreground tabular-nums">
                          {formatDateTime(o.created_at)}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <Button variant="outline" size="sm" onClick={() => openDetail(o)}>
                              详情 / 退款
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label="删除订单"
                              onClick={() => setDeleteTarget(o)}
                            >
                              <Trash2 className="h-3.5 w-3.5 text-[var(--status-danger)]" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
              <Pagination
                page={page}
                pageSize={pageSize}
                total={total}
                onPageChange={setPage}
                onPageSizeChange={setPageSize}
              />
            </>
          )}
        </TabsContent>

      </Tabs>

      {/* 订单详情与管理员直接退款抽屉 */}
      <Sheet open={!!detailOrder} onOpenChange={(o) => !o && !refunding && setDetailOrder(null)}>
        <SheetContent size="md">
          <SheetHeader>
            <SheetTitle>订单详情：#{detailOrder?.id}</SheetTitle>
            <SheetDescription>管理员可直接核对并执行退款，无需走用户申请流程</SheetDescription>
          </SheetHeader>
          {detailOrder && (
            <SheetBody className="space-y-4 text-xs">
              <dl className="grid grid-cols-2 gap-3 rounded-lg border border-border p-3">
                <div>
                  <dt className="text-muted-foreground">用户</dt>
                  <dd className="font-medium">{detailOrder.username || `#${detailOrder.user_id}`}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">商品</dt>
                  <dd className="font-medium">{detailOrder.name || '—'}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">实付积分</dt>
                  <dd className="font-semibold tabular-nums">{detailOrder.price_points ?? 0}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">订单状态</dt>
                  <dd className="font-medium">{detailOrder.status}</dd>
                </div>
              </dl>

              {detailOrder.status !== 'refunded' && <label className="grid gap-1">退款方式<Select value={refundMode} disabled={refunding} onChange={e => { setRefundMode(e.target.value as typeof refundMode); setRefundPreview(null); setQuoteError(''); setConfirmRefund(false) }}><option value="prorated">按比例退款</option><option value="full">全额退款</option></Select></label>}
              {refundPreview && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 space-y-1.5">
                  <div className="font-semibold text-[var(--status-warn)]">退款测算预览</div>
                  <p className="text-muted-foreground">
                    预计退还积分：<strong className="text-foreground tabular-nums">{refundPreview.points}</strong>
                  </p>
                </div>
              )}
              {quoteError && <div><p role="alert" className="text-[var(--status-danger)]">退款测算失败：{quoteError}</p><Button variant="outline" size="sm" onClick={() => { setQuoteError(''); refetchQuote(i => i + 1) }}>重试测算</Button></div>}
              {confirmRefund && refundPreview && <p role="status">确认退还预计 {refundPreview.points} 积分，并回收该订单对应权益？</p>}
            </SheetBody>
          )}
          <SheetFooter>
            <Button variant="outline" disabled={refunding} onClick={() => confirmRefund ? setConfirmRefund(false) : setDetailOrder(null)}>
              {confirmRefund ? '取消退款' : '返回订单列表'}
            </Button>
            {detailOrder && detailOrder.status !== 'refunded' && (
              <Button variant="destructive" disabled={refunding || refundPreview?.orderId !== detailOrder.id || refundPreview.mode !== refundMode} onClick={() => confirmRefund ? handleDirectRefund() : setConfirmRefund(true)}>
                <RotateCcw className="h-3.5 w-3.5" /> {refunding ? '退款中…' : confirmRefund ? '确认退款' : '直接退款'}
              </Button>
            )}
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={open => { if (!open) setDeleteTarget(null) }}
        title={`确认删除订单 #${deleteTarget?.id ?? ''}？`}
        description="仅删除订单记录，不会自动退款或恢复积分。"
        confirmText="确认删除"
        destructive
        onConfirm={async () => {
          if (!deleteTarget || deleting) return
          setDeleting(true)
          await handleDelete(deleteTarget.id)
          setDeleting(false)
          setDeleteTarget(null)
        }}
        loading={deleting}
      />
      <ConfirmDialog
        open={batchDeleteTargets.length > 0}
        onOpenChange={open => { if (!open && !batchDeleteLock.current) setBatchDeleteTargets([]) }}
        title={`确认批量删除 ${batchDeleteTargets.length} 条订单？`}
        description="仅删除订单记录，不会自动退款或恢复积分。"
        confirmText="确认删除"
        destructive
        loading={deleting}
        onConfirm={handleBatchDelete}
      />
    </div>
  )
}
