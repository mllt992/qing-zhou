import { chartDay, TimeChart } from '@/components/shared/ChartAxes'
import { FilterChoices } from '@/components/shared/FilterChoices'
import { Fragment, useEffect, useState } from 'react'
import { Layers3 } from 'lucide-react'
import { apiGet, apiList } from '@/api'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Checkbox } from '@/components/ui/checkbox'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/EmptyState'
import { Pagination } from '@/components/shared/Pagination'
import type { MultiOption } from '@/components/shared/MultiSelectFilter'
import { fmtBytes, fmtDateTime } from '@/utils/format'

export type OverviewRange = '7d' | '14d' | '30d' | '90d'
type Daily = {date: string; up: number; down: number}
type PlanName = { name: string; count: number }
type Row = {
  id: number; username: string; status: string; packages: string; package_names?: PlanName[]; range_traffic: number; traffic: number; traffic_limit: number
  expiry_at: number; last_online_at: number; online: boolean; spend: number; points: number; created_at: number
}
type UserReport = { rows: Row[]; total: number; range_days: number }
export type UserDrilldown = { status?: string; expiry?: string; online?: boolean; package_id?: string }
const initial = { q:'', status:'', package_id:'', expiry:'', online:false, sort:'range_traffic', desc:true }
const sorts = [
  ['range_traffic','期间流量'], ['traffic','累计流量'], ['expiry','账号到期'], ['last_online','最近在线'],
  ['spend','积分消费'], ['created','注册时间'], ['username','用户名'],
]
const fmt = (n:number) => n.toLocaleString('zh-CN')

function UserAnalysisPlans({ row }: { row: Row }) {
  const plans = row.package_names ?? (row.packages ? [{ name: row.packages, count: 0 }] : [])
  if (!plans.length) return <span className="text-muted-foreground">—</span>
  const [first, ...remaining] = plans
  return <Dialog>
    <DialogTrigger asChild>
      <Button size="sm" variant="ghost" aria-label={`查看 ${row.username} 的套餐`} className="w-full min-w-0 justify-start gap-1.5 px-1.5 text-xs">
        <Layers3 aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate">{first.name}</span>
        {first.count > 1 && <span className="shrink-0 text-muted-foreground">{first.count} 份</span>}
        {!!remaining.length && <Badge variant="outline" className="shrink-0">另 {remaining.length} 种</Badge>}
      </Button>
    </DialogTrigger>
    <DialogContent>
      <DialogHeader><DialogTitle>{row.username} 的套餐</DialogTitle><DialogDescription>按套餐名称合并显示，不改变套餐记录或用量。</DialogDescription></DialogHeader>
      <ul className="divide-y rounded-md border">
        {plans.map(plan => <li key={plan.name} className="flex items-start justify-between gap-3 px-3 py-2 text-sm">
          <span className="min-w-0 break-words">{plan.name}</span>
          {plan.count > 0 && <Badge variant="outline" className="shrink-0">{plan.count} 份</Badge>}
        </li>)}
      </ul>
    </DialogContent>
  </Dialog>
}

export function UserTrafficTrend({ id, range }: { id: number; range: OverviewRange }) {
  const [data, setData] = useState<Daily[] | undefined>()
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const ctl = new AbortController()
    setData(undefined); setError(false)
    apiList<Daily>(`/api/admin/stats/user/${id}/traffic?range=${range}&observed=1`, { signal: ctl.signal })
      .then(rows => { if (!ctl.signal.aborted) setData(rows) })
      .catch(() => { if (!ctl.signal.aborted) setError(true) })
    return () => ctl.abort()
  }, [id, range, retry])
  if (error) return <ErrorState message="读取该用户逐日用量失败" onRetry={()=>setRetry(n=>n+1)} />
  if (!data) return <LoadingState text="读取逐日记录…" />
  if (!data.length) return <EmptyState title="所选时段暂无逐日流量记录" description="未采集的日期不按零流量填补。" />
  return <div className="min-w-0 space-y-2">
    <p className="text-xs text-muted-foreground">逐日记录只显示已采集日期，按服务器日期统计。蓝色为上行，绿色为下行。</p>
    <TimeChart label="用户逐日流量趋势" xLabel="日期（按日）" yLabel="流量" unit="bytes" mode="stacked"
      series={[
        {name:'下载',color:'var(--primary)',points:data.map(d=>({x:chartDay(d.date),value:d.down,title:`${d.date} · 下载 ${fmtBytes(d.down)}`}))},
        {name:'上传',color:'var(--status-ok)',points:data.map(d=>({x:chartDay(d.date),value:d.up,title:`${d.date} · 上传 ${fmtBytes(d.up)}`}))},
      ]} />
    <div className="max-h-64 overflow-auto text-xs" aria-label="用户逐日流量记录">
      {data.map(d=><div key={d.date} className="flex flex-wrap items-center justify-between gap-2 border-b py-1">
        <time dateTime={d.date}>{d.date}</time>
        <span className="text-right tabular-nums">上传 {fmtBytes(d.up)} · 下载 {fmtBytes(d.down)}</span>
      </div>)}
    </div>
  </div>
}

