import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ArrowRight,
  CheckCircle2,
  Compass,
  Copy,
  Edit3,
  MoreHorizontal,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react'
import { apiDelete, apiGet, apiGetRaw, apiList, apiPost, apiPut } from '@/api'
import { useToast } from '@/contexts/ToastContext'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Checkbox } from '@/components/ui/checkbox'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/EmptyState'

interface SbInbound {
  id: number
  tag: string
  type: string
  listen_port: number
  server_id?: number
  tls_id?: number
  egress_id?: number
  enabled: boolean
  realm_host?: string
  realm_id?: string
  transport?: string
  ws_path?: string
  ws_host?: string
  flow?: string
  padding_scheme?: string
  up_mbps?: number
  down_mbps?: number
}

interface SbTls {
  id: number
  name: string
  mode: string
  server_name?: string
  cert_id?: number
  public_key?: string
  private_key?: string
  short_id?: string
  ech_enabled?: boolean
  ech_public_name?: string
  insecure?: boolean
}

interface SbEgress {
  id: number
  name: string
  type: string
  host?: string
  port?: number
  username?: string
  enabled?: boolean
}

export function AdminSingbox() {
  const navigate = useNavigate()
  const toast = useToast()

  const [tab, setTab] = useState<'inbounds' | 'tls' | 'topology' | 'preview'>('inbounds')
  const [inbounds, setInbounds] = useState<SbInbound[]>([])
  const [tlsList, setTlsList] = useState<SbTls[]>([])
  const [egresses, setEgresses] = useState<SbEgress[]>([])
  const [servers, setServers] = useState<any[]>([])
  const [certs, setCerts] = useState<any[]>([])
  const [previewJson, setPreviewJson] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selectedIds, setSelectedIds] = useState<number[]>([])

  // 单一抽屉：inbound / tls / egress
  const [drawerType, setDrawerType] = useState<null | 'inbound' | 'tls' | 'egress'>(null)
  const [inForm, setInForm] = useState<Partial<SbInbound>>({})
  const [tlsForm, setTlsForm] = useState<Partial<SbTls>>({})
  const [egForm, setEgForm] = useState<Partial<SbEgress>>({})
  const [saving, setSaving] = useState(false)

  const load = async () => {
    setLoading(true)
    setError('')
    try {
      const [iRes, tRes, eRes, sRes, cRes] = await Promise.allSettled([
        apiList<SbInbound>('/api/admin/sb/inbounds'),
        apiList<SbTls>('/api/admin/sb/tls'),
        apiList<SbEgress>('/api/admin/sb/egresses'),
        apiList<any>('/api/admin/servers'),
        apiList<any>('/api/admin/certs'),
      ])
      if (iRes.status === 'fulfilled') setInbounds(iRes.value)
      else throw iRes.reason
      if (tRes.status === 'fulfilled') setTlsList(tRes.value)
      if (eRes.status === 'fulfilled') setEgresses(eRes.value)
      if (sRes.status === 'fulfilled') setServers(sRes.value)
      if (cRes.status === 'fulfilled') setCerts(cRes.value)
    } catch (e: any) {
      setError(e?.message || '加载入站配置失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  const loadPreview = async () => {
    setPreviewJson('正在生成配置预览…')
    try {
      const raw = await apiGetRaw<any>('/api/admin/sb/preview')
      setPreviewJson(typeof raw === 'string' ? raw : JSON.stringify(raw, null, 2))
    } catch (e: any) {
      setPreviewJson(e?.message || '加载配置预览失败')
    }
  }

  useEffect(() => {
    if (tab === 'preview') loadPreview()
  }, [tab])

  const openInboundDrawer = (item?: SbInbound) => {
    setInForm(
      item
        ? { ...item }
        : {
            tag: '',
            type: 'vless',
            listen_port: 443,
            enabled: true,
            server_id: servers[0]?.id || 0,
            tls_id: 0,
            egress_id: 0,
            transport: '',
            flow: 'xtls-rprx-vision',
          },
    )
    setDrawerType('inbound')
  }

  const openTlsDrawer = (item?: SbTls) => {
    setTlsForm(
      item
        ? { ...item }
        : { name: '', mode: 'reality', server_name: 'www.microsoft.com', ech_enabled: false },
    )
    setDrawerType('tls')
  }

  const openEgressDrawer = (item?: SbEgress) => {
    setEgForm(item ? { ...item } : { name: '', type: 'socks', host: '', port: 1080, enabled: true })
    setDrawerType('egress')
  }

  const saveInbound = async () => {
    if (!inForm.tag?.trim()) {
      toast.error('请填写入站标识 (tag)')
      return
    }
    setSaving(true)
    try {
      if (inForm.id) {
        await apiPut(`/api/admin/sb/inbounds/${inForm.id}`, inForm)
        toast.success('入站配置已更新')
      } else {
        await apiPost('/api/admin/sb/inbounds', inForm)
        toast.success('入站配置已创建')
      }
      setDrawerType(null)
      load()
    } catch (e: any) {
      toast.error(e?.message || '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const saveTls = async () => {
    if (!tlsForm.name?.trim()) {
      toast.error('请填写 TLS 名称')
      return
    }
    setSaving(true)
    try {
      if (tlsForm.id) {
        await apiPut(`/api/admin/sb/tls/${tlsForm.id}`, tlsForm)
      } else {
        await apiPost('/api/admin/sb/tls', tlsForm)
      }
      toast.success('TLS 配置已保存')
      setDrawerType(null)
      load()
    } catch (e: any) {
      toast.error(e?.message || '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const saveEgress = async () => {
    if (!egForm.name?.trim()) {
      toast.error('请填写出口名称')
      return
    }
    setSaving(true)
    try {
      if (egForm.id) {
        await apiPut(`/api/admin/sb/egresses/${egForm.id}`, egForm)
      } else {
        await apiPost('/api/admin/sb/egresses', egForm)
      }
      toast.success('出口代理已保存')
      setDrawerType(null)
      load()
    } catch (e: any) {
      toast.error(e?.message || '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const cloneInboundDisabled = async (item: SbInbound) => {
    try {
      const { id: _id, ...rest } = item
      await apiPost('/api/admin/sb/inbounds', {
        ...rest,
        tag: `${item.tag}-copy`,
        listen_port: (item.listen_port || 443) + 1,
        enabled: false, // V8.8.1 §5: 克隆默认停用
      })
      toast.success('已克隆入站（默认停用）')
      load()
    } catch (e: any) {
      toast.error(e?.message || '克隆失败')
    }
  }

  const toggleInbound = async (item: SbInbound) => {
    try {
      await apiPut(`/api/admin/sb/inbounds/${item.id}`, { ...item, enabled: !item.enabled })
      setInbounds((prev) =>
        prev.map((x) => (x.id === item.id ? { ...x, enabled: !x.enabled } : x)),
      )
    } catch (e: any) {
      toast.error(e?.message || '切换失败')
    }
  }

  const genRealityKeypair = async () => {
    try {
      const kp = await apiPost<{ public_key: string; private_key: string; short_id?: string }>(
        '/api/admin/sb/reality-keypair',
      )
      setTlsForm((prev) => ({
        ...prev,
        public_key: kp.public_key,
        private_key: kp.private_key,
        short_id: kp.short_id || prev.short_id,
      }))
      toast.success('已生成 Reality 密钥对')
    } catch (e: any) {
      toast.error(e?.message || '生成失败')
    }
  }

  const triggerRebuild = async () => {
    try {
      await apiPost('/api/admin/rebuild')
      toast.success('已触发全量配置重建与下发')
    } catch (e: any) {
      toast.error(e?.message || '下发失败')
    }
  }

  if (loading && inbounds.length === 0 && tlsList.length === 0) {
    return <LoadingState text="加载入站与 TLS 配置…" />
  }
  if (error && inbounds.length === 0) return <ErrorState message={error} onRetry={load} />

  const serverMap = new Map(servers.map((s) => [s.id, s.name]))
  const tlsMap = new Map(tlsList.map((t) => [t.id, t.name]))
  const egressMap = new Map(egresses.map((e) => [e.id, e]))

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">入站配置</h1>
          <p className="text-xs text-muted-foreground">
            同页管理 TLS 配置、sing-box 入站代理、出口链路拓扑与配置预览
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => navigate('/admin/setup?from=singbox')}
          >
            <Compass className="h-3.5 w-3.5" /> 配置向导
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={async () => {
              try {
                const res = await apiGet<any>('/api/admin/sb/check')
                toast.success(res?.ok === false ? `配置校验发现问题：${res?.error || '请查看预览'}` : 'sing-box 配置校验通过')
              } catch (e: any) {
                toast.error(e?.message || '配置校验失败')
              }
            }}
          >
            <CheckCircle2 className="h-3.5 w-3.5" /> 校验配置
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={async () => {
              try {
                const res = await apiPost<any>('/api/admin/compliance/check', {})
                toast.success(res?.summary || '合规检测完成')
              } catch (e: any) {
                toast.error(e?.message || '合规检测失败')
              }
            }}
          >
            合规检测
          </Button>
          <Button variant="outline" size="sm" onClick={triggerRebuild}>
            <ShieldCheck className="h-3.5 w-3.5" /> 重建下发
          </Button>
          <Button variant="outline" size="icon" onClick={load} aria-label="刷新">
            <RefreshCw className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <Tabs value={tab} onValueChange={(v) => setTab(v as any)}>
        <TabsList>
          <TabsTrigger value="inbounds">入站代理 ({inbounds.length})</TabsTrigger>
          <TabsTrigger value="tls">TLS 配置 ({tlsList.length})</TabsTrigger>
          <TabsTrigger value="topology">出口链路拓扑 ({egresses.length})</TabsTrigger>
          <TabsTrigger value="preview">配置预览</TabsTrigger>
        </TabsList>

        {/* 1. 入站代理 */}
        <TabsContent value="inbounds" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-muted-foreground">
              高频动作行内直达，低频操作归入「更多」；批量操作在勾选后出现
            </div>
            <div className="flex items-center gap-2">
              {selectedIds.length > 0 && (
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={async () => {
                    for (const id of selectedIds) {
                      try {
                        await apiDelete(`/api/admin/sb/inbounds/${id}`)
                      } catch {}
                    }
                    setSelectedIds([])
                    toast.success('已批量删除所选入站')
                    load()
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" /> 批量删除 ({selectedIds.length})
                </Button>
              )}
              <Button size="sm" onClick={() => openInboundDrawer()}>
                <Plus className="h-3.5 w-3.5" /> 新建入站
              </Button>
            </div>
          </div>

          {inbounds.length === 0 ? (
            <EmptyState
              title="暂无入站配置"
              action={
                <Button size="sm" onClick={() => openInboundDrawer()}>
                  <Plus className="h-3.5 w-3.5" /> 新建入站
                </Button>
              }
            />
          ) : (
            <Card className="divide-y divide-border">
              {inbounds.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <Checkbox
                      aria-label={`选择入站 ${item.tag}`}
                      checked={selectedIds.includes(item.id)}
                      onCheckedChange={() =>
                        setSelectedIds((prev) =>
                          prev.includes(item.id)
                            ? prev.filter((x) => x !== item.id)
                            : [...prev, item.id],
                        )
                      }
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold">{item.tag}</span>
                        <Badge variant="outline">{(item.type || 'unknown').toUpperCase()}</Badge>
                        <span className="font-mono text-muted-foreground">:{item.listen_port}</span>
                        {item.server_id ? (
                          <Badge variant="default">
                            {serverMap.get(item.server_id) || `服务器 #${item.server_id}`}
                          </Badge>
                        ) : (
                          <Badge variant="default">面板本机</Badge>
                        )}
                        {item.tls_id ? (
                          <Badge variant="info">
                            TLS: {tlsMap.get(item.tls_id) || `#${item.tls_id}`}
                          </Badge>
                        ) : null}
                      </div>
                      {item.realm_host && (
                        <div className="mt-0.5 text-[11px] text-muted-foreground">
                          Realm 中转：{item.realm_host}
                          {item.realm_id ? ` (ID: ${item.realm_id})` : ''}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <Switch
                      checked={item.enabled}
                      onCheckedChange={() => toggleInbound(item)}
                      aria-label={`启停入站 ${item.tag}`}
                    />
                    <Button variant="outline" size="sm" onClick={() => openInboundDrawer(item)}>
                      <Edit3 className="h-3.5 w-3.5" /> 编辑
                    </Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" aria-label={`更多操作 ${item.tag}`}>
                          <MoreHorizontal className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={() => cloneInboundDisabled(item)}>
                          <Copy className="h-3.5 w-3.5" /> 克隆（默认停用）
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onClick={async () => {
                            try {
                              await apiPost(`/api/admin/sb/inbounds/${item.id}/tls-check`)
                              toast.success('TLS 探测通过')
                            } catch (e: any) {
                              toast.error(e?.message || 'TLS 探测失败')
                            }
                          }}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" /> TLS 连通探测
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          destructive
                          onClick={async () => {
                            try {
                              await apiDelete(`/api/admin/sb/inbounds/${item.id}`)
                              toast.success('已删除入站')
                              load()
                            } catch (e: any) {
                              toast.error(e?.message || '删除失败')
                            }
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" /> 删除入站
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </div>
              ))}
            </Card>
          )}
        </TabsContent>

        {/* 2. TLS 配置 */}
        <TabsContent value="tls" className="space-y-3">
          <div className="flex justify-end">
            <Button size="sm" onClick={() => openTlsDrawer()}>
              <Plus className="h-3.5 w-3.5" /> 新建 TLS 配置
            </Button>
          </div>
          {tlsList.length === 0 ? (
            <EmptyState title="暂无 TLS 配置" />
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {tlsList.map((t) => (
                <Card key={t.id} className="flex items-center justify-between gap-3 p-4 text-xs">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold">{t.name}</span>
                      <Badge variant="outline">{t.mode}</Badge>
                      {t.ech_enabled && <Badge variant="info">ECH</Badge>}
                    </div>
                    <div className="mt-1 truncate text-muted-foreground">
                      SNI: {t.server_name || '—'}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button variant="outline" size="sm" onClick={() => openTlsDrawer(t)}>
                      编辑
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`删除 TLS ${t.name}`}
                      onClick={async () => {
                        try {
                          await apiDelete(`/api/admin/sb/tls/${t.id}`)
                          toast.success('已删除 TLS 配置')
                          load()
                        } catch (e: any) {
                          toast.error(e?.message || '删除失败')
                        }
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-[var(--status-danger)]" />
                    </Button>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>

        {/* 3. 出口链路拓扑（静态箭头指示下一跳，有效链路走单个光点，尊重 reduced-motion） */}
        <TabsContent value="topology" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-muted-foreground">
              箭头指示下一跳方向；有效链路显示单光点动效（不代表实时流量），停用或缺失链路保持静态
            </div>
            <Button size="sm" onClick={() => openEgressDrawer()}>
              <Plus className="h-3.5 w-3.5" /> 新建代理出口
            </Button>
          </div>

          <Card className="p-4 space-y-3">
            <h2 className="text-sm font-semibold">入口 → 出口链路视图</h2>
            {inbounds.length === 0 ? (
              <EmptyState title="暂无链路" />
            ) : (
              <div className="space-y-2.5">
                {inbounds.map((ib) => {
                  const eg = ib.egress_id ? egressMap.get(ib.egress_id) : null
                  const isActiveFlow = ib.enabled && (!ib.egress_id || Boolean(eg && eg.enabled !== false))
                  return (
                    <div
                      key={ib.id}
                      className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2.5 text-xs"
                    >
                      <span className="rounded bg-card px-2.5 py-1 font-medium border border-border">
                        {ib.tag} ({ib.type})
                      </span>
                      <span className="relative inline-flex w-14 items-center justify-center text-muted-foreground">
                        <svg viewBox="0 0 56 16" className="h-4 w-14 overflow-visible">
                          <line
                            x1="2"
                            y1="8"
                            x2="48"
                            y2="8"
                            stroke="currentColor"
                            strokeWidth="1.5"
                            strokeDasharray={isActiveFlow ? undefined : '3 3'}
                          />
                          <polyline
                            points="44,4 50,8 44,12"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.5"
                          />
                          {isActiveFlow && (
                            <circle
                              r="2.8"
                              fill="var(--status-ok)"
                              className="qz-flow-pulse"
                              style={{ offsetPath: 'path("M 2 8 L 48 8")' }}
                            />
                          )}
                        </svg>
                      </span>
                      <span className="rounded bg-card px-2.5 py-1 font-medium border border-border">
                        {eg ? `${eg.name} (${eg.type})` : '直连出站 (direct)'}
                      </span>
                      {!ib.enabled && <Badge variant="default">已停用</Badge>}
                    </div>
                  )
                })}
              </div>
            )}
          </Card>

          {egresses.length > 0 && (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {egresses.map((eg) => (
                <Card key={eg.id} className="flex items-center justify-between gap-3 p-4 text-xs">
                  <div>
                    <div className="font-semibold text-sm">{eg.name}</div>
                    <div className="text-muted-foreground font-mono">
                      {eg.type}://{eg.host}:{eg.port}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={async () => {
                        try {
                          const res = await apiPost<any>(`/api/admin/sb/egresses/${eg.id}/test`, {})
                          toast.success(res?.ok === false ? `测试失败：${res?.error}` : `出口连通正常${res?.latency_ms ? ` (${res.latency_ms}ms)` : ''}`)
                        } catch (e: any) {
                          toast.error(e?.message || '出口测试失败')
                        }
                      }}
                    >
                      测试
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={async () => {
                        try {
                          await apiPost(`/api/admin/sb/egresses/${eg.id}/clone`, {})
                          toast.success('已克隆出口代理')
                          load()
                        } catch (e: any) {
                          toast.error(e?.message || '克隆失败')
                        }
                      }}
                    >
                      克隆
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => openEgressDrawer(eg)}>
                      编辑
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`删除出口 ${eg.name}`}
                      onClick={async () => {
                        try {
                          await apiDelete(`/api/admin/sb/egresses/${eg.id}`)
                          toast.success('已删除出口')
                          load()
                        } catch (e: any) {
                          toast.error(e?.message || '删除失败')
                        }
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-[var(--status-danger)]" />
                    </Button>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>

        {/* 4. 配置预览 */}
        <TabsContent value="preview">
          <Card className="p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="text-xs text-muted-foreground">当前生成的 sing-box 运行配置预览</div>
              <Button variant="outline" size="sm" onClick={loadPreview}>
                <RefreshCw className="h-3.5 w-3.5" /> 重新生成
              </Button>
            </div>
            <pre className="max-h-[65dvh] overflow-auto rounded-md bg-muted p-3 font-mono text-xs leading-relaxed">
              {previewJson}
            </pre>
          </Card>
        </TabsContent>
      </Tabs>

      {/* 单一独立抽屉：入站 / TLS / 出口编辑 */}
      <Sheet open={drawerType !== null} onOpenChange={(o) => !o && setDrawerType(null)}>
        <SheetContent size="lg">
          {drawerType === 'inbound' && (
            <>
              <SheetHeader>
                <SheetTitle>{inForm.id ? `编辑入站：${inForm.tag}` : '新建入站代理'}</SheetTitle>
                <SheetDescription>按协议条件显示对应传输、TLS、Realm 与出口配置</SheetDescription>
              </SheetHeader>
              <SheetBody className="space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="ib-tag">入站标识 (tag)</Label>
                    <Input
                      id="ib-tag"
                      value={inForm.tag || ''}
                      onChange={(e) => setInForm({ ...inForm, tag: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ib-proto">协议</Label>
                    <Select
                      id="ib-proto"
                      value={inForm.type || 'vless'}
                      onChange={(e) => setInForm({ ...inForm, type: e.target.value })}
                    >
                      <option value="vless">VLESS</option>
                      <option value="vmess">VMess</option>
                      <option value="trojan">Trojan</option>
                      <option value="hysteria2">Hysteria2</option>
                      <option value="shadowsocks">Shadowsocks</option>
                      <option value="anytls">AnyTLS</option>
                      <option value="tuic">TUIC</option>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ib-port">监听端口</Label>
                    <Input
                      id="ib-port"
                      type="number"
                      value={inForm.listen_port ?? 443}
                      onChange={(e) =>
                        setInForm({ ...inForm, listen_port: Number(e.target.value) || 443 })
                      }
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ib-srv">部署服务器</Label>
                    <Select
                      id="ib-srv"
                      value={String(inForm.server_id || 0)}
                      onChange={(e) => setInForm({ ...inForm, server_id: Number(e.target.value) })}
                    >
                      <option value="0">面板本机</option>
                      {servers.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ib-tls">关联 TLS 配置</Label>
                    <Select
                      id="ib-tls"
                      value={String(inForm.tls_id || 0)}
                      onChange={(e) => setInForm({ ...inForm, tls_id: Number(e.target.value) })}
                    >
                      <option value="0">不使用 TLS</option>
                      {tlsList.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name} ({t.mode})
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ib-eg">出站链路</Label>
                    <Select
                      id="ib-eg"
                      value={String(inForm.egress_id || 0)}
                      onChange={(e) => setInForm({ ...inForm, egress_id: Number(e.target.value) })}
                    >
                      <option value="0">直连出站 (direct)</option>
                      {egresses.map((e) => (
                        <option key={e.id} value={e.id}>
                          {e.name} ({e.type})
                        </option>
                      ))}
                    </Select>
                  </div>
                </div>

                {/* Hysteria2 专项字段：Realm 地址与 Realm ID */}
                {inForm.type === 'hysteria2' && (
                  <div className="grid grid-cols-1 gap-3 rounded-lg border border-border bg-muted/30 p-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="ib-realm-host">Realm 中转地址（可选）</Label>
                      <Input
                        id="ib-realm-host"
                        value={inForm.realm_host || ''}
                        onChange={(e) => setInForm({ ...inForm, realm_host: e.target.value })}
                        placeholder="relay.example.com:8443"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="ib-realm-id">Realm ID（可选）</Label>
                      <Input
                        id="ib-realm-id"
                        value={inForm.realm_id || ''}
                        onChange={(e) => setInForm({ ...inForm, realm_id: e.target.value })}
                      />
                    </div>
                  </div>
                )}

                {inForm.type === 'vless' && (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="ib-flow">Flow</Label>
                      <Select
                        id="ib-flow"
                        value={inForm.flow || ''}
                        onChange={(e) => setInForm({ ...inForm, flow: e.target.value })}
                      >
                        <option value="xtls-rprx-vision">xtls-rprx-vision</option>
                        <option value="">无</option>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="ib-ws">WS 路径（可选）</Label>
                      <Input
                        id="ib-ws"
                        value={inForm.ws_path || ''}
                        onChange={(e) => setInForm({ ...inForm, ws_path: e.target.value })}
                        placeholder="/ws"
                      />
                    </div>
                  </div>
                )}
              </SheetBody>
              <SheetFooter>
                <Button variant="outline" onClick={() => setDrawerType(null)}>
                  取消
                </Button>
                <Button onClick={saveInbound} disabled={saving}>
                  {saving ? '保存中…' : '保存入站'}
                </Button>
              </SheetFooter>
            </>
          )}

          {drawerType === 'tls' && (
            <>
              <SheetHeader>
                <SheetTitle>{tlsForm.id ? `编辑 TLS：${tlsForm.name}` : '新建 TLS 配置'}</SheetTitle>
                <SheetDescription>支持 Reality、证书中心引用与 ECH 密钥</SheetDescription>
              </SheetHeader>
              <SheetBody className="space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="tl-name">配置名称</Label>
                    <Input
                      id="tl-name"
                      value={tlsForm.name || ''}
                      onChange={(e) => setTlsForm({ ...tlsForm, name: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="tl-mode">TLS 模式</Label>
                    <Select
                      id="tl-mode"
                      value={tlsForm.mode || 'reality'}
                      onChange={(e) => setTlsForm({ ...tlsForm, mode: e.target.value })}
                    >
                      <option value="reality">Reality</option>
                      <option value="cert">证书中心引用</option>
                      <option value="selfsigned">自签证书</option>
                    </Select>
                  </div>
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label htmlFor="tl-sni">SNI / 目标域名</Label>
                    <Input
                      id="tl-sni"
                      value={tlsForm.server_name || ''}
                      onChange={(e) => setTlsForm({ ...tlsForm, server_name: e.target.value })}
                    />
                  </div>
                </div>

                {tlsForm.mode === 'reality' && (
                  <div className="space-y-3 rounded-lg border border-border bg-muted/30 p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold">Reality 密钥对</span>
                      <Button variant="outline" size="sm" onClick={genRealityKeypair}>
                        一键生成密钥对
                      </Button>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="tl-pub">Public Key</Label>
                      <Input
                        id="tl-pub"
                        className="font-mono text-xs"
                        value={tlsForm.public_key || ''}
                        onChange={(e) => setTlsForm({ ...tlsForm, public_key: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="tl-priv">Private Key</Label>
                      <Input
                        id="tl-priv"
                        className="font-mono text-xs"
                        value={tlsForm.private_key || ''}
                        onChange={(e) => setTlsForm({ ...tlsForm, private_key: e.target.value })}
                      />
                    </div>
                  </div>
                )}

                {tlsForm.mode === 'cert' && (
                  <div className="space-y-1.5">
                    <Label htmlFor="tl-cert">选择证书中心证书</Label>
                    <Select
                      id="tl-cert"
                      value={String(tlsForm.cert_id || 0)}
                      onChange={(e) => setTlsForm({ ...tlsForm, cert_id: Number(e.target.value) })}
                    >
                      <option value="0">请选择托管证书…</option>
                      {certs.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.domain})
                        </option>
                      ))}
                    </Select>
                  </div>
                )}
              </SheetBody>
              <SheetFooter>
                <Button variant="outline" onClick={() => setDrawerType(null)}>
                  取消
                </Button>
                <Button onClick={saveTls} disabled={saving}>
                  {saving ? '保存中…' : '保存 TLS'}
                </Button>
              </SheetFooter>
            </>
          )}

          {drawerType === 'egress' && (
            <>
              <SheetHeader>
                <SheetTitle>{egForm.id ? `编辑出口：${egForm.name}` : '新建代理出口'}</SheetTitle>
                <SheetDescription>配置中转落地出口节点信息</SheetDescription>
              </SheetHeader>
              <SheetBody className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="eg-name">出口名称</Label>
                  <Input
                    id="eg-name"
                    value={egForm.name || ''}
                    onChange={(e) => setEgForm({ ...egForm, name: e.target.value })}
                  />
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="eg-proto">协议</Label>
                    <Select
                      id="eg-proto"
                      value={egForm.type || 'socks'}
                      onChange={(e) => setEgForm({ ...egForm, type: e.target.value })}
                    >
                      <option value="socks">SOCKS5</option>
                      <option value="http">HTTP</option>
                      <option value="shadowsocks">Shadowsocks</option>
                      <option value="vless">VLESS</option>
                      <option value="trojan">Trojan</option>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="eg-srv">目标主机</Label>
                    <Input
                      id="eg-srv"
                      value={egForm.host || ''}
                      onChange={(e) => setEgForm({ ...egForm, host: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="eg-port">端口</Label>
                    <Input
                      id="eg-port"
                      type="number"
                      value={egForm.port ?? 1080}
                      onChange={(e) => setEgForm({ ...egForm, port: Number(e.target.value) || 1080 })}
                    />
                  </div>
                </div>
              </SheetBody>
              <SheetFooter>
                <Button variant="outline" onClick={() => setDrawerType(null)}>
                  取消
                </Button>
                <Button onClick={saveEgress} disabled={saving}>
                  {saving ? '保存中…' : '保存出口'}
                </Button>
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  )
}
