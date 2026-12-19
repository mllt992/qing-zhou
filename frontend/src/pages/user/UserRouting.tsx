import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Eye, Lock, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { apiDelete, apiGet, apiPost, apiPut } from '@/api'
import { useToast } from '@/contexts/ToastContext'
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
import { UserRoutingImport56 } from './UserRoutingImport56'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/EmptyState'

/** 对齐 internal/store/routing_user.go UserRoutingView */
interface UserAdminRule {
  policy_id?: number
  id?: number
  name: string
  description?: string
  action: string
  tier?: string
  control?: 'optional'|'locked'
  rule_set_id?: number
  enabled?: boolean
  effective?: boolean
}

interface UserOwnRule {
  id: number
  name: string
  description?: string
  action: string
  text?: string
  opaque?: boolean
  source_kind?: string
  rule_set_id?: number
  entry_count?: number
  enabled: boolean
}

interface UserRoutingView {
  version: number
  enabled: boolean
  admin_rules?: UserAdminRule[]
  my_rules?: UserOwnRule[]
  permissions?: {
    user_rules?: boolean
    user_import?: boolean
    user_url_import?: boolean
  }
  has_ai_nodes?: boolean
  limits?: {
    max_rule_sets?: number
    max_entries?: number
  }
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
  block: '屏蔽',
  ai: 'AI 专用',
}

