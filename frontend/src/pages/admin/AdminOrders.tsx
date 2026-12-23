import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ChevronDown, ChevronRight, RefreshCw, RotateCcw, Search, Trash2 } from 'lucide-react'
import { apiDelete, apiGet, apiPost } from '@/api'
import { formatDateTime } from '@/utils/format'
import { useToast } from '@/contexts/ToastContext'
import { Card } from '@/components/ui/card'
import { FilterChoices } from '@/components/shared/FilterChoices'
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

type OrderGroup = { key: string; count: number; points: number }
type OrderSlice = { orders: AdminOrder[]; total: number; groups?: OrderGroup[] }
type OrderFilters = { q: string; status: string; sort: string; groupBy: 'list' | 'package' | 'status' }

function orderParams(filters: OrderFilters, group?: string) {
  const [sort, direction] = filters.sort.split(':')
  const params = new URLSearchParams({ q: filters.q.trim(), sort, direction })
  if (filters.status) params.set('status', filters.status)
  if (filters.groupBy !== 'list') params.set('group_by', filters.groupBy)
  if (group !== undefined) params.set('group', group)
  return params
}

function orderType(order: AdminOrder) {
  return order.type === 'plan' ? '订阅计划' : order.type === 'traffic' ? '流量包' : order.type || '—'
}

function orderRefund(order: AdminOrder) {
  if (order.status !== 'refunded' && !(order.refunded_points && order.refunded_points > 0)) return '—'
  const ratio = typeof order.refund_ratio === 'number' ? `（${Math.round(order.refund_ratio * 100)}%）` : ''
  return `${order.refunded_points ?? '—'} 积分${ratio}`
}

function OrderStatus({ order }: {order: AdminOrder}) {
  const paid = ['success', 'paid', 'completed'].includes(order.status)
  return <Badge variant={paid ? 'ok' : order.status === 'refunded' ? 'warn' : 'default'}>
    {paid ? '成功' : order.status === 'refunded' ? '已退款' : order.status}
  </Badge>
}

// Render one set of controls, not both desktop and mobile controls in parallel.
const compactOrdersQuery = '(max-width: 47.999rem)'
const desktopOrders = () => !window.matchMedia?.(compactOrdersQuery).matches
const subscribeOrdersViewport = (notify: () => void) => {
  const viewport = window.matchMedia?.(compactOrdersQuery)
  if (!viewport) return () => {}
  if (viewport.addEventListener) {
    viewport.addEventListener('change', notify)
    return () => viewport.removeEventListener('change', notify)
  }
  viewport.addListener?.(notify)
  return () => viewport.removeListener?.(notify)
}
const serverOrdersViewport = () => true

type OrderRowsProps = {
  orders: AdminOrder[]
  selectedIds: Set<number>
  selecting: boolean
  desktop: boolean
  setRowsSelected: (ids: number[], checked: boolean) => void
  openDetail: (order: AdminOrder) => void
  openDelete: (order: AdminOrder) => void
}

