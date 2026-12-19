import { DisclosureSummary } from '@/components/shared/DisclosureSummary'
import { fmtBytes, fmtDateTime } from '@/utils/format'
import { trafficDisplaySlots, type TrafficStatus } from '@/utils/monitorTimeline'

export function MachineTrafficHistory({ report }: { report: TrafficStatus }) {
  const slots = trafficDisplaySlots(report)
  const latest = report.points.reduce<TrafficStatus['points'][number] | undefined>((last, point) => point.samples > 0 && (!last || point.ts > last.ts) ? point : last, undefined)
  const maxBytes = Math.max(1, ...slots.map(s => (s.rx ?? 0) + (s.tx ?? 0)))
  const maxConnections = Math.max(1, ...slots.map(s => s.connections ?? 0))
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
      <div className="space-y-2">
        {(['整机上下行流量', 'TCP 连接数（分段采样）'] as const).map((chart, n) => <div key={chart} className="space-y-1">
          <h4 className="text-xs font-medium">{chart}</h4>
          <div className="flex h-12 items-end gap-px border-b border-border" aria-label={chart}>
            {slots.map(s => {
              const rx = Math.round(100 * (s.rx ?? 0) / maxBytes)
              const tx = Math.round(100 * (s.tx ?? 0) / maxBytes)
              const detail = label(s)
              return <div key={s.from} className={'group relative flex h-full min-w-0 flex-1 flex-col justify-end ' + (s.gap ? 'bg-[var(--status-danger)]/15' : (n === 0 ? s.rx : s.connections) == null ? 'bg-muted/50' : '')} title={detail}>
                {n === 0 && s.rx != null && <>
                  <i className="block bg-[var(--status-ok)]" style={{ height: tx + '%' }} />
                  <i className="block bg-primary" style={{ height: rx + '%', minHeight: rx + tx === 0 ? '1px' : undefined }} />
                </>}
                {n === 1 && s.connections != null && <i className="block bg-primary" style={{ height: 100 * s.connections / maxConnections + '%', minHeight: '1px' }} />}
              </div>
            })}
          </div>
        </div>)}
      </div>
      <p className="flex justify-between gap-3 text-xs text-muted-foreground"><span>{fmtDateTime(report.from)}</span><span>{fmtDateTime(report.to)}</span></p>
      <p className="text-xs text-muted-foreground">蓝色：下行或连接数；绿色：上行；红底：含中断；灰底：缺有效采样。中断及缺采样不按 0 计。</p>
      <details className="text-xs"><DisclosureSummary>查看分段记录与中断时间</DisclosureSummary>
        <ul className="mt-2 max-h-48 space-y-1 overflow-auto">{report.gaps.map(g => <li key={g.from}>探针中断：{fmtDateTime(g.from)} 至 {fmtDateTime(g.to)}</li>)}</ul>
        <ul className="mt-2 max-h-48 space-y-1 overflow-auto">{slots.map(s => <li key={s.from}>{label(s)}</li>)}</ul>
      </details>
    </>}
  </section>
}
