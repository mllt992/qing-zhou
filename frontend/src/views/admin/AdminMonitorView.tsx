/**
 * [INPUT]: depends on react, react-router-dom, @heroui/react Button/Input/SearchField/Spinner/Switch, MachineHealthStrip, ClusterHealthStream, AssetEditModal, ReuiBlocks, EChartBox, apiGet/apiList/apiPost/apiPut
 * [OUTPUT]: exports AdminMonitorView infrastructure monitoring overview, unread alert triaging, probe deployment, and per-node mini sparkcharts
 * [POS]: admin route /admin/monitor
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, Input, SearchField, Spinner, Switch } from '@heroui/react'
import type { EChartsOption } from 'echarts'
import { Activity, AlertTriangle, Copy, Cpu, Edit3, HardDrive, RefreshCw, Server } from 'lucide-react'
import { apiGet, apiList, apiPost, apiPut } from '@/api/client'
import { MachineHealthStrip } from '@/components/admin/MachineHealthStrip'
import { BentoMetricCard, SectionCard, StatusPill } from '@/components/ui/ReuiBlocks'
import { appToast } from '@/components/ui/ToastProvider'
import { EChartBox } from '@/hooks/useECharts'
import { useThemeStore } from '@/stores/theme'
import { copyText } from '@/utils/clipboard'
import { fmtBytes, fmtDateTime, fmtUptime, pct } from '@/utils/format'
import { ClusterHealthStream, type HeatRange } from '@/views/monitor/AvailabilityViews'
import type { HeatmapData } from '@/views/monitor/mockData'
import { AssetEditModal } from './monitor/AssetEditModal'

const ALERT_META: Record<string, { label: string; kind: 'offline' | 'warning'; rank: number }> = {
  offline: { label: '离线', kind: 'offline', rank: 0 },
  restart_loop: { label: '反复重启', kind: 'offline', rank: 1 },
  expired: { label: '已过期', kind: 'offline', rank: 2 },
  disk_full: { label: '磁盘将满', kind: 'warning', rank: 3 },
  traffic_threshold: { label: '流量阈值', kind: 'warning', rank: 3 },
  high_mem: { label: '内存偏高', kind: 'warning', rank: 4 },
  high_cpu: { label: 'CPU 偏高', kind: 'warning', rank: 5 },
  expiring: { label: '即将到期', kind: 'warning', rank: 6 },
}

const MINI_RANGES = ['1h', '6h', '24h', '7d', '30d'] as const

export function AdminMonitorView() {
  const navigate = useNavigate()
  const colorMode = useThemeStore((s) => s.colorMode)
  const isDark = colorMode === 'dark'

  const [loading, setLoading] = useState(true)
  const [dash, setDash] = useState<any>({})
  const [servers, setServers] = useState<any[]>([])
  const [unreadAlerts, setUnreadAlerts] = useState<any[]>([])
  const [alertsExpanded, setAlertsExpanded] = useState(false)

  const [heatRange, setHeatRange] = useState<HeatRange>('24h')
  const [heatData, setHeatData] = useState<HeatmapData | null>(null)

  const [q, setQ] = useState('')
  const [fStatus, setFStatus] = useState('')
  const [fLoc, setFLoc] = useState('')
  const [fProv, setFProv] = useState('')
  const [visSaving, setVisSaving] = useState<number | null>(null)

  const [miniRange, setMiniRange] = useState<Record<number, string>>({})
  const [miniData, setMiniData] = useState<Record<number, any[]>>({})

  const [assetServer, setAssetServer] = useState<any | null>(null)
  const [showAsset, setShowAsset] = useState(false)

  const mountedRef = useRef(true)
  const pollingIds = useRef(new Set<number>())

  const loadMiniChart = useCallback(async (serverId: number, r: string) => {
    setMiniRange((prev) => ({ ...prev, [serverId]: r }))
    try {
      const res = await apiGet<any>(`/api/admin/monitor/servers/${serverId}/metrics?range=${r}`)
      if (mountedRef.current) {
        setMiniData((prev) => ({ ...prev, [serverId]: res?.data || [] }))
      }
    } catch {}
  }, [])

  const pollProbeUpgrade = useCallback(async (serverId: number, serverName: string) => {
    if (pollingIds.current.has(serverId)) return
    pollingIds.current.add(serverId)
    try {
      for (let i = 0; i < 150; i++) {
        if (!mountedRef.current) return
        await new Promise((r) => setTimeout(r, 2000))
        if (!mountedRef.current) return
        try {
          const list = await apiList('/api/admin/monitor/servers')
          setServers(list)
          const cur = list.find((s: any) => s.id === serverId)
          if (!cur?.probe_upgrading) {
            if (cur?.probe_upgrade_error) appToast.error(`「${serverName}」探针安装失败`)
            else appToast.success(`「${serverName}」探针安装完成`)
            return
          }
        } catch {}
      }
    } finally {
      pollingIds.current.delete(serverId)
    }
  }, [])

  const loadAll = useCallback(
    async (withInitialCharts = false) => {
      try {
        const [d, s, a] = await Promise.all([
          apiGet<any>('/api/admin/monitor/dashboard'),
          apiList('/api/admin/monitor/servers'),
          apiList('/api/admin/monitor/alerts?unread=1'),
        ])
        if (!mountedRef.current) return
        setDash(d || {})
        setServers(s)
        setUnreadAlerts(a)
        for (const sv of s) {
          if (sv.probe_upgrading) void pollProbeUpgrade(sv.id, sv.name)
        }
        if (withInitialCharts) {
          s.slice(0, 6).forEach((sv: any) => {
            void loadMiniChart(sv.id, '24h')
          })
        }
      } catch {} finally {
        if (mountedRef.current) setLoading(false)
      }
    },
    [loadMiniChart, pollProbeUpgrade],
  )

  const loadHeatmap = useCallback(async (r: HeatRange) => {
    setHeatRange(r)
    try {
      setHeatData(await apiGet<HeatmapData>(`/api/admin/monitor/heatmap?range=${r}`))
    } catch {}
  }, [])

  useEffect(() => {
    mountedRef.current = true
    void loadAll(true)
    void loadHeatmap('24h')
    const timer = window.setInterval(() => void loadAll(false), 30_000)
    return () => {
      mountedRef.current = false
      window.clearInterval(timer)
    }
  }, [loadAll, loadHeatmap])

  const locOpts = useMemo(() => [...new Set(servers.map((s) => s.location).filter(Boolean))], [servers])
  const provOpts = useMemo(() => [...new Set(servers.map((s) => s.provider).filter(Boolean))], [servers])

  const filtered = useMemo(() => {
    const kw = q.trim().toLowerCase()
    return servers.filter((s) => {
      if (kw && ![s.name, s.location, s.provider].some((v) => String(v || '').toLowerCase().includes(kw))) return false
      if (fStatus === 'probe_outdated' && !s.probe_outdated) return false
      if (fStatus && fStatus !== 'probe_outdated' && s.status !== fStatus) return false
      if (fLoc && s.location !== fLoc) return false
      if (fProv && s.provider !== fProv) return false
      return true
    })
  }, [servers, q, fStatus, fLoc, fProv])

  const sortedAlerts = useMemo(
    () =>
      [...unreadAlerts].sort(
        (a, b) => (ALERT_META[a.type]?.rank ?? 9) - (ALERT_META[b.type]?.rank ?? 9) || b.ts - a.ts,
      ),
    [unreadAlerts],
  )
  const shownAlerts = alertsExpanded ? sortedAlerts : sortedAlerts.slice(0, 5)

  async function dismissAlert(id: number) {
    try {
      await apiPost(`/api/admin/monitor/alerts/${id}/read`)
      setUnreadAlerts((prev) => prev.filter((a) => a.id !== id))
      setDash((prev: any) => ({ ...prev, alerts_unread: Math.max(0, (prev?.alerts_unread || 1) - 1) }))
    } catch {}
  }

  async function dismissAll() {
    try {
      await apiPost('/api/admin/monitor/alerts/read-all')
      setUnreadAlerts([])
      setDash((prev: any) => ({ ...prev, alerts_unread: 0 }))
    } catch (e: any) {
      appToast.error(e?.message || '操作失败')
    }
  }

  async function setVisibility(s: any, payload: { public_visible?: boolean; home_visibility?: string }) {
    setVisSaving(s.id)
    try {
      await apiPut(`/api/admin/servers/${s.id}/monitor`, payload)
      setServers((prev) =>
        prev.map((x) =>
          x.id === s.id
            ? {
                ...x,
                ...(payload.home_visibility !== undefined
                  ? { home_visibility: payload.home_visibility, public_visible: payload.home_visibility === 'public' }
                  : { public_visible: payload.public_visible }),
              }
            : x,
        ),
      )
      appToast.success('展示设置已更新')
    } catch (e: any) {
      appToast.error(e?.message || '更新失败')
    } finally {
      setVisSaving(null)
    }
  }

  async function upgradeProbe(s: any) {
    try {
      await apiPost(`/api/admin/monitor/servers/${s.id}/probe/upgrade`)
      setServers((prev) => prev.map((x) => (x.id === s.id ? { ...x, probe_upgrading: true, probe_upgrade_error: '' } : x)))
      appToast.info(`已开始为「${s.name}」安装探针`)
      void pollProbeUpgrade(s.id, s.name)
    } catch (e: any) {
      appToast.error(e?.message || '启动探针安装失败')
    }
  }

  function buildMiniOption(points: any[]): EChartsOption | null {
    if (!points.length) return null
    const labelColor = isDark ? '#94a3b8' : '#64748b'
    const gridColor = isDark ? 'rgba(255,255,255,0.06)' : '#f1f5f9'
    const times = points.map((m: any) => {
      const d = new Date(m.ts * 1000)
      return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`
    })
    return {
      tooltip: { trigger: 'axis' },
      grid: { left: 32, right: 32, top: 10, bottom: 20 },
      xAxis: { type: 'category', data: times, axisLabel: { fontSize: 10, color: labelColor } },
      yAxis: [
        { type: 'value', max: 100, axisLabel: { fontSize: 10, color: labelColor }, splitLine: { lineStyle: { color: gridColor } } },
        { type: 'value', axisLabel: { fontSize: 10, color: labelColor }, splitLine: { show: false } },
      ],
      series: [
        { name: 'CPU%', type: 'line', smooth: true, showSymbol: false, lineStyle: { width: 1.5 }, data: points.map((m) => Number(m.cpu_percent?.toFixed(1) || 0)) },
        { name: '内存%', type: 'line', smooth: true, showSymbol: false, lineStyle: { width: 1.5 }, data: points.map((m) => Number(pct(m.mem_used, m.mem_total).toFixed(1))) },
        { name: '网络↑MB/s', type: 'line', yAxisIndex: 1, smooth: true, showSymbol: false, lineStyle: { width: 1 }, data: points.map((m) => Number(((m.net_tx || 0) / 1048576).toFixed(2))) },
        { name: '网络↓MB/s', type: 'line', yAxisIndex: 1, smooth: true, showSymbol: false, lineStyle: { width: 1 }, data: points.map((m) => Number(((m.net_rx || 0) / 1048576).toFixed(2))) },
      ],
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-foreground">监控管理</h2>
          <p className="mt-0.5 text-xs text-muted">节点探针状态、35 天健康时间轴、告警事件处置与月流量资产配置。</p>
        </div>
        <Button size="sm" variant="outline" isPending={loading} onPress={() => void loadAll(false)}>
          <RefreshCw className="h-3.5 w-3.5" />
          刷新状态
        </Button>
      </div>

      <MachineHealthStrip />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <BentoMetricCard label="服务器" value={String(dash.total_servers || 0)} icon={<Server className="h-3.5 w-3.5" />} />
        <BentoMetricCard label="在线" value={String(dash.online || 0)} badge="在线" badgeTone="success" />
        <BentoMetricCard
          label="离线"
          value={String(dash.offline || 0)}
          badge={dash.offline ? '离线' : '正常'}
          badgeTone={dash.offline ? 'danger' : 'neutral'}
        />
        <BentoMetricCard
          label="内存已用"
          value={fmtBytes(dash.summary?.total_mem_used)}
          sub={`/ ${fmtBytes(dash.summary?.total_mem_total)}`}
          icon={<Cpu className="h-3.5 w-3.5" />}
        />
        <BentoMetricCard
          label="磁盘已用"
          value={fmtBytes(dash.summary?.total_disk_used)}
          sub={`/ ${fmtBytes(dash.summary?.total_disk_total)}`}
          icon={<HardDrive className="h-3.5 w-3.5" />}
        />
        <BentoMetricCard
          label="未读告警"
          value={String(dash.alerts_unread || 0)}
          badge={dash.alerts_unread ? '待处理' : '清零'}
          badgeTone={dash.alerts_unread ? 'warning' : 'neutral'}
          icon={<AlertTriangle className="h-3.5 w-3.5" />}
        />
      </div>

      <ClusterHealthStream heatData={heatData} heatRange={heatRange} onRangeChange={(r) => void loadHeatmap(r)} />

      {unreadAlerts.length ? (
        <SectionCard
          title={`未读告警 (${unreadAlerts.length})`}
          extra={
            <Button size="sm" variant="outline" onPress={() => void dismissAll()}>
              全部忽略
            </Button>
          }
        >
          <div className="divide-y divide-separator">
            {shownAlerts.map((a) => {
              const meta = ALERT_META[a.type] || { label: a.type, kind: 'warning' as const }
              const dur = Math.max(0, (a.ts || 0) - (a.first_ts || a.ts || 0))
              return (
                <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusPill status={meta.kind} label={meta.label} />
                      <span className="font-medium text-foreground">{a.message}</span>
                    </div>
                    <div className="text-[11px] text-muted">
                      首次 {fmtDateTime(a.first_ts || a.ts)}
                      {dur >= 60 ? ` · 持续 ${fmtUptime(dur)}` : ''}
                      {a.hits > 1 ? ` · 触发 ${a.hits} 次` : ''}
                    </div>
                  </div>
                  <Button size="sm" variant="outline" onPress={() => void dismissAlert(a.id)}>
                    忽略
                  </Button>
                </div>
              )
            })}
          </div>
          {unreadAlerts.length > 5 ? (
            <div className="mt-2 text-center">
              <button
                type="button"
                onClick={() => setAlertsExpanded((v) => !v)}
                className="cursor-pointer text-xs text-accent hover:underline"
              >
                {alertsExpanded ? '收起告警' : `展开其余 ${unreadAlerts.length - 5} 条`}
              </button>
            </div>
          ) : null}
        </SectionCard>
      ) : null}

      <div className="flex flex-wrap items-center gap-2.5">
        <SearchField aria-label="筛选监控机器" value={q} onChange={setQ} className="w-60">
          <Input placeholder="搜索名称 / 位置 / 提供商..." />
        </SearchField>
        <select
          value={fStatus}
          onChange={(e) => setFStatus(e.target.value)}
          className="h-9 rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground"
        >
          <option value="">全部状态</option>
          <option value="online">在线</option>
          <option value="offline">离线</option>
          <option value="probe_outdated">探针待升级</option>
        </select>
        <select
          value={fLoc}
          onChange={(e) => setFLoc(e.target.value)}
          className="h-9 rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground"
        >
          <option value="">全部位置</option>
          {locOpts.map((v) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
        </select>
        <select
          value={fProv}
          onChange={(e) => setFProv(e.target.value)}
          className="h-9 rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground"
        >
          <option value="">全部提供商</option>
          {provOpts.map((v) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
        </select>
        <span className="ml-auto text-xs text-muted tabular-nums">
          {filtered.length} / {servers.length}
        </span>
      </div>

      {loading && !servers.length ? (
        <div className="flex justify-center py-12">
          <Spinner />
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-border bg-surface py-12 text-center text-xs text-muted">
          暂无匹配的监控服务器
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {filtered.map((s) => {
            const mPct = s.metrics ? pct(s.metrics.mem_used, s.metrics.mem_total) : 0
            const dPct = s.metrics ? pct(s.metrics.disk_used, s.metrics.disk_total) : 0
            const tPct = s.traffic_limit_bytes > 0 ? pct(s.month_traffic?.total || 0, s.traffic_limit_bytes) : 0
            const curR = miniRange[s.id] || '24h'
            const opt = buildMiniOption(miniData[s.id] || [])

            return (
              <div
                key={s.id}
                className="flex flex-col gap-3 rounded-[20px] border border-border bg-surface p-4 shadow-surface"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${s.status === 'online' ? 'bg-success' : 'bg-danger'}`} />
                    <button
                      type="button"
                      onClick={() => navigate(`/admin/monitor/${s.id}`)}
                      className="cursor-pointer truncate text-sm font-bold text-foreground hover:text-accent"
                    >
                      {s.name}
                    </button>
                    {s.local ? (
                      <StatusPill status="info" label="面板自采集" />
                    ) : s.metrics && s.probe_outdated ? (
                      <StatusPill status="warning" label={`探针 ${s.probe_version || '未知'} · 待升级`} />
                    ) : s.metrics && s.probe_version ? (
                      <StatusPill status="online" label={`探针 ${s.probe_version}`} />
                    ) : null}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {s.local ? (
                      <select
                        value={s.home_visibility || (s.public_visible ? 'public' : 'admin')}
                        disabled={visSaving === s.id}
                        onChange={(e) => void setVisibility(s, { home_visibility: e.target.value })}
                        className="h-7 rounded-lg border border-field-border bg-field-background px-2 text-[11px] text-field-foreground"
                      >
                        <option value="public">公开显示</option>
                        <option value="admin">仅管理员</option>
                        <option value="hidden">不显示</option>
                      </select>
                    ) : (
                      <span title={s.public_visible ? '显示在公开状态页' : '仅后台可见'}>
                        <Switch
                          isSelected={Boolean(s.public_visible)}
                          isDisabled={visSaving === s.id}
                          onChange={(v) => void setVisibility(s, { public_visible: v })}
                          aria-label="公开显示开关"
                        />
                      </span>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      onPress={() => {
                        setAssetServer(s)
                        setShowAsset(true)
                      }}
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      资产
                    </Button>
                    {!s.local ? (
                      <>
                        <Button
                          size="sm"
                          variant={s.probe_outdated ? 'primary' : 'secondary'}
                          isPending={Boolean(s.probe_upgrading)}
                          onPress={() => void upgradeProbe(s)}
                        >
                          {s.probe_upgrading ? '安装中' : !s.metrics ? '装探针' : s.probe_outdated ? '升级探针' : '重装'}
                        </Button>
                        <span title="复制探针一键安装命令">
                          <Button
                            isIconOnly
                            size="sm"
                            variant="outline"
                            aria-label="复制探针命令"
                            onPress={async () => {
                              if (!s.probe_token) {
                                appToast.warning('请先启用探针')
                                return
                              }
                              const cmd = `bash <(curl -sL ${window.location.origin}/api/monitor/install.sh) ${s.probe_token}`
                              if (await copyText(cmd)) appToast.success('探针安装命令已复制')
                            }}
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </Button>
                        </span>
                      </>
                    ) : null}
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5 text-[11px] text-muted">
                  {s.location ? <span className="rounded bg-surface-secondary px-2 py-0.5">{s.location}</span> : null}
                  {s.provider ? <span className="rounded bg-surface-secondary px-2 py-0.5">{s.provider}</span> : null}
                  {s.spec ? <span className="rounded bg-surface-secondary px-2 py-0.5">{s.spec}</span> : null}
                  {s.price ? <span className="rounded bg-surface-secondary px-2 py-0.5">¥{s.price}/月</span> : null}
                  {s.days_left != null ? (
                    <span
                      className={`rounded px-2 py-0.5 ${
                        s.days_left <= 7 ? 'bg-danger/15 text-danger' : 'bg-surface-secondary'
                      }`}
                    >
                      剩 {s.days_left} 天
                    </span>
                  ) : null}
                </div>

                {s.probe_upgrade_error ? (
                  <div className="rounded-xl border border-danger/35 bg-danger/10 p-2 font-mono text-[11px] break-all text-danger">
                    {s.probe_upgrade_error}
                  </div>
                ) : null}

                {s.metrics ? (
                  <div className="space-y-2 text-xs">
                    <div className="grid grid-cols-3 gap-2">
                      <div className="rounded-xl bg-surface-secondary/50 p-2">
                        <div className="flex justify-between text-[11px] text-muted">
                          <span>CPU</span>
                          <strong className="text-foreground">{s.metrics.cpu_percent.toFixed(1)}%</strong>
                        </div>
                        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface">
                          <div className="h-full bg-accent" style={{ width: `${Math.min(100, s.metrics.cpu_percent)}%` }} />
                        </div>
                      </div>
                      <div className="rounded-xl bg-surface-secondary/50 p-2">
                        <div className="flex justify-between text-[11px] text-muted">
                          <span>内存</span>
                          <strong className="text-foreground">{mPct.toFixed(0)}%</strong>
                        </div>
                        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface">
                          <div className="h-full bg-emerald-500" style={{ width: `${Math.min(100, mPct)}%` }} />
                        </div>
                      </div>
                      <div className="rounded-xl bg-surface-secondary/50 p-2">
                        <div className="flex justify-between text-[11px] text-muted">
                          <span>磁盘</span>
                          <strong className="text-foreground">{dPct.toFixed(0)}%</strong>
                        </div>
                        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface">
                          <div className="h-full bg-amber-500" style={{ width: `${Math.min(100, dPct)}%` }} />
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
                      <span>
                        ↑ {fmtBytes(s.metrics.net_tx)}/s · ↓ {fmtBytes(s.metrics.net_rx)}/s · 负载 {s.metrics.load1.toFixed(2)} ·{' '}
                        {fmtUptime(s.metrics.uptime)}
                      </span>
                      <span className="tabular-nums text-foreground">
                        月流量 {fmtBytes(s.month_traffic?.total || 0)}
                        {s.traffic_limit_bytes > 0 ? ` / ${fmtBytes(s.traffic_limit_bytes)} (${tPct.toFixed(0)}%)` : ''}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl bg-surface-secondary/40 py-4 text-center text-xs text-muted">暂无实时指标</div>
                )}

                <div className="rounded-xl border border-separator bg-surface-secondary/30 p-2.5">
                  <div className="mb-1.5 flex items-center justify-between text-[11px]">
                    <span className="flex items-center gap-1 font-medium text-muted">
                      <Activity className="h-3 w-3" />
                      历史采样曲线
                    </span>
                    <div className="flex items-center gap-1">
                      {MINI_RANGES.map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => void loadMiniChart(s.id, r)}
                          className={`cursor-pointer rounded px-1.5 py-0.5 ${
                            curR === r && miniData[s.id]
                              ? 'bg-accent-soft font-semibold text-accent'
                              : 'text-muted hover:text-foreground'
                          }`}
                        >
                          {r}
                        </button>
                      ))}
                    </div>
                  </div>
                  {opt ? (
                    <EChartBox option={opt} style={{ height: 135 }} />
                  ) : (
                    <div className="flex items-center justify-center py-4">
                      <Button size="sm" variant="outline" onPress={() => void loadMiniChart(s.id, curR)}>
                        加载 {curR} 趋势图
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

      <AssetEditModal
        open={showAsset}
        onOpenChange={setShowAsset}
        server={assetServer}
        onSaved={() => loadAll(false)}
      />
    </div>
  )
}
