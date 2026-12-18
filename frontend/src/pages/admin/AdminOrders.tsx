import { useEffect, useMemo, useState } from 'react'
import { RefreshCw, RotateCcw, Search, Trash2 } from 'lucide-react'
import { apiDelete, apiGet, apiList, apiPost } from '@/api'
import { formatDateTime } from '@/utils/format'
import { useToast } from '@/contexts/ToastContext'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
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
  order_no?: string
  username?: string
  user_id?: number
  package_name?: string
  points?: number
  status: string
  created_at: number
}

export function AdminOrders() {
  const toast = useToast()
  const [orders, setOrders] = useState<AdminOrder[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [groupTab, setGroupTab] = useState<'list' | 'package' | 'status'>('list')
  const [query, setQuery] = useState('')
  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)

  const [detailOrder, setDetailOrder] = useState<AdminOrder | null>(null)
  const [refundPreview, setRefundPreview] = useState<any>(null)
  const [refunding, setRefunding] = useState(false)
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false)

  const load = async () => {
    setLoading(true)
    setError('')
    try {
      const list = await apiList<AdminOrder>('/api/admin/orders')
      setOrders(list)
    } catch (e: any) {
      setError(e?.message || '加载订单列表失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return orders
    return orders.filter(
      (o) =>
        (o.order_no || '').toLowerCase().includes(q) ||
        (o.username || '').toLowerCase().includes(q) ||
        (o.package_name || '').toLowerCase().includes(q),
    )
  }, [orders, query])

  useEffect(() => {
    setPage(1)
  }, [query, groupTab])

  const openDetail = async (o: AdminOrder) => {
    setDetailOrder(o)
    setRefundPreview(null)
    if (o.status !== 'refunded') {
      try {
        const preview = await apiGet<any>(`/api/admin/orders/${o.id}/refund-preview`)
        setRefundPreview(preview)
      } catch {}
    }
  }

  const handleDirectRefund = async () => {
    if (!detailOrder) return
    setRefunding(true)
    try {
      await apiPost(`/api/admin/orders/${detailOrder.id}/refund`, {})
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
    for (const id of selectedIds) {
      try {
        await apiDelete(`/api/admin/orders/${id}`)
      } catch {}
    }
    toast.success(`已批量删除 ${selectedIds.length} 条订单`)
    setSelectedIds([])
    setBatchDeleteOpen(false)
    load()
  }

  if (loading && orders.length === 0) return <LoadingState text="加载订单管理…" />
  if (error && orders.length === 0) return <ErrorState message={error} onRetry={load} />

  const paged = filtered.slice((page - 1) * pageSize, page * pageSize)

  const groupedBy = (key: 'package_name' | 'status') => {
    const map = new Map<string, AdminOrder[]>()
    for (const o of filtered) {
      const k = (o[key] || '未分类') as string
      if (!map.has(k)) map.set(k, [])
      map.get(k)!.push(o)
    }
    return Array.from(map.entries())
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">订单管理</h1>
          <p className="text-xs text-muted-foreground">查看订单详情、管理员直接退款、按套餐或状态分组统计</p>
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
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索订单号、用户名或套餐…"
            className="pl-8"
          />
        </div>
        {selectedIds.length > 0 && (
          <Button variant="destructive" size="sm" onClick={() => setBatchDeleteOpen(true)}>
            <Trash2 className="h-3.5 w-3.5" /> 批量删除 ({selectedIds.length})
          </Button>
        )}
      </div>

      <Tabs value={groupTab} onValueChange={(v) => setGroupTab(v as any)}>
        <TabsList>
          <TabsTrigger value="list">订单列表 ({filtered.length})</TabsTrigger>
          <TabsTrigger value="package">按套餐分组</TabsTrigger>
          <TabsTrigger value="status">按状态分组</TabsTrigger>
        </TabsList>

        <TabsContent value="list">
          {filtered.length === 0 ? (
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
                            aria-label={`选择订单 ${o.order_no || o.id}`}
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
                        <td className="px-3 py-2.5 font-mono">{o.order_no || `#${o.id}`}</td>
                        <td className="px-3 py-2.5 font-medium">{o.username || `#${o.user_id}`}</td>
                        <td className="px-3 py-2.5">{o.package_name || '—'}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{o.points ?? 0}</td>
                        <td className="px-3 py-2.5 text-center">
                          <Badge
                            variant={
                              o.status === 'paid' || o.status === 'completed'
                                ? 'ok'
                                : o.status === 'refunded'
                                  ? 'warn'
                                  : 'default'
                            }
                          >
                            {o.status}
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
                              onClick={() => handleDelete(o.id)}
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
                total={filtered.length}
                onPageChange={setPage}
                onPageSizeChange={setPageSize}
              />
            </>
          )}
        </TabsContent>

        <TabsContent value="package" className="space-y-3">
          {groupedBy('package_name').map(([pkgName, list]) => (
            <Card key={pkgName} className="p-4 text-xs">
              <div className="flex items-center justify-between font-semibold">
                <span>{pkgName}</span>
                <span className="tabular-nums text-muted-foreground">
                  {list.length} 单 · 合计 {list.reduce((s, o) => s + (o.points || 0), 0)} 积分
                </span>
              </div>
            </Card>
          ))}
        </TabsContent>

        <TabsContent value="status" className="space-y-3">
          {groupedBy('status').map(([status, list]) => (
            <Card key={status} className="p-4 text-xs">
              <div className="flex items-center justify-between font-semibold">
                <span>{status}</span>
                <span className="tabular-nums text-muted-foreground">{list.length} 单</span>
              </div>
            </Card>
          ))}
        </TabsContent>
      </Tabs>

      {/* 订单详情与管理员直接退款抽屉 */}
      <Sheet open={!!detailOrder} onOpenChange={(o) => !o && setDetailOrder(null)}>
        <SheetContent size="md">
          <SheetHeader>
            <SheetTitle>订单详情：{detailOrder?.order_no || `#${detailOrder?.id}`}</SheetTitle>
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
                  <dd className="font-medium">{detailOrder.package_name || '—'}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">实付积分</dt>
                  <dd className="font-semibold tabular-nums">{detailOrder.points ?? 0}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">订单状态</dt>
                  <dd className="font-medium">{detailOrder.status}</dd>
                </div>
              </dl>

              {refundPreview && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 space-y-1.5">
                  <div className="font-semibold text-[var(--status-warn)]">退款测算预览</div>
                  <p className="text-muted-foreground">
                    预计退还积分：<strong className="text-foreground tabular-nums">{refundPreview.refund_points ?? detailOrder.points ?? 0}</strong>
                  </p>
                  {refundPreview.reason && <p className="text-muted-foreground">{refundPreview.reason}</p>}
                </div>
              )}
            </SheetBody>
          )}
          <SheetFooter>
            <Button variant="outline" onClick={() => setDetailOrder(null)}>
              关闭
            </Button>
            {detailOrder && detailOrder.status !== 'refunded' && (
              <Button variant="destructive" disabled={refunding} onClick={handleDirectRefund}>
                <RotateCcw className="h-3.5 w-3.5" /> {refunding ? '退款中…' : '直接退款'}
              </Button>
            )}
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={batchDeleteOpen}
        onOpenChange={setBatchDeleteOpen}
        title={`确认批量删除 ${selectedIds.length} 条订单？`}
        description="仅删除订单记录，不会自动退款或恢复积分。"
        confirmText="确认删除"
        destructive
        onConfirm={handleBatchDelete}
      />
    </div>
  )
}
