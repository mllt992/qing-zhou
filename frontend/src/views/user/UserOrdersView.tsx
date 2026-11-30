/**
 * [INPUT]: depends on react, react-router-dom, echarts, Button/Chip/Spinner from @heroui/react, BentoMetricCard/SectionCard, PaginationBar, EChartBox, useCountUp, useThemeStore, apiList, fmtDateTime/timeAgo/yuan
 * [OUTPUT]: exports UserOrdersView (/orders) component with KPIs, 2 ECharts graphs, filters, relative timeline, and pagination
 * [POS]: user order history and spend analytics view completing the user billing loop
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type * as echarts from 'echarts'
import { Button, Chip, Spinner } from '@heroui/react'
import { Search, ShoppingBag } from 'lucide-react'
import { apiList } from '@/api/client'
import { PaginationBar } from '@/components/PaginationBar'
import { BentoMetricCard, SectionCard } from '@/components/ui/ReuiBlocks'
import { useCountUp } from '@/hooks/useCountUp'
import { EChartBox } from '@/hooks/useECharts'
import { useThemeStore } from '@/stores/theme'
import { fmtDateTime, timeAgo, yuan } from '@/utils/format'

const TYPE_META: Record<string, { label: string; badgeCls: string; ch: string }> = {
  plan: { label: '订阅计划', badgeCls: 'bg-success/15 text-success', ch: '计' },
  traffic: { label: '流量包', badgeCls: 'bg-accent/15 text-accent', ch: '流' },
}

const BUCKET_ORDER = ['今天', '昨天', '7 天内', '30 天内', '更早'] as const

function typeLabel(t: string): string {
  return TYPE_META[t]?.label || t || '—'
}

function retained(o: any): number {
  if (o.status === 'refunded') return (o.price_points || 0) - (o.refunded_points || 0)
  return o.price_points || 0
}

function bucketLabel(o: any): string {
  const ts = o.created_at || 0
  const now = Math.floor(Date.now() / 1000)
  const day = 86400
  const startOfToday = Math.floor(new Date(new Date().setHours(0, 0, 0, 0)).getTime() / 1000)
  if (ts >= startOfToday) return '今天'
  if (ts >= startOfToday - day) return '昨天'
  if (ts >= now - 7 * day) return '7 天内'
  if (ts >= now - 30 * day) return '30 天内'
  return '更早'
}

export function UserOrdersView() {
  const navigate = useNavigate()
  const colorMode = useThemeStore((s) => s.colorMode)
  const accent = useThemeStore((s) => s.accent)

  const [orders, setOrders] = useState<any[]>([])
  const [loading, setLoading] = useState(false)
  const [statusFilter, setStatusFilter] = useState<'all' | 'success' | 'refunded'>('all')
  const [typeSel, setTypeSel] = useState('')
  const [kw, setKw] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(15)

  useEffect(() => {
    setLoading(true)
    apiList('/api/user/orders')
      .then(setOrders)
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    setPage(1)
  }, [statusFilter, typeSel, kw, pageSize])

  const typeOptions = useMemo(() => {
    const map = new Map<string, string>()
    for (const o of orders) {
      if (!map.has(o.type)) map.set(o.type, typeLabel(o.type))
    }
    return [...map.entries()].map(([value, label]) => ({ value, label }))
  }, [orders])

  const filtered = useMemo(() => {
    const q = kw.trim().toLowerCase()
    return orders.filter((o) => {
      if (statusFilter !== 'all' && o.status !== statusFilter) return false
      if (typeSel && (o.type || '') !== typeSel) return false
      if (q && !(o.name || '').toLowerCase().includes(q)) return false
      return true
    })
  }, [orders, statusFilter, typeSel, kw])

  const successCount = useMemo(() => orders.filter((o) => o.status === 'success').length, [orders])
  const refundedCount = useMemo(() => orders.filter((o) => o.status === 'refunded').length, [orders])
  const refundedPoints = useMemo(() => orders.reduce((s, o) => s + (o.refunded_points || 0), 0), [orders])
  const totalSpend = useMemo(() => orders.reduce((s, o) => s + retained(o), 0), [orders])

  const cutoff30 = Math.floor(Date.now() / 1000) - 30 * 86400
  const monthSpend = useMemo(
    () => orders.filter((o) => (o.created_at || 0) >= cutoff30).reduce((s, o) => s + retained(o), 0),
    [orders, cutoff30],
  )
  const monthOrders = useMemo(
    () => orders.filter((o) => (o.created_at || 0) >= cutoff30).length,
    [orders, cutoff30],
  )

  const dTotalSpend = useCountUp(Math.round(totalSpend))
  const dMonthSpend = useCountUp(Math.round(monthSpend))

  const grouped = useMemo(() => {
    const start = (page - 1) * pageSize
    const slice = filtered.slice(start, start + pageSize)
    const map = new Map<string, any[]>()
    for (const o of slice) {
      const k = bucketLabel(o)
      if (!map.has(k)) map.set(k, [])
      map.get(k)!.push(o)
    }
    return BUCKET_ORDER.filter((k) => map.has(k)).map((k) => ({
      key: k,
      count: map.get(k)!.length,
      revenue: map.get(k)!.reduce((s, o) => s + retained(o), 0),
      items: map.get(k)!,
    }))
  }, [filtered, page, pageSize])

  const pieOption = useMemo<echarts.EChartsOption>(() => {
    const isDark = colorMode === 'dark'
    const textMuted = isDark ? '#94a3b8' : '#64748b'
    const borderCol = isDark ? '#13151d' : '#ffffff'
    const palette = [accent, '#34d399', '#fbbf24', '#f87171', '#8b5cf6', '#38bdf8']

    const map = new Map<string, number>()
    for (const o of orders) {
      const v = retained(o)
      if (v <= 0) continue
      const k = typeLabel(o.type)
      map.set(k, (map.get(k) || 0) + v)
    }
    const data = [...map.entries()]
      .map(([name, value], i) => ({ name, value, itemStyle: { color: palette[i % palette.length] } }))
      .sort((a, b) => b.value - a.value)

    if (!data.length) {
      return {
        title: { text: '暂无数据', left: 'center', top: 'center', textStyle: { color: textMuted, fontSize: 13, fontWeight: 400 } },
        series: [],
      }
    }
    return {
      tooltip: {
        trigger: 'item',
        backgroundColor: isDark ? 'rgba(19, 21, 29, 0.94)' : 'rgba(255, 255, 255, 0.96)',
        borderColor: isDark ? 'rgba(255,255,255,0.1)' : '#e2e8f0',
        textStyle: { color: isDark ? '#f8fafc' : '#0f172a', fontSize: 12 },
        formatter: (p: any) => `${p.name}<br/>${p.value} 积分 (${p.percent}%)`,
      },
      legend: {
        type: 'scroll',
        orient: 'vertical',
        right: 4,
        top: 'center',
        textStyle: { color: textMuted, fontSize: 11 },
        itemWidth: 9,
        itemHeight: 9,
        icon: 'roundRect',
      },
      series: [
        {
          type: 'pie',
          radius: ['46%', '72%'],
          center: ['36%', '50%'],
          avoidLabelOverlap: true,
          itemStyle: { borderColor: borderCol, borderWidth: 2 },
          label: { show: false },
          labelLine: { show: false },
          data,
        },
      ],
    }
  }, [orders, colorMode, accent])

  const barOption = useMemo<echarts.EChartsOption>(() => {
    const isDark = colorMode === 'dark'
    const textMuted = isDark ? '#94a3b8' : '#64748b'
    const splitCol = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.06)'
    const pad = (n: number) => String(n).padStart(2, '0')
    const days: { key: string; label: string; net: number; refund: number }[] = []
    const dayIdx = new Map<string, number>()
    const now = new Date()
    now.setHours(0, 0, 0, 0)
    for (let i = 29; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 86400000)
      const key = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
      dayIdx.set(key, days.length)
      days.push({ key, label: `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, net: 0, refund: 0 })
    }
    for (const o of orders) {
      const d = new Date((o.created_at || 0) * 1000)
      const key = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
      const i = dayIdx.get(key)
      if (i === undefined) continue
      days[i].net += retained(o)
      if (o.status === 'refunded') days[i].refund += o.refunded_points || 0
    }
    const hasData = days.some((d) => d.net !== 0 || d.refund !== 0)
    return {
      grid: { left: 8, right: 12, top: 20, bottom: 4, containLabel: true },
      title: !hasData
        ? { text: '近 30 天暂无消费', left: 'center', top: 'center', textStyle: { color: textMuted, fontSize: 13, fontWeight: 400 } }
        : undefined,
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: isDark ? 'rgba(19, 21, 29, 0.94)' : 'rgba(255, 255, 255, 0.96)',
        borderColor: isDark ? 'rgba(255,255,255,0.1)' : '#e2e8f0',
        textStyle: { color: isDark ? '#f8fafc' : '#0f172a', fontSize: 12 },
        formatter: (ps: any) => {
          const item = Array.isArray(ps) ? ps[0] : ps
          if (!item) return ''
          const d = days[item.dataIndex]
          return `${d.label}<br/>消费 ${d.net}${d.refund ? `<br/>退款 -${d.refund}` : ''}`
        },
      },
      xAxis: {
        type: 'category',
        data: days.map((d) => d.label),
        axisLine: { lineStyle: { color: splitCol } },
        axisTick: { show: false },
        axisLabel: { color: textMuted, fontSize: 11 },
      },
      yAxis: {
        type: 'value',
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: textMuted, fontSize: 11 },
        splitLine: { lineStyle: { color: splitCol } },
      },
      series: hasData
        ? [
            {
              type: 'bar',
              barMaxWidth: 10,
              data: days.map((d) => ({
                value: d.net,
                itemStyle: {
                  color: d.net >= 0 ? accent : '#f87171',
                  borderRadius: d.net >= 0 ? [4, 4, 0, 0] : [0, 0, 4, 4],
                },
              })),
            },
          ]
        : [],
    }
  }, [orders, colorMode, accent])

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-foreground">订单记录</h1>
          <p className="mt-1 text-xs text-muted">消费一目了然，订单轨迹清晰可见</p>
        </div>
        <Button size="sm" variant="secondary" onPress={() => navigate('/shop')}>
          <ShoppingBag className="h-3.5 w-3.5" />
          去商城
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <BentoMetricCard
          label="累计消费"
          value={String(dTotalSpend)}
          sub={`${yuan(totalSpend)} · ${successCount} 笔成功`}
        />
        <BentoMetricCard
          label="订单总数"
          value={String(orders.length)}
          sub={`成功 ${successCount} · 退款 ${refundedCount}`}
        />
        <BentoMetricCard
          label="已退款"
          value={String(refundedCount)}
          sub={`退回 ${refundedPoints} 积分`}
          badgeTone={refundedCount > 0 ? 'warning' : 'neutral'}
          badge={refundedCount > 0 ? '含退款' : '无退款'}
        />
        <BentoMetricCard label="近 30 天消费" value={String(dMonthSpend)} sub={`${monthOrders} 笔订单`} />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <SectionCard title="消费构成" subtitle="按商品类型统计">
          <EChartBox option={pieOption} style={{ height: 240 }} />
        </SectionCard>
        <SectionCard title="近 30 天消费趋势" subtitle="每日订单净金额">
          <EChartBox option={barOption} style={{ height: 240 }} />
        </SectionCard>
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        <div role="group" aria-label="订单状态筛选" className="inline-flex rounded-xl border border-border bg-surface-secondary/70 p-0.5">
          {(
            [
              { id: 'all', label: '全部' },
              { id: 'success', label: '成功' },
              { id: 'refunded', label: '已退款' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={statusFilter === t.id}
              onClick={() => setStatusFilter(t.id)}
              className={`cursor-pointer rounded-lg px-3 py-1 text-xs font-medium transition-colors ${
                statusFilter === t.id
                  ? 'bg-segment text-segment-foreground shadow-xs'
                  : 'text-muted hover:text-foreground'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <select
          aria-label="按类型筛选"
          value={typeSel}
          onChange={(e) => setTypeSel(e.target.value)}
          className="h-8 rounded-xl border border-field-border bg-field-background px-2.5 text-xs text-field-foreground outline-none focus:border-accent"
        >
          <option value="">全部类型</option>
          {typeOptions.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>

        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
          <input
            type="text"
            value={kw}
            onChange={(e) => setKw(e.target.value)}
            placeholder="搜索套餐"
            className="h-8 w-44 rounded-xl border border-field-border bg-field-background pr-2.5 pl-8 text-xs text-field-foreground outline-none focus:border-accent"
          />
        </div>

        <span className="ml-auto text-xs text-muted tabular-nums">共 {filtered.length} 单</span>
      </div>

      {loading ? (
        <div className="flex justify-center py-12">
          <Spinner />
        </div>
      ) : filtered.length ? (
        <div className="space-y-4">
          {grouped.map((g) => (
            <div key={g.key} className="space-y-2">
              <div className="flex items-center gap-2 px-1">
                <span className="h-2 w-2 rounded-full bg-accent" />
                <span className="text-xs font-bold text-foreground">{g.key}</span>
                <span className="text-[11px] text-muted tabular-nums">
                  {g.count} 单 · {g.revenue} 积分
                </span>
              </div>

              <div className="space-y-2">
                {g.items.map((o) => {
                  const meta = TYPE_META[o.type] || { label: o.type || '—', badgeCls: 'bg-surface-tertiary text-muted', ch: '购' }
                  const isRefunded = o.status === 'refunded'
                  return (
                    <div
                      key={o.id}
                      className="flex items-center gap-3 rounded-2xl border border-border bg-surface px-4 py-3 shadow-surface transition-all hover:border-accent/35"
                    >
                      <div className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl text-sm font-bold ${meta.badgeCls}`}>
                        {meta.ch}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-semibold text-foreground">{o.name || '—'}</div>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-muted">
                          <Chip size="sm" variant="soft" color={isRefunded ? 'warning' : 'success'}>
                            {isRefunded ? '已退款' : '成功'}
                          </Chip>
                          <span>{meta.label}</span>
                          <span title={fmtDateTime(o.created_at)}>{timeAgo(o.created_at)}</span>
                        </div>
                      </div>
                      <div className="shrink-0 text-right tabular-nums">
                        <div className={`text-sm font-bold ${isRefunded ? 'text-danger line-through opacity-75' : 'text-foreground'}`}>
                          {o.price_points} <span className="text-[11px] font-normal text-muted">积分</span>
                        </div>
                        {isRefunded ? (
                          <div className="mt-0.5 text-[11px] text-warning">
                            退 {o.refunded_points}
                            {o.refund_ratio > 0 && o.refund_ratio < 1
                              ? `（${Math.round(o.refund_ratio * 100)}%）`
                              : ''}
                          </div>
                        ) : null}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          ))}

          {filtered.length > pageSize ? (
            <PaginationBar
              total={filtered.length}
              page={page}
              pageSize={pageSize}
              pageSizes={[15, 30, 60]}
              unit="单"
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
            />
          ) : null}
        </div>
      ) : (
        <div className="rounded-2xl border border-border bg-surface p-10 text-center shadow-surface">
          <div className="text-sm font-semibold text-foreground">
            {orders.length ? '没有符合条件的订单' : '暂无订单'}
          </div>
          <p className="mt-1.5 text-xs text-muted">
            {orders.length
              ? '当前状态、类型或关键词组合没有命中订单。'
              : '购买套餐或流量包后，会在这里记录价格、状态和退款明细。'}
          </p>
          <div className="mt-4">
            {orders.length ? (
              <Button
                size="sm"
                variant="secondary"
                onPress={() => {
                  setStatusFilter('all')
                  setTypeSel('')
                  setKw('')
                }}
              >
                清除筛选
              </Button>
            ) : (
              <Button size="sm" variant="primary" onPress={() => navigate('/shop')}>
                去商城看看
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
