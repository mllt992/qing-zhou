import { AdminUpstreamOverview56 } from "./AdminUpstreamOverview56"
import { useEffect, useMemo, useRef, useState } from 'react'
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
import { UserAnalysis, type OverviewRange } from './UserAnalysis'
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
  buckets?: number
  holders?: number
  active_buckets?: number
  quota?: number
  expiring_7d?: number
}

type Dimension = 'users' | 'packages' | 'nodes' | 'machines'
type Period = '7d' | '30d' | '90d' | 'all' | 'custom'
interface UsageDay { date: string; up: number; down: number }
interface UsageTotal { user_id: number; username: string; package_id: number; package_name: string; up: number; down: number }
interface UsageReport {
  mode: 'window' | 'lifetime'
  from: string
  to: string
  coverage: { first: string; last: string }
  by_user: UsageTotal[]
  by_package: UsageTotal[]
  series: Array<{ user_id: number; username: string; days: UsageDay[] }>
  total_series: UsageDay[]
}
interface MachineUsageResponse {
  report: { up: number; down: number; coverage_start: number; coverage_end: number; days: UsageDay[] }
  from: number
  to: number
  retention_days: number
}
interface LogicalNodeUsageResponse {
  from: string
  to: string
  retention_days: number
  truncated: boolean
  report: { nodes: Array<{ id: number; name: string; up: number; down: number }>; days: UsageDay[]; coverage_first: string; coverage_last: string; unmapped_samples: number }
}
interface UsageRow { id: number; name: string; up: number; down: number; total: number; unallocated?: boolean }
interface Line { name: string; days: UsageDay[] }
interface UsageView { rows: UsageRow[]; lines: Line[]; daily: UsageDay[]; range: string; coverage: string; note?: string }
const joinDate = (from?: string, to?: string) => `${from || '起点未设'} 至 ${to || '统计当前日'}`
const usageOptions = (values: Array<{ id: number; name?: string; username?: string }>) =>
  values.map((item) => ({ value: String(item.id), label: item.username || item.name || `#${item.id}` }))
