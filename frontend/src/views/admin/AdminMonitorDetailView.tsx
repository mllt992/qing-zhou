/**
 * [INPUT]: depends on react, react-router-dom, @heroui/react Button/Input/Spinner, EChartBox, ReuiBlocks, useThemeStore, apiGet
 * [OUTPUT]: exports AdminMonitorDetailView per-server resource telemetry and 35-day traffic-status gap analysis
 * [POS]: admin route /admin/monitor/:id
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Button, Input, Spinner } from '@heroui/react'
import type { EChartsOption } from 'echarts'
import { ArrowLeft } from 'lucide-react'
import { apiGet } from '@/api/client'
import { SectionCard, StatusPill } from '@/components/ui/ReuiBlocks'
import { appToast } from '@/components/ui/ToastProvider'
import { EChartBox } from '@/hooks/useECharts'
import { useThemeStore } from '@/stores/theme'
import { fmtBytes, fmtDateTime, fmtUptime, pct, toLocalDatetimeInput } from '@/utils/format'

const RANGES = ['1h', '6h', '24h', '7d', '30d'] as const
const STATUS_PRESETS = [
  { label: '近 1 小时', value: '1h', sec: 3600 },
  { label: '近 6 小时', value: '6h', sec: 6 * 3600 },
  { label: '近 24 小时', value: '24h', sec: 86400 },
  { label: '近 7 天', value: '7d', sec: 7 * 86400 },
  { label: '近 30 天', value: '30d', sec: 30 * 86400 },
  { label: '自定义', value: 'custom', sec: 0 },
] as const

function fmtGap(sec: number) {
  if (!sec || sec < 60) return `${sec || 0} 秒`
  const m = Math.round(sec / 60)
  if (m < 60) return `${m} 分钟`
  const h = Math.floor(m / 60)
  const rm = m % 60
  return rm ? `${h} 小时 ${rm} 分钟` : `${h} 小时`
}

export function AdminMonitorDetailView() {
  const { id } = useParams()
  const sid = Number(id)
  const validSid = id !== undefined && id !== '' && Number.isInteger(sid) && sid >= 0
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const colorMode = useThemeStore((s) => s.colorMode)
  const isDark = colorMode === 'dark'

  const [loading, setLoading] = useState(true)
  const [server, setServer] = useState<any | null>(null)
  const [range, setRange] = useState<string>('24h')
  const [seriesToggle, setSeriesToggle] = useState<string[]>(['cpu', 'mem', 'net'])
  const [metrics, setMetrics] = useState<any[]>([])
  const [trafficUsage, setTrafficUsage] = useState<any>({})

  const initialFrom = Number(searchParams.get('from'))
  const initialTo = Number(searchParams.get('to'))
  const hasCustomQuery = initialFrom > 1e9 && initialTo > initialFrom

  const [statusPreset, setStatusPreset] = useState<string>(hasCustomQuery ? 'custom' : '24h')
  const [customFrom, setCustomFrom] = useState(hasCustomQuery ? toLocalDatetimeInput(initialFrom) : '')
  const [customTo, setCustomTo] = useState(hasCustomQuery ? toLocalDatetimeInput(initialTo) : '')
  const [statusLoading, setStatusLoading] = useState(false)
  const [statusData, setStatusData] = useState<any>(null)

  const loadMetrics = useCallback(
    async (r: string) => {
      if (!validSid) return
      try {
        const data = await apiGet<any>(`/api/admin/monitor/servers/${sid}/metrics?range=${r}`)
        setMetrics(data?.data || [])
        setTrafficUsage(data?.traffic_usage || {})
      } catch {}
    },
    [sid, validSid],
  )

  const loadTrafficStatus = useCallback(
    async (preset: string, fromStr: string, toStr: string) => {
      if (!validSid) return
      let bounds: { from: number; to: number } | null = null
      const now = Math.floor(Date.now() / 1000)
      const hit = STATUS_PRESETS.find((x) => x.value === preset)
      if (preset !== 'custom' && hit && hit.sec > 0) {
        bounds = { from: now - hit.sec, to: now }
      } else if (fromStr && toStr) {
        const f = Math.floor(new Date(fromStr).getTime() / 1000)
        const t = Math.floor(new Date(toStr).getTime() / 1000)
        if (f > 0 && t > f) bounds = { from: f, to: t }
      }
      if (!bounds) return
      setStatusLoading(true)
      try {
        setStatusData(
          await apiGet<any>(`/api/admin/monitor/servers/${sid}/traffic-status?from=${bounds.from}&to=${bounds.to}`),
        )
      } catch (e: any) {
        appToast.error(e?.message || '查询流量状态失败')
      } finally {
        setStatusLoading(false)
      }
    },
    [sid, validSid],
  )

  useEffect(() => {
    let active = true
    async function init() {
      setLoading(true)
      try {
        const list = await apiGet<any[]>('/api/admin/monitor/servers')
        if (!active) return
        setServer((list || []).find((s: any) => s.id === sid) || null)
      } catch {} finally {
        if (active) setLoading(false)
      }
      await loadMetrics(range)
      await loadTrafficStatus(statusPreset, customFrom, customTo)
      if (window.location.hash.includes('traffic-status')) {
        document.getElementById('traffic-status')?.scrollIntoView({ block: 'start' })
      }
    }
    void init()
    return () => {
      active = false
    }
  }, [sid]) // eslint-disable-line react-hooks/exhaustive-deps

  const metricsOption = useMemo<EChartsOption | null>(() => {
    if (!metrics.length) return null
    const labelColor = isDark ? '#94a3b8' : '#64748b'
    const gridColor = isDark ? 'rgba(255,255,255,0.06)' : '#f1f5f9'
    const times = metrics.map((m: any) => {
      const d = new Date(m.ts * 1000)
      return range === '1h' || range === '6h'
        ? `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`
        : `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:00`
    })
    const s: any[] = []
    if (seriesToggle.includes('cpu'))
      s.push({
        name: 'CPU %',
        type: 'line',
        smooth: true,
        showSymbol: false,
        lineStyle: { width: 1.8 },
        data: metrics.map((m) => Number(m.cpu_percent?.toFixed(1) || 0)),
      })
    if (seriesToggle.includes('mem'))
      s.push({
        name: '内存 %',
        type: 'line',
        smooth: true,
        showSymbol: false,
        lineStyle: { width: 1.8 },
        data: metrics.map((m) => Number(pct(m.mem_used, m.mem_total).toFixed(1))),
      })
    if (seriesToggle.includes('disk'))
      s.push({
        name: '磁盘 %',
        type: 'line',
        smooth: true,
        showSymbol: false,
        lineStyle: { width: 1.8 },
        data: metrics.map((m) => Number(pct(m.disk_used, m.disk_total).toFixed(1))),
      })
    if (seriesToggle.includes('net')) {
      s.push({
        name: '上行 MB/s',
        type: 'line',
        yAxisIndex: 1,
        smooth: true,
        showSymbol: false,
        lineStyle: { width: 1.4 },
        data: metrics.map((m) => Number(((m.net_tx || 0) / 1048576).toFixed(2))),
      })
      s.push({
        name: '下行 MB/s',
        type: 'line',
        yAxisIndex: 1,
        smooth: true,
        showSymbol: false,
        lineStyle: { width: 1.4 },
        data: metrics.map((m) => Number(((m.net_rx || 0) / 1048576).toFixed(2))),
      })
    }
    if (seriesToggle.includes('load'))
      s.push({
        name: '负载',
        type: 'line',
        yAxisIndex: 1,
        smooth: true,
        showSymbol: false,
        lineStyle: { width: 1.4 },
        data: metrics.map((m) => Number(m.load1?.toFixed(2) || 0)),
      })

    return {
      tooltip: { trigger: 'axis' },
      legend: { top: 0, textStyle: { fontSize: 11, color: labelColor } },
      grid: { left: 44, right: 52, top: 34, bottom: 26 },
      xAxis: { type: 'category', data: times, axisLabel: { fontSize: 10, color: labelColor } },
      yAxis: [
        { type: 'value', name: '%', max: 100, axisLabel: { fontSize: 10, color: labelColor }, splitLine: { lineStyle: { color: gridColor } } },
        { type: 'value', name: 'MB/s', axisLabel: { fontSize: 10, color: labelColor }, splitLine: { show: false } },
      ],
      series: s,
    }
  }, [metrics, range, seriesToggle, isDark])

  const statusOption = useMemo<EChartsOption | null>(() => {
    if (!statusData?.sample_count) return null
    const labelColor = isDark ? '#94a3b8' : '#64748b'
    const gridColor = isDark ? 'rgba(255,255,255,0.06)' : '#f1f5f9'
    const gaps = statusData.gaps || []
    const points = statusData.points || []
    const broken = (ts: number, prev: number) => gaps.some((g: any) => g.from < ts && g.to > prev)

    const buildTraffic = (key: 'rx_bytes' | 'tx_bytes') => {
      const out: any[] = []
      let prev = 0
      for (const p of points) {
        if (prev && broken(p.ts, prev)) out.push([p.ts * 1000 - 1000, null])
        out.push([p.ts * 1000, p.totals_valid ? p[key] : null])
        prev = p.ts
      }
      return out
    }
    const conns: any[] = []
    let prev = 0
    for (const p of points) {
      if (prev && broken(p.ts, prev)) conns.push([p.ts * 1000 - 1000, null])
      conns.push([p.ts * 1000, p.connections])
      prev = p.ts
    }
    const showBytes = (statusData.delta_samples || 0) > 0
    const s: any[] = []
    if (showBytes) {
      s.push({
        name: '下行',
        type: 'bar',
        yAxisIndex: 0,
        barMaxWidth: 14,
        itemStyle: { color: '#3b82f6' },
        data: buildTraffic('rx_bytes'),
      })
      s.push({
        name: '上行',
        type: 'bar',
        yAxisIndex: 0,
        barMaxWidth: 14,
        itemStyle: { color: '#10b981' },
        data: buildTraffic('tx_bytes'),
      })
    }
    s.push({
      name: '连接数',
      type: 'line',
      yAxisIndex: showBytes ? 1 : 0,
      smooth: false,
      showSymbol: false,
      connectNulls: false,
      lineStyle: { width: 1.8, color: '#f59e0b' },
      itemStyle: { color: '#f59e0b' },
      data: conns,
      markArea: {
        silent: true,
        itemStyle: { color: 'rgba(239, 68, 68, 0.14)' },
        label: { color: '#ef4444', fontSize: 11 },
        data: gaps.map((g: any) => [{ name: '探针中断', xAxis: g.from * 1000 }, { xAxis: g.to * 1000 }]),
      },
    })

    return {
      tooltip: {
        trigger: 'axis',
        formatter: (items: any) => {
          const list = Array.isArray(items) ? items : [items]
          const head = fmtDateTime(Math.floor((list[0]?.axisValue || 0) / 1000))
          const lines = list.map((it: any) => {
            const v = it.value?.[1]
            if (v == null) return `${it.marker}${it.seriesName}：无数据`
            return `${it.marker}${it.seriesName}：${it.seriesName === '连接数' ? v : fmtBytes(v)}`
          })
          return [head, ...lines].join('<br/>')
        },
      },
      legend: { top: 0, textStyle: { fontSize: 11, color: labelColor } },
      grid: { left: 56, right: showBytes ? 48 : 24, top: 34, bottom: 26 },
      xAxis: {
        type: 'time',
        min: (statusData.from || 0) * 1000,
        max: (statusData.to || 0) * 1000,
        axisLabel: { fontSize: 10, color: labelColor },
      },
      yAxis: showBytes
        ? [
            { type: 'value', name: '字节', axisLabel: { fontSize: 10, color: labelColor, formatter: (v: number) => fmtBytes(v) }, splitLine: { lineStyle: { color: gridColor } } },
            { type: 'value', name: '连接', minInterval: 1, axisLabel: { fontSize: 10, color: labelColor }, splitLine: { show: false } },
          ]
        : [{ type: 'value', name: '连接', minInterval: 1, axisLabel: { fontSize: 10, color: labelColor }, splitLine: { lineStyle: { color: gridColor } } }],
      series: s,
    }
  }, [statusData, isDark])

  const memPctVal = server?.metrics ? pct(server.metrics.mem_used, server.metrics.mem_total) : 0
  const diskPctVal = server?.metrics ? pct(server.metrics.disk_used, server.metrics.disk_total) : 0
  const trafficReady = (trafficUsage?.sample_count || 0) >= 2

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" variant="outline" onPress={() => navigate('/admin/monitor')}>
          <ArrowLeft className="h-3.5 w-3.5" />
          返回监控列表
        </Button>
        <div className="flex items-center gap-2">
          <span
            className={`h-2.5 w-2.5 rounded-full ${server?.status === 'online' ? 'bg-success' : 'bg-danger'}`}
          />
          <h2 className="text-xl font-bold tracking-tight text-foreground">{server?.name || '探针详情'}</h2>
          {server?.location ? <StatusPill status="info" label={server.location} /> : null}
        </div>
      </div>

      {loading ? (
        <div className="flex justify-center py-14">
          <Spinner />
        </div>
      ) : !server ? (
        <div className="rounded-2xl border border-border bg-surface py-14 text-center text-xs text-muted">
          服务器不存在
        </div>
      ) : (
        <>
          <div className="flex flex-wrap gap-2 text-xs">
            {server.provider ? <span className="rounded-lg bg-surface px-2.5 py-1 text-muted">{server.provider}</span> : null}
            {server.spec ? <span className="rounded-lg bg-surface px-2.5 py-1 text-muted">{server.spec}</span> : null}
            {server.price ? <span className="rounded-lg bg-surface px-2.5 py-1 text-muted">¥{server.price}/月</span> : null}
            {server.days_left != null ? (
              <span className={`rounded-lg px-2.5 py-1 ${server.days_left <= 7 ? 'bg-danger/15 text-danger' : 'bg-surface text-muted'}`}>
                剩余 {server.days_left} 天
              </span>
            ) : null}
            {server.metrics ? (
              <span className="rounded-lg bg-surface px-2.5 py-1 text-muted">
                运行 {fmtUptime(server.metrics.uptime)} · {server.local ? '面板内置采集' : `探针 ${server.probe_version || '未知'}`}
              </span>
            ) : null}
          </div>

          {server.metrics ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              <div className="rounded-[18px] border border-border bg-surface p-3.5 shadow-surface">
                <div className="text-[11px] text-muted">CPU</div>
                <div className="mt-1 text-xl font-bold tabular-nums text-foreground">
                  {server.metrics.cpu_percent.toFixed(1)}%
                </div>
              </div>
              <div className="rounded-[18px] border border-border bg-surface p-3.5 shadow-surface">
                <div className="text-[11px] text-muted">内存</div>
                <div className="mt-1 text-xl font-bold tabular-nums text-foreground">{memPctVal.toFixed(1)}%</div>
                <div className="text-[11px] text-muted">
                  {fmtBytes(server.metrics.mem_used)} / {fmtBytes(server.metrics.mem_total)}
                </div>
              </div>
              <div className="rounded-[18px] border border-border bg-surface p-3.5 shadow-surface">
                <div className="text-[11px] text-muted">磁盘</div>
                <div className="mt-1 text-xl font-bold tabular-nums text-foreground">{diskPctVal.toFixed(1)}%</div>
                <div className="text-[11px] text-muted">
                  {fmtBytes(server.metrics.disk_used)} / {fmtBytes(server.metrics.disk_total)}
                </div>
              </div>
              <div className="rounded-[18px] border border-border bg-surface p-3.5 shadow-surface">
                <div className="text-[11px] text-muted">实时上行 / 下行</div>
                <div className="mt-1 text-sm font-bold tabular-nums text-foreground">
                  ↑ {fmtBytes(server.metrics.net_tx)}/s
                </div>
                <div className="text-xs font-medium tabular-nums text-muted">↓ {fmtBytes(server.metrics.net_rx)}/s</div>
              </div>
              <div className="rounded-[18px] border border-border bg-surface p-3.5 shadow-surface">
                <div className="text-[11px] text-muted">所选区间流量</div>
                <div className="mt-1 text-lg font-bold tabular-nums text-foreground">
                  {trafficReady ? fmtBytes(trafficUsage.total) : server.metrics.net_totals_valid ? '采集中' : '需升级探针'}
                </div>
                <div className="text-[10.5px] text-muted">
                  IN {trafficReady ? fmtBytes(trafficUsage.rx) : '—'} / OUT {trafficReady ? fmtBytes(trafficUsage.tx) : '—'}
                </div>
              </div>
              <div className="rounded-[18px] border border-border bg-surface p-3.5 shadow-surface">
                <div className="text-[11px] text-muted">系统负载</div>
                <div className="mt-1 text-xl font-bold tabular-nums text-foreground">
                  {server.metrics.load1.toFixed(2)}
                </div>
                <div className="text-[11px] text-muted">
                  {server.metrics.load5.toFixed(2)} / {server.metrics.load15.toFixed(2)}
                </div>
              </div>
            </div>
          ) : null}

          <SectionCard
            title="实时资源与历史趋势"
            extra={
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex flex-wrap gap-2 text-xs">
                  {(
                    [
                      ['cpu', 'CPU'],
                      ['mem', '内存'],
                      ['net', '网络'],
                      ['disk', '磁盘'],
                      ['load', '负载'],
                    ] as const
                  ).map(([k, label]) => (
                    <label key={k} className="flex cursor-pointer items-center gap-1 text-foreground">
                      <input
                        type="checkbox"
                        checked={seriesToggle.includes(k)}
                        onChange={() =>
                          setSeriesToggle((prev) => (prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]))
                        }
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
                <div className="flex items-center gap-1 rounded-full bg-surface-secondary p-0.5">
                  {RANGES.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => {
                        setRange(r)
                        void loadMetrics(r)
                      }}
                      className={`cursor-pointer rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                        range === r ? 'bg-segment text-segment-foreground shadow-xs' : 'text-muted'
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>
            }
          >
            {metricsOption ? (
              <EChartBox option={metricsOption} style={{ height: 340 }} />
            ) : (
              <div className="py-10 text-center text-xs text-muted">暂无历史指标采样</div>
            )}
          </SectionCard>

          <div id="traffic-status">
            <SectionCard
              title="整机网卡流量状态与中断诊断"
              extra={
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1 rounded-full bg-surface-secondary p-0.5">
                    {STATUS_PRESETS.map((r) => (
                      <button
                        key={r.value}
                        type="button"
                        onClick={() => {
                          setStatusPreset(r.value)
                          if (r.value !== 'custom') void loadTrafficStatus(r.value, customFrom, customTo)
                        }}
                        className={`cursor-pointer rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                          statusPreset === r.value ? 'bg-segment text-segment-foreground shadow-xs' : 'text-muted'
                        }`}
                      >
                        {r.label}
                      </button>
                    ))}
                  </div>
                  {statusPreset === 'custom' ? (
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <Input
                        type="datetime-local"
                        value={customFrom}
                        onChange={(e) => setCustomFrom(e.target.value)}
                        className="w-44"
                      />
                      <span>→</span>
                      <Input
                        type="datetime-local"
                        value={customTo}
                        onChange={(e) => setCustomTo(e.target.value)}
                        className="w-44"
                      />
                      <Button
                        size="sm"
                        variant="primary"
                        onPress={() => void loadTrafficStatus('custom', customFrom, customTo)}
                      >
                        查询
                      </Button>
                    </div>
                  ) : null}
                </div>
              }
            >
              {statusLoading ? (
                <div className="flex justify-center py-10">
                  <Spinner />
                </div>
              ) : !statusData?.sample_count ? (
                <div className="py-8 text-center text-xs text-muted">
                  {statusData?.gaps?.length ? '该时间段探针没有上报，无法读取流量和连接数' : '该时间段还没有采样数据'}
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-xl border border-border bg-surface-secondary/50 p-3">
                      <div className="text-[11px] text-muted">下行（入站）</div>
                      <div className="mt-1 text-base font-bold tabular-nums text-foreground">
                        {statusData.delta_samples > 0 ? fmtBytes(statusData.rx_bytes) : '—'}
                      </div>
                    </div>
                    <div className="rounded-xl border border-border bg-surface-secondary/50 p-3">
                      <div className="text-[11px] text-muted">上行（出站）</div>
                      <div className="mt-1 text-base font-bold tabular-nums text-foreground">
                        {statusData.delta_samples > 0 ? fmtBytes(statusData.tx_bytes) : '—'}
                      </div>
                    </div>
                    <div className="rounded-xl border border-border bg-surface-secondary/50 p-3">
                      <div className="text-[11px] text-muted">在线连接数峰值</div>
                      <div className="mt-1 text-base font-bold tabular-nums text-foreground">
                        {statusData.peak_connections ?? 0}
                      </div>
                    </div>
                    <div className="rounded-xl border border-border bg-surface-secondary/50 p-3">
                      <div className="text-[11px] text-muted">探针中断</div>
                      <div
                        className={`mt-1 text-base font-bold tabular-nums ${
                          statusData.gaps?.length ? 'text-warning' : 'text-success'
                        }`}
                      >
                        {statusData.gaps?.length || 0} 次
                      </div>
                    </div>
                  </div>

                  {statusOption ? <EChartBox option={statusOption} style={{ height: 340 }} /> : null}

                  {statusData.gaps?.length ? (
                    <ul className="space-y-1 border-t border-separator pt-3 text-xs text-muted">
                      {statusData.gaps.map((g: any, i: number) => (
                        <li key={i}>
                          • {fmtDateTime(g.from)} – {fmtDateTime(g.to)} 探针没有上报（{fmtGap(g.seconds)}）
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              )}
            </SectionCard>
          </div>
        </>
      )}
    </div>
  )
}
