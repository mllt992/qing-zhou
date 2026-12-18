import { useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, Eye, Lock, Plus, RefreshCw, Trash2, Upload } from 'lucide-react'
import { apiDelete, apiGet, apiPost, apiPut } from '@/api'
import { useToast } from '@/contexts/ToastContext'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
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

interface RoutingRule {
  id: number
  name: string
  action: string
  entries?: string[]
  raw_text?: string
  enabled: boolean
  priority?: number
}

interface SystemPolicy {
  id: number
  name: string
  action: string
  description?: string
  user_overridable?: boolean
  enabled?: boolean
  locked?: boolean
}

const MATCH_TYPES = [
  { value: 'DOMAIN-SUFFIX', label: '域名后缀 (DOMAIN-SUFFIX)' },
  { value: 'DOMAIN', label: '完整域名 (DOMAIN)' },
  { value: 'DOMAIN-KEYWORD', label: '域名关键词 (DOMAIN-KEYWORD)' },
  { value: 'IP-CIDR', label: 'IP 网段 (IP-CIDR)' },
  { value: 'GEOIP', label: '地区 IP (GEOIP)' },
]

const ACTION_LABELS: Record<string, string> = {
  proxy: '走代理',
  direct: '直连',
  reject: '屏蔽',
}

export function UserRouting() {
  const toast = useToast()
  const [rules, setRules] = useState<RoutingRule[]>([])
  const [policies, setPolicies] = useState<SystemPolicy[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [drawerOpen, setDrawerOpen] = useState(false)
  const [editing, setEditing] = useState<RoutingRule | null>(null)
  const [name, setName] = useState('')
  const [action, setAction] = useState('proxy')
  const [matchType, setMatchType] = useState('DOMAIN-SUFFIX')
  const [entryValue, setEntryValue] = useState('')
  const [rawText, setRawText] = useState('')
  const [saving, setSaving] = useState(false)

  const [previewOpen, setPreviewOpen] = useState(false)
  const [effectiveText, setEffectiveText] = useState('')

  const load = async () => {
    setLoading(true)
    setError('')
    try {
      const data = await apiGet<{
        rules?: RoutingRule[]
        custom_rules?: RoutingRule[]
        policies?: SystemPolicy[]
        system_policies?: SystemPolicy[]
      }>('/api/user/routing')
      setRules(data?.rules || data?.custom_rules || [])
      setPolicies(data?.policies || data?.system_policies || [])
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
    setMatchType('DOMAIN-SUFFIX')
    setEntryValue('')
    setRawText('')
    setDrawerOpen(true)
  }

  const openEdit = (r: RoutingRule) => {
    setEditing(r)
    setName(r.name)
    setAction(r.action || 'proxy')
    setRawText(r.raw_text || (r.entries || []).join('\n'))
    setDrawerOpen(true)
  }

  const appendTypedEntry = () => {
    const val = entryValue.trim()
    if (!val) return
    const line = `${matchType},${val}`
    setRawText((prev) => (prev.trim() ? `${prev.trim()}\n${line}` : line))
    setEntryValue('')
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
        raw_text: rawText,
        entries: rawText
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
        enabled: editing ? editing.enabled : true,
      }
      if (editing) {
        await apiPut(`/api/user/routing/rules/${editing.id}`, payload)
        toast.success('规则已更新')
      } else {
        await apiPost('/api/user/routing/rules', payload)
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

  const handleDelete = async (r: RoutingRule) => {
    try {
      await apiDelete(`/api/user/routing/rules/${r.id}`)
      toast.success('已删除规则')
      load()
    } catch (e: any) {
      toast.error(e?.message || '删除失败')
    }
  }

  const moveRule = async (idx: number, dir: -1 | 1) => {
    const target = idx + dir
    if (target < 0 || target >= rules.length) return
    const next = [...rules]
    ;[next[idx], next[target]] = [next[target], next[idx]]
    setRules(next)
    try {
      await apiPost('/api/user/routing/rules/reorder', { ids: next.map((r) => r.id) })
    } catch (e: any) {
      toast.error(e?.message || '排序失败')
      load()
    }
  }

  const togglePolicy = async (pol: SystemPolicy, enabled: boolean) => {
    try {
      await apiPut(`/api/user/routing/policies/${pol.id}/pref`, { enabled })
      setPolicies((prev) => prev.map((p) => (p.id === pol.id ? { ...p, enabled } : p)))
      toast.success(enabled ? '已启用系统规则' : '已关闭系统规则')
    } catch (e: any) {
      toast.error(e?.message || '更新偏好失败')
    }
  }

  const loadEffective = async () => {
    setPreviewOpen(true)
    setEffectiveText('加载中…')
    try {
      const res = await apiGet<any>('/api/user/routing/effective')
      setEffectiveText(typeof res === 'string' ? res : JSON.stringify(res, null, 2))
    } catch (e: any) {
      setEffectiveText(e?.message || '加载预览失败')
    }
  }

  if (loading && rules.length === 0 && policies.length === 0) {
    return <LoadingState text="加载分流规则…" />
  }
  if (error) return <ErrorState message={error} onRetry={load} />

  const toggleablePolicies = policies.filter((p) => p.user_overridable !== false && !p.locked)
  const lockedPolicies = policies.filter((p) => p.user_overridable === false || p.locked)

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">分流规则</h1>
          <p className="text-xs text-muted-foreground">
            管理自定义规则、可关闭系统规则与强制系统规则，修改后订阅实时生效
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={loadEffective}>
            <Eye className="h-3.5 w-3.5" /> 生效预览
          </Button>
          <Button variant="outline" size="sm" onClick={load}>
            <RefreshCw className="h-3.5 w-3.5" /> 刷新
          </Button>
          <Button size="sm" onClick={openCreate}>
            <Plus className="h-3.5 w-3.5" /> 新建自定义规则
          </Button>
        </div>
      </div>

      {/* 自定义规则 */}
      <Card>
        <CardHeader>
          <CardTitle>自定义分流规则 ({rules.length})</CardTitle>
          <CardDescription>按从上到下顺序优先匹配</CardDescription>
        </CardHeader>
        <CardContent>
          {rules.length === 0 ? (
            <EmptyState
              title="暂无自定义规则"
              description="添加域名或 IP 规则以自定义直连、代理或屏蔽策略。"
              action={
                <Button size="sm" onClick={openCreate}>
                  <Plus className="h-3.5 w-3.5" /> 新建规则
                </Button>
              }
            />
          ) : (
            <div className="divide-y divide-border">
              {rules.map((r, idx) => (
                <div
                  key={r.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{r.name}</span>
                      <Badge variant="outline">{ACTION_LABELS[r.action] || r.action}</Badge>
                      <span className="text-xs text-muted-foreground">
                        {(r.entries?.length ?? 0)} 条匹配项
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      variant="ghost"
                      size="icon"
                      disabled={idx === 0}
                      onClick={() => moveRule(idx, -1)}
                      aria-label="上移"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      disabled={idx === rules.length - 1}
                      onClick={() => moveRule(idx, 1)}
                      aria-label="下移"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => openEdit(r)}>
                      编辑
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => handleDelete(r)}
                      aria-label={`删除 ${r.name}`}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-[var(--status-danger)]" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 可关闭系统规则 */}
      {toggleablePolicies.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>可关闭系统规则</CardTitle>
            <CardDescription>由站点维护，可按个人需要开启或关闭</CardDescription>
          </CardHeader>
          <CardContent className="divide-y divide-border">
            {toggleablePolicies.map((p) => (
              <div key={p.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{p.name}</span>
                    <Badge variant="outline">{ACTION_LABELS[p.action] || p.action}</Badge>
                  </div>
                  {p.description && (
                    <p className="mt-0.5 text-xs text-muted-foreground">{p.description}</p>
                  )}
                </div>
                <Switch
                  checked={p.enabled !== false}
                  onCheckedChange={(v) => togglePolicy(p, v)}
                  aria-label={`切换系统规则 ${p.name}`}
                />
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* 不可关闭系统规则 */}
      {lockedPolicies.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5">
              <Lock className="h-4 w-4 text-muted-foreground" /> 强制系统规则
            </CardTitle>
            <CardDescription>由管理员统一配置，始终生效</CardDescription>
          </CardHeader>
          <CardContent className="divide-y divide-border">
            {lockedPolicies.map((p) => (
              <div key={p.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{p.name}</span>
                    <Badge variant="default">{ACTION_LABELS[p.action] || p.action}</Badge>
                  </div>
                  {p.description && (
                    <p className="mt-0.5 text-xs text-muted-foreground">{p.description}</p>
                  )}
                </div>
                <Badge variant="outline">系统锁定</Badge>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* 单一编辑抽屉 */}
      <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
        <SheetContent size="md">
          <SheetHeader>
            <SheetTitle>{editing ? `编辑规则：${editing.name}` : '新建自定义分流规则'}</SheetTitle>
            <SheetDescription>选择匹配类型添加条目，或直接每行输入一条规则</SheetDescription>
          </SheetHeader>
          <SheetBody className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="ur-name">规则名称</Label>
                <Input
                  id="ur-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="例如：常用开发站点"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ur-action">执行动作</Label>
                <Select id="ur-action" value={action} onChange={(e) => setAction(e.target.value)}>
                  <option value="proxy">走代理</option>
                  <option value="direct">直连</option>
                  <option value="reject">屏蔽</option>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>快速添加匹配条目</Label>
              <div className="flex flex-wrap gap-2">
                <div className="w-48">
                  <Select value={matchType} onChange={(e) => setMatchType(e.target.value)}>
                    {MATCH_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </Select>
                </div>
                <Input
                  className="min-w-[160px] flex-1"
                  value={entryValue}
                  onChange={(e) => setEntryValue(e.target.value)}
                  placeholder="例如：example.com 或 1.1.1.0/24"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      appendTypedEntry()
                    }
                  }}
                />
                <Button variant="outline" onClick={appendTypedEntry}>
                  添加
                </Button>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="ur-raw">规则条目（每行一条）</Label>
              <Textarea
                id="ur-raw"
                rows={8}
                className="font-mono text-xs"
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                placeholder={'DOMAIN-SUFFIX,github.com\nIP-CIDR,10.0.0.0/8'}
              />
            </div>
          </SheetBody>
          <SheetFooter>
            <Button variant="outline" onClick={() => setDrawerOpen(false)}>
              取消
            </Button>
            <Button onClick={handleSave} disabled={saving}>
              {saving ? '保存中…' : '保存规则'}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <Sheet open={previewOpen} onOpenChange={setPreviewOpen}>
        <SheetContent size="lg">
          <SheetHeader>
            <SheetTitle>生效分流规则预览</SheetTitle>
            <SheetDescription>合并自定义规则与系统规则后的最终生效顺序</SheetDescription>
          </SheetHeader>
          <SheetBody>
            <pre className="overflow-x-auto rounded-md bg-muted p-3 font-mono text-xs leading-relaxed">
              {effectiveText}
            </pre>
          </SheetBody>
        </SheetContent>
      </Sheet>
    </div>
  )
}
