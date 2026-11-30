/**
 * [INPUT]: depends on react, echarts, @heroui/react, EChartBox, SectionCard, format utils, apiList
 * [OUTPUT]: exports ECharts option builders and PackageAnalysisTab / UserAnalysisTab subviews for AdminOverviewView
 * [POS]: modular sub-components keeping AdminOverviewView concise and well under file size limits
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { Fragment, useMemo, useState } from 'react'
import { Button, Chip, Input, ListBox, SearchField, Select, Spinner, Switch } from '@heroui/react'
import type { EChartsOption } from 'echarts'
import * as echarts from 'echarts'
import { apiList } from '@/api/client'
import { SectionCard } from '@/components/ui/ReuiBlocks'
import { appToast } from '@/components/ui/ToastProvider'
import { EChartBox } from '@/hooks/useECharts'
import { fmtBytes, fmtDate, fmtTotal, timeAgo } from '@/utils/format'

const PIE_COLORS = ['#b692f6', '#34d399', '#7dd3fc', '#fbbf24', '#f87171', '#818cf8', '#f97316', '#64748b']

export function buildStackedTrafficOption(rows: any[], isDark: boolean, primaryColor = '#b692f6'): EChartsOption {
  const labelColor = isDark ? '#9894aa' : '#64748b'
  const gridColor = isDark ? 'rgba(255,255,255,0.06)' : '#f1f5f9'
  return {
    grid: { left: 8, right: 12, top: 28, bottom: 4, containLabel: true },
    tooltip: {
      trigger: 'axis',
      backgroundColor: isDark ? '#171520' : '#ffffff',
      borderColor: isDark ? 'rgba(255,255,255,0.1)' : '#e2e8f0',
      textStyle: { color: isDark ? '#f6f5fa' : '#0f172a', fontSize: 12 },
      valueFormatter: (v: any) => fmtBytes(Number(v)),
    },
    legend: { data: ['上行', '下行'], right: 0, top: 0, textStyle: { color: labelColor, fontSize: 11 } },
    xAxis: {
      type: 'category',
      boundaryGap: false,
      data: rows.map((d) => (d.date || '').slice(5)),
      axisLabel: { color: labelColor, fontSize: 11 },
      axisLine: { lineStyle: { color: gridColor } },
      axisTick: { show: false },
    },
    yAxis: {
      type: 'value',
      splitLine: { lineStyle: { color: gridColor } },
      axisLabel: { color: labelColor, fontSize: 11, formatter: (v: number) => fmtBytes(v) },
    },
    series: [
      {
        name: '上行',
        type: 'line',
        smooth: 0.35,
        stack: 'total',
        showSymbol: false,
        lineStyle: { width: 1.8, color: '#34d399' },
        areaStyle: {
          color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
            { offset: 0, color: 'rgba(52,211,153,0.34)' },
            { offset: 1, color: 'rgba(52,211,153,0.02)' },
          ]),
        },
        data: rows.map((d) => d.up || 0),
      },
      {
        name: '下行',
        type: 'line',
        smooth: 0.35,
        stack: 'total',
        showSymbol: false,
        lineStyle: { width: 1.8, color: primaryColor },
        areaStyle: {
          color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
            { offset: 0, color: primaryColor + '55' },
            { offset: 1, color: primaryColor + '05' },
          ]),
        },
        data: rows.map((d) => d.down || 0),
      },
    ],
  }
}

export function buildBarsOption(
  rows: any[],
  series: { name: string; key: string; color: string }[],
  isDark: boolean,
): EChartsOption {
  const labelColor = isDark ? '#9894aa' : '#64748b'
  const gridColor = isDark ? 'rgba(255,255,255,0.06)' : '#f1f5f9'
  return {
    grid: { left: 8, right: 12, top: 26, bottom: 4, containLabel: true },
    tooltip: {
      trigger: 'axis',
      backgroundColor: isDark ? '#171520' : '#ffffff',
      borderColor: isDark ? 'rgba(255,255,255,0.1)' : '#e2e8f0',
      textStyle: { color: isDark ? '#f6f5fa' : '#0f172a', fontSize: 12 },
      axisPointer: { type: 'shadow' },
    },
    legend:
      series.length > 1
        ? { data: series.map((s) => s.name), right: 0, top: 0, textStyle: { color: labelColor, fontSize: 11 } }
        : { show: false },
    xAxis: {
      type: 'category',
      data: rows.map((d) => (d.date || '').slice(5)),
      axisLabel: { color: labelColor, fontSize: 11 },
      axisLine: { lineStyle: { color: gridColor } },
      axisTick: { show: false },
    },
    yAxis: {
      type: 'value',
      splitLine: { lineStyle: { color: gridColor } },
      axisLabel: { color: labelColor, fontSize: 11 },
    },
    series: series.map((s) => ({
      name: s.name,
      type: 'bar',
      barMaxWidth: 14,
      itemStyle: { color: s.color, borderRadius: [4, 4, 0, 0] },
      data: rows.map((d) => d[s.key] || 0),
    })),
  }
}

const PKG_COLS = [
  { k: 'orders', l: '销量' },
  { k: 'revenue', l: '收入' },
  { k: 'holders', l: '持有人' },
  { k: 'active_buckets', l: '生效/总份额' },
  { k: 'traffic', l: '流量' },
  { k: 'avg', l: '份均流量' },
  { k: 'quota', l: '用量占比' },
  { k: 'expiring_7d', l: '7天到期' },
]

export function PackageAnalysisTab({
  packages,
  isDark,
  onDrillUsers,
}: {
  packages: any[]
  isDark: boolean
  onDrillUsers: (packageId: number) => void
}) {
  const [pkgSort, setPkgSort] = useState('revenue')
  const [pkgDesc, setPkgDesc] = useState(true)

  const sortedPackages = useMemo(() => {
    const val = (p: any) =>
      pkgSort === 'avg'
        ? p.buckets
          ? p.traffic / p.buckets
          : 0
        : pkgSort === 'quota'
          ? p.quota
            ? p.traffic / p.quota
            : 0
          : p[pkgSort] || 0
    return [...packages].sort((a, b) => (pkgDesc ? val(b) - val(a) : val(a) - val(b)))
  }, [packages, pkgSort, pkgDesc])

  const pieOption = useMemo<EChartsOption>(() => {
    const src = packages.filter((p) => p.revenue > 0)
    if (!src.length) {
      return {
        title: { text: '暂无成交', left: 'center', top: 'center', textStyle: { color: '#71717a', fontSize: 13 } },
        series: [],
      }
    }
    return {
      tooltip: { trigger: 'item', formatter: (p: any) => `${p.name}<br/>${p.value} 积分 (${p.percent}%)` },
      legend: {
        type: 'scroll',
        orient: 'vertical',
        right: 0,
        top: 'center',
        textStyle: { color: isDark ? '#a1a1aa' : '#52525b', fontSize: 11 },
      },
      series: [
        {
          type: 'pie',
          radius: ['48%', '72%'],
          center: ['34%', '50%'],
          itemStyle: { borderColor: isDark ? '#18181b' : '#ffffff', borderWidth: 2 },
          label: { show: false },
          data: src.map((p, i) => ({
            name: p.name,
            value: p.revenue,
            itemStyle: { color: PIE_COLORS[i % PIE_COLORS.length] },
          })),
        },
      ],
    }
  }, [packages, isDark])

  const barOption = useMemo<EChartsOption>(() => {
    const src = [...packages].filter((p) => p.traffic > 0).sort((a, b) => b.traffic - a.traffic).slice(0, 8).reverse()
    if (!src.length) {
      return {
        title: { text: '暂无流量', left: 'center', top: 'center', textStyle: { color: '#71717a', fontSize: 13 } },
        series: [],
      }
    }
    const labelColor = isDark ? '#a1a1aa' : '#71717a'
    const gridColor = isDark ? '#27272a' : '#f1f5f9'
    return {
      grid: { left: 8, right: 64, top: 10, bottom: 4, containLabel: true },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: (v: any) => fmtBytes(Number(v)) },
      xAxis: { type: 'value', splitLine: { lineStyle: { color: gridColor } }, axisLabel: { show: false } },
      yAxis: {
        type: 'category',
        data: src.map((p) => p.name),
        axisLabel: { color: labelColor, fontSize: 11 },
        axisTick: { show: false },
        axisLine: { show: false },
      },
      series: [
        {
          type: 'bar',
          barMaxWidth: 16,
          itemStyle: { color: '#3b82f6', borderRadius: [0, 4, 4, 0] },
          data: src.map((p) => p.traffic),
          label: { show: true, position: 'right', color: labelColor, fontSize: 11, formatter: (p: any) => fmtBytes(p.value) },
        },
      ],
    }
  }, [packages, isDark])

  function toggleSort(k: string) {
    if (pkgSort === k) setPkgDesc((v) => !v)
    else {
      setPkgSort(k)
      setPkgDesc(true)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <SectionCard title="套餐收入占比" subtitle="累计成功订单">
          <EChartBox option={pieOption} style={{ height: 250 }} />
        </SectionCard>
        <SectionCard title="套餐流量消耗" subtitle="该套餐所有份额累计">
          <EChartBox option={barOption} style={{ height: 250 }} />
        </SectionCard>
      </div>

      <SectionCard
        title="套餐明细"
        subtitle={`共 ${packages.length} 个（含已下架但有历史订单的）`}
        bodyClassName="overflow-x-auto p-0"
      >
        <table className="w-full border-collapse text-right text-xs whitespace-nowrap">
          <thead>
            <tr className="border-b border-separator bg-surface-secondary/60 text-muted">
              <th className="px-4 py-2.5 text-left font-semibold">套餐</th>
              {PKG_COLS.map((c) => (
                <th
                  key={c.k}
                  onClick={() => toggleSort(c.k)}
                  className={`cursor-pointer px-3 py-2.5 font-semibold select-none hover:text-foreground ${
                    pkgSort === c.k ? 'text-foreground' : ''
                  }`}
                >
                  {c.l}
                  {pkgSort === c.k ? (pkgDesc ? ' ↓' : ' ↑') : ''}
                </th>
              ))}
              <th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody className="divide-y divide-separator">
            {sortedPackages.length === 0 ? (
              <tr>
                <td colSpan={PKG_COLS.length + 2} className="py-8 text-center text-muted">
                  暂无套餐数据
                </td>
              </tr>
            ) : (
              sortedPackages.map((p) => (
                <tr key={p.package_id} className="hover:bg-surface-secondary/40">
                  <td className="px-4 py-2.5 text-left font-semibold text-foreground">
                    {p.name}
                    {!p.enabled ? (
                      <Chip size="sm" variant="secondary" className="ml-2">
                        已下架
                      </Chip>
                    ) : null}
                  </td>
                  <td className="px-3 py-2.5 tabular-nums">{p.orders}</td>
                  <td className="px-3 py-2.5 font-semibold tabular-nums">{p.revenue}</td>
                  <td className="px-3 py-2.5 tabular-nums">{p.holders}</td>
                  <td className="px-3 py-2.5 tabular-nums">
                    {p.active_buckets} / {p.buckets}
                  </td>
                  <td className="px-3 py-2.5 tabular-nums">{fmtBytes(p.traffic)}</td>
                  <td className="px-3 py-2.5 tabular-nums">
                    {p.buckets ? fmtBytes(Math.round(p.traffic / p.buckets)) : '—'}
                  </td>
                  <td className="px-3 py-2.5 tabular-nums">
                    {p.quota > 0 ? (
                      <div className="inline-flex items-center gap-2">
                        <div className="h-1.5 w-14 overflow-hidden rounded-full bg-surface-secondary">
                          <div
                            className="h-full rounded-full bg-accent"
                            style={{ width: `${Math.min(100, (p.traffic / p.quota) * 100)}%` }}
                          />
                        </div>
                        <span className="text-muted">{((p.traffic / p.quota) * 100).toFixed(0)}%</span>
                      </div>
                    ) : (
                      <span className="text-muted">—</span>
                    )}
                  </td>
                  <td className={`px-3 py-2.5 tabular-nums ${p.expiring_7d > 0 ? 'font-semibold text-warning' : 'text-muted'}`}>
                    {p.expiring_7d || '—'}
                  </td>
                  <td className="px-4 py-2.5">
                    <Button size="sm" variant="ghost" onPress={() => onDrillUsers(p.package_id)}>
                      看用户
                    </Button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </SectionCard>
    </div>
  )
}

export interface UserFilterState {
  q: string
  status: string
  package_id: string
  expiry: string
  online: boolean
  sort: string
  desc: boolean
}

export function UserAnalysisTab({
  days,
  range,
  isDark,
  filters,
  onFiltersChange,
  users,
  total,
  loading,
  page,
  pageSize,
  onPageChange,
  packages,
}: {
  days: number
  range: string
  isDark: boolean
  filters: UserFilterState
  onFiltersChange: (next: UserFilterState) => void
  users: any[]
  total: number
  loading: boolean
  page: number
  pageSize: number
  onPageChange: (nextPage: number) => void
  packages: any[]
}) {
  const [expandedUserId, setExpandedUserId] = useState<number | null>(null)
  const [userTrafficRows, setUserTrafficRows] = useState<Record<number, any[]>>({})

  const filterActive = !!(filters.q || filters.status || filters.package_id || filters.expiry || filters.online)

  async function toggleUserRow(u: any) {
    if (expandedUserId === u.id) {
      setExpandedUserId(null)
      return
    }
    setExpandedUserId(u.id)
    try {
      const rows = await apiList(`/api/admin/stats/user/${u.id}/traffic?range=${range}`)
      setUserTrafficRows((prev) => ({ ...prev, [u.id]: rows }))
    } catch (err: any) {
      appToast.error(err?.message || '获取用户流量趋势失败')
    }
  }

  function sortBy(col: string) {
    if (filters.sort === col) {
      onFiltersChange({ ...filters, desc: !filters.desc })
    } else {
      onFiltersChange({ ...filters, sort: col, desc: true })
    }
  }

  function expiryTone(ts: number): string {
    if (!ts) return 'text-muted'
    const left = ts - Date.now() / 1000
    if (left <= 0) return 'text-danger font-medium'
    if (left < 7 * 86400) return 'text-warning font-medium'
    return ''
  }

  return (
    <SectionCard
      title="用户流量明细"
      subtitle={`共 ${total} 人`}
      extra={
        filterActive ? (
          <Button
            size="sm"
            variant="ghost"
            onPress={() =>
              onFiltersChange({
                ...filters,
                q: '',
                status: '',
                package_id: '',
                expiry: '',
                online: false,
              })
            }
          >
            清除筛选
          </Button>
        ) : null
      }
      bodyClassName="flex flex-col gap-3 p-4"
    >
      <div className="flex flex-wrap items-center gap-2.5">
        <SearchField
          aria-label="搜索用户名或邮箱"
          value={filters.q}
          onChange={(q) => onFiltersChange({ ...filters, q })}
          className="w-52"
        >
          <Input placeholder="搜索用户名 / 邮箱" />
        </SearchField>

        <Select
          aria-label="用户状态"
          className="w-32"
          selectedKey={filters.status || 'all'}
          onSelectionChange={(k) => onFiltersChange({ ...filters, status: k === 'all' ? '' : String(k) })}
        >
          <Select.Trigger>
            <Select.Value />
            <Select.Indicator />
          </Select.Trigger>
          <Select.Popover>
            <ListBox>
              <ListBox.Item id="all" textValue="全部状态">全部状态</ListBox.Item>
              <ListBox.Item id="active" textValue="正常">正常</ListBox.Item>
              <ListBox.Item id="banned" textValue="封禁">封禁</ListBox.Item>
            </ListBox>
          </Select.Popover>
        </Select>

        <Select
          aria-label="套餐筛选"
          className="w-44"
          selectedKey={filters.package_id || 'all'}
          onSelectionChange={(k) => onFiltersChange({ ...filters, package_id: k === 'all' ? '' : String(k) })}
        >
          <Select.Trigger>
            <Select.Value />
            <Select.Indicator />
          </Select.Trigger>
          <Select.Popover>
            <ListBox>
              <ListBox.Item id="all" textValue="全部套餐">全部套餐</ListBox.Item>
              {packages.map((p) => (
                <ListBox.Item key={p.package_id} id={String(p.package_id)} textValue={p.name}>
                  {p.name}
                </ListBox.Item>
              ))}
            </ListBox>
          </Select.Popover>
        </Select>

        <Select
          aria-label="到期筛选"
          className="w-36"
          selectedKey={filters.expiry || 'all'}
          onSelectionChange={(k) => onFiltersChange({ ...filters, expiry: k === 'all' ? '' : String(k) })}
        >
          <Select.Trigger>
            <Select.Value />
            <Select.Indicator />
          </Select.Trigger>
          <Select.Popover>
            <ListBox>
              <ListBox.Item id="all" textValue="全部到期">全部到期</ListBox.Item>
              <ListBox.Item id="active" textValue="未过期">未过期</ListBox.Item>
              <ListBox.Item id="expiring_7d" textValue="7天内到期">7天内到期</ListBox.Item>
              <ListBox.Item id="expired" textValue="已过期">已过期</ListBox.Item>
            </ListBox>
          </Select.Popover>
        </Select>

        <Switch isSelected={filters.online} onChange={(online) => onFiltersChange({ ...filters, online })} size="sm">
          <Switch.Control>
            <Switch.Thumb />
          </Switch.Control>
          <span className="text-xs text-foreground">仅在线</span>
        </Switch>
      </div>

      {loading ? (
        <div className="flex justify-center py-10">
          <Spinner />
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-separator">
          <table className="w-full border-collapse text-right text-xs whitespace-nowrap">
            <thead>
              <tr className="border-b border-separator bg-surface-secondary/60 text-muted">
                <th onClick={() => sortBy('username')} className="cursor-pointer px-3 py-2.5 text-left font-semibold hover:text-foreground">
                  用户
                </th>
                <th className="px-3 py-2.5 text-left font-semibold">套餐</th>
                <th onClick={() => sortBy('range_traffic')} className="cursor-pointer px-3 py-2.5 font-semibold hover:text-foreground">
                  {days}天流量{filters.sort === 'range_traffic' ? (filters.desc ? ' ↓' : ' ↑') : ''}
                </th>
                <th onClick={() => sortBy('traffic')} className="cursor-pointer px-3 py-2.5 font-semibold hover:text-foreground">
                  累计流量{filters.sort === 'traffic' ? (filters.desc ? ' ↓' : ' ↑') : ''}
                </th>
                <th className="px-3 py-2.5 font-semibold">额度</th>
                <th onClick={() => sortBy('expiry')} className="cursor-pointer px-3 py-2.5 font-semibold hover:text-foreground">
                  到期{filters.sort === 'expiry' ? (filters.desc ? ' ↓' : ' ↑') : ''}
                </th>
                <th onClick={() => sortBy('last_online')} className="cursor-pointer px-3 py-2.5 font-semibold hover:text-foreground">
                  最后在线{filters.sort === 'last_online' ? (filters.desc ? ' ↓' : ' ↑') : ''}
                </th>
                <th onClick={() => sortBy('spend')} className="cursor-pointer px-3 py-2.5 font-semibold hover:text-foreground">
                  消费{filters.sort === 'spend' ? (filters.desc ? ' ↓' : ' ↑') : ''}
                </th>
                <th className="px-3 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-separator">
              {users.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-muted">
                    没有符合条件的用户
                  </td>
                </tr>
              ) : (
                users.map((u) => {
                  const isOpen = expandedUserId === u.id
                  const rowData = userTrafficRows[u.id] || []
                  return (
                    <Fragment key={u.id}>
                      <tr className={`hover:bg-surface-secondary/40 ${isOpen ? 'bg-surface-secondary/50' : ''}`}>
                        <td className="px-3 py-2.5 text-left">
                          <span className={`mr-2 inline-block h-2 w-2 rounded-full ${u.online ? 'bg-success' : 'bg-muted/40'}`} />
                          <span className="font-semibold text-foreground">{u.username}</span>
                          {u.status === 'banned' ? (
                            <Chip size="sm" color="danger" variant="soft" className="ml-2">
                              封禁
                            </Chip>
                          ) : null}
                        </td>
                        <td className="px-3 py-2.5 text-left text-muted">{u.packages || '—'}</td>
                        <td className="px-3 py-2.5 font-semibold tabular-nums">{fmtBytes(u.range_traffic)}</td>
                        <td className="px-3 py-2.5 tabular-nums">{fmtBytes(u.traffic)}</td>
                        <td className="px-3 py-2.5 tabular-nums">
                          {u.traffic_limit > 0 ? (
                            <div className="inline-flex items-center gap-2">
                              <div className="h-1.5 w-14 overflow-hidden rounded-full bg-surface-secondary">
                                <div
                                  className={`h-full rounded-full ${u.traffic / u.traffic_limit > 0.9 ? 'bg-danger' : 'bg-accent'}`}
                                  style={{ width: `${Math.min(100, (u.traffic / u.traffic_limit) * 100)}%` }}
                                />
                              </div>
                              <span className="text-muted">{fmtTotal(u.traffic_limit)}</span>
                            </div>
                          ) : (
                            <span className="text-muted">0 B</span>
                          )}
                        </td>
                        <td className={`px-3 py-2.5 tabular-nums ${expiryTone(u.expiry_at)}`}>
                          {u.expiry_at ? fmtDate(u.expiry_at) : u.traffic_limit > 0 ? '永久' : '无套餐'}
                        </td>
                        <td className="px-3 py-2.5 text-muted">{u.last_online_at ? timeAgo(u.last_online_at) : '—'}</td>
                        <td className="px-3 py-2.5 tabular-nums">{u.spend || 0}</td>
                        <td className="px-3 py-2.5">
                          <Button size="sm" variant="ghost" onPress={() => void toggleUserRow(u)}>
                            {isOpen ? '收起' : '趋势'}
                          </Button>
                        </td>
                      </tr>
                      {isOpen ? (
                        <tr className="bg-surface-secondary/30">
                          <td colSpan={9} className="p-3">
                            <EChartBox option={buildStackedTrafficOption(rowData, isDark)} style={{ height: 170 }} />
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      {total > pageSize ? (
        <div className="flex items-center justify-center gap-3 pt-1">
          <Button size="sm" variant="outline" isDisabled={page === 0} onPress={() => onPageChange(page - 1)}>
            上一页
          </Button>
          <span className="text-xs text-muted tabular-nums">
            {page + 1} / {Math.ceil(total / pageSize)}
          </span>
          <Button
            size="sm"
            variant="outline"
            isDisabled={(page + 1) * pageSize >= total}
            onPress={() => onPageChange(page + 1)}
          >
            下一页
          </Button>
        </div>
      ) : null}
    </SectionCard>
  )
}