const seriesColor = ['#4a6779', '#816858', '#657c6d', '#856671', '#596887', '#776e42']
function summarize(rows: UsageRow[]) {
  return rows.reduce((total, row) => ({ up: total.up + row.up, down: total.down + row.down }), { up: 0, down: 0 })
}
function aggregatePackages(list: UsageTotal[]): UsageRow[] {
  const totals = new Map<number, UsageRow>()
  for (const rec of list) {
    const r = totals.get(rec.package_id) || {
      id: rec.package_id, name: rec.package_name || `#${rec.package_id}`, up: 0, down: 0, total: 0, unallocated: rec.package_id === -1,
    }
    r.up += Number(rec.up)
    r.down += Number(rec.down)
    r.total = r.up + r.down
    totals.set(r.id, r)
  }
  return [...totals.values()]
}
function addRecordedDays(lines: Line[]): UsageDay[] {
  const totals = new Map<string, UsageDay>()
  for (const line of lines) for (const d of line.days) {
    const day = totals.get(d.date) ?? { date: d.date, up: 0, down: 0 }
    day.up += Number(d.up)
    day.down += Number(d.down)
    totals.set(d.date, day)
  }
  return [...totals.values()].sort((a, b) => a.date.localeCompare(b.date))
}
function AnalysisChart({ lines }: { lines: Line[] }) {
  const dates = [...new Set(lines.flatMap((line) => line.days.map((day) => day.date)))].sort()
  if (!dates.length) return <p className="py-3 text-xs text-muted-foreground">暂无逐日记录。</p>
  const time = (value: string) => Date.parse(value + 'T00:00:00Z')
  const origin = time(dates[0])
  const span = Math.max(86_400_000, time(dates[dates.length - 1]) - origin)
  const peak = lines.reduce((max, line) => line.days.reduce((m, d) => Math.max(m, Number(d.up) + Number(d.down)), max), 1)
  return <div className="space-y-1">
    <div className="text-xs text-muted-foreground">流量（{fmtBytes(peak)}）</div>
    <svg viewBox="0 0 700 110" preserveAspectRatio="none" className="h-28 w-full" role="img" aria-label="已记录每日流量对比">
      {[10, 55, 100].map((y) => <path key={y} d={`M 4 ${y} H 696`} fill="none" stroke="var(--border)" />)}
      {lines.map((line, i) => {
        const days = [...line.days].sort((a, b) => a.date.localeCompare(b.date))
        return <g key={line.name} aria-label={line.name} style={{ color: seriesColor[i % seriesColor.length] }}>
          {days.map((day, j) => {
            const x = 8 + (time(day.date) - origin) / span * 684
            const y = 100 - (Number(day.up) + Number(day.down)) / peak * 88
            const prev = days[j - 1]
            return <g key={day.date}>
              {prev && time(day.date) - time(prev.date) === 86_400_000 && <line x1={8 + (time(prev.date) - origin) / span * 684} y1={100 - (Number(prev.up) + Number(prev.down)) / peak * 88} x2={x} y2={y} stroke="currentColor" strokeWidth="1.8" vectorEffect="non-scaling-stroke" />}
              <circle cx={x} cy={y} r={2.4} fill="currentColor"><title>{`${line.name} · ${day.date} · ${fmtBytes(Number(day.up) + Number(day.down))}`}</title></circle>
            </g>
          })}
        </g>
      })}
    </svg>
    <div className="flex justify-between text-xs text-muted-foreground"><span>{dates[0]}</span><span>{dates[dates.length - 1]}</span></div>
    <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs">{lines.map((line, i) => <li key={line.name} className="inline-flex items-center gap-1"><span className="size-2 rounded-sm" style={{ backgroundColor: seriesColor[i % seriesColor.length] }} aria-hidden="true" />{line.name}</li>)}</ul>
  </div>
}
export function AdminOverview() {
  const navigate = useNavigate()
  const [tab, setTab] = useState<'overview' | 'analysis' | 'user'>('overview')
  const [ovRange, setOvRange] = useState<OverviewRange>('7d')
  const [overviewRange, setOverviewRange] = useState<OverviewRange>()
  const [overview, setOverview] = useState<OverviewStats | null>(null)
  const [pkgStats, setPkgStats] = useState<PackageStat[]>([])
  const [dist, setDist] = useState<Record<string, number>>({})
  const [trafficSeries, setTrafficSeries] = useState<Array<{ date: string; up: number; down: number }>>([])
  const [monitorSummary, setMonitorSummary] = useState<{ total: number; online: number }>({ total: 0, online: 0 })
  const [alerts, setAlerts] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [userRefresh, setUserRefresh] = useState(0)
  const [packageError, setPackageError] = useState(false)
  const loadSequence = useRef(0)

  // 用量分析筛选
  const [period, setPeriod] = useState<Period>('30d')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [keyword, setKeyword] = useState('')
  const [selectedUsers, setSelectedUsers] = useState<string[]>([])
  const [selectedMachines, setSelectedMachines] = useState<string[]>([])
  const [selectedPackages, setSelectedPackages] = useState<string[]>([])
  const [dimension, setDimension] = useState<Dimension>('users')

  const [userOpts, setUserOpts] = useState<MultiOption[]>([])
  const [machineOpts, setMachineOpts] = useState<MultiOption[]>([])
  const [packageOpts, setPackageOpts] = useState<MultiOption[]>([])
  const [usageView, setUsageView] = useState<UsageView | null>(null)
  const [usageError, setUsageError] = useState('')
  const [usageRetry, setUsageRetry] = useState(0)
  const [usageSort, setUsageSort] = useState<'total' | 'up' | 'down'>('total')
  const [usageLoading, setUsageLoading] = useState(false)

  const loadOverview = async (r: OverviewRange = ovRange) => {
    const seq = ++loadSequence.current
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
        apiList<{ id: number; username: string }>('/api/admin/stats/usage/users?limit=500'),
        apiList<any>('/api/admin/servers'),
        apiList<{ id: number; name: string }>('/api/admin/stats/usage/packages'),
      ])
      if (seq !== loadSequence.current) return
      if (ov.status === 'fulfilled') { setOverview(ov.value || {}); setOverviewRange(r) }
      else throw ov.reason
      setPackageError(pkgs.status !== 'fulfilled')
      setPkgStats(pkgs.status === 'fulfilled' ? pkgs.value : [])
      setDist(distRes.status === 'fulfilled' ? distRes.value?.distribution ?? {} : {})
      setTrafficSeries(trRes.status === 'fulfilled' ? trRes.value : [])
      if (monSrvs.status === 'fulfilled') {
        const list = monSrvs.value
        setMonitorSummary({
          total: list.length,
          online: list.filter((s: any) => s.status === 'online').length,
        })
      }
      if (al.status === 'fulfilled') setAlerts(al.value)
      if (us.status === 'fulfilled') {
        setUserOpts(usageOptions(us.value))
      }
      if (srvs.status === 'fulfilled') {
        const machines = srvs.value.map((s: any) => ({ value: String(s.id), label: s.name }))
        const local = monSrvs.status === 'fulfilled' ? monSrvs.value.find((s: any) => s.id === 0 && s.local) : undefined
        if (local && !machines.some((m: MultiOption) => m.value === '0')) machines.unshift({ value: '0', label: local.name || '面板本机' })
        setMachineOpts(machines)
      }
      if (pkgList.status === 'fulfilled') {
        setPackageOpts(usageOptions(pkgList.value))
      }
    } catch (e: any) {
      if (seq === loadSequence.current) setError(e?.message || '加载运营工作台失败')
    } finally {
      if (seq === loadSequence.current) setLoading(false)
    }
  }

  const usageLimitation = period === 'custom' && (!startDate || !endDate || startDate > endDate)
    ? '请选择有效的起止日期，结束日期不能早于开始日期。'
    : dimension === 'nodes' && (selectedMachines.length || selectedPackages.length)
      ? '节点采样不支持机器或套餐交叉筛选。清除机器和套餐筛选后再查看节点。'
      : dimension === 'nodes' && period === 'all'
        ? '节点采样只保留最近 90 天，请选择具体时间段。'
      : dimension === 'machines' && (period !== '7d' && period !== '30d')
        ? '机器逐用户采样目前只支持近 7 天、近 30 天，请切换时间范围。'
        : dimension === 'machines' && (selectedUsers.length || selectedPackages.length)
          ? '机器统计目前不支持与用户或套餐筛选做交集，清除此两项后再查看机器。'
          : dimension !== 'machines' && selectedMachines.length
              ? '机器采样不等于业务扣量。清除机器筛选后可查看用户或套餐统计。'
              : selectedUsers.length > 100 || selectedPackages.length > 100
                ? '一次最多比较 100 个用户或套餐，请缩小选项范围。'
                : ''

  useEffect(() => {
    loadOverview(ovRange)
    return () => { loadSequence.current++ }
  }, [ovRange]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (tab !== 'analysis' || usageLimitation) return
    const request = new AbortController()
    const options = { signal: request.signal }
    setUsageLoading(true)
    setUsageView(null)
    setUsageError('')
    const run = async (): Promise<UsageView> => {
      if (dimension === 'nodes') {
        const params = new URLSearchParams({ preset: period })
        if (period === 'custom') { params.set('from', startDate); params.set('to', endDate) }
        if (selectedUsers.length) params.set('users', selectedUsers.join(','))
        const response = await apiGet<LogicalNodeUsageResponse>(`/api/admin/stats/usage/nodes?${params}`, options)
        const report = response?.report
        if (!Array.isArray(report?.nodes) || !Array.isArray(report.days)) throw new Error('节点接口未返回完整采样数据')
        return {
          rows: report.nodes.map((node) => ({ ...node, total: Number(node.up) + Number(node.down) })),
          lines: [{ name: '已识别节点采样合计', days: report.days }],
          daily: report.days,
          range: joinDate(response.from, response.to),
          coverage: `UTC；原始记录保留 ${response.retention_days} 天。${report.coverage_first ? `有记录的首末日：${joinDate(report.coverage_first, report.coverage_last)}。` : '此范围内暂无已识别节点采样。'}`,
          note: [response.truncated ? '所选日期已裁到保留范围。' : '', report.unmapped_samples > 0 ? `另有 ${report.unmapped_samples} 条入口采样无法归到节点，未计入。` : ''].filter(Boolean).join(' '),
        }
      }
      if (dimension === 'machines') {
        const all = selectedMachines.length === 0
        const names = new Map(machineOpts.map(item => [item.value, item.label]))
        let ids = selectedMachines
        if (all) {
          const list = await apiList<{id:number;name:string}>('/api/admin/servers', options)
          ids = list.filter(s => Number.isSafeInteger(s.id) && s.id >= 0).map(s => {
            const id = String(s.id)
            names.set(id, s.name || `#${id}`)
            return id
          })
          if (names.has('0') && !ids.includes('0')) ids.unshift('0')
          ids = [...new Set(ids)]
        }
        if (!ids.length) return { rows: [], lines: [], daily: [], range: period === '7d' ? '近 7 天' : '近 30 天', coverage: '暂无已配置、可供比较的机器。' }
        const rows: UsageRow[] = []
        const recordedLines: Line[] = []
        let firstResponse: MachineUsageResponse | undefined
        let failed = 0
        let noSamples = 0
        const dayOf = (value: number) => new Date(value * 1000).toLocaleDateString('sv-SE')
        for (let offset=0; offset<ids.length && !request.signal.aborted; offset+=4) {
          const batch = ids.slice(offset,offset+4)
          const settled = await Promise.allSettled(batch.map(id => {
            const params = new URLSearchParams({ server: id, days: period === '7d' ? '7' : '30' })
            return apiGet<MachineUsageResponse>(`/api/admin/stats/usage/machine?${params}`, options)
          }))
          settled.forEach((res,i) => {
            if (res.status !== 'fulfilled' || !res.value?.report) { failed++; return }
            const { report } = res.value
            firstResponse ||= res.value
            if (!report.coverage_start) { noSamples++; return }
            const up = Number(report.up), down = Number(report.down)
            if (!Number.isFinite(up) || !Number.isFinite(down)) { failed++; return }
            const id = batch[i], name = names.get(id) || `#${id}`
            rows.push({ id: Number(id), name, up, down, total: up + down })
            recordedLines.push({ name, days: report.days || [] })
          })
        }
        if (!firstResponse || failed === ids.length) throw new Error('读取机器用量失败，请重试')
        const daily = addRecordedDays(recordedLines)
        const aggregate = recordedLines.length > 6
        return {
          rows, lines: aggregate ? [{ name: '已采样机器合计', days: daily }] : recordedLines, daily,
          range: joinDate(dayOf(firstResponse.from), dayOf(firstResponse.to)),
          coverage: `机器用户归因采样保留 ${firstResponse.retention_days} 天，不是网卡或厂商计费数据。`,
          note: [all ? `已查询全部 ${ids.length} 台机器` : '', failed ? `${failed} 台读取失败，未计入合计` : '', noSamples ? `${noSamples} 台无采样，不按零计` : '', aggregate ? '曲线显示已采样机器合计，排行榜保留每台机器' : ''].filter(Boolean).join('；'),
        }
      }

      const params = new URLSearchParams({ preset: period === 'all' ? 'total' : period })
      if (period === 'custom') { params.set('from', startDate); params.set('to', endDate) }
      if (selectedUsers.length) params.set('users', selectedUsers.join(','))
      if (selectedPackages.length) params.set('packages', selectedPackages.join(','))
      const report = await apiGet<UsageReport>(`/api/admin/stats/usage?${params}`, options)
      if (!report || !Array.isArray(report.by_user) || !Array.isArray(report.by_package) || !Array.isArray(report.total_series)) {
        throw new Error('用量接口未返回完整报表')
      }
      const rows = dimension === 'users'
        ? report.by_user.map((r) => ({ id: r.user_id, name: r.username || `#${r.user_id}`, up: Number(r.up), down: Number(r.down), total: Number(r.up) + Number(r.down) }))
        : aggregatePackages(report.by_package)
      let lines: Line[] = [{ name: '筛选范围合计', days: report.total_series }]
      let note: string | undefined
      if (dimension === 'users' && selectedUsers.length) {
        const series = (report.series || []).filter((line) => selectedUsers.includes(String(line.user_id))).slice(0, 6)
        if (series.length) lines = series.map((line) => ({ name: line.username || `#${line.user_id}`, days: line.days }))
        if (selectedUsers.length > 6) note = '曲线最多显示前 6 位有记录的用户，排行保留全部筛选结果。'
      }
      if (dimension === 'packages' && selectedPackages.length > 1 && selectedPackages.length <= 6) {
        const perPlan = await Promise.allSettled(selectedPackages.map((id) => {
          const one = new URLSearchParams(params)
          one.set('packages', id)
          return apiGet<UsageReport>(`/api/admin/stats/usage?${one}`, options)
        }))
        const planLines = perPlan.flatMap((result, i) => result.status === 'fulfilled' && Array.isArray(result.value?.total_series)
          ? [{ name: packageOpts.find((option) => option.value === selectedPackages[i])?.label || `#${selectedPackages[i]}`, days: result.value.total_series }] : [])
        if (planLines.length) lines = planLines
        if (planLines.length !== selectedPackages.length) note = '部分套餐曲线读取失败，排行仍显示服务端汇总结果。'
      } else if (dimension === 'packages' && selectedPackages.length > 6) {
        note = '选中超过 6 个套餐时绘制合计曲线，排行保留全部筛选结果。'
      }
      const coverage = report.coverage?.first && report.coverage?.last
        ? `逐日记录覆盖：${joinDate(report.coverage.first, report.coverage.last)}；缺采样不按零计。按服务端统计日。`
        : '暂无逐日记录覆盖信息。'
      return { rows, lines, daily: report.total_series, range: report.mode === 'lifetime' ? '累计扣量；曲线仅显示已有逐日记录' : joinDate(report.from, report.to), coverage, note }
    }
    void run().then((data) => {
      if (!request.signal.aborted) setUsageView(data)
    }).catch((e: unknown) => {
      if (!request.signal.aborted) setUsageError(e instanceof Error ? e.message : '读取用量失败')
    }).finally(() => {
      if (!request.signal.aborted) setUsageLoading(false)
    })
    return () => request.abort()
  }, [tab, period, startDate, endDate, selectedUsers, selectedMachines, selectedPackages, dimension, usageLimitation, usageRetry, machineOpts, packageOpts])

  const filteredUsage = useMemo(() => {
    const words = keyword.trim().normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean)
    return [...(usageView?.rows || [])].filter((r) => words.every((word) => r.name.normalize('NFKC').toLowerCase().includes(word)))
      .sort((a, b) => b[usageSort] - a[usageSort] || a.name.localeCompare(b.name))
  }, [usageView, keyword, usageSort])

  const resetFilters = () => {
    setPeriod('30d')
    setStartDate('')
    setEndDate('')
    setKeyword('')
    setSelectedUsers([])
    setSelectedMachines([])
    setSelectedPackages([])
    setUsageSort('total')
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
            {(['7d', '14d', '30d', '90d'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setOvRange(r)}
                aria-pressed={ovRange === r}
                className={`rounded px-2 py-1 font-medium ${
                  ovRange === r ? 'bg-card text-foreground shadow-xs' : 'text-muted-foreground'
                }`}
              >
                近 {r.slice(0,-1)} 天
              </button>
            ))}
          </div>
          <Button variant="outline" size="sm" onClick={() => { if (tab === 'user') setUserRefresh(v=>v+1); else loadOverview(ovRange) }}>
            <RefreshCw className="h-3.5 w-3.5" /> 刷新
          </Button>
        </div>
      </div>

      <Tabs value={tab} onValueChange={(v) => setTab(v as any)}>
        <TabsList>
          <TabsTrigger value="overview">总览</TabsTrigger>
          <TabsTrigger value="analysis">用量分析</TabsTrigger>
          <TabsTrigger value="user">用户分析</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="space-y-4">
          <AdminUpstreamOverview56 />
          {error ? <ErrorState message={error} onRetry={()=>loadOverview(ovRange)} /> : overviewRange !== ovRange ? <LoadingState text="加载所选时段数据…" /> : <>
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
                <span>近 {ovRange.slice(0,-1)} 天流量</span>
                <Activity className="h-4 w-4" />
              </div>
              <div className="mt-2 text-xl font-semibold tabular-nums">
                {fmtBytes(periodTraffic)}
              </div>
              <div className="mt-1.5 text-xs text-muted-foreground tabular-nums">
                累计 {fmtBytes(overview?.total_traffic ?? 0)}（上传 {fmtBytes(sumUp)} / 下载 {fmtBytes(sumDown)}）
              </div>
            </Card>

            <Card className="p-4">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>近 {ovRange.slice(0,-1)} 天积分收入</span>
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
                  <CardTitle>上下行流量趋势（近 {ovRange.slice(0,-1)} 天）</CardTitle>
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
                {packageError ? <ErrorState message="读取套餐经营统计失败" onRetry={()=>loadOverview(ovRange)} /> : pkgStats.length > 0 ? (() => {
                  const totalRevenue = pkgStats.reduce((sum,p) => sum + (p.revenue ?? 0), 0)
                  return (
                    <div className="space-y-3 text-xs">
                      {pkgStats.map((p) => {
                        const pct = totalRevenue > 0 && p.revenue != null ? p.revenue / totalRevenue * 100 : null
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
                            <p className="text-muted-foreground">收入占比：{pct == null ? '—' : pct.toLocaleString('zh-CN',{maximumFractionDigits:1}) + '%'} · 份均用量：{p.buckets && p.traffic != null ? fmtBytes(p.traffic / p.buckets) : '—'}</p>
                            {pct != null && <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
                              <div className="h-full rounded-full bg-foreground/75" style={{ width: `${Math.min(100,Math.max(0,pct))}%` }} />
                            </div>}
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
          </>}
        </TabsContent>

        <TabsContent value="user">
          <UserAnalysis range={ovRange} packages={packageOpts} refresh={userRefresh} />
        </TabsContent>
        <TabsContent value="analysis" className="space-y-4">
          <Card className="p-4">
            <div className="ops88-filters">
              <div className="ops88-field ops88-period">
                <span className="font-medium text-muted-foreground">时间范围</span>
                <Select aria-label="时间范围" value={period} onChange={(e) => setPeriod(e.target.value as Period)}>
                  <option value="7d">近 7 天</option>
                  <option value="30d">近 30 天</option>
                  <option value="90d">近 90 天</option>
                  <option value="all">累计</option>
                  <option value="custom">自定义</option>
                </Select>
              </div>

              {period === 'custom' && (
                <>
                  <div className="ops88-field ops88-date">
                    <span className="font-medium text-muted-foreground">开始日期</span>
                    <Input type="date" aria-label="开始日期" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
                  </div>
                  <div className="ops88-field ops88-date">
                    <span className="font-medium text-muted-foreground">结束日期</span>
                    <Input type="date" aria-label="结束日期" min={startDate || undefined} value={endDate} onChange={(e) => setEndDate(e.target.value)} />
                  </div>
                </>
              )}

              <MultiSelectFilter label="用户" options={userOpts} selected={selectedUsers} onChange={setSelectedUsers} />
              <MultiSelectFilter label="机器" options={machineOpts} selected={selectedMachines} onChange={setSelectedMachines} />
              <MultiSelectFilter label="套餐" options={packageOpts} selected={selectedPackages} onChange={setSelectedPackages} />

              <div className="ops88-field ops88-keyword">
                <span className="font-medium text-muted-foreground">关键词</span>
                <Input type="search" aria-label="关键词" value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="过滤当前排行榜…" />
              </div>

              <Button variant="outline" size="default" className="ops88-reset" onClick={resetFilters}>
                <RotateCcw className="h-3.5 w-3.5" /> 重置
              </Button>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
              <div className="flex items-center gap-1 rounded-md border border-border bg-muted/60 p-0.5 text-xs">
                {(
                  [
                    ['users', '按用户'],
                    ['packages', '按套餐'],
                    ['nodes', '按节点'],
                    ['machines', '按机器'],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={dimension === k}
                    onClick={() => { setDimension(k); setUsageSort('total') }}
                    className={`rounded px-2.5 py-1 font-medium ${
                      dimension === k ? 'bg-card text-foreground shadow-xs' : 'text-muted-foreground'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <span className="text-[11px] text-muted-foreground">
                口径说明：{dimension === 'nodes' ? '只统计带逻辑节点标识的入口采样，不含中转或落地重复流量，不等于节点总量或业务扣量。' : '用户扣量按业务口径计量，不叠加中转与落地机器逐跳消耗'}
              </span>
            </div>
          </Card>

          {usageLimitation ? (
            <Card className="p-4"><p role="status" className="text-sm">{usageLimitation}</p></Card>
          ) : usageLoading ? (
            <LoadingState text="正在汇总用量…" />
          ) : usageError ? (
            <ErrorState message={usageError} onRetry={() => setUsageRetry((v) => v + 1)} />
          ) : usageView && (
            <>
              <Card className="space-y-3 p-4">
                <div>
                  <h2 className="text-sm font-semibold">流量指标与对比趋势</h2>
                  <p className="text-xs text-muted-foreground">{usageView.range}。{usageView.coverage}</p>
                </div>
                {usageView.note && <p className="text-xs text-muted-foreground" role="status">{usageView.note}</p>}
                {usageView.rows.length === 0 && usageView.daily.length === 0 ? <EmptyState title="当前范围暂无统计记录" description="无记录不等于零流量。" /> : (() => {
                  const { up, down } = summarize(usageView.rows)
                  const peak = usageView.daily.reduce<UsageDay | undefined>((max, d) => !max || Number(d.up) + Number(d.down) > Number(max.up) + Number(max.down) ? d : max, undefined)
                  return <>
                    <dl className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-5">
                      {[
                        ['总流量', fmtBytes(up + down)],
                        ['上行', fmtBytes(up)],
                        ['下行', fmtBytes(down)],
                        ['有记录日均', usageView.daily.length ? fmtBytes(usageView.daily.reduce((acc, d) => acc + Number(d.up) + Number(d.down), 0) / usageView.daily.length) : '—'],
                        ['已记录单日峰值', peak ? `${fmtBytes(Number(peak.up) + Number(peak.down))} · ${peak.date}` : '—'],
                      ].map(([name, value]) => <div key={name} className="min-w-0 rounded-md bg-muted/40 p-2"><dt className="text-muted-foreground">{name}</dt><dd className="mt-0.5 break-words font-semibold tabular-nums">{value}</dd></div>)}
                    </dl>
                    <AnalysisChart lines={usageView.lines} />
                  </>
                })()}
              </Card>
              <Card className="min-w-0 p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold">用量排行</h2>
                  <Select aria-label="排行排序" className="w-32" value={usageSort} onChange={(e) => setUsageSort(e.target.value as 'total' | 'up' | 'down')}>
                    <option value="total">按总流量</option><option value="up">按上行</option><option value="down">按下行</option>
                  </Select>
                </div>
                {filteredUsage.length === 0 ? <EmptyState title="当前筛选条件下暂无流量记录" description="可放宽时间范围或清除筛选条件重试。" /> :
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[430px] border-collapse text-left text-xs">
                      <thead><tr className="border-b border-border bg-muted/60 text-muted-foreground">
                        <th className="px-3 py-2.5 font-medium">对象</th>
                        <th className="px-3 py-2.5 text-right font-medium">上行</th>
                        <th className="px-3 py-2.5 text-right font-medium">下行</th>
                        <th className="px-3 py-2.5 text-right font-medium">{dimension === 'machines' || dimension === 'nodes' ? '采样合计' : '业务扣量'}</th>
                      </tr></thead>
                      <tbody className="divide-y divide-border">
                        {filteredUsage.map((row) => <tr key={row.id} className="hover:bg-muted/30">
                          <td className="px-3 py-2.5 font-medium">{row.name}{row.unallocated && <Badge variant="warn" className="ml-2">未归因</Badge>}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{fmtBytes(row.up)}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{fmtBytes(row.down)}</td>
                          <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{fmtBytes(row.total)}</td>
                        </tr>)}
                      </tbody>
                    </table>
                  </div>}
              </Card>
            </>
          )}
        </TabsContent>
      </Tabs>
    </div>
  )
}
