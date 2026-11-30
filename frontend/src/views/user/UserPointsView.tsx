/**
 * [INPUT]: depends on react, react-router-dom, echarts, Button/Spinner from @heroui/react, PointRedeemCard, PaginationBar, BentoMetricCard/SectionCard, useCountUp, EChartBox, useThemeStore, useAuthStore, apiGet, fmtDateTime/yuan
 * [OUTPUT]: exports UserPointsView (/points) points ledger, voucher redemption, and flow analytics view
 * [POS]: user point balance, voucher redemption, income/expense ECharts, and ledger explorer
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type * as echarts from 'echarts'
import { Button, Spinner } from '@heroui/react'
import { ArrowDownLeft, ArrowUpRight, Search } from 'lucide-react'
import { apiGet } from '@/api/client'
import { PaginationBar } from '@/components/PaginationBar'
import { PointRedeemCard } from '@/components/PointRedeemCard'
import { BentoMetricCard, SectionCard } from '@/components/ui/ReuiBlocks'
import { useCountUp } from '@/hooks/useCountUp'
import { EChartBox } from '@/hooks/useECharts'
import { useAuthStore } from '@/stores/auth'
import { useThemeStore } from '@/stores/theme'
import { fmtDateTime, yuan } from '@/utils/format'

const TYPE_LABEL: Record<string, string> = {
  admin_recharge: '管理员充值',
  purchase: '购买消费',
  signup_bonus: '注册赠送',
  redeem: '兑换码到账',
  refund: '退款',
  adjust: '调整',
  admin_grant: '管理员赠送',
}

export function UserPointsView() {
  const navigate = useNavigate()
  const authUser = useAuthStore((s) => s.user)
  const colorMode = useThemeStore((s) => s.colorMode)
  const accent = useThemeStore((s) => s.accent)

  const [txs, setTxs] = useState<any[]>([])
  const [balance, setBalance] = useState(authUser?.points || 0)
  const [loading, setLoading] = useState(false)

  const [dirFilter, setDirFilter] = useState<'all' | 'in' | 'out'>('all')
  const [typeSel, setTypeSel] = useState('')
  const [kw, setKw] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(18)

  const reloadPoints = useCallback(async () => {
    setLoading(true)
    try {
      const data = await apiGet<any>('/api/user/points')
      setTxs(Array.isArray(data?.transactions) ? data.transactions : [])
      setBalance(data?.balance ?? useAuthStore.getState().user?.points ?? 0)
    } catch {
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void reloadPoints()
  }, [reloadPoints])

  useEffect(() => {
    setPage(1)
  }, [dirFilter, typeSel, kw, pageSize])

  const txItems = useMemo(
    () => txs.map((t) => ({ ...t, label: TYPE_LABEL[t.type] || t.type || '其他' })),
    [txs],
  )

  const typeOptions = useMemo(() => {
    const map = new Map<string, string>()
    for (const t of txs) {
      const k = t.type || ''
      if (!map.has(k)) map.set(k, TYPE_LABEL[k] || k || '其他')
    }
    return [...map.entries()].map(([value, label]) => ({ value, label }))
  }, [txs])

  const filtered = useMemo(() => {
    const q = kw.trim().toLowerCase()
    return txItems.filter((t) => {
      if (dirFilter === 'in' && !(t.amount > 0)) return false
      if (dirFilter === 'out' && !(t.amount < 0)) return false
      if (typeSel && (t.type || '') !== typeSel) return false
      if (q && !(t.note || '').toLowerCase().includes(q) && !(t.label || '').toLowerCase().includes(q)) return false
      return true
    })
  }, [txItems, dirFilter, typeSel, kw])

  const pagedTxs = useMemo(() => {
    const start = (page - 1) * pageSize
    return filtered.slice(start, start + pageSize)
  }, [filtered, page, pageSize])

  const income = useMemo(() => txItems.filter((t) => t.amount > 0).reduce((s, t) => s + t.amount, 0), [txItems])
  const expense = useMemo(
    () => Math.abs(txItems.filter((t) => t.amount < 0).reduce((s, t) => s + t.amount, 0)),
    [txItems],
  )
  const incomeCount = useMemo(() => txItems.filter((t) => t.amount > 0).length, [txItems])
  const expenseCount = useMemo(() => txItems.filter((t) => t.amount < 0).length, [txItems])

  const { in7, out7, net7 } = useMemo(() => {
    const cutoff = Math.floor(Date.now() / 1000) - 7 * 86400
    let ni = 0
    let no = 0
    for (const t of txs) {
      if ((t.created_at || 0) < cutoff) continue
      if (t.amount > 0) ni += t.amount
      else no += Math.abs(t.amount)
    }
    return { in7: ni, out7: no, net7: ni - no }
  }, [txs])

  const dBalance = useCountUp(Math.round(balance))
  const dIncome = useCountUp(Math.round(income))
  const dExpense = useCountUp(Math.round(expense))
  const dNet7 = useCountUp(Math.round(net7))

  const pieOption = useMemo<echarts.EChartsOption>(() => {
    const isDark = colorMode === 'dark'
    const textMuted = isDark ? '#94a3b8' : '#64748b'
    const borderCol = isDark ? '#13151d' : '#ffffff'
    const palette = ['#34d399', accent, '#fbbf24', '#f87171', '#8b5cf6', '#38bdf8']

    const map = new Map<string, number>()
    for (const t of txs) {
      if (!t.amount) continue
      const k = TYPE_LABEL[t.type] || t.type || '其他'
      map.set(k, (map.get(k) || 0) + Math.abs(t.amount))
    }
    const data = [...map.entries()]
      .map(([name, value], i) => ({ name, value, itemStyle: { color: palette[i % palette.length] } }))
      .sort((a, b) => b.value - a.value)

    if (!data.length) {
      return {
        title: { text: '暂无数据', left: 'center', top: 'center', textStyle: { color: textMuted, fontSize: 13, fontWeight: 400 } },
        series: [],
      }
    }
    return {
      tooltip: {
        trigger: 'item',
        backgroundColor: isDark ? 'rgba(19, 21, 29, 0.94)' : 'rgba(255, 255, 255, 0.96)',
        borderColor: isDark ? 'rgba(255,255,255,0.1)' : '#e2e8f0',
        textStyle: { color: isDark ? '#f8fafc' : '#0f172a', fontSize: 12 },
        formatter: (p: any) => `${p.name}<br/>${p.value} 积分 (${p.percent}%)`,
      },
      legend: {
        type: 'scroll',
        orient: 'vertical',
        right: 4,
        top: 'center',
        textStyle: { color: textMuted, fontSize: 11 },
        itemWidth: 9,
        itemHeight: 9,
        icon: 'roundRect',
      },
      series: [
        {
          type: 'pie',
          radius: ['46%', '72%'],
          center: ['36%', '50%'],
          avoidLabelOverlap: true,
          itemStyle: { borderColor: borderCol, borderWidth: 2 },
          label: { show: false },
          labelLine: { show: false },
          data,
        },
      ],
    }
  }, [txs, colorMode, accent])

  const barOption = useMemo<echarts.EChartsOption>(() => {
    const isDark = colorMode === 'dark'
    const textMuted = isDark ? '#94a3b8' : '#64748b'
    const splitCol = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.06)'
    const pad = (n: number) => String(n).padStart(2, '0')
    const days: { key: string; label: string; net: number; up: number; down: number }[] = []
    const dayIdx = new Map<string, number>()
    const now = new Date()
    now.setHours(0, 0, 0, 0)
    for (let i = 29; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 86400000)
      const key = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
      dayIdx.set(key, days.length)
      days.push({ key, label: `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, net: 0, up: 0, down: 0 })
    }
    for (const t of txs) {
      const d = new Date((t.created_at || 0) * 1000)
      const key = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
      const i = dayIdx.get(key)
      if (i === undefined) continue
      if (t.amount > 0) days[i].up += t.amount
      else days[i].down += Math.abs(t.amount)
      days[i].net = days[i].up - days[i].down
    }
    const hasData = days.some((d) => d.net !== 0)
    return {
      grid: { left: 8, right: 12, top: 20, bottom: 4, containLabel: true },
      title: !hasData
        ? { text: '近 30 天暂无收支', left: 'center', top: 'center', textStyle: { color: textMuted, fontSize: 13, fontWeight: 400 } }
        : undefined,
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: isDark ? 'rgba(19, 21, 29, 0.94)' : 'rgba(255, 255, 255, 0.96)',
        borderColor: isDark ? 'rgba(255,255,255,0.1)' : '#e2e8f0',
        textStyle: { color: isDark ? '#f8fafc' : '#0f172a', fontSize: 12 },
        formatter: (ps: any) => {
          const item = Array.isArray(ps) ? ps[0] : ps
          if (!item) return ''
          const d = days[item.dataIndex]
          return `${d.label}<br/>收入 +${d.up}<br/>支出 -${d.down}<br/><b>净额 ${d.net >= 0 ? '+' : ''}${d.net}</b>`
        },
      },
      xAxis: {
        type: 'category',
        data: days.map((d) => d.label),
        axisLine: { lineStyle: { color: splitCol } },
        axisTick: { show: false },
        axisLabel: { color: textMuted, fontSize: 11 },
      },
      yAxis: {
        type: 'value',
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: textMuted, fontSize: 11 },
        splitLine: { lineStyle: { color: splitCol } },
      },
      series: hasData
        ? [
            {
              type: 'bar',
              barMaxWidth: 10,
              data: days.map((d) => ({
                value: d.net,
                itemStyle: {
                  color: d.net >= 0 ? '#34d399' : '#f87171',
                  borderRadius: d.net >= 0 ? [4, 4, 0, 0] : [0, 0, 4, 4],
                },
              })),
            },
          ]
        : [],
    }
  }, [txs, colorMode])

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-foreground">积分明细</h1>
        <p className="mt-1 text-xs text-muted">收支一目了然，实时掌握积分动向</p>
      </div>

      <PointRedeemCard onRedeemed={() => void reloadPoints()} />

      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <BentoMetricCard label="当前积分" value={String(dBalance)} sub={yuan(balance)} />
        <BentoMetricCard
          label="累计收入"
          value={String(dIncome)}
          sub={`${incomeCount} 笔入账`}
          badgeTone="success"
          badge="入账"
        />
        <BentoMetricCard
          label="累计支出"
          value={String(dExpense)}
          sub={`${expenseCount} 笔消费`}
          badgeTone="warning"
          badge="消费"
        />
        <BentoMetricCard
          label="近 7 天净增"
          value={`${dNet7 > 0 ? '+' : ''}${dNet7}`}
          sub={`入账 ${in7} / 支出 ${out7}`}
          badgeTone={net7 >= 0 ? 'success' : 'danger'}
          badge={net7 >= 0 ? '净增' : '净减'}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <SectionCard title="收支构成" subtitle="按类型统计">
          <EChartBox option={pieOption} style={{ height: 240 }} />
        </SectionCard>
        <SectionCard title="近 30 天趋势" subtitle="每日收支净额">
          <EChartBox option={barOption} style={{ height: 240 }} />
        </SectionCard>
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        <div className="inline-flex rounded-xl border border-border bg-surface-secondary/70 p-0.5">
          {(
            [
              { id: 'all', label: '全部' },
              { id: 'in', label: '收入' },
              { id: 'out', label: '支出' },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setDirFilter(f.id)}
              className={`cursor-pointer rounded-lg px-3 py-1 text-xs font-medium transition-colors ${
                dirFilter === f.id
                  ? 'bg-segment text-segment-foreground shadow-xs'
                  : 'text-muted hover:text-foreground'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <select
          aria-label="按类型筛选"
          value={typeSel}
          onChange={(e) => setTypeSel(e.target.value)}
          className="h-8 rounded-xl border border-field-border bg-field-background px-2.5 text-xs text-field-foreground outline-none focus:border-accent"
        >
          <option value="">全部类型</option>
          {typeOptions.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>

        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
          <input
            type="text"
            value={kw}
            onChange={(e) => setKw(e.target.value)}
            placeholder="搜索备注"
            className="h-8 w-44 rounded-xl border border-field-border bg-field-background pr-2.5 pl-8 text-xs text-field-foreground outline-none focus:border-accent"
          />
        </div>

        <span className="ml-auto text-xs text-muted tabular-nums">共 {filtered.length} 笔</span>
      </div>

      {loading ? (
        <div className="flex justify-center py-12">
          <Spinner />
        </div>
      ) : filtered.length ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {pagedTxs.map((t) => {
              const isIn = t.amount > 0
              return (
                <div
                  key={t.id}
                  className="flex items-start gap-3 rounded-2xl border border-border bg-surface px-4 py-3 shadow-surface transition-all hover:border-accent/35"
                >
                  <div
                    className={`grid h-8 w-8 shrink-0 place-items-center rounded-xl ${
                      isIn ? 'bg-success/15 text-success' : 'bg-danger/15 text-danger'
                    }`}
                  >
                    {isIn ? <ArrowUpRight className="h-4 w-4" /> : <ArrowDownLeft className="h-4 w-4" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold text-foreground">{t.label}</div>
                    <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted">
                      <span className="tabular-nums">{fmtDateTime(t.created_at)}</span>
                      {t.note ? <span className="truncate">{t.note}</span> : null}
                    </div>
                  </div>
                  <div className="shrink-0 text-right tabular-nums">
                    <div className={`text-sm font-bold ${isIn ? 'text-success' : 'text-danger'}`}>
                      {(isIn ? '+' : '') + t.amount}
                    </div>
                    <div className="mt-0.5 text-[11px] text-muted">余额 {t.balance_after}</div>
                  </div>
                </div>
              )
            })}
          </div>

          {filtered.length > pageSize ? (
            <PaginationBar
              total={filtered.length}
              page={page}
              pageSize={pageSize}
              pageSizes={[18, 36, 72]}
              unit="笔"
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
            />
          ) : null}
        </div>
      ) : (
        <div className="rounded-2xl border border-border bg-surface p-10 text-center shadow-surface">
          <div className="text-sm font-semibold text-foreground">
            {txs.length ? '没有符合条件的明细' : '还没有积分收支记录'}
          </div>
          <p className="mt-1.5 text-xs text-muted">
            {txs.length
              ? '当前筛选组合未命中记录，可清除条件查看全部明细。'
              : '充值、赠送、购买与退款都会在这里保留余额快照。'}
          </p>
          <div className="mt-4">
            {txs.length ? (
              <Button
                size="sm"
                variant="secondary"
                onPress={() => {
                  setDirFilter('all')
                  setTypeSel('')
                  setKw('')
                }}
              >
                清除筛选
              </Button>
            ) : (
              <Button size="sm" variant="primary" onPress={() => navigate('/shop')}>
                查看积分商城
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
