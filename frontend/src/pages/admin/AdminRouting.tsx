import { useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, Eye, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { apiDelete, apiGet, apiList, apiPost, apiPut } from '@/api'
import { useToast } from '@/contexts/ToastContext'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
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
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/EmptyState'

interface RoutingPolicyItem {
  id: number
  rule_set_id?: number
  name: string
  description?: string
  action: string
  tier?: string
  user_control?: string
  sort_order?: number
  enabled: boolean
  entry_count?: number
  source_kind?: string
}

export function AdminRouting() {
  const toast = useToast()
  const [version, setVersion] = useState(0)
  const [policies, setPolicies] = useState<RoutingPolicyItem[]>([])
  const [presets, setPresets] = useState<any[]>([])
  const [settings, setSettings] = useState<any>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [drawerOpen, setDrawerOpen] = useState(false)
  const [editing, setEditing] = useState<RoutingPolicyItem | null>(null)
  const [name, setName] = useState('')
  const [action, setAction] = useState('proxy')
  const [userControl, setUserControl] = useState('optional')
  const [rawText, setRawText] = useState('')
  const [saving, setSaving] = useState(false)

  const [previewOpen, setPreviewOpen] = useState(false)
  const [previewText, setPreviewText] = useState('')

  const load = async () => {
    setLoading(true)
    setError('')
    try {
      const [pRes, prRes, sRes] = await Promise.allSettled([
        apiGet<{ version?: number; items?: RoutingPolicyItem[] }>('/api/admin/routing/policies'),
        apiList<any>('/api/admin/routing/presets'),
        apiGet<any>('/api/admin/routing/settings'),
      ])
      if (pRes.status === 'fulfilled' && pRes.value) {
        setVersion(pRes.value.version || 0)
        setPolicies(Array.isArray(pRes.value) ? pRes.value : pRes.value.items || [])
      } else if (pRes.status === 'rejected') {
        throw pRes.reason
      }
      if (prRes.status === 'fulfilled') setPresets(prRes.value)
      if (sRes.status === 'fulfilled' && sRes.value) setSettings(sRes.value)
    } catch (e: any) {
      setError(e?.message || '加载分流规则失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  const openCreate = () => {
    setEditing(null)
    setName('')
    setAction('proxy')
    setUserControl('optional')
    setRawText('')
    setDrawerOpen(true)
  }

  const openEdit = (p: RoutingPolicyItem) => {
    setEditing(p)
    setName(p.name)
    setAction(p.action || 'proxy')
    setUserControl(p.user_control || 'optional')
    setRawText('')
    setDrawerOpen(true)
  }

  const handleSave = async () => {
    if (!name.trim()) {
      toast.error('请填写策略名称')
      return
    }
    setSaving(true)
    try {
      const payload: Record<string, any> = {
        version,
        name: name.trim(),
        action,
        user_control: userControl,
        enabled: editing ? editing.enabled : true,
      }
      if (rawText.trim()) payload.text = rawText
      if (editing) {
        await apiPut(`/api/admin/routing/policies/${editing.id}`, payload)
        toast.success('策略已更新')
      } else {
        await apiPost('/api/admin/routing/policies', payload)
        toast.success('策略已创建')
      }
      setDrawerOpen(false)
      load()
    } catch (e: any) {
      toast.error(e?.message || '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const move = async (idx: number, dir: -1 | 1) => {
    const target = idx + dir
    if (target < 0 || target >= policies.length) return
    const next = [...policies]
    ;[next[idx], next[target]] = [next[target], next[idx]]
    setPolicies(next)
    try {
      await apiPost('/api/admin/routing/policies/reorder', { ids: next.map((p) => p.id), version })
      load()
    } catch {
      load()
    }
  }

  const runPreview = async () => {
    setPreviewOpen(true)
    setPreviewText('正在生成预览…')
    try {
      const res = await apiPost<any>('/api/admin/routing/preview', { format: 'singbox' })
      setPreviewText(typeof res === 'string' ? res : JSON.stringify(res, null, 2))
    } catch (e: any) {
      setPreviewText(e?.message || '预览失败')
    }
  }

  if (loading && policies.length === 0) return <LoadingState text="加载分流规则…" />
  if (error && policies.length === 0) return <ErrorState message={error} onRetry={load} />

  return (
    <div className="net87">
      <div className="net87-pane">
        <header>
          <div>
            <h2>分流规则</h2>
            <p>管理系统级分流策略、预设与用户自定义限额</p>
          </div>
          <div className="net87-actions">
            <Button variant="outline" size="sm" onClick={runPreview}>
              <Eye className="h-3.5 w-3.5" /> 订阅预览
            </Button>
            <Button variant="outline" size="sm" onClick={load}>
              <RefreshCw className="h-3.5 w-3.5" /> 刷新
            </Button>
            <Button size="sm" onClick={openCreate}>
              <Plus className="h-3.5 w-3.5" /> 新建策略
            </Button>
          </div>
        </header>

        <Tabs defaultValue="policies">
          <TabsList>
            <TabsTrigger value="policies">规则集 ({policies.length})</TabsTrigger>
            <TabsTrigger value="presets">预设 ({presets.length})</TabsTrigger>
            <TabsTrigger value="limits">权限与限额</TabsTrigger>
          </TabsList>

          <TabsContent value="policies">
            {policies.length === 0 ? (
              <EmptyState title="暂无系统分流策略" />
            ) : (
              <div className="net87-rows">
                {policies.map((p, idx) => (
                  <div key={p.id} className="net87-row">
                    <div className="net87-row-main">
                      <b>{p.name}</b>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="outline">{p.action}</Badge>
                        <Badge variant={p.user_control === 'locked' ? 'warn' : 'default'}>
                          {p.user_control === 'locked' ? '强制系统规则' : '用户可关闭'}
                        </Badge>
                        {typeof p.entry_count === 'number' && (
                          <small>{p.entry_count} 条规则</small>
                        )}
                        {p.source_kind && <small>来源：{p.source_kind}</small>}
                      </div>
                    </div>
                    <div className="net87-actions">
                      <Button variant="ghost" size="icon" disabled={idx === 0} onClick={() => move(idx, -1)} aria-label="上移">
                        <ArrowUp className="h-3.5 w-3.5" />
                      </Button>
                      <Button variant="ghost" size="icon" disabled={idx === policies.length - 1} onClick={() => move(idx, 1)} aria-label="下移">
                        <ArrowDown className="h-3.5 w-3.5" />
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => openEdit(p)}>编辑</Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`删除 ${p.name}`}
                        onClick={async () => {
                          try {
                            await apiDelete(`/api/admin/routing/policies/${p.id}`)
                            toast.success('已删除策略')
                            load()
                          } catch (e: any) {
                            toast.error(e?.message || '删除失败')
                          }
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-[var(--status-danger)]" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </TabsContent>

          <TabsContent value="presets">
            {presets.length === 0 ? (
              <EmptyState title="暂无可用预设" />
            ) : (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
                {presets.map((pr) => (
                  <div key={pr.key} className="panel flex flex-col justify-between gap-3 bg-card text-xs">
                    <div>
                      <strong className="text-sm">{pr.name}</strong>
                      {pr.description && <p className="mt-1 text-muted-foreground">{pr.description}</p>}
                    </div>
                    <Button
                      size="sm"
                      variant={pr.enabled ? 'outline' : 'default'}
                      onClick={async () => {
                        try {
                          await apiPost(`/api/admin/routing/presets/${pr.key}/enable`, {})
                          toast.success('预设规则已启用')
                          load()
                        } catch (e: any) {
                          toast.error(e?.message || '启用失败')
                        }
                      }}
                    >
                      {pr.enabled ? '重新应用预设' : '一键启用'}
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </TabsContent>

          <TabsContent value="limits">
            <div className="max-w-lg space-y-4 py-2 text-xs">
              <div className="flex items-center justify-between">
                <span>启用分流规则叠加</span>
                <Switch
                  checked={settings.overlay_enabled !== false}
                  onCheckedChange={(v) => setSettings({ ...settings, overlay_enabled: v })}
                />
              </div>
              <div className="flex items-center justify-between">
                <span>允许用户自定义分流规则</span>
                <Switch
                  checked={settings.user_rules_enabled !== false}
                  onCheckedChange={(v) => setSettings({ ...settings, user_rules_enabled: v })}
                />
              </div>
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    await apiPut('/api/admin/routing/settings', settings)
                    toast.success('权限与限额已保存')
                  } catch (e: any) {
                    toast.error(e?.message || '保存失败')
                  }
                }}
              >
                保存配置
              </Button>
            </div>
          </TabsContent>
        </Tabs>
      </div>

      <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
        <SheetContent size="md">
          <SheetHeader>
            <SheetTitle>{editing ? `编辑策略：${editing.name}` : '新建系统分流策略'}</SheetTitle>
            <SheetDescription>配置匹配条目、动作与用户覆盖权限</SheetDescription>
          </SheetHeader>
          <SheetBody className="space-y-3">
            <div className="net87-fields">
              <div className="net87-field">
                <Label htmlFor="ap-name">策略名称</Label>
                <Input id="ap-name" value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              <div className="net87-field">
                <Label htmlFor="ap-act">执行动作</Label>
                <Select id="ap-act" value={action} onChange={(e) => setAction(e.target.value)}>
                  <option value="proxy">走代理</option>
                  <option value="direct">直连</option>
                  <option value="reject">屏蔽</option>
                </Select>
              </div>
              <div className="net87-field net87-all">
                <Label htmlFor="ap-ctrl">用户控制</Label>
                <Select id="ap-ctrl" value={userControl} onChange={(e) => setUserControl(e.target.value)}>
                  <option value="optional">用户可自行关闭</option>
                  <option value="locked">强制系统规则（锁定）</option>
                </Select>
              </div>
              <div className="net87-field net87-all">
                <Label htmlFor="ap-raw">规则条目（每行一条，留空则不覆盖已有条目）</Label>
                <Textarea id="ap-raw" rows={8} className="font-mono text-xs" value={rawText} onChange={(e) => setRawText(e.target.value)} />
              </div>
            </div>
          </SheetBody>
          <SheetFooter>
            <Button variant="outline" onClick={() => setDrawerOpen(false)}>取消</Button>
            <Button onClick={handleSave} disabled={saving}>{saving ? '保存中…' : '保存策略'}</Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <Sheet open={previewOpen} onOpenChange={setPreviewOpen}>
        <SheetContent size="lg">
          <SheetHeader>
            <SheetTitle>分流规则预览</SheetTitle>
            <SheetDescription>当前系统策略编译结果</SheetDescription>
          </SheetHeader>
          <SheetBody>
            <pre className="net87-pre">{previewText}</pre>
          </SheetBody>
        </SheetContent>
      </Sheet>
    </div>
  )
}
