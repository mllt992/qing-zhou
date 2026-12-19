import { useEffect, useState } from 'react'
import { apiGet, apiList, apiPost } from '@/api'
import { useToast } from '@/contexts/ToastContext'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Select } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { ErrorState, LoadingState } from '@/components/shared/EmptyState'
import { actionText, libraryStatus, RoutingLibraryEntries, type LibrarySubmission } from '@/components/shared/RoutingLibraryEntries'

const path = '/api/admin/routing/library/submissions'

export function AdminRoutingLibraryReview() {
  const toast = useToast()
  const [status, setStatus] = useState('')
  const [page, setPage] = useState(0)
  const [rows, setRows] = useState<LibrarySubmission[] | null>(null)
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [id, setId] = useState<number | null>(null)
  const [detail, setDetail] = useState<LibrarySubmission | null>(null)
  const [detailError, setDetailError] = useState('')
  const [note, setNote] = useState('')
  const [decision, setDecision] = useState<'approve' | 'reject' | ''>('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const ctrl = new AbortController()
    const params = new URLSearchParams()
    if (status) params.set('status', status)
    if (page) params.set('page', String(page))
    void apiList<LibrarySubmission>(path + (params.size ? '?' + params : ''), { signal: ctrl.signal })
      .then(result => { if (!ctrl.signal.aborted) setRows(result) })
      .catch(e => { if (!ctrl.signal.aborted) setError(e?.message || '读取社区投稿失败') })
    return () => ctrl.abort()
  }, [status, page, refresh])

  useEffect(() => {
    if (id === null) return
    const ctrl = new AbortController()
    void apiGet<LibrarySubmission>(`${path}/${id}`, { signal: ctrl.signal })
      .then(result => { if (!ctrl.signal.aborted) setDetail(result) })
      .catch(e => { if (!ctrl.signal.aborted) setDetailError(e?.message || '读取投稿失败') })
    return () => ctrl.abort()
  }, [id, refresh])

  function reload() { setRows(null); setError(''); setRefresh(n => n + 1) }
  function open(next: number | null) { setId(next); setDetail(null); setNote(''); setDecision(''); setDetailError('') }

  async function review() {
    if (!decision || !detail || detail.status !== 'pending' || busy || (decision === 'reject' && !note.trim())) return
    setBusy(true); setDetailError('')
    try {
      await apiPost(`${path}/${detail.id}/review`, { decision, note: note.trim() })
      toast.success(decision === 'approve' ? '已通过并上架本版本' : '已退回投稿')
      open(null); reload()
    } catch (e: any) { setDetailError(e?.message || '审核未保存') }
    finally { setBusy(false) }
  }

  return <section className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm text-muted-foreground">审核通过后，用户可以在社区规则库预览和添加这一版。旧版不会被替换。</p>
      <Select aria-label="审核状态" className="w-auto" value={status} onChange={e => { setRows(null); setError(''); setPage(0); setStatus(e.target.value) }}>
        <option value="">全部状态</option><option value="pending">待审核</option><option value="approved">已上架</option><option value="rejected">未通过</option>
      </Select>
    </div>
    {error ? <ErrorState message={error} onRetry={reload} /> : !rows ? <LoadingState /> : !rows.length ?
      <p className="text-sm text-muted-foreground">没有符合条件的投稿</p> :
      <ul className="space-y-2">{rows.slice(0, 25).map(row => <li className="flex flex-wrap items-start justify-between gap-2 rounded-md border p-3" key={row.id}>
        <div className="min-w-0"><p className="break-words text-sm font-medium">{row.name}</p>{row.description && <p className="break-words text-xs text-muted-foreground">{row.description}</p>}
          <div className="mt-2 flex flex-wrap gap-2"><Badge variant={row.status === 'pending' ? 'warn' : 'outline'}>{libraryStatus[row.status]}</Badge><Badge variant="outline">第 {row.version ?? 1} 版 · {row.entry_count} 条</Badge></div>
        </div>
        <Button size="sm" variant="outline" aria-label={`查看投稿：${row.name}`} onClick={() => open(row.id)}>{row.status === 'pending' ? '审核' : '查看'}</Button>
      </li>)}</ul>}
    {rows && (page > 0 || rows.length > 25) && <div className="flex items-center justify-between gap-2">
      <Button size="sm" variant="outline" disabled={page === 0} onClick={() => { setRows(null); setPage(n => n - 1) }}>上一页</Button>
      <span className="text-xs text-muted-foreground">第 {page + 1} 页</span>
      <Button size="sm" variant="outline" disabled={rows.length <= 25} onClick={() => { setRows(null); setPage(n => n + 1) }}>下一页</Button>
    </div>}
    <Sheet open={id !== null} onOpenChange={next => { if (!next && !busy) open(null) }}>
      <SheetContent size="lg">
        <SheetHeader><SheetTitle>{detail?.name || '查看社区投稿'}</SheetTitle><SheetDescription>本次审核只影响选中的规则版本。</SheetDescription></SheetHeader>
        <SheetBody className="space-y-4">
          {detailError && <p role="alert" className="text-sm text-destructive">{detailError}</p>}
          {!detail ? (detailError ? <Button variant="outline" size="sm" onClick={() => { setDetailError(''); reload() }}>重试</Button> : <LoadingState />) : <>
            <div className="flex flex-wrap items-center gap-2"><Badge variant="outline">{libraryStatus[detail.status]}</Badge><Badge variant="outline">第 {detail.version ?? 1} 版</Badge>{detail.action && <Badge variant="outline">默认：{actionText(detail.action)}</Badge>}</div>
            {detail.description && <p className="break-words text-sm">{detail.description}</p>}
            <RoutingLibraryEntries entries={detail.entries ?? []} />
            {detail.status !== 'pending' ? detail.review_note && <p className="text-sm">审核意见：{detail.review_note}</p> : !decision ? <div className="flex flex-wrap justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setDecision('reject')}>退回</Button>
              <Button size="sm" onClick={() => setDecision('approve')}>通过</Button>
            </div> : <form className="space-y-3 rounded-md border p-3" onSubmit={e => { e.preventDefault(); void review() }}>
              <p className="text-sm">{decision === 'approve' ? '确认后，这一版会公开给站内用户。' : '请写清原因，投稿人可以看到。'}</p>
              <div className="space-y-1"><Label htmlFor="library-review-note">审核意见{decision === 'approve' ? '（可选）' : ''}</Label><Textarea maxLength={200} id="library-review-note" value={note} onChange={e => setNote(e.target.value)} required={decision === 'reject'} /></div>
              <div className="flex justify-end gap-2"><Button size="sm" variant="outline" type="button" disabled={busy} onClick={() => setDecision('')}>取消</Button>
                <Button size="sm" type="submit" disabled={busy || (decision === 'reject' && !note.trim())}>{decision === 'approve' ? '确认上架' : '确认退回'}</Button></div>
            </form>}
          </>}
        </SheetBody>
      </SheetContent>
    </Sheet>
  </section>
}
