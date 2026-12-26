import { chartDay, HeatTimeAxis, TimeChart } from '@/components/shared/ChartAxes'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, Bell, RefreshCw } from 'lucide-react'
import { apiGet, apiList } from '@/api'
import { useConfig } from '@/contexts/ConfigContext'
import { groupHealthCells, healthCellLabel, type HealthTimeline } from '@/utils/monitorTimeline'
import { fmtBytes, fmtDate } from '@/utils/format'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/EmptyState'

interface DashboardPlan {
  id: number
  name: string
  status: string
  periodic?: boolean
  used: number
  traffic_limit: number
  expiry_at: number
  line_end_at?: number
  next_reset_at?: number
}

interface DashboardData {
  username?: string
  points?: number
  status?: string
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
  const { config } = useConfig()
  const [dash, setDash] = useState<DashboardData | null>(null)
  const [notices, setNotices] = useState<Array<{ id: number; title: string }>>([])
  const [trend, setTrend] = useState<Array<{ date?: string; up?: number; down?: number }>>([])
  const [nodes, setNodes] = useState<any[]>([])
  const [health, setHealth] = useState<HealthTimeline['machines']>([])
  const [healthError, setHealthError] = useState('')
  const [sectionErrors, setSectionErrors] = useState({ trend: '', nodes: '' })
  const [range, setRange] = useState<'7d' | '30d'>('7d')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const request = useRef<AbortController | null>(null)

  const load = (r: '7d' | '30d' = range) => {
    request.current?.abort()
    const ctrl = new AbortController()
    request.current = ctrl
    const options = { signal: ctrl.signal }
    setLoading(true)
    setError('')
    setSectionErrors({ trend: '', nodes: '' })
    apiGet<DashboardData>('/api/user/dashboard', options).then(value => {
      if (!ctrl.signal.aborted) setDash(value)
    }).catch(e => {
      if (!ctrl.signal.aborted) setError(e?.message || '加载总览失败')
    }).finally(() => { if (!ctrl.signal.aborted) setLoading(false) })
    apiList<{ id: number; title: string }>('/api/user/announcements', options).then(value => {
      if (!ctrl.signal.aborted) setNotices(value)
    }).catch(() => {})
    apiList<any>(`/api/user/stats/traffic?range=${r}`, options).then(value => {
      if (!ctrl.signal.aborted) setTrend(value)
    }).catch(e => {
      if (!ctrl.signal.aborted) setSectionErrors(old => ({ ...old, trend: e?.message || '流量趋势加载失败' }))
    })
    apiList<any>('/api/user/nodes', options).then(value => {
      if (!ctrl.signal.aborted) setNodes(value)
    }).catch(e => {
      if (!ctrl.signal.aborted) setSectionErrors(old => ({ ...old, nodes: e?.message || '节点加载失败' }))
    })
  }

