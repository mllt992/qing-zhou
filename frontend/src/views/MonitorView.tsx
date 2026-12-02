/**
 * [INPUT]: depends on react, @heroui/react, api client, auth/config stores, ClusterHealthStream, ServerProbeCard, ReuiBlocks
 * [OUTPUT]: exports MonitorView public and admin server probe monitoring dashboard
 * [POS]: root route ('/') view presenting live probe telemetry, ClusterHealthStream, and optional empty-DB demo preview
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Button, Switch } from '@heroui/react'
import { ArrowDown, ArrowUp, Clock, Cpu, HardDrive, MemoryStick, RefreshCw, Server as ServerIcon } from 'lucide-react'
import { apiGet, apiList, apiPost, apiPut } from '@/api/client'
import { PublicHeader } from '@/components/PublicHeader'
import { BentoMetricCard } from '@/components/ui/ReuiBlocks'
import { useCountUp } from '@/hooks/useCountUp'
import { useAuthStore } from '@/stores/auth'
import { useConfigStore } from '@/stores/config'
import { fmtBytes, pct } from '@/utils/format'
import { ClusterHealthStream, type HeatRange } from './monitor/AvailabilityViews'
import { getDemoMonitorSnapshot, type HeatmapData, type MonitorServer, type Spark } from './monitor/mockData'
import {
  ServerProbeCard,
  UpstreamBalanceCard,
  type UpstreamProvider,
  type UpstreamUsage,
  type UpstreamView,
} from './monitor/ServerProbeCard'

const UPSTREAM_DEFAULTS: UpstreamProvider[] = ['oci', 'cloudflare']

function localHomeVisibility(local?: { home_visibility?: string; public_visible?: boolean } | null) {
  if (local?.home_visibility === 'public' || local?.home_visibility === 'admin' || local?.home_visibility === 'hidden') {
    return local.home_visibility
  }
  return local?.public_visible ? 'public' : 'admin'
}

export function MonitorView() {
  const config = useConfigStore((s) => s.config)
  const user = useAuthStore((s) => s.user)
  const isAdmin = !!user?.is_admin

  const [servers, setServers] = useState<MonitorServer[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [demoMode, setDemoMode] = useState(false)
  const [clock, setClock] = useState('')

  const [heatRange, setHeatRange] = useState<HeatRange>('24h')
  const [heatData, setHeatData] = useState<HeatmapData | null>(null)

  const [upstreamOrder, setUpstreamOrder] = useState<UpstreamProvider[]>(UPSTREAM_DEFAULTS)
  const [upstreamBalanceVisible, setUpstreamBalanceVisible] = useState(false)
  const [upstreamViews, setUpstreamViews] = useState<Record<UpstreamProvider, UpstreamView>>({
    oci: { provider: 'oci', configured: false, limit: 10_000_000_000_000 },
    cloudflare: { provider: 'cloudflare', configured: false, limit: 100_000 },
  })
  const [upstreamUsages, setUpstreamUsages] = useState<Partial<Record<UpstreamProvider, UpstreamUsage>>>({})
  const [upstreamRefreshing, setUpstreamRefreshing] = useState(false)

  const demoSnapshot = useMemo(() => getDemoMonitorSnapshot(), [])
  const showingDemo = demoMode && servers.length === 0
  const activeServers = showingDemo ? demoSnapshot.servers : servers
  const activeHeat = showingDemo && (!heatData?.servers?.length) ? demoSnapshot.heatmap : heatData

  const fetchData = useCallback(async () => {
    setLoadError('')
    try {
      const [pub, spk, adminServers] = await Promise.all([
        apiGet<{ servers: MonitorServer[] }>('/api/monitor/public'),
        apiGet<{ servers: Spark[] }>('/api/monitor/public/sparklines?range=1h').catch(() => null),
        isAdmin ? apiList<any>('/api/admin/monitor/servers').catch(() => []) : Promise.resolve([] as any[]),
      ])
      const sparks: Record<string, Spark> = {}
      if (spk?.servers) {
        for (const s of spk.servers) sparks[s.name] = s
      }
      const list = Array.isArray(pub?.servers) ? [...pub.servers] : []
      if (isAdmin) {
        const local = adminServers.find((s) => s.local || s.id === 0 || s.name === '面板本机')
        if (local && localHomeVisibility(local) !== 'hidden') {
          const localServer: MonitorServer = {
            name: local.name || '面板本机',
            status: local.status === 'online' ? 'online' : 'offline',
            location: local.location || '',
            provider: local.provider || '',
            spec: local.spec || '',
            days_left: local.days_left ?? null,
            price: local.price,
            metrics: local.metrics
              ? {
                  cpu_percent: local.metrics.cpu_percent || 0,
                  mem_used: local.metrics.mem_used || 0,
                  mem_total: local.metrics.mem_total || 0,
                  swap_used: local.metrics.swap_used || 0,
                  swap_total: local.metrics.swap_total || 0,
                  disk_used: local.metrics.disk_used || 0,
                  disk_total: local.metrics.disk_total || 0,
                  net_up: local.metrics.net_tx || 0,
                  net_down: local.metrics.net_rx || 0,
                  load1: local.metrics.load1 || 0,
                  load5: local.metrics.load5 || 0,
                  load15: local.metrics.load15 || 0,
                  tcp_connections: local.metrics.tcp_connections || 0,
                  process_count: local.metrics.process_count || 0,
                  uptime: local.metrics.uptime || 0,
                  platform: local.metrics.platform || '',
                  arch: local.metrics.arch || '',
                }
              : null,
            last_seen: local.last_seen || 0,
          }
          const idx = list.findIndex((item) => item.name === localServer.name)
          if (idx >= 0) list[idx] = localServer
          else list.unshift(localServer)
        }
      }
      for (const s of list) s.spark = sparks[s.name] || null
      setServers(list)
      return list.length
    } catch (err: any) {
      setServers([])
      setLoadError(err?.message || '监控数据加载失败')
      return 0
    }
  }, [isAdmin])

  const loadHeatmap = useCallback(async (r: HeatRange) => {
    setHeatRange(r)
    try {
      const data = await apiGet<HeatmapData>(`/api/monitor/heatmap?range=${r}`)
      setHeatData(data)
    } catch {}
  }, [])

  const refreshUpstream = useCallback(async (provider: UpstreamProvider, view: UpstreamView) => {
    if (!view.configured) {
      setUpstreamUsages((prev) => {
        const next = { ...prev }
        delete next[provider]
        return next
      })
      return
    }
    try {
      const res = await apiPost<UpstreamUsage>(`/api/admin/upstreams/${provider}/refresh`, undefined, { timeoutMs: 30_000 })
      setUpstreamUsages((prev) => ({ ...prev, [provider]: res }))
    } catch (err: any) {
      setUpstreamUsages((prev) => ({
        ...prev,
        [provider]: {
          configured: true,
          success: false,
          used: 0,
          limit: view.limit,
          remaining: 0,
          unit: provider === 'oci' ? 'bytes' : 'requests',
          period: '',
          source: '',
          error: err?.message || '查询失败',
        },
      }))
    }
  }, [])

  const loadUpstreamBalances = useCallback(async () => {
    if (!isAdmin) return
    try {
      const [views, settings] = await Promise.all([
        apiGet<UpstreamView[]>('/api/admin/upstreams'),
        apiGet<Record<string, string>>('/api/admin/settings'),
      ])
      const nextViews: Record<UpstreamProvider, UpstreamView> = {
        oci: { provider: 'oci', configured: false, limit: 10_000_000_000_000 },
        cloudflare: { provider: 'cloudflare', configured: false, limit: 100_000 },
      }
      for (const p of UPSTREAM_DEFAULTS) {
        const found = views?.find((item) => item.provider === p)
        if (found) nextViews[p] = found
      }
      setUpstreamViews(nextViews)

      const rawOrder = String(settings?.admin_upstream_balance_order || '').split(',')
      const valid = rawOrder.filter((v): v is UpstreamProvider => v === 'oci' || v === 'cloudflare')
      setUpstreamOrder([...new Set([...valid, ...UPSTREAM_DEFAULTS])])

      const configured = Object.values(nextViews).some((v) => v.configured)
      const saved = settings?.admin_upstream_balance_visible
      const visible = saved === 'true' || (saved !== 'false' && configured)
      setUpstreamBalanceVisible(visible)
      if (visible) {
        await Promise.all(UPSTREAM_DEFAULTS.map((p) => refreshUpstream(p, nextViews[p])))
      }
    } catch {}
  }, [isAdmin, refreshUpstream])

  useEffect(() => {
    const tick = () => {
      const d = new Date()
      const pad = (n: number) => String(n).padStart(2, '0')
      setClock(`${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`)
    }
    tick()
    const clockTimer = setInterval(tick, 1000)
    return () => clearInterval(clockTimer)
  }, [])

  useEffect(() => {
    let mounted = true
    ;(async () => {
      setLoading(true)
      await fetchData()
      if (mounted) {
        setLoading(false)
      }
      void loadHeatmap('24h')
      if (isAdmin) void loadUpstreamBalances()
    })()
    const timer = setInterval(() => void fetchData(), 30_000)
    return () => {
      mounted = false
      clearInterval(timer)
    }
  }, [fetchData, loadHeatmap, isAdmin, loadUpstreamBalances])

  async function doRefresh() {
    if (refreshing) return
    setRefreshing(true)
    await fetchData()
    setTimeout(() => setRefreshing(false), 500)
  }

  async function handleReorderUpstream(source: UpstreamProvider, target: UpstreamProvider) {
    const prev = [...upstreamOrder]
    const next = [...prev]
    const from = next.indexOf(source)
    const to = next.indexOf(target)
    if (from < 0 || to < 0) return
    ;[next[from], next[to]] = [next[to], next[from]]
    setUpstreamOrder(next)
    try {
      await apiPut('/api/admin/settings', { admin_upstream_balance_order: next.join(',') })
    } catch {
      setUpstreamOrder(prev)
    }
  }

  const onlineCount = activeServers.filter((s) => s.status === 'online').length
  const offlineCount = activeServers.length - onlineCount
  const withMetrics = activeServers.filter((s) => s.metrics)
  const avgCpu = withMetrics.length
    ? withMetrics.reduce((sum, s) => sum + (s.metrics?.cpu_percent || 0), 0) / withMetrics.length
    : 0
  const avgMem = pct(
    withMetrics.reduce((sum, s) => sum + (s.metrics?.mem_used || 0), 0),
    withMetrics.reduce((sum, s) => sum + (s.metrics?.mem_total || 0), 0),
  )
  const avgDisk = pct(
    withMetrics.reduce((sum, s) => sum + (s.metrics?.disk_used || 0), 0),
    withMetrics.reduce((sum, s) => sum + (s.metrics?.disk_total || 0), 0),
  )
  const totalUp = activeServers.reduce((sum, s) => sum + (s.metrics?.net_up || 0), 0)
  const totalDown = activeServers.reduce((sum, s) => sum + (s.metrics?.net_down || 0), 0)

  const dTotal = useCountUp(activeServers.length, { round: true })
  const dCpu = useCountUp(avgCpu, { round: false })
  const dMem = useCountUp(avgMem, { round: false })
  const dDisk = useCountUp(avgDisk, { round: false })
  const dUp = useCountUp(totalUp, { round: false })
  const dDown = useCountUp(totalDown, { round: false })

  if (config.homepage_mode === 'custom' && config.homepage_url) {
    return (
      <div className="min-h-screen bg-transparent">
        <PublicHeader />
        <iframe
          src={config.homepage_url}
          title="自定义首页"
          className="h-[calc(100vh-64px)] w-full border-0"
          sandbox="allow-scripts allow-same-origin allow-popups"
        />
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-transparent text-foreground">
      <PublicHeader />

      <main className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-6 sm:px-6 lg:px-8">
        {/* Hero Bar */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">服务器监控</h1>
            <p className="mt-1 text-sm text-muted">实时掌握每台节点的运行状态与带宽吞吐</p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {servers.length === 0 ? (
              <div className="flex items-center gap-2 rounded-xl border border-border bg-surface px-3 py-1.5">
                <Switch isSelected={demoMode} onChange={setDemoMode} size="sm">
                  <Switch.Control>
                    <Switch.Thumb />
                  </Switch.Control>
                  <span className="text-xs font-medium text-foreground">演示数据预览</span>
                </Switch>
              </div>
            ) : null}

            <div className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface px-3 py-1.5 text-xs font-semibold text-foreground tabular-nums">
              <Clock className="h-3.5 w-3.5 text-muted" />
              {clock}
            </div>

            <span className="hidden items-center gap-1.5 text-xs text-muted sm:inline-flex">
              <span className={`h-2 w-2 rounded-full bg-accent ${refreshing ? 'animate-ping' : ''}`} />
              自动刷新 · 30s
            </span>

            <Button isIconOnly size="sm" variant="outline" aria-label="立即刷新" isPending={refreshing} onPress={doRefresh}>
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            </Button>
          </div>
        </div>

        {/* Demo Banner */}
        {showingDemo ? (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-warning/35 bg-warning/10 px-4 py-3 text-xs text-foreground"
          >
            <span>当前展示为本地演示数据，非实时服务器状态</span>
            <Button size="sm" variant="outline" onPress={() => setDemoMode(false)}>
              退出演示预览
            </Button>
          </div>
        ) : null}

        {/* Summary 6-Card Bento Grid */}
        <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <BentoMetricCard
            label="在线节点"
            icon={<ServerIcon className="h-3.5 w-3.5 text-accent" />}
            value={String(dTotal)}
            badge={showingDemo ? '演示数据' : undefined}
            badgeTone={showingDemo ? 'warning' : undefined}
            sub={
              <span>
                <span className="font-semibold text-success">{onlineCount} 在线</span>
                {offlineCount > 0 ? <span className="text-danger"> · {offlineCount} 离线</span> : null}
              </span>
            }
          />
          <BentoMetricCard
            label="平均 CPU"
            icon={<Cpu className="h-3.5 w-3.5 text-accent" />}
            value={withMetrics.length ? `${dCpu.toFixed(1)}%` : '—'}
            footer={
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-secondary">
                <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${Math.min(avgCpu, 100)}%` }} />
              </div>
            }
          />
          <BentoMetricCard
            label="平均内存"
            icon={<MemoryStick className="h-3.5 w-3.5 text-success" />}
            value={withMetrics.length ? `${dMem.toFixed(1)}%` : '—'}
            footer={
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-secondary">
                <div className="h-full rounded-full bg-success transition-all" style={{ width: `${Math.min(avgMem, 100)}%` }} />
              </div>
            }
          />
          <BentoMetricCard
            label="平均磁盘"
            icon={<HardDrive className="h-3.5 w-3.5 text-warning" />}
            value={withMetrics.length ? `${dDisk.toFixed(1)}%` : '—'}
            footer={
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-secondary">
                <div className="h-full rounded-full bg-warning transition-all" style={{ width: `${Math.min(avgDisk, 100)}%` }} />
              </div>
            }
          />
          <BentoMetricCard
            label="总上行"
            icon={<ArrowUp className="h-3.5 w-3.5 text-success" />}
            value={`${fmtBytes(dUp)}/s`}
            sub="实时出站带宽"
          />
          <BentoMetricCard
            label="总下行"
            icon={<ArrowDown className="h-3.5 w-3.5 text-accent" />}
            value={`${fmtBytes(dDown)}/s`}
            sub="实时入站带宽"
          />
        </section>

        {/* Cluster Health Stream */}
        <ClusterHealthStream
          heatData={activeHeat}
          heatRange={heatRange}
          isDemo={showingDemo}
          onRangeChange={(r) => void loadHeatmap(r)}
        />

        {/* Probe Cards Grid */}
        {!loading && !showingDemo && loadError && servers.length === 0 ? (
          <div role="alert" className="rounded-2xl border border-danger/35 bg-danger/5 px-6 py-12 text-center">
            <p className="text-sm font-medium text-foreground">监控数据加载失败</p>
            <p className="mt-1 text-xs text-muted">{loadError}</p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <Button size="sm" variant="primary" isPending={refreshing} onPress={() => void doRefresh()}>
                重新加载
              </Button>
              <Button size="sm" variant="secondary" onPress={() => setDemoMode(true)}>
                开启演示数据预览
              </Button>
            </div>
          </div>
        ) : !loading && activeServers.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border bg-surface/50 px-6 py-16 text-center">
            <p className="text-sm font-medium text-foreground">暂无节点</p>
            <p className="mt-1 text-xs text-muted">
              当前暂无已接入的监控节点，登录后可前往「服务器 / 监控管理」添加节点，或开启演示预览查看布局。
            </p>
            <Button size="sm" variant="secondary" className="mt-4" onPress={() => setDemoMode(true)}>
              开启演示数据预览
            </Button>
          </div>
        ) : (
          <section className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {activeServers.map((s) => (
              <ServerProbeCard key={s.name} server={s} />
            ))}
            {isAdmin && upstreamBalanceVisible ? (
              <UpstreamBalanceCard
                order={upstreamOrder}
                views={upstreamViews}
                usages={upstreamUsages}
                refreshing={upstreamRefreshing}
                onReorder={handleReorderUpstream}
                onRefresh={async () => {
                  setUpstreamRefreshing(true)
                  await Promise.all(UPSTREAM_DEFAULTS.map((p) => refreshUpstream(p, upstreamViews[p])))
                  setUpstreamRefreshing(false)
                }}
              />
            ) : null}
          </section>
        )}
      </main>
    </div>
  )
}
