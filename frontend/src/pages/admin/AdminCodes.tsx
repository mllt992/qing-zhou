import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { Ban, Copy, Download, Eye, EyeOff, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { BatchActions } from './CodeBatchActions'
import { apiDelete, apiGet, apiPost, apiPut, saveBlob } from '@/api'
import { copyText } from '@/utils/clipboard'
import { fmtDateTime } from '@/utils/format'
import { useToast } from '@/contexts/ToastContext'
import { FilterChoices } from '@/components/shared/FilterChoices'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Sheet, SheetBody, SheetClose, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { Pagination } from '@/components/shared/Pagination'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/EmptyState'

interface PointCode {
  batch_id?: number
  id: number
  hint?: string
  points: number
  note?: string
  status: string
  redeemed_username?: string
  redeemed_at?: number
  expires_at?: number
  created_at?: number
}

interface RegCode {
  batch_id?: number
  id: number
  code?: string
  max_uses?: number
  used?: number
  enabled?: boolean
  note?: string
  created_at: number
  group_ids?: number[]
}
interface RegCodeUse { user_id: number; username: string; email: string; used_at: number }
interface CodeGroup { id: number; name: string }
type RegStatus = 'all' | 'available' | 'exhausted' | 'disabled'
const regStatusOf = (r: RegCode): Exclude<RegStatus, 'all'> => r.enabled === false ? 'disabled' : (r.max_uses ?? 0) > 0 && (r.used ?? 0) >= r.max_uses! ? 'exhausted' : 'available'
const regLabels = { disabled: '已停用', exhausted: '已用尽', available: '可用' }
type PointStatus = 'all' | 'unused' | 'used' | 'disabled' | 'expired'
const pointLabels: Record<string, string> = { unused: '未使用', used: '已核销', disabled: '已停用', expired: '已过期', active: '未使用' }
const pointBatchSize = 100
const displayError = (e: unknown, message: string) => e instanceof Error ? e.message : message
function pointMatches(code: PointCode, query: string) {
  const q = query.trim().toLowerCase()
  return !q || [code.hint, code.note, code.redeemed_username].some((v) => v?.toLowerCase().includes(q))
}
async function getCodeList<T>(path: string, signal?: AbortSignal) {
  const data = await apiGet<T[]>(path, { signal })
  if (!Array.isArray(data)) throw new Error('接口未返回有效列表')
  return data
}


interface CodePage<T> { items: T[]; total: number }

function useCodePage<T>(path: string, debounce = false) {
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState<{ key: string; page?: CodePage<T>; error?: string }>()
  const key = [path, revision].join('#')
  useEffect(() => {
    if (!path) return
    const request = new AbortController()
    const timer = window.setTimeout(() => {
      void apiGet<CodePage<T>>(path, { signal: request.signal }).then(page => {
        if (request.signal.aborted) return
        if (!Array.isArray(page?.items) || !Number.isSafeInteger(page.total) || page.total < 0) {
          throw new Error('接口未返回有效分页数据')
        }
        setResult({ key, page })
      }).catch((err: unknown) => {
        if (!request.signal.aborted) setResult({ key, error: displayError(err, '读取注册码失败') })
      })
    }, debounce ? 200 : 0)
    return () => { window.clearTimeout(timer); request.abort() }
  }, [path, key, debounce])
  return {
    loading: result?.key !== key,
    error: result?.key === key ? result.error : undefined,
    page: result?.key === key ? result.page : undefined,
    reload: () => setRevision(n => n + 1),
  }
}

function RegCodeHistory({ id }: { id: number }) {
  const [page, setPage] = useState(1)
  const history = useCodePage<RegCodeUse>(`/api/admin/reg-codes/${id}/uses?page=${page}&page_size=20`)
  if (history.loading) return <LoadingState text="加载核销记录…" />
  if (history.error) return <ErrorState message={history.error} onRetry={history.reload} />
  if (!history.page?.items.length) return <p className="text-xs text-muted-foreground">没有注册使用记录</p>
  return <>
    <ul className="grid gap-2 text-sm [overflow-wrap:anywhere]">
      {history.page.items.map((use, i) => <li key={i}>
        <strong>{use.username || '账号已删除'}</strong> {use.email}
        <p className="text-xs text-muted-foreground">{fmtDateTime(use.used_at)}</p>
      </li>)}
    </ul>
    <Pagination page={page} pageSize={20} total={history.page.total} onPageChange={setPage} />
  </>
}

// Keep the only plaintext copy in this page. Export only generated fields.
function exportNewCodes(rows: Array<PointCode & { code: string }>) {
  const csv = [
    ['批次', '编号', '兑换码', '积分', '到期时间 (UTC)'],
    ...rows.map(row => [row.batch_id, row.id, row.code, row.points, row.expires_at ? new Date(row.expires_at * 1000).toISOString() : '']),
  ].map(row => row.map(value => `"${String(value ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n')
  saveBlob(new Blob(['\ufeff', csv, '\r\n'], { type: 'text/csv;charset=utf-8' }), `new-point-codes-${rows[0].batch_id ?? rows[0].id}.csv`)
}

function maskCode(code: string) {
  if (code.length <= 6) return '••••••'
  return `${code.slice(0, 3)}••••${code.slice(-3)}`
}

export function AdminCodes() {
  const location = useLocation()
  const toast = useToast()

  const [tab, setTab] = useState<'point' | 'reg'>(
    location.pathname.includes('reg-codes') ? 'reg' : 'point',
  )
  const [pointCodes, setPointCodes] = useState<PointCode[]>([])
  const [pointStatus, setPointStatus] = useState<PointStatus>('all')
  const [pointQuery, setPointQuery] = useState('')
  const [pointHasMore, setPointHasMore] = useState(false)
  const [pointLoading, setPointLoading] = useState(true)
  const [pointMoreLoading, setPointMoreLoading] = useState(false)
  const [pointError, setPointError] = useState('')
  const [pointMoreError, setPointMoreError] = useState('')
  const [pointRefresh, setPointRefresh] = useState(0)
  const pointHistory = useRef<AbortController | undefined>(undefined)
  const [pointPage, setPointPage] = useState(1)
  const [regStatus, setRegStatus] = useState<RegStatus>('all')
  const [regQuery, setRegQuery] = useState('')
  const [issuedRegs, setIssuedRegs] = useState<string[]>([])
  const [regPage, setRegPage] = useState(1)
  const [codeGroups, setCodeGroups] = useState<CodeGroup[]>([])
  const [groupsLoading, setGroupsLoading] = useState(true)
  const [groupsError, setGroupsError] = useState('')
  const [groupsRefresh, setGroupsRefresh] = useState(0)
  const [issuedPlain, setIssuedPlain] = useState<Array<PointCode & { code: string }>>([])

  const [revealed, setRevealed] = useState<Record<string, boolean>>({})
  const [regDelete, setRegDelete] = useState<RegCode>()
  const [deleting, setDeleting] = useState(false)
  const [record, setRecord] = useState<{ mode: 'point' | 'reg'; id: number }>()
  const [pendingCodes, setPendingCodes] = useState<{ ids: number[] } | { reg: RegCode }>()
  const [updating, setUpdating] = useState(false)
  const [selectedPointIds, setSelectedPointIds] = useState<number[]>([])
  const [pageSize, setPageSize] = useState(20)

  const [issueOpen, setIssueOpen] = useState(false)
  const [closePlain, setClosePlain] = useState<'close' | 'replace'>()
  const [groupQuery, setGroupQuery] = useState('')
  const groupMatches = codeGroups.filter(group => group.name.toLowerCase().includes(groupQuery.trim().toLowerCase()))
  const [genCount, setGenCount] = useState('5')
  const [genPoints, setGenPoints] = useState('100')
  const [genDays, setGenDays] = useState('30')
  const [genMaxUses, setGenMaxUses] = useState('1')
  const [genNote, setGenNote] = useState('')
  const [grantGroups, setGrantGroups] = useState<number[]>([])
  const [generating, setGenerating] = useState(false)
  const generatingLock = useRef(false)

  useEffect(() => {
    if (!issuedPlain.length) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [issuedPlain])

  const toggleIssue = (open: boolean) => {
    if (generatingLock.current) return
    if (open && tab === 'point' && issuedPlain.length) {
      setClosePlain('replace')
      return
    }
    setGroupQuery('')
    setIssueOpen(open)
  }

  const reloadPoints = () => { setPointRefresh((n) => n + 1); setSelectedPointIds([]); setPointPage(1) }
  const regParams = new URLSearchParams({ page: String(regPage), page_size: String(pageSize), status: regStatus, q: regQuery.trim() })
  const { loading: regLoading, page: regResult, error: regError, reload: reloadRegs } = useCodePage<RegCode>(
    tab === 'reg' ? `/api/admin/reg-codes?${regParams}` : '', !!regQuery.trim(),
  )
  const regCodes = regResult?.items ?? []
  useEffect(() => {
    if (regResult) setRegPage(n => Math.min(n, Math.max(1, Math.ceil(regResult.total / pageSize))))
  }, [regResult, pageSize])

  const copy = async (value: string) => {
    if (await copyText(value)) toast.success('已复制')
    else toast.error('复制失败，请重试或手动选择文本')
  }

  useEffect(() => {
    if (tab !== 'point') return
    const request = new AbortController()
    setPointLoading(true)
    setPointError('')
    setPointMoreError('')
    setPointMoreLoading(false)
    setPointHasMore(false)
    void getCodeList<PointCode>(`/api/admin/point-codes?status=${pointStatus}`, request.signal).then((rows) => {
      if (request.signal.aborted) return
      setPointCodes(rows)
      setPointHasMore(rows.length === pointBatchSize)
    }).catch((e: unknown) => {
      if (!request.signal.aborted) setPointError(displayError(e, '加载积分兑换码失败'))
    }).finally(() => { if (!request.signal.aborted) setPointLoading(false) })
    return () => { request.abort(); pointHistory.current?.abort(); pointHistory.current = undefined }
  }, [tab, pointStatus, pointRefresh])

  useEffect(() => {
    if (tab !== 'reg') return
    const request = new AbortController()
    setGroupsLoading(true)
    setGroupsError('')
    void getCodeList<CodeGroup>('/api/admin/user-groups', request.signal).then((rows) => {
      if (request.signal.aborted) return
      setCodeGroups(rows)
      setGrantGroups((ids) => ids.filter((id) => rows.some((row) => row.id === id)))
    }).catch((e: unknown) => {
      if (!request.signal.aborted) setGroupsError(displayError(e, '加载注册用户组失败'))
    }).finally(() => { if (!request.signal.aborted) setGroupsLoading(false) })
    return () => request.abort()
  }, [tab, groupsRefresh])

  const goPointPage = async (n: number) => {
    const matchCount = pointCodes.filter((row) => pointMatches(row, pointQuery)).length
    if ((n - 1) * pageSize < matchCount || n === 1) {
      setPointPage(n)
      return
    }
    const last = pointCodes[pointCodes.length - 1]?.id
    if (!pointHasMore || !last || pointHistory.current) return
    const request = new AbortController()
    pointHistory.current = request
    setPointMoreLoading(true)
    setPointMoreError('')
    try {
      const params = new URLSearchParams({ status: pointStatus, before: String(last) })
      const rows = await getCodeList<PointCode>(`/api/admin/point-codes?${params}`, request.signal)
      if (request.signal.aborted) return
      const seen = new Set(pointCodes.map((row) => row.id))
      const added = rows.filter((row) => row.id < last && !seen.has(row.id))
      setPointCodes([...pointCodes, ...added])
      setPointHasMore(rows.length === pointBatchSize && added.length > 0)
      if ((n - 1) * pageSize < matchCount + added.filter((row) => pointMatches(row, pointQuery)).length) setPointPage(n)
    } catch (e: unknown) {
      if (!request.signal.aborted) setPointMoreError(displayError(e, '读取较早记录失败，请重试下一页'))
    } finally {
      if (!request.signal.aborted) {
        pointHistory.current = undefined
        setPointMoreLoading(false)
      }
    }
  }

  const handleGeneratePoints = async () => {
    const count = Number(genCount), points = Number(genPoints), days = Number(genDays)
    if (!Number.isInteger(count) || count < 1 || count > 100 || !Number.isInteger(points) || points < 1 || points > 1_000_000_000
        || !Number.isInteger(days) || days < 1 || days > 3650 || [...genNote.trim()].length > 256) {
      toast.error('请填写有效的面额、数量、有效期和备注'); return
    }
    if (generatingLock.current) return
    generatingLock.current = true
    setGenerating(true)
    try {
      const res = await apiPost<{ codes?: Array<PointCode & { code: string }> }>('/api/admin/point-codes/generate', { count, points, days, note: genNote.trim() })
      const issued = Array.isArray(res?.codes) ? res.codes.filter((row) => Number.isSafeInteger(row?.id) && typeof row.code === 'string' && row.code) : []
      setIssuedPlain(issued)
      setIssueOpen(false)
      setRevealed({})
      if (issued.length) toast.success(`已签发 ${issued.length} 条积分兑换码（明文仅本次显示）`)
      else toast.error('接口未返回新码明文，请查看列表，不要重复签发')
      if (pointStatus !== 'all') setPointStatus('all')
      setPointQuery('')
      reloadPoints()
    } catch (e: unknown) {
      toast.error(displayError(e, '签发失败'))
    } finally {
      generatingLock.current = false
      setGenerating(false)
    }
  }

  const updateCodes = async () => {
    if (!pendingCodes || updating) return
    setUpdating(true)
    try {
      if ('reg' in pendingCodes) {
        const { reg } = pendingCodes
        await apiPut(`/api/admin/reg-codes/${reg.id}`, { enabled: reg.enabled === false })
        toast.success(reg.enabled === false ? '已启用注册码' : '已停用注册码')
        reloadRegs()
      } else {
        const res = await apiPost<{ disabled: number }>('/api/admin/point-codes/disable', { ids: pendingCodes.ids })
        if (!Number.isSafeInteger(res?.disabled)) throw new Error('未确认停用数量，请刷新核对')
        toast.success(`实际停用 ${res.disabled} 条积分码`)
        reloadPoints()
      }
      setPendingCodes(undefined)
    } catch (e: unknown) { toast.error(displayError(e, '修改状态失败')) }
    finally { setUpdating(false) }
  }

  const handleGenerateReg = async () => {
    const count = Number(genCount), maxUses = Number(genMaxUses)
    if (!Number.isInteger(count) || count < 1 || count > 200 || !genMaxUses.trim() || !Number.isSafeInteger(maxUses) || maxUses < 0) {
      toast.error('请输入 1–200 的签发数量，以及非负的整数使用次数'); return
    }
    if (groupsLoading || groupsError || generatingLock.current) return
    generatingLock.current = true
    setGenerating(true)
    try {
      const res = await apiPost<{ codes?: string[] }>('/api/admin/reg-codes/generate', {
        count, max_uses: maxUses, note: genNote.trim(), group_ids: grantGroups,
      })
      const issued = Array.isArray(res?.codes) ? res.codes.filter(code => typeof code === 'string' && code.length > 0) : []
      setIssuedRegs(issued)
      setIssueOpen(false)
      if (issued.length) toast.success(`已签发 ${issued.length} 条注册码`)
      else toast.error('签发结果未确认，请先查看列表')
      setRegStatus('all')
      setRegQuery('')
      setRegPage(1)
      reloadRegs()
    } catch (e: unknown) {
      toast.error(displayError(e, '签发失败'))
      reloadRegs()
    } finally {
      generatingLock.current = false
      setGenerating(false)
    }
  }

  const pointMatchesList = pointCodes.filter((row) => pointMatches(row, pointQuery))
  const pagedPoints = pointMatchesList.slice((pointPage - 1) * pageSize, pointPage * pageSize)
  const pointCanNext = pointPage * pageSize < pointMatchesList.length || pointHasMore
  const pointCountLabel = pointMoreLoading
    ? `第 ${pointPage} 页 · 读取较早记录中…`
    : pointHasMore
      ? `第 ${pointPage} 页 · 已载入${pointQuery.trim() ? '匹配' : ''} ${pointMatchesList.length} 条 · 总数未知`
      : undefined

  return (
    <div className="g87 g87-stack">
      <div className="g87-title">
        <div>
          <h1>码管理</h1>
          <p>点击批次可导出或停用整批码。旧版签发记录按单码处理。积分兑换码明文仅在签发时提供。</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={tab === 'point' ? reloadPoints : reloadRegs}>
            <RefreshCw className="h-3.5 w-3.5" /> 刷新
          </Button>
          <Sheet open={issueOpen} onOpenChange={toggleIssue}>
            <SheetTrigger asChild><Button size="sm"><Plus className="h-4 w-4" /> 批量签发</Button></SheetTrigger>
            <SheetContent size="sm">
              <SheetHeader>
                <SheetTitle>批量签发{tab === 'point' ? '积分兑换码' : '注册码'}</SheetTitle>
                <SheetDescription>{tab === 'point' ? '签发后请及时复制或导出明文，离开页面后无法恢复。' : '选择每个注册码的可用次数及注册成功后授予的用户组。'}</SheetDescription>
              </SheetHeader>
              <SheetBody>
                {tab === 'point' ? <div className="grid gap-4">
                  <div className="grid gap-1.5">
                    <Label htmlFor="pc-cnt">数量</Label>
                    <Input id="pc-cnt" type="number" value={genCount} onChange={(e) => setGenCount(e.target.value)} />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="pc-pts">面额积分</Label>
                    <Input id="pc-pts" type="number" value={genPoints} onChange={(e) => setGenPoints(e.target.value)} />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="pc-days">有效天数</Label>
                    <Input id="pc-days" type="number" value={genDays} onChange={(e) => setGenDays(e.target.value)} />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="pc-note">备注（可选）</Label>
                    <Input id="pc-note" value={genNote} onChange={(e) => setGenNote(e.target.value)} />
                  </div>
                </div> : <div className="grid gap-4">
                  <div className="grid gap-1.5">
                    <Label htmlFor="rc-cnt">数量</Label>
                    <Input id="rc-cnt" type="number" value={genCount} onChange={(e) => setGenCount(e.target.value)} />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="rc-uses">可用次数 (0=不限)</Label>
                    <Input id="rc-uses" type="number" value={genMaxUses} onChange={(e) => setGenMaxUses(e.target.value)} />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="rc-note">备注</Label>
                    <Input id="rc-note" value={genNote} onChange={(e) => setGenNote(e.target.value)} />
                  </div>
                  <fieldset disabled={groupsLoading || !!groupsError} className="space-y-2">
                    <legend className="text-sm font-medium">兑换后加入的用户组（可选）</legend>
                    {groupsLoading ? <LoadingState text="加载可选用户组…" /> : groupsError ? <p role="alert" className="text-xs text-[var(--status-danger)]">{groupsError}</p> :
                      codeGroups.length ? <>
                        <label className="grid gap-1 text-xs">
                          查找用户组（已选 {grantGroups.length} 个）
                          <Input type="search" value={groupQuery} onChange={e => setGroupQuery(e.target.value)} />
                        </label>
                        <div className="grid max-h-60 gap-1 overflow-y-auto overscroll-contain p-1 text-sm">
                          {groupMatches.length === 0 && <p className="text-muted-foreground">没有匹配的用户组</p>}
                          {groupMatches.map((group) => (
                            <label htmlFor={`code-grant-${group.id}`} key={group.id} className="flex min-h-9 items-center gap-2 [overflow-wrap:anywhere]">
                              <Checkbox id={`code-grant-${group.id}`} checked={grantGroups.includes(group.id)}
                                onCheckedChange={(checked) => setGrantGroups(ids => checked ? [...ids, group.id] : ids.filter(id => id !== group.id))} />
                              {group.name}
                            </label>
                          ))}
                        </div>
                      </> : <p className="text-xs text-muted-foreground">暂无可选用户组</p>}
                  </fieldset>
                  {groupsError && <Button size="sm" variant="outline" className="mt-2" onClick={() => setGroupsRefresh((n) => n + 1)}>重试读取用户组</Button>}
                </div>}
              </SheetBody>
              <SheetFooter>
                <SheetClose asChild><Button variant="outline" disabled={generating}>取消</Button></SheetClose>
                <Button disabled={generating || (tab === 'reg' && (groupsLoading || !!groupsError))}
                  onClick={tab === 'point' ? handleGeneratePoints : handleGenerateReg}>
                  {generating ? '签发中…' : '确认签发'}
                </Button>
              </SheetFooter>
            </SheetContent>
          </Sheet>
        </div>
      </div>

      <Tabs
        value={tab}
        onValueChange={(v) => {
          setTab(v as 'point' | 'reg')
          setRevealed({})
          setRecord(undefined)
        }}
      >
        <TabsList>
          <TabsTrigger value="point">积分兑换码</TabsTrigger>
          <TabsTrigger value="reg">注册码</TabsTrigger>
        </TabsList>

        <TabsContent value="point" className="g87-stack">
          {issuedPlain.length > 0 && (
            <div className="g87-inset mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <strong>本次签发 {issuedPlain.length} 条，明文仅当前页面可用</strong>
              <Button size="sm" variant="outline" onClick={() => exportNewCodes(issuedPlain)}><Download size={14} />导出本次明文 CSV</Button>
              <Button size="sm" variant="outline" onClick={() => copy(issuedPlain.map((row) => row.code).join('\n'))}><Copy size={14} />复制全部新码</Button>
              <Button size="sm" variant="outline" onClick={() => setClosePlain('close')}>关闭明文结果</Button>
            </div>
          )}
          <div className="g87-toolbar">
            {selectedPointIds.length > 0 && (
              <Button variant="destructive" onClick={() => setPendingCodes({ ids: selectedPointIds })}>
                <Ban className="h-3.5 w-3.5" /> 停用所选 ({selectedPointIds.length})
              </Button>
            )}
            <FilterChoices label="兑换码状态" value={pointStatus} options={[[ 'all', '全部状态' ], ['unused', pointLabels.unused], ['used', pointLabels.used], ['disabled', pointLabels.disabled], ['expired', pointLabels.expired]]}
              onChange={value => { setPointStatus(value as PointStatus); setPointPage(1); setSelectedPointIds([]) }} />
            <label className="grid w-full max-w-xs gap-1.5 text-xs">搜索已载入记录
              <Input type="search" value={pointQuery} onChange={(e) => {
                if (pointHistory.current) { pointHistory.current.abort(); pointHistory.current = undefined; setPointMoreLoading(false) }
                setPointQuery(e.target.value); setPointPage(1); setSelectedPointIds([])
              }} placeholder="尾号、备注或核销账号" />
            </label>
          </div>
          {pointLoading ? <LoadingState text="加载积分兑换码…" /> : pointError ? <ErrorState message={pointError} onRetry={reloadPoints} /> :
            <>
              {!pagedPoints.length && <EmptyState title={pointQuery ? '已载入的记录中未找到匹配项' : '暂无积分兑换码'} />}
              {pagedPoints.length > 0 &&
              <div className="g87-panel g87-table">
                <table className="g88-record-table">
                  <thead>
                    <tr>
                      <th className="g88-check-cell">选</th>
                      <th>兑换码</th>
                      <th>积分</th>
                      <th>备注</th>
                      <th className="g88-status-cell">状态</th>
                      <th>核销用户</th>
                      <th>到期时间</th>
                      <th className="g88-actions-cell">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedPoints.map((c) => {
                      const fresh = issuedPlain.find((row) => row.id === c.id)?.code
                      const key = `p-${c.id}`
                      return (
                      <tr key={c.id}>
                        <td className="g88-check-cell">
                          <Checkbox
                            aria-label={`选择积分码 #${c.id}`}
                            disabled={c.status !== 'unused' && c.status !== 'active'}
                            checked={selectedPointIds.includes(c.id)}
                            onCheckedChange={() =>
                              setSelectedPointIds((prev) =>
                                prev.includes(c.id) ? prev.filter((x) => x !== c.id) : [...prev, c.id],
                              )
                            }
                          />
                        </td>
                        <td>
                          {fresh ? <div className="g88-code">
                            <code>{revealed[key] ? fresh : maskCode(fresh)}</code>
                            <span className="g88-code-tools">
                              <Button size="icon" variant="ghost" aria-label={revealed[key] ? '隐藏积分码' : '显示积分码'} onClick={() => setRevealed((r) => ({ ...r, [key]: !r[key] }))}>{revealed[key] ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}</Button>
                              <Button size="icon" variant="ghost" aria-label="复制积分码" onClick={() => copy(fresh)}><Copy className="h-3.5 w-3.5" /></Button>
                            </span>
                          </div> : <span className="g88-hash-note">{c.hint || '••••'} · 原码不可恢复</span>}
                          {!!c.batch_id && <BatchActions kind="point" id={c.batch_id} onDisabled={reloadPoints} />}
                        </td>
                        <td className="font-semibold tabular-nums">{c.points}</td>
                        <td>{c.note || '—'}</td>
                        <td className="g88-status-cell">
                          <Badge
                            variant={
                              c.status === 'unused' || c.status === 'active'
                                ? 'ok'
                                : c.status === 'used'
                                  ? 'default'
                                  : 'danger'
                            }
                          >
                            {pointLabels[c.status] || c.status}
                          </Badge>
                        </td>
                        <td>{c.redeemed_username || '—'}</td>
                        <td className="tabular-nums">{c.expires_at ? fmtDateTime(c.expires_at) : '—'}</td>
                        <td className="g88-actions-cell">
                          <div className="g88-row-actions">
                            <Button size="sm" variant="outline" onClick={() => setRecord({ mode: 'point', id: c.id })}>使用记录</Button>
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={c.status !== 'unused' && c.status !== 'active'}
                              onClick={() => setPendingCodes({ ids: [c.id] })}
                            >
                              停用
                            </Button>
                          </div>
                        </td>
                      </tr>
                    )})}
                  </tbody>
                </table>
              </div>}
              {pointMoreError && <p role="alert" className="text-sm text-[var(--status-danger)]">{pointMoreError}</p>}
              {(pointMatchesList.length > 0 || pointHasMore) && <Pagination page={pointPage} pageSize={pageSize} total={pointMatchesList.length} onPageChange={goPointPage}
                onPageSizeChange={(size) => { if (pointHistory.current) { pointHistory.current.abort(); pointHistory.current = undefined; setPointMoreLoading(false) } setPageSize(size); setPointPage(1); setRegPage(1) }}
                hasNextPage={pointCanNext && !pointMoreLoading} countLabel={pointCountLabel} />}
            </>
          }
        </TabsContent>

        <TabsContent value="reg" className="g87-stack">
          {issuedRegs.length > 0 && <div className="g87-panel flex flex-wrap items-center gap-2">
            <span>本次签发 {issuedRegs.length} 个注册码</span>
            <Button size="sm" variant="outline" onClick={() => void copy(issuedRegs.join('\n'))}><Copy size={14} />复制全部新注册码</Button>
          </div>}
          <div className="g87-toolbar">
            <FilterChoices label="注册码状态" value={regStatus} options={[[ 'all', '全部状态' ], ['available', '可用'], ['exhausted', '已用尽'], ['disabled', '已停用']]}
              onChange={value => { setRegStatus(value as RegStatus); setRegPage(1) }} />
            <label className="grid w-full max-w-xs gap-1.5 text-xs">搜索注册码
              <Input type="search" placeholder="注册码、备注、核销用户或邮箱" value={regQuery} onChange={e => {setRegQuery(e.target.value); setRegPage(1)}} />
            </label>
          </div>
          {regLoading ? <LoadingState text="加载注册码…" /> : regError ? <ErrorState message={regError} onRetry={reloadRegs} /> : regCodes.length === 0 ? (
            <EmptyState title={regQuery || regStatus !== 'all' ? '没有匹配的注册码' : '暂无注册码'} />
          ) : (
            <>
              <div className="g87-panel g87-table">
                <table className="g88-record-table">
                  <thead>
                    <tr>
                      <th>注册码</th>
                      <th>使用次数</th>
                      <th>备注</th>
                      <th className="g88-status-cell">状态</th>
                      <th>创建时间</th>
                      <th className="g88-actions-cell">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {regCodes.map((rc) => {
                      const key = `r-${rc.id}`
                      const shown = Boolean(revealed[key])
                      const state = regStatusOf(rc)
                      return (
                        <tr key={rc.id}>
                          <td>
                            <div className="g88-code">
                              <code className="font-mono">{rc.code ? (shown ? rc.code : maskCode(rc.code)) : '—'}</code>
                              {rc.code && (
                                <div className="g88-code-tools">
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    aria-label={shown ? '隐藏注册码' : '显示注册码'}
                                    onClick={() => setRevealed((r) => ({ ...r, [key]: !r[key] }))}
                                  >
                                    {shown ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    aria-label="复制注册码"
                                    onClick={() => rc.code && copy(rc.code)}
                                  >
                                    <Copy className="h-3.5 w-3.5" />
                                  </Button>
                                </div>
                              )}
                            </div>
                            {!!rc.batch_id && <BatchActions kind="reg" id={rc.batch_id} onDisabled={reloadRegs} />}
                          </td>
                          <td className="tabular-nums">
                            {rc.used ?? 0} / {rc.max_uses ? rc.max_uses : '不限'}
                          </td>
                          <td>{rc.note || '—'}{Boolean(rc.group_ids?.length) && <div className="text-xs text-muted-foreground">用户组：{rc.group_ids?.map(id => codeGroups.find(g => g.id === id)?.name || `#${id}`).join('、')}</div>}</td>
                          <td className="g88-status-cell">
                            <Badge variant={state === 'available' ? 'ok' : state === 'exhausted' ? 'warn' : 'default'}>
                              {regLabels[state]}
                            </Badge>
                          </td>
                          <td className="tabular-nums">{fmtDateTime(rc.created_at)}</td>
                          <td className="g88-actions-cell">
                            <div className="g88-row-actions">
                              <Button variant="outline" size="sm" onClick={() => setRecord({ mode: 'reg', id: rc.id })}>使用记录</Button>
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => setPendingCodes({ reg: rc })}
                              >
                                {rc.enabled !== false ? '停用' : '启用'}
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                aria-label="删除注册码"
                                onClick={() => setRegDelete(rc)}
                              >
                                <Trash2 className="h-3.5 w-3.5 text-[var(--status-danger)]" />
                              </Button>
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <Pagination page={regPage} pageSize={pageSize} total={regResult?.total ?? 0} onPageChange={setRegPage} onPageSizeChange={(size) => { setPageSize(size); setPointPage(1); setRegPage(1) }} />
            </>
          )}
        </TabsContent>
      </Tabs>
      <ConfirmDialog open={!!closePlain} onOpenChange={open => { if (!open) setClosePlain(undefined) }}
        title="已保存本次积分码明文？" description="请先复制或导出。关闭本次结果后，服务器无法恢复明文。"
        confirmText="已保存，关闭明文" destructive onConfirm={() => {
          setIssuedPlain([])
          setRevealed({})
          setIssueOpen(closePlain === 'replace')
          setClosePlain(undefined)
        }} />
      {pendingCodes && <ConfirmDialog open onOpenChange={open => { if (!open && !updating) setPendingCodes(undefined) }}
        title={'reg' in pendingCodes
          ? `${pendingCodes.reg.enabled === false ? '启用' : '停用'}注册码 #${pendingCodes.reg.id}？`
          : `停用选中的 ${pendingCodes.ids.length} 条积分兑换码？`}
        description={'reg' in pendingCodes
          ? '仅修改这一个码。已使用次数和用户记录保持不变。'
          : '仅停用选中的未核销码。已到账积分保持不变，停用后无法恢复。'}
        confirmText="确认修改" destructive={'ids' in pendingCodes || pendingCodes.reg.enabled !== false} loading={updating} onConfirm={updateCodes} />}
      <ConfirmDialog open={!!regDelete} onOpenChange={(open) => { if (!open && !deleting) setRegDelete(undefined) }}
        title="删除此注册码？" description="删除后此码不能再使用，操作不可撤销。" confirmText="确认删除注册码"
        destructive loading={deleting} onConfirm={async () => {
          if (!regDelete || deleting) return
          setDeleting(true)
          try { await apiDelete(`/api/admin/reg-codes/${regDelete.id}`); toast.success('已删除注册码'); setRegDelete(undefined); setRecord(undefined); reloadRegs() }
          catch (e: unknown) { toast.error(displayError(e, '删除注册码失败')) }
          finally { setDeleting(false) }
        }} />
      {record && <Sheet open onOpenChange={open => { if (!open) setRecord(undefined) }}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>{record.mode === 'point' ? '积分兑换码' : '注册码'}使用记录</SheetTitle>
            <SheetDescription>编号 #{record.id}</SheetDescription>
          </SheetHeader>
          <SheetBody className="space-y-3">
            {record.mode === 'point' ? (() => {
              const item = pointCodes.find((code) => code.id === record.id)
              return item?.redeemed_at ? <p className="text-xs">{item.redeemed_username || '账号已删除'} · {fmtDateTime(item.redeemed_at)}</p> : <p className="text-xs text-muted-foreground">没有核销记录</p>
            })() : (() => {
              const item = regCodes.find((code) => code.id === record.id)
              const groups = item?.group_ids?.map((id) => codeGroups.find((group) => group.id === id)?.name ?? `#${id}`)
              return <><p className="text-xs">绑定用户组：{groups?.join('、') || '无'}</p><RegCodeHistory id={record.id} /></>
            })()}
          </SheetBody>
          <SheetFooter><SheetClose asChild><Button variant="outline">关闭记录</Button></SheetClose></SheetFooter>
        </SheetContent>
      </Sheet>}
    </div>
  )
}