function OrderRows({orders, selectedIds, selecting, desktop, setRowsSelected, openDetail, openDelete}: OrderRowsProps) {
  const ids = orders.map(o => o.id)
  const checked = ids.every(id => selectedIds.has(id))
  const someChecked = ids.some(id => selectedIds.has(id))
  const selectPage = () => <Checkbox aria-label="全选当前页订单" checked={checked ? true : someChecked ? 'indeterminate' : false}
    disabled={selecting} onCheckedChange={value => setRowsSelected(ids, value === true)} />
  const selectRow = (order: AdminOrder) => <Checkbox aria-label={`选择订单 #${order.id}`} checked={selectedIds.has(order.id)}
    disabled={selecting} onCheckedChange={value => setRowsSelected([order.id], value === true)} />
  const actions = (order: AdminOrder) => <div className="inline-flex items-center gap-1.5">
    <Button variant="outline" size="sm" onClick={() => openDetail(order)}>详情 / 退款</Button>
    <Button variant="ghost" size="icon" aria-label="删除订单" onClick={() => openDelete(order)}>
      <Trash2 className="h-3.5 w-3.5 text-[var(--status-danger)]" />
    </Button>
  </div>
  if (!desktop) return <div className="space-y-2">
      <label className="flex items-center gap-2 text-xs">{selectPage()} 全选当前页订单</label>
      {orders.map(order => <Card key={order.id} className="space-y-3 p-3 text-xs">
        <div className="flex items-center justify-between gap-2"><div className="flex items-center gap-2">{selectRow(order)}<strong>订单 #{order.id}</strong></div><OrderStatus order={order} /></div>
        <dl className="grid grid-cols-2 gap-2">
          <div><dt className="text-muted-foreground">用户</dt><dd>{order.username || `#${order.user_id}`}</dd></div>
          <div><dt className="text-muted-foreground">商品</dt><dd>{order.name || '—'}</dd></div>
          <div><dt className="text-muted-foreground">订单类型</dt><dd>{orderType(order)}</dd></div>
          <div><dt className="text-muted-foreground">实付积分</dt><dd>{order.price_points ?? 0}</dd></div>
          <div><dt className="text-muted-foreground">已退积分（比例）</dt><dd>{orderRefund(order)}</dd></div>
          <div><dt className="text-muted-foreground">创建时间</dt><dd>{formatDateTime(order.created_at)}</dd></div>
        </dl>
        <div className="flex justify-end">{actions(order)}</div>
      </Card>)}
    </div>
    return <Card className="overflow-x-auto">
      <table className="w-full min-w-[880px] border-collapse text-left text-xs">
        <thead><tr className="border-b border-border bg-muted/60 text-muted-foreground">
          <th className="w-10 px-3 py-2.5 text-center">{selectPage()}</th>
          {['订单号', '用户', '商品', '订单类型', '实付积分', '已退积分（比例）', '状态', '创建时间', '操作'].map((label,i) =>
            <th key={label} className={`px-3 py-2.5 font-medium ${i >= 4 && i !== 6 ? 'text-right' : ''}`}>{label}</th>)}
        </tr></thead>
        <tbody className="divide-y divide-border">{orders.map(order => <tr key={order.id} className="hover:bg-muted/30">
          <td className="px-3 py-2.5 text-center">{selectRow(order)}</td>
          <td className="px-3 py-2.5 font-mono">#{order.id}</td>
          <td className="px-3 py-2.5 font-medium">{order.username || `#${order.user_id}`}</td>
          <td className="px-3 py-2.5">{order.name || '—'}</td>
          <td className="px-3 py-2.5">{orderType(order)}</td>
          <td className="px-3 py-2.5 text-right tabular-nums">{order.price_points ?? 0}</td>
          <td className="px-3 py-2.5 text-right tabular-nums">{orderRefund(order)}</td>
          <td className="px-3 py-2.5"><OrderStatus order={order} /></td>
          <td className="px-3 py-2.5 text-right text-muted-foreground tabular-nums">{formatDateTime(order.created_at)}</td>
          <td className="px-3 py-2.5 text-right">{actions(order)}</td>
        </tr>)}</tbody>
      </table>
    </Card>
}

function ExpandedOrderGroup({group, filters, revision, ...rowProps}: Omit<OrderRowsProps,'orders'> & {
  group: string; filters: OrderFilters; revision: number
}) {
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)
  const [result, setResult] = useState<OrderSlice | null>(null)
  const [error, setError] = useState('')
  const [attempt, retry] = useState(0)
  const baseURL = orderParams(filters, group).toString()
  useEffect(() => {
    const controller = new AbortController()
    setResult(null)
    setError('')
    const params = new URLSearchParams(baseURL)
    params.set('page', String(page))
    params.set('page_size', String(pageSize))
    void apiGet<OrderSlice>('/api/admin/orders?' + params, { signal:controller.signal }).then(data => {
      if (controller.signal.aborted) return
      if (!Array.isArray(data?.orders) || !Number.isSafeInteger(data.total) || data.total < 0) throw new Error('订单接口未返回分页数据')
      const last = Math.max(1, Math.ceil(data.total / pageSize))
      if (page > last) setPage(last)
      else setResult(data)
    }).catch(e => { if (!controller.signal.aborted) setError(e?.message || '加载分组订单失败') })
    return () => controller.abort()
  }, [baseURL, page, pageSize, revision, attempt])
  if (error) return <ErrorState message={error} onRetry={() => retry(a => a+1)} />
  if (!result) return <LoadingState text="正在加载分组订单…" />
  if (result.orders.length === 0) return <EmptyState title="暂无匹配订单" />
  return <div className="space-y-2 border-t border-border p-2">
    <OrderRows orders={result.orders} {...rowProps} />
    <Pagination page={page} pageSize={pageSize} total={result.total} onPageChange={setPage}
      onPageSizeChange={n => { setPageSize(n); setPage(1) }} />
  </div>
}

