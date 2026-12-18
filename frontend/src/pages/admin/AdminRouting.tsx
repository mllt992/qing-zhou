import { useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, Eye, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { apiDelete, apiGet, apiList, apiPost, apiPut } from '@/api'
import { useToast } from '@/contexts/ToastContext'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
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

interface AdminPolicy {
  id: number
  name: string
  action: string
  enabled: boolean
  user_overridable?: boolean
  raw_text?: string
  entries?: string[]
  description?: string
}

interface RoutingPreset {
  key: string
  name: string
  description?: string
  enabled?: boolean
}

export function AdminRouting() {
  const toast = useToast()
  const [policies, setPolicies] = useState<AdminPolicy[]>([])
  const [presets, setPresets] = useState<RoutingPreset[]>([])
  const [settings, setSettings] = useState<any>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [drawerOpen, setDrawerOpen] = useState(false)
  const [editing, setEditing] = useState<AdminPolicy | null>(null)
  const [name, setName] = useState('')
  const [action, setAction] = useState('proxy')
  const [overridable, setOverridable] = useState(true)
  const [rawText, setRawText] = useState('')
  const [saving, setSaving] = useState(false)

  const [previewOpen, setPreviewOpen] = useState(false)
  const [previewText, setPreviewText] = useState('')

  const load = async () => {
    setLoading(true)
    setError('')
    try {
      const [pRes, prRes, sRes] = await Promise.allSettled([
        apiList<AdminPolicy>('/api/admin/routing/policies'),
        apiList<RoutingPreset>('/api/admin/routing/presets'),
        apiGet<any>('/api/admin/routing/settings'),
      ])
      if (pRes.status === 'fulfilled') setPolicies(pRes.value)
      else throw pRes.reason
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
    setOverridable(true)
    setRawText('')
    setDrawerOpen(true)
  }

  const openEdit = (p: AdminPolicy) => {
    setEditing(p)
    setName(p.name)
    setAction(p.action || 'proxy')
    setOverridable(p.user_overridable !== false)
    setRawText(p.raw_text || (p.entries || []).join('\n'))
    setDrawerOpen(true)
  }

  const handleSave = async () => {
    if (!name.trim()) {
      toast.error('请填写规则名称')
      return
    }
    setSaving(true)
    try {
      const payload = {
        name: name.trim(),
        action,
        user_overridable: overridable,
        enabled: editing ? editing.enabled : true,
        raw_text: rawText,
        entries: rawText
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
      }
      if (editing) {
        await apiPut(`/api/admin/routing/policies/${editing.id}`, payload)
        toast.success('规则已更新')
      } else {
        await apiPost('/api/admin/routing/policies', payload)
        toast.success('规则已创建')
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
      await apiPost('/api/admin/routing/policies/reorder', { ids: next.map((p) => p.id) })
    } catch {
      load()
    }
  }

  const enablePreset = async (key: string) => {
    try {
      await apiPost(`/api/admin/routing/presets/${key}/enable`, {})
      toast.success('预设规则已启用')
      load()
    } catch (e: any) {
      toast.error(e?.message || '启用预设失败')
    }
  }

  const saveSettings = async () => {
    try {
      await apiPut('/api/admin/routing/settings', settings)
      toast.success('分流权限与限额已保存')
    } catch (e: any) {
      toast.error(e?.message || '保存失败')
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
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">分流规则</h1>
          <p className="text-xs text-muted-foreground">管理系统级分流策略、内置预设与用户自定义限额</p>
        </div>
        <div className="flex items-center gap-2">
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
      </div>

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
            <Card className="divide-y divide-border">
              {policies.map((p, idx) => (
                <div
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium">{p.name}</span>
                      <Badge variant="outline">{p.action}</Badge>
                      <Badge variant={p.user_overridable === false ? 'warn' : 'default'}>
                        {p.user_overridable === false ? '强制系统规则' : '用户可关闭'}
                      </Badge>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      variant="ghost"
                      size="icon"
                      disabled={idx === 0}
                      onClick={() => move(idx, -1)}
                      aria-label="上移"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      disabled={idx === policies.length - 1}
                      onClick={() => move(idx, 1)}
                      aria-label="下移"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => openEdit(p)}>
                      编辑
                    </Button>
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
            </Card>
          )}
        </TabsContent>

        <TabsContent value="presets">
          {presets.length === 0 ? (
            <EmptyState title="暂无可用预设" />
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
              {presets.map((pr) => (
                <Card key={pr.key} className="flex flex-col justify-between gap-3 p-4 text-xs">
                  <div>
                    <div className="text-sm font-semibold">{pr.name}</div>
                    {pr.description && (
                      <p className="mt-1 text-muted-foreground">{pr.description}</p>
                    )}
                  </div>
                  <Button
                    size="sm"
                    variant={pr.enabled ? 'outline' : 'default'}
                    onClick={() => enablePreset(pr.key)}
                  >
                    {pr.enabled ? '重新应用预设' : '一键启用'}
                  </Button>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="limits">
          <Card>
            <CardHeader>
              <CardTitle>用户分流权限与限额</CardTitle>
              <CardDescription>控制普通用户是否可自定义分流规则及单用户规则上限</CardDescription>
            </CardHeader>
            <CardContent className="max-w-lg space-y-4">
              <div className="flex items-center justify-between text-xs">
                <span>允许用户自定义分流规则</span>
                <Switch
                  checked={settings.user_routing_enabled !== false}
                  onCheckedChange={(v) => setSettings({ ...settings, user_routing_enabled: v })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rt-max-rules">单用户最多规则组数</Label>
                <Input
                  id="rt-max-rules"
                  type="number"
                  value={settings.max_user_rules ?? 20}
                  onChange={(e) =>
                    setSettings({ ...settings, max_user_rules: Number(e.target.value) || 0 })
                  }
                />
              </div>
              <Button size="sm" onClick={saveSettings}>
                保存配置
              </Button>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
        <SheetContent size="md">
          <SheetHeader>
            <SheetTitle>{editing ? `编辑策略：${editing.name}` : '新建系统分流策略'}</SheetTitle>
            <SheetDescription>配置匹配条目、动作与用户覆盖权限</SheetDescription>
          </SheetHeader>
          <SheetBody className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="ap-name">策略名称</Label>
                <Input id="ap-name" value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ap-act">执行动作</Label>
                <Select id="ap-act" value={action} onChange={(e) => setAction(e.target.value)}>
                  <option value="proxy">走代理</option>
                  <option value="direct">直连</option>
                  <option value="reject">屏蔽</option>
                </Select>
              </div>
            </div>
            <div className="flex items-center justify-between rounded-md border border-border p-3 text-xs">
              <span>允许用户自行关闭此系统策略</span>
              <Switch checked={overridable} onCheckedChange={setOverridable} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ap-raw">匹配条目（每行一条）</Label>
              <Textarea
                id="ap-raw"
                rows={8}
                className="font-mono text-xs"
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
              />
            </div>
          </SheetBody>
          <SheetFooter>
            <Button variant="outline" onClick={() => setDrawerOpen(false)}>
              取消
            </Button>
            <Button onClick={handleSave} disabled={saving}>
              {saving ? '保存中…' : '保存策略'}
            </Button>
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
            <pre className="overflow-x-auto rounded-md bg-muted p-3 font-mono text-xs">
              {previewText}
            </pre>
          </SheetBody>
        </SheetContent>
      </Sheet>
    </div>
  )
}
