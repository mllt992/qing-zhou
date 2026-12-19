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
import { fmtBytes, fmtDateTime } from '@/utils/format'
import { useToast } from '@/contexts/ToastContext'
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

  const [drawerOpen, setDrawerOpen] = useState(false)
  const [editing, setEditing] = useState<ServerItem | null>(null)
  const [formName, setFormName] = useState('')
  const [formHost, setFormHost] = useState('')
  const [formPort, setFormPort] = useState('22')
  const [formUser, setFormUser] = useState('root')
  const [formPass, setFormPass] = useState('')
  const [formLoc, setFormLoc] = useState('')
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
      setError(e?.message || '加载服务器失败')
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
    setFormPort('22')
    setFormUser('root')
    setFormPass('')
    setFormLoc('')
    setDrawerOpen(true)
  }

  const openEdit = (s: ServerItem) => {
    setEditing(s)
    setFormName(s.name)
    setFormHost(s.host)
    setFormPort(String(s.port || 22))
    setFormUser(s.ssh_user || 'root')
    setFormPass('')
    setFormLoc(s.location || '')
    setDrawerOpen(true)
  }

  const handleSave = async () => {
    if (!formName.trim() || !formHost.trim()) {
      toast.error('请填写名称和主机地址')
      return
    }
    setSaving(true)
    try {
      const payload: Record<string, any> = {
        name: formName.trim(),
        host: formHost.trim(),
        port: Number(formPort) || 22,
        ssh_user: formUser.trim() || 'root',
        location: formLoc.trim(),
      }
      if (formPass) payload.ssh_password = formPass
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

  if (loading && servers.length === 0) return <LoadingState text="加载服务器与监控…" />
  if (error && servers.length === 0) return <ErrorState message={error} onRetry={load} />

  const monList = monitorServers.length > 0 ? monitorServers : servers
  const onlineCount = monList.filter((m) => m.status === 'online').length
  const offlineCount = monList.length - onlineCount
  const probeEnabledCount = servers.filter((s) => s.probe_enabled).length

  return (
    <div className="sv88-board">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">服务器</h1>
          <p className="text-xs text-muted-foreground">服务器资料、探针与告警集中处理</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => navigate('/admin/setup?from=servers')}>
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

      {/* 原型 .sv88-kpis 5 列左侧色条概览 */}
      <section aria-label="服务器概览" className="sv88-kpis">
        <div data-tone="good">
          <strong>{servers.length}</strong>
          <span>服务器总数</span>
        </div>
        <div data-tone="good">
          <strong>{onlineCount}</strong>
          <span>在线节点</span>
        </div>
        <div data-tone={offlineCount > 0 ? 'warn' : 'good'}>
          <strong>{offlineCount}</strong>
          <span>离线 / 未报</span>
        </div>
        <div data-tone="good">
          <strong>{probeEnabledCount}</strong>
          <span>已启用探针</span>
        </div>
        <div data-tone={alerts.length > 0 ? 'warn' : 'good'}>
          <strong>{alerts.length}</strong>
          <span>未读告警</span>
        </div>
      </section>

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
            监控与告警 {alerts.length > 0 && `(${alerts.length})`}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="servers">
          {servers.length === 0 ? (
            <EmptyState
              title="暂无远程服务器"
              action={
                <Button size="sm" onClick={openCreate}>
                  <Plus className="h-3.5 w-3.5" /> 新增服务器
                </Button>
              }
            />
          ) : (
            <div className="sv88-list">
              {servers.map((s, idx) => (
                <article
                  key={s.id}
                  className="sv88-server"
                  data-tone={s.enabled !== false ? 'good' : 'warn'}
                >
                  <div className="sv88-asset">
                    <div className="sv88-assethead">
                      <div>
                        <span className="sv88-rank">{idx + 1}</span>
                        <h3>{s.name}</h3>
                        {s.location && <Badge variant="outline">{s.location}</Badge>}
                      </div>
                      <Badge variant={s.enabled !== false ? 'ok' : 'default'}>
                        {s.enabled !== false ? '已启用' : '已停用'}
                      </Badge>
                    </div>

                    <dl className="sv88-address">
                      <dt>主机地址</dt>
                      <dd className="font-mono">
                        {s.host}:{s.port || 22}
                      </dd>
                      <dt>SSH 用户</dt>
                      <dd className="font-mono">{s.ssh_user || 'root'}</dd>
                      {s.domain && (
                        <>
                          <dt>绑定域名</dt>
                          <dd className="font-mono">{s.domain}</dd>
                        </>
                      )}
                    </dl>

                    <div className="sv88-cardactions">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          apiPost(`/api/admin/servers/${s.id}/test`)
                            .then(() => {
                              toast.success(`「${s.name}」连通性探测成功`)
                              load()
                            })
                            .catch((e) => toast.error(e?.message || '探测失败'))
                        }
                      >
                        探测连通
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          apiPost(`/api/admin/servers/${s.id}/rebuild`)
                            .then(() => toast.success(`已向「${s.name}」触发配置下发`))
                            .catch((e) => toast.error(e?.message || '下发失败'))
                        }
                      >
                        下发配置
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          apiPost(`/api/admin/nodes/${s.id}/singbox/upgrade`)
                            .then(() => toast.success(`已发起「${s.name}」sing-box 安装/重装`))
                            .catch((e) => toast.error(e?.message || '操作失败'))
                        }
                      >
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

                  <div className="sv88-runtime">
                    <header>
                      <h4>
                        <Server className="h-3.5 w-3.5" /> 运行信号
                      </h4>
                      <span className="sv88-dottext" data-tone={s.enabled !== false ? 'good' : 'warn'}>
                        {s.enabled !== false ? '正常纳管' : '已停用'}
                      </span>
                    </header>
                    <dl>
                      <div>
                        <dt>TCP 连通</dt>
                        <dd>{s.enabled !== false ? '已配置' : '已停用'}</dd>
                      </div>
                      <div>
                        <dt>内核</dt>
                        <dd className="font-mono">{s.singbox_version || '可一键安装/重装'}</dd>
                      </div>
                      <div>
                        <dt>监控探针</dt>
                        <dd>
                          {s.probe_enabled
                            ? `已启用${s.probe_version ? ` (${s.probe_version})` : ''}`
                            : '未启用'}
                        </dd>
                      </div>
                    </dl>
                  </div>
                </article>
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="monitor" className="space-y-4">
          <section className="qzmon-panel">
            <div className="qzmon-head">
              <div>
                <h3>
                  <Activity size={16} /> 网络监控
                </h3>
                <p>按统一时间轴展示各机器采样流量深浅；探针中断不补零</p>
              </div>
              <div className="qzmon-range">
                {(['6h', '24h', '7d', '30d'] as const).map((r) => (
                  <Button
                    key={r}
                    size="sm"
                    variant={range === r ? 'default' : 'outline'}
                    onClick={() => setRange(r)}
                  >
                    近 {r}
                  </Button>
                ))}
              </div>
            </div>

            <div className="qzmon-legend">
              <span>
                <i data-kind="flow" /> 探针在报
              </span>
              <span>
                <i data-kind="none" /> 缺采样
              </span>
              <span>
                <i data-kind="gap" /> 探针中断
              </span>
            </div>

            {heatmap.length === 0 ? (
              <p className="qzmon-empty">暂无网络监控采样</p>
            ) : (
              heatmap.map((row: any, idx: number) => (
                <div key={row.id ?? idx} className="qzmon-timeline-row">
                  <b>{row.name}</b>
                  <div className="qzmon-cells">
                    {(row.slots || Array.from({ length: 24 })).slice(-24).map((slot: any, sIdx: number) => (
                      <span
                        key={sIdx}
                        className="qzmon-cell"
                        data-kind={slot?.kind || (slot?.level > 0 ? 'flow' : 'none')}
                      />
                    ))}
                  </div>
                </div>
              ))
            )}
          </section>

          <div className="qzmon-cards">
            {monList.map((m) => {
              const online = m.status === 'online'
              const cpu = Math.round(m.metrics?.cpu_percent ?? 0)
              const mem = m.metrics?.mem_total
                ? Math.round(((m.metrics.mem_used || 0) / m.metrics.mem_total) * 100)
                : 0
              const disk = m.metrics?.disk_total
                ? Math.round(((m.metrics.disk_used || 0) / m.metrics.disk_total) * 100)
                : 0
              return (
                <article key={m.id} className="qzmon-card">
                  <header className="flex items-start justify-between gap-2">
                    <div className="qzmon-card-head">
                      <h3>{m.name}</h3>
                      <p>{m.location || m.host || (m.local ? '面板本机' : '')}</p>
                    </div>
                    <Badge variant={online ? 'ok' : 'danger'}>{online ? '在线' : '离线'}</Badge>
                  </header>

                  {online && m.metrics ? (
                    <div className="qzmon-bars">
                      {[
                        ['CPU', cpu],
                        ['内存', mem],
                        ['磁盘', disk],
                      ].map(([label, val]) => (
                        <div
                          key={label as string}
                          className="qzmon-meter"
                          data-tone={
                            (val as number) >= 85 ? 'danger' : (val as number) >= 65 ? 'warn' : 'ok'
                          }
                        >
                          <div>
                            <span>{label}</span>
                            <strong className="tabular-nums">{val}%</strong>
                          </div>
                          <div className="qzmon-meter-track">
                            <span style={{ width: `${Math.min(100, val as number)}%` }} />
                          </div>
                        </div>
                      ))}
                      <div className="qzmon-traffic">
                        <p className="tabular-nums">
                          本周期流量：{fmtBytes(m.month_traffic ?? 0)}
                          {m.traffic_limit_bytes ? ` / ${fmtBytes(m.traffic_limit_bytes)}` : ''}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <p className="qzmon-empty">探针离线，不显示伪造实时数值</p>
                  )}

                  <div className="qzmon-actions justify-between border-t border-border pt-2">
                    <span className="text-xs text-muted-foreground">首页公开可见</span>
                    <Switch
                      checked={Boolean(m.public_visible)}
                      onCheckedChange={async (v) => {
                        try {
                          await apiPut(`/api/admin/servers/${m.id}/monitor`, { public_visible: v })
                          setMonitorServers((prev) =>
                            prev.map((x) => (x.id === m.id ? { ...x, public_visible: v } : x)),
                          )
                          toast.success(v ? '已允许首页公开' : '已从首页隐藏')
                        } catch (e: any) {
                          toast.error(e?.message || '更新失败')
                        }
                      }}
                    />
                  </div>
                </article>
              )
            })}
          </div>

          <section className="qzmon-panel">
            <div className="qzmon-head">
              <h3>
                <AlertTriangle size={16} /> 未读告警 ({alerts.length})
              </h3>
              {alerts.length > 0 && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    try {
                      await apiPost('/api/admin/monitor/alerts/read-all')
                      setAlerts([])
                      toast.success('已忽略全部未读告警')
                    } catch (e: any) {
                      toast.error(e?.message || '操作失败')
                    }
                  }}
                >
                  <BellOff className="h-3.5 w-3.5" /> 全部忽略
                </Button>
              )}
            </div>
            {alerts.length === 0 ? (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <CheckCircle2 className="h-4 w-4 text-[var(--status-ok)]" /> 当前无未读机器告警
              </div>
            ) : (
              <div>
                {alerts.map((a) => (
                  <div key={a.id} className="qzmon-alert border-b border-border last:border-0">
                    <div>
                      <strong>
                        {a.server_name ? `[${a.server_name}] ` : ''}
                        {a.message}
                      </strong>
                      <small>{fmtDateTime(a.ts || a.first_ts || 0)}</small>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        await apiPost(`/api/admin/monitor/alerts/${a.id}/read`)
                        setAlerts((prev) => prev.filter((x) => x.id !== a.id))
                      }}
                    >
                      忽略
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </TabsContent>
      </Tabs>

      <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
        <SheetContent size="md">
          <SheetHeader>
            <SheetTitle>{editing ? `编辑服务器：${editing.name}` : '新增服务器'}</SheetTitle>
            <SheetDescription>配置主机地址、SSH 凭据与地区标签</SheetDescription>
          </SheetHeader>
          <SheetBody className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="sv-name">名称</Label>
                <Input id="sv-name" value={formName} onChange={(e) => setFormName(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sv-loc">地区标签</Label>
                <Input id="sv-loc" value={formLoc} onChange={(e) => setFormLoc(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sv-host">主机 IP / 域名</Label>
                <Input id="sv-host" value={formHost} onChange={(e) => setFormHost(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sv-port">SSH 端口</Label>
                <Input id="sv-port" type="number" value={formPort} onChange={(e) => setFormPort(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sv-user">SSH 用户</Label>
                <Input id="sv-user" value={formUser} onChange={(e) => setFormUser(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sv-pass">SSH 密码（留空不修改）</Label>
                <SecretInput id="sv-pass" value={formPass} onChange={(e) => setFormPass(e.target.value)} />
              </div>
            </div>
          </SheetBody>
          <SheetFooter>
            <Button variant="outline" onClick={() => setDrawerOpen(false)}>
              取消
            </Button>
            <Button onClick={handleSave} disabled={saving}>
              {saving ? '保存中…' : '保存'}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title={`确认删除服务器「${deleteTarget?.name}」？`}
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
