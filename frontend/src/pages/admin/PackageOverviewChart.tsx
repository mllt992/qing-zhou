import { useState } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown, Table2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { FilterChoices } from '@/components/shared/FilterChoices'
import { CategoryBars } from '@/components/shared/ChartAxes'
import { EmptyState } from '@/components/shared/EmptyState'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { fmtBytes } from '@/utils/format'

export type PackageOverviewRow = {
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

type Metric = 'traffic' | 'orders' | 'revenue'
const dimensions: ReadonlyArray<readonly [Metric, string]> = [['traffic', '流量'], ['orders', '订单'], ['revenue', '积分收入']]
const missing: Record<Metric, string> = { traffic: '暂无套餐流量', orders: '暂无套餐订单', revenue: '暂无积分收入' }
const leadingCount = 5
const numeric = (n: number | undefined): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0
const formatMetric = (metric: Metric, value?: number) => !numeric(value) ? '—' : metric === 'traffic' ? fmtBytes(value) : value.toLocaleString('zh-CN') + (metric === 'orders' ? ' 单' : ' 积分')

const percent = (value?: number | string) => typeof value === 'number' ? (100 * value).toLocaleString('zh-CN', { maximumFractionDigits: 1 }) + '%' : '—'
const columns = [
  ['name', '套餐'], ['traffic', '累计流量'], ['orders', '订单'], ['revenue', '积分收入'],
  ['revenuePct', '收入占比'], ['holders', '持有人'], ['active_buckets', '生效/总份额'],
  ['avg', '份均用量'], ['quotaPct', '用量占比'], ['expiring_7d', '7 天到期'],
] as const
type Column = typeof columns[number][0]
function tableValue(row: PackageOverviewRow, col: Column, totalRevenue: number): number | string | undefined {
  const ratio = (a?: number, b?: number) => numeric(a) && numeric(b) && b > 0 ? a / b : undefined
  if (col === 'avg') return ratio(row.traffic, row.buckets)
  if (col === 'quotaPct') return ratio(row.traffic, row.quota)
  if (col === 'revenuePct') return ratio(row.revenue, totalRevenue)
  return row[col]
}

export function PackageOverviewChart({ rows, onViewUsers }: { rows: PackageOverviewRow[]; onViewUsers?: (packageId: number) => void }) {
  const [metric, setMetric] = useState<Metric>('traffic')
  const [order, setOrder] = useState<{ key: Column; desc: boolean }>({ key: 'traffic', desc: true })
  const [all, setAll] = useState(false)
  const [detailOpen, setDetailOpen] = useState(false)
  const visible = rows.filter(row => row.enabled === true)
  const totalRevenue = rows.reduce((sum, row) => sum + (numeric(row.revenue) ? row.revenue : 0), 0)
  if (!rows.length) return <EmptyState title="暂无在售套餐" />
  const displayRows = [...(all || !visible.length ? rows : visible)].sort((a, b) => {
    const x = tableValue(a, order.key, totalRevenue), y = tableValue(b, order.key, totalRevenue)
    if (x == null) return y == null ? a.package_id - b.package_id : 1
    if (y == null) return -1
    const cmp = typeof x === 'string' && typeof y === 'string' ? x.localeCompare(y, 'zh-CN') : Number(x) - Number(y)
    return (order.desc ? -cmp : cmp) || a.package_id - b.package_id
  })

  const ranked = [...visible].sort((a, b) => (numeric(b[metric]) ? b[metric]! : -1) - (numeric(a[metric]) ? a[metric]! : -1) || a.package_id - b.package_id)
  const top = ranked.filter(row => numeric(row[metric]) && row[metric]! > 0).slice(0, leadingCount)
  const max = top[0]?.[metric] ?? 0
  const label = dimensions.find(([key]) => key === metric)?.[1] ?? '流量'

  return <div className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <FilterChoices label="套餐排行指标" value={metric} options={dimensions} onChange={setMetric} />
      <Dialog open={detailOpen} onOpenChange={setDetailOpen}>
        <DialogTrigger asChild><Button variant="ghost" size="sm" className="h-9 shrink-0"><Table2 aria-hidden="true" /> 明细</Button></DialogTrigger>
        <DialogContent className="max-w-5xl">
          <DialogHeader><DialogTitle>{all || !visible.length ? '套餐统计明细' : '在售套餐统计明细'}</DialogTitle><DialogDescription>收入占比按全部套餐历史收入计算，含已下架套餐的历史收入。</DialogDescription></DialogHeader>
          {visible.length > 0 && visible.length < rows.length && <label className="flex items-center gap-2 text-xs"><Checkbox checked={all} onCheckedChange={v => setAll(v === true)} />包含已下架套餐</label>}
          <div className="min-w-0 overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-xs tabular-nums">
              <thead className="bg-muted/60"><tr>{columns.map(([key, label]) => {
                const selected = order.key === key
                const Icon = selected ? order.desc ? ArrowDown : ArrowUp : ArrowUpDown
                return <th scope="col" aria-sort={selected ? order.desc ? 'descending' : 'ascending' : 'none'} className="whitespace-nowrap px-2 py-2 font-medium" key={key}>
                  <button className="flex items-center gap-1 rounded hover:text-primary" type="button" onClick={() => setOrder(old => ({ key, desc: old.key === key ? !old.desc : key !== 'name' }))}>{label}<Icon aria-hidden="true" className="size-3" /></button>
                </th>
              })}{onViewUsers && <th scope="col" className="px-2">操作</th>}</tr></thead>
              <tbody className="divide-y divide-border">{displayRows.map(row => <tr key={row.package_id}>
                <th scope="row" className="max-w-44 break-words px-2 py-2 font-medium">{row.name}{row.enabled !== true && <span className="block text-muted-foreground">已下架</span>}</th>
                <td className="whitespace-nowrap px-2">{formatMetric('traffic', row.traffic)}</td>
                <td className="whitespace-nowrap px-2">{formatMetric('orders', row.orders)}</td>
                <td className="whitespace-nowrap px-2">{formatMetric('revenue', row.revenue)}</td>
                <td className="px-2">{percent(tableValue(row, 'revenuePct', totalRevenue))}</td>
                <td className="px-2">{row.holders ?? ''}</td>
                <td className="px-2">{row.buckets !== undefined && `${row.active_buckets ?? '未知'} / ${row.buckets}`}</td>
                <td className="whitespace-nowrap px-2">{formatMetric('traffic', tableValue(row, 'avg', totalRevenue) as number | undefined)}</td>
                <td className="px-2">{row.quota !== undefined && percent(tableValue(row, 'quotaPct', totalRevenue))}</td>
                <td className="px-2">{row.expiring_7d ?? ''}</td>
                {onViewUsers && <td className="whitespace-nowrap px-2">{row.package_id > 0 && <Button type="button" size="sm" variant="ghost" aria-label={`查看 ${row.name} 用户`} onClick={() => { setDetailOpen(false); onViewUsers(row.package_id) }}>看用户</Button>}</td>}
              </tr>)}</tbody>
            </table>
          </div>
        </DialogContent>
      </Dialog>
    </div>
    {max > 0 ? <CategoryBars label={`在售套餐${label}排行`} category="套餐" valueLabel={label}
      unit={metric === 'traffic' ? 'bytes' : metric === 'orders' ? '单' : '积分'}
      rows={top.map(row=>({name:row.name, value:row[metric]!, text:formatMetric(metric,row[metric])}))} /> : <EmptyState className="py-5" title={visible.length ? missing[metric] : '暂无在售套餐'} description="有对应记录后会自动显示排行。" />}
    {ranked.length > top.length && top.length > 0 && <p className="text-[11px] text-muted-foreground">显示前 {top.length} 项，其余在明细中查看。</p>}
  </div>
}