export function UserAnalysis({ range, packages, refresh, preselect }: {range: OverviewRange; packages: MultiOption[]; refresh: number; preselect?: UserDrilldown}) {
  const [draft, setDraft] = useState('')
  const [filters, setFilters] = useState(() => ({ ...initial, ...preselect }))
  const [pageState, setPageState] = useState({ page: 1, range })
  const page = pageState.range === range ? pageState.page : 1
  const [result, setResult] = useState<UserReport>()
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0)
  const [expanded, setExpanded] = useState<number | null>(null)
  useEffect(() => {
    setPageState(state=>state.range === range ? state : {page:1,range})
    setExpanded(null)
  }, [range])
  const change = <K extends keyof typeof initial>(key: K, val: (typeof initial)[K]) => {
    setPageState({page:1,range}); setExpanded(null)
    setFilters(previous=>({...previous,[key]:val}))
  }
  useEffect(() => {
    const ctl = new AbortController()
    setResult(undefined); setError(false)
    const q = new URLSearchParams({ range, sort: filters.sort, desc: filters.desc ? '1' : '0', limit:'20', offset:String((page-1)*20) })
    if (filters.q) q.set('q',filters.q)
    if (filters.status) q.set('status',filters.status)
    if (filters.package_id) q.set('package_id',filters.package_id)
    if (filters.expiry) q.set('expiry',filters.expiry)
    if (filters.online) q.set('online','1')
    apiGet<UserReport>(`/api/admin/stats/users?${q}`, { signal: ctl.signal })
      .then(report => {
        if (ctl.signal.aborted) return
        if (!report || !Array.isArray(report.rows) || typeof report.total !== 'number' || report.range_days !== Number(range.slice(0,-1))) { setError(true); return }
        if (report.total > 0 && page > Math.ceil(report.total/20)) { setPageState({page:Math.ceil(report.total/20),range}); return }
        setResult(report)
        setExpanded(prev=>report.rows.some(row=>row.id===prev) ? prev : null)
      })
      .catch(() => { if (!ctl.signal.aborted) setError(true) })
    return () => ctl.abort()
  }, [range,filters,page,retry,refresh])

  return <Card className="min-w-0 space-y-3 p-4">
    <div><h2 className="font-semibold">用户分析</h2><p className="text-xs text-muted-foreground">仅普通用户。套餐筛选按名下套餐记录匹配；账号到期、最近在线与套餐用量分别显示。期间流量仅来自已有采样。</p></div>
    <div role="group" aria-label="用户分析筛选" className="flex flex-wrap items-end gap-x-3 gap-y-2">
      <form className="flex min-w-0 flex-[1_0_15rem] items-end gap-2 sm:flex-[0_1_15rem]" onSubmit={e=>{e.preventDefault();change('q',draft.trim())}}>
        <label className="min-w-0 flex-1 space-y-1 text-xs"><span>用户名或邮箱</span><Input className="h-9" aria-label="用户名或邮箱" value={draft} onChange={e=>setDraft(e.target.value)} /></label>
        <Button type="submit" variant="outline" className="h-9 shrink-0">搜索</Button>
      </form>
      <FilterChoices showLabel label="账号状态" value={filters.status} options={[[ '', '全部' ], [ 'active', '正常' ], [ 'banned', '已封禁' ]]} onChange={v=>change('status',v)} />
      <label className="min-w-0 flex-[1_0_10rem] space-y-1 text-xs sm:flex-[0_1_10rem]"><span>套餐</span>
        <Select aria-label="套餐" value={filters.package_id} onChange={e=>change('package_id',e.target.value)}><option value="">全部套餐</option>{packages.map(p=><option key={p.value} value={p.value}>{p.label}</option>)}</Select>
      </label>
      <FilterChoices showLabel label="账号到期" value={filters.expiry} options={[[ '', '全部' ], [ 'active', '未到期' ], [ 'expiring_7d', '7 天内到期' ], [ 'expiring_8_30d', '8 至 30 天内到期' ], [ 'expired', '已到期' ]]} onChange={v=>change('expiry',v)} />
      <label className="min-w-0 flex-[1_0_9rem] space-y-1 text-xs sm:flex-[0_1_9rem]"><span>排序字段</span>
        <Select aria-label="用户分析排序" value={filters.sort} onChange={e=>change('sort',e.target.value)}>{sorts.map(([key,label])=><option key={key} value={key}>{label}</option>)}</Select>
      </label>
      <Button variant="outline" className="h-9" onClick={()=>change('desc',!filters.desc)}>排序：{filters.desc?'降序':'升序'}</Button>
      <label className="flex h-9 shrink-0 items-center gap-1.5 text-xs"><Checkbox checked={filters.online} onCheckedChange={yes=>change('online',yes===true)} />仅在线</label>
      <Button className="h-9" variant="ghost" onClick={()=>{setDraft('');setFilters(initial);setPageState({page:1,range});setExpanded(null)}}>清除筛选</Button>
    </div>
    {error ? <ErrorState message="读取用户分析失败，未显示过期结果。" onRetry={()=>setRetry(n=>n+1)} /> : !result ? <LoadingState text="加载用户分析…" /> : result.rows.length === 0 ? <EmptyState title="没有符合条件的用户" /> : <>
      <div className="overflow-x-auto"><table className="min-w-[880px] w-full text-left text-xs">
        <thead><tr className="bg-muted/45"><th className="p-2">用户</th><th>状态</th><th className="w-56 px-2">套餐</th><th>近 {result.range_days} 天流量</th><th>累计流量 / 额度</th><th>账号到期</th><th>最近在线</th><th>已消费 / 余额（积分）</th><th>注册</th></tr></thead>
        <tbody>{result.rows.map(row=><Fragment key={row.id}>
          <tr className="border-b align-middle">
            <th className="p-2 font-medium"><Button size="sm" variant="ghost" aria-expanded={expanded===row.id} aria-label={`查看 ${row.username} 的逐日流量`} onClick={()=>setExpanded(v=>v===row.id?null:row.id)}>{row.username}</Button></th>
            <td>{row.status==='banned'?'已封禁':row.status==='active'?'正常':row.status||'未知'} · {row.online?'在线':'离线'}</td><td className="max-w-56 min-w-0 px-1.5"><UserAnalysisPlans row={row} /></td>
            <td>{row.range_traffic > 0 ? fmtBytes(row.range_traffic) : '无记录用量'}</td><td>{fmtBytes(row.traffic)} / {row.traffic_limit>0?fmtBytes(row.traffic_limit):'—'}</td>
            <td>{row.expiry_at?fmtDateTime(row.expiry_at):'未设'}</td><td>{row.last_online_at?fmtDateTime(row.last_online_at):'无记录'}</td>
            <td>{fmt(row.spend)} / {fmt(row.points)}</td><td>{fmtDateTime(row.created_at)}</td>
          </tr>
          {expanded===row.id && <tr><td className="p-2" colSpan={9}><UserTrafficTrend key={row.id+range} id={row.id} range={range}/></td></tr>}
        </Fragment>)}</tbody>
      </table></div>
      <Pagination page={page} pageSize={20} total={result.total} onPageChange={next=>{setExpanded(null);setPageState({page:next,range})}}/>
    </>}
  </Card>
}
