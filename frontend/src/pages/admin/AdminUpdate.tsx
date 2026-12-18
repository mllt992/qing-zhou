import { useEffect, useState } from 'react'
import { ArrowUp, Download, RefreshCw, RotateCcw } from 'lucide-react'
import { apiDownload, apiGet, apiList, apiPost } from '@/api'
import { formatDateTime } from '@/utils/format'
import { useToast } from '@/contexts/ToastContext'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { EmptyState, LoadingState } from '@/components/shared/EmptyState'

export function AdminUpdate() {
  const toast = useToast()
  const [checkInfo, setCheckInfo] = useState<any>(null)
  const [statusInfo, setStatusInfo] = useState<any>(null)
  const [rollbackState, setRollbackState] = useState<any>(null)
  const [snapshots, setSnapshots] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [applyOpen, setApplyOpen] = useState(false)
  const [rollbackOpen, setRollbackOpen] = useState(false)

  const load = async () => {
    setLoading(true)
    const [cRes, sRes, rRes, snRes] = await Promise.allSettled([
      apiGet<any>('/api/admin/update/check'),
      apiGet<any>('/api/admin/update/status'),
      apiGet<any>('/api/admin/update/rollback'),
      apiList<any>('/api/admin/update/snapshots'),
    ])
    if (cRes.status === 'fulfilled') setCheckInfo(cRes.value)
    if (sRes.status === 'fulfilled') setStatusInfo(sRes.value)
    if (rRes.status === 'fulfilled') setRollbackState(rRes.value)
    if (snRes.status === 'fulfilled') setSnapshots(snRes.value)
    setLoading(false)
  }

  useEffect(() => {
    load()
  }, [])

  const hasUpdate = Boolean(checkInfo?.has_update || checkInfo?.update_available)

  if (loading && !checkInfo) return <LoadingState text="检查版本更新…" />

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">版本更新</h1>
          <p className="text-xs text-muted-foreground">在线检查安装新版本，以及查看快照与版本回滚</p>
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
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <span>当前版本：{checkInfo?.current_version || '未知'}</span>
                    {hasUpdate && (
                      <Badge variant="info">
                        <ArrowUp className="h-3 w-3" /> NEW {checkInfo?.latest_version}
                      </Badge>
                    )}
                  </CardTitle>
                  <CardDescription>
                    {hasUpdate
                      ? `发现可安装的新版本 ${checkInfo?.latest_version}`
                      : '当前已是最新版本'}
                  </CardDescription>
                </div>
                {hasUpdate && (
                  <Button size="sm" onClick={() => setApplyOpen(true)}>
                    <ArrowUp className="h-3.5 w-3.5" /> 安装更新
                  </Button>
                )}
              </div>
            </CardHeader>
            {checkInfo?.release_notes && (
              <CardContent>
                <pre className="whitespace-pre-wrap rounded-md bg-muted p-3 text-xs leading-relaxed">
                  {checkInfo.release_notes}
                </pre>
              </CardContent>
            )}
          </Card>

          {statusInfo && statusInfo.state && statusInfo.state !== 'idle' && (
            <Card className="p-4 text-xs">
              <div className="font-semibold">更新任务状态：{statusInfo.state}</div>
              {statusInfo.message && (
                <p className="mt-1 text-muted-foreground">{statusInfo.message}</p>
              )}
            </Card>
          )}
        </TabsContent>

        <TabsContent value="rollback" className="space-y-4">
          <Card className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs">
                <div className="text-sm font-semibold">二进制版本回滚</div>
                <p className="mt-0.5 text-muted-foreground">
                  {rollbackState?.available
                    ? `可回滚至上一版本：${rollbackState.previous_version || '备份二进制'}`
                    : '当前无可回滚的旧版二进制备份'}
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                disabled={!rollbackState?.available}
                onClick={() => setRollbackOpen(true)}
              >
                <RotateCcw className="h-3.5 w-3.5" /> 回滚上一版本
              </Button>
            </div>
          </Card>

          <Card className="p-4 space-y-3">
            <div className="text-sm font-semibold">升级前数据库快照 ({snapshots.length})</div>
            {snapshots.length === 0 ? (
              <EmptyState title="暂无升级快照" />
            ) : (
              <div className="divide-y divide-border text-xs">
                {snapshots.map((sn) => (
                  <div key={sn.id} className="flex items-center justify-between gap-3 py-2.5">
                    <div>
                      <div className="font-mono font-medium">{sn.name || sn.id}</div>
                      <div className="text-muted-foreground tabular-nums">
                        {sn.created_at ? formatDateTime(sn.created_at) : ''}
                      </div>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        apiDownload(
                          `/api/admin/update/snapshots/${sn.id}/download`,
                          `${sn.name || sn.id}.db`,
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
        open={applyOpen}
        onOpenChange={setApplyOpen}
        title={`确认更新至 ${checkInfo?.latest_version}？`}
        description="更新过程会自动保存升级前快照并重启面板服务。"
        confirmText="确认更新"
        onConfirm={async () => {
          try {
            await apiPost('/api/admin/update/apply', { version: checkInfo?.latest_version })
            toast.success('已启动在线更新任务')
            setApplyOpen(false)
            load()
          } catch (e: any) {
            toast.error(e?.message || '启动更新失败')
          }
        }}
      />

      <ConfirmDialog
        open={rollbackOpen}
        onOpenChange={setRollbackOpen}
        title="确认回滚到上一版本？"
        description="回滚后将重启面板服务并恢复上一版本二进制。"
        confirmText="确认回滚"
        destructive
        onConfirm={async () => {
          try {
            await apiPost('/api/admin/update/rollback', {})
            toast.success('已发起版本回滚')
            setRollbackOpen(false)
            load()
          } catch (e: any) {
            toast.error(e?.message || '回滚失败')
          }
        }}
      />
    </div>
  )
}
