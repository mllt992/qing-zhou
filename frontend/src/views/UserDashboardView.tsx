/**
 * [INPUT]: depends on react, react-router-dom, @heroui/react, EChartBox, ReuiBlocks, api client, auth/theme stores, format/markdown utils
 * [OUTPUT]: exports UserDashboardView user overview console (/dashboard)
 * [POS]: primary user console displaying traffic ring, active plan KPIs, alerts, onboarding, announcements, and ECharts traffic trend
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Alert, Button, Chip, Modal, Spinner } from '@heroui/react'
import type { EChartsOption } from 'echarts'
import * as echarts from 'echarts'
import { Link2, Receipt, RefreshCw, ShoppingCart } from 'lucide-react'
import { apiGet, apiList } from '@/api/client'
import { BentoMetricCard, SectionCard } from '@/components/ui/ReuiBlocks'
import { useCountUp } from '@/hooks/useCountUp'
import { EChartBox } from '@/hooks/useECharts'
import { useAuthStore } from '@/stores/auth'
import { useConfigStore } from '@/stores/config'
import { useThemeStore } from '@/stores/theme'
import { daysLeft, fmtBytes, fmtDate, pct, yuan } from '@/utils/format'
import { mdToHtml } from '@/utils/markdown'

const RING_CIRC = 2 * Math.PI * 56

export function UserDashboardView() {
  const navigate = useNavigate()
  const user = useAuthStore((s) => s.user)
  const config = useConfigStore((s) => s.config)
  const colorMode = useThemeStore((s) => s.colorMode)
  const accent = useThemeStore((s) => s.accent)

  const [dash, setDash] = useState<any>({})
  const [notices, setNotices] = useState<any[]>([])
  const [trendRange, setTrendRange] = useState<'7d' | '30d'>('7d')
  const [trendData, setTrendData] = useState<any[]>([])
  const [trendLoading, setTrendLoading] = useState(false)
  const [hiddenSeries, setHiddenSeries] = useState<{ down?: boolean; up?: boolean }>({})
  const [refreshing, setRefreshing] = useState(false)
  const [activeNotice, setActiveNotice] = useState<any>(null)

  const loadDash = useCallback(async () => {
    try {
      const data = await apiGet('/api/user/dashboard')
      setDash(data || {})
    } catch {}
  }, [])

  const loadTrend = useCallback(async (range: '7d' | '30d') => {
    setTrendLoading(true)
    try {
      const rows = await apiList(`/api/user/stats/traffic?range=${range}`)
      setTrendData(rows)
    } catch {
    } finally {
      setTrendLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadDash()
    void apiList('/api/user/announcements').then(setNotices).catch(() => {})
  }, [loadDash])

  useEffect(() => {
    void loadTrend(trendRange)
  }, [trendRange, loadTrend])

  async function reload() {
    setRefreshing(true)
    try {
      await Promise.all([loadDash(), loadTrend(trendRange)])
    } finally {
      setRefreshing(false)
    }
  }

  function openHelpPage() {
    if (config.help_docs_mode === 'external' && config.help_docs_url) {
      try {
        const u = new URL(config.help_docs_url.trim())
        if (u.protocol === 'http:' || u.protocol === 'https:') {
          window.open(u.href, '_blank', 'noopener,noreferrer')
          return
        }
      } catch {}
    }
    navigate('/help')
  }

  const greeting = useMemo(() => {
    const h = new Date().getHours()
    return h < 6 ? '夜深了' : h < 12 ? '早上好' : h < 14 ? '中午好' : h < 18 ? '下午好' : '晚上好'
  }, [])

  const traffic = dash.traffic || {}
  const metered = (traffic.total || 0) > 0
  const usedPct = pct(traffic.used, traffic.total)
  const ringStroke = !metered
    ? 'var(--muted)'
    : usedPct > 90
      ? 'var(--danger)'
      : usedPct > 70
        ? 'var(--warning)'
        : 'var(--success)'

  const dRingPct = useCountUp(metered ? usedPct : 0, { round: false })
  const dPoints = useCountUp(dash.points || 0, { round: true })
  const ringOffset = metered ? RING_CIRC * (1 - Math.min(usedPct, 100) / 100) : RING_CIRC

  const plans: any[] = dash.plans || []
  const activePlans = plans.filter((p) => p.status === 'active')
  const pausedPlans = plans.filter((p) => p.periodic && p.status === 'exhausted')
  const activeCount = activePlans.length
  const queuedCount = plans.filter((p) => p.status === 'queued').length
  const livePlans = [...activePlans, ...pausedPlans]

  const nextExpiry = useMemo(() => {
    const ts = livePlans.map((p) => p.line_end_at || p.expiry_at).filter((t: number) => t > 0)
    return ts.length ? Math.min(...ts) : null
  }, [livePlans])
  const nextExpiryDays = daysLeft(nextExpiry)

  const planSub = useMemo(() => {
    if (!plans.length) return '还没有套餐，去商城看看'
    if (!activeCount && !pausedPlans.length) return '全部已到期或用尽'
    if (nextExpiry === null) return livePlans.length > 1 ? '均不过期' : '不过期'
    let text = `有效期至 ${fmtDate(nextExpiry)}`
    if (queuedCount) text += `（含排队 ${queuedCount} 份）`
    return text
  }, [plans.length, activeCount, pausedPlans.length, nextExpiry, livePlans.length, queuedCount])

  const alerts = useMemo(() => {
    const out: { key: string; status: 'danger' | 'warning'; text: string; to?: string; action?: string }[] = []
    if (user?.status === 'banned') {
      out.push({ key: 'banned', status: 'danger', text: '账号已被封禁，请联系管理员' })
      return out
    }
    if (plans.length && !activeCount && pausedPlans.length) {
      const r = dash.next_reset_at || Math.min(...pausedPlans.map((p) => p.next_reset_at || Infinity))
      out.push({
        key: 'paused',
        status: 'warning',
        text: Number.isFinite(r) && r > 0 ? `本月流量已用完，${fmtDate(r)} 自动恢复。` : '本月流量已用完。',
        to: '/shop',
        action: '购买流量包',
      })
      return out
    } else if (plans.length && !activeCount) {
      out.push({ key: 'no-active', status: 'warning', text: '套餐已全部到期或用尽。', to: '/shop', action: '去续费' })
    } else if (nextExpiryDays !== null && nextExpiryDays <= 7) {
      out.push({
        key: 'expiring',
        status: 'warning',
        text: `${activeCount > 1 ? '最近一份套餐' : '套餐'}将在 ${Math.max(nextExpiryDays, 0)} 天后到期。`,
        to: '/shop',
        action: '去续费',
      })
    }
    if (metered && (traffic.used || 0) >= traffic.total) {
      out.push({ key: 'exhausted', status: 'warning', text: '流量已用尽。', to: '/shop', action: '购买流量包' })
    }
    return out
  }, [user?.status, plans.length, activeCount, pausedPlans, dash.next_reset_at, nextExpiryDays, metered, traffic.used, traffic.total])

  const trendUp = trendData.reduce((s, d) => s + (d.up || 0), 0)
  const trendDown = trendData.reduce((s, d) => s + (d.down || 0), 0)
  const trendTotal = trendUp + trendDown
  const trendAvg = trendData.length ? trendTotal / trendData.length : 0

  const peakDay = useMemo(() => {
    let best: { date: string; total: number } | null = null
    for (const d of trendData) {
      const total = (d.up || 0) + (d.down || 0)
      if (total > 0 && (!best || total > best.total)) best = { date: (d.date || '').slice(5), total }
    }
    return best
  }, [trendData])

  const chartOption = useMemo<EChartsOption | null>(() => {
    if (!trendData.length) return null
    const isDark = colorMode === 'dark'
    const primaryLine = accent
    const secondaryLine = '#10b981'
    const labelColor = isDark ? '#9ca3af' : '#71717a'
    const gridColor = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.06)'
    const dotBorder = isDark ? '#16161a' : '#ffffff'

    const maxBytes = Math.max(
      1,
      ...trendData.map((d) => (hiddenSeries.down ? 0 : d.down || 0) + (hiddenSeries.up ? 0 : d.up || 0)),
    )
    const KiB = 1024
    const MiB = KiB * 1024
    const GiB = MiB * 1024
    const TiB = GiB * 1024
    const { div, unit } =
      maxBytes >= TiB
        ? { div: TiB, unit: 'TB' }
        : maxBytes >= GiB
          ? { div: GiB, unit: 'GB' }
          : maxBytes >= MiB
            ? { div: MiB, unit: 'MB' }
            : maxBytes >= KiB
              ? { div: KiB, unit: 'KB' }
              : { div: 1, unit: 'B' }

    const showDown = !hiddenSeries.down
    const showUp = !hiddenSeries.up

    return {
      grid: { left: 6, right: 22, top: 14, bottom: 6, containLabel: true },
      tooltip: {
        trigger: 'axis',
        backgroundColor: isDark ? 'rgba(22, 22, 26, 0.94)' : 'rgba(255, 255, 255, 0.96)',
        borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(15,23,42,0.08)',
        borderWidth: 1,
        padding: [10, 12],
        textStyle: { color: isDark ? '#fafafa' : '#18181b', fontSize: 12 },
        axisPointer: {
          type: 'line',
          lineStyle: { color: isDark ? 'rgba(255,255,255,0.18)' : 'rgba(15,23,42,0.18)', type: 'dashed' },
        },
        formatter: (params: any) => {
          const list = Array.isArray(params) ? params : [params]
          const idx = list[0]?.dataIndex ?? 0
          const row = trendData[idx]
          if (!row) return ''
          const up = row.up || 0
          const down = row.down || 0
          const date = String(row.date || '')
          return [
            `<div style="font-weight:600;margin-bottom:6px">${date}</div>`,
            `<div style="display:flex;justify-content:space-between;gap:16px;margin:2px 0"><span style="color:${labelColor}"><span style="display:inline-block;width:7px;height:7px;border-radius:99px;background:${primaryLine};margin-right:6px"></span>下行</span><b>${fmtBytes(down)}</b></div>`,
            `<div style="display:flex;justify-content:space-between;gap:16px;margin:2px 0"><span style="color:${labelColor}"><span style="display:inline-block;width:7px;height:7px;border-radius:99px;background:${secondaryLine};margin-right:6px"></span>上行</span><b>${fmtBytes(up)}</b></div>`,
            `<div style="display:flex;justify-content:space-between;gap:16px;margin-top:6px;padding-top:5px;border-top:1px solid ${gridColor}"><span style="color:${labelColor}">合计</span><b>${fmtBytes(up + down)}</b></div>`,
          ].join('')
        },
      },
      legend: { show: false },
      xAxis: {
        type: 'category',
        boundaryGap: false,
        data: trendData.map((d) => (d.date || '').slice(5)),
        axisLabel: { color: labelColor, fontSize: 11, hideOverlap: true },
        axisLine: { lineStyle: { color: gridColor } },
        axisTick: { show: false },
      },
      yAxis: {
        type: 'value',
        splitNumber: 4,
        splitLine: { lineStyle: { color: gridColor, type: 'dashed' } },
        axisLabel: {
          color: labelColor,
          fontSize: 11,
          formatter: (v: number) => (v === 0 ? '0' : `${Number(v.toFixed(2))} ${unit}`),
        },
      },
      series: [
        ...(showUp
          ? [
              {
                name: '上行',
                type: 'line' as const,
                smooth: 0.4,
                stack: 'total',
                symbol: 'circle',
                symbolSize: 6,
                showSymbol: trendRange === '7d',
                itemStyle: { color: secondaryLine, borderColor: dotBorder, borderWidth: 1.5 },
                lineStyle: { width: 2, color: secondaryLine },
                areaStyle: {
                  color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                    { offset: 0, color: 'rgba(16,185,129,0.28)' },
                    { offset: 1, color: 'rgba(16,185,129,0)' },
                  ]),
                },
                data: trendData.map((d) => Number(((d.up || 0) / div).toFixed(4))),
              },
            ]
          : []),
        ...(showDown
          ? [
              {
                name: '下行',
                type: 'line' as const,
                smooth: 0.4,
                stack: 'total',
                symbol: 'circle',
                symbolSize: 7,
                showSymbol: trendRange === '7d',
                itemStyle: { color: primaryLine, borderColor: dotBorder, borderWidth: 2 },
                lineStyle: { width: 2.5, color: primaryLine },
                areaStyle: {
                  color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                    { offset: 0, color: primaryLine + '44' },
                    { offset: 0.85, color: primaryLine + '0a' },
                    { offset: 1, color: 'rgba(0,0,0,0)' },
                  ]),
                },
                data: trendData.map((d) => Number(((d.down || 0) / div).toFixed(4))),
              },
            ]
          : []),
      ],
    }
  }, [trendData, colorMode, accent, hiddenSeries, trendRange])

  return (
    <div className="flex flex-col gap-5">
      {/* Page Head */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-foreground">控制台</h2>
          <p className="mt-0.5 text-sm text-muted">
            {greeting}，{user?.username}，这里是您的服务概览
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="ghost" isPending={refreshing} onPress={reload}>
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            刷新
          </Button>
          <Button size="sm" variant="secondary" onPress={() => navigate('/sub')}>
            <Link2 className="h-3.5 w-3.5" />
            订阅管理
          </Button>
          <Button size="sm" variant="primary" onPress={() => navigate('/shop')}>
            <ShoppingCart className="h-3.5 w-3.5" />
            去商城
          </Button>
        </div>
      </div>

      {/* Alerts */}
      {alerts.map((a) => (
        <Alert key={a.key} status={a.status}>
          <Alert.Indicator />
          <Alert.Content className="flex flex-row flex-wrap items-center justify-between gap-2">
            <Alert.Description>{a.text}</Alert.Description>
            {a.to ? (
              <Button size="sm" variant="secondary" onPress={() => navigate(a.to!)}>
                {a.action}
              </Button>
            ) : null}
          </Alert.Content>
        </Alert>
      ))}

      {/* Onboarding Strip when no active plans */}
      {!activeCount ? (
        <div className="grid grid-cols-1 gap-2.5 rounded-2xl border border-border bg-surface p-3 lg:grid-cols-4">
          <div className="flex flex-col justify-center px-2">
            <span className="text-sm font-semibold text-foreground">从这里开始</span>
            <span className="mt-0.5 text-xs text-muted">当前没有生效中的套餐，完成下面两步即可使用服务。</span>
          </div>
          {[
            { idx: '1', title: '选择套餐', desc: '对比流量、时长与价格', fn: () => navigate('/shop') },
            { idx: '2', title: '导入订阅', desc: '复制地址或一键打开客户端', fn: () => navigate('/sub') },
            { idx: '?', title: '查看帮助', desc: '安装、连接与常见问题', fn: openHelpPage },
          ].map((step) => (
            <button
              key={step.idx}
              type="button"
              onClick={step.fn}
              className="flex cursor-pointer items-center gap-3 rounded-xl border border-separator bg-surface-secondary/60 px-3 py-2.5 text-left transition-all hover:-translate-y-0.5 hover:border-accent/40 hover:bg-surface"
            >
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-accent-soft text-xs font-bold text-accent-soft-foreground">
                {step.idx}
              </span>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-foreground">{step.title}</div>
                <div className="truncate text-[11px] text-muted">{step.desc}</div>
              </div>
            </button>
          ))}
        </div>
      ) : null}

      {/* KPI Row */}
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <BentoMetricCard
          label="剩余流量"
          value={dash.traffic ? (metered ? fmtBytes(traffic.remaining) : '无额度') : '—'}
          badge={metered && usedPct > 0 ? `已用 ${usedPct}%` : undefined}
          badgeTone={usedPct > 90 ? 'danger' : usedPct > 70 ? 'warning' : 'success'}
          sub={
            metered
              ? `${dash.next_reset_at ? '本月已用' : '已用'} ${fmtBytes(traffic.used)} / ${fmtBytes(traffic.total)}`
              : '还没有可用套餐'
          }
          footer={
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-secondary">
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{ width: `${metered ? usedPct : 0}%`, backgroundColor: ringStroke }}
              />
            </div>
          }
        />
        <BentoMetricCard
          label="生效中套餐"
          value={`${activeCount} 份`}
          badge={queuedCount ? `排队 ${queuedCount}` : undefined}
          badgeTone="accent"
          sub={planSub}
          onClick={() => navigate('/sub')}
        />
        <BentoMetricCard
          label="积分余额"
          value={String(dPoints)}
          sub={`${yuan(dash.points || 0)} · 去商城兑换`}
          onClick={() => navigate('/shop')}
        />
        <BentoMetricCard
          label={`${trendRange === '30d' ? '近 30 天' : '近 7 天'}用量`}
          value={fmtBytes(trendTotal)}
          sub={`日均 ${fmtBytes(trendAvg)}`}
        />
      </section>

      {/* Latest Announcements */}
      {notices.length > 0 ? (
        <SectionCard
          title="最新公告"
          extra={
            <Button size="sm" variant="ghost" onPress={() => navigate('/notices')}>
              查看全部
            </Button>
          }
          bodyClassName="divide-y divide-separator p-0"
        >
          {notices.slice(0, 3).map((n) => (
            <button
              key={n.id}
              type="button"
              onClick={() => setActiveNotice(n)}
              className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-secondary/60"
            >
              <div className="flex min-w-0 items-center gap-2">
                <span className="truncate text-sm font-medium text-foreground">{n.title}</span>
                {n.pinned ? <Chip size="sm" variant="soft" color="warning">置顶</Chip> : null}
              </div>
              <span className="shrink-0 text-xs text-muted tabular-nums">{fmtDate(n.created_at)}</span>
            </button>
          ))}
        </SectionCard>
      ) : null}

      {/* Main Split: Usage Ring + Traffic Trend */}
      <div className="grid grid-cols-1 items-stretch gap-3 lg:grid-cols-4">
        <SectionCard title="流量用量" className="h-full lg:col-span-1" bodyClassName="flex flex-col justify-between p-4">
          <div className="flex flex-col items-center pt-1">
            <div className="relative h-36 w-36">
              <svg viewBox="0 0 140 140" className="h-full w-full -rotate-90">
                <circle cx="70" cy="70" r="56" fill="none" stroke="var(--surface-secondary)" strokeWidth="12" />
                <circle
                  cx="70"
                  cy="70"
                  r="56"
                  fill="none"
                  stroke={ringStroke}
                  strokeWidth="12"
                  strokeLinecap="round"
                  strokeDasharray={RING_CIRC}
                  strokeDashoffset={ringOffset}
                  className="transition-all duration-700 ease-out"
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                {metered ? (
                  <>
                    <span className="text-2xl font-bold text-foreground tabular-nums">
                      {dRingPct.toFixed(dRingPct >= 100 ? 0 : 1)}
                      <span className="ml-0.5 text-sm font-medium text-muted">%</span>
                    </span>
                    <span className="text-[11px] text-muted">已使用</span>
                  </>
                ) : (
                  <>
                    <span className="text-2xl font-bold text-muted">—</span>
                    <span className="text-[11px] text-muted">暂无额度</span>
                  </>
                )}
              </div>
            </div>

            {metered ? (
              <div className="mt-4 w-full space-y-1.5 rounded-xl border border-separator bg-surface-secondary/55 px-3 py-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-muted">已使用</span>
                  <span className="font-semibold text-foreground tabular-nums">{fmtBytes(traffic.used)}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted">总额度</span>
                  <span className="font-semibold text-foreground tabular-nums">{fmtBytes(traffic.total)}</span>
                </div>
              </div>
            ) : (
              <div className="mt-3 text-center text-xs text-muted">去商城选购套餐</div>
            )}
          </div>

          <div className="mt-auto flex w-full flex-col gap-2 pt-3">
            <Button variant="secondary" fullWidth onPress={() => navigate('/sub')}>
              <Link2 className="h-4 w-4" />
              管理订阅
            </Button>
            <Button variant="outline" fullWidth onPress={() => navigate('/orders')}>
              <Receipt className="h-4 w-4" />
              订单记录
            </Button>
          </div>
        </SectionCard>

        <SectionCard
          title="流量趋势"
          className="h-full lg:col-span-3"
          bodyClassName="flex flex-col justify-between p-4"
          extra={
            <div role="group" aria-label="趋势时间范围" className="flex items-center gap-0.5 rounded-full bg-default p-0.5">
              {(['7d', '30d'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  aria-pressed={trendRange === r}
                  onClick={() => setTrendRange(r)}
                  className={`cursor-pointer rounded-full px-3 py-0.5 text-xs font-medium transition-colors ${
                    trendRange === r ? 'bg-segment text-segment-foreground shadow-xs' : 'text-muted hover:text-foreground'
                  }`}
                >
                  {r === '7d' ? '7 天' : '30 天'}
                </button>
              ))}
            </div>
          }
        >
          {trendData.length > 0 ? (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  aria-pressed={!hiddenSeries.down}
                  onClick={() => setHiddenSeries((s) => ({ ...s, down: !s.down }))}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border px-2.5 py-1 transition-opacity ${
                    hiddenSeries.down ? 'opacity-40' : 'bg-surface-secondary/50'
                  }`}
                >
                  <span className="h-2 w-2 rounded-full bg-accent" />
                  <span className="text-muted">下行</span>
                  <b className="text-foreground tabular-nums">{fmtBytes(trendDown)}</b>
                </button>
                <button
                  type="button"
                  aria-pressed={!hiddenSeries.up}
                  onClick={() => setHiddenSeries((s) => ({ ...s, up: !s.up }))}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border px-2.5 py-1 transition-opacity ${
                    hiddenSeries.up ? 'opacity-40' : 'bg-surface-secondary/50'
                  }`}
                >
                  <span className="h-2 w-2 rounded-full bg-success" />
                  <span className="text-muted">上行</span>
                  <b className="text-foreground tabular-nums">{fmtBytes(trendUp)}</b>
                </button>
                <span className="inline-flex items-center gap-1.5 px-1 text-muted">
                  合计 <b className="text-foreground tabular-nums">{fmtBytes(trendTotal)}</b>
                </span>
              </div>
              {peakDay ? (
                <span className="rounded-full bg-surface-secondary/60 px-2.5 py-1 text-muted">
                  峰值 {peakDay.date} · <b className="text-foreground tabular-nums">{fmtBytes(peakDay.total)}</b>
                </span>
              ) : null}
            </div>
          ) : null}

          {trendLoading ? (
            <div className="flex h-64 items-center justify-center">
              <Spinner />
            </div>
          ) : chartOption ? (
            <EChartBox option={chartOption} style={{ height: 248 }} />
          ) : (
            <div className="flex h-64 items-center justify-center text-xs text-muted">暂无流量数据</div>
          )}
        </SectionCard>
      </div>

      {/* Announcement Modal */}
      <Modal isOpen={!!activeNotice} onOpenChange={(open) => !open && setActiveNotice(null)}>
        <Modal.Backdrop variant="blur">
          <Modal.Container size="lg" placement="center">
            <Modal.Dialog className="border border-border bg-overlay shadow-overlay">
              <Modal.CloseTrigger />
              <Modal.Header>
                <Modal.Heading className="text-base font-bold text-foreground">
                  {activeNotice?.title}
                </Modal.Heading>
                {activeNotice ? (
                  <p className="text-xs text-muted">{fmtDate(activeNotice.created_at)}</p>
                ) : null}
              </Modal.Header>
              <Modal.Body className="pb-6">
                <div
                  className="qz-md"
                  dangerouslySetInnerHTML={{ __html: mdToHtml(activeNotice?.content || '') }}
                />
              </Modal.Body>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>
    </div>
  )
}
