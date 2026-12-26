import { RoutingTrace } from '@/components/shared/RoutingTrace'
import { formatEffectiveRule, audienceLabel, type RoutingAudience } from '@/lib/routingPreview'
import { useScopedRowDrag } from '@/components/shared/useScopedRowDrag'
import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Copy, Eye, Lock, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { apiDelete, apiGet, apiPost, apiPut } from '@/api'
import { copyText } from '@/utils/clipboard'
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
import { UserRoutingLibrary } from './UserRoutingLibrary'
import { UserRoutingImport56 } from './UserRoutingImport56'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/EmptyState'

/** 对齐 internal/store/routing_user.go UserRoutingView */
interface UserAdminRule {
  audience?: RoutingAudience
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
  ai: '历史 AI 专用',
}

const ENTRY_LABELS: Record<string, string> = {
  domain: '完整域名', domain_suffix: '域名后缀', domain_keyword: '域名关键词',
  domain_regex: '域名正则', ip: '单个 IP', ip_cidr: 'IP 网段',
  geoip: '目的 IP 地区', geosite: '域名集合', port: '端口', port_range: '端口范围', network: '网络类型',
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

  const [savedRules, setSavedRules] = useState(false)
  const [copyingSubscription, setCopyingSubscription] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [editing, setEditing] = useState<UserOwnRule | null>(null)
  const [name, setName] = useState('')
  const [action, setAction] = useState('proxy')
  const [formEnabled, setFormEnabled] = useState(true)
  const [matchType, setMatchType] = useState('DOMAIN-SUFFIX')
  const [entryValue, setEntryValue] = useState('')
  const [rawText, setRawText] = useState('')
  const [saving, setSaving] = useState(false)
  const [parseResult, setParseResult] = useState<{ text: string; accepted: number; skipped: number; issues: { line?: number; message: string }[]; error?: string } | null>(null)
  const [duplicate, setDuplicate] = useState<{ fingerprint: string; message: string } | null>(null)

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
    setFormEnabled(true)
    setMatchType('DOMAIN-SUFFIX')
    setEntryValue('')
    setRawText('')
    setParseResult(null)
    setDuplicate(null)
    setDrawerOpen(true)
  }

  const openEdit = async (r: UserOwnRule) => {
    if (!editable) return
    const sequence = ++editSequence.current
    setEditing(r)
    setName(r.name)
    setAction(r.action || 'proxy')
    setFormEnabled(r.enabled)
    setRawText('')
    setParseResult(null)
    setDuplicate(null)
    setRawDirty(false)
    setDetailError('')
    setDetailBusy(true)
    setDrawerOpen(true)
    try {
      const detail = await apiGet<UserOwnRule>(`/api/user/routing/rules/${r.id}`)
      if (editSequence.current !== sequence) return
      if (detail?.id !== r.id) throw new Error('没有读到当前规则详情')
      setFormEnabled(detail.enabled)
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
    if (!val || saving || detailBusy || !textEditable) return
    setRawDirty(true)
    const line = `${matchType},${val}`
    setRawText((prev) => (prev.trim() ? `${prev.trim()}\n${line}` : line))
    setEntryValue('')
  }

  const handleSave = async (previewOnly = false, allowDuplicate = false) => {
    if (!editable || saving || detailBusy || detailError) return
    if (!previewOnly && !name.trim()) {
      toast.error('请填写规则名称')
      return
    }
    if ((!editing || (textEditable && rawDirty)) && !rawText.trim()) {
      toast.error('请至少填写一条匹配规则')
      return
    }
    const payload = {
      version,
      name: name.trim(),
      action,
      ...(!editing || (textEditable && rawDirty) ? { text: rawText, format: 'clash' } : {}),
      enabled: formEnabled,
    }
    const fingerprint = JSON.stringify([editing?.id, payload])
    if (allowDuplicate && duplicate?.fingerprint !== fingerprint) {
      setDuplicate(null)
      toast.error('草稿或规则版本已变化，请重新保存确认')
      return
    }
    setDuplicate(null)
    setSaving(true)
    try {
      if (previewOnly || payload.text !== undefined) {
        try {
          const result = await apiPost<{ rejected?: boolean; reject_reason?: string; stats?: { accepted: number; skipped: number }; issues?: { line?: number; message: string }[] }>('/api/user/routing/parse', { text: rawText, format: 'clash' })
          const accepted = result?.stats?.accepted ?? 0
          const error = result?.rejected || accepted < 1 ? result?.reject_reason || '没有识别到有效匹配项' : undefined
          setParseResult({ text: rawText, accepted, skipped: result?.stats?.skipped ?? 0, issues: result?.issues ?? [], error })
          if (previewOnly || error) return
        } catch (e: any) {
          setParseResult({ text: rawText, accepted: 0, skipped: 0, issues: [], error: e?.message || '解析失败，请重试' })
          return
        }
      }
      const body = allowDuplicate ? { ...payload, allow_duplicate: true } : payload
      if (editing) {
        await apiPut(`/api/user/routing/rules/${editing.id}`, body)
        toast.success('规则已更新')
      } else {
        await apiPost('/api/user/routing/rules', body)
        toast.success('规则已创建')
      }
      setSavedRules(true)
      setDrawerOpen(false)
      load()
    } catch (e: any) {
      const message = e?.message || '保存失败'
      if (!allowDuplicate && e?.status === 409 && message.includes('内容相同')) {
        setDuplicate({ fingerprint, message })
      } else {
        toast.error(message)
        if (e?.status === 409) void load()
      }
    } finally {
      setSaving(false)
    }
  }

  const copySmartSubscription = async () => {
    if (copyingSubscription) return
    setCopyingSubscription(true)
    try {
      const sub = await apiGet<{ url?: string; profiles?: { cn_direct?: { url?: string } } }>('/api/user/subscription')
      const address = sub?.profiles?.cn_direct?.url || sub?.url
      if (!address) { toast.warning('暂无订阅链接'); return }
      const url = new URL(address, window.location.origin)
      if (!sub.profiles?.cn_direct?.url) url.searchParams.set('profile', 'cn-direct')
      if (await copyText(url.toString())) toast.success('已复制智能分流订阅')
      else toast.error('复制失败，请到订阅管理复制')
    } catch (e: any) {
      toast.error(e?.message || '复制失败，请重试')
    } finally {
      setCopyingSubscription(false)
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

  const ruleOrderLock = useRef(false)
  const reorderRule = async (from: (typeof myRules)[number]['id'], to: (typeof myRules)[number]['id']) => {
    if (!editable || loading || saving || ruleOrderLock.current || from === to) return
    const next = [...myRules]
    const at = next.findIndex(row => row.id === from), target = next.findIndex(row => row.id === to)
    if (at < 0 || target < 0) return
    const [moved] = next.splice(at, 1)
    next.splice(target, 0, moved)
    ruleOrderLock.current = true
    setSaving(true)
    try {
      await apiPost('/api/user/routing/rules/reorder', { ids: next.map(r => r.id), version })
      setMyRules(next)
      await load()
    } catch (e: any) {
      toast.error(e?.message || '排序失败')
      await load()
    } finally { ruleOrderLock.current = false; setSaving(false) }
  }
  const drag = useScopedRowDrag<(typeof myRules)[number]['id']>((from,to) => void reorderRule(from,to))
  const moveRule = (idx: number, dir: -1 | 1) => {
    const row = myRules[idx], target = myRules[idx + dir]
    if (row && target) void reorderRule(row.id, target.id)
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

  const showEntries = async (rule:{name:string;action:string;rule_set_id?:number}) => {
    if (!rule.rule_set_id) return
    const seq=++sampleSeq.current
    setRuleSample({name:rule.name,body:'正在加载匹配项…'})
    try {
      const res = await apiGet<{items?:{type:string;value:string;action?:string;before_block?:boolean}[];total:number;opaque?:boolean}>(`/api/user/routing/rule-sets/${rule.rule_set_id}/entries?offset=0&limit=20`)
      const entries = (res?.items ?? []).map((entry, index) => {
        const action = entry.action && entry.action !== 'inherit' ? entry.action : rule.action
        return `${index + 1}. ${ENTRY_LABELS[entry.type] || entry.type} · ${entry.value} → ${ACTION_LABELS[action] || action}${entry.before_block ? ' · 模板拦截前放行' : ''}`
      }).join('\n')
      if(seq===sampleSeq.current)setRuleSample({name:rule.name,body:res?.opaque?'此规则集为客户端原生格式，不提供条目预览。':`共 ${res?.total??0} 项，展示前 20 项\n`+entries})
    } catch(e:any){if(seq===sampleSeq.current)setRuleSample({name:rule.name,body:e?.message||'无法读取规则条目'})}
  }

  const loadEffective = async (profile = previewProfile) => {
    setPreviewProfile(profile)
    setPreviewOpen(true)
    setEffectiveText('加载中…')
    try {
      const res = await apiGet<any>(`/api/user/routing/effective?profile=${profile}`)
      if (Array.isArray(res?.items)) {
        const lines = res.items.map(formatEffectiveRule)
        setEffectiveText([res.note, ...lines].filter(Boolean).join('\n') || '当前配置不应用分流规则')
      } else {
        setEffectiveText(typeof res === 'string' ? res : JSON.stringify(res, null, 2))
      }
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
          <p className="text-xs text-muted-foreground">先筛选适用范围，再按强制系统规则、个人规则、可关闭系统规则的顺序匹配。同一层内按列表顺序匹配。</p>
        </div>
        <div className="net87-actions">
          <RoutingTrace />
          <Button variant="outline" size="sm" onClick={() => void loadEffective()}>
            <Eye className="h-3.5 w-3.5" /> 生效预览
          </Button>
          <Button variant="outline" size="sm" onClick={load}>
            <RefreshCw className="h-3.5 w-3.5" /> 刷新
          </Button>
          <UserRoutingLibrary rules={myRules} editable={editable} version={version} onSaved={load} />
          <UserRoutingImport56 version={version} allowText={editable && policy?.permissions?.user_import===true} allowURL={editable && policy?.permissions?.user_url_import===true} onSaved={load} />
          <Button size="sm" onClick={openCreate} disabled={!editable || saving}>
            <Plus className="h-3.5 w-3.5" /> 新建自定义规则
          </Button>
        </div>
      </div>

      {savedRules && <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-3 text-xs">
        <span role="status">规则已保存，更新客户端订阅后生效。</span>
        <Button type="button" variant="outline" size="sm" disabled={copyingSubscription} onClick={() => void copySmartSubscription()}>
          <Copy aria-hidden="true" className="size-4" /> {copyingSubscription ? '复制中…' : '复制智能分流订阅'}
        </Button>
      </div>}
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
              <div key={r.id} className="net87-row" {...drag.target(r.id, "own", !editable || saving || loading)}>
                <div className="net87-row-main">
                  <div className="flex items-center gap-1">{drag.grip(r.id, "own", !editable || saving || loading || myRules.length < 2)}<b>{r.name}</b></div>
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
                    <Badge variant="outline">默认：{ACTION_LABELS[p.action] || p.action}</Badge>
                  </div>
                  <small className="break-all">适用范围 · {audienceLabel(p.audience)}</small>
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
                    <Badge variant="default">默认：{ACTION_LABELS[p.action] || p.action}</Badge>
                  </div>
                  <small className="break-all">适用范围 · {audienceLabel(p.audience)}</small>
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
                <Input disabled={saving} aria-label="规则名称" value={name} onChange={(e) => setName(e.target.value)} placeholder="例如：常用开发站点" />
              </div>
              <div className="net87-field">
                <Label>执行动作</Label>
                <Select disabled={saving} aria-label="执行动作" value={action} onChange={(e) => setAction(e.target.value)}>
                  <option value="proxy">走代理</option>
                  <option value="direct">直连</option>
                  <option value="block">屏蔽</option>
                  {editing?.action==='ai' && <option value="ai" disabled>历史 AI 专用</option>}
                </Select>
              </div>
            </div>
            <label className="flex items-center gap-2">
              <Switch aria-label="启用此规则" checked={formEnabled} disabled={saving || detailBusy} onCheckedChange={setFormEnabled} />
              启用此规则
            </label>
            {detailBusy && <p role="status">正在读取规则详情…</p>}
            {detailError && <p role="alert">{detailError}</p>}
            {!detailBusy && !detailError && !textEditable && <p className="text-sm">此来源只支持编辑名称与动作，保存不会替换原内容。</p>}
            {textEditable && !detailBusy && !detailError && <><div className="space-y-1.5">
              <Label>快速添加匹配条目</Label>
              <div className="grid min-w-0 gap-2 sm:grid-cols-[minmax(9rem,11rem)_minmax(0,1fr)_auto]">
                <div className="min-w-0">
                  <Select disabled={saving} value={matchType} onChange={(e) => setMatchType(e.target.value)}>
                    {MATCH_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>{t.label}</option>
                    ))}
                  </Select>
                </div>
                <Input
                  className="min-w-0"
                  disabled={saving} value={entryValue}
                  onChange={(e) => setEntryValue(e.target.value)}
                  placeholder="example.com"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      appendTypedEntry()
                    }
                  }}
                />
                <Button variant="outline" disabled={saving} onClick={appendTypedEntry}>添加</Button>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>规则条目（每行一条）</Label>
              <Textarea disabled={saving} rows={8} className="font-mono text-xs" value={rawText} onChange={(e) => { setRawDirty(true); setRawText(e.target.value) }} aria-label="规则条目" />
              <Button type="button" variant="outline" disabled={saving || !rawText.trim()} onClick={() => void handleSave(true)}>解析规则</Button>
              {parseResult?.text === rawText && <div role="status" className="text-xs">
                {parseResult.error && <p className="text-destructive">{parseResult.error}</p>}
                <p>识别 {parseResult.accepted} 条 · 跳过 {parseResult.skipped} 行</p>
                {parseResult.issues.length > 0 && <ul className="list-disc pl-4">{parseResult.issues.map((issue, i) => <li key={i}>{issue.line ? `第 ${issue.line} 行：` : ''}{issue.message}</li>)}</ul>}
              </div>}
            </div></>}
            {duplicate && <section role="alert" className="space-y-2 text-sm">
              <p>{duplicate.message}</p>
              <Button type="button" variant="outline" onClick={() => setDuplicate(null)}>暂不保存</Button>
              <Button type="button" disabled={saving} onClick={() => void handleSave(false, true)}>仍要保存相同规则</Button>
            </section>}
          </SheetBody>
          <SheetFooter>
            <Button variant="outline" disabled={saving} onClick={() => setDrawerOpen(false)}>取消</Button>
            <Button onClick={() => void handleSave()} disabled={!!duplicate || saving || detailBusy || !!detailError || !editable}>{saving ? '保存中…' : '保存规则'}</Button>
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
