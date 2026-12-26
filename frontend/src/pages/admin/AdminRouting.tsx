import { RoutingTrace } from '@/components/shared/RoutingTrace'
import { audienceLabel, formatEffectiveRule, type EffectiveRule, type RoutingAudience } from '@/lib/routingPreview'
import { useScopedRowDrag } from '@/components/shared/useScopedRowDrag'
import { AdminRoutingLibraryReview } from './AdminRoutingLibraryReview'
import { useEffect, useRef, useState } from 'react'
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
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/EmptyState'

interface RoutingPolicyItem {
  audience?: RoutingAudience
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
  creator_name?: string
}

type RuleEntry = { type: string; value: string; action?: string; before_block?: boolean }
const ruleTypes = [
  ['domain', '完整域名', 'example.com'],
  ['domain_suffix', '域名后缀', 'example.com'],
  ['domain_keyword', '域名关键词', 'example'],
  ['ip', '单个 IP', '192.0.2.10'],
  ['ip_cidr', 'IP 网段', '192.0.2.0/24'],
  ['geoip', '目的 IP 所在国家或地区', 'CN'],
] as const
const entryActions = [['inherit', '跟随策略默认'], ['direct', '直连'], ['proxy', '代理'], ['block', '拒绝']]
const newRuleEntry = (): RuleEntry => ({ type: 'domain', value: '', action: 'inherit' })
const geoRegions = [['cn','中国大陆'],['us','美国'],['jp','日本'],['sg','新加坡'],['de','德国'],['gb','英国'],['tw','中国台湾']]
const editableEntry = (row: RuleEntry) => ruleTypes.some(([key]) => key === row.type)
  && entryActions.some(([key]) => key === (row.action || 'inherit'))
  && (row.type !== 'geoip' || geoRegions.some(([code]) => code === row.value.toLowerCase()))
