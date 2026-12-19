import { useEffect, useState } from 'react'
import { apiGet } from '@/api'
import { Button } from '@/components/ui/button'
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { fmtBytes, fmtDateTime } from '@/utils/format'

interface CycleTraffic {
  cycle_start: number
  next_reset: number
  limit_bytes: number
  accounting_mode: string
  usage?: { total: number; rx: number; tx: number; sample_count: number; calibrated: boolean }
  daily?: { date: string; rx: number; tx: number; total: number }[]
  service?: {
    attribution_ready: boolean; user_coverage_complete: boolean; unallocated_total: number
    users?: { user_id: number; name: string; direct_total: number; relay_total: number; total: number; billable_total: number }[]
  }
  projection?: { available: boolean; estimated_additional_users: number; reason?: string }
}

export function ServerCycleTraffic({ target, onClose }: { target: { id: number; name: string } | null; onClose: () => void }) {
  const [data, setData] = useState<CycleTraffic>()
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!target) return
    const controller = new AbortController()
    setData(undefined)
    setError(false)
    apiGet<CycleTraffic>(`/api/admin/monitor/servers/${target.id}/traffic-analysis`, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) result ? setData(result) : setError(true) })
      .catch(() => { if (!controller.signal.aborted) setError(true) })
    return () => controller.abort()
  }, [target, retry])
  const measured = data?.usage && (data.usage.calibrated || data.usage.sample_count >= 2)
  const service = data?.service
  const users = service?.users ?? []
  return <Sheet open={target != null} onOpenChange={open => { if (!open) onClose() }}>
    <SheetContent size="lg">
      <SheetHeader><SheetTitle>流量分析：{target?.name}</SheetTitle><SheetDescription>整机计费周期与这台机器实测的用户流量分开统计，不互相累加。</SheetDescription></SheetHeader>
      <SheetBody className="space-y-4">
        {error ? <div role="status">读取流量分析失败。 <Button variant="outline" size="sm" onClick={() => setRetry(n => n + 1)}>重试</Button></div> : !data ? <p role="status">正在加载周期流量…</p> : <>
          <section className="qzmon-panel">
            <h3>整机计费周期</h3>
            <p>{fmtDateTime(data.cycle_start)} 至 {fmtDateTime(data.next_reset)}</p>
            <p>计费口径：{({ sum: '入站 + 出站', max: '入站与出站取较大值', rx: '仅入站', tx: '仅出站' } as Record<string, string>)[data.accounting_mode] ?? '未记录'}</p>
            <p>周期已用：{measured && data.usage ? fmtBytes(data.usage.total) : '暂无有效数据'}{data.limit_bytes > 0 ? ' / ' + fmtBytes(data.limit_bytes) : ''}{data.usage?.calibrated && '（已校准）'}</p>
            {!!data.daily?.length && <div className="overflow-x-auto"><table className="w-full text-left text-xs">
              <caption className="text-left font-medium">日流量</caption>
              <thead><tr><th>日期</th><th>入站</th><th>出站</th><th>计费量</th></tr></thead>
              <tbody>{data.daily.map(day => <tr className="border-t" key={day.date}><td>{day.date}</td><td>{fmtBytes(day.rx)}</td><td>{fmtBytes(day.tx)}</td><td>{fmtBytes(day.total)}</td></tr>)}</tbody>
            </table></div>}
          </section>
          <section className="qzmon-panel">
            <h3>本机用户实测流量</h3>
            {!service?.user_coverage_complete && <p className="qzmon-empty">统计覆盖不完整，未采集的流量不会按 0 填补或分摊给用户。</p>}
            {!!service?.unallocated_total && <p>无法归因：{fmtBytes(service.unallocated_total)}</p>}
            {users.length === 0 ? <p>暂无本机用户观测记录</p> : <div className="max-h-56 overflow-auto"><table className="w-full text-left text-xs">
              <thead><tr><th>用户</th><th>直连</th><th>中转</th><th>实测合计</th><th>套餐扣量</th></tr></thead>
              <tbody>{users.map(row => <tr className="border-t" key={row.user_id}><td>{row.name || '未命名用户'}</td><td>{fmtBytes(row.direct_total)}</td><td>{fmtBytes(row.relay_total)}</td><td>{fmtBytes(row.total)}</td><td>{fmtBytes(row.billable_total)}</td></tr>)}</tbody>
            </table></div>}
            {data.projection && <p>{data.projection.available ? `可新增人数预估：${data.projection.estimated_additional_users}` : data.projection.reason || '暂不估算可新增人数'}</p>}
          </section>
        </>}
      </SheetBody>
    </SheetContent>
  </Sheet>
}
