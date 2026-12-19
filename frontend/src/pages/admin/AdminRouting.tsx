import { useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, Eye, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { apiDelete, apiGet, apiPost, apiPut, apiUpload } from '@/api'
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

interface RoutingPreset { key: string; name: string; description: string; enabled: boolean; preset_update: boolean }
interface RoutingQuota { max_rule_sets: number; max_entries: number; max_import_bytes: number; url_imports_per_hour?: number }
interface RoutingSettings {
  version: number
  overlay_enabled: boolean
  user_rules_enabled: boolean
  user_import_enabled: boolean
  user_url_import_enabled: boolean
  limits: { user: RoutingQuota; admin: RoutingQuota }
}
interface ImportResult { preview_id: string; rejected: boolean; reject_reason?: string; issues?: unknown; sample?: unknown; stats?: unknown }
const actions = [['proxy', '走代理'], ['direct', '直连'], ['block', '屏蔽'], ['ai', 'AI 节点']]
const controls = [['optional_on', '用户可关闭（默认开启）'], ['optional_off', '用户可开启（默认关闭）'], ['locked_on', '强制开启'], ['locked_off', '强制关闭']]
const quotaFields: [keyof RoutingQuota, string][] = [['max_rule_sets', '规则集数量'], ['max_entries', '规则条数'], ['max_import_bytes', '导入字节数'], ['url_imports_per_hour', '每小时 URL 导入次数']]
const tierOf = (p: RoutingPolicyItem) => p.tier || (p.user_control?.startsWith('locked') ? 'admin_locked' : 'admin_optional')

export function AdminRouting() {
  const toast = useToast()
  const [version, setVersion] = useState(0)
  const [policies, setPolicies] = useState<RoutingPolicyItem[]>([])
  const [presets, setPresets] = useState<RoutingPreset[]>([])
  const [presetNote, setPresetNote] = useState('')
  const [presetError, setPresetError] = useState('')
  const [settings, setSettings] = useState<RoutingSettings | null>(null)
  const [settingsError, setSettingsError] = useState('')
  const [writing, setWriting] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [drawerOpen, setDrawerOpen] = useState(false)
  const [editing, setEditing] = useState<RoutingPolicyItem | null>(null)
  const [name, setName] = useState('')
  const [action, setAction] = useState('proxy')
  const [userControl, setUserControl] = useState('optional_on')
  const [rawText, setRawText] = useState('')
  const [description, setDescription] = useState('')
  const [enabled, setEnabled] = useState(true)
  const [saving, setSaving] = useState(false)

  const [previewOpen, setPreviewOpen] = useState(false)
  const [previewText, setPreviewText] = useState('')
  const [previewUser, setPreviewUser] = useState('')
  const [previewFormat, setPreviewFormat] = useState('singbox')
  const [previewProfile, setPreviewProfile] = useState('cn-direct')
  const [previewBusy, setPreviewBusy] = useState(false)
  const [entries, setEntries] = useState<{ title: string; text?: string; id?: number; offset?: number; total?: number }>({ title: '' })
  const [deleteTarget, setDeleteTarget] = useState<RoutingPolicyItem | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [importText, setImportText] = useState('')
  const [importFormat, setImportFormat] = useState('')
  const [importSource, setImportSource] = useState<'text' | 'file' | 'url'>('text')
  const [importFile, setImportFile] = useState<File | null>(null)
  const [importURL, setImportURL] = useState('')
  const [importName, setImportName] = useState('')
  const [importAction, setImportAction] = useState('proxy')
  const [importPreview, setImportPreview] = useState<ImportResult | null>(null)
  const [importError, setImportError] = useState('')
  const [importBusy, setImportBusy] = useState(false)

  const load = async () => {
    setLoading(true)
    setError('')
    try {
      const [pRes, prRes, sRes] = await Promise.allSettled([
        apiGet<{ version?: number; items?: RoutingPolicyItem[] }>('/api/admin/routing/policies'),
        apiGet<{ items: RoutingPreset[]; note?: string }>('/api/admin/routing/presets'),
        apiGet<RoutingSettings>('/api/admin/routing/settings'),
      ])
      if (pRes.status === 'fulfilled' && pRes.value) {
        setVersion(pRes.value.version || 0)
        setPolicies(Array.isArray(pRes.value) ? pRes.value : pRes.value.items || [])
      } else if (pRes.status === 'rejected') {
        throw pRes.reason
      }
      if (prRes.status === 'fulfilled' && prRes.value) {
        setPresets(prRes.value.items || [])
        setPresetNote(prRes.value.note || '')
        setPresetError('')
      } else setPresetError('预设加载失败，请重试')
      if (sRes.status === 'fulfilled' && sRes.value?.limits?.user && sRes.value?.limits?.admin) {
        setSettings(sRes.value)
        setSettingsError('')
      } else setSettingsError('权限与限额加载失败，请重试')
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
    setUserControl('optional_on')
    setDescription('')
    setEnabled(true)
    setRawText('')
    setDrawerOpen(true)
  }

  const openEdit = (p: RoutingPolicyItem) => {
    setEditing(p)
    setName(p.name)
    setAction(p.action || 'proxy')
    setUserControl(p.user_control || 'optional_on')
    setDescription(p.description || '')
    setEnabled(p.enabled)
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
        description,
        user_control: userControl,
        enabled,
      }
      if (rawText.trim()) payload.text = rawText
      else if (!editing) { toast.error('请填写至少一条规则'); return }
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

  const mutate = async (action: () => Promise<unknown>, message: string) => {
    setWriting(true)
    try {
      await action()
      toast.success(message)
      await load()
    } catch (e: any) {
      toast.error(e?.message || '操作失败')
      if (e?.status === 409) await load()
    } finally { setWriting(false) }
  }
  const move = (p: RoutingPolicyItem, dir: -1 | 1) => {
    const tier = tierOf(p)
    const ids = policies.filter((item) => tierOf(item) === tier).map((item) => item.id)
    const i = ids.indexOf(p.id)
    const target = i + dir
    if (target < 0 || target >= ids.length) return
    ;[ids[i], ids[target]] = [ids[target], ids[i]]
    void mutate(() => apiPost('/api/admin/routing/policies/reorder', { ids, tier, version }), '排序已保存')
  }

  const runPreview = async () => {
    if (!/^[1-9]\d*$/.test(previewUser) || !Number.isSafeInteger(+previewUser)) { setPreviewText('请填写有效的用户编号'); return }
    setPreviewBusy(true)
    setPreviewText('正在生成预览…')
    try {
      const res = await apiPost<{ snippet: string; note?: string; applies: boolean; truncated: boolean; effective: { name: string; status: string; reason?: string }[] }>('/api/admin/routing/preview', { user_id: +previewUser, format: previewFormat, profile: previewProfile })
      setPreviewText([res.note, res.effective?.map((item) => [item.name, item.status, item.reason].filter(Boolean).join(' · ')).join('\n'), res.snippet || (res.applies ? '没有可预览的规则' : '当前配置不应用分流规则'), res.truncated ? '预览内容已截断' : ''].filter(Boolean).join('\n\n'))
    } catch (e: any) {
      setPreviewText(e?.message || '预览失败')
    } finally { setPreviewBusy(false) }
  }
  const showEntries = async (id: number, title: string, offset = 0) => {
    setEntries({ title, id, offset, text: '正在加载条目…' })
    try {
      const res = await apiGet<{ items: { type: string; value: string }[]; total: number; opaque: boolean }>(
        `/api/admin/routing/rule-sets/${id}/entries?offset=${offset}&limit=50`,
      )
      const text = res.opaque ? '二进制规则无法以文本查看' : res.items?.map((item) => `${item.type}: ${item.value}`).join('\n') || '没有条目'
      setEntries((prev) => prev.id === id && prev.offset === offset ? { title, id, offset, text, total: res.opaque ? 0 : res.total } : prev)
    } catch (e: any) {
      setEntries((prev) => prev.id === id && prev.offset === offset ? { title, id, offset, text: e?.message || '加载条目失败' } : prev)
    }
  }
  const runImport = async () => {
    const confirm = Boolean(importPreview)
    if (!confirm && !(importSource === 'url' ? importURL.trim() : importSource === 'file' ? importFile : importText.trim())) {
      setImportError('请输入规则、选择文件或填写规则集 URL')
      return
    }
    const path = `/api/admin/routing/rule-sets/import${importSource === 'url' ? '-url' : ''}`
    if (confirm && !importName.trim()) { setImportError('请填写规则集名称'); return }
    setImportBusy(true)
    setImportError('')
    try {
      if (importPreview) {
        await apiPost(path, { preview_id: importPreview.preview_id, name: importName.trim(), action: importAction, version })
        setImportOpen(false)
        toast.success('规则集已导入')
        await load()
      } else {
        let res: ImportResult
        if (importSource === 'file' && importFile) {
          const form = new FormData()
          form.append('file', importFile)
          form.append('format', importFormat)
          form.append('dry_run', '1')
          res = await apiUpload<ImportResult>(path, form)
        } else {
          res = await apiPost<ImportResult>(path, { ...(importSource === 'url' ? { url: importURL.trim() } : { text: importText }), format: importFormat, dry_run: true })
        }
        setImportPreview(res)
      }
    } catch (e: any) { setImportError(e?.message || '导入未完成'); if (confirm) { setImportPreview(null); if (e?.status === 409) await load() } }
    finally { setImportBusy(false) }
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
            <Button variant="outline" size="sm" onClick={() => { setPreviewText(''); setPreviewOpen(true) }}>
              <Eye className="h-3.5 w-3.5" /> 订阅预览
            </Button>
            <Button variant="outline" size="sm" onClick={load}>
              <RefreshCw className="h-3.5 w-3.5" /> 刷新
            </Button>
            <Button variant="outline" size="sm" onClick={() => { setImportText(''); setImportName(''); setImportFile(null); setImportURL(''); setImportSource('text'); setImportFormat(''); setImportPreview(null); setImportError(''); setImportOpen(true) }}>导入规则</Button>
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
                {policies.map((p) => {
                  const peers = policies.filter((item) => tierOf(item) === tierOf(p))
                  const idx = peers.findIndex((item) => item.id === p.id)
                  return (
                  <div key={p.id} className="net87-row">
                    <div className="net87-row-main">
                      <b>{p.name}</b>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="outline">{p.action}</Badge>
                        <Badge variant={tierOf(p) === 'admin_locked' ? 'warn' : 'default'}>
                          {controls.find(([key]) => key === p.user_control)?.[1] || p.user_control}
                        </Badge>
                        {typeof p.entry_count === 'number' && (
                          <small>{p.entry_count} 条规则</small>
                        )}
                        {p.source_kind && <small>来源：{p.source_kind}</small>}
                      </div>
                    </div>
                    <div className="net87-actions">
                      <Button variant="ghost" size="icon" disabled={writing || loading || idx === 0} onClick={() => move(p, -1)} aria-label="上移">
                        <ArrowUp className="h-3.5 w-3.5" />
                      </Button>
                      <Button variant="ghost" size="icon" disabled={writing || loading || idx === peers.length - 1} onClick={() => move(p, 1)} aria-label="下移">
                        <ArrowDown className="h-3.5 w-3.5" />
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => p.rule_set_id && showEntries(p.rule_set_id, p.name)} disabled={!p.rule_set_id}>查看条目</Button>
                      <Button variant="outline" size="sm" onClick={() => openEdit(p)}>编辑</Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`删除 ${p.name}`}
                        disabled={writing || loading}
                        onClick={() => setDeleteTarget(p)}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-[var(--status-danger)]" />
                      </Button>
                    </div>
                  </div>
                )})}
              </div>
            )}
          </TabsContent>

          <TabsContent value="presets">
            {presetNote && <p className="mb-3 text-xs text-muted-foreground">{presetNote}</p>}
            {presetError ? <ErrorState message={presetError} onRetry={load} /> : presets.length === 0 ? (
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
                      disabled={writing || loading || pr.enabled}
                      onClick={() => void mutate(() => apiPost(`/api/admin/routing/presets/${encodeURIComponent(pr.key)}/enable`, { version }), '预设规则已启用')}
                    >
                      {pr.enabled ? (pr.preset_update ? '已启用 · 有新版本' : '已启用') : '一键启用'}
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </TabsContent>

          <TabsContent value="limits">
            {settingsError ? <ErrorState message={settingsError} onRetry={load} /> : settings && (
              <div className="max-w-xl space-y-4 py-2 text-xs">
                {([['overlay_enabled', '启用分流规则叠加'], ['user_rules_enabled', '允许用户自定义分流规则'], ['user_import_enabled', '允许用户导入规则'], ['user_url_import_enabled', '允许用户从 URL 导入']] as const).map(([key, label]) => (
                  <div key={key} className="flex items-center justify-between">
                    <span>{label}</span>
                    <Switch aria-label={label} checked={settings[key]} onCheckedChange={(value) => setSettings({ ...settings, [key]: value })} />
                  </div>
                ))}
                {(['user', 'admin'] as const).map((scope) => <fieldset key={scope} className="grid grid-cols-2 gap-2">
                  <legend>{scope === 'user' ? '用户限额' : '管理员限额'}</legend>
                  {quotaFields.filter(([key]) => scope === 'user' || key !== 'url_imports_per_hour').map(([key, label]) => (
                    <label key={key}>{label}
                      <Input type="number" min={0} step={1} value={settings.limits[scope][key] ?? 0}
                        onChange={(e) => setSettings({ ...settings, limits: { ...settings.limits, [scope]: { ...settings.limits[scope], [key]: Number(e.target.value) } } })} />
                    </label>
                  ))}
                </fieldset>)}
                <Button size="sm" disabled={writing || loading} onClick={() => void mutate(
                  () => apiPut('/api/admin/routing/settings', { ...settings, version: settings.version }),
                  '权限与限额已保存',
                )}>保存配置</Button>
              </div>
            )}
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
                  {actions.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </Select>
              </div>
              <div className="net87-field net87-all">
                <Label htmlFor="ap-ctrl">用户控制</Label>
                <Select id="ap-ctrl" value={userControl} onChange={(e) => setUserControl(e.target.value)}>
                  {controls.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </Select>
              </div>
              <div className="net87-field net87-all">
                <Label htmlFor="ap-desc">说明</Label>
                <Input id="ap-desc" maxLength={200} value={description} onChange={(e) => setDescription(e.target.value)} />
                <div className="flex items-center gap-2"><Switch aria-label="启用策略" checked={enabled} onCheckedChange={setEnabled} /> 启用策略</div>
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
          <SheetBody className="space-y-3">
            <label>用户编号<Input type="number" min={1} step={1} value={previewUser} onChange={(e) => setPreviewUser(e.target.value)} /></label>
            <label>客户端格式<Select value={previewFormat} onChange={(e) => setPreviewFormat(e.target.value)}>
              <option value="singbox">sing-box</option><option value="clash">Clash</option><option value="surge">Surge</option>
            </Select></label>
            <label>代理范围<Select value={previewProfile} onChange={(e) => setPreviewProfile(e.target.value)}>
              <option value="cn-direct">中国大陆直连</option><option value="proxy-all">全部代理</option><option value="">客户端默认</option>
            </Select></label>
            <Button disabled={previewBusy} onClick={runPreview}>生成预览</Button>
            {previewText && <pre aria-live="polite" className="net87-pre">{previewText}</pre>}
          </SheetBody>
        </SheetContent>
      </Sheet>
      <Sheet open={Boolean(entries.title)} onOpenChange={(open) => { if (!open) setEntries({ title: '' }) }}>
        <SheetContent size="lg">
          <SheetHeader><SheetTitle>规则条目：{entries.title}</SheetTitle><SheetDescription>从系统规则集读取</SheetDescription></SheetHeader>
          <SheetBody>
            <pre className="net87-pre">{entries.text}</pre>
            {!!entries.total && <div className="mt-3 flex items-center gap-2">
              <span>共 {entries.total} 条</span>
              <Button size="sm" variant="outline" disabled={!entries.offset} onClick={() => entries.id && showEntries(entries.id, entries.title, Math.max(0, (entries.offset || 0) - 50))}>上一页</Button>
              <Button size="sm" variant="outline" disabled={(entries.offset || 0) + 50 >= entries.total} onClick={() => entries.id && showEntries(entries.id, entries.title, (entries.offset || 0) + 50)}>下一页</Button>
            </div>}
          </SheetBody>
        </SheetContent>
      </Sheet>
      <Sheet open={importOpen} onOpenChange={setImportOpen}>
        <SheetContent size="lg">
          <SheetHeader><SheetTitle>导入规则集</SheetTitle><SheetDescription>先由后端解析源内容，再确认保存</SheetDescription></SheetHeader>
          <SheetBody className="space-y-3">
            {importPreview ? <>
              <label>规则集名称<Input value={importName} onChange={(e) => setImportName(e.target.value)} /></label>
              <label>导入动作<Select value={importAction} onChange={(e) => setImportAction(e.target.value)}>
                {actions.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </Select></label>
              <pre className="net87-pre">{JSON.stringify({ 条目统计: importPreview.stats, 样例: importPreview.sample, 问题: importPreview.issues }, null, 2)}</pre>
              {importPreview.rejected && <p role="alert">{importPreview.reject_reason || '规则解析未通过'}</p>}
            </> : <>
              <label>导入来源<Select value={importSource} onChange={(e) => setImportSource(e.target.value as 'text' | 'file' | 'url')}>
                <option value="text">粘贴文本</option><option value="file">本地文件</option><option value="url">远程规则集 URL</option>
              </Select></label>
              <label>输入格式<Select value={importFormat} onChange={(e) => setImportFormat(e.target.value)}><option value="">自动检测</option><option value="plain">每行一条</option></Select></label>
              {importSource === 'text' ? <label>规则内容<Textarea rows={8} value={importText} onChange={(e) => setImportText(e.target.value)} /></label>
                : importSource === 'file' ? <label>规则文件<Input type="file" onChange={(e) => setImportFile(e.target.files?.[0] ?? null)} /></label>
                  : <label>规则集 URL<Input type="url" value={importURL} onChange={(e) => setImportURL(e.target.value)} /></label>}
            </>}
            {importError && <p role="alert">{importError}</p>}
          </SheetBody>
          <SheetFooter>
            {importPreview && <Button variant="outline" disabled={importBusy} onClick={() => setImportPreview(null)}>返回编辑</Button>}
            <Button disabled={importBusy || Boolean(importPreview?.rejected)} onClick={runImport}>{importPreview ? '确认导入' : '解析并预览'}</Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
      <Sheet open={Boolean(deleteTarget)} onOpenChange={(open) => { if (!open) setDeleteTarget(null) }}>
        <SheetContent size="md">
          <SheetHeader><SheetTitle>删除分流策略</SheetTitle><SheetDescription>确认删除「{deleteTarget?.name}」？该操作不可恢复。</SheetDescription></SheetHeader>
          <SheetFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>取消</Button>
            <Button variant="destructive" disabled={writing} onClick={() => {
              if (!deleteTarget) return
              const id = deleteTarget.id
              setDeleteTarget(null)
              void mutate(() => apiDelete(`/api/admin/routing/policies/${id}?version=${version}`), '已删除策略')
            }}>确认删除</Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </div>
  )
}