const entryPayload = (rows: RuleEntry[]) => rows.map(row => ({ type: row.type, value: row.value.trim(), action: row.action || 'inherit', ...(row.before_block ? {before_block:true} : {}) }))
interface RoutingLibraryItem { id:number; name:string; description?:string; source_kind:string; source_format?:string; preset_key?:string; ref_count:number; entry_count:number; opaque?:boolean; fetch_error?:string; text?:string; entries?:RuleEntry[] }
const librarySource:Record<string,string>={manual:'手工维护',text:'文本导入',file:'文件导入',url:'链接导入',preset:'内置预设'}
const routingSourceLabel = (kind: string) => Object.prototype.hasOwnProperty.call(librarySource, kind) ? librarySource[kind] : '其他来源'
function readableRefreshError(error:string) {
  if(error.includes('超时'))return '上次刷新下载超时'
  if(error.includes('内部网络')||error.includes('内网地址'))return '上次刷新被地址安全检查拦截'
  const status=error.match(/HTTP ([1-5][0-9]{2})/)?.[1]
  return status?`上次刷新失败（HTTP ${status}）`:'上次刷新失败'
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
const actions = [['proxy', '走代理'], ['direct', '直连'], ['block', '屏蔽']]
const controls = [['optional_on', '用户可关闭（默认开启）'], ['optional_off', '用户可开启（默认关闭）'], ['locked_on', '强制开启'], ['locked_off', '强制关闭']]
const quotaFields: [keyof RoutingQuota, string][] = [['max_rule_sets', '规则集数量'], ['max_entries', '规则条数'], ['max_import_bytes', '导入字节数'], ['url_imports_per_hour', '每小时 URL 导入次数']]
const tierOf = (p: RoutingPolicyItem) => p.tier || (p.user_control?.startsWith('locked') ? 'admin_locked' : 'admin_optional')

const audienceKey = (target?: RoutingAudience) => target?.kind && target.kind !== 'all' ? `${target.kind}:${target.id}` : 'all'
function audienceFields(target?: RoutingAudience, previous?: RoutingAudience) {
  if (audienceKey(target) === audienceKey(previous)) return {}
  return { audience: { kind: target?.kind ?? 'all', id: target?.id ?? 0 } }
}

function AudienceSelect({ options, value, onChange }: {
  options: RoutingAudience[]
  value?: RoutingAudience
  onChange: (value?: RoutingAudience) => void
}) {
  const key = audienceKey(value)
  const missing = key !== 'all' && !options.some(option => audienceKey(option) === key)
  return <label className="grid min-w-0 gap-1.5 text-sm">适用范围
    <Select className="min-w-0 max-w-full" value={key} onChange={e => onChange(options.find(option => audienceKey(option) === e.target.value))}>
      <option value="all">全体用户</option>
      {missing && <option value={key} disabled>{audienceLabel(value)}</option>}
      {options.map(option => <option key={audienceKey(option)} value={audienceKey(option)}>{audienceLabel(option)}</option>)}
    </Select>
  </label>
}

export function AdminRouting() {
  const toast = useToast()
  const [version, setVersion] = useState(0)
  const [audienceOptions, setAudienceOptions] = useState<RoutingAudience[]>([])
  const [audience, setAudience] = useState<RoutingAudience>()
  const [presetAudience, setPresetAudience] = useState<RoutingAudience>()
  const [importAudience, setImportAudience] = useState<RoutingAudience>()
  const [policies, setPolicies] = useState<RoutingPolicyItem[]>([])
  const [adoption, setAdoption] = useState<Record<string, number>>({})
  const [presets, setPresets] = useState<RoutingPreset[]>([])
  const [presetNote, setPresetNote] = useState('')
  const [presetError, setPresetError] = useState('')
  const [settings, setSettings] = useState<RoutingSettings | null>(null)
  const [settingsError, setSettingsError] = useState('')
  const [writing, setWriting] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [library,setLibrary] = useState<RoutingLibraryItem[]>([])
  const [libraryError,setLibraryError] = useState('')
  const [refreshTarget,setRefreshTarget] = useState<RoutingLibraryItem|null>(null)
  const [refreshBusy,setRefreshBusy] = useState(false)
  const refreshLock=useRef(false)
  const editEpoch=useRef(0)
  const editLock=useRef(false)
  const [detail,setDetail]=useState<RoutingLibraryItem|null>(null)
  const [detailStatus,setDetailStatus]=useState<'loading'|'ready'|'failed'>('ready')
  const canEditLibraryMetadata=!!detail&&!detail.preset_key&&detail.ref_count===1
  const canEditContent=canEditLibraryMetadata&&!detail?.opaque&&(detail?.entries?.length ? detail.entries.every(editableEntry) : typeof detail?.text==='string')&&['manual','text','file'].includes(detail?.source_kind||'')


  const [drawerOpen, setDrawerOpen] = useState(false)
  const [editing, setEditing] = useState<RoutingPolicyItem | null>(null)
  const [name, setName] = useState('')
  const [action, setAction] = useState('proxy')
  const [userControl, setUserControl] = useState('optional_on')
  const [rawText, setRawText] = useState('')
  const [entryMode, setEntryMode] = useState<'structured'|'text'>('structured')
  type ParseResult = { rejected?: boolean; reject_reason?: string; stats?: { accepted: number; skipped: number }; issues?: { line?: number; message: string }[] }
  const [parsePreview,setParsePreview]=useState<{epoch:number;text:string; result?:ParseResult; error?:string; pending?:boolean}>()
  const shownParse=parsePreview?.epoch===editEpoch.current&&parsePreview.text===rawText ? parsePreview : undefined
  const previewTextRules=async()=>{
    const ctx={epoch:editEpoch.current,text:rawText}
    if(!ctx.text.trim()||shownParse?.pending)return
    const pending={...ctx,pending:true}
    setParsePreview(pending)
    const finish=(value:{result?:ParseResult;error?:string})=>setParsePreview(prev=>prev===pending?{...ctx,...value}:prev)
    try{const result=await apiPost<ParseResult>('/api/admin/routing/parse',{text:ctx.text});finish(result?{result}:{error:'没有收到解析结果'})}
    catch(e:unknown){finish({error:e instanceof Error?e.message:'解析失败'})}
  }

  const [entryRows, setEntryRows] = useState<RuleEntry[]>([newRuleEntry()])
  const updateEntry = (index: number, patch: Partial<RuleEntry>) => setEntryRows(rows => rows.map((row, i) => i === index ? { ...row, ...patch } : row))
  const moveEntry = (index: number, delta: number) => setEntryRows(rows => {
    const target = index + delta
    if (target < 0 || target >= rows.length) return rows
    const next = [...rows]
    ;[next[index], next[target]] = [next[target], next[index]]
    return next
  })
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
      const [pRes, prRes, sRes, libRes] = await Promise.allSettled([
        apiGet<{ version?: number; items?: RoutingPolicyItem[]; audience_options?: RoutingAudience[]; effective_enabled_counts?: Record<string, number> }>('/api/admin/routing/policies'),
        apiGet<{ items: RoutingPreset[]; note?: string }>('/api/admin/routing/presets'),
        apiGet<RoutingSettings>('/api/admin/routing/settings'),
        apiGet<{items:RoutingLibraryItem[]}>('/api/admin/routing/rule-sets'),
      ])
      if(libRes.status==='fulfilled'&&Array.isArray(libRes.value?.items)) {setLibrary(libRes.value.items);setLibraryError('')}
      else setLibraryError('规则集库加载失败，请刷新重试。')
      if (pRes.status === 'fulfilled' && pRes.value) {
        setVersion(pRes.value.version || 0)
        setPolicies(Array.isArray(pRes.value) ? pRes.value : pRes.value.items || [])
        setAudienceOptions(pRes.value.audience_options || [])
        setAdoption(pRes.value.effective_enabled_counts || {})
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
    editEpoch.current++;setDetail(null);setDetailStatus('ready')
    setEditing(null)
    setName('')
    setAction('proxy')
    setAudience(undefined)
    setUserControl('optional_on')
    setDescription('')
    setEnabled(true)
    setRawText('')
    setEntryMode('structured')
    setEntryRows([newRuleEntry()])
    setDrawerOpen(true)
  }

  const openEdit = async (p: RoutingPolicyItem) => {
    const request=++editEpoch.current;setDetail(null);setDetailStatus('loading')
    setEditing(p)
    setName(p.name)
    setAction(p.action || 'proxy')
    setAudience(p.audience)
    setUserControl(p.user_control || 'optional_on')
    setDescription(p.description || '')
    setEnabled(p.enabled)
    setRawText('')
    setEntryMode('text')
    setEntryRows([newRuleEntry()])
    setDrawerOpen(true)
    try {
      if(!p.rule_set_id)throw new Error()
      const item=await apiGet<RoutingLibraryItem>(`/api/admin/routing/rule-sets/${p.rule_set_id}`)
      if(item?.id!==p.rule_set_id)throw new Error()
      if(request!==editEpoch.current)return
      setDetail(item);setRawText(item.text||'')
      if (item.entries?.length && item.entries.every(editableEntry) && !item.opaque && item.ref_count === 1 && !item.preset_key && ['manual','text','file'].includes(item.source_kind)) {
        setEntryRows(entryPayload(item.entries));setEntryMode('structured')
      }
      setDetailStatus('ready')
    } catch {
      if(request===editEpoch.current)setDetailStatus('failed')
    }
  }

  const closeEditor=()=>{if(!editLock.current){editEpoch.current++;setDrawerOpen(false);setDetail(null);setRawText('')}}
  const refreshSource=async()=>{
    if(!refreshTarget||refreshTarget.source_kind!=='url'||refreshLock.current||!library.some(item=>item.id===refreshTarget.id&&item.source_kind==='url'))return
    refreshLock.current=true;setRefreshBusy(true)
    try{
      const result=await apiPost<{id:number}>(`/api/admin/routing/rule-sets/${refreshTarget.id}/refresh`,{})
      if(result?.id!==refreshTarget.id)throw new Error()
      const saved=await apiGet<RoutingLibraryItem>(`/api/admin/routing/rule-sets/${refreshTarget.id}`)
      if(saved?.id!==refreshTarget.id)throw new Error()
      if(saved.fetch_error)toast.error('来源内容未通过检查，保留上次有效规则。')
      else toast.success('已刷新 URL 来源规则集')
    }catch{toast.error('刷新未成功确认，请查看规则集库。')}
    finally{await load();setRefreshTarget(null);setRefreshBusy(false);refreshLock.current=false}
  }

  const handleSave = async () => {
    if(editLock.current||detailStatus==='loading')return
    if ((!editing||canEditLibraryMetadata)&&!name.trim())return toast.error('请填写策略名称')
    const entries = entryPayload(entryRows)
    if (entryMode === 'structured' && entries.some(row => row.before_block) && !userControl.startsWith('locked')) {
      return toast.error('请先取消模板拦截前放行，或将用户控制改为强制策略。')
    }
    const contentChanged = !editing || (canEditContent && (entryMode === 'structured'
      ? JSON.stringify(entries) !== JSON.stringify(entryPayload(detail?.entries || []))
      : rawText !== (detail?.text || '')))
    if (contentChanged && entryMode === 'text' && !rawText.trim()) return toast.error('请填写至少一条规则')
    if (contentChanged && entryMode === 'structured' && (!entries.length || entries.some(row => !row.value))) return toast.error('请填写所有规则的匹配值，或移除空白规则')
    editLock.current=true;setSaving(true)
    try {
      const payload:Record<string,unknown>={version,action,user_control:userControl,enabled,...audienceFields(audience, editing?.audience)}
      if(!editing||canEditLibraryMetadata){
        payload.name=name.trim()
        payload.description=description
      }
      if (contentChanged) {
        if (entryMode === 'structured') payload.entries = entries
        else payload.text = rawText
      }
      if(editing)await apiPut(`/api/admin/routing/policies/${editing.id}`,payload)
      else await apiPost('/api/admin/routing/policies',payload)
      toast.success(editing?'策略已更新':'策略已创建')
      editEpoch.current++;setDrawerOpen(false);setDetail(null);setRawText('')
      await load()
    }catch(e:any){
      toast.error(e?.message||'保存失败')
      if(e?.status===409)await load()
    }finally{editLock.current=false;setSaving(false)}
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
  const reorderPolicy = (from: RoutingPolicyItem['id'], to: RoutingPolicyItem['id'], tier: ReturnType<typeof tierOf>) => {
    if (writing || loading || from === to) return
    const ids = policies.filter(item => tierOf(item) === tier).map(item => item.id)
    const at = ids.indexOf(from), target = ids.indexOf(to)
    if (at < 0 || target < 0) return
    ids.splice(at, 1)
    ids.splice(target, 0, from)
    void mutate(() => apiPost('/api/admin/routing/policies/reorder', { ids, tier, version }), '排序已保存')
  }
  const drag = useScopedRowDrag<RoutingPolicyItem['id']>((from, to, scope) => {
    const row = policies.find(item => item.id === from)
    if (row && tierOf(row) === scope) reorderPolicy(from, to, tierOf(row))
  })
  const move = (p: RoutingPolicyItem, dir: -1 | 1) => {
    const tier = tierOf(p)
    const peers = policies.filter(item => tierOf(item) === tier)
    const target = peers[peers.findIndex(item => item.id === p.id) + dir]
    if (target) reorderPolicy(p.id, target.id, tier)
  }

  const runPreview = async () => {
    if (!/^[1-9]\d*$/.test(previewUser) || !Number.isSafeInteger(+previewUser)) { setPreviewText('请填写有效的用户编号'); return }
    setPreviewBusy(true)
    setPreviewText('正在生成预览…')
    try {
      const res = await apiPost<{ snippet: string; note?: string; applies: boolean; truncated: boolean; effective: EffectiveRule[] }>('/api/admin/routing/preview', { user_id: +previewUser, format: previewFormat, profile: previewProfile })
      setPreviewText([res.note, res.effective?.map(formatEffectiveRule).join('\n'), res.snippet || (res.applies ? '没有可预览的规则' : '当前配置不应用分流规则'), res.truncated ? '预览内容已截断' : ''].filter(Boolean).join('\n\n'))
    } catch (e: any) {
      setPreviewText(e?.message || '预览失败')
    } finally { setPreviewBusy(false) }
  }
  const showEntries = async (id: number, title: string, offset = 0) => {
    setEntries({ title, id, offset, text: '正在加载条目…' })
    try {
      const res = await apiGet<{ items: RuleEntry[]; total: number; opaque: boolean }>(
        `/api/admin/routing/rule-sets/${id}/entries?offset=${offset}&limit=50`,
      )
      const text = res.opaque ? '二进制规则无法以文本查看' : res.items?.map((item) => `${item.type}: ${item.value}${item.action ? ' → ' + (entryActions.find(([key]) => key === item.action)?.[1] || item.action) : ''}${item.before_block ? ' · 模板拦截前放行' : ''}`).join('\n') || '没有条目'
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
        await apiPost(path, { preview_id: importPreview.preview_id, name: importName.trim(), action: importAction, version, ...audienceFields(importAudience) })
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
            <p>先筛选适用范围，再按管理员强制、个人规则、系统可选的顺序匹配。同一层内按列表顺序匹配。</p>
          </div>
          <div className="net87-actions">
            <RoutingTrace admin />
            <Button variant="outline" size="sm" onClick={() => { setPreviewText(''); setPreviewOpen(true) }}>
              <Eye className="h-3.5 w-3.5" /> 订阅预览
            </Button>
            <Button variant="outline" size="sm" onClick={load}>
              <RefreshCw className="h-3.5 w-3.5" /> 刷新
            </Button>
            <Button variant="outline" size="sm" onClick={() => { setImportAudience(undefined); setImportText(''); setImportName(''); setImportFile(null); setImportURL(''); setImportSource('text'); setImportFormat(''); setImportPreview(null); setImportError(''); setImportOpen(true) }}>导入规则</Button>
            <Button size="sm" onClick={openCreate}>
              <Plus className="h-3.5 w-3.5" /> 新建策略
            </Button>
          </div>
        </header>

        <Tabs defaultValue="policies">
          <TabsList>
            <TabsTrigger value="policies">策略 ({policies.length})</TabsTrigger>
            <TabsTrigger value="library">规则集库 ({library.length})</TabsTrigger>
            <TabsTrigger value="submissions">社区投稿审核</TabsTrigger>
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
                  <div key={p.id} className="net87-row" {...drag.target(p.id, tierOf(p), writing || loading)}>
                    <div className="net87-row-main">
                      <div className="flex items-center gap-1">{drag.grip(p.id, tierOf(p), writing || loading || peers.length < 2)}<b>{p.name}</b></div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="outline">默认：{p.action === "ai" ? "历史 AI 专用" : actions.find(([key]) => key === p.action)?.[1] || p.action}</Badge>
                        <Badge variant={tierOf(p) === 'admin_locked' ? 'warn' : 'default'}>
                          {controls.find(([key]) => key === p.user_control)?.[1] || p.user_control}
                        </Badge>
                        <small className="break-all">适用范围 · {audienceLabel(p.audience)}</small>
                        {typeof p.entry_count === 'number' && (
                          <small>{p.entry_count} 条规则</small>
                        )}
                        {typeof adoption[p.id] === 'number' && <Badge variant="outline" title="按有效普通账号及策略开关统计。不代表客户端已刷新、使用了智能分流或产生流量。">已启用 {adoption[p.id]} 人</Badge>}
                        <small className="break-all">创建人：{p.creator_name || '未记录'}</small>
                        {p.source_kind && <small className="text-muted-foreground">来源：{routingSourceLabel(p.source_kind)}</small>}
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

          <TabsContent value="library">
            <p className="mb-3 text-sm text-muted-foreground">包含独立规则集、共享规则集与预设。刷新 URL 来源会更新引用该规则集的全部策略。</p>
            {libraryError?<ErrorState message={libraryError} onRetry={load}/>:!library.length?<EmptyState title="暂无规则集"/>:
              <div className="net87-rows">{library.map(item=><div className="net87-row" key={item.id}>
                <div className="net87-row-main"><b>{item.name}</b><div className="flex flex-wrap items-center gap-2"><Badge variant="outline">{routingSourceLabel(item.source_kind)}</Badge><small>{item.entry_count} 条 · {item.ref_count} 个策略引用{item.source_format?` · ${item.source_format}`:''}</small></div>
                {item.description&&<small>{item.description}</small>}{item.fetch_error&&<small role="status">{readableRefreshError(item.fetch_error)}</small>}</div>
                <div className="net87-actions"><Button size="sm" variant="outline" onClick={()=>showEntries(item.id,item.name)}>查看条目</Button>
                {item.source_kind==='url'&&<Button size="sm" variant="outline" disabled={refreshBusy||loading} aria-label={`刷新来源 ${item.name}`} onClick={()=>setRefreshTarget(item)}>刷新来源</Button>}</div>
              </div>)}</div>}
          </TabsContent>

          <TabsContent value="submissions"><AdminRoutingLibraryReview /></TabsContent>

          <TabsContent value="presets">
            <div className="mb-3 max-w-sm">
              <AudienceSelect options={audienceOptions} value={presetAudience} onChange={setPresetAudience} />
              <p className="mt-1 text-xs text-muted-foreground">仅用于接下来启用的预设。</p>
            </div>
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
                      onClick={() => void mutate(() => apiPost(`/api/admin/routing/presets/${encodeURIComponent(pr.key)}/enable`, { version, ...audienceFields(presetAudience) }), '预设规则已启用')}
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

      <Sheet open={drawerOpen} onOpenChange={o=>{if(!o)closeEditor()}}>
        <SheetContent size="lg">
          <SheetHeader>
            <SheetTitle>{editing ? `编辑策略：${editing.name}` : '新建系统分流策略'}</SheetTitle>
            <SheetDescription>配置匹配条目、动作与用户覆盖权限</SheetDescription>
          </SheetHeader>
          <SheetBody className="space-y-3">
            <div className="net87-fields">
              <div className="net87-field">
                <Label htmlFor="ap-name">策略名称</Label>
                <Input id="ap-name" disabled={!!editing&&!canEditLibraryMetadata} value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              <div className="net87-field">
                <Label htmlFor="ap-act">策略默认动作</Label>
                <Select id="ap-act" value={action} onChange={(e) => setAction(e.target.value)}>
                  {editing?.action === 'ai' && <option value="ai" disabled>历史 AI 专用</option>}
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
                <AudienceSelect options={audienceOptions} value={audience} onChange={setAudience} />
                <p className="text-xs text-muted-foreground">用户组按当前成员匹配。套餐须已生效、未到期且有剩余流量。目标删除后策略暂停匹配。</p>
              </div>
              <div className="net87-field net87-all">
                <Label htmlFor="ap-desc">说明</Label>
                <Input id="ap-desc" maxLength={200} disabled={!!editing&&!canEditLibraryMetadata} value={description} onChange={(e) => setDescription(e.target.value)} />
                <div className="flex items-center gap-2"><Switch aria-label="启用策略" checked={enabled} onCheckedChange={setEnabled} /> 启用策略</div>
              </div>
              <div className="net87-field net87-all">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-medium">匹配规则</h3>
                  {!editing && <div className="flex gap-1" aria-label="录入方式">
                    <Button type="button" size="sm" variant={entryMode === 'structured' ? 'secondary' : 'outline'} aria-pressed={entryMode === 'structured'} onClick={() => setEntryMode('structured')} disabled={saving}>逐条配置</Button>
                    <Button type="button" size="sm" variant={entryMode === 'text' ? 'secondary' : 'outline'} aria-pressed={entryMode === 'text'} onClick={() => setEntryMode('text')} disabled={saving}>批量粘贴</Button>
                  </div>}
                </div>
                {detailStatus==='loading'&&<p role="status">正在读取现有条目…</p>}
                {detailStatus==='failed'&&<p role="alert">条目读取失败；只可修改策略动作和权限，不会覆盖规则集。</p>}
                {editing&&detailStatus==='ready'&&!canEditContent&&<p className="text-sm">共享、预设、URL 来源、二进制或超限规则集在此只读。</p>}
                {entryMode === 'structured' ? <>
                  <p className="text-xs text-muted-foreground">同一优先级内从上到下匹配，首条命中生效。强制策略可将明确选择直连或代理的条目放到模板拦截前。其余条目在模板后生效，通用节点链接不包含分流。</p>
                  {entryRows.some(row => row.type === 'geoip') && <p className="text-xs text-muted-foreground">按目的 IP 所在国家或地区匹配，依赖客户端的 GeoIP 数据。</p>}
                  <ol className="space-y-2">
                    {entryRows.map((row, index) => <li key={index} className="grid min-w-0 gap-2 rounded-lg border border-border p-2 sm:grid-cols-[8rem_minmax(0,1fr)_8rem_auto] sm:items-end">
                      <label className="grid min-w-0 gap-1 text-xs">规则 {index + 1} · 类型
                        <Select aria-label={`规则 ${index + 1} 匹配类型`} value={row.type} onChange={e => updateEntry(index, { type: e.target.value, value: e.target.value === 'geoip' || row.type === 'geoip' ? '' : row.value })} disabled={saving}>
                          {ruleTypes.map(([key,label]) => <option key={key} value={key}>{label}</option>)}
                        </Select>
                      </label>
                      <label className="grid min-w-0 gap-1 text-xs">匹配值
                        {row.type === 'geoip' ? <Select aria-label={`规则 ${index + 1} 匹配值`} value={row.value.toLowerCase()} disabled={saving} onChange={e => updateEntry(index,{ value:e.target.value })}><option value="" disabled>请选择国家或地区</option>{geoRegions.map(([code,name]) => <option key={code} value={code}>{name}（{code.toUpperCase()}）</option>)}</Select>
                          : <Input aria-label={`规则 ${index + 1} 匹配值`} value={row.value} placeholder={ruleTypes.find(([key]) => key === row.type)?.[2]} onChange={e => updateEntry(index, { value: e.target.value })} disabled={saving} />}
                      </label>
                      <label className="grid min-w-0 gap-1 text-xs">命中后
                        <Select aria-label={`规则 ${index + 1} 动作`} value={row.action || 'inherit'} onChange={e => updateEntry(index, { action: e.target.value, before_block: ['direct','proxy'].includes(e.target.value) && row.before_block })} disabled={saving}>
                          {entryActions.map(([key,label]) => <option key={key} value={key}>{label}</option>)}
                        </Select>
                      </label>
                      <div className="flex gap-1">
                        <Button type="button" variant="ghost" size="icon" aria-label={`上移规则 ${index + 1}`} onClick={() => moveEntry(index,-1)} disabled={saving || index === 0}><ArrowUp className="size-4" /></Button>
                        <Button type="button" variant="ghost" size="icon" aria-label={`下移规则 ${index + 1}`} onClick={() => moveEntry(index,1)} disabled={saving || index === entryRows.length-1}><ArrowDown className="size-4" /></Button>
                        <Button type="button" variant="ghost" size="icon" aria-label={`移除规则 ${index + 1}`} onClick={() => setEntryRows(rows => rows.filter((_,i) => i !== index))} disabled={saving || entryRows.length === 1}><Trash2 className="size-4" /></Button>
                      </div>
                      {(row.action === 'direct' || row.action === 'proxy') && (
                        <label className="flex flex-wrap items-center gap-2 text-xs sm:col-span-full">
                          <Switch aria-label={`规则 ${index+1} 模板拦截前放行`} checked={!!row.before_block}
                            disabled={saving || (!row.before_block && !userControl.startsWith('locked'))}
                            onCheckedChange={before_block => updateEntry(index, {before_block})} />
                          模板拦截前放行
                          {!userControl.startsWith('locked') && <span className="text-muted-foreground">仅强制策略可用</span>}
                        </label>
                      )}
                    </li>)}
                  </ol>
                  <Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => setEntryRows(rows => [...rows,newRuleEntry()])}><Plus className="size-4" /> 添加匹配规则</Button>
                </> : <>
                  <Label htmlFor="ap-raw">规则条目（每行一条）</Label>
                  <p className="text-xs text-muted-foreground">适合批量录入现有规则；如需从文件或 URL 导入，请使用规则集库。新建时动作统一使用策略默认值，且只有当前录入方式会保存。</p>
                  <Textarea id="ap-raw" readOnly={saving||!!editing&&!canEditContent} rows={8} className="font-mono text-xs" value={rawText} onChange={(e) => setRawText(e.target.value)} />
                  {(!editing||canEditContent)&&<Button type="button" variant="outline" size="sm" disabled={saving||!rawText.trim()||shownParse?.pending} onClick={previewTextRules}>{shownParse?.pending?'正在解析…':'解析规则'}</Button>}
                  {!shownParse?.pending&&shownParse&&<div role="status" className="space-y-1 text-xs">
                    {shownParse.error&&<p className="text-destructive">{shownParse.error}</p>}
                    {shownParse.result&&<>
                      <p>识别 {shownParse.result.stats?.accepted??0} 条 · 跳过 {shownParse.result.stats?.skipped??0} 行</p>
                      {shownParse.result.rejected&&<p className="text-destructive">{shownParse.result.reject_reason||'解析未通过'}</p>}
                      {!!shownParse.result.issues?.length&&<ul className="list-disc pl-4">{shownParse.result.issues.map((issue,i)=><li key={i}>{issue.line?'第 '+issue.line+' 行：':''}{issue.message}</li>)}</ul>}
                    </>}
                  </div>}

                </>}
              </div>
            </div>
          </SheetBody>
          <SheetFooter>
            <Button variant="outline" onClick={closeEditor} disabled={saving}>取消</Button>
            <Button onClick={handleSave} disabled={saving||detailStatus==='loading'}>{saving ? '保存中…' : '保存策略'}</Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <ConfirmDialog open={!!refreshTarget} onOpenChange={o=>{if(!o&&!refreshLock.current)setRefreshTarget(null)}} title={`确认刷新「${refreshTarget?.name||''}」的来源？`} description={`由服务器重新读取该规则集已保存的来源。刷新成功会更新 ${refreshTarget?.ref_count??0} 个引用策略，失败不会替换现有条目。`} confirmText="确认刷新来源" loading={refreshBusy} onConfirm={refreshSource}/>

      <Sheet open={previewOpen} onOpenChange={setPreviewOpen}>
        <SheetContent size="lg">
          <SheetHeader>
            <SheetTitle>分流规则预览</SheetTitle>
            <SheetDescription>当前系统策略编译结果</SheetDescription>
          </SheetHeader>
          <SheetBody className="space-y-3">
            <label className="grid gap-1.5 text-sm">用户编号<Input type="number" min={1} step={1} value={previewUser} onChange={(e) => setPreviewUser(e.target.value)} /></label>
            <label className="grid gap-1.5 text-sm">客户端格式<Select value={previewFormat} onChange={(e) => setPreviewFormat(e.target.value)}>
              <option value="singbox">sing-box</option><option value="clash">Clash</option><option value="surge">Surge</option>
            </Select></label>
            <label className="grid gap-1.5 text-sm">代理范围<Select value={previewProfile} onChange={(e) => setPreviewProfile(e.target.value)}>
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
              <label className="grid gap-1.5 text-sm">规则集名称<Input value={importName} onChange={(e) => setImportName(e.target.value)} /></label>
              <AudienceSelect options={audienceOptions} value={importAudience} onChange={setImportAudience} />
              <label className="grid gap-1.5 text-sm">导入动作<Select value={importAction} onChange={(e) => setImportAction(e.target.value)}>
                {actions.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </Select></label>
              <pre className="net87-pre">{JSON.stringify({ 条目统计: importPreview.stats, 样例: importPreview.sample, 问题: importPreview.issues }, null, 2)}</pre>
              {importPreview.rejected && <p role="alert">{importPreview.reject_reason || '规则解析未通过'}</p>}
            </> : <>
              <label className="grid gap-1.5 text-sm">导入来源<Select value={importSource} onChange={(e) => setImportSource(e.target.value as 'text' | 'file' | 'url')}>
                <option value="text">粘贴文本</option><option value="file">本地文件</option><option value="url">远程规则集 URL</option>
              </Select></label>
              <label className="grid gap-1.5 text-sm">输入格式<Select value={importFormat} onChange={(e) => setImportFormat(e.target.value)}><option value="">自动检测</option><option value="plain">每行一条</option></Select></label>
              {importSource === 'text' ? <label className="grid gap-1.5 text-sm">规则内容<Textarea rows={8} value={importText} onChange={(e) => setImportText(e.target.value)} /></label>
                : importSource === 'file' ? <label className="grid gap-1.5 text-sm">规则文件<Input type="file" onChange={(e) => setImportFile(e.target.files?.[0] ?? null)} /></label>
                  : <label className="grid gap-1.5 text-sm">规则集 URL<Input type="url" value={importURL} onChange={(e) => setImportURL(e.target.value)} /></label>}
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
