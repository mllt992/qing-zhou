/**
 * [INPUT]: depends on react, @heroui/react, apiGet/apiList, ReuiBlocks, EChartBox, OverviewCharts, useThemeStore, format utils
 * [OUTPUT]: exports AdminOverviewView admin analytics console (/admin)
 * [POS]: flagship admin analytics dashboard covering KPI sparklines, traffic/revenue trends, package breakdown, and user drill-down
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Tabs } from '@heroui/react'
import { apiGet, apiList } from '@/api/client'
import { BentoMetricCard, SectionCard } from '@/components/ui/ReuiBlocks'
import { appToast } from '@/components/ui/ToastProvider'
import { EChartBox } from '@/hooks/useECharts'
import { useThemeStore } from '@/stores/theme'
import { fmtBytes, timeAgo } from '@/utils/format'
import {
  buildBarsOption,
  buildStackedTrafficOption,
  PackageAnalysisTab,
  UserAnalysisTab,
  type UserFilterState,
} from './admin-overview/OverviewCharts'

const RANGES = [
  { v: '7d', l: '7天', days: 7 },
  { v: '14d', l: '14天', days: 14 },
  { v: '30d', l: '30天', days: 30 },
  { v: '90d', l: '90天', days: 90 },
] as const

function pctDelta(cur: number, prev: number): number | null {
  if (!prev) return null
  return ((cur - prev) / prev) * 100
}

export function AdminOverviewView() {
  const colorMode = useThemeStore((s) => s.colorMode)
  const accent = useThemeStore((s) => s.accent)
  const isDark = colorMode === 'dark'

  const [range, setRange] = useState<'7d' | '14d' | '30d' | '90d'>('14d')
  const [tab, setTab] = useState('trend')
  const [showOnline, setShowOnline] = useState(false)

  const [ov, setOv] = useState<any>({})
  const [onlineUsers, setOnlineUsers] = useState<any[]>([])
  const [trafficData, setTrafficData] = useState<any[]>([])
  const [revenueData, setRevenueData] = useState<any[]>([])
  const [regData, setRegData] = useState<any[]>([])
  const [dist, setDist] = useState<any>({})
  const [packages, setPackages] = useState<any[]>([])

  const [filters, setFilters] = useState<UserFilterState>({
    q: '',
    status: '',
    package_id: '',
    expiry: '',
    online: false,
    sort: 'range_traffic',
    desc: true,
  })
  const [users, setUsers] = useState<any[]>([])
  const [userTotal, setUserTotal] = useState(0)
  const [loadingUsers, setLoadingUsers] = useState(false)
  const [page, setPage] = useState(0)
  const pageSize = 20

  const days = RANGES.find((r) => r.v === range)?.days || 14

  const loadUsers = useCallback(
    async (f: UserFilterState, pNum: number) => {
      setLoadingUsers(true)
      const params = new URLSearchParams({
        range,
        sort: f.sort,
        desc: f.desc ? '1' : '0',
        limit: String(pageSize),
        offset: String(pNum * pageSize),
      })
      if (f.q) params.set('q', f.q)
      if (f.status) params.set('status', f.status)
      if (f.package_id) params.set('package_id', f.package_id)
      if (f.expiry) params.set('expiry', f.expiry)
      if (f.online) params.set('online', '1')
      try {
        const d = await apiGet<any>('/api/admin/stats/users?' + params.toString())
        setUsers(d?.rows || [])
        setUserTotal(d?.total || 0)
      } catch (err: any) {
        appToast.error(err?.message || '加载用户分析失败')
      } finally {
        setLoadingUsers(false)
      }
    },
    [range],
  )

  useEffect(() => {
    let alive = true
    ;(async () => {
      await Promise.all([
        apiGet<any>(`/api/admin/stats/overview?range=${range}`)
          .then((d) => {
            if (!alive) return
            setOv(d || {})
            setOnlineUsers(d?.online_users || [])
          })
          .catch(() => {}),
        apiList(`/api/admin/stats/traffic?range=${range}`)
          .then((rows) => alive && setTrafficData(rows))
          .catch(() => {}),
        apiGet<any>(`/api/admin/stats/distribution?range=${range}`)
          .then((d) => {
            if (!alive) return
            setDist(d?.distribution || {})
            setRevenueData(d?.revenue || [])
            setRegData(d?.registration || [])
          })
          .catch(() => {}),
        apiList('/api/admin/stats/packages')
          .then((rows) => alive && setPackages(rows))
          .catch(() => {}),
      ])
    })()
    return () => {
      alive = false
    }
  }, [range])

  useEffect(() => {
    const t = setTimeout(() => {
      void loadUsers(filters, page)
    }, filters.q ? 250 : 0)
    return () => clearTimeout(t)
  }, [filters, page, loadUsers])

  const sumUp = trafficData.reduce((s, d) => s + (d.up || 0), 0)
  const sumDown = trafficData.reduce((s, d) => s + (d.down || 0), 0)

  const period = ov.period || {}
  const prevPeriod = ov.period_prev || {}
  const upDownSpark = trafficData.map((d) => (d.up || 0) + (d.down || 0))

  const primaryChartColor = accent
  const trafficOption = useMemo(
    () => buildStackedTrafficOption(trafficData, isDark, primaryChartColor),
    [trafficData, isDark, primaryChartColor],
  )
  const revenueOption = useMemo(
    () =>
      buildBarsOption(
        revenueData,
        [
          { name: '发行', key: 'a', color: '#34d399' },
          { name: '消费', key: 'b', color: primaryChartColor },
        ],
        isDark,
      ),
    [revenueData, isDark, primaryChartColor],
  )
  const regOption = useMemo(
    () => buildBarsOption(regData, [{ name: '新增', key: 'a', color: primaryChartColor }], isDark),
    [regData, isDark, primaryChartColor],
  )

  const distItems = [
    { key: 'active', label: '正常', value: dist.status_active || 0, cls: 'text-success', filter: { status: 'active' } },
    { key: 'banned', label: '封禁', value: dist.status_banned || 0, cls: 'text-danger', filter: { status: 'banned' } },
    { key: 'exp7', label: '7天内到期', value: dist.expire_7d || 0, cls: 'text-warning', filter: { expiry: 'expiring_7d' } },
    { key: 'exp30', label: '30天内到期', value: dist.expire_30d || 0, cls: 'text-warning', filter: {} },
    { key: 'expired', label: '已过期', value: dist.expired || 0, cls: 'text-muted', filter: { expiry: 'expired' } },
  ]

  function drillUsers(patch: Partial<UserFilterState>) {
    setPage(0)
    setFilters({
      q: '',
      status: '',
      package_id: '',
      expiry: '',
      online: false,
      sort: 'range_traffic',
      desc: true,
      ...patch,
    })
    setTab('user')
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Head + Range Toggle */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-foreground">管理概览</h2>
          <p className="mt-0.5 text-sm text-muted">系统运营指标、套餐收入与用户流量分布</p>
        </div>
        <div className="flex items-center gap-1 rounded-full border border-border bg-surface p-1">
          {RANGES.map((r) => (
            <button
              key={r.v}
              type="button"
              onClick={() => setRange(r.v)}
              className={`shrink-0 cursor-pointer rounded-full px-3 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                range === r.v
                  ? 'bg-accent text-accent-foreground'
                  : 'text-muted hover:text-foreground'
              }`}
            >
              {r.l}
            </button>
          ))}
        </div>
      </div>

      {/* KPI Row */}
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <BentoMetricCard
          label={`${days}天流量`}
          value={fmtBytes(period.traffic)}
          delta={pctDelta(period.traffic || 0, prevPeriod.traffic || 0)}
          sub={`累计 ${fmtBytes(ov.total_traffic)}`}
          spark={upDownSpark}
          sparkColor={primaryChartColor}
        />
        <BentoMetricCard
          label="当前在线"
          value={String(ov.online || 0)}
          badge="点击展开"
          badgeTone="success"
          sub={`总用户 ${ov.total_users || 0} · 已开通 ${ov.active_users || 0}`}
          onClick={() => setShowOnline((v) => !v)}
        />
        <BentoMetricCard
          label={`${days}天新增`}
          value={String(period.new_users || 0)}
          delta={pctDelta(period.new_users || 0, prevPeriod.new_users || 0)}
          sub={`今日新增 ${ov.new_today || 0}`}
          spark={regData.map((d) => d.a || 0)}
          sparkColor="#34d399"
        />
        <BentoMetricCard
          label={`${days}天收入`}
          value={`${period.revenue || 0} 积分`}
          delta={pctDelta(period.revenue || 0, prevPeriod.revenue || 0)}
          sub={`${period.orders || 0} 笔订单 · 在售 ${ov.packages_on || 0}`}
          spark={revenueData.map((d) => d.b || 0)}
          sparkColor="#fbbf24"
        />
      </section>

      {/* Online Users Strip */}
      {showOnline ? (
        <SectionCard title="当前在线用户" subtitle={`${onlineUsers.length} 人活跃`}>
          {onlineUsers.length === 0 ? (
            <div className="py-4 text-center text-xs text-muted">当前无人在线</div>
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-4">
              {onlineUsers.map((u) => (
                <div
                  key={u.name}
                  className="flex items-center justify-between gap-2 rounded-lg bg-surface-secondary/60 px-3 py-2 text-xs"
                >
                  <span className="flex min-w-0 items-center gap-2 font-medium text-foreground">
                    <span className="h-2 w-2 shrink-0 rounded-full bg-success" />
                    <span className="truncate">{u.name}</span>
                  </span>
                  <span className="shrink-0 text-[11px] text-muted">{timeAgo(u.value)}</span>
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      ) : null}

      {/* Main Analytics Tabs */}
      <Tabs selectedKey={tab} onSelectionChange={(k) => setTab(String(k))} className="w-full">
        <Tabs.ListContainer className="w-fit max-w-full rounded-full">
          <Tabs.List aria-label="概览分析模块" className="w-max min-w-0 items-center gap-1">
            <Tabs.Tab id="trend" className="w-auto shrink-0 px-4 whitespace-nowrap">
              趋势
              <Tabs.Indicator />
            </Tabs.Tab>
            <Tabs.Tab id="package" className="w-auto shrink-0 px-4 whitespace-nowrap">
              套餐分析
              <Tabs.Indicator />
            </Tabs.Tab>
            <Tabs.Tab id="user" className="w-auto shrink-0 px-4 whitespace-nowrap">
              用户分析
              <Tabs.Indicator />
            </Tabs.Tab>
          </Tabs.List>
        </Tabs.ListContainer>

        <Tabs.Panel id="trend" className="pt-4">
          <div className="flex flex-col gap-4">
            <SectionCard
              title="流量趋势"
              subtitle={`近 ${days} 天 · 上行 ${fmtBytes(sumUp)} / 下行 ${fmtBytes(sumDown)}`}
            >
              <EChartBox option={trafficOption} style={{ height: 280 }} />
            </SectionCard>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <SectionCard title="积分收支" subtitle={`近 ${days} 天`}>
                <EChartBox option={revenueOption} style={{ height: 240 }} />
              </SectionCard>
              <SectionCard title="新增注册" subtitle={`近 ${days} 天`}>
                <EChartBox option={regOption} style={{ height: 240 }} />
              </SectionCard>
            </div>

            <SectionCard title="用户状态分布" subtitle="点任意一项跳转到「用户分析」并套用筛选">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                {distItems.map((d) => (
                  <button
                    key={d.key}
                    type="button"
                    onClick={() => drillUsers(d.filter)}
                    className="flex cursor-pointer flex-col items-center gap-1 rounded-xl border border-separator bg-surface-secondary/50 px-3 py-3 transition-all hover:-translate-y-0.5 hover:border-accent/40 hover:bg-surface"
                  >
                    <span className={`text-2xl font-bold tabular-nums ${d.cls}`}>{d.value}</span>
                    <span className="text-xs text-muted">{d.label}</span>
                  </button>
                ))}
              </div>
            </SectionCard>
          </div>
        </Tabs.Panel>

        <Tabs.Panel id="package" className="pt-4">
          <PackageAnalysisTab
            packages={packages}
            isDark={isDark}
            onDrillUsers={(pkgId) => drillUsers({ package_id: String(pkgId) })}
          />
        </Tabs.Panel>

        <Tabs.Panel id="user" className="pt-4">
          <UserAnalysisTab
            days={days}
            range={range}
            isDark={isDark}
            filters={filters}
            onFiltersChange={(next) => {
              setPage(0)
              setFilters(next)
            }}
            users={users}
            total={userTotal}
            loading={loadingUsers}
            page={page}
            pageSize={pageSize}
            onPageChange={setPage}
            packages={packages}
          />
        </Tabs.Panel>
      </Tabs>
    </div>
  )
}
