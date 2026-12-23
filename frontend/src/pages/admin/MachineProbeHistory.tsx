import { useEffect, useState } from 'react'
import { apiGet } from '@/api'
import { chartDateLabel, TimeChart, type ChartUnit } from '@/components/shared/ChartAxes'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { MachineTrafficHistory } from './MachineTrafficHistory'
import type { TrafficStatus } from '@/utils/monitorTimeline'

type Metric = { ts: number; cpu_percent?: number; mem_used?: number; mem_total?: number; disk_used?: number; disk_total?: number; net_rx?: number; net_tx?: number; load1?: number }
const ranges = { '1h': '近 1 小时', '6h': '近 6 小时', '24h': '近 24 小时', '7d': '近 7 天', '30d': '近 30 天' }
const percent = (a?: number,b?:number) => a != null && b != null && b > 0 ? 100*a/b : null
const groups = [
  { id:'cpu',name:'CPU', unit:'%' as ChartUnit, series:[['CPU', (m:Metric)=>m.cpu_percent ?? null]] },
  { id:'mem',name:'内存', unit:'%' as ChartUnit, series:[['内存', (m:Metric)=>percent(m.mem_used,m.mem_total)]] },
  { id:'disk',name:'磁盘', unit:'%' as ChartUnit, series:[['磁盘', (m:Metric)=>percent(m.disk_used,m.disk_total)]] },
  { id:'net',name:'网络速率', unit:'bytes' as ChartUnit, series:[['下行', (m:Metric)=>m.net_rx ?? null],['上行', (m:Metric)=>m.net_tx ?? null]] },
  { id:'load',name:'1 分钟负载', unit:'个' as ChartUnit, series:[['负载', (m:Metric)=>m.load1 ?? null]] },
] satisfies {id:string;name:string;unit:ChartUnit;series:[string,(sample:Metric)=>number|null][]}[]

export function MachineProbeHistory({ serverId }: { serverId: number }) {
  const [range,setRange]=useState<keyof typeof ranges>('24h')
  const [active,setActive]=useState(['cpu','mem','net'])
  const [history,setHistory]=useState<Metric[]>()
  const [error,setError]=useState(false)
  const [retry,setRetry]=useState(0)
  useEffect(()=>{
    const ctrl=new AbortController()
    setHistory(undefined);setError(false)
    apiGet<{data:Metric[]}>(`/api/admin/monitor/servers/${serverId}/metrics?range=${range}`,{signal:ctrl.signal})
      .then(res=>{if(!ctrl.signal.aborted){if(Array.isArray(res?.data))setHistory(res.data);else setError(true)}})
      .catch(()=>{if(!ctrl.signal.aborted)setError(true)})
    return ()=>ctrl.abort()
  },[serverId,range,retry])
  return <section className="qzmon-panel space-y-3" aria-label="探针指标历史">
    <div className="qzmon-head"><div><h3>探针指标历史</h3><p>显示最近的探针采样。长时段最多展示最近 5,000 个采样点。</p></div></div>
    <div className="flex flex-wrap items-end gap-4">
      <label className="grid gap-1.5 text-sm">指标时段<Select value={range} onChange={e=>setRange(e.target.value as keyof typeof ranges)}>{Object.entries(ranges).map(([key,label])=><option key={key} value={key}>{label}</option>)}</Select></label>
      <fieldset className="flex flex-wrap gap-3 text-sm"><legend className="mb-1.5">显示指标</legend>{groups.map(g=><label key={g.id} className="flex items-center gap-1.5"><input type="checkbox" checked={active.includes(g.id)} onChange={e=>setActive(e.target.checked?[...active,g.id]:active.filter(x=>x!==g.id))} />{g.name}</label>)}</fieldset>
    </div>
    {error?<div role="alert"><p>读取探针历史失败。</p><Button size="sm" variant="outline" onClick={()=>setRetry(r=>r+1)}>重试读取探针历史</Button></div>
      : !history?<p role="status">加载探针历史…</p>
      : !history.length?<p>所选时段暂无探针采样。</p>
      : !active.length?<p>选择至少一项指标查看趋势。</p>
      : <div className="grid min-w-0 gap-4 lg:grid-cols-2">{groups.filter(g=>active.includes(g.id)).map(g=><TimeChart key={g.id} label={g.name} xLabel="采样时间（本地）" yLabel={g.id==='net'?'每秒字节数':g.name} unit={g.unit}
          fixed={g.unit==='%'?[0,100]:undefined} step={60_000} formatX={chartDateLabel}
          series={g.series.map(([name,get],i)=>({name,color:i?'var(--status-ok)':'var(--primary)',points:history.map(m=>({x:m.ts*1000,value:get(m)}))}))} />)}</div>}
  </section>
}

export function CustomMachineTrafficHistory({ serverId }: { serverId: number }) {
  const [from,setFrom]=useState('')
  const [to,setTo]=useState('')
  const [query,setQuery]=useState<{from:number;to:number}>()
  const [report,setReport]=useState<TrafficStatus>()
  const [error,setError]=useState('')
  useEffect(()=>{
    if(!query)return
    const ctrl=new AbortController()
    apiGet<TrafficStatus>(`/api/admin/monitor/servers/${serverId}/traffic-status?from=${query.from}&to=${query.to}`,{signal:ctrl.signal})
      .then(data=>{if(!ctrl.signal.aborted){if(Array.isArray(data?.points)&&Array.isArray(data?.gaps))setReport(data);else setError('未收到有效流量数据')}})
      .catch(e=>{if(!ctrl.signal.aborted)setError(e?.message||'读取流量历史失败')})
    return ()=>ctrl.abort()
  },[serverId,query])
  return <section className="qzmon-panel space-y-3" aria-label="自定义网络历史时段">
    <h3 className="font-medium">自定义网络历史时段</h3>
    <form className="flex flex-wrap items-end gap-3" onSubmit={e=>{
      e.preventDefault()
      const begin=Math.floor(Date.parse(from)/1000),end=Math.floor(Date.parse(to)/1000)
      setReport(undefined)
      if(!Number.isSafeInteger(begin)||!Number.isSafeInteger(end)||begin>=end||end-begin>30*86_400){setQuery(undefined);setError('请选择有效起止时间，跨度不得超过 30 天。');return}
      setError('');setQuery({from:begin,to:end})
    }}>
      <label className="grid gap-1.5 text-sm">开始时间<Input required type="datetime-local" value={from} onChange={e=>setFrom(e.target.value)} /></label>
      <label className="grid gap-1.5 text-sm">结束时间<Input required type="datetime-local" value={to} onChange={e=>setTo(e.target.value)} /></label>
      <Button type="submit">查询指定时段</Button>
    </form>
    {error?<p role="alert" className="text-sm text-destructive">{error}</p>:report?<MachineTrafficHistory report={report} />:query?<p role="status">正在读取流量历史…</p>:null}
  </section>
}
