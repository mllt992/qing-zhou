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
import { formatBytes } from '@/utils/format'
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
  expiring_users?: number
  churned_users?: number
  online_servers?: number
  total_servers?: number
  unread_alerts?: number
  points_in?: number
  points_out?: number
  traffic_total?: number
  traffic_up?: number
  traffic_down?: number
  package_revenue?: Array<{ name: string; points: number; count: number; traffic?: number }>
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
  const [overview, setOverview] = useState<OverviewStats | null>(null)
  const [audienceCounts, setAudienceCounts] = useState<any>(null)
  const [alerts, setAlerts] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  // 分析筛选状态（切换维度不丢筛选）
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

  const loadOverview = async () => {
    setLoading(true)
    setError('')
    try {
      const [ov, aud, al, us, srvs, pkgs] = await Promise.allSettled([
        apiGet<OverviewStats>('/api/admin/stats/overview'),
        apiGet<any>('/api/admin/stats/audience/counts'),
        apiList<any>('/api/admin/monitor/alerts'),
        apiList<any>('/api/admin/users'),
        apiList<any>('/api/admin/servers'),
        apiList<any>('/api/admin/packages'),
      ])
      if (ov.status === 'fulfilled') setOverview(ov.value || {})
      else throw ov.reason
      if (aud.status === 'fulfilled') setAudienceCounts(aud.value)
      if (al.status === 'fulfilled') setAlerts(al.value.filter((a: any) => !a.read))
      if (us.status === 'fulfilled') {
        setUserOpts(us.value.map((u: any) => ({ value: String(u.id), label: u.username })))
      }
      if (srvs.status === 'fulfilled') {
        setMachineOpts(srvs.value.map((s: any) => ({ value: String(s.id), label: s.name })))
      }
      if (pkgs.status === 'fulfilled') {
        setPackageOpts(pkgs.value.map((p: any) => ({ value: String(p.id), label: p.name })))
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
        params.set('days', period.replace('d', ''))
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
        : res?.items || res?.users || res?.packages || res?.machines || res?.sources || []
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
    loadOverview()
  }, [])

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
  if (error && !overview) return <ErrorState message={error} onRetry={loadOverview} />

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-xs text-muted-foreground">经营与运维</div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">运营工作台</h1>
          <p className="text-xs text-muted-foreground">先看异常告警与续费风险，再按维度分析流量与经营情况</p>
        </div>
        <Button variant="outline" size="sm" onClick={loadOverview}>
          <RefreshCw className="h-3.5 w-3.5" /> 刷新
        </Button>
      </div>

      <Tabs value={tab} onValueChange={(v) => setTab(v as any)}>
        <TabsList>
          <TabsTrigger value="overview">总览</TabsTrigger>
          <TabsTrigger value="analysis">用量分析</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="space-y-4">
          {/* 异常告警直达条 */}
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

          {/* 核心 KPI */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Card className="p-4">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>注册用户 / 有效用户</span>
                <Users className="h-4 w-4" />
              </div>
              <div className="mt-2 text-xl font-semibold tabular-nums">
                {overview?.total_users ?? 0}{' '}
                <span className="text-xs font-normal text-muted-foreground">
                  / {overview?.active_users ?? audienceCounts?.active ?? 0} 有效
                </span>
              </div>
              <div className="mt-1.5 flex items-center gap-2 text-xs">
                <Badge variant="warn">
                  待续费 {overview?.expiring_users ?? audienceCounts?.pending_renew ?? 0}
                </Badge>
                <Badge variant="default">
                  流失 {overview?.churned_users ?? audienceCounts?.churned ?? 0}
                </Badge>
              </div>
            </Card>

            <Card className="p-4">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>服务器在线状态</span>
                <Server className="h-4 w-4" />
              </div>
              <div className="mt-2 text-xl font-semibold tabular-nums">
                {overview?.online_servers ?? 0} / {overview?.total_servers ?? 0}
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
                <span>累计业务流量</span>
                <Activity className="h-4 w-4" />
              </div>
              <div className="mt-2 text-xl font-semibold tabular-nums">
                {formatBytes(overview?.traffic_total ?? 0)}
              </div>
              <div className="mt-1.5 text-xs text-muted-foreground tabular-nums">
                上行 {formatBytes(overview?.traffic_up ?? 0)} · 下行{' '}
                {formatBytes(overview?.traffic_down ?? 0)}
              </div>
            </Card>

            <Card className="p-4">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>积分收入 / 支出</span>
                <CreditCard className="h-4 w-4" />
              </div>
              <div className="mt-2 text-xl font-semibold tabular-nums">
                +{overview?.points_in ?? 0} / -{overview?.points_out ?? 0}
              </div>
              <div className="mt-1.5">
                <button
                  type="button"
                  onClick={() => navigate('/admin/orders')}
                  className="text-xs text-primary hover:underline"
                >
                  查看订单明细
                </button>
              </div>
            </Card>
          </div>

          {/* 套餐经营与快捷入口 */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <Card className="lg:col-span-7">
              <CardHeader>
                <CardTitle>套餐收入与用量概况</CardTitle>
                <CardDescription>按商品汇总开通份数、积分收入与累计流量</CardDescription>
              </CardHeader>
              <CardContent>
                {overview?.package_revenue && overview.package_revenue.length > 0 ? (
                  <div className="divide-y divide-border text-xs">
                    {overview.package_revenue.map((p) => (
                      <div key={p.name} className="flex items-center justify-between gap-3 py-2.5">
                        <span className="font-medium">{p.name}</span>
                        <div className="flex items-center gap-4 text-muted-foreground tabular-nums">
                          <span>{p.count} 份</span>
                          <span>{p.points} 积分</span>
                          {p.traffic !== undefined && <span>{formatBytes(p.traffic)}</span>}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <EmptyState title="暂无套餐经营统计" description="产生订单后将自动汇总套餐占比与份均用量。" />
                )}
              </CardContent>
            </Card>

            <Card className="lg:col-span-5">
              <CardHeader>
                <CardTitle>高频运维直达</CardTitle>
                <CardDescription>快速定位用户、服务器、入站或部署向导</CardDescription>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-2">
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
          </div>
        </TabsContent>

        <TabsContent value="analysis" className="space-y-4">
          {/* V8.8.1 §4 独立筛选条：时间范围 + 自定义起止紧随同排 + 用户/机器/套餐多选 + 关键词 */}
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
                    <Input
                      type="date"
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                    />
                  </div>
                  <div className="grid w-36 gap-1 text-xs">
                    <span className="font-medium text-muted-foreground">结束日期</span>
                    <Input
                      type="date"
                      value={endDate}
                      onChange={(e) => setEndDate(e.target.value)}
                    />
                  </div>
                </>
              )}

              <MultiSelectFilter
                label="用户"
                options={userOpts}
                selected={selectedUsers}
                onChange={setSelectedUsers}
              />
              <MultiSelectFilter
                label="机器"
                options={machineOpts}
                selected={selectedMachines}
                onChange={setSelectedMachines}
              />
              <MultiSelectFilter
                label="套餐"
                options={packageOpts}
                selected={selectedPackages}
                onChange={setSelectedPackages}
              />

              <div className="grid min-w-[140px] flex-1 gap-1 text-xs">
                <span className="font-medium text-muted-foreground">关键词</span>
                <Input
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                  placeholder="过滤名称…"
                />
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
                      <td className="px-4 py-2.5 text-right tabular-nums">{formatBytes(row.up)}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{formatBytes(row.down)}</td>
                      <td className="px-4 py-2.5 text-right font-semibold tabular-nums">
                        {formatBytes(row.total)}
                      </td>
                      {dimension === 'users' && (
                        <td className="px-4 py-2.5 text-right tabular-nums">
                          {formatBytes(row.billable_total ?? row.total)}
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
