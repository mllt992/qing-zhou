import { DisclosureSummary } from '@/components/shared/DisclosureSummary'
import { useEffect, useState } from 'react'
import { ArrowUp, Download, ExternalLink, RefreshCw, RotateCcw } from 'lucide-react'
import { apiDownload, apiGet, apiPost } from '@/api'
import { fmtBytes, fmtDate } from '@/utils/format'
import { mdToHtml } from '@/utils/markdown'
import { useToast } from '@/contexts/ToastContext'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { EmptyState, LoadingState } from '@/components/shared/EmptyState'

interface UpdateInfo {
  current: string
  latest: string
  name?: string
  notes?: string
  url?: string
  dev?: boolean
  update_available: boolean
  downloadable?: boolean
  asset_name?: string
}

interface SnapshotInfo {
  id: string
  source_version?: string
  target_version?: string
  created_at?: number
  size_bytes?: number
}

interface RollbackState {
  available: boolean
  version?: string
  saved_at?: number
  reason?: string
  snapshot?: SnapshotInfo
}

interface UpdateProgress { status: string; message?: string; percent?: number; current?: string }

interface ReleaseInfo {
  tag: string
  name?: string
  published_at?: string
  notes?: string
  downloadable?: boolean
}

export function AdminUpdate() {
  const toast = useToast()
  const [checkInfo, setCheckInfo] = useState<UpdateInfo | null>(null)
  const [statusInfo, setStatusInfo] = useState<UpdateProgress | null>(null)
  const [rollbackState, setRollbackState] = useState<RollbackState | null>(null)
  const [snapshots, setSnapshots] = useState<SnapshotInfo[]>([])
  const [releases, setReleases] = useState<ReleaseInfo[]>([])
  const [loading, setLoading] = useState(true)
  const [applyTarget, setApplyTarget] = useState<string | null>(null)
  const [rollbackOpen, setRollbackOpen] = useState(false)
  const [checkError, setCheckError] = useState('')
  const [watching, setWatching] = useState(false)
  const [starting, setStarting] = useState(false)
  const [rollbackError, setRollbackError] = useState('')
  const [snapshotsError, setSnapshotsError] = useState('')
  const [releasesError, setReleasesError] = useState('')
  const [releaseCurrent, setReleaseCurrent] = useState('')

  const load = async () => {
    setCheckError('')
    setLoading(true)
    const [cRes, sRes, rRes, snRes, relRes] = await Promise.allSettled([
      apiGet<UpdateInfo>('/api/admin/update/check'),
      apiGet<UpdateProgress>('/api/admin/update/status'),
      apiGet<RollbackState>('/api/admin/update/rollback'),
      apiGet<{ snapshots?: SnapshotInfo[]; retention_count?: number }>('/api/admin/update/snapshots'),
      apiGet<{ current?: string; releases?: ReleaseInfo[] }>('/api/admin/update/releases'),
    ])
    if (cRes.status === 'fulfilled' && cRes.value?.current) {
      setCheckInfo(cRes.value)
      window.dispatchEvent(new CustomEvent('qz:update-checked', { detail: cRes.value }))
    } else {
      setCheckError(cRes.status === 'rejected' ? cRes.reason?.message || '版本检查失败' : '暂时无法确认当前版本')
    }
    if (sRes.status === 'fulfilled') setStatusInfo(sRes.value)
    if (rRes.status === 'fulfilled' && rRes.value) { setRollbackState(rRes.value); setRollbackError('') }
    else { setRollbackState(null); setRollbackError('无法读取回滚状态，请重新检查。') }
    if (snRes.status === 'fulfilled' && snRes.value) {
      setSnapshots(Array.isArray(snRes.value) ? snRes.value : snRes.value.snapshots || [])
      setSnapshotsError('')
    } else { setSnapshots([]); setSnapshotsError('无法读取升级快照，请重新检查。') }
    if (relRes.status === 'fulfilled' && relRes.value) {
      setReleases(relRes.value.releases || [])
      setReleaseCurrent(relRes.value.current || '')
      setReleasesError('')
    } else { setReleases([]); setReleaseCurrent(''); setReleasesError('无法读取历史版本，请重新检查。') }
    setLoading(false)
  }

  useEffect(() => {
    load()
  }, [])

  const busy = !!statusInfo?.status && !['idle', 'failed'].includes(statusInfo.status)
  useEffect(() => {
    if (!watching && !busy) return
    let active = true
    let ticks = 0
    const timer = window.setInterval(() => {
      if (++ticks > 300) {
        window.clearInterval(timer)
        setWatching(false)
        setStatusInfo(null)
        setCheckError('无法确认更新结果，请重新检查。')
        return
      }
      apiGet<UpdateProgress>('/api/admin/update/status', { timeoutMs: 3000 }).then(result => {
        if (!active || !result?.status) return
        setStatusInfo(result)
        if (result.status === 'failed' || result.status === 'idle') {
          setWatching(false)
          load()
        }
      }).catch(() => {}) // a short restart can temporarily interrupt status requests
    }, 2000)
    return () => { active = false; window.clearInterval(timer) }
  }, [watching, busy])
  const hasUpdate = Boolean(checkInfo?.update_available)
  const releaseHistory = releases.slice(0, 5)
  const primaryTag = checkInfo?.latest || checkInfo?.current
  const primaryNotesInHistory = releaseHistory.some((rel) => rel.tag === primaryTag && Boolean(rel.notes?.trim()))

  if (loading && !checkInfo) return <LoadingState text="检查版本更新…" />

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">版本更新</h1>
          <p className="text-xs text-muted-foreground">在线检查安装新版本，以及查看升级快照与版本回滚</p>
        </div>
        <Button variant="outline" size="sm" onClick={load}>
          <RefreshCw className="h-3.5 w-3.5" /> 重新检查
        </Button>
      </div>

      <Tabs defaultValue="online">
        <TabsList>
          <TabsTrigger value="online">在线更新</TabsTrigger>
          <TabsTrigger value="rollback">版本与回滚 ({snapshots.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="online" className="space-y-4">
          {checkError && <p role="alert" className="text-xs text-[var(--status-danger)]">版本检查失败：{checkError}</p>}
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-1">
                  <CardTitle className="flex flex-wrap items-center gap-2">
                    <span>当前版本：{checkInfo?.current || '—'}</span>
                    {checkInfo?.dev && <Badge variant="warn">开发构建</Badge>}
                    {hasUpdate ? (
                      <Badge variant="info">
                        <ArrowUp className="h-3 w-3" /> {checkInfo?.downloadable ? `NEW ${checkInfo.latest}` : `发现 ${checkInfo?.latest} · 安装包未就绪`}
                      </Badge>
                    ) : (
                      <Badge variant={checkInfo && !checkError ? 'ok' : 'default'}>{checkInfo && !checkError ? '已是最新版本' : '尚未确认最新版本'}</Badge>
                    )}
                  </CardTitle>
                  <CardDescription>
                    {hasUpdate
                      ? `最新版本：${checkInfo?.latest}${checkInfo?.downloadable ? '（可在线升级）' : '（尚无适配安装包）'}`
                      : `最新版本：${checkInfo?.latest || checkInfo?.current || '—'}`}
                  </CardDescription>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {checkInfo?.url && (
                    <Button variant="outline" size="sm" asChild>
                      <a href={checkInfo.url} target="_blank" rel="noopener noreferrer">
                        <ExternalLink className="h-3.5 w-3.5" /> 发布页
                      </a>
                    </Button>
                  )}
                  {hasUpdate && (
                    <Button
                      size="sm"
                      disabled={!checkInfo?.downloadable || busy || watching || starting || loading || !!checkError}
                      onClick={() => setApplyTarget(checkInfo?.latest || '')}
                    >
                      <ArrowUp className="h-3.5 w-3.5" /> 立即更新
                    </Button>
                  )}
                </div>
              </div>
            </CardHeader>
            {checkInfo?.notes && !primaryNotesInHistory && (
              <CardContent>
                <div
                  className="space-y-2 rounded-md bg-muted/60 p-3.5 text-xs leading-relaxed"
                  dangerouslySetInnerHTML={{ __html: mdToHtml(checkInfo.notes) }}
                />
              </CardContent>
            )}
          </Card>

          {statusInfo && statusInfo.status && statusInfo.status !== 'idle' && (
            <Card className="p-4 text-xs">
              <div className="font-semibold">更新任务状态：{statusInfo.status}</div>
              {statusInfo.message && (
                <p className="mt-1 text-muted-foreground">{statusInfo.message}</p>
              )}
            </Card>
          )}
          {(releaseHistory.length > 0 || releasesError) && (
            <Card>
              <CardHeader>
                <CardTitle>最近版本更新</CardTitle>
                <CardDescription>按发布时间从新到旧，默认展示更新说明，可逐条收起</CardDescription>
              </CardHeader>
              <CardContent>
                {releasesError && <p role="alert" className="text-xs text-[var(--status-danger)]">{releasesError}</p>}
                <div className="space-y-2">
                  {releaseHistory.map((rel) => {
                    const isCurrent = rel.tag === (releaseCurrent || checkInfo?.current)
                    const notes = rel.notes?.trim()
                    const date = rel.published_at ? new Date(rel.published_at) : null
                    return (
                      <details key={rel.tag} open className="rounded-md bg-muted/50">
                        <DisclosureSummary className="cursor-pointer flex-wrap gap-x-2 gap-y-1 rounded-md px-3 py-2.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                          <span className="ml-1 font-semibold">{rel.tag}</span>
                          {isCurrent && <Badge className="ml-2" variant="info">当前版本</Badge>}
                          {date && Number.isFinite(date.getTime()) && (
                            <time dateTime={rel.published_at} className="ml-2 text-xs text-muted-foreground">
                              {date.toLocaleDateString('zh-CN')}
                            </time>
                          )}
                        </DisclosureSummary>
                        {notes ? (
                          <div className="space-y-2 overflow-x-auto break-words px-3 pb-3 text-xs leading-relaxed"
                            dangerouslySetInnerHTML={{ __html: mdToHtml(notes) }}
                          />
                        ) : (
                          <p className="px-3 pb-3 text-xs text-muted-foreground">暂无更新说明</p>
                        )}
                      </details>
                    )
                  })}
                </div>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="rollback" className="space-y-4">
          <Card className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1 text-xs">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <span>二进制版本回滚</span>
                  <Badge variant={rollbackState?.available ? 'ok' : 'default'}>
                    {rollbackState?.available ? '可用' : '不可用'}
                  </Badge>
                </div>
                <p className="text-muted-foreground">
                  {rollbackState?.available
                    ? `本机保留上一版本：${rollbackState.version || '未知'}${
                        rollbackState.saved_at ? `（保存于 ${fmtDate(rollbackState.saved_at)}）` : ''
                      }`
                    : rollbackError || rollbackState?.reason || '本机暂无可回滚的旧版二进制备份'}
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                disabled={!rollbackState?.available || busy || watching || starting || loading}
                onClick={() => setRollbackOpen(true)}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {rollbackState?.version ? `回滚到 ${rollbackState.version}` : '回滚上一版本'}
              </Button>
            </div>
          </Card>

          {releasesError && <p role="alert">{releasesError}</p>}
          {releases.length > 0 && (
            <Card className="p-4 space-y-3">
              <div className="text-sm font-semibold">安装指定版本 ({releases.length})</div>
              <div className="divide-y divide-border text-xs">
                {releases.slice(0, 10).map((rel) => (
                  <div key={rel.tag} className="flex items-center justify-between gap-3 py-2">
                    <div>
                      <span className="font-mono font-semibold">{rel.tag}</span>
                      {rel.published_at && (
                        <span className="ml-2 text-muted-foreground">{rel.published_at.slice(0, 10)}</span>
                      )}
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={rel.tag === (releaseCurrent || checkInfo?.current) || rel.downloadable !== true || busy || watching || starting || loading}
                      onClick={() => setApplyTarget(rel.tag)}
                    >
                      {rel.tag === (releaseCurrent || checkInfo?.current) ? '当前版本' : rel.downloadable ? '安装此版本' : '无可用安装包'}
                    </Button>
                  </div>
                ))}
              </div>
            </Card>
          )}

          <Card className="p-4 space-y-3">
            <div className="text-sm font-semibold">升级前数据库快照 ({snapshots.length})</div>
            {snapshotsError ? <p role="alert">{snapshotsError}</p> : snapshots.length === 0 ? (
              <EmptyState title="暂无升级快照" />
            ) : (
              <div className="divide-y divide-border text-xs">
                {snapshots.map((sn) => (
                  <div key={sn.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                    <div>
                      <div className="font-mono font-medium">
                        {sn.source_version && sn.target_version
                          ? `${sn.source_version} → ${sn.target_version}`
                          : sn.id}
                      </div>
                      <div className="text-muted-foreground tabular-nums">
                        {sn.created_at ? fmtDate(sn.created_at) : ''}
                        {sn.size_bytes ? ` · ${fmtBytes(sn.size_bytes)}` : ''}
                      </div>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        apiDownload(
                          `/api/admin/update/snapshots/${encodeURIComponent(sn.id)}/download`,
                          `${sn.id}.db`,
                          { timeoutMs: 300_000 },
                        ).catch((e) => toast.error(e?.message || '下载失败'))
                      }
                    >
                      <Download className="h-3.5 w-3.5" /> 下载
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </TabsContent>
      </Tabs>

      <ConfirmDialog
        open={applyTarget !== null}
        onOpenChange={(o) => { if (!o && !starting) setApplyTarget(null) }}
        title={`确认安装版本 ${applyTarget || checkInfo?.latest}？`}
        description="更新过程会自动保存升级前快照并重启面板服务。"
        confirmText="确认安装"
        loading={starting}
        onConfirm={async () => {
          if (starting || busy || watching || loading) return
          setStarting(true)
          try {
            await apiPost('/api/admin/update/apply', applyTarget ? { version: applyTarget } : undefined)
            toast.success('已启动在线更新任务')
            setApplyTarget(null)
            setWatching(true)
          } catch (e: any) {
            toast.error(e?.message || '启动更新失败')
          } finally { setStarting(false) }
        }}
      />

      <ConfirmDialog
        open={rollbackOpen}
        onOpenChange={(o) => { if (!starting) setRollbackOpen(o) }}
        title="确认回滚到上一版本？"
        description="二进制回滚不等于数据库降级；请先确认已下载对应快照。"
        confirmText="确认回滚"
        destructive
        loading={starting}
        onConfirm={async () => {
          if (starting || busy || watching || loading) return
          setStarting(true)
          try {
            await apiPost('/api/admin/update/rollback')
            toast.success('已发起版本回滚')
            setRollbackOpen(false)
            setWatching(true)
          } catch (e: any) {
            toast.error(e?.message || '回滚失败')
          } finally { setStarting(false) }
        }}
      />
    </div>
  )
}
