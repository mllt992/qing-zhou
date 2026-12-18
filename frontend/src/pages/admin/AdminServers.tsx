import { useEffect, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import {
  Activity,
  AlertTriangle,
  BellOff,
  CheckCircle2,
  Compass,
  Edit3,
  Plus,
  RefreshCw,
  Server,
  Terminal,
  Trash2,
} from 'lucide-react'
import { apiDelete, apiGet, apiList, apiPost, apiPut } from '@/api'
import { formatBytes, formatDateTime } from '@/utils/format'
import { useToast } from '@/contexts/ToastContext'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input, SecretInput } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/EmptyState'

interface ServerItem {
  id: number
  name: string
  host: string
  port?: number
  domain?: string
  ssh_user?: string
  location?: string
  region?: string
  enabled?: boolean
  status?: string
  local?: boolean
  singbox_version?: string
  probe_enabled?: boolean
  probe_version?: string
  public_visible?: boolean
  month_traffic?: number
  traffic_limit_bytes?: number
  metrics?: {
    cpu_percent?: number
    mem_used?: number
    mem_total?: number
    disk_used?: number
    disk_total?: number
    load1?: number
    uptime?: number
    net_tx?: number
    net_rx?: number
  } | null
}

interface AlertItem {
  id: number
  server_name?: string
  type?: string
  message: string
  ts?: number
  first_ts?: number
  hits?: number
  read?: boolean
}

