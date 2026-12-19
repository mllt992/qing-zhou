import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CreditCard,
  RefreshCw,
  RotateCcw,
  Server,
  Users,
} from 'lucide-react'
import { apiGet, apiList } from '@/api'
import { fmtBytes } from '@/utils/format'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { MultiSelectFilter, type MultiOption } from '@/components/shared/MultiSelectFilter'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/EmptyState'

interface OverviewStats {
  total_users?: number
  active_users?: number
  online?: number
  online_users?: Array<{ name: string; value: number }>
  new_today?: number
  total_traffic?: number
  packages_on?: number
  period?: { traffic?: number; new_users?: number; orders?: number; revenue?: number }
  period_prev?: { traffic?: number; new_users?: number; orders?: number; revenue?: number }
}

interface PackageStat {
  package_id: number
  name: string
  enabled?: boolean
  orders?: number
  revenue?: number
  traffic?: number
  active_users?: number
}

interface UsageRow {
  id?: number
  name: string
  up: number
  down: number
  total: number
  billable_total?: number
  unallocated?: boolean
}

export function AdminOverview() {
  const navigate = useNavigate()
  const [tab, setTab] = useState<'overview' | 'analysis'>('overview')
  const [ovRange, setOvRange] = useState<'7d' | '30d'>('7d')
  const [overview, setOverview] = useState<OverviewStats | null>(null)
  const [pkgStats, setPkgStats] = useState<PackageStat[]>([])
  const [dist, setDist] = useState<Record<string, number>>({})
  const [trafficSeries, setTrafficSeries] = useState<Array<{ date: string; up: number; down: number }>>([])
  const [monitorSummary, setMonitorSummary] = useState<{ total: number; online: number }>({ total: 0, online: 0 })
  const [alerts, setAlerts] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  // 用量分析筛选
  const [period, setPeriod] = useState<'7d' | '30d' | '90d' | 'all' | 'custom'>('7d')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [keyword, setKeyword] = useState('')
  const [selectedUsers, setSelectedUsers] = useState<string[]>([])
  const [selectedMachines, setSelectedMachines] = useState<string[]>([])
  const [selectedPackages, setSelectedPackages] = useState<string[]>([])
  const [dimension, setDimension] = useState<'users' | 'packages' | 'machines'>('users')

  const [userOpts, setUserOpts] = useState<MultiOption[]>([])
  const [machineOpts, setMachineOpts] = useState<MultiOption[]>([])
  const [packageOpts, setPackageOpts] = useState<MultiOption[]>([])
  const [usageRows, setUsageRows] = useState<UsageRow[]>([])
  const [usageLoading, setUsageLoading] = useState(false)

  const loadOverview = async (r: '7d' | '30d' = ovRange) => {
    setLoading(true)
    setError('')
    try {
      const [ov, pkgs, distRes, trRes, monSrvs, al, us, srvs, pkgList] = await Promise.allSettled([
        apiGet<OverviewStats>(`/api/admin/stats/overview?range=${r}`),
        apiList<PackageStat>('/api/admin/stats/packages'),
        apiGet<any>(`/api/admin/stats/distribution?range=${r}`),
        apiList<any>(`/api/admin/stats/traffic?range=${r}`),
        apiList<any>('/api/admin/monitor/servers'),
        apiList<any>('/api/admin/monitor/alerts?unread=1'),
        apiList<any>('/api/admin/users'),
        apiList<any>('/api/admin/servers'),
        apiList<any>('/api/admin/packages'),
      ])
      if (ov.status === 'fulfilled') setOverview(ov.value || {})
      else throw ov.reason
      if (pkgs.status === 'fulfilled') setPkgStats(pkgs.value)
      if (distRes.status === 'fulfilled' && distRes.value?.distribution) {
        setDist(distRes.value.distribution)
      }
      if (trRes.status === 'fulfilled') setTrafficSeries(trRes.value)
      if (monSrvs.status === 'fulfilled') {
        const list = monSrvs.value
        setMonitorSummary({
          total: list.length,
          online: list.filter((s: any) => s.status === 'online').length,
        })
      }
      if (al.status === 'fulfilled') setAlerts(al.value)
      if (us.status === 'fulfilled') {
        setUserOpts(us.value.map((u: any) => ({ value: String(u.id), label: u.username })))
      }
      if (srvs.status === 'fulfilled') {
        setMachineOpts(srvs.value.map((s: any) => ({ value: String(s.id), label: s.name })))
      }
      if (pkgList.status === 'fulfilled') {
        setPackageOpts(pkgList.value.map((p: any) => ({ value: String(p.id), label: p.name })))
      }
    } catch (e: any) {
      setError(e?.message || '加载运营工作台失败')
    } finally {
      setLoading(false)
    }
  }

  const loadUsage = async () => {
    setUsageLoading(true)
    try {
      const params = new URLSearchParams()
      if (period === 'custom') {
        if (startDate) params.set('start', startDate)
        if (endDate) params.set('end', endDate)
      } else if (period !== 'all') {
        params.set('range', period)
      }
      if (selectedUsers.length) params.set('user_ids', selectedUsers.join(','))
      if (selectedMachines.length) params.set('server_ids', selectedMachines.join(','))
      if (selectedPackages.length) params.set('package_ids', selectedPackages.join(','))

      const endpoint =
        dimension === 'users'
          ? '/api/admin/stats/usage/users'
          : dimension === 'packages'
            ? '/api/admin/stats/usage/packages'
            : '/api/admin/stats/usage/machine'

      const res = await apiGet<any>(`${endpoint}?${params.toString()}`)
      const rawList: any[] = Array.isArray(res)
        ? res
        : res?.rows || res?.items || res?.users || res?.packages || res?.machines || res?.sources || []
      setUsageRows(
        rawList.map((r) => ({
          id: r.id ?? r.user_id ?? r.package_id ?? r.server_id,
          name: r.name || r.username || r.package_name || r.server_name || '未归因',
          up: Number(r.up || 0),
          down: Number(r.down || 0),
          total: Number(r.total ?? (r.up || 0) + (r.down || 0)),
          billable_total: r.billable_total,
          unallocated: Boolean(r.unallocated),
        })),
      )
    } catch {
      setUsageRows([])
    } finally {
      setUsageLoading(false)
    }
  }

  useEffect(() => {
    loadOverview(ovRange)
  }, [ovRange]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (tab === 'analysis') loadUsage()
  }, [tab, period, startDate, endDate, selectedUsers, selectedMachines, selectedPackages, dimension]) // eslint-disable-line react-hooks/exhaustive-deps

  const filteredUsage = useMemo(() => {
    const q = keyword.trim().toLowerCase()
    if (!q) return usageRows
    return usageRows.filter((r) => r.name.toLowerCase().includes(q))
  }, [usageRows, keyword])

  const resetFilters = () => {
    setPeriod('7d')
    setStartDate('')
    setEndDate('')
    setKeyword('')
    setSelectedUsers([])
    setSelectedMachines([])
    setSelectedPackages([])
  }

  if (loading && !overview) return <LoadingState text="加载运营工作台…" />
  if (error && !overview) return <ErrorState message={error} onRetry={() => loadOverview(ovRange)} />

  const sumUp = trafficSeries.reduce((s, d) => s + (d.up || 0), 0)
  const sumDown = trafficSeries.reduce((s, d) => s + (d.down || 0), 0)
  const periodTraffic = overview?.period?.traffic ?? sumUp + sumDown

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-xs text-muted-foreground">经营与运维</div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">运营工作台</h1>
          <p className="text-xs text-muted-foreground">先看异常告警与续费风险，再按维度分析流量与经营情况</p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 rounded-md border border-border bg-muted/60 p-0.5 text-xs">
            {(['7d', '30d'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setOvRange(r)}
                className={`rounded px-2 py-1 font-medium ${
                  ovRange === r ? 'bg-card text-foreground shadow-xs' : 'text-muted-foreground'
                }`}
              >
                {r === '7d' ? '近 7 天' : '近 30 天'}
              </button>
            ))}
          </div>
          <Button variant="outline" size="sm" onClick={() => loadOverview(ovRange)}>
            <RefreshCw className="h-3.5 w-3.5" /> 刷新
          </Button>
        </div>
      </div>

      <Tabs value={tab} onValueChange={(v) => setTab(v as any)}>
        <TabsList>
          <TabsTrigger value="overview">总览</TabsTrigger>
          <TabsTrigger value="analysis">用量分析</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="space-y-4">
          {alerts.length > 0 && (
            <Card className="border-amber-500/40 bg-amber-500/5 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-medium text-[var(--status-warn)]">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>当前有 {alerts.length} 条未读机器告警需要关注</span>
                </div>
                <Button size="sm" variant="outline" onClick={() => navigate('/admin/servers?tab=monitor')}>
                  查看监控与告警 <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </Card>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Card className="p-4">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>当前在线 / 用户总数</span>
                <Users className="h-4 w-4" />
              </div>
              <div className="mt-2 text-xl font-semibold tabular-nums">
                {overview?.online ?? 0}{' '}
                <span className="text-xs font-normal text-muted-foreground">
                  / 总计 {overview?.total_users ?? 0} · 有效 {overview?.active_users ?? 0}
                </span>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
                <Badge variant="ok">今日新增 {overview?.new_today ?? 0}</Badge>
                {typeof dist.expiring === 'number' && (
                  <Badge variant="warn">临期 {dist.expiring}</Badge>
                )}
              </div>
            </Card>

            <Card className="p-4">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>服务器在线状态</span>
                <Server className="h-4 w-4" />
              </div>
              <div className="mt-2 text-xl font-semibold tabular-nums">
                {monitorSummary.online} / {monitorSummary.total}
              </div>
              <div className="mt-1.5">
                <button
                  type="button"
                  onClick={() => navigate('/admin/servers')}
                  className="text-xs text-primary hover:underline"
                >
                  管理服务器与探针
                </button>
              </div>
            </Card>

            <Card className="p-4">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>{ovRange === '7d' ? '近 7 天' : '近 30 天'}流量</span>
                <Activity className="h-4 w-4" />
              </div>
              <div className="mt-2 text-xl font-semibold tabular-nums">
                {fmtBytes(periodTraffic)}
              </div>
              <div className="mt-1.5 text-xs text-muted-foreground tabular-nums">
                累计 {fmtBytes(overview?.total_traffic ?? 0)}（↑{fmtBytes(sumUp)} / ↓{fmtBytes(sumDown)}）
              </div>
            </Card>

            <Card className="p-4">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>{ovRange === '7d' ? '近 7 天' : '近 30 天'}积分收入</span>
                <CreditCard className="h-4 w-4" />
              </div>
              <div className="mt-2 text-xl font-semibold tabular-nums">
                {overview?.period?.revenue ?? 0} 积分
              </div>
              <div className="mt-1.5 text-xs text-muted-foreground tabular-nums">
                {overview?.period?.orders ?? 0} 笔订单 · 在售商品 {overview?.packages_on ?? 0} 个
              </div>
            </Card>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <Card className="lg:col-span-7">
              <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0">
                <div>
                  <CardTitle>上下行流量趋势（{ovRange === '7d' ? '近 7 天' : '近 30 天'}）</CardTitle>
                  <CardDescription>按日统计上行与下行真实流量走势</CardDescription>
                </div>
                <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-sm bg-foreground/80" /> 下行 {fmtBytes(sumDown)}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-sm bg-foreground/35" /> 上行 {fmtBytes(sumUp)}
                  </span>
                </div>
              </CardHeader>
              <CardContent>
                {trafficSeries.length === 0 ? (
                  <EmptyState title="暂无流量趋势数据" description="产生节点流量采样后将自动绘制曲线。" />
                ) : (() => {
                  const maxVal = Math.max(1, ...trafficSeries.map((d) => (d.up || 0) + (d.down || 0)))
                  const peak = trafficSeries.reduce(
                    (best, d) => ((d.up || 0) + (d.down || 0) > (best.up || 0) + (best.down || 0) ? d : best),
                    trafficSeries[0],
                  )
                  const avgDay = periodTraffic / Math.max(1, trafficSeries.length)
                  return (
                    <div className="space-y-2.5">
                      <div className="flex h-40 items-end gap-1 rounded-md border border-border bg-muted/20 px-2 pb-2 pt-4">
                        {trafficSeries.map((d) => {
                          const total = (d.up || 0) + (d.down || 0)
                          const hPct = Math.max(total > 0 ? 4 : 0, Math.round((total / maxVal) * 100))
                          const upPct = total > 0 ? Math.round(((d.up || 0) / total) * 100) : 0
                          return (
                            <div
                              key={d.date}
                              title={`${d.date}\n下行: ${fmtBytes(d.down || 0)}\n上行: ${fmtBytes(d.up || 0)}`}
                              className="group relative flex h-full flex-1 flex-col justify-end"
                            >
                              <div
                                className="flex w-full flex-col overflow-hidden rounded-t-sm transition-opacity group-hover:opacity-80"
                                style={{ height: `${hPct}%` }}
                              >
                                <div className="w-full bg-foreground/35" style={{ height: `${upPct}%` }} />
                                <div className="w-full flex-1 bg-foreground/80" />
                              </div>
                            </div>
                          )
                        })}
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground tabular-nums">
                        <span>{trafficSeries[0]?.date}</span>
                        <span>日均 {fmtBytes(avgDay)} · 峰值 {peak?.date}（{fmtBytes((peak?.up || 0) + (peak?.down || 0))}）</span>
                        <span>{trafficSeries[trafficSeries.length - 1]?.date}</span>
                      </div>
                    </div>
                  )
                })()}
              </CardContent>
            </Card>

            <Card className="lg:col-span-5">
              <CardHeader>
                <CardTitle>套餐收入与用量概况</CardTitle>
                <CardDescription>按商品汇总历史订单、积分收入与累计流量</CardDescription>
              </CardHeader>
              <CardContent>
                {pkgStats.length > 0 ? (() => {
                  const maxRev = Math.max(1, ...pkgStats.map((p) => p.revenue || 0))
                  return (
                    <div className="space-y-3 text-xs">
                      {pkgStats.map((p) => {
                        const pct = Math.round(((p.revenue || 0) / maxRev) * 100)
                        return (
                          <div key={p.package_id} className="space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate font-medium">
                                {p.name}
                                {p.enabled === false && <Badge variant="default" className="ml-1.5">已下架</Badge>}
                              </span>
                              <span className="shrink-0 tabular-nums text-muted-foreground">
                                {p.orders ?? 0} 单 · <strong className="text-foreground">{p.revenue ?? 0}</strong> 积分 · {fmtBytes(p.traffic ?? 0)}
                              </span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                              <div className="h-full rounded-full bg-foreground/75" style={{ width: `${pct}%` }} />
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )
                })() : (
                  <EmptyState title="暂无套餐经营统计" description="产生订单后将自动汇总套餐占比与份均用量。" />
                )}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">高频运维直达</CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
              {[
                { label: '用户管理', to: '/admin/users' },
                { label: '服务器监控', to: '/admin/servers?tab=monitor' },
                { label: '入站与链路', to: '/admin/singbox' },
                { label: '证书中心', to: '/admin/certs' },
                { label: '配置向导', to: '/admin/setup' },
                { label: '系统设置', to: '/admin/settings' },
              ].map((item) => (
                <Button
                  key={item.to}
                  variant="outline"
                  size="sm"
                  className="justify-between"
                  onClick={() => navigate(item.to)}
                >
                  <span>{item.label}</span>
                  <ArrowRight className="h-3.5 w-3.5 opacity-60" />
                </Button>
              ))}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="analysis" className="space-y-4">
          <Card className="p-4">
            <div className="flex flex-wrap items-end gap-2.5">
              <div className="grid w-32 gap-1 text-xs">
                <span className="font-medium text-muted-foreground">时间范围</span>
                <Select value={period} onChange={(e) => setPeriod(e.target.value as any)}>
                  <option value="7d">近 7 天</option>
                  <option value="30d">近 30 天</option>
                  <option value="90d">近 90 天</option>
                  <option value="all">累计</option>
                  <option value="custom">自定义</option>
                </Select>
              </div>

              {period === 'custom' && (
                <>
                  <div className="grid w-36 gap-1 text-xs">
                    <span className="font-medium text-muted-foreground">开始日期</span>
                    <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
                  </div>
                  <div className="grid w-36 gap-1 text-xs">
                    <span className="font-medium text-muted-foreground">结束日期</span>
                    <Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
                  </div>
                </>
              )}

              <MultiSelectFilter label="用户" options={userOpts} selected={selectedUsers} onChange={setSelectedUsers} />
              <MultiSelectFilter label="机器" options={machineOpts} selected={selectedMachines} onChange={setSelectedMachines} />
              <MultiSelectFilter label="套餐" options={packageOpts} selected={selectedPackages} onChange={setSelectedPackages} />

              <div className="grid min-w-[140px] flex-1 gap-1 text-xs">
                <span className="font-medium text-muted-foreground">关键词</span>
                <Input value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="过滤名称…" />
              </div>

              <Button variant="outline" size="default" onClick={resetFilters}>
                <RotateCcw className="h-3.5 w-3.5" /> 重置
              </Button>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
              <div className="flex items-center gap-1 rounded-md border border-border bg-muted/60 p-0.5 text-xs">
                {(
                  [
                    ['users', '按用户'],
                    ['packages', '按套餐'],
                    ['machines', '按机器'],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setDimension(k)}
                    className={`rounded px-2.5 py-1 font-medium ${
                      dimension === k ? 'bg-card text-foreground shadow-xs' : 'text-muted-foreground'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <span className="text-[11px] text-muted-foreground">
                口径说明：用户扣量按业务口径计量，不叠加中转与落地机器逐跳消耗
              </span>
            </div>
          </Card>

          <Card className="overflow-x-auto">
            {usageLoading ? (
              <LoadingState text="正在汇总用量…" />
            ) : filteredUsage.length === 0 ? (
              <div className="p-4">
                <EmptyState title="当前筛选条件下暂无流量数据" description="可放宽时间范围或清除筛选条件重试。" />
              </div>
            ) : (
              <table className="w-full min-w-[600px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-border bg-muted/60 text-muted-foreground">
                    <th className="px-4 py-2.5 font-medium">对象</th>
                    <th className="px-4 py-2.5 font-medium text-right">上行</th>
                    <th className="px-4 py-2.5 font-medium text-right">下行</th>
                    <th className="px-4 py-2.5 font-medium text-right">总计</th>
                    {dimension === 'users' && (
                      <th className="px-4 py-2.5 font-medium text-right">业务扣量</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredUsage.map((row, i) => (
                    <tr key={(row.id ?? row.name) + '-' + i} className="hover:bg-muted/30">
                      <td className="px-4 py-2.5 font-medium">
                        {row.name}
                        {row.unallocated && (
                          <Badge variant="warn" className="ml-2">
                            未归因
                          </Badge>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{fmtBytes(row.up)}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{fmtBytes(row.down)}</td>
                      <td className="px-4 py-2.5 text-right font-semibold tabular-nums">
                        {fmtBytes(row.total)}
                      </td>
                      {dimension === 'users' && (
                        <td className="px-4 py-2.5 text-right tabular-nums">
                          {fmtBytes(row.billable_total ?? row.total)}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  )
}
