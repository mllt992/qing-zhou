/**
 * [INPUT]: depends on react, Card/Chip/Button from @heroui/react, RadialGauge/SparklineSvg/StatusPill from ReuiBlocks, format utils
 * [OUTPUT]: exports ServerProbeCard and UpstreamBalanceCard components
 * [POS]: card renderers for public and admin server telemetry in MonitorView
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { ArrowDown, ArrowUp, Clock, Cpu, GripVertical, Network, RefreshCw, Server as ServerIcon } from 'lucide-react'
import { Button, Card, Chip } from '@heroui/react'
import { RadialGauge, SparklineSvg, StatusPill } from '@/components/ui/ReuiBlocks'
import { fmtBytes, fmtUptime, pct, timeAgo } from '@/utils/format'
import type { MonitorServer, PublicTraffic } from './mockData'

export type UpstreamProvider = 'oci' | 'cloudflare'

export interface UpstreamView {
  provider: UpstreamProvider
  configured: boolean
  limit: number
}

export interface UpstreamUsage {
  configured: boolean
  success: boolean
  used: number
  limit: number
  remaining: number
  unit: string
  period: string
  source: string
  updated_at?: string
  error?: string
}

function trafficModeLabel(mode: string): string {
  return ({ sum: 'IN + OUT', max: '双向取大', rx: '仅 IN', tx: '仅 OUT' } as Record<string, string>)[mode] || 'IN + OUT'
}

function fmtShortDate(ts: number, withTime = false): string {
  if (!ts) return '—'
  const d = new Date(ts * 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  const date = `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  return withTime ? `${date} ${pad(d.getHours())}:${pad(d.getMinutes())}` : date
}

function barColor(p: number): string {
  return p >= 90 ? 'bg-danger' : p >= 70 ? 'bg-warning' : 'bg-success'
}

export function ServerProbeCard({ server }: { server: MonitorServer }) {
  const m = server.metrics
  const isOnline = server.status === 'online'
  const memPct = m ? pct(m.mem_used, m.mem_total) : 0
  const diskPct = m ? pct(m.disk_used, m.disk_total) : 0
  const swapPct = m && m.swap_total > 0 ? pct(m.swap_used, m.swap_total) : 0

  const t: PublicTraffic | undefined = server.traffic
  const trafficReady = t ? t.calibrated || t.sample_count >= 2 : false
  const trafficPct = t ? pct(t.used_bytes || 0, t.limit_bytes || 0) : 0
  const trafficIncomplete = t ? !t.calibrated && t.sample_count > 0 && t.coverage_start > t.cycle_start + 3600 : false

  return (
    <Card className="relative flex flex-col justify-between overflow-hidden rounded-[20px] border border-border bg-surface p-0 shadow-surface transition-all duration-200 hover:-translate-y-0.5 hover:border-accent/40">
      <div className={`h-1 w-full ${isOnline ? 'bg-success' : 'bg-danger'}`} />

      <div className="flex flex-1 flex-col gap-3.5 p-4">
        {/* Header */}
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className={`h-2 w-2 shrink-0 rounded-full ${isOnline ? 'bg-success shadow-[0_0_8px_var(--success)]' : 'bg-danger'}`} />
            <h3 className="truncate text-sm font-bold tracking-tight text-foreground" title={server.name}>
              {server.name}
            </h3>
          </div>
          <StatusPill status={isOnline ? 'online' : 'offline'} label={isOnline ? '运行中' : '离线'} />
        </div>

        {/* Tags */}
        <div className="flex flex-wrap gap-1.5">
          {server.location ? <Chip size="sm" variant="soft" color="accent">{server.location}</Chip> : null}
          {server.provider ? <Chip size="sm" variant="secondary">{server.provider}</Chip> : null}
          {server.spec ? <Chip size="sm" variant="secondary">{server.spec}</Chip> : null}
          {server.price != null ? (
            <Chip size="sm" variant="secondary">¥{Number(server.price).toFixed(2)}/月</Chip>
          ) : null}
          {server.days_left != null ? (
            <Chip
              size="sm"
              variant="soft"
              color={server.days_left < 3 ? 'danger' : server.days_left < 7 ? 'warning' : 'success'}
            >
              剩 {server.days_left} 天
            </Chip>
          ) : null}
        </div>

        {m ? (
          <>
            {/* Three Radial Gauges */}
            <div className="grid grid-cols-3 gap-2">
              <RadialGauge label="CPU" value={m.cpu_percent} sub={m.arch || '核心'} />
              <RadialGauge
                label="内存"
                value={memPct}
                sub={`${fmtBytes(m.mem_used)} / ${fmtBytes(m.mem_total)}`}
              />
              <RadialGauge
                label="磁盘"
                value={diskPct}
                sub={`${fmtBytes(m.disk_used)} / ${fmtBytes(m.disk_total)}`}
              />
            </div>

            {/* 1h CPU Sparkline */}
            {server.spark?.cpu && server.spark.cpu.length >= 2 ? (
              <div className="relative h-10 overflow-hidden rounded-lg border border-separator bg-surface-secondary/50 px-1 pt-1">
                <SparklineSvg data={server.spark.cpu} color="var(--accent)" height={34} />
                <span className="pointer-events-none absolute top-1 right-2 text-[10px] font-medium text-muted">
                  CPU · 近 1 小时
                </span>
              </div>
            ) : null}

            {/* Optional Swap */}
            {m.swap_total > 0 ? (
              <div className="flex items-center gap-2 text-[11px] text-muted">
                <span className="shrink-0">交换</span>
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-secondary">
                  <div className={`h-full rounded-full ${barColor(swapPct)}`} style={{ width: `${Math.min(swapPct, 100)}%` }} />
                </div>
                <span className="shrink-0 tabular-nums">
                  {fmtBytes(m.swap_used)} / {fmtBytes(m.swap_total)}
                </span>
              </div>
            ) : null}

            {/* Telemetry Grid */}
            <div className="grid grid-cols-2 gap-2 rounded-xl bg-surface-secondary/50 p-2.5 text-xs">
              <div className="flex items-center gap-2">
                <ArrowUp className="h-3.5 w-3.5 shrink-0 text-success" />
                <div className="min-w-0">
                  <div className="text-[10px] text-muted">上行</div>
                  <div className="truncate font-semibold text-foreground tabular-nums">{fmtBytes(m.net_up)}/s</div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <ArrowDown className="h-3.5 w-3.5 shrink-0 text-accent" />
                <div className="min-w-0">
                  <div className="text-[10px] text-muted">下行</div>
                  <div className="truncate font-semibold text-foreground tabular-nums">{fmtBytes(m.net_down)}/s</div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Cpu className="h-3.5 w-3.5 shrink-0 text-muted" />
                <div className="min-w-0">
                  <div className="text-[10px] text-muted">负载</div>
                  <div className="truncate font-medium text-foreground tabular-nums">
                    {m.load1.toFixed(2)} / {m.load5.toFixed(2)} / {m.load15.toFixed(2)}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Clock className="h-3.5 w-3.5 shrink-0 text-muted" />
                <div className="min-w-0">
                  <div className="text-[10px] text-muted">运行</div>
                  <div className="truncate font-medium text-foreground tabular-nums">{fmtUptime(m.uptime)}</div>
                </div>
              </div>
              {m.tcp_connections != null ? (
                <div className="flex items-center gap-2">
                  <Network className="h-3.5 w-3.5 shrink-0 text-muted" />
                  <div className="min-w-0">
                    <div className="text-[10px] text-muted">连接</div>
                    <div className="truncate font-medium text-foreground tabular-nums">{m.tcp_connections}</div>
                  </div>
                </div>
              ) : null}
              {m.platform ? (
                <div className="flex items-center gap-2">
                  <ServerIcon className="h-3.5 w-3.5 shrink-0 text-muted" />
                  <div className="min-w-0">
                    <div className="text-[10px] text-muted">系统</div>
                    <div className="truncate font-medium text-foreground">
                      {m.platform}
                      {m.arch ? ` · ${m.arch}` : ''}
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center rounded-xl bg-surface-secondary/40 py-10 text-xs text-muted">
            暂无实时指标数据
          </div>
        )}

        {/* Billing-cycle traffic */}
        {t ? (
          <div className="rounded-xl border border-separator bg-surface-secondary/40 px-3 py-2.5 text-[11px]">
            <div className="flex items-center justify-between gap-2 text-muted">
              <span>本周期流量 · {trafficModeLabel(t.accounting_mode)}</span>
              <span className="font-semibold text-foreground tabular-nums">
                {trafficReady ? fmtBytes(t.used_bytes) : '采集中'}
                {t.limit_bytes > 0 ? ` / ${fmtBytes(t.limit_bytes)}` : ''}
              </span>
            </div>
            {t.limit_bytes > 0 ? (
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-surface-tertiary">
                <div
                  className={`h-full rounded-full ${barColor(trafficPct)}`}
                  style={{ width: `${Math.min(trafficPct, 100)}%` }}
                />
              </div>
            ) : null}
            <div className="mt-1.5 flex items-center justify-between text-[10.5px] text-muted">
              <span>下次重置 {fmtShortDate(t.next_reset)}</span>
              {trafficIncomplete ? (
                <span className="text-warning">数据自 {fmtShortDate(t.coverage_start, true)} 起</span>
              ) : t.calibrated ? (
                <span>已按服务商用量校准</span>
              ) : null}
            </div>
          </div>
        ) : null}

        <div className="flex items-center justify-between border-t border-separator pt-2.5 text-[11px] text-muted">
          <span className="flex items-center gap-1.5">
            <span className={`h-1.5 w-1.5 rounded-full ${isOnline ? 'bg-success' : 'bg-danger'}`} />
            最后更新 {timeAgo(server.last_seen)}
          </span>
        </div>
      </div>
    </Card>
  )
}