  useEffect(() => {
    setTrend([])
    load(range)
    return () => request.current?.abort()
  }, [range]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setHealth([])
    setHealthError('')
    if (!config.homepage_machine_health) return
    const abort = new AbortController()
    const to = Math.floor(Date.now() / 1000)
    apiGet<HealthTimeline>(`/api/user/health-timeline?from=${to - 86400}&to=${to}`, { signal: abort.signal })
      .then(value => { if (!abort.signal.aborted) setHealth(value?.machines ?? []) })
      .catch(e => { if (!abort.signal.aborted && e?.status !== 404) setHealthError(e?.message || '机器健康暂不可用') })
    return () => abort.abort()
  }, [config.homepage_machine_health])

  if (loading && !dash) return <LoadingState text="加载个人总览…" />
  if (error && !dash) return <ErrorState message={error} onRetry={() => load(range)} />

  const used = dash?.traffic?.used ?? 0
  const total = dash?.traffic?.total ?? 0
  const remaining = dash?.traffic?.remaining ?? Math.max(0, total - used)
  const usedPct = total > 0 ? Math.max(0, Math.min(100, (used / total) * 100)) : 0
  const plans = dash?.plans || []
  const activePlans = plans.filter(p => p.status === 'active')
  const pausedPlans = plans.filter(p => p.periodic && p.status === 'exhausted')
  const queuedCount = dash?.queued_count ?? plans.filter(p => p.status === 'queued').length
  const primaryPlan = activePlans[0]
  const nearestExpiry = Math.min(...activePlans.map(p => p.line_end_at || p.expiry_at).filter(t => t > 0))
  const expiresSoon = nearestExpiry < Infinity && nearestExpiry <= Date.now() / 1000 + 7 * 86400
  const maxDay = Math.max(0, ...trend.map(d=>(d.up || 0)+(d.down || 0)))
  const trendUp = trend.reduce((sum, d) => sum + (d.up || 0), 0)
  const trendDown = trend.reduce((sum, d) => sum + (d.down || 0), 0)

  return (
    <div className="stack">
      {error && <ErrorState message={error} onRetry={() => load(range)} />}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">账户总览</h1>
          <p className="text-xs text-muted-foreground">查看剩余流量、套餐周期、节点与网络健康</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => load(range)}>
          <RefreshCw className="h-3.5 w-3.5" /> 刷新
        </Button>
      </div>

      {dash?.status === 'banned' ? <p role="alert" className="rounded border border-border p-3 text-sm">账号已被封禁，请联系管理员。</p>
        : (!activePlans.length && pausedPlans.length > 0) || (total > 0 && used >= total) ? (
        <div role="status" className="flex flex-wrap items-center gap-2 rounded border border-border p-3 text-sm">
          <span>{pausedPlans.length > 0 && dash?.next_reset_at ? `本期流量已用完，${fmtDate(dash.next_reset_at)} 自动恢复。` : '流量已用完。'}</span>
          <Button size="sm" variant="outline" onClick={() => navigate('/shop')}>购买流量包</Button>
        </div>
      ) : (expiresSoon || (!activePlans.length && plans.length > 0 && !queuedCount)) ? (
        <div role="status" className="flex flex-wrap items-center gap-2 rounded border border-border p-3 text-sm">
          <span>{expiresSoon ? `最近一份套餐将于 ${fmtDate(nearestExpiry)} 到期。` : '套餐已全部到期或用尽。'}</span>
          <Button size="sm" variant="outline" onClick={() => navigate('/shop')}>去续费</Button>
        </div>
      ) : null}

      {notices.length > 0 && (
        <section aria-label="最新公告" className="space-y-1">
          {notices.slice(0, 3).map(notice => (
            <div key={notice.id} className="notice-strip flex items-center gap-2 rounded-lg px-3 py-2 text-xs">
              <Bell aria-hidden="true" size={14} className="shrink-0 text-muted-foreground" />
              <span className="min-w-0 truncate font-medium">{notice.title}</span>
              <Button className="ml-auto" size="sm" variant="ghost" aria-label={`查看公告：${notice.title}`}
                onClick={() => navigate(`/notices?announcement=${notice.id}`)}>
                查看详情 <ArrowRight aria-hidden="true" size={14} />
              </Button>
            </div>
          ))}
        </section>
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
            {total > 0 && <div className="track h-1.5 w-full overflow-hidden rounded-full bg-muted"
              role="progressbar" aria-label="本期流量已用比例" aria-valuemin={0} aria-valuemax={100}
              aria-valuenow={Math.round(usedPct * 100) / 100} aria-valuetext={`已用 ${fmtBytes(used)}，总额 ${fmtBytes(total)}`}>
              <i className="block h-full rounded-full bg-primary" style={{ width: `${usedPct}%` }} />
            </div>}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs opacity-85">
              <span className="tabular-nums">
                已用 {fmtBytes(used)}
                {dash?.next_reset_at ? ` · ${fmtDate(dash.next_reset_at)} 重置` : ''}
                {dash?.advanced ? ` · 已预支下期 ${fmtBytes(dash.advanced)}` : ''}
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
              {activePlans.length > 1 ? `${activePlans.length} 份套餐在用` : primaryPlan?.name || (pausedPlans.length ? '本期流量已用完' : '暂无在用套餐')}
            </h2>
            <p className="text-xs text-muted-foreground tabular-nums">
              最终到期：{dash?.final_expiry_at ? fmtDate(dash.final_expiry_at) : '—'}
            </p>
            {!!dash?.current_expiry_at && dash.current_expiry_at !== dash.final_expiry_at && <p className="text-xs text-muted-foreground">当前到期：{fmtDate(dash.current_expiry_at)}</p>}
            {queuedCount > 0 && <p className="text-xs text-muted-foreground">排队续期：{queuedCount} 份</p>}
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
          {sectionErrors.trend ? <ErrorState message={sectionErrors.trend} onRetry={() => load(range)} /> : trend.length === 0 ? (
            <EmptyState title="暂无流量记录" />
          ) : (
            <div className="space-y-2">
              <TimeChart label="用户每日上下行流量" xLabel="日期（按日）" yLabel="流量" unit="bytes" mode="stacked"
                series={[
                  {name:'下载',color:'var(--primary)',points:trend.map(d=>({x:chartDay(d.date),value:d.down ?? null,title:`${d.date} · 下载 ${fmtBytes(d.down)}`}))},
                  {name:'上传',color:'var(--status-ok)',points:trend.map(d=>({x:chartDay(d.date),value:d.up ?? null,title:`${d.date} · 上传 ${fmtBytes(d.up)}`}))},
                ]} />
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <span>上传 {fmtBytes(trendUp)}</span><span>下载 {fmtBytes(trendDown)}</span>
                <span>合计 {fmtBytes(trendUp + trendDown)}</span>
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
          {sectionErrors.nodes ? <ErrorState message={sectionErrors.nodes} onRetry={() => load(range)} /> : nodes.length === 0 ? (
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

      {config.homepage_machine_health && <div className="panel bg-card space-y-2.5">
        <strong className="text-sm">网络健康热力图 · 近 24 小时</strong>
        <p className="text-xs text-muted-foreground">显示探针采样与中断，不代表延迟或丢包。</p>
        {healthError ? <p role="alert" className="text-xs text-[var(--status-danger)]">{healthError}</p> : health.length === 0
          ? <p className="text-xs text-muted-foreground">暂无公开采样</p>
          : <div className="space-y-2"><HeatTimeAxis times={health.find(row=>row.cells?.length)?.cells?.map(cell=>cell.ts*1000) ?? []} />{health.map(machine => (
            <div key={machine.server_id} className="qzmon-timeline-row text-xs">
              <span className="truncate font-medium">{machine.name}</span>
              {machine.empty || !machine.cells?.length ? <span className="text-muted-foreground">暂无采样</span> :
                <div className="flex min-w-0 gap-0.5">{groupHealthCells(machine.cells, 24).map(cell => (
                  <span key={cell.ts} className={`h-3 min-w-0 flex-1 rounded-sm ${cell.state === 'online' ? 'bg-emerald-600/70' : cell.state === 'gap' ? 'bg-amber-500/70' : 'bg-muted'}`}
                    role="img" aria-label={healthCellLabel(cell)} title={new Date(cell.ts * 1000).toLocaleString() + ' · ' + healthCellLabel(cell)} />
                ))}</div>}
            </div>
          ))}</div>}
      </div>}
    </div>
  )
}
