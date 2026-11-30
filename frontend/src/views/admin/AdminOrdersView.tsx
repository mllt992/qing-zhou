/**
 * [INPUT]: depends on react, Button/Chip/Spinner from @heroui/react, ConfirmModal, PaginationBar, RefundModal, BentoMetricCard, apiList/apiDelete, fmtDateTime, appToast
 * [OUTPUT]: exports AdminOrdersView (/admin/orders) component with multi-facet grouping, sorting, batch delete, and refund flow
 * [POS]: admin global order audit, revenue ledger, groupable table, and refund dialog launcher
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import { Button, Chip, Spinner } from '@heroui/react'
import { ChevronDown, Search, Trash2 } from 'lucide-react'
import { apiDelete, apiList } from '@/api/client'
import { ConfirmModal } from '@/components/ConfirmModal'
import { PaginationBar } from '@/components/PaginationBar'
import { RefundModal } from '@/components/RefundModal'
import { BentoMetricCard } from '@/components/ui/ReuiBlocks'
import { appToast } from '@/components/ui/ToastProvider'
import { fmtDateTime } from '@/utils/format'

function typeText(t: string): string {
  if (t === 'plan') return '订阅计划'
  if (t === 'traffic') return '流量包'
  return t || '—'
}

function retained(o: any): number {
  if (o.status === 'success') return o.price_points || 0
  if (o.status === 'refunded') return (o.price_points || 0) - (o.refunded_points || 0)
  return 0
}

export function AdminOrdersView() {
  const [orders, setOrders] = useState<any[]>([])
  const [loading, setLoading] = useState(false)
  const [search, setSearch] = useState('')
  const [statusTab, setStatusTab] = useState<'all' | 'success' | 'refunded'>('all')
  const [groupBy, setGroupBy] = useState<'none' | 'plan' | 'status'>('none')
  const [sortKey, setSortKey] = useState<'created_at' | 'price_points'>('created_at')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set())
  const [selected, setSelected] = useState<Set<number>>(new Set())

  const [refundOrderId, setRefundOrderId] = useState<number | null>(null)
  const [refundOpen, setRefundOpen] = useState(false)
  const [confirmState, setConfirmState] = useState<{ mode: 'single' | 'batch'; order?: any } | null>(null)
  const [deleting, setDeleting] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setOrders(await apiList('/api/admin/orders'))
    } catch (err: any) {
      appToast.error(`加载失败：${err?.message || '请稍后重试'}`)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    setPage(1)
    setSelected(new Set())
  }, [statusTab, groupBy, search, sortKey, sortDir, pageSize])

  const view = useMemo(() => {
    const q = search.trim().toLowerCase()
    const filtered = orders.filter((o) => {
      if (statusTab !== 'all' && o.status !== statusTab) return false
      if (
        q &&
        !(o.username || '').toLowerCase().includes(q) &&
        !(o.name || '').toLowerCase().includes(q) &&
        !String(o.id).includes(q)
      ) {
        return false
      }
      return true
    })
    const dir = sortDir === 'asc' ? 1 : -1
    return [...filtered].sort((a, b) => ((a[sortKey] || 0) - (b[sortKey] || 0)) * dir)
  }, [orders, statusTab, search, sortKey, sortDir])

  const fullGroups = useMemo(() => {
    if (groupBy === 'none') {
      return [{ key: '__all', label: '', totalCount: view.length, revenue: 0, items: view }]
    }
    const map = new Map<string, any[]>()
    for (const o of view) {
      const k = groupBy === 'plan' ? o.name || '—' : o.status
      if (!map.has(k)) map.set(k, [])
      map.get(k)!.push(o)
    }
    const arr = [...map.entries()].map(([key, items]) => ({
      key,
      label: groupBy === 'status' ? (key === 'success' ? '成功订单' : '已退款订单') : key,
      totalCount: items.length,
      revenue: items.reduce((s, o) => s + retained(o), 0),
      items,
    }))
    if (groupBy === 'status') arr.sort((a, b) => (a.key === 'success' ? 0 : 1) - (b.key === 'success' ? 0 : 1))
    else arr.sort((a, b) => b.totalCount - a.totalCount || b.revenue - a.revenue)
    return arr
  }, [view, groupBy])

  const allGroupKeys = useMemo(() => fullGroups.filter((g) => g.label).map((g) => g.key), [fullGroups])

  const pagedGroups = useMemo(() => {
    const start = (page - 1) * pageSize
    const end = start + pageSize
    if (groupBy === 'none') {
      return [{ key: '__all', label: '', totalCount: view.length, revenue: 0, items: view.slice(start, end) }]
    }
    const out: typeof fullGroups = []
    let cursor = 0
    for (const g of fullGroups) {
      const gStart = cursor
      const gEnd = cursor + g.items.length
      cursor = gEnd
      if (gEnd <= start || gStart >= end) continue
      out.push({
        ...g,
        items: g.items.slice(Math.max(0, start - gStart), Math.min(g.items.length, end - gStart)),
      })
    }
    return out
  }, [fullGroups, groupBy, page, pageSize, view])

  const pageItems = useMemo(() => pagedGroups.flatMap((g) => g.items), [pagedGroups])
  const allPageSelected = pageItems.length > 0 && pageItems.every((o) => selected.has(o.id))

  const stats = useMemo(() => {
    let revenue = 0
    let refunded = 0
    let refundedCount = 0
    for (const o of orders) {
      if (o.status === 'success') revenue += o.price_points || 0
      if (o.status === 'refunded') {
        refunded += o.refunded_points || 0
        revenue += (o.price_points || 0) - (o.refunded_points || 0)
        refundedCount++
      }
    }
    const refundRate = orders.length ? Math.round((refundedCount / orders.length) * 100) : 0
    return { revenue, refunded, refundRate }
  }, [orders])

  function toggleSort(k: 'created_at' | 'price_points') {
    if (sortKey === k) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    else {
      setSortKey(k)
      setSortDir('desc')
    }
  }

  function togglePageSelection(checked: boolean) {
    setSelected((prev) => {
      const next = new Set(prev)
      for (const o of pageItems) {
        if (checked) next.add(o.id)
        else next.delete(o.id)
      }
      return next
    })
  }

  function toggleGroupCollapse(key: string) {
    setCollapsedGroups((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  async function executeDelete() {
    if (!confirmState) return
    setDeleting(true)
    try {
      if (confirmState.mode === 'single' && confirmState.order) {
        await apiDelete(`/api/admin/orders/${confirmState.order.id}`)
        appToast.success('已删除')
      } else {
        const ids = [...selected]
        let ok = 0
        const failed: string[] = []
        for (const id of ids) {
          try {
            await apiDelete(`/api/admin/orders/${id}`)
            ok++
          } catch (err: any) {
            failed.push(`#${id} ${err?.message || '失败'}`)
          }
        }
        setSelected(new Set())
        if (failed.length) {
          appToast.warning(`已删除 ${ok} 单，${failed.length} 单失败：${failed.slice(0, 3).join('；')}`)
        } else {
          appToast.success(`已删除 ${ok} 单`)
        }
      }
      setConfirmState(null)
      await load()
    } catch (err: any) {
      appToast.error(err?.message || '删除失败')
    } finally {
      setDeleting(false)
    }
  }

  const tabs = [
    { key: 'all' as const, label: '全部', count: orders.length },
    { key: 'success' as const, label: '成功', count: orders.filter((o) => o.status === 'success').length },
    { key: 'refunded' as const, label: '已退款', count: orders.filter((o) => o.status === 'refunded').length },
  ]

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-foreground">订单管理</h1>
        <p className="mt-1 text-xs text-muted">收入、退款、套餐归属与每笔订单的完整状态轨迹</p>
      </div>

      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <BentoMetricCard label="净留存总收入" value={`${stats.revenue} 积分`} badgeTone="success" badge="净收入" />
        <BentoMetricCard label="累计已退积分" value={`${stats.refunded} 积分`} badgeTone="warning" badge="退款" />
        <BentoMetricCard label="全部订单总数" value={String(orders.length)} />
        <BentoMetricCard label="订单退款率" value={`${stats.refundRate}%`} />
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        <div role="group" aria-label="订单状态筛选" className="inline-flex rounded-xl border border-border bg-surface-secondary/70 p-0.5">
          {tabs.map((t) => (
            <button
              key={t.key}
              type="button"
              aria-pressed={statusTab === t.key}
              onClick={() => setStatusTab(t.key)}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                statusTab === t.key
                  ? 'bg-segment text-segment-foreground shadow-xs'
                  : 'text-muted hover:text-foreground'
              }`}
            >
              <span>{t.label}</span>
              <span className="rounded-full bg-surface-tertiary px-1.5 text-[10px] tabular-nums">{t.count}</span>
            </button>
          ))}
        </div>

        <div role="group" aria-label="订单分组方式" className="inline-flex items-center rounded-xl border border-border bg-surface-secondary/70 p-0.5">
          {(
            [
              { key: 'none', label: '列表分页' },
              { key: 'plan', label: '按套餐分组' },
              { key: 'status', label: '按状态分组' },
            ] as const
          ).map((g) => (
            <button
              key={g.key}
              type="button"
              aria-pressed={groupBy === g.key}
              onClick={() => setGroupBy(g.key)}
              className={`cursor-pointer rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                groupBy === g.key
                  ? 'bg-segment text-segment-foreground shadow-xs'
                  : 'text-muted hover:text-foreground'
              }`}
            >
              {g.label}
            </button>
          ))}
        </div>

        {groupBy !== 'none' && allGroupKeys.length > 1 ? (
          <Button
            size="sm"
            variant="ghost"
            className="h-8 text-xs"
            onPress={() =>
              setCollapsedGroups(
                collapsedGroups.size === allGroupKeys.length ? new Set() : new Set(allGroupKeys),
              )
            }
          >
            {collapsedGroups.size === allGroupKeys.length ? '展开全部分组' : '折叠全部分组'}
          </Button>
        ) : null}

        <div className="relative ml-auto">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索用户名 / 套餐 / 单号"
            className="h-8 w-52 rounded-xl border border-field-border bg-field-background pr-2.5 pl-8 text-xs text-field-foreground outline-none focus:border-accent"
          />
        </div>
      </div>

      {pageItems.length ? (
        <div
          className={`flex flex-wrap items-center gap-3 rounded-2xl border px-4 py-2.5 text-xs ${
            selected.size
              ? 'border-accent/35 bg-accent/10'
              : 'border-border bg-surface-secondary/60'
          }`}
        >
          <label className="flex cursor-pointer items-center gap-2 text-foreground">
            <input
              type="checkbox"
              checked={allPageSelected}
              onChange={(e) => togglePageSelection(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-field-border accent-[var(--accent)]"
            />
            本页全选
          </label>
          {selected.size ? (
            <>
              <span className="text-foreground">
                已选 <strong className="text-accent tabular-nums">{selected.size}</strong> 单
              </span>
              {selected.size < view.length ? (
                <button
                  type="button"
                  onClick={() => setSelected(new Set(view.map((o) => o.id)))}
                  className="cursor-pointer text-accent hover:underline"
                >
                  选择筛选结果全部 {view.length} 单
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setSelected(new Set())}
                className="cursor-pointer text-muted hover:text-foreground"
              >
                取消选择
              </button>
              <Button
                size="sm"
                variant="danger-soft"
                className="ml-auto h-7 px-2.5 text-xs"
                onPress={() => setConfirmState({ mode: 'batch' })}
              >
                <Trash2 className="h-3 w-3" />
                批量删除
              </Button>
            </>
          ) : (
            <span className="text-muted">勾选订单后可批量删除</span>
          )}
        </div>
      ) : null}

      {loading ? (
        <div className="flex justify-center py-14">
          <Spinner />
        </div>
      ) : view.length ? (
        <div className="space-y-3">
          <div className="overflow-x-auto rounded-[20px] border border-border bg-surface shadow-surface">
            <table className="w-full min-w-[780px] border-collapse text-xs">
              <thead>
                <tr className="border-b border-separator bg-surface-secondary/75 text-left text-[11px] text-muted">
                  <th className="w-10 px-4 py-3">
                    <input
                      type="checkbox"
                      checked={allPageSelected}
                      onChange={(e) => togglePageSelection(e.target.checked)}
                      aria-label="本页全选"
                      className="h-3.5 w-3.5 rounded border-field-border accent-[var(--accent)]"
                    />
                  </th>
                  <th className="w-20 px-3 py-3 font-medium">单号</th>
                  <th className="px-3 py-3 font-medium">套餐名称</th>
                  <th className="px-3 py-3 font-medium">用户</th>
                  <th className="px-3 py-3 font-medium">类型</th>
                  <th
                    scope="col"
                    aria-sort={sortKey === 'price_points' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
                    className="px-3 py-3 text-right font-medium"
                  >
                    <button
                      type="button"
                      onClick={() => toggleSort('price_points')}
                      className="inline-flex cursor-pointer items-center gap-1 font-medium select-none hover:text-foreground focus-visible:rounded focus-visible:outline-2 focus-visible:outline-accent"
                    >
                      <span>金额 (积分)</span>
                      <span aria-hidden="true">{sortKey === 'price_points' ? (sortDir === 'asc' ? '↑' : '↓') : ''}</span>
                    </button>
                  </th>
                  <th scope="col" className="px-3 py-3 font-medium">状态</th>
                  <th
                    scope="col"
                    aria-sort={sortKey === 'created_at' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
                    className="px-3 py-3 font-medium"
                  >
                    <button
                      type="button"
                      onClick={() => toggleSort('created_at')}
                      className="inline-flex cursor-pointer items-center gap-1 font-medium select-none hover:text-foreground focus-visible:rounded focus-visible:outline-2 focus-visible:outline-accent"
                    >
                      <span>下单时间</span>
                      <span aria-hidden="true">{sortKey === 'created_at' ? (sortDir === 'asc' ? '↑' : '↓') : ''}</span>
                    </button>
                  </th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-separator">
                {pagedGroups.map((g) => (
                  <Fragment key={g.key}>
                    {g.label ? (
                      <tr className="bg-surface-secondary/60 hover:bg-surface-secondary">
                        <td colSpan={9} className="p-0">
                          <button
                            type="button"
                            aria-expanded={!collapsedGroups.has(g.key)}
                            onClick={() => toggleGroupCollapse(g.key)}
                            className="flex w-full cursor-pointer items-center gap-2 px-4 py-2.5 text-left"
                          >
                            <ChevronDown
                              className={`h-3.5 w-3.5 text-muted transition-transform ${
                                collapsedGroups.has(g.key) ? '-rotate-90' : ''
                              }`}
                            />
                            <span className="font-semibold text-foreground">{g.label}</span>
                            <Chip size="sm" variant="soft" color="accent">
                              {g.totalCount} 单
                            </Chip>
                            <span className="ml-auto text-muted tabular-nums">
                              净收入 <strong className="text-foreground">{g.revenue}</strong> 积分
                            </span>
                          </button>
                        </td>
                      </tr>
                    ) : null}

                    {(!g.label || !collapsedGroups.has(g.key)) &&
                      g.items.map((o) => {
                        const isRefunded = o.status === 'refunded'
                        const picked = selected.has(o.id)
                        return (
                          <tr
                            key={o.id}
                            className={`hover:bg-surface-secondary/45 ${
                              picked ? 'bg-accent/10' : ''
                            } ${isRefunded ? 'text-muted' : ''}`}
                          >
                            <td className="px-4 py-2.5">
                              <input
                                type="checkbox"
                                checked={picked}
                                onChange={(e) => {
                                  const next = new Set(selected)
                                  if (e.target.checked) next.add(o.id)
                                  else next.delete(o.id)
                                  setSelected(next)
                                }}
                                aria-label={`选择订单 #${o.id}`}
                                className="h-3.5 w-3.5 rounded border-field-border accent-[var(--accent)]"
                              />
                            </td>
                            <td className="px-3 py-2.5 font-mono text-muted">#{o.id}</td>
                            <td className="px-3 py-2.5 font-semibold text-foreground">{o.name || '—'}</td>
                            <td className="px-3 py-2.5">
                              <span className={o.username ? 'font-medium text-foreground' : 'italic text-muted'}>
                                {o.username || '已删除'}
                              </span>
                            </td>
                            <td className="px-3 py-2.5">
                              <Chip size="sm" variant="soft" color={o.type === 'plan' ? 'success' : 'accent'}>
                                {typeText(o.type)}
                              </Chip>
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums">
                              <div className="font-bold text-foreground">{o.price_points}</div>
                              {isRefunded ? (
                                <div className="text-[11px] text-warning">
                                  退 {o.refunded_points}
                                  {o.refund_ratio > 0 && o.refund_ratio < 1
                                    ? ` (${Math.round(o.refund_ratio * 100)}%)`
                                    : ''}
                                </div>
                              ) : null}
                            </td>
                            <td className="px-3 py-2.5">
                              <Chip size="sm" variant="soft" color={isRefunded ? 'warning' : 'success'}>
                                {isRefunded ? '已退款' : '成功'}
                              </Chip>
                            </td>
                            <td className="px-3 py-2.5 whitespace-nowrap text-muted tabular-nums">
                              {fmtDateTime(o.created_at)}
                            </td>
                            <td className="px-4 py-2.5 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                {o.status === 'success' ? (
                                  <Button
                                    size="sm"
                                    variant="secondary"
                                    className="h-7 px-2.5 text-xs text-warning"
                                    onPress={() => {
                                      setRefundOrderId(o.id)
                                      setRefundOpen(true)
                                    }}
                                  >
                                    退款
                                  </Button>
                                ) : null}
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-7 px-2 text-xs text-danger"
                                  onPress={() => setConfirmState({ mode: 'single', order: o })}
                                >
                                  删除
                                </Button>
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>

          <PaginationBar
            total={view.length}
            page={page}
            pageSize={pageSize}
            pageSizes={[15, 20, 50, 100]}
            unit="单"
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
          />
        </div>
      ) : (
        <div className="rounded-2xl border border-border bg-surface p-10 text-center shadow-surface">
          <div className="text-xs text-muted">{orders.length ? '没有符合条件的订单' : '暂无订单'}</div>
          {orders.length ? (
            <div className="mt-3">
              <Button
                size="sm"
                variant="secondary"
                onPress={() => {
                  setStatusTab('all')
                  setGroupBy('none')
                  setSearch('')
                }}
              >
                清除筛选
              </Button>
            </div>
          ) : null}
        </div>
      )}

      <RefundModal
        open={refundOpen}
        orderId={refundOrderId}
        onOpenChange={setRefundOpen}
        onDone={() => void load()}
      />

      <ConfirmModal
        open={confirmState !== null}
        onOpenChange={(v) => !v && setConfirmState(null)}
        title={confirmState?.mode === 'batch' ? '确认批量删除订单' : '确认删除订单'}
        confirmText={confirmState?.mode === 'batch' ? `删除 ${selected.size} 单` : '删除'}
        tone="danger"
        loading={deleting}
        onConfirm={executeDelete}
        description={
          confirmState?.mode === 'batch'
            ? `确定删除选中的 ${selected.size} 笔订单？订单记录将永久消失（不会退还积分），此操作不可撤销。`
            : '删除后该订单记录将永久消失（仅用于清理已删除用户的孤儿订单）。确定删除？'
        }
      />
    </div>
  )
}
