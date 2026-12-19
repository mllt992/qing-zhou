import { useEffect, useState } from 'react'
import { apiList } from '@/api'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { ErrorState, LoadingState } from '@/components/shared/EmptyState'
import { fmtDateTime } from '@/utils/format'

type Alert = { id: number; server_id: number; message: string; ts: number; first_ts: number; read: boolean; resolved: boolean; hits: number }
const pageSize = 25

export function MachineAlertHistory({ open, onOpenChange, serverNames }: { open: boolean; onOpenChange: (open: boolean) => void; serverNames: Record<number, string> }) {
  const [page, setPage] = useState(0)
  const [retry, setRetry] = useState(0)
  const [result, setResult] = useState<{ rows: Alert[]; error: boolean } | null>(null)
  const [detail, setDetail] = useState<Alert | null>(null)
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    setResult(null)
    void apiList<Alert>(`/api/admin/monitor/alerts?history_page=${page}`, { signal: controller.signal }).then(
      rows => { if (!controller.signal.aborted) setResult({ rows, error: false }) },
      () => { if (!controller.signal.aborted) setResult({ rows: [], error: true }) },
    )
    return () => controller.abort()
  }, [open, page, retry])

  const rows = result?.rows ?? []
  const serverName = (a: Alert) => serverNames[a.server_id] || (a.server_id === 0 ? '面板本机' : `机器 #${a.server_id}`)
  const statuses = (a: Alert) => <div className="flex flex-wrap gap-1.5">
    <Badge variant="outline">{a.read ? '已读' : '未读'}</Badge>
    <Badge variant="outline">{a.resolved ? '已恢复' : '未恢复'}</Badge>
  </div>
  return <Sheet open={open} onOpenChange={(next) => {
    if (!next) { setPage(0); setResult(null); setDetail(null) }
    onOpenChange(next)
  }}>
    <SheetContent size="md">
      <SheetHeader><SheetTitle>{detail ? '告警详情' : '告警记录'}</SheetTitle><SheetDescription>{detail ? serverName(detail) : '未读和已读记录都在这里。忽略只改变未读状态。'}</SheetDescription></SheetHeader>
      <SheetBody className="space-y-3">
        {detail ? <>
          <Button variant="outline" size="sm" onClick={() => setDetail(null)}>返回告警记录</Button>
          {statuses(detail)}
          <p className="break-words text-sm">{detail.message}</p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted-foreground">首次发生</dt><dd>{fmtDateTime(detail.first_ts || detail.ts)}</dd>
            <dt className="text-muted-foreground">最近发生</dt><dd>{fmtDateTime(detail.ts)}</dd>
            <dt className="text-muted-foreground">触发次数</dt><dd>{detail.hits || 1} 次</dd>
          </dl>
        </> : !result ? <LoadingState text="正在加载告警记录…" /> : result.error ? <ErrorState message="暂时无法读取告警记录。" onRetry={() => { setResult(null); setRetry(n => n + 1) }} /> : <>
          {rows.length === 0 && <p className="text-sm text-muted-foreground">{page ? '这一页没有记录' : '暂无告警记录'}</p>}
          <ul className="space-y-2">
            {rows.slice(0, pageSize).map(a => <li key={a.id} className="rounded-lg border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium">{serverName(a)}</p>{statuses(a)}
              </div>
              <p className="mt-2 break-words text-sm">{a.message}</p>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2"><time className="text-xs text-muted-foreground">{fmtDateTime(a.ts)}</time>
                <Button variant="outline" size="sm" onClick={() => setDetail(a)} aria-label={`查看详情：${a.message}`}>查看详情</Button>
              </div>
            </li>)}
          </ul>
          {(page > 0 || rows.length > pageSize) && <div className="flex items-center justify-between gap-2">
            <Button variant="outline" size="sm" disabled={page === 0} onClick={() => { setResult(null); setPage(n => n - 1) }}>上一页</Button>
            <span className="text-xs text-muted-foreground">第 {page + 1} 页</span>
            <Button variant="outline" size="sm" disabled={rows.length <= pageSize} onClick={() => { setResult(null); setPage(n => n + 1) }}>下一页</Button>
          </div>}
        </>}
      </SheetBody>
    </SheetContent>
  </Sheet>
}
