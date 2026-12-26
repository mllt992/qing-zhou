import { useEffect, useState } from 'react'
import { apiList, apiGet, apiPut } from '@/api'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { ErrorState, LoadingState } from '@/components/shared/EmptyState'
import { fmtDateTime } from '@/utils/format'

type Alert = { id: number; server_id: number; message: string; ts: number; first_ts: number; read: boolean; resolved: boolean; hits: number; resolved_at?: number; archived_at?: number; retained?: boolean }
type ArchivePreview = { candidates: number; retention_days: number; batch_size: number }
type Cursor = Pick<Alert, 'ts' | 'id'>
const pageSize = 25

export function MachineAlertHistory({ open, onOpenChange, serverNames }: { open: boolean; onOpenChange: (open: boolean) => void; serverNames: Record<number, string> }) {
  const [cursors, setCursors] = useState<Cursor[]>([])
  const page = cursors.length
  const cursor = cursors[page - 1]
  const [preview, setPreview] = useState<ArchivePreview>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [result, setResult] = useState<{ rows: Alert[]; error: boolean } | null>(null)
  const [detail, setDetail] = useState<Alert | null>(null)
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    setResult(null)
    const query = cursor ? `before_ts=${cursor.ts}&before_id=${cursor.id}` : 'history_page=0'
    void apiList<Alert>(`/api/admin/monitor/alerts?${query}`, { signal: controller.signal }).then(
      rows => { if (!controller.signal.aborted) setResult({ rows, error: false }) },
      () => { if (!controller.signal.aborted) setResult({ rows: [], error: true }) },
    )
    return () => controller.abort()
  }, [open, cursor, retry])

  const estimate = async () => {
    setBusy(true)
    setError('')
    try {
      setPreview(await apiGet<ArchivePreview>('/api/admin/monitor/alerts/archive-preview'))
    } catch { setError('归档估算失败，请重试。') }
    finally { setBusy(false) }
  }

  const toggleRetention = async () => {
    if (!detail || busy) return
    setBusy(true)
    setError('')
    try {
      const { retained } = await apiPut<{ retained: boolean }>(`/api/admin/monitor/alerts/${detail.id}/retention`, { retained: !detail.retained })
      const updated = { ...detail, retained }
      setDetail(updated)
      setResult(prev => prev && { ...prev, rows: prev.rows.map(row => row.id === detail.id ? updated : row) })
      setPreview(undefined)
    } catch { setError('设置留存失败，告警可能已归档。请重新打开记录核对。') }
    finally { setBusy(false) }
  }

  const rows = result?.rows ?? []
  const serverName = (a: Alert) => serverNames[a.server_id] || (a.server_id === 0 ? '面板本机' : `机器 #${a.server_id}`)
  const statuses = (a: Alert) => <div className="flex flex-wrap gap-1.5">
    <Badge variant="outline">{a.read ? '已读' : '未读'}</Badge>
    {a.archived_at ? <Badge variant="outline">已归档</Badge> : a.retained && <Badge variant="outline">留存中</Badge>}
    <Badge variant="outline">{a.resolved ? '已恢复' : '未恢复'}</Badge>
  </div>
  return <Sheet open={open} onOpenChange={(next) => {
    if (busy) return
    if (!next) { setCursors([]); setResult(null); setDetail(null); setPreview(undefined); setError('') }
    onOpenChange(next)
  }}>
    <SheetContent size="md">
      <SheetHeader><SheetTitle>{detail ? '告警详情' : '告警记录'}</SheetTitle><SheetDescription>{detail ? serverName(detail) : '未读和已读记录都在这里。忽略只改变未读状态。'}</SheetDescription></SheetHeader>
      <SheetBody className="space-y-3">
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {detail ? <>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => { setError(''); setDetail(null) }}>返回告警记录</Button>
          {statuses(detail)}
          <p className="break-words text-sm">{detail.message}</p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted-foreground">首次发生</dt><dd>{fmtDateTime(detail.first_ts || detail.ts)}</dd>
            <dt className="text-muted-foreground">最近发生</dt><dd>{fmtDateTime(detail.ts)}</dd>
            <dt className="text-muted-foreground">触发次数</dt><dd>{detail.hits || 1} 次</dd>
            {detail.resolved_at ? <><dt className="text-muted-foreground">恢复时间</dt><dd>{fmtDateTime(detail.resolved_at)}</dd></> : null}
            {detail.archived_at ? <><dt className="text-muted-foreground">归档时间</dt><dd>{fmtDateTime(detail.archived_at)}</dd></> : null}
          </dl>
          {!detail.archived_at && <div className="space-y-2">
            <p className="text-xs text-muted-foreground">留存中的告警将跳过自动归档，适用于需要后续审计或排障的事件。</p>
            <Button variant="outline" size="sm" disabled={busy} onClick={toggleRetention}>{detail.retained ? '取消留存' : '留存此告警'}</Button>
          </div>}
        </> : !result ? <LoadingState text="正在加载告警记录…" /> : result.error ? <ErrorState message="暂时无法读取告警记录。" onRetry={() => { setResult(null); setRetry(n => n + 1) }} /> : <>
          <div className="space-y-2 text-xs text-muted-foreground">
            <p>已读的常规探针告警在恢复超过 90 天后分批归档。重启保护、留存记录及恢复时间不明的事件会保留。归档后仍可在此查询。</p>
            <Button variant="outline" size="sm" disabled={busy} onClick={estimate}>估算待归档数量</Button>
            {preview && <p role="status">待归档 {preview.candidates} 条，每小时最多处理 {preview.batch_size} 条。</p>}
          </div>
          {rows.length === 0 && <p className="text-sm text-muted-foreground">{page ? '这一页没有记录' : '暂无告警记录'}</p>}
          <ul className="space-y-2">
            {rows.slice(0, pageSize).map(a => <li key={a.id} className="rounded-lg border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium">{serverName(a)}</p>{statuses(a)}
              </div>
              <p className="mt-2 break-words text-sm">{a.message}</p>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2"><time className="text-xs text-muted-foreground">{fmtDateTime(a.ts)}</time>
                <Button variant="outline" size="sm" disabled={busy} onClick={() => { setError(''); setDetail(a) }} aria-label={`查看详情：${a.message}`}>查看详情</Button>
              </div>
            </li>)}
          </ul>
          {(page > 0 || rows.length > pageSize) && <div className="flex items-center justify-between gap-2">
            <Button variant="outline" size="sm" disabled={busy || page === 0} onClick={() => { setResult(null); setCursors(prev => prev.slice(0, -1)) }}>上一页</Button>
            <span className="text-xs text-muted-foreground">第 {page + 1} 页</span>
            <Button variant="outline" size="sm" disabled={busy || rows.length <= pageSize} onClick={() => {
              const { ts, id } = rows[pageSize - 1]
              setResult(null)
              setCursors(prev => [...prev, { ts, id }])
            }}>下一页</Button>
          </div>}
        </>}
      </SheetBody>
    </SheetContent>
  </Sheet>
}
