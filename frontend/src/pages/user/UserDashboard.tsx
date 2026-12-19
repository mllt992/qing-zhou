import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, Bell, RefreshCw } from 'lucide-react'
import { apiGet, apiList } from '@/api'
import { fmtBytes, fmtDate } from '@/utils/format'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/EmptyState'

interface DashboardPlan {
  id: number
  name: string
  status: string
  used: number
  traffic_limit: number
  expiry_at: number
  line_end_at?: number
  next_reset_at?: number
}

interface DashboardData {
  username?: string
  points?: number
  traffic?: { used?: number; total?: number; remaining?: number }
  plans?: DashboardPlan[]
  final_expiry_at?: number
  current_expiry_at?: number
  queued_count?: number
  next_reset_at?: number
  advanced?: number
}

export function UserDashboard() {
  const navigate = useNavigate()
  const [dash, setDash] = useState<DashboardData | null>(null)
  const [notices, setNotices] = useState<any[]>([])
  const [trend, setTrend] = useState<Array<{ date?: string; up?: number; down?: number }>>([])
  const [nodes, setNodes] = useState<any[]>([])
  const [health, setHealth] = useState<any[]>([])
  const [range, setRange] = useState<'7d' | '30d'>('7d')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = async (r: '7d' | '30d' = range) => {
    setLoading(true)
    setError('')
    try {
      const [dRes, nRes, tRes, ndRes, hRes] = await Promise.allSettled([
        apiGet<DashboardData>('/api/user/dashboard'),
        apiList<any>('/api/user/announcements'),
        apiList<any>(`/api/user/stats/traffic?range=${r}`),
        apiList<any>('/api/user/nodes'),
        apiGet<any>('/api/user/health-timeline'),
      ])
      if (dRes.status === 'fulfilled') setDash(dRes.value || {})
      else throw dRes.reason
      if (nRes.status === 'fulfilled') setNotices(nRes.value)
      if (tRes.status === 'fulfilled') setTrend(tRes.value)
      if (ndRes.status === 'fulfilled') setNodes(ndRes.value)
      if (hRes.status === 'fulfilled' && hRes.value) {
        setHealth(Array.isArray(hRes.value) ? hRes.value : hRes.value.servers || [])
      }
    } catch (e: any) {
      setError(e?.message || '加载总览失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load(range)
  }, [range]) // eslint-disable-line react-hooks/exhaustive-deps

  if (loading && !dash) return <LoadingState text="加载个人总览…" />
  if (error && !dash) return <ErrorState message={error} onRetry={() => load(range)} />

  const used = dash?.traffic?.used ?? 0
  const total = dash?.traffic?.total ?? 0
  const remaining = dash?.traffic?.remaining ?? Math.max(0, total - used)
  const usedPct = total > 0 ? Math.min(100, Math.round((used / total) * 100)) : 0
  const plans = dash?.plans || []
  const livePlans = plans.filter((p) => p.status === 'active' || p.status === 'queued')
  const primaryPlan = livePlans[0]
  const maxDay = Math.max(1, ...trend.map((d) => (d.up || 0) + (d.down || 0)))

  return (
    <div className="stack">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">总览</h1>
          <p className="text-xs text-muted-foreground">查看剩余流量、套餐周期、节点与网络健康</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => load(range)}>
          <RefreshCw className="h-3.5 w-3.5" /> 刷新
        </Button>
      </div>

      {/* 最新公告条 */}
      {notices.length > 0 && (
        <div className="notice-strip flex items-center gap-2 rounded-lg px-3 py-2 text-xs">
          <Bell size={14} className="shrink-0 text-muted-foreground" />
          <span className="truncate font-medium">{notices[0].title}</span>
          <Button
            className="ml-auto"
            size="sm"
            variant="ghost"
            onClick={() => navigate('/notices')}
          >
            查看详情 <ArrowRight size={14} />
          </Button>
        </div>
      )}

      {/* 原型 .home-kpis：左侧 hero 波形卡 + 套餐卡 + 积分卡 */}
      <div className="home-kpis">
        <div className="panel hero flex flex-col justify-between">
          <svg className="wave" viewBox="0 0 550 130" aria-hidden="true">
            {Array.from({ length: 10 }, (_, t) => (
              <path
                key={t}
                d={`M-30 ${t * 8 + 18}C150 ${t * 9 + 151} 260 ${t * 6 - 92} 600 ${t * 7 + 18}`}
                stroke="currentColor"
                strokeOpacity={0.1 + t * 0.022}
                fill="none"
              />
            ))}
          </svg>
          <div className="relative space-y-2">
            <div className="flex items-center justify-between gap-2">
              <strong className="text-sm">本期剩余流量</strong>
              <span className="text-xs opacity-80 tabular-nums">
                {total > 0 ? `本期 ${fmtBytes(total)}` : '未计量'}
              </span>
            </div>
            <p className="metric-value tabular-nums">{fmtBytes(remaining)}</p>
            <div className="track h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <i className="block h-full rounded-full bg-primary" style={{ width: `${100 - usedPct}%` }} />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs opacity-85">
              <span className="tabular-nums">
                已用 {fmtBytes(used)}
                {dash?.next_reset_at ? ` · ${fmtDate(dash.next_reset_at)} 重置` : ''}
              </span>
              <Button size="sm" variant="secondary" onClick={() => navigate('/sub')}>
                订阅管理
              </Button>
            </div>
          </div>
        </div>

        <div className="panel flex flex-col justify-between bg-card">
          <div className="space-y-1.5">
            <span className="text-xs text-muted-foreground">当前套餐</span>
            <h2 className="text-base font-semibold leading-snug">
              {primaryPlan?.name || '暂无有效套餐'}
            </h2>
            <p className="text-xs text-muted-foreground tabular-nums">
              最终到期：{dash?.final_expiry_at ? fmtDate(dash.final_expiry_at) : '—'}
            </p>
            {dash?.next_reset_at ? (
              <p className="text-xs text-muted-foreground tabular-nums">
                下次重置：{fmtDate(dash.next_reset_at)}
              </p>
            ) : null}
          </div>
          <div className="mt-3">
            <Button size="sm" variant="outline" onClick={() => navigate('/sub')}>
              查看套餐
            </Button>
          </div>
        </div>

        <div className="panel flex flex-col justify-between bg-card">
          <div className="space-y-1">
            <span className="text-xs text-muted-foreground">可用积分</span>
            <p className="metric-value tabular-nums">{dash?.points ?? 0}</p>
            <p className="text-xs text-muted-foreground">可用于开通或续费套餐</p>
          </div>
          <div className="mt-3 flex gap-2">
            <Button size="sm" variant="outline" onClick={() => navigate('/shop')}>
              积分商城
            </Button>
          </div>
        </div>
      </div>

      {/* 原型 .home-work：左侧趋势 + 右侧常用节点 */}
      <div className="home-work">
        <div className="panel bg-card space-y-3">
          <div className="flex items-center justify-between gap-2">
            <strong className="text-sm">流量趋势</strong>
            <div className="flex items-center gap-1 rounded bg-muted p-0.5 text-xs">
              {(['7d', '30d'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRange(r)}
                  className={`rounded px-2 py-0.5 ${range === r ? 'bg-card font-medium' : 'text-muted-foreground'}`}
                >
                  {r === '7d' ? '近 7 天' : '近 30 天'}
                </button>
              ))}
            </div>
          </div>
          {trend.length === 0 ? (
            <EmptyState title="暂无流量记录" />
          ) : (
            <div className="space-y-2">
              <div className="flex h-32 items-end gap-1 pt-2">
                {trend.map((d, idx) => {
                  const val = (d.up || 0) + (d.down || 0)
                  const h = Math.max(4, Math.round((val / maxDay) * 100))
                  return (
                    <div
                      key={d.date || idx}
                      className="flex h-full flex-1 items-end justify-center"
                      title={`${d.date || ''}：${fmtBytes(val)}`}
                    >
                      <div
                        className="w-full max-w-[20px] rounded-t bg-primary/75"
                        style={{ height: `${h}%` }}
                      />
                    </div>
                  )
                })}
              </div>
              <div className="flex justify-between text-[11px] text-muted-foreground tabular-nums">
                <span>{trend[0]?.date || ''}</span>
                <span>峰值 {fmtBytes(maxDay)}</span>
                <span>{trend[trend.length - 1]?.date || ''}</span>
              </div>
            </div>
          )}
        </div>

        <div className="panel bg-card space-y-2">
          <div className="flex items-center justify-between">
            <strong className="text-sm">常用节点</strong>
            <Button size="sm" variant="ghost" onClick={() => navigate('/sub')}>
              全部节点 <ArrowRight size={14} />
            </Button>
          </div>
          {nodes.length === 0 ? (
            <EmptyState title="暂无节点" />
          ) : (
            <div className="node-mini">
              {nodes.slice(0, 6).map((n: any) => (
                <div key={n.key || n.name} className="mini-node text-xs">
                  <div className="min-w-0">
                    <strong className="block truncate">{n.name}</strong>
                    <p className="truncate text-muted-foreground">{n.protocol || n.server}</p>
                  </div>
                  <span className="text-muted-foreground tabular-nums">
                    {n.latency ? `${n.latency} ms` : '—'}
                  </span>
                  <Badge variant={n.disabled ? 'default' : 'ok'}>
                    {n.disabled ? '停用' : '启用'}
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 网络健康热力图 */}
      <div className="panel bg-card space-y-2.5">
        <strong className="text-sm">网络健康热力图</strong>
        {health.length === 0 ? (
          <p className="text-xs text-muted-foreground">暂无采样数据</p>
        ) : (
          <div className="space-y-1.5">
            {health.slice(0, 6).map((srv: any, i: number) => (
              <div key={srv.id ?? i} className="heat text-xs">
                <span className="truncate font-medium">{srv.name}</span>
                {(srv.slots || srv.points || Array.from({ length: 14 })).slice(-14).map((sl: any, j: number) => {
                  const status = typeof sl === 'object' ? sl?.status : 'none'
                  const cls =
                    status === 'ok' || status === 'online'
                      ? 'bg-emerald-600/70'
                      : status === 'warn'
                        ? 'bg-amber-500/70'
                        : 'bg-muted'
                  return <button key={j} type="button" className={cls} aria-label={`${srv.name} 时段 ${j + 1}`} />
                })}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