export function AdminServers() {
  const location = useLocation()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const toast = useToast()

  const initialTab =
    location.pathname.includes('/monitor') || searchParams.get('tab') === 'monitor'
      ? 'monitor'
      : 'servers'
  const [tab, setTab] = useState<'servers' | 'monitor'>(initialTab)
  const [range, setRange] = useState<'6h' | '24h' | '7d' | '30d'>('24h')

  const [servers, setServers] = useState<ServerItem[]>([])
  const [monitorServers, setMonitorServers] = useState<ServerItem[]>([])
  const [alerts, setAlerts] = useState<AlertItem[]>([])
  const [heatmap, setHeatmap] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  // 资产新增/编辑单一抽屉
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [editing, setEditing] = useState<ServerItem | null>(null)
  const [formName, setFormName] = useState('')
  const [formHost, setFormHost] = useState('')
  const [formSshPort, setFormSshPort] = useState('22')
  const [formSshUser, setFormSshUser] = useState('root')
  const [formSshPass, setFormSshPass] = useState('')
  const [formRegion, setFormRegion] = useState('')
  const [saving, setSaving] = useState(false)

  const [deleteTarget, setDeleteTarget] = useState<ServerItem | null>(null)

  const load = async () => {
    setLoading(true)
    setError('')
    try {
      const [sRes, mRes, aRes, hRes] = await Promise.allSettled([
        apiList<ServerItem>('/api/admin/servers'),
        apiList<ServerItem>('/api/admin/monitor/servers'),
        apiList<AlertItem>('/api/admin/monitor/alerts?unread=1'),
        apiGet<any>(`/api/admin/monitor/heatmap?range=${range}`),
      ])
      if (sRes.status === 'fulfilled') setServers(sRes.value)
      else throw sRes.reason
      if (mRes.status === 'fulfilled') setMonitorServers(mRes.value)
      if (aRes.status === 'fulfilled') setAlerts(aRes.value)
      if (hRes.status === 'fulfilled' && hRes.value) {
        setHeatmap(Array.isArray(hRes.value) ? hRes.value : hRes.value.servers || [])
      }
    } catch (e: any) {
      setError(e?.message || '加载服务器列表失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [range]) // eslint-disable-line react-hooks/exhaustive-deps

  const openCreate = () => {
    setEditing(null)
    setFormName('')
    setFormHost('')
    setFormSshPort('22')
    setFormSshUser('root')
    setFormSshPass('')
    setFormRegion('')
    setDrawerOpen(true)
  }

  const openEdit = (s: ServerItem) => {
    setEditing(s)
    setFormName(s.name)
    setFormHost(s.host)
    setFormSshPort(String(s.port || 22))
    setFormSshUser(s.ssh_user || 'root')
    setFormSshPass('')
    setFormRegion(s.location || s.region || '')
    setDrawerOpen(true)
  }

  const handleSave = async () => {
    if (!formName.trim() || !formHost.trim()) {
      toast.error('请填写服务器名称与主机地址')
      return
    }
    setSaving(true)
    try {
      const payload: Record<string, any> = {
        name: formName.trim(),
        host: formHost.trim(),
        port: Number(formSshPort) || 22,
        ssh_user: formSshUser.trim() || 'root',
        location: formRegion.trim(),
      }
      if (formSshPass) payload.ssh_password = formSshPass
      if (editing) {
        await apiPut(`/api/admin/servers/${editing.id}`, payload)
        toast.success('服务器资料已更新')
      } else {
        await apiPost('/api/admin/servers', payload)
        toast.success('服务器已添加')
      }
      setDrawerOpen(false)
      load()
    } catch (e: any) {
      toast.error(e?.message || '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const testServer = async (s: ServerItem) => {
    try {
      await apiPost(`/api/admin/servers/${s.id}/test`)
      toast.success(`「${s.name}」连通性探测成功`)
      load()
    } catch (e: any) {
      toast.error(`「${s.name}」探测失败：${e?.message || '连接超时'}`)
    }
  }

  const rebuildServer = async (s: ServerItem) => {
    try {
      await apiPost(`/api/admin/servers/${s.id}/rebuild`)
      toast.success(`已向「${s.name}」触发配置下发`)
    } catch (e: any) {
      toast.error(e?.message || '下发失败')
    }
  }

  const upgradeSingbox = async (s: ServerItem) => {
    try {
      await apiPost(`/api/admin/nodes/${s.id}/singbox/upgrade`)
      toast.success(`已向「${s.name}」发起 sing-box 安装/重装任务`)
    } catch (e: any) {
      toast.error(e?.message || '操作失败')
    }
  }

  const togglePublic = async (s: ServerItem, next: boolean) => {
    try {
      await apiPut(`/api/admin/servers/${s.id}/monitor`, { public_visible: next })
      setMonitorServers((prev) =>
        prev.map((m) => (m.id === s.id ? { ...m, public_visible: next } : m)),
      )
      toast.success(next ? `「${s.name}」已允许首页公开` : `「${s.name}」已从首页隐藏`)
    } catch (e: any) {
      toast.error(e?.message || '更新可见性失败')
    }
  }

  const markAlertRead = async (id: number) => {
    try {
      await apiPost(`/api/admin/monitor/alerts/${id}/read`)
      setAlerts((prev) => prev.map((a) => (a.id === id ? { ...a, read: true } : a)))
    } catch {}
  }

  const markAllRead = async () => {
    try {
      await apiPost('/api/admin/monitor/alerts/read-all')
      setAlerts((prev) => prev.map((a) => ({ ...a, read: true })))
      toast.success('已忽略全部未读告警')
    } catch (e: any) {
      toast.error(e?.message || '操作失败')
    }
  }

  if (loading && servers.length === 0) return <LoadingState text="加载服务器与监控…" />
  if (error && servers.length === 0) return <ErrorState message={error} onRetry={load} />

  const unreadAlerts = alerts.filter((a) => !a.read)
  const cards = monitorServers.length > 0 ? monitorServers : servers

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">服务器与监控</h1>
          <p className="text-xs text-muted-foreground">
            管理节点资产、SSH/内核/探针状态、网络监控时间轴与未读告警
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => navigate('/admin/setup?from=servers')}
          >
            <Compass className="h-3.5 w-3.5" /> 配置向导
          </Button>
          <Button variant="outline" size="sm" onClick={load}>
            <RefreshCw className="h-3.5 w-3.5" /> 刷新
          </Button>
          <Button size="sm" onClick={openCreate}>
            <Plus className="h-3.5 w-3.5" /> 新增服务器
          </Button>
        </div>
      </div>

      <Tabs
        value={tab}
        onValueChange={(v) => {
          setTab(v as any)
          setSearchParams(v === 'monitor' ? { tab: 'monitor' } : {}, { replace: true })
        }}
      >
        <TabsList>
          <TabsTrigger value="servers">服务器 ({servers.length})</TabsTrigger>
          <TabsTrigger value="monitor">
            监控与告警 {unreadAlerts.length > 0 && `(${unreadAlerts.length})`}
          </TabsTrigger>
        </TabsList>

        {/* 1. 服务器列表：保留左侧资料及常用操作、右侧 TCP/内核/探针状态；窄屏上下排 */}
        <TabsContent value="servers" className="space-y-3">
          {servers.length === 0 ? (
            <EmptyState
              title="暂无远程服务器"
              description="添加远程服务器后，可统一管理 sing-box 入站、证书与探针监控。"
              action={
                <Button size="sm" onClick={openCreate}>
                  <Plus className="h-3.5 w-3.5" /> 新增服务器
                </Button>
              }
            />
          ) : (
            <div className="space-y-3">
              {servers.map((s) => (
                <Card
                  key={s.id}
                  className="grid grid-cols-1 overflow-hidden lg:grid-cols-12"
                >
                  {/* 左侧：资料与常用操作 */}
                  <div className="flex flex-col justify-between gap-3 p-4 lg:col-span-6">
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Server className="h-4 w-4 text-muted-foreground" />
                          <h2 className="text-sm font-semibold">{s.name}</h2>
                          {(s.location || s.region) && (
                            <Badge variant="outline">{s.location || s.region}</Badge>
                          )}
                        </div>
                        <Badge variant={s.enabled !== false ? 'ok' : 'default'}>
                          {s.enabled !== false ? '已启用' : '已停用'}
                        </Badge>
                      </div>
                      <dl className="grid grid-cols-[64px_1fr] gap-y-1 text-xs">
                        <dt className="text-muted-foreground">主机地址</dt>
                        <dd className="font-mono break-all">
                          {s.host}:{s.port || 22}
                        </dd>
                        <dt className="text-muted-foreground">SSH 账户</dt>
                        <dd className="font-mono">{s.ssh_user || 'root'}</dd>
                        {s.domain && (
                          <>
                            <dt className="text-muted-foreground">域名</dt>
                            <dd className="font-mono break-all">{s.domain}</dd>
                          </>
                        )}
                      </dl>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 border-t border-dashed border-border pt-3">
                      <Button variant="outline" size="sm" onClick={() => testServer(s)}>
                        探测连通
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => rebuildServer(s)}>
                        下发配置
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => upgradeSingbox(s)}>
                        <Terminal className="h-3.5 w-3.5" /> 安装/重装内核
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => openEdit(s)}>
                        <Edit3 className="h-3.5 w-3.5" /> 编辑
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`删除 ${s.name}`}
                        onClick={() => setDeleteTarget(s)}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-[var(--status-danger)]" />
                      </Button>
                    </div>
                  </div>

                  {/* 右侧：运行状态（TCP、内核、探针分项，状态不是按钮） */}
                  <div className="border-t border-border bg-muted/30 p-4 text-xs lg:col-span-6 lg:border-t-0 lg:border-l">
                    <div className="mb-2 font-semibold text-foreground">运行状态信号</div>
                    <dl className="divide-y divide-border">
                      <div className="grid grid-cols-[72px_1fr] items-center py-2">
                        <dt className="text-muted-foreground">节点状态</dt>
                        <dd className="flex items-center gap-2">
                          <Badge variant={s.enabled !== false ? 'ok' : 'default'}>
                            {s.enabled !== false ? '已启用' : '已停用'}
                          </Badge>
                        </dd>
                      </div>
                      <div className="grid grid-cols-[72px_1fr] items-center py-2">
                        <dt className="text-muted-foreground">sing-box</dt>
                        <dd className="font-mono">
                          {s.singbox_version || '可在左侧点击安装/重装'}
                        </dd>
                      </div>
                      <div className="grid grid-cols-[72px_1fr] items-center py-2">
                        <dt className="text-muted-foreground">监控探针</dt>
                        <dd className="flex items-center gap-2">
                          <Badge variant={s.probe_enabled ? 'ok' : 'default'}>
                            {s.probe_enabled ? `已启用${s.probe_version ? ` (${s.probe_version})` : ''}` : '未启用'}
                          </Badge>
                        </dd>
                      </div>
                    </dl>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>

        {/* 2. 监控与告警：网络监控在前，机器可用性在后，未读告警 + 资源卡 */}
        <TabsContent value="monitor" className="space-y-4">
          {/* 2.1 网络监控（对齐时间轴，明确区分低流量、缺采样、探针中断） */}
          <Card className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="flex items-center gap-1.5 text-sm font-semibold">
                  <Activity className="h-4 w-4" /> 网络监控时间轴
                </h2>
                <p className="text-xs text-muted-foreground">
                  按统一时间轴展示各机器采样流量深浅；探针中断不补零
                </p>
              </div>
              <div className="flex items-center gap-1 rounded-md border border-border bg-muted/60 p-0.5 text-xs">
                {(['6h', '24h', '7d', '30d'] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setRange(r)}
                    className={`rounded px-2 py-1 font-medium ${
                      range === r ? 'bg-card text-foreground shadow-xs' : 'text-muted-foreground'
                    }`}
                  >
                    近 {r}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <i className="inline-block h-2.5 w-3 rounded-xs bg-emerald-600/80" /> 探针在报（流量深浅）
              </span>
              <span className="inline-flex items-center gap-1.5">
                <i className="inline-block h-2.5 w-3 rounded-xs bg-muted border border-border" /> 时段缺采样
              </span>
              <span className="inline-flex items-center gap-1.5">
                <i className="inline-block h-2.5 w-3 rounded-xs bg-rose-400/70" /> 探针中断
              </span>
            </div>

            {heatmap.length === 0 ? (
              <EmptyState title="暂无网络监控采样" description="部署监控探针后将自动上报各时段流量与在线状态。" />
            ) : (
              <div className="space-y-2">
                {heatmap.map((row: any, idx: number) => (
                  <div
                    key={row.id ?? idx}
                    className="grid grid-cols-[100px_1fr] items-center gap-3 text-xs sm:grid-cols-[140px_1fr]"
                  >
                    <span className="truncate font-medium">{row.name}</span>
                    <div className="grid grid-cols-24 gap-0.5">
                      {(row.slots || Array.from({ length: 24 })).slice(-24).map((slot: any, sIdx: number) => {
                        const kind = slot?.kind || (slot?.level > 0 ? 'flow' : 'none')
                        const cls =
                          kind === 'gap'
                            ? 'bg-rose-400/70'
                            : kind === 'flow'
                              ? 'bg-emerald-600/75'
                              : 'bg-muted'
                        return <span key={sIdx} className={`h-4 rounded-[2px] ${cls}`} />
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {/* 2.2 机器可用性与资源卡 */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {cards.map((m) => {
              const isOnline = m.status === 'online'
              const cpuPct = Math.round(m.metrics?.cpu_percent ?? 0)
              const memPct =
                m.metrics && m.metrics.mem_total
                  ? Math.round(((m.metrics.mem_used || 0) / m.metrics.mem_total) * 100)
                  : 0
              const diskPct =
                m.metrics && m.metrics.disk_total
                  ? Math.round(((m.metrics.disk_used || 0) / m.metrics.disk_total) * 100)
                  : 0
              return (
                <Card key={m.id} className="space-y-3 p-4 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold">{m.name}</div>
                      <div className="text-muted-foreground">{m.location || m.host || (m.local ? '面板本机' : '')}</div>
                    </div>
                    <Badge variant={isOnline ? 'ok' : 'danger'}>
                      {isOnline ? '在线' : '离线'}
                    </Badge>
                  </div>

                  {isOnline && m.metrics ? (
                    <div className="space-y-2">
                      {[
                        { label: 'CPU', val: cpuPct },
                        { label: '内存', val: memPct },
                        { label: '磁盘', val: diskPct },
                      ].map((bar) => (
                        <div key={bar.label} className="space-y-0.5">
                          <div className="flex justify-between tabular-nums">
                            <span className="text-muted-foreground">{bar.label}</span>
                            <span>{bar.val}%</span>
                          </div>
                          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                            <div
                              className={`h-full rounded-full ${
                                bar.val >= 85
                                  ? 'bg-[var(--status-danger)]'
                                  : bar.val >= 65
                                    ? 'bg-[var(--status-warn)]'
                                    : 'bg-[var(--status-ok)]'
                              }`}
                              style={{ width: `${Math.min(100, bar.val)}%` }}
                            />
                          </div>
                        </div>
                      ))}
                      <div className="rounded bg-muted/60 px-2.5 py-1.5 tabular-nums text-muted-foreground">
                        本周期流量：{formatBytes(m.month_traffic ?? 0)}
                        {m.traffic_limit_bytes ? ` / ${formatBytes(m.traffic_limit_bytes)}` : ''}
                      </div>
                    </div>
                  ) : (
                    <p className="rounded bg-muted/60 px-2.5 py-2 text-muted-foreground">
                      探针离线，不显示伪造实时数值
                    </p>
                  )}

                  <div className="flex items-center justify-between border-t border-border pt-2.5">
                    <span className="text-muted-foreground">首页公开可见</span>
                    <Switch
                      checked={Boolean(m.public_visible)}
                      onCheckedChange={(v) => togglePublic(m, v)}
                      aria-label={`${m.name} 首页公开可见`}
                    />
                  </div>
                </Card>
              )
            })}
          </div>

          {/* 2.3 未读告警 */}
          <Card className="p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-1.5 text-sm font-semibold">
                <AlertTriangle className="h-4 w-4 text-[var(--status-warn)]" /> 未读告警 (
                {unreadAlerts.length})
              </h2>
              {unreadAlerts.length > 0 && (
                <Button variant="outline" size="sm" onClick={markAllRead}>
                  <BellOff className="h-3.5 w-3.5" /> 全部忽略
                </Button>
              )}
            </div>
            {unreadAlerts.length === 0 ? (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <CheckCircle2 className="h-4 w-4 text-[var(--status-ok)]" /> 当前无未读机器告警
              </div>
            ) : (
              <div className="divide-y divide-border text-xs">
                {unreadAlerts.map((a) => (
                  <div key={a.id} className="flex items-center justify-between gap-3 py-2">
                    <div>
                      <div className="font-medium">
                        {a.server_name ? `[${a.server_name}] ` : ''}
                        {a.message}
                      </div>
                      <div className="text-muted-foreground tabular-nums">
                        {formatDateTime(a.ts || a.first_ts || 0)}
                      </div>
                    </div>
                    <Button variant="outline" size="sm" onClick={() => markAlertRead(a.id)}>
                      忽略
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </TabsContent>
      </Tabs>

      {/* 单一独立抽屉：新增/编辑服务器资产 */}
      <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
        <SheetContent size="md">
          <SheetHeader>
            <SheetTitle>{editing ? `编辑服务器：${editing.name}` : '新增服务器'}</SheetTitle>
            <SheetDescription>配置主机地址、SSH 凭据与地区标签</SheetDescription>
          </SheetHeader>
          <SheetBody className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="sv-name">服务器名称</Label>
                <Input id="sv-name" value={formName} onChange={(e) => setFormName(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sv-region">地区标签</Label>
                <Input
                  id="sv-region"
                  value={formRegion}
                  onChange={(e) => setFormRegion(e.target.value)}
                  placeholder="例如：日本东京"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sv-host">主机 IP / 域名</Label>
                <Input id="sv-host" value={formHost} onChange={(e) => setFormHost(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sv-port">SSH 端口</Label>
                <Input
                  id="sv-port"
                  type="number"
                  value={formSshPort}
                  onChange={(e) => setFormSshPort(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sv-user">SSH 用户名</Label>
                <Input
                  id="sv-user"
                  value={formSshUser}
                  onChange={(e) => setFormSshUser(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sv-pass">SSH 密码（留空则不修改）</Label>
                <SecretInput
                  id="sv-pass"
                  value={formSshPass}
                  onChange={(e) => setFormSshPass(e.target.value)}
                />
              </div>
            </div>
          </SheetBody>
          <SheetFooter>
            <Button variant="outline" onClick={() => setDrawerOpen(false)}>
              取消
            </Button>
            <Button onClick={handleSave} disabled={saving}>
              {saving ? '保存中…' : '保存服务器'}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title={`确认删除服务器「${deleteTarget?.name}」？`}
        description="删除后该服务器的入站配置与监控历史将无法继续同步。"
        confirmText="确认删除"
        destructive
        onConfirm={async () => {
          if (!deleteTarget) return
          try {
            await apiDelete(`/api/admin/servers/${deleteTarget.id}`)
            toast.success('已删除服务器')
            setDeleteTarget(null)
            load()
          } catch (e: any) {
            toast.error(e?.message || '删除失败')
          }
        }}
      />
    </div>
  )
}
