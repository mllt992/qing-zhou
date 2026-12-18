import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Activity,
  ArrowRight,
  CalendarClock,
  CreditCard,
  Globe,
  HardDrive,
  RefreshCw,
} from 'lucide-react'
import { apiGet } from '@/api'
import { formatBytes, formatDate } from '@/utils/format'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/EmptyState'

interface DashboardData {
  points?: number
  traffic?: { used?: number; total?: number; remaining?: number }
  next_reset_at?: number
  advanced?: number
  plans?: Array<{
    id: number
    name: string
    status: string
    used: number
    traffic_limit: number
    expiry_at: number
    line_end_at?: number
    next_reset_at?: number
  }>
  top_nodes?: Array<{ name: string; region?: string; used?: number; online?: boolean }>
}

interface TrafficPoint {
  date?: string
  day?: string
  up?: number
  down?: number
  total?: number
}

export function UserDashboard() {
  const navigate = useNavigate()
  const [data, setData] = useState<DashboardData | null>(null)
  const [trend, setTrend] = useState<TrafficPoint[]>([])
  const [health, setHealth] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [days, setDays] = useState<7 | 30>(7)

  const load = async (rangeDays: 7 | 30 = days) => {
    setLoading(true)
    setError('')
    try {
      const [dash, stats, tl] = await Promise.allSettled([
        apiGet<DashboardData>('/api/user/dashboard'),
        apiGet<{ points?: TrafficPoint[]; days?: TrafficPoint[] } | TrafficPoint[]>(
          `/api/user/stats/traffic?range=${rangeDays}d`,
        ),
        apiGet<{ servers?: any[] } | any[]>('/api/user/health-timeline'),
      ])
      if (dash.status === 'fulfilled') setData(dash.value || {})
      else throw dash.reason

      if (stats.status === 'fulfilled' && stats.value) {
        const list = Array.isArray(stats.value)
          ? stats.value
          : stats.value.points || stats.value.days || []
        setTrend(list)
      }
      if (tl.status === 'fulfilled' && tl.value) {
        setHealth(Array.isArray(tl.value) ? tl.value : tl.value.servers || [])
      }
    } catch (e: any) {
      setError(e?.message || '加载账户概览失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load(days)
  }, [days]) // eslint-disable-line react-hooks/exhaustive-deps

  if (loading && !data) return <LoadingState text="正在加载账户概览…" />
  if (error && !data) return <ErrorState message={error} onRetry={() => load(days)} />

  const used = data?.traffic?.used ?? 0
  const limit = data?.traffic?.total ?? 0
  const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0
  const activePlans = (data?.plans || []).filter((p) => p.status === 'active' || p.status === 'queued')
  const primaryPlan = activePlans[0] || data?.plans?.[0]
  const finalExpiry = activePlans.reduce(
    (max, p) => Math.max(max, p.line_end_at || p.expiry_at || 0),
    0,
  )
  const maxTrend = Math.max(1, ...trend.map((p) => p.total ?? (p.up || 0) + (p.down || 0)))

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">账户概览</h1>
          <p className="text-xs text-muted-foreground">查看套餐有效期、流量趋势与节点健康状态</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => load(days)}>
            <RefreshCw className="h-3.5 w-3.5" /> 刷新
          </Button>
          <Button size="sm" onClick={() => navigate('/sub')}>
            获取订阅 <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* KPI 卡片 */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Card className="p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>已用流量</span>
            <HardDrive className="h-4 w-4" />
          </div>
          <div className="mt-2 text-lg font-semibold tabular-nums">
            {formatBytes(used)}
            {limit > 0 && (
              <span className="ml-1 text-xs font-normal text-muted-foreground">
                / {formatBytes(limit)}
              </span>
            )}
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-primary transition-all"
              style={{ width: `${pct}%` }}
            />
          </div>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>当前套餐</span>
            <Globe className="h-4 w-4" />
          </div>
          <div className="mt-2 truncate text-lg font-semibold">
            {primaryPlan?.name || '暂无有效套餐'}
          </div>
          <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
            {finalExpiry > 0 ? (
              <span>最终到期：{formatDate(finalExpiry)}</span>
            ) : (
              <button
                type="button"
                onClick={() => navigate('/shop')}
                className="text-primary hover:underline"
              >
                前往积分商城开通
              </button>
            )}
          </div>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>下次流量重置</span>
            <CalendarClock className="h-4 w-4" />
          </div>
          <div className="mt-2 text-lg font-semibold tabular-nums">
            {data?.next_reset_at ? formatDate(data.next_reset_at) : '—'}
          </div>
          <div className="mt-1 text-xs text-muted-foreground">
            最终到期与周期重置分开计算
          </div>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>可用积分</span>
            <CreditCard className="h-4 w-4" />
          </div>
          <div className="mt-2 text-lg font-semibold tabular-nums">{data?.points ?? 0}</div>
          <div className="mt-1 flex items-center gap-3 text-xs">
            <button
              type="button"
              onClick={() => navigate('/shop')}
              className="text-primary hover:underline"
            >
              购买套餐
            </button>
            <button
              type="button"
              onClick={() => navigate('/points')}
              className="text-muted-foreground hover:text-foreground"
            >
              兑换积分码
            </button>
          </div>
        </Card>
      </div>

      {/* 流量趋势 + 常用节点 */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Card className="lg:col-span-8">
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <div>
              <CardTitle>流量趋势</CardTitle>
              <CardDescription>按日统计的个人上下行用量</CardDescription>
            </div>
            <div className="flex items-center gap-1 rounded-md border border-border bg-muted/60 p-0.5">
              {([7, 30] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDays(d)}
                  className={`rounded px-2 py-1 text-xs font-medium ${
                    days === d ? 'bg-card text-foreground shadow-xs' : 'text-muted-foreground'
                  }`}
                >
                  近 {d} 天
                </button>
              ))}
            </div>
          </CardHeader>
          <CardContent>
            {trend.length === 0 ? (
              <EmptyState title="暂无流量记录" description="产生流量后将在此显示每日趋势。" />
            ) : (
              <div className="space-y-2">
                <div className="flex h-36 items-end gap-1 pt-2">
                  {trend.map((pt, i) => {
                    const val = pt.total ?? (pt.up || 0) + (pt.down || 0)
                    const h = Math.max(4, Math.round((val / maxTrend) * 100))
                    return (
                      <div
                        key={pt.date || pt.day || i}
                        className="group relative flex h-full flex-1 flex-col items-center justify-end"
                        title={`${pt.date || pt.day || ''}：${formatBytes(val)}`}
                      >
                        <div
                          className="w-full max-w-[24px] rounded-t bg-primary/75 transition-opacity group-hover:opacity-100"
                          style={{ height: `${h}%` }}
                        />
                      </div>
                    )
                  })}
                </div>
                <div className="flex justify-between text-[11px] text-muted-foreground tabular-nums">
                  <span>{trend[0]?.date || trend[0]?.day || ''}</span>
                  <span>峰值 {formatBytes(maxTrend)}</span>
                  <span>{trend[trend.length - 1]?.date || trend[trend.length - 1]?.day || ''}</span>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-4">
          <CardHeader>
            <CardTitle>常用节点</CardTitle>
            <CardDescription>最近活跃或推荐节点</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {data?.top_nodes && data.top_nodes.length > 0 ? (
              data.top_nodes.slice(0, 6).map((n, idx) => (
                <div
                  key={n.name + idx}
                  className="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium">{n.name}</div>
                    {n.region && <div className="text-[11px] text-muted-foreground">{n.region}</div>}
                  </div>
                  <Badge variant={n.online === false ? 'danger' : 'ok'}>
                    {n.online === false ? '离线' : '可用'}
                  </Badge>
                </div>
              ))
            ) : (
              <EmptyState
                title="前往订阅页查看全部节点"
                action={
                  <Button size="sm" variant="outline" onClick={() => navigate('/sub')}>
                    订阅与节点
                  </Button>
                }
              />
            )}
          </CardContent>
        </Card>
      </div>

      {/* 网络健康热力图 */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Activity className="h-4 w-4" /> 网络健康热力图
          </CardTitle>
          <CardDescription>各节点近期探针采样与连通状态</CardDescription>
        </CardHeader>
        <CardContent>
          {health.length === 0 ? (
            <EmptyState title="暂无网络健康采样" description="当前未开启公开探针或尚无历史采样数据。" />
          ) : (
            <div className="space-y-2.5">
              {health.slice(0, 8).map((srv: any, idx: number) => (
                <div
                  key={srv.id ?? idx}
                  className="grid grid-cols-[110px_1fr] items-center gap-3 text-xs sm:grid-cols-[150px_1fr]"
                >
                  <span className="truncate font-medium">{srv.name || `节点 #${srv.id}`}</span>
                  <div className="grid grid-cols-24 gap-0.5">
                    {(srv.slots || srv.points || Array.from({ length: 24 })).slice(-24).map((slot: any, sIdx: number) => {
                      const status = typeof slot === 'object' ? slot?.status : 'none'
                      const cls =
                        status === 'ok' || status === 'online'
                          ? 'bg-emerald-600/70'
                          : status === 'warn' || status === 'degraded'
                            ? 'bg-amber-500/70'
                            : status === 'down' || status === 'offline'
                              ? 'bg-rose-500/70'
                              : 'bg-muted'
                      return <span key={sIdx} className={`h-4 rounded-[2px] ${cls}`} />
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
