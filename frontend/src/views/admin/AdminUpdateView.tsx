/**
 * [INPUT]: depends on react, @heroui/react Button/Spinner, apiGet/apiPost/apiDownload, ConfirmModal, ReuiBlocks, mdToHtml
 * [OUTPUT]: exports AdminUpdateView online release updater, version downgrade picker, rollback, and SQLite snapshot manager
 * [POS]: admin route /admin/update
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button, Spinner } from '@heroui/react'
import { ArrowRight, CloudDownload, Download, ExternalLink, RefreshCw, RotateCcw } from 'lucide-react'
import { apiDownload, apiGet, apiPost } from '@/api/client'
import { ConfirmModal } from '@/components/ConfirmModal'
import { SectionCard, StatusPill } from '@/components/ui/ReuiBlocks'
import { appToast } from '@/components/ui/ToastProvider'
import { fmtDate } from '@/utils/format'
import { mdToHtml } from '@/utils/markdown'

interface ReleaseInfo {
  tag: string
  name: string
  published_at: string
  prerelease: boolean
  downloadable: boolean
  asset_size: number
  relation: 'current' | 'newer' | 'older' | 'unknown'
}

interface SnapshotInfo {
  id: string
  source_version: string
  target_version: string
  source_revision: string
  created_at: number
  size: number
  sha256: string
}

interface RollbackState {
  snapshot?: SnapshotInfo
  available: boolean
  version: string
  reason?: string
  size?: number
  saved_at?: number
}

interface UpdateInfo {
  current: string
  latest: string
  name: string
  notes: string
  url: string
  published_at: string
  update_available: boolean
  downloadable: boolean
  asset_name: string
  asset_size: number
  dev: boolean
}

const OFFLINE_GIVE_UP_MS = 300_000
const TOTAL_GIVE_UP_MS = 900_000

const PHASE_LABELS: Record<string, string> = {
  idle: '空闲',
  downloading: '下载中',
  verifying: '校验中',
  snapshotting: '创建数据库快照',
  installing: '安装中',
  restarting: '重启中',
  failed: '更新失败',
}

export function AdminUpdateView() {
  const [loading, setLoading] = useState(false)
  const [updating, setUpdating] = useState(false)
  const [info, setInfo] = useState<UpdateInfo | null>(null)
  const [rollback, setRollback] = useState<RollbackState | null>(null)
  const [snapshots, setSnapshots] = useState<SnapshotInfo[]>([])
  const [snapshotRetention, setSnapshotRetention] = useState(5)
  const [snapshotLoading, setSnapshotLoading] = useState(false)
  const [snapshotError, setSnapshotError] = useState('')
  const [downloadingSnapshot, setDownloadingSnapshot] = useState('')
  const [releases, setReleases] = useState<ReleaseInfo[]>([])
  const [relLoading, setRelLoading] = useState(false)
  const [selectedTag, setSelectedTag] = useState('')

  const [progress, setProgress] = useState({
    status: 'idle',
    message: '',
    percent: 0,
    target_version: '',
    offline: false,
  })
  const [confirmKind, setConfirmKind] = useState<'latest' | 'tag' | 'rollback' | null>(null)

  const pollTimerRef = useRef<number | undefined>(undefined)
  const pollStartRef = useRef(0)
  const lastOkRef = useRef(0)

  const check = useCallback(async () => {
    setLoading(true)
    try {
      setInfo(await apiGet<UpdateInfo>('/api/admin/update/check'))
    } catch (e: any) {
      appToast.error(e?.message || '检查更新失败')
    } finally {
      setLoading(false)
    }
  }, [])

  const loadRollback = useCallback(async () => {
    try {
      setRollback(await apiGet<RollbackState>('/api/admin/update/rollback'))
    } catch {}
  }, [])

  const loadSnapshots = useCallback(async () => {
    setSnapshotLoading(true)
    setSnapshotError('')
    try {
      const data = await apiGet<{ snapshots: SnapshotInfo[]; retention_count: number }>('/api/admin/update/snapshots')
      setSnapshots(data?.snapshots || [])
      setSnapshotRetention(data?.retention_count || 5)
    } catch (e: any) {
      setSnapshotError(e?.message || '读取升级快照失败')
    } finally {
      setSnapshotLoading(false)
    }
  }, [])

  useEffect(() => {
    void check()
    void loadRollback()
    void loadSnapshots()
    return () => {
      if (pollTimerRef.current) window.clearTimeout(pollTimerRef.current)
    }
  }, [check, loadRollback, loadSnapshots])

  async function loadReleases() {
    setRelLoading(true)
    try {
      const data = await apiGet<{ current: string; releases: ReleaseInfo[] }>('/api/admin/update/releases')
      const list = data?.releases || []
      setReleases(list)
      if (!list.length) appToast.warning('该仓库没有可用的发布版本')
    } catch (e: any) {
      appToast.error(e?.message || '获取版本列表失败')
    } finally {
      setRelLoading(false)
    }
  }

  async function downloadSnapshot(s: SnapshotInfo) {
    if (downloadingSnapshot) return
    setDownloadingSnapshot(s.id)
    try {
      await apiDownload(`/api/admin/update/snapshots/${encodeURIComponent(s.id)}/download`, `${s.id}.db`, {
        timeoutMs: 300_000,
      })
    } catch (e: any) {
      appToast.error(e?.message || '下载升级快照失败')
    } finally {
      setDownloadingSnapshot('')
    }
  }

  const poll = useCallback(async () => {
    let isOffline = false
    try {
      const st = await apiGet<any>('/api/admin/update/status')
      lastOkRef.current = Date.now()
      if (st.status === 'idle') {
        setUpdating(false)
        setProgress({ status: 'idle', message: '更新完成，即将刷新', percent: 100, target_version: '', offline: false })
        appToast.success(`已更新到 ${st.current || '最新版本'}，即将刷新页面`)
        window.setTimeout(() => window.location.reload(), 1500)
        return
      }
      setProgress({
        status: st.status,
        message: st.message || PHASE_LABELS[st.status] || st.status,
        percent: st.percent || 0,
        target_version: st.target_version || '',
        offline: false,
      })
      if (st.status === 'failed') {
        setUpdating(false)
        appToast.error(st.message || '更新失败')
        void loadSnapshots()
        void loadRollback()
        return
      }
    } catch {
      isOffline = true
      const secs = Math.round((Date.now() - lastOkRef.current) / 1000)
      setProgress((prev) => ({
        ...prev,
        offline: true,
        message: `服务重启中，等待恢复…（已等待 ${secs} 秒）`,
      }))
    }

    if (isOffline && Date.now() - lastOkRef.current > OFFLINE_GIVE_UP_MS) {
      setUpdating(false)
      setProgress((prev) => ({
        ...prev,
        status: 'failed',
        offline: true,
        message: `面板已有 ${Math.round(OFFLINE_GIVE_UP_MS / 60000)} 分钟连不上，请执行 journalctl -u qingzhou -n 200 排查。`,
      }))
      appToast.error('新版本可能启动失败，请查看提示')
      return
    }
    if (Date.now() - pollStartRef.current > TOTAL_GIVE_UP_MS) {
      setUpdating(false)
      appToast.warning('更新耗时过长，请手动刷新页面确认结果')
      return
    }
    pollTimerRef.current = window.setTimeout(() => void poll(), 1500)
  }, [loadRollback, loadSnapshots])

  function beginProgress(msg: string, target: string, phase = 'downloading') {
    setUpdating(true)
    setProgress({ status: phase, message: msg, percent: 0, target_version: target, offline: false })
    pollStartRef.current = Date.now()
    lastOkRef.current = Date.now()
    void poll()
  }

  async function executeConfirmed() {
    const kind = confirmKind
    setConfirmKind(null)
    if (kind === 'rollback') {
      try {
        await apiPost('/api/admin/update/rollback')
        beginProgress('正在回滚…', rollback?.version || '', 'verifying')
      } catch (e: any) {
        appToast.error(e?.message || '无法启动回滚')
      }
      return
    }
    const tag = kind === 'tag' ? selectedTag : undefined
    try {
      await apiPost('/api/admin/update/apply', tag ? { version: tag } : undefined)
      beginProgress('准备下载…', tag || '')
    } catch (e: any) {
      appToast.error(e?.message || '无法启动更新')
    }
  }

  const selectedRelease = useMemo(() => releases.find((r) => r.tag === selectedTag) || null, [releases, selectedTag])
  const publishedText = useMemo(() => {
    if (!info?.published_at) return ''
    const t = Math.floor(new Date(info.published_at).getTime() / 1000)
    return Number.isFinite(t) ? fmtDate(t) : ''
  }, [info?.published_at])

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-foreground">在线更新</h2>
          <p className="mt-0.5 text-xs text-muted">检查版本、查看发布说明、安装指定版本与升级前快照管理。</p>
        </div>
        <div className="flex items-center gap-2">
          {info?.url ? (
            <a
              href={info.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-medium text-foreground hover:border-accent/50"
            >
              GitHub 发布页
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          ) : null}
          <Button size="sm" variant="outline" isPending={loading} onPress={() => void check()}>
            <RefreshCw className="h-3.5 w-3.5" />
            检查更新
          </Button>
          {info?.update_available ? (
            <Button
              size="sm"
              variant="primary"
              isPending={updating}
              isDisabled={updating || !info.downloadable}
              onPress={() => setConfirmKind('latest')}
            >
              <CloudDownload className="h-3.5 w-3.5" />
              {updating ? '更新中…' : '立即更新'}
            </Button>
          ) : null}
        </div>
      </div>

      {loading && !info ? (
        <div className="flex justify-center py-12">
          <Spinner />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 items-center gap-3 md:grid-cols-[1fr_auto_1fr]">
            <div className="rounded-[20px] border border-border bg-surface p-5 shadow-surface">
              <div className="text-xs text-muted">当前版本</div>
              <div className="mt-1 flex items-center gap-2">
                <span className="text-2xl font-bold tracking-tight text-foreground">{info?.current || '—'}</span>
                {info?.dev ? <StatusPill status="warning" label="开发构建" /> : null}
              </div>
            </div>
            <ArrowRight className="mx-auto hidden h-5 w-5 text-muted md:block" />
            <div
              className={`rounded-[20px] border bg-surface p-5 shadow-surface ${
                info?.update_available ? 'border-accent/50' : 'border-border'
              }`}
            >
              <div className="text-xs text-muted">最新版本</div>
              <div className="mt-1 flex items-center gap-2">
                <span className="text-2xl font-bold tracking-tight text-foreground">{info?.latest || '—'}</span>
                {info ? (
                  <StatusPill
                    status={info.update_available ? 'online' : 'info'}
                    label={info.update_available ? '可更新' : '已是最新'}
                  />
                ) : null}
              </div>
            </div>
          </div>

          {info && info.update_available && !info.downloadable ? (
            <div className="rounded-xl border border-warning/40 bg-warning/10 px-4 py-2.5 text-xs text-warning">
              最新发布未提供适配当前架构的二进制（{info.asset_name}），无法一键更新。
            </div>
          ) : null}

          {updating || progress.status === 'failed' ? (
            <SectionCard title={progress.offline ? '等待服务恢复' : PHASE_LABELS[progress.status] || progress.status}>
              <div className="space-y-2">
                <div className="h-2 w-full overflow-hidden rounded-full bg-surface-secondary">
                  <div
                    className={`h-full transition-all duration-300 ${
                      progress.status === 'failed' ? 'bg-danger' : 'bg-accent'
                    }`}
                    style={{ width: `${Math.min(100, Math.max(4, progress.percent || 0))}%` }}
                  />
                </div>
                <div className={`text-xs ${progress.status === 'failed' ? 'text-danger' : 'text-muted'}`}>
                  {progress.message}
                </div>
              </div>
            </SectionCard>
          ) : null}

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <SectionCard
              title="回滚到上一个版本"
              extra={<StatusPill status={rollback?.available ? 'online' : 'info'} label={rollback?.available ? '可用' : '不可用'} />}
            >
              <div className="space-y-3 text-xs leading-relaxed text-muted">
                {rollback?.available ? (
                  <p>
                    本机保留了上一版本二进制（<strong className="text-foreground">{rollback.version || '未知'}</strong>
                    {rollback.saved_at ? `，保存于 ${fmtDate(rollback.saved_at)}` : ''}），回滚无需联网。
                  </p>
                ) : (
                  <p>{rollback?.reason || '本机没有保留上一个版本。'}</p>
                )}
                <div className="rounded-xl border border-warning/35 bg-warning/10 px-3 py-2 text-warning">
                  <strong>二进制回滚不等于数据库降级。</strong>回滚前请下载对应升级前快照；页面不会自动恢复数据库。
                </div>
                {rollback?.snapshot ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface-secondary/50 px-3 py-2">
                    <span>
                      对应快照：{rollback.snapshot.source_version} → {rollback.snapshot.target_version}（
                      {fmtDate(rollback.snapshot.created_at)}）
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      isPending={downloadingSnapshot === rollback.snapshot.id}
                      onPress={() => void downloadSnapshot(rollback.snapshot!)}
                    >
                      <Download className="h-3.5 w-3.5" />
                      下载对应快照
                    </Button>
                  </div>
                ) : null}
                <Button
                  size="sm"
                  variant="secondary"
                  isDisabled={!rollback?.available || updating}
                  onPress={() => setConfirmKind('rollback')}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  {rollback?.version ? `回滚到 ${rollback.version}` : '回滚到上一个版本'}
                </Button>
              </div>
            </SectionCard>

            <SectionCard
              title="安装指定版本"
              extra={
                <Button size="sm" variant="outline" isPending={relLoading} onPress={() => void loadReleases()}>
                  {releases.length ? '刷新列表' : '加载版本列表'}
                </Button>
              }
            >
              <div className="space-y-3 text-xs leading-relaxed text-muted">
                <p>可用于切换历史版本（降级前请先下载匹配的历史快照）。每次安装前会自动生成一致性快照。</p>
                {releases.length ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={selectedTag}
                      onChange={(e) => setSelectedTag(e.target.value)}
                      className="h-9 min-w-[220px] flex-1 rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground outline-none focus:border-accent"
                    >
                      <option value="">选择版本…</option>
                      {releases.map((r) => (
                        <option key={r.tag} value={r.tag} disabled={r.relation === 'current'}>
                          {r.tag}
                          {r.relation === 'current' ? ' · 当前' : r.relation === 'older' ? ' · 更旧' : ' · 更新'}
                          {r.prerelease ? ' · 预发布' : ''}
                          {!r.downloadable ? ' · 无本架构产物' : ''}
                        </option>
                      ))}
                    </select>
                    <Button
                      size="sm"
                      variant="primary"
                      isDisabled={!selectedTag || updating || !selectedRelease?.downloadable}
                      onPress={() => setConfirmKind('tag')}
                    >
                      安装此版本
                    </Button>
                  </div>
                ) : null}
                {selectedRelease?.relation === 'older' ? (
                  <div className="rounded-xl border border-warning/35 bg-warning/10 px-3 py-2 text-warning">
                    这是一次降级：{info?.current} → {selectedRelease.tag}，请确保已下载对应历史数据库快照。
                  </div>
                ) : null}
              </div>
            </SectionCard>
          </div>

          <SectionCard
            title="升级前数据库快照"
            subtitle={`最多保留 ${snapshotRetention} 份`}
            extra={
              <Button size="sm" variant="outline" isPending={snapshotLoading} onPress={() => void loadSnapshots()}>
                <RefreshCw className="h-3.5 w-3.5" />
                刷新快照
              </Button>
            }
          >
            {snapshotError ? (
              <div className="rounded-xl border border-danger/35 bg-danger/10 px-3 py-2 text-xs text-danger">
                {snapshotError}
              </div>
            ) : snapshots.length === 0 ? (
              <div className="py-4 text-xs text-muted">暂无升级快照</div>
            ) : (
              <div className="divide-y divide-separator">
                {snapshots.map((s) => (
                  <div key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs">
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-semibold text-foreground">
                        {s.source_version} → {s.target_version} · {fmtDate(s.created_at)}
                      </div>
                      <div className="text-muted">
                        源 revision：{s.source_revision} · {Math.ceil(s.size / 1024)} KiB
                      </div>
                      <div className="font-mono text-[11px] break-all text-muted">SHA-256：{s.sha256}</div>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      isPending={downloadingSnapshot === s.id}
                      onPress={() => void downloadSnapshot(s)}
                    >
                      <Download className="h-3.5 w-3.5" />
                      下载快照
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </SectionCard>

          {info?.notes ? (
            <SectionCard title={info.name || `版本 ${info.latest}`} subtitle={publishedText}>
              <div className="qz-md text-sm" dangerouslySetInnerHTML={{ __html: mdToHtml(info.notes) }} />
            </SectionCard>
          ) : null}
        </>
      )}

      <ConfirmModal
        open={confirmKind !== null}
        onOpenChange={(v) => !v && setConfirmKind(null)}
        title={
          confirmKind === 'rollback'
            ? '确认回滚'
            : confirmKind === 'tag' && selectedRelease?.relation === 'older'
              ? '确认降级'
              : '确认更新'
        }
        description={
          confirmKind === 'rollback'
            ? `将把面板回滚到 ${rollback?.version || '上一版本'} 并重启服务，不会自动降级数据库。确定继续？`
            : confirmKind === 'tag'
              ? `将安装 ${selectedTag} 并重启服务（安装前会自动创建数据库快照）。确定继续？`
              : `将从 ${info?.current || '当前版本'} 更新到 ${info?.latest || ''}，服务会短暂重启。确定继续？`
        }
        confirmText={confirmKind === 'rollback' ? '确认回滚' : '开始执行'}
        tone={confirmKind === 'rollback' ? 'warning' : 'primary'}
        onConfirm={executeConfirmed}
      />
    </div>
  )
}
