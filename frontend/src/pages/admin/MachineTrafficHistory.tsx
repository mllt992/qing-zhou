import { chartDateLabel, TimeChart } from '@/components/shared/ChartAxes'
import { DisclosureSummary } from '@/components/shared/DisclosureSummary'
import { fmtBytes, fmtDateTime } from '@/utils/format'
import { trafficDisplaySlots, type TrafficStatus } from '@/utils/monitorTimeline'

export function MachineTrafficHistory({ report }: { report: TrafficStatus }) {
  const slots = trafficDisplaySlots(report)
  const latest = report.points.reduce<TrafficStatus['points'][number] | undefined>((last, point) => point.samples > 0 && (!last || point.ts > last.ts) ? point : last, undefined)
  const label = (s: typeof slots[number]) => [
    fmtDateTime(s.from) + ' 至 ' + fmtDateTime(s.to),
    s.gap ? '含探针中断' : s.samples ? '探针在报' : '缺采样',
    s.rx == null ? '流量未知' : (s.known < s.samples || s.gap ? '已采样部分 · ' : '') + '下行 ' + fmtBytes(s.rx) + ' · 上行 ' + fmtBytes(s.tx ?? 0),
    s.connections == null ? '连接数未知' : '该段 TCP 连接数（分桶采样值最高） ' + s.connections,
  ].join(' · ')
  return <section className="qzmon-panel space-y-3" aria-label="单机网络历史">
    <div className="qzmon-head"><div><h3>单机网络历史</h3><p>整机网卡的实测流量与连接数，不等同于按用户统计。TCP 连接数不是连通性、延迟或丢包检测。</p></div></div>
    <dl className="grid grid-cols-1 gap-2 text-sm tabular-nums sm:grid-cols-3">
      <div>期间整机流量：{report.delta_samples > 0 ? fmtBytes(report.rx_bytes + report.tx_bytes) : '暂无有效数据'}</div>
      <div>最近采样 TCP 连接数：{latest?.connections ?? '—'}</div>
      <div>期间 TCP 连接峰值：{report.sample_count > 0 ? report.peak_connections : '—'}</div>
    </dl>
    {report.sample_count === 0 && report.gaps.length === 0 ? <p className="qzmon-empty">所选时段暂无探针采样</p> : <>
      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <TimeChart label="整机上下行流量" xLabel="分段时间（本地）" yLabel="整机流量" unit="bytes" mode="stacked"
          domain={[report.from*1000,report.to*1000]} step={Math.max(1,(slots[0]?.to ?? report.to)-(slots[0]?.from ?? report.from))*1000}
          formatX={(ts,span)=>chartDateLabel(ts,span)}
          bands={slots.filter(s=>s.gap || s.rx == null).map(s=>({from:s.from*1000,to:s.to*1000,color:s.gap?'color-mix(in srgb,var(--status-danger) 14%,transparent)':'var(--muted)'}))}
          series={[
            {name:'下行',color:'var(--primary)',points:slots.map(s=>({x:(s.from+s.to)*500,value:s.rx,title:label(s)}))},
            {name:'上行',color:'var(--status-ok)',points:slots.map(s=>({x:(s.from+s.to)*500,value:s.tx,title:label(s)}))},
          ]} />
        <TimeChart label="TCP 连接数（分段采样）" xLabel="分段时间（本地）" yLabel="TCP 连接数" unit="个" mode="bars"
          domain={[report.from*1000,report.to*1000]} step={Math.max(1,(slots[0]?.to ?? report.to)-(slots[0]?.from ?? report.from))*1000}
          formatX={(ts,span)=>chartDateLabel(ts,span)}
          bands={slots.filter(s=>s.gap || s.connections == null).map(s=>({from:s.from*1000,to:s.to*1000,color:s.gap?'color-mix(in srgb,var(--status-danger) 14%,transparent)':'var(--muted)'}))}
          series={[{name:'TCP 连接数',color:'var(--primary)',points:slots.map(s=>({x:(s.from+s.to)*500,value:s.connections,title:label(s)}))}]} />
      </div>
      <p className="flex flex-wrap justify-between gap-3 text-xs text-muted-foreground"><span>{fmtDateTime(report.from)}</span><span>{fmtDateTime(report.to)}</span></p>
      <p className="text-xs text-muted-foreground">蓝色：下行或连接数；绿色：上行；红底：含中断；灰底：缺有效采样。中断及缺采样不按 0 计。</p>
      <details className="text-xs"><DisclosureSummary>查看分段记录与中断时间</DisclosureSummary>
        <ul className="mt-2 max-h-48 space-y-1 overflow-auto">{report.gaps.map(g => <li key={g.from}>探针中断：{fmtDateTime(g.from)} 至 {fmtDateTime(g.to)}</li>)}</ul>
        <ul className="mt-2 max-h-48 space-y-1 overflow-auto">{slots.map(s => <li key={s.from}>{label(s)}</li>)}</ul>
      </details>
    </>}
  </section>
}