export function UserRouting() {
  const toast = useToast()
  const [version, setVersion] = useState(0)
  const [myRules, setMyRules] = useState<UserOwnRule[]>([])
  const [adminRules, setAdminRules] = useState<UserAdminRule[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [policy, setPolicy] = useState<UserRoutingView | null>(null)
  const editable = policy?.permissions?.user_rules === true
  const [deleteRule, setDeleteRule] = useState<UserOwnRule | null>(null)
  const editSequence = useRef(0)
  const [detailBusy, setDetailBusy] = useState(false)
  const [detailError, setDetailError] = useState('')
  const [rawDirty, setRawDirty] = useState(false)
  const [textEditable, setTextEditable] = useState(true)
  const [previewProfile, setPreviewProfile] = useState('cn-direct')

  const [drawerOpen, setDrawerOpen] = useState(false)
  const [editing, setEditing] = useState<UserOwnRule | null>(null)
  const [name, setName] = useState('')
  const [action, setAction] = useState('proxy')
  const [matchType, setMatchType] = useState('DOMAIN-SUFFIX')
  const [entryValue, setEntryValue] = useState('')
  const [rawText, setRawText] = useState('')
  const [saving, setSaving] = useState(false)

  const [ruleSample,setRuleSample]=useState<{name:string;body:string} | null>(null)
  const sampleSeq=useRef(0)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [effectiveText, setEffectiveText] = useState('')

  const load = async () => {
    setLoading(true)
    setError('')
    try {
      const data = await apiGet<UserRoutingView>('/api/user/routing')
      setVersion(data?.version || 0)
      setPolicy(data ?? null)
      setMyRules(Array.isArray(data?.my_rules) ? data.my_rules : [])
      setAdminRules(Array.isArray(data?.admin_rules) ? data.admin_rules : [])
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
    if (!editable) return
    editSequence.current++
    setDetailBusy(false)
    setDetailError('')
    setRawDirty(false)
    setTextEditable(true)
    setEditing(null)
    setName('')
    setAction('proxy')
    setMatchType('DOMAIN-SUFFIX')
    setEntryValue('')
    setRawText('')
    setDrawerOpen(true)
  }

  const openEdit = async (r: UserOwnRule) => {
    if (!editable) return
    const sequence = ++editSequence.current
    setEditing(r)
    setName(r.name)
    setAction(r.action || 'proxy')
    setRawText('')
    setRawDirty(false)
    setDetailError('')
    setDetailBusy(true)
    setDrawerOpen(true)
    try {
      const detail = await apiGet<UserOwnRule>(`/api/user/routing/rules/${r.id}`)
      if (editSequence.current !== sequence) return
      if (detail?.id !== r.id) throw new Error('没有读到当前规则详情')
      setRawText(detail.text ?? '')
      setTextEditable(!detail.opaque && detail.source_kind !== 'url' && typeof detail.text === 'string')
    } catch (e: any) {
      if (editSequence.current === sequence) setDetailError(e?.message || '规则详情读取失败')
    } finally {
      if (editSequence.current === sequence) setDetailBusy(false)
    }
  }

  const appendTypedEntry = () => {
    const val = entryValue.trim()
    if (!val || detailBusy || !textEditable) return
    setRawDirty(true)
    const line = `${matchType},${val}`
    setRawText((prev) => (prev.trim() ? `${prev.trim()}\n${line}` : line))
    setEntryValue('')
  }

  const handleSave = async () => {
    if (!editable || saving || detailBusy || detailError || (action === 'ai' && policy?.has_ai_nodes !== true && !editing)) return
    if (!name.trim()) {
      toast.error('请填写规则名称')
      return
    }
    setSaving(true)
    try {
      const payload = {
        version,
        name: name.trim(),
        action,
        ...(!editing || (textEditable && rawDirty) ? { text: rawText, format: 'clash' } : {}),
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

  const confirmDelete = async () => {
    if (!editable || saving || !deleteRule) return
    setSaving(true)
    try {
      await apiDelete(`/api/user/routing/rules/${deleteRule.id}?version=${version}`)
      toast.success('已删除规则')
      setDeleteRule(null)
      await load()
    } catch (e: any) {
      toast.error(e?.message || '删除失败')
      if (e?.status === 409) { setDeleteRule(null); await load() }
    } finally { setSaving(false) }
  }

  const toggleOwn = async (rule:UserOwnRule, enabled:boolean) => {
    if (!editable || saving) return
    setSaving(true)
    try {
      await apiPut(`/api/user/routing/rules/${rule.id}`, { version, enabled })
      await load()
    } catch(e:any) {
      toast.error(e?.message || '更新失败')
      if(e?.status===409) await load()
    } finally { setSaving(false) }
  }

  const moveRule = async (idx: number, dir: -1 | 1) => {
    if (!editable || saving) return
    const target = idx + dir
    if (target < 0 || target >= myRules.length) return
    const next = [...myRules]
    ;[next[idx], next[target]] = [next[target], next[idx]]
    setMyRules(next)
    try {
      await apiPost('/api/user/routing/rules/reorder', { ids: next.map((r) => r.id), version })
      load()
    } catch (e: any) {
      toast.error(e?.message || '排序失败')
      load()
    }
  }

  const toggleAdminRule = async (pol: UserAdminRule, enabled: boolean) => {
    const pid = pol.policy_id ?? pol.id
    if (!pid || pol.control !== 'optional' || saving) return
    setSaving(true)
    try {
      await apiPut(`/api/user/routing/policies/${pid}/pref`, { enabled, version })
      toast.success(enabled ? '已启用系统规则' : '已关闭系统规则')
      load()
    } catch (e: any) {
      toast.error(e?.message || '更新偏好失败')
      if(e?.status===409) await load()
    } finally { setSaving(false) }
  }

  const showEntries = async (rule:{name:string;rule_set_id?:number}) => {
    if (!rule.rule_set_id) return
    const seq=++sampleSeq.current
    setRuleSample({name:rule.name,body:'正在加载匹配项…'})
    try {
      const res = await apiGet<{items?:unknown[];total:number;opaque?:boolean}>(`/api/user/routing/rule-sets/${rule.rule_set_id}/entries?offset=0&limit=20`)
      if(seq===sampleSeq.current)setRuleSample({name:rule.name,body:res?.opaque?'此规则集为客户端原生格式，不提供条目预览。':`共 ${res?.total??0} 项，展示前 20 项\n`+JSON.stringify(res?.items??[],null,2)})
    } catch(e:any){if(seq===sampleSeq.current)setRuleSample({name:rule.name,body:e?.message||'无法读取规则条目'})}
  }

  const loadEffective = async (profile = previewProfile) => {
    setPreviewProfile(profile)
    setPreviewOpen(true)
    setEffectiveText('加载中…')
    try {
      const res = await apiGet<any>(`/api/user/routing/effective?profile=${profile}`)
      setEffectiveText(typeof res === 'string' ? res : JSON.stringify(res, null, 2))
    } catch (e: any) {
      setEffectiveText(e?.message || '加载预览失败')
    }
  }

  if (loading && myRules.length === 0 && adminRules.length === 0) {
    return <LoadingState text="加载分流规则…" />
  }
  if (error) return <ErrorState message={error} onRetry={load} />

  const optionalAdmin = adminRules.filter((p) => p.control === 'optional')
  const lockedAdmin = adminRules.filter((p) => p.control !== 'optional')

  return (
    <div className="net87">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">分流规则</h1>
          <p className="text-xs text-muted-foreground">合并管理自定义规则、可关闭系统规则与强制系统规则</p>
        </div>
        <div className="net87-actions">
          <Button variant="outline" size="sm" onClick={() => void loadEffective()}>
            <Eye className="h-3.5 w-3.5" /> 生效预览
          </Button>
          <Button variant="outline" size="sm" onClick={load}>
            <RefreshCw className="h-3.5 w-3.5" /> 刷新
          </Button>
          <UserRoutingImport56 version={version} allowText={editable && policy?.permissions?.user_import===true} allowURL={editable && policy?.permissions?.user_url_import===true} onSaved={load} />
          <Button size="sm" onClick={openCreate} disabled={!editable || saving}>
            <Plus className="h-3.5 w-3.5" /> 新建自定义规则
          </Button>
        </div>
      </div>

      {policy?.enabled === false && <p role="status" className="net87-pane text-sm">站点未启用分流叠加，规则不会加入订阅。</p>}
      {!editable && <p role="status" className="text-sm text-muted-foreground">管理员暂未开启自定义规则编辑。</p>}
      <section className="net87-pane">
        <header>
          <div>
            <h2>自定义分流规则 ({myRules.length})</h2>
            <p>按从上到下顺序优先匹配</p>
          </div>
        </header>
        {myRules.length === 0 ? (
          <EmptyState title="暂无自定义规则" description="添加域名或 IP 规则以自定义直连、代理或屏蔽策略。" />
        ) : (
          <div className="net87-rows">
            {myRules.map((r, idx) => (
              <div key={r.id} className="net87-row">
                <div className="net87-row-main">
                  <b>{r.name}</b>
                  <div className="flex items-center gap-2">
                    <Badge variant="outline">{ACTION_LABELS[r.action] || r.action}</Badge>
                    <small>{r.entry_count ?? 0} 条匹配项</small>
                  </div>
                </div>
                <div className="net87-actions">
                  <Button variant="ghost" size="icon" disabled={!editable || saving || idx === 0} onClick={() => moveRule(idx, -1)} aria-label="上移">
                    <ArrowUp className="h-3.5 w-3.5" />
                  </Button>
                  <Button variant="ghost" size="icon" disabled={!editable || saving || idx === myRules.length - 1} onClick={() => moveRule(idx, 1)} aria-label="下移">
                    <ArrowDown className="h-3.5 w-3.5" />
                  </Button>
                  {r.rule_set_id && <Button variant="ghost" size="sm" onClick={()=>showEntries(r)}>查看条目</Button>}
                  <Button variant="outline" size="sm" disabled={!editable || saving} onClick={() => openEdit(r)}>编辑</Button>
                  <Switch aria-label={`启用 ${r.name}`} checked={r.enabled} disabled={!editable || saving} onCheckedChange={enabled=>toggleOwn(r,enabled)} />
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`删除 ${r.name}`}
                    disabled={!editable || saving}
                    onClick={() => setDeleteRule(r)}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-[var(--status-danger)]" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {optionalAdmin.length > 0 && (
        <section className="net87-pane">
          <header>
            <div>
              <h2>可关闭系统规则</h2>
              <p>由站点维护，可按个人需要开启或关闭</p>
            </div>
          </header>
          <div className="net87-rows">
            {optionalAdmin.map((p) => (
              <div key={p.policy_id ?? p.id} className="net87-row !grid grid-cols-[minmax(0,1fr)_auto] !items-center">
                <div className="net87-row-main">
                  <div className="flex items-center gap-2">
                    <b>{p.name}</b>
                    <Badge variant="outline">{ACTION_LABELS[p.action] || p.action}</Badge>
                  </div>
                  {p.description && <small>{p.description}</small>}
                </div>
                <div className="net87-actions !flex-nowrap justify-end">
                  {p.rule_set_id && <Button variant="ghost" size="sm" onClick={()=>showEntries(p)}>查看条目</Button>}
                  <Switch
                    checked={p.enabled === true}
                    aria-label={`启用系统规则 ${p.name}`} disabled={saving}
                    onCheckedChange={(v) => toggleAdminRule(p, v)}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {lockedAdmin.length > 0 && (
        <section className="net87-pane">
          <header>
            <div>
              <h2 className="flex items-center gap-1.5">
                <Lock size={14} /> 不可关闭系统规则
              </h2>
              <p>由管理员统一配置，个人不可改变状态</p>
            </div>
          </header>
          <div className="net87-rows">
            {lockedAdmin.map((p) => (
              <div key={p.policy_id ?? p.id} className="net87-row !grid grid-cols-[minmax(0,1fr)_auto] !items-center">
                <div className="net87-row-main">
                  <div className="flex items-center gap-2">
                    <b>{p.name}</b>
                    <Badge variant="default">{ACTION_LABELS[p.action] || p.action}</Badge>
                  </div>
                  {p.description && <small>{p.description}</small>}
                </div>
                <div className="net87-actions !flex-nowrap justify-end">
                  {p.rule_set_id && <Button variant="ghost" size="sm" onClick={()=>showEntries(p)}>查看条目</Button>}
                  <Badge variant="outline">{p.enabled ? '启用（系统锁定）' : '停用（系统锁定）'}</Badge>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <ConfirmDialog open={!!deleteRule} onOpenChange={open=>{if(!open&&!saving)setDeleteRule(null)}} title="删除自定义规则？" description={deleteRule?.name || ''} onConfirm={confirmDelete} loading={saving} />
      <Sheet open={drawerOpen} onOpenChange={open=>{ if(!open&&!saving) { editSequence.current++; setDrawerOpen(false) } }}>
        <SheetContent size="md">
          <SheetHeader>
            <SheetTitle>{editing ? `编辑规则：${editing.name}` : '新建自定义分流规则'}</SheetTitle>
            <SheetDescription>选择匹配类型添加条目，或每行输入一条规则</SheetDescription>
          </SheetHeader>
          <SheetBody className="space-y-4">
            <div className="net87-fields">
              <div className="net87-field">
                <Label>规则名称</Label>
                <Input aria-label="规则名称" value={name} onChange={(e) => setName(e.target.value)} placeholder="例如：常用开发站点" />
              </div>
              <div className="net87-field">
                <Label>执行动作</Label>
                <Select aria-label="执行动作" value={action} onChange={(e) => setAction(e.target.value)}>
                  <option value="proxy">走代理</option>
                  <option value="direct">直连</option>
                  <option value="block">屏蔽</option>
                  <option value="ai" disabled={!policy?.has_ai_nodes && editing?.action!=='ai'}>AI 专用</option>
                </Select>
              </div>
            </div>
            {detailBusy && <p role="status">正在读取规则详情…</p>}
            {detailError && <p role="alert">{detailError}</p>}
            {!detailBusy && !detailError && !textEditable && <p className="text-sm">此来源只支持编辑名称与动作，保存不会替换原内容。</p>}
            {textEditable && !detailBusy && !detailError && <><div className="space-y-1.5">
              <Label>快速添加匹配条目</Label>
              <div className="flex flex-wrap gap-2">
                <div className="w-48">
                  <Select value={matchType} onChange={(e) => setMatchType(e.target.value)}>
                    {MATCH_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>{t.label}</option>
                    ))}
                  </Select>
                </div>
                <Input
                  className="min-w-[140px] flex-1"
                  value={entryValue}
                  onChange={(e) => setEntryValue(e.target.value)}
                  placeholder="example.com"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      appendTypedEntry()
                    }
                  }}
                />
                <Button variant="outline" onClick={appendTypedEntry}>添加</Button>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>规则条目（每行一条）</Label>
              <Textarea rows={8} className="font-mono text-xs" value={rawText} onChange={(e) => { setRawDirty(true); setRawText(e.target.value) }} aria-label="规则条目" />
            </div></>}
          </SheetBody>
          <SheetFooter>
            <Button variant="outline" onClick={() => setDrawerOpen(false)}>取消</Button>
            <Button onClick={handleSave} disabled={saving || detailBusy || !!detailError || !editable}>{saving ? '保存中…' : '保存规则'}</Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <Sheet open={!!ruleSample} onOpenChange={open=>{if(!open){sampleSeq.current++;setRuleSample(null)}}}>
        <SheetContent size="md"><SheetHeader><SheetTitle>{ruleSample?.name} · 匹配项</SheetTitle><SheetDescription>仅预览当前有权限的规则集</SheetDescription></SheetHeader><SheetBody><pre className="net87-pre">{ruleSample?.body}</pre></SheetBody></SheetContent>
      </Sheet>

      <Sheet open={previewOpen} onOpenChange={setPreviewOpen}>
        <SheetContent size="lg">
          <SheetHeader>
            <SheetTitle>生效分流规则预览</SheetTitle>
            <SheetDescription>合并后的最终生效顺序</SheetDescription>
          </SheetHeader>
          <SheetBody>
            <Select aria-label="订阅预览模式" value={previewProfile} onChange={e=>void loadEffective(e.target.value)}><option value="cn-direct">国内直连</option><option value="proxy-all">全部代理</option></Select>
            <pre className="net87-pre">{effectiveText}</pre>
          </SheetBody>
        </SheetContent>
      </Sheet>
    </div>
  )
}
