/**
 * [INPUT]: depends on react, @heroui/react Button/Input/Switch, apiDownload/apiGet/apiPut/apiPost/apiDelete, fmtBytes, appToast
 * [OUTPUT]: exports BackupSection for local SQLite download, S3/R2 remote storage setup, cron schedule, and backup history
 * [POS]: Backup section inside AdminSettingsView
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useCallback, useEffect, useState } from 'react'
import { Button, Input, Switch } from '@heroui/react'
import { CloudUpload, Download, RefreshCw, Trash2 } from 'lucide-react'
import { apiDelete, apiDownload, apiGet, apiPost, apiPut } from '@/api/client'
import { SectionCard, StatusPill } from '@/components/ui/ReuiBlocks'
import { appToast } from '@/components/ui/ToastProvider'
import { fmtBytes, fmtDateTime } from '@/utils/format'

export function BackupSection() {
  const [recovery, setRecovery] = useState<any>({ enabled: false, format: 'sqlite', encrypted: false })
  const [config, setConfig] = useState({
    endpoint: '',
    region: 'auto',
    bucket: '',
    access_key_id: '',
    secret_access_key: '',
    prefix: 'qingzhou',
    force_path_style: false,
  })
  const [schedule, setSchedule] = useState({
    enabled: false,
    cron_expr: '0 3 * * *',
    retain_days: 14,
    retain_count: 10,
  })
  const [configured, setConfigured] = useState(false)
  const [records, setRecords] = useState<any[]>([])
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState<'cfg' | 'test' | 'sched' | 'local' | 'remote' | null>(null)

  const loadRecords = useCallback(async () => {
    try {
      const data = await apiGet<{ items?: any[] }>('/api/admin/backups')
      setRecords(Array.isArray(data?.items) ? data.items : [])
    } catch (e: any) {
      setErr(e?.message || '读取备份记录失败')
    }
  }, [])

  useEffect(() => {
    void (async () => {
      try {
        const [cfg, sched] = await Promise.all([
          apiGet<any>('/api/admin/backups/config'),
          apiGet<any>('/api/admin/backups/schedule'),
        ])
        if (cfg?.recovery) setRecovery(cfg.recovery)
        setConfigured(Boolean(cfg?.configured))
        const c = cfg?.config || {}
        setConfig({
          endpoint: String(c.endpoint || ''),
          region: String(c.region || 'auto'),
          bucket: String(c.bucket || ''),
          access_key_id: String(c.access_key_id || ''),
          secret_access_key: '',
          prefix: String(c.prefix || 'qingzhou'),
          force_path_style: Boolean(c.force_path_style),
        })
        setSchedule({
          enabled: Boolean(sched?.enabled),
          cron_expr: String(sched?.cron_expr || '0 3 * * *'),
          retain_days: Number.isFinite(Number(sched?.retain_days)) ? Number(sched.retain_days) : 14,
          retain_count: Number.isFinite(Number(sched?.retain_count)) ? Number(sched.retain_count) : 10,
        })
        await loadRecords()
      } catch (e: any) {
        setErr(e?.message || '读取远端备份配置失败')
      }
    })()
  }, [loadRecords])

  return (
    <SectionCard title="数据备份与灾备" subtitle="SQLite 一致性快照下载与 Cloudflare R2 / S3 自动归档">
      <div className="space-y-4 text-xs">
        {err ? (
          <div className="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-warning">{err}</div>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border bg-surface-secondary/40 p-3.5">
          <div>
            <div className="font-semibold text-foreground">本地 SQLite 一致性快照</div>
            <div className="text-[11px] text-muted">
              格式：{recovery.enabled ? '灾备恢复包 (tar.gz)' : '仅 SQLite 数据库'} · 请勿直接复制 WAL 文件
            </div>
          </div>
          <Button
            size="sm"
            variant="primary"
            isPending={busy === 'local'}
            onPress={async () => {
              setBusy('local')
              try {
                await apiDownload('/api/admin/backup', 'qingzhou-backup.db')
                appToast.success('快照下载已开始')
              } catch (e: any) {
                appToast.error(e?.message || '下载失败')
              } finally {
                setBusy(null)
              }
            }}
          >
            <Download className="h-3.5 w-3.5" />
            下载本地快照
          </Button>
        </div>

        <div className="space-y-3 rounded-2xl border border-border bg-surface-secondary/30 p-4">
          <div className="font-semibold text-foreground">R2 / S3 对象存储配置</div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-muted">Endpoint</label>
              <Input
                value={config.endpoint}
                onChange={(e) => setConfig({ ...config, endpoint: e.target.value })}
                placeholder="https://<account-id>.r2.cloudflarestorage.com"
              />
            </div>
            <div>
              <label className="mb-1 block text-muted">Region</label>
              <Input value={config.region} onChange={(e) => setConfig({ ...config, region: e.target.value })} />
            </div>
            <div>
              <label className="mb-1 block text-muted">Bucket</label>
              <Input value={config.bucket} onChange={(e) => setConfig({ ...config, bucket: e.target.value })} />
            </div>
            <div>
              <label className="mb-1 block text-muted">Access Key ID</label>
              <Input
                value={config.access_key_id}
                onChange={(e) => setConfig({ ...config, access_key_id: e.target.value })}
              />
            </div>
            <div>
              <label className="mb-1 block text-muted">Secret Access Key（留空保留旧值）</label>
              <Input
                type="password"
                value={config.secret_access_key}
                onChange={(e) => setConfig({ ...config, secret_access_key: e.target.value })}
              />
            </div>
            <div>
              <label className="mb-1 block text-muted">对象前缀</label>
              <Input value={config.prefix} onChange={(e) => setConfig({ ...config, prefix: e.target.value })} />
            </div>
            <div className="flex items-end pb-1">
              <label className="flex items-center gap-2">
                <Switch
                  isSelected={config.force_path_style}
                  onChange={(v) => setConfig({ ...config, force_path_style: v })}
                  aria-label="Path Style"
                />
                <span>Path Style（MinIO 常开，R2 常关）</span>
              </label>
            </div>
          </div>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="primary"
              isPending={busy === 'cfg'}
              onPress={async () => {
                setBusy('cfg')
                try {
                  await apiPut('/api/admin/backups/config', config)
                  setConfigured(true)
                  appToast.success('远端备份配置已保存')
                } catch (e: any) {
                  appToast.error(e?.message || '保存失败')
                } finally {
                  setBusy(null)
                }
              }}
            >
              保存远端配置
            </Button>
            <Button
              size="sm"
              variant="outline"
              isPending={busy === 'test'}
              isDisabled={!config.endpoint || !config.bucket}
              onPress={async () => {
                setBusy('test')
                try {
                  const res = await apiPost<any>('/api/admin/backups/config/test', config)
                  if (!res?.ok) throw new Error(res?.message || '连接失败')
                  appToast.success('对象存储连接成功')
                } catch (e: any) {
                  appToast.error(e?.message || '连接失败')
                } finally {
                  setBusy(null)
                }
              }}
            >
              测试连接
            </Button>
          </div>
        </div>

        <div className="space-y-3 rounded-2xl border border-border bg-surface-secondary/30 p-4">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-foreground">定时自动备份计划</span>
            <Switch
              isSelected={schedule.enabled}
              onChange={(v) => setSchedule({ ...schedule, enabled: v })}
              aria-label="自动备份"
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-muted">Cron 表达式</label>
              <Input
                value={schedule.cron_expr}
                onChange={(e) => setSchedule({ ...schedule, cron_expr: e.target.value })}
              />
            </div>
            <div>
              <label className="mb-1 block text-muted">保留天数</label>
              <Input
                type="number"
                min={0}
                value={String(schedule.retain_days)}
                onChange={(e) => setSchedule({ ...schedule, retain_days: Number(e.target.value) || 0 })}
              />
            </div>
            <div>
              <label className="mb-1 block text-muted">保留份数</label>
              <Input
                type="number"
                min={0}
                value={String(schedule.retain_count)}
                onChange={(e) => setSchedule({ ...schedule, retain_count: Number(e.target.value) || 0 })}
              />
            </div>
          </div>
          <Button
            size="sm"
            variant="secondary"
            isPending={busy === 'sched'}
            onPress={async () => {
              setBusy('sched')
              try {
                await apiPut('/api/admin/backups/schedule', schedule)
                appToast.success('备份计划已保存')
              } catch (e: any) {
                appToast.error(e?.message || '保存失败')
              } finally {
                setBusy(null)
              }
            }}
          >
            保存备份计划
          </Button>
        </div>

        <div className="space-y-2.5 rounded-2xl border border-border bg-surface-secondary/30 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-foreground">远端备份记录 ({records.length})</span>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onPress={() => void loadRecords()}>
                <RefreshCw className="h-3.5 w-3.5" />
                刷新
              </Button>
              <Button
                size="sm"
                variant="primary"
                isPending={busy === 'remote'}
                isDisabled={!configured || Boolean(recovery.error)}
                onPress={async () => {
                  setBusy('remote')
                  try {
                    await apiPost('/api/admin/backups')
                    appToast.success('远端备份已触发')
                    await loadRecords()
                  } catch (e: any) {
                    appToast.error(e?.message || '创建失败')
                  } finally {
                    setBusy(null)
                  }
                }}
              >
                <CloudUpload className="h-3.5 w-3.5" />
                立即备份到远端
              </Button>
            </div>
          </div>

          {records.length === 0 ? (
            <div className="py-4 text-center text-muted">暂无远端备份记录</div>
          ) : (
            <div className="divide-y divide-separator">
              {records.map((r) => (
                <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <strong className="truncate text-foreground">{r.file_name}</strong>
                      <StatusPill
                        status={r.status === 'completed' ? 'online' : r.status === 'failed' ? 'offline' : 'warning'}
                        label={r.status === 'completed' ? '已完成' : r.status === 'failed' ? '失败' : '执行中'}
                      />
                    </div>
                    <div className="text-[11px] text-muted">
                      {fmtDateTime(r.started_at)} {r.size_bytes ? `· ${fmtBytes(r.size_bytes)}` : ''}
                    </div>
                  </div>
                  <div className="flex gap-1.5">
                    {r.status === 'completed' ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onPress={async () => {
                          try {
                            const d = await apiGet<{ url?: string }>(`/api/admin/backups/${r.id}/download-url`)
                            if (d?.url) window.open(d.url, '_blank', 'noopener,noreferrer')
                          } catch (e: any) {
                            appToast.error(e?.message || '获取下载链接失败')
                          }
                        }}
                      >
                        下载
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="danger-soft"
                      onPress={async () => {
                        try {
                          await apiDelete(`/api/admin/backups/${r.id}`)
                          setRecords((prev) => prev.filter((x) => x.id !== r.id))
                          appToast.success('已删除远端备份')
                        } catch (e: any) {
                          appToast.error(e?.message || '删除失败')
                        }
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </SectionCard>
  )
}
