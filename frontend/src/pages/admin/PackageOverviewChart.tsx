import { useState } from 'react'
import { Table2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { FilterChoices } from '@/components/shared/FilterChoices'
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
}

type Metric = 'traffic' | 'orders' | 'revenue'
const dimensions: ReadonlyArray<readonly [Metric, string]> = [['traffic', '流量'], ['orders', '订单'], ['revenue', '积分收入']]
const missing: Record<Metric, string> = { traffic: '暂无套餐流量', orders: '暂无套餐订单', revenue: '暂无积分收入' }
const leadingCount = 5
const numeric = (n: number | undefined): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0
const formatMetric = (metric: Metric, value?: number) => !numeric(value) ? '—' : metric === 'traffic' ? fmtBytes(value) : value.toLocaleString('zh-CN') + (metric === 'orders' ? ' 单' : ' 积分')

export function PackageOverviewChart({ rows }: { rows: PackageOverviewRow[] }) {
  const [metric, setMetric] = useState<Metric>('traffic')
  const visible = rows.filter(row => row.enabled === true)
  const totalRevenue = rows.reduce((sum, row) => sum + (numeric(row.revenue) ? row.revenue : 0), 0)
  if (!visible.length) return <EmptyState title="暂无在售套餐" description={rows.length ? '历史收入和订单仍计入统计。' : undefined} />

  const ranked = [...visible].sort((a, b) => (numeric(b[metric]) ? b[metric]! : -1) - (numeric(a[metric]) ? a[metric]! : -1) || a.package_id - b.package_id)
  const top = ranked.filter(row => numeric(row[metric]) && row[metric]! > 0).slice(0, leadingCount)
  const max = top[0]?.[metric] ?? 0
  const label = dimensions.find(([key]) => key === metric)?.[1] ?? '流量'

  return <div className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <FilterChoices label="套餐排行指标" value={metric} options={dimensions} onChange={setMetric} />
      <Dialog>
        <DialogTrigger asChild><Button variant="ghost" size="sm" className="h-9 shrink-0"><Table2 aria-hidden="true" /> 明细</Button></DialogTrigger>
        <DialogContent className="max-w-3xl">
          <DialogHeader><DialogTitle>在售套餐统计明细</DialogTitle><DialogDescription>收入占比按全部套餐历史收入计算，含已下架套餐的历史收入。</DialogDescription></DialogHeader>
          <div className="min-w-0 overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-xs tabular-nums">
              <thead className="bg-muted/60"><tr>{['套餐','累计流量','订单','积分收入','收入占比','份均用量'].map(col=><th scope="col" className="px-2 py-2 font-medium" key={col}>{col}</th>)}</tr></thead>
              <tbody className="divide-y divide-border">{ranked.map(row=>{
                const pct = totalRevenue > 0 && numeric(row.revenue) ? row.revenue / totalRevenue * 100 : null
                return <tr key={row.package_id}>
                  <th scope="row" className="max-w-44 break-words px-2 py-2 font-medium">{row.name}</th>
                  <td className="px-2 whitespace-nowrap">{formatMetric('traffic',row.traffic)}</td>
                  <td className="px-2 whitespace-nowrap">{formatMetric('orders',row.orders)}</td>
                  <td className="px-2 whitespace-nowrap">{formatMetric('revenue',row.revenue)}</td>
                  <td className="px-2">{pct === null ? '—' : pct.toLocaleString('zh-CN',{maximumFractionDigits:1})+'%'}</td>
                  <td className="px-2 whitespace-nowrap">{numeric(row.traffic) && numeric(row.buckets) && row.buckets > 0 ? fmtBytes(row.traffic / row.buckets) : '—'}</td>
                </tr>
              })}</tbody>
            </table>
          </div>
        </DialogContent>
      </Dialog>
    </div>
    {max > 0 ? <ol aria-label={`在售套餐${label}排行`} className="space-y-2.5">
      {top.map(row => <li key={row.package_id} className="grid min-w-0 gap-1">
        <div className="flex min-w-0 items-center justify-between gap-3 text-xs">
          <span className="min-w-0 truncate font-medium" title={row.name}>{row.name}</span>
          <strong className="shrink-0 font-semibold tabular-nums">{formatMetric(metric,row[metric])}</strong>
        </div>
        <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-primary/80" style={{width:`${(row[metric]!/max)*100}%`}} />
        </div>
      </li>)}
    </ol> : <EmptyState className="py-5" title={missing[metric]} description="有对应记录后会自动显示排行。" />}
    {ranked.length > top.length && top.length > 0 && <p className="text-[11px] text-muted-foreground">显示前 {top.length} 项，其余在明细中查看。</p>}
  </div>
}