export function UpstreamBalanceCard({
  order,
  views,
  usages,
  refreshing,
  onRefresh,
  onReorder,
}: {
  order: UpstreamProvider[]
  views: Record<UpstreamProvider, UpstreamView>
  usages: Partial<Record<UpstreamProvider, UpstreamUsage>>
  refreshing: boolean
  onRefresh: () => void
  onReorder: (source: UpstreamProvider, target: UpstreamProvider) => void
}) {
  const fmtReq = (v?: number) => new Intl.NumberFormat('zh-CN').format(v || 0) + ' 次'

  return (
    <Card className="relative flex flex-col justify-between overflow-hidden rounded-[20px] border border-border bg-surface p-0 shadow-surface">
      <div className="h-1 w-full bg-accent" />
      <div className="flex flex-1 flex-col gap-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-accent" />
            <h3 className="text-sm font-bold text-foreground">上游余额</h3>
          </div>
          <StatusPill status="info" label="官方数据" />
        </div>

        <div className="flex flex-wrap gap-1.5">
          <Chip size="sm" variant="soft" color="accent">OCI · Cloudflare</Chip>
          <Chip size="sm" variant="secondary">每 15 分钟更新</Chip>
        </div>

        <div className="flex flex-col gap-2.5">
          {order.map((provider) => {
            const view = views[provider]
            const usage = usages[provider]
            const pctVal = usage?.limit ? Math.min(100, Math.max(0, Math.round((usage.used / usage.limit) * 1000) / 10)) : 0
            return (
              <div
                key={provider}
                draggable
                onDragStart={(e) => e.dataTransfer.setData('text/plain', provider)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault()
                  const src = e.dataTransfer.getData('text/plain') as UpstreamProvider
                  if (src && src !== provider) onReorder(src, provider)
                }}
                className="cursor-grab rounded-xl border border-separator bg-surface-secondary/60 p-3 active:cursor-grabbing"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-accent-soft px-1.5 py-0.5 text-[10px] font-bold text-accent-soft-foreground">
                      {provider === 'oci' ? 'OCI' : 'CF'}
                    </span>
                    <span className="text-xs font-semibold text-foreground">
                      {provider === 'oci' ? 'Oracle Cloud' : 'Cloudflare'}
                    </span>
                  </div>
                  <GripVertical className="h-3.5 w-3.5 text-muted" />
                </div>

                {usage?.success ? (
                  <>
                    <div className="mt-2 text-lg font-bold text-foreground tabular-nums">
                      {provider === 'oci' ? fmtBytes(usage.remaining || 0) : fmtReq(usage.remaining)}
                    </div>
                    <div className="text-[11px] text-muted">
                      {provider === 'oci'
                        ? `总额 ${fmtBytes(usage.limit)} − 已用 ${fmtBytes(usage.used)}`
                        : `已用 ${fmtReq(usage.used)} / 上限 ${fmtReq(usage.limit)}`}
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-surface-tertiary">
                      <div className={`h-full rounded-full ${barColor(pctVal)}`} style={{ width: `${pctVal}%` }} />
                    </div>
                  </>
                ) : (
                  <div className="mt-2 text-xs text-muted">
                    {view.configured ? usage?.error || '查询中...' : '未配置上游凭据'}
                  </div>
                )}
              </div>
            )
          })}
        </div>

        <div className="flex items-center justify-between border-t border-separator pt-2.5 text-[11px] text-muted">
          <span>拖动卡片调整排序</span>
          <Button size="sm" variant="ghost" isPending={refreshing} onPress={onRefresh}>
            <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />
            刷新
          </Button>
        </div>
      </div>
    </Card>
  )
}
