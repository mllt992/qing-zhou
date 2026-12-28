import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { apiGet } from '@/api'
import { DisclosureSummary } from '@/components/shared/DisclosureSummary'
import { Button } from '@/components/ui/button'
import { fmtDateTime } from '@/utils/format'

type Snapshot = {
  distribution: { client: string; version: string; users: number }[]
  warnings: { id: number; at: number; count: number; clients: number; networks: number; frequent: boolean; diverse: boolean }[]
}

export function SubscriptionWatch({ clients }: { clients: Record<string, string> }) {
  const [open, setOpen] = useState(false)
  const [revision, setRevision] = useState(0)
  const [data, setData] = useState<Snapshot>()
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    const ctrl = new AbortController()
    setBusy(true)
    setError(false)
    apiGet<Snapshot>('/api/admin/monitor/subscriptions', { signal: ctrl.signal })
      .then(res => { if (!ctrl.signal.aborted) setData(res) })
      .catch(() => { if (!ctrl.signal.aborted) setError(true) })
      .finally(() => { if (!ctrl.signal.aborted) setBusy(false) })
    return () => ctrl.abort()
  }, [open, revision])
  return <details className="rounded-lg border p-3" onToggle={e => setOpen(e.currentTarget.open)}>
    <DisclosureSummary className="text-sm font-medium">订阅拉取与异常预警</DisclosureSummary>
    {open && <div className="mt-3 space-y-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="min-w-0 flex-1 basis-64 text-xs text-muted-foreground">
          统计本实例最近 24 小时活跃的最多 8192 个账号，每个账号只计最后一次拉取的客户端。服务重启后重新统计。
        </p>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => setRevision(n => n+1)}>
          <RefreshCw className="size-4" />{busy ? '加载中' : '刷新统计'}
        </Button>
      </div>
      {error && <p role="alert">加载失败，请刷新统计。</p>}
      {!error && data && <>
        <h3 className="font-medium">近 10 分钟异常（{data.warnings.length} 个账号）</h3>
        <p className="text-xs text-muted-foreground">
          最近 32 次拉取中，10 分钟内达 20 次或涉及至少 3 个网段或 3 种客户端时提示核查。网段变化可能由移动网络或代理引起，请核实后再判断是否泄露。
        </p>
        <ul className="max-h-64 space-y-2 overflow-auto">
          {data.warnings.map(w => <li key={w.id} className="rounded-md bg-muted p-2">
            <strong>用户 ID {w.id}</strong> {w.frequent && '高频拉取'} {w.diverse && '来源异常'}
            <p className="text-xs">{fmtDateTime(w.at)} · {w.count === 32 ? '至少 ' : ''}{w.count} 次 · {w.clients} 种客户端 · {w.networks} 个网段</p>
          </li>)}
        </ul>
        <div className="max-h-64 overflow-auto">
          <table className="w-full text-left text-xs">
            <caption className="pb-2 text-left text-sm font-medium">客户端分布</caption>
            <thead><tr><th scope="col">客户端</th><th scope="col">版本</th><th scope="col" className="text-right">账号数</th></tr></thead>
            <tbody>{data.distribution.map(row => <tr key={row.client+':'+row.version} className="border-t">
              <td className="py-2">{clients[row.client] || row.client}</td>
              <td>{row.version || '未知'}</td><td className="text-right">{row.users}</td>
            </tr>)}</tbody>
          </table>
          {!data.distribution.length && <p className="py-2 text-xs">暂无订阅拉取记录</p>}
        </div>
      </>}
    </div>}
  </details>
}