export function AdminOrders() {
  const toast = useToast()
  const [orders, setOrders] = useState<AdminOrder[]>([])
  const [groups, setGroups] = useState<OrderGroup[]>([])
  const [total, setTotal] = useState(0)
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set())
  const [selecting, setSelecting] = useState(false)
  const selectionRequest = useRef<AbortController | null>(null)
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

  const filters: OrderFilters = { q:query, status:orderStatus, sort:orderSort, groupBy:groupTab }
  const filterParams = orderParams(filters).toString()
  const load = () => refresh(n => n + 1)
  const clearSelection = () => {
    selectionRequest.current?.abort()
    selectionRequest.current = null
    setSelecting(false)
    setSelectedIds([])
  }
  const resetScope = () => { clearSelection(); setPage(1); setExpandedGroups(new Set()) }
  useEffect(() => () => selectionRequest.current?.abort(), [])
  useEffect(() => {
    const ctrl = new AbortController()
    setLoading(true)
    setError('')
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams(filterParams)
      params.set('page', String(page))
      params.set('page_size', String(pageSize))
      apiGet<OrderSlice>('/api/admin/orders?' + params, { signal: ctrl.signal })
        .then(data => {
          if (ctrl.signal.aborted) return
          if (!Array.isArray(data?.orders) || !Number.isSafeInteger(data.total) || data.total < 0) throw new Error('订单接口未返回分页数据')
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
  }, [filterParams, page, pageSize, revision, query])

  const selectAllFiltered = async () => {
    if (selectionRequest.current || deleting) return
    const controller = new AbortController()
    selectionRequest.current = controller
    setSelecting(true)
    try {
      const params = new URLSearchParams(filterParams)
      params.set('selection','ids')
      const result = await apiGet<{ids:number[]}>('/api/admin/orders?' + params, { signal:controller.signal })
      if (controller.signal.aborted || selectionRequest.current !== controller) return
      if (!Array.isArray(result?.ids) || result.ids.some(id => !Number.isSafeInteger(id) || id <= 0) ||
        new Set(result.ids).size !== result.ids.length) throw new Error('未收到完整的筛选订单结果')
      setSelectedIds(result.ids)
      toast.success(result.ids.length ? `已选中 ${result.ids.length} 单筛选结果` : '当前筛选没有订单')
    } catch (err: unknown) {
      if (!controller.signal.aborted) toast.error(err instanceof Error ? err.message : '无法全选筛选结果')
    } finally {
      if (selectionRequest.current === controller) {
        selectionRequest.current = null
        setSelecting(false)
      }
    }
  }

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
    const targetSet = new Set(targets)
    const failedSet = new Set(failed)
    const deleted = targets.length - failed.length
    if (deleted > 0) toast.success(`已删除 ${deleted} 条订单`)
    if (failed.length) toast.error(`${failed.length} 条订单未删除，已保留勾选`)
    setSelectedIds(prev => prev.filter(id => !targetSet.has(id) || failedSet.has(id)))
    setBatchDeleteTargets([])
    batchDeleteLock.current = false
    setDeleting(false)
    load()
  }

  const groupList = groupTab !== 'list'
  const desktop = useSyncExternalStore(subscribeOrdersViewport, desktopOrders, serverOrdersViewport)
  const rowProps: Omit<OrderRowsProps,'orders'> = {
    selectedIds:new Set(selectedIds),
    selecting,
    desktop,
    setRowsSelected:(ids, checked) => setSelectedIds(previous => {
      const next = new Set(previous)
      ids.forEach(id => checked ? next.add(id) : next.delete(id))
      return [...next]
    }),
    openDetail,
    openDelete:setDeleteTarget,
  }
  const allVisibleGroupsExpanded = groups.length > 0 && groups.every(group => expandedGroups.has(group.key))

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

      <div className="flex flex-wrap items-center gap-2" aria-label="订单筛选与排序" role="group">
        <div className="relative w-64 min-w-0 max-w-full">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => { setQuery(e.target.value); resetScope() }}
            aria-label="搜索订单"
            placeholder="搜索订单号、用户名或套餐…"
            className="pl-8"
          />
        </div>
        <FilterChoices label="订单状态" value={orderStatus} options={[[ '', '全部状态' ], ['success', '成功'], ['refunded', '已退款']]}
          onChange={value => { setOrderStatus(value); resetScope() }} />
        <FilterChoices label="订单排序" value={orderSort}
          options={[[ 'created_at:desc', '最新' ], ['created_at:asc', '最早'], ['price_points:desc', '积分最高'], ['price_points:asc', '积分最低']]}
          onChange={value => { setOrderSort(value); resetScope() }} />
        {!loading && !error && total > 0 && <Button variant="outline" size="sm" disabled={selecting || deleting} onClick={selectAllFiltered}>
          {selecting ? '正在获取全部筛选订单…' : groupList ? '全选筛选结果订单' : `全选筛选结果 ${total} 单`}
        </Button>}
        {(selectedIds.length > 0 || selecting) && <Button variant="outline" size="sm" disabled={deleting} onClick={clearSelection}>清空选择</Button>}
        {!loading && !error && !selecting && selectedIds.length > 0 && (
          <Button variant="destructive" className="h-9 min-h-9" onClick={() => setBatchDeleteTargets([...new Set(selectedIds)])}>
            <Trash2 className="h-3.5 w-3.5" /> 批量删除 ({selectedIds.length})
          </Button>
        )}
      </div>

      <Tabs value={groupTab} onValueChange={(v) => { setGroupTab(v as typeof groupTab); resetScope() }}>
        <TabsList>
          <TabsTrigger value="list">订单列表</TabsTrigger>
          <TabsTrigger value="package">按套餐分组</TabsTrigger>
          <TabsTrigger value="status">按状态分组</TabsTrigger>
        </TabsList>

        <TabsContent value={groupTab}>
          {loading ? <LoadingState text="正在加载订单…" /> : error ? <ErrorState message={error} onRetry={load} /> : groupList ? (
            groups.length ? <div className="space-y-2">
              <Button variant="outline" size="sm" onClick={() => setExpandedGroups(previous => {
                const next = new Set(previous)
                for (const group of groups) allVisibleGroupsExpanded ? next.delete(group.key) : next.add(group.key)
                return next
              })}>{allVisibleGroupsExpanded ? '收起本页分组' : '展开本页分组'}</Button>
              {groups.map(group => {
                const expanded = expandedGroups.has(group.key)
                const label = groupTab === 'status' ? group.key === 'success' ? '成功订单' : group.key === 'refunded' ? '已退款订单' : group.key : group.key
                return <Card key={group.key} className="block text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2 p-3">
                    <strong>{label}</strong><span className="text-muted-foreground">{group.count} 单 · 实付 {group.points} 积分</span>
                    <Button variant="outline" size="sm" aria-expanded={expanded} aria-label={`${expanded ? '收起' : '展开'} ${label}`} onClick={() => setExpandedGroups(previous => {
                      const next = new Set(previous)
                      if (next.has(group.key)) next.delete(group.key)
                      else next.add(group.key)
                      return next
                    })}>{expanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}{expanded ? '收起订单' : '查看订单'}</Button>
                  </div>
                  {expanded && <ExpandedOrderGroup group={group.key} filters={filters} revision={revision} {...rowProps} />}
                </Card>
              })}
              <Pagination page={page} pageSize={pageSize} total={total} onPageChange={setPage}
                onPageSizeChange={n => {setPageSize(n); setPage(1)}} />
            </div> : <EmptyState title="暂无匹配分组" />
          ) : orders.length === 0 ? <EmptyState title="暂无匹配订单" /> : (
            <>
              <OrderRows orders={orders} {...rowProps} />
              <Pagination page={page} pageSize={pageSize} total={total} onPageChange={setPage}
                onPageSizeChange={n => {setPageSize(n); setPage(1)}} />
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
                  <dd><OrderStatus order={detailOrder} /></dd>
                </div>
                <div><dt className="text-muted-foreground">订单类型</dt><dd>{orderType(detailOrder)}</dd></div>
                <div><dt className="text-muted-foreground">已退积分（比例）</dt><dd>{orderRefund(detailOrder)}</dd></div>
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
