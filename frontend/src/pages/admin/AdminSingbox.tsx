import { useEffect, useRef, useState } from 'react'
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
import { Textarea } from '@/components/ui/textarea'
import { inboundProtocols, normalizeInboundOptions, readOptions, relayEligible, versionAtLeast } from './inboundOptions881'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/EmptyState'

interface SbInbound {
  id: number
  tag: string
  type: string
  listen?: string
  options?: string
  upstream_inbound_id?: number
  upstream_broken?: boolean
  repair_note?: string
  tls_info?: { self_signed?: boolean }
  tls_warning?: string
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
  server_id?: number
  server_json?: string
  client_json?: string
  cert_id?: number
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
  udp_mode?: string
  password?: string
  connect_timeout_ms?: number
  tls_enabled?: boolean
  tls_insecure?: boolean
  tls_cert_id?: number
  sni?: string
}

type EgressCandidate = Pick<SbEgress, 'name' | 'type' | 'host' | 'port' | 'username' | 'password' | 'tls_enabled' | 'sni'> & { type_guessed?: boolean }
type EgressParse = { items: EgressCandidate[]; errors: { line: number }[]; truncated: number }
type BatchAction = 'enable' | 'disable' | 'remove' | 'egress-remove'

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
  const [previewServer, setPreviewServer] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const [topologyId,setTopologyId] = useState<number | null>(null)
  const [returnToInbound,setReturnToInbound] = useState(false)
  const [inboundSearch,setInboundSearch] = useState('')
  const [inboundScope,setInboundScope] = useState<number|null>(null)
  const [removeIds,setRemoveIds] = useState<number[]>([])
  const [removing,setRemoving] = useState(false)
  const [batchAction,setBatchAction] = useState<BatchAction>('remove')
  const batchLock = useRef(false)
  const [selectedEgressIds,setSelectedEgressIds] = useState<number[]>([])
  const [importText,setImportText] = useState('')
  const [importPreview,setImportPreview] = useState<EgressParse|null>(null)
  const [importBusy,setImportBusy] = useState(false)
  const importLock = useRef(false)
  const askBatch = (action: BatchAction, ids: number[]) => { setBatchAction(action); setRemoveIds(ids) }
  const closeDrawer = () => { setImportText(''); setImportPreview(null); setDrawerType(null) }
  const parseEgress = async () => {
    if (!importText.trim() || importLock.current) return
    importLock.current = true
    setImportBusy(true)
    setImportPreview(null)
    try {
      const parsed = await apiPost<EgressParse>('/api/admin/sb/egresses/parse', { text: importText })
      setImportPreview(parsed)
      setImportText('')
    } catch { toast.error('解析失败，请检查链接格式。') }
    finally { importLock.current = false; setImportBusy(false) }
  }
  const importEgress = async () => {
    if (!importPreview?.items.length || importLock.current) return
    const existing = new Set(egresses.map(e=>e.name.trim()))
    const candidates = importPreview.items.map(item=>({...item,name:item.name.trim()}))
    for (const item of candidates) {
      if (!item.name || existing.has(item.name)) return toast.error('请填写出口名称并移除重名。')
      existing.add(item.name)
    }
    importLock.current = true
    setImportBusy(true)
    let done = 0
    try {
      for (const {type_guessed: _guessed,...item} of candidates) {
        try {
          const result = await apiPost<{id:number}>('/api/admin/sb/egresses', { ...item, tls_insecure: false })
          if (!result?.id) break
          done++
        } catch { break }
      }
      if (done === candidates.length) { closeDrawer(); toast.success(`已导入 ${done} 项出口`) }
      else {
        setImportPreview({...importPreview,items:candidates.slice(done)})
        toast.error(`已导入 ${done} 项，剩余 ${candidates.length-done} 项未确认；请核对列表后重试。`)
      }
      await load()
    } finally { importLock.current = false; setImportBusy(false) }
  }


  // 单一抽屉：inbound / tls / egress
  const [drawerType, setDrawerType] = useState<null | 'inbound' | 'tls' | 'egress' | 'import'>(null)
  const [inForm, setInForm] = useState<Partial<SbInbound>>({})
  const [tlsForm, setTlsForm] = useState<Partial<SbTls>>({})
  const [egForm, setEgForm] = useState<Partial<SbEgress>>({})
  const [saving, setSaving] = useState(false)
  const [inOptions, setInOptions] = useState<Record<string, any>>({})
  const [observedVersions, setObservedVersions] = useState<Record<number, string>>({})
  const [realmMinimum, setRealmMinimum] = useState('1.14.0')


  const load = async () => {
    setLoading(true)
    setError('')
    try {
      const [iRes, tRes, eRes, sRes, cRes, versionRes] = await Promise.allSettled([
        apiList<SbInbound>('/api/admin/sb/inbounds'),
        apiList<SbTls>('/api/admin/sb/tls'),
        apiList<SbEgress>('/api/admin/sb/egresses'),
        apiList<any>('/api/admin/servers'),
        apiList<any>('/api/admin/certs'),
        apiGet<{ nodes: { server_id: number; version: string }[]; realm_min_version?: string }>('/api/admin/nodes/singbox'),
      ])
      if (iRes.status === 'fulfilled') setInbounds(iRes.value)
      else throw iRes.reason
      if (tRes.status === 'fulfilled') setTlsList(tRes.value)
      if (eRes.status === 'fulfilled') setEgresses(eRes.value)
      if (sRes.status === 'fulfilled') setServers(sRes.value)
      if (cRes.status === 'fulfilled') setCerts(cRes.value)
      if (versionRes.status === 'fulfilled') {
        setObservedVersions(Object.fromEntries((versionRes.value?.nodes || []).map(n => [n.server_id, n.version])))
        setRealmMinimum(versionRes.value?.realm_min_version || '1.14.0')
      } else setObservedVersions({})
    } catch (e: any) {
      setError(e?.message || '加载入站配置失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  const previewEpoch=useRef(0)
  const [previewCheck,setPreviewCheck]=useState<{ok:boolean;stage?:string;warnings?:string[]}|null>(null)
  const [previewBusy,setPreviewBusy]=useState(false)
  const [rebuildConfirm,setRebuildConfirm]=useState(false)
  const [rebuildBusy,setRebuildBusy]=useState(false)
  const [removeTls,setRemoveTls]=useState<SbTls|null>(null)
  const [syncState,setSyncState]=useState<Record<string,{state?:string;at?:number}>>({})
  const [syncBusy,setSyncBusy]=useState(false)
  const refreshSync = async () => {
    setSyncBusy(true)
    try{setSyncState(await apiGet<Record<string,{state?:string;at?:number}>>('/api/admin/sb/sync-status')||{})}
    catch{toast.error('无法读取同步状态。')}
    finally{setSyncBusy(false)}
  }

  const submitLock=useRef(false)
  const loadPreview = async () => {
    const request=++previewEpoch.current
    setPreviewJson('正在生成配置预览…')
    try {
      const raw = await apiGetRaw<unknown>(`/api/admin/sb/preview?server_id=${previewServer}`)
      const data=typeof raw==='string'?JSON.parse(raw):raw
      const hide = /^(users?|uuid|password|passwd|psk|secret|relaysecret|key|privatekey|keypassword|presharedkey|token|authorization|headers|userpassword|shortid)$/i
      if(request===previewEpoch.current)setPreviewJson(JSON.stringify(data,(key,val)=>hide.test(key.replace(/[_-]/g,''))?'已隐藏':val,2))
    } catch {
      if(request===previewEpoch.current)setPreviewJson('加载配置预览失败')
    }
  }
  const runPreviewCheck = async () => {
    const request=previewEpoch.current
    setPreviewBusy(true);setPreviewCheck(null)
    try {
      const result=await apiGet<{ok:boolean;stage?:string;warnings?:string[]}>(`/api/admin/sb/check?server_id=${previewServer}`)
      if(typeof result?.ok!=='boolean')throw new Error()
      if(request===previewEpoch.current)setPreviewCheck(result)
    }catch{toast.error('未能读取配置校验结果。')}
    finally{setPreviewBusy(false)}
  }
  useEffect(() => {
    setPreviewCheck(null)
    if (tab === 'preview') void loadPreview()
    return ()=>{previewEpoch.current++}
  }, [tab, previewServer])

  const openInboundDrawer = (item?: SbInbound) => {
    setInOptions(item ? readOptions(item.options) : { flow: 'xtls-rprx-vision' })
    setInForm(
      item
        ? { ...item }
        : {
            tag: '',
            type: 'vless',
            listen_port: 443,
            enabled: true,
            server_id: 0,
            listen: '::',
            upstream_inbound_id: 0,
            tls_id: 0,
            egress_id: 0,
            transport: '',
            flow: 'xtls-rprx-vision',
          },
    )
    setDrawerType('inbound')
  }

  const tlsSni=(item:SbTls)=>String(readOptions(item.server_json).server_name||item.server_name||'')
  const tlsEditable=(item:SbTls)=>{
    if(item.mode!=='tls'||!item.cert_id)return false
    const srv=readOptions(item.server_json),cli=readOptions(item.client_json)
    if(srv.enabled!==true||cli.insecure===true||cli.utls?.enabled===false)return false
    return Object.keys(srv).every(k=>['enabled','server_name','alpn','min_version','max_version','ech'].includes(k)) &&
      Object.keys(cli).every(k=>['insecure','utls','ech'].includes(k))
  }
  const openTlsDrawer = (item?: SbTls) => {
    setTlsForm(item?{...item,server_name:tlsSni(item)}:{name:'',mode:'tls',server_name:'',ech_enabled:false,server_id:0})
    setDrawerType('tls')
  }

  const openEgressDrawer = (item?: SbEgress) => {
    setEgForm(item ? { ...item } : { name: '', type: 'socks', host: '', port: 1080 })
    setDrawerType('egress')
  }

  const realmVersion = observedVersions[inForm.server_id || 0] || ''
  const realmAllowed = versionAtLeast(realmVersion, realmMinimum)
  const setOpt = (path: string, value: any) => setInOptions(prev => {
    const [top, key] = path.split('.')
    const next = { ...prev }
    if (key) {
      next[top] = { ...(prev[top] || {}) }
      if (value === undefined) delete next[top][key]
      else next[top][key] = value
    } else if (value === undefined) delete next[top]
    else next[top] = value
    return next
  })
  const saveInbound = async () => {
    const tag = inForm.tag?.trim()
    if (!tag || /\s/.test(tag)) return toast.error('入站标识必填，不能包含空格。')
    if (!Number.isInteger(inForm.listen_port) || inForm.listen_port! < 1 || inForm.listen_port! > 65535) return toast.error('监听端口须为 1–65535。')
    if (inForm.type === 'hysteria2' && inOptions.realm) {
      if (!realmAllowed) return toast.error('请先核对所属服务器的 sing-box 版本。')
      if (!String(inOptions.realm.server_url || '').trim() || !String(inOptions.realm.realm_id || '').trim()) return toast.error('启用 Realm 时必须填写服务地址和 Realm ID。')
    }
    if (inForm.type === 'hysteria2' && inOptions.obfs?.type && !inOptions.obfs.password) return toast.error('启用混淆时必须填写混淆密码。')
    const payload = {
      tag, type: inForm.type, server_id: inForm.server_id || 0,
      listen: inForm.listen || '::', listen_port: inForm.listen_port, enabled: inForm.enabled !== false,
      tls_id: inForm.type === 'shadowsocks' ? 0 : inForm.tls_id || 0,
      upstream_inbound_id: inForm.upstream_inbound_id || 0, egress_id: inForm.egress_id || 0,
      options: JSON.stringify(normalizeInboundOptions(inForm.type || '', inOptions)),
    }
    setSaving(true)
    try {
      if (inForm.id) await apiPut(`/api/admin/sb/inbounds/${inForm.id}`, payload)
      else await apiPost('/api/admin/sb/inbounds', payload)
      toast.success(inForm.id ? '入站配置已更新' : '入站配置已创建')
      setDrawerType(null)
      await load()
    } catch (e: any) {
      toast.error(e?.message || '保存失败')
    } finally {
      setSaving(false)
    }
  }
  const saveTls = async () => {
    if(submitLock.current)return
    if(tlsForm.id&&!tlsEditable(tlsForm as SbTls)) return
    if(!tlsForm.name?.trim()||!tlsForm.server_name?.trim()||!tlsForm.cert_id) return toast.error('请填写 TLS 名称、SNI 并选择托管证书。')
    const selected=certs.find(c=>c.id===tlsForm.cert_id)
    if(!selected||selected.decrypt_failed||selected.status==='expired')return toast.error('请选择有效且可读取的证书。')
    const srv=readOptions(tlsForm.server_json),cli=readOptions(tlsForm.client_json)
    const payload={
      name:tlsForm.name.trim(),server_name:tlsForm.server_name.trim(),cert_id:tlsForm.cert_id,
      server_id:tlsForm.server_id||0,insecure:false,ech_enabled:!!tlsForm.ech_enabled,
      ...(Array.isArray(srv.alpn)?{alpn:srv.alpn}:{}),...(srv.min_version?{min_version:srv.min_version}:{}),
      ...(srv.max_version?{max_version:srv.max_version}:{}),...(cli.utls?.fingerprint?{fingerprint:cli.utls.fingerprint}:{}),
    }
    submitLock.current=true;setSaving(true)
    try {
      const result=tlsForm.id
        ? await apiPut<SbTls>(`/api/admin/sb/tls/cert/${tlsForm.id}`,payload)
        : await apiPost<SbTls>('/api/admin/sb/tls/cert',payload)
      if(!result?.id||(tlsForm.id&&result.id!==tlsForm.id))return toast.error('未确认保存结果，请刷新 TLS 列表核对。')
      toast.success('TLS 配置已保存')
      setTlsForm({});setDrawerType(null);await load()
    }catch{toast.error('保存 TLS 配置失败。请检查证书与 SNI。')}
    finally{submitLock.current=false;setSaving(false)}
  }

  const saveEgress = async () => {
    if (!egForm.name?.trim() || !egForm.host?.trim()) return toast.error('请填写出口名称和目标主机。')
    if (!Number.isInteger(egForm.port) || egForm.port! < 1 || egForm.port! > 65535) return toast.error('端口须为 1–65535。')
    if (egForm.type!=='socks'&&egForm.type!=='http') return toast.error('代理出口只支持 SOCKS5 或 HTTP。')
    if (!Number.isInteger(egForm.connect_timeout_ms ?? 0) || (egForm.connect_timeout_ms ?? 0) < 0 || (egForm.connect_timeout_ms ?? 0) > 60000) return toast.error('连接超时须为 0–60000 毫秒。')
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

  const cloneInboundDisabled = (item: SbInbound) => {
    const opts = readOptions(item.options)
    if (item.type==='shadowsocks') delete opts.password
    setInOptions(opts)
    setInForm({ ...item, id: undefined, tag: item.tag + '-copy', enabled: false })
    setDrawerType('inbound')
  }

  const toggleInbound = async (item: SbInbound) => {
    try {
      await apiPut(`/api/admin/sb/inbounds/${item.id}`, { enabled: !item.enabled })
      setInbounds((prev) =>
        prev.map((x) => (x.id === item.id ? { ...x, enabled: !x.enabled } : x)),
      )
    } catch (e: any) {
      toast.error(e?.message || '切换失败')
    }
  }

  const triggerRebuild = async () => {
    if(submitLock.current)return
    submitLock.current=true;setRebuildBusy(true)
    try {await apiPost('/api/admin/rebuild');toast.success('已触发配置重建；请核对同步状态。');setRebuildConfirm(false)}
    catch{toast.error('未能确认配置重建。')}
    finally{submitLock.current=false;setRebuildBusy(false)}
  }

  if (loading && inbounds.length === 0 && tlsList.length === 0) {
    return <LoadingState text="加载入站与 TLS 配置…" />
  }
  if (error && inbounds.length === 0) return <ErrorState message={error} onRetry={load} />

  const serverMap = new Map(servers.map((s) => [s.id, s.name]))
  const inboundServerName = (id: number) => id === 0 ? '面板本机' : serverMap.get(id) || `服务器 #${id}（未找到配置）`
  const tlsMap = new Map(tlsList.map((t) => [t.id, t.name]))
  const egressMap = new Map(egresses.map((e) => [e.id, e]))

  const visibleInbounds = inbounds.filter(i => (inboundScope===null || (i.server_id||0)===inboundScope) && (!inboundSearch.trim() || [i.tag,i.type,inboundServerName(i.server_id||0)].some(x=>String(x||'').toLowerCase().includes(inboundSearch.trim().toLowerCase()))))
  const inboundByServer = new Map<number, SbInbound[]>()
  for (const item of visibleInbounds) {
    const id = item.server_id || 0
    const bucket = inboundByServer.get(id) || []
    bucket.push(item)
    inboundByServer.set(id, bucket)
  }
  const visibleServerGroups = [...new Set([0, ...servers.map(s => s.id), ...inboundByServer.keys()])].filter(id => inboundByServer.has(id))
  const trace = (ib: SbInbound) => {
    const labels: string[] = [], seen=new Set<number>()
    let row:SbInbound|undefined=ib
    while (row) {
      if (seen.has(row.id)) return {labels:[...labels,'检测到循环'],active:false}
      seen.add(row.id)
      labels.push(row.tag+' · '+(serverMap.get(row.server_id||0)||'面板本机'))
      if (!row.enabled) return {labels:[...labels,'入站已停用'],active:false}
      if (row.upstream_broken) return {labels:[...labels,'引用的落地不可用'],active:false}
      if (row.upstream_inbound_id) {
        const nextId: number = row.upstream_inbound_id
        row = inbounds.find(x=>x.id===nextId)
        if (!row) return {labels:[...labels,'落地不可用'],active:false}
      } else if (row.egress_id) {
        const eg=egressMap.get(row.egress_id)
        return eg ? {labels:[...labels,eg.name,'互联网'],active:true} : {labels:[...labels,'代理出口','代理出口不可用'],active:false}
      } else return {labels:[...labels,'直连出网'],active:true}
    }
    return {labels:[...labels,'入口不可用'],active:false}
  }
  const axis = (active:boolean) => <span className="relative inline-flex w-14 items-center justify-center text-muted-foreground" aria-hidden="true">
    <svg viewBox="0 0 56 16" className="h-4 w-14 overflow-visible">
      <line x1="2" y1="8" x2="48" y2="8" stroke="currentColor" strokeWidth="1.5" strokeDasharray={active ? undefined : '3 3'}/>
      <polyline points="44,4 50,8 44,12" fill="none" stroke="currentColor" strokeWidth="1.5"/>
      {active&&<circle r="2.8" fill="var(--status-ok)" className="qz-flow-pulse" style={{offsetPath:'path("M 2 8 L 48 8")'}}/>}
    </svg>
  </span>

  function renderInboundFields() {
    const type = inForm.type || 'vless'
    const hasTransport = ['vless','vmess','trojan'].includes(type)
    const landing = relayEligible(inForm.id || 0, inbounds)
    const selectedEgress = egressMap.get(inForm.egress_id || 0)
    const blockedUDP = selectedEgress?.type === 'http' || selectedEgress?.udp_mode === 'block'
    const eligibleTls = type === 'mixed' ? tlsList.filter(t => t.mode !== 'reality') : tlsList
    const transport = inOptions.transport?.type || 'tcp'
    const realm = inOptions.realm
    const obfs = inOptions.obfs?.type || ''
    const mux = inOptions.multiplex?.enabled === true
    const brutal = inOptions.multiplex?.brutal?.enabled === true
    const get = (path: string) => { const [top,key]=path.split('.'); return key ? inOptions[top]?.[key] : inOptions[top] }
    const input = (label: string, path: string, type: 'text'|'number'|'password' = 'text', placeholder?: string) =>
      <label className="grid gap-1.5 text-sm font-medium">{label}<Input type={type} min={type === 'number' ? 0 : undefined} autoComplete={type === 'password' ? 'off' : undefined} placeholder={placeholder} value={get(path) ?? ''} onChange={e=>setOpt(path,type==='number' ? (e.target.value === '' ? undefined : Number(e.target.value)) : e.target.value)}/></label>
    const select = (label: string, val: string|number|undefined, opts: [string|number,string][], update: (v:string)=>void, disabled=false) =>
      <label className="grid gap-1.5 text-sm font-medium">{label}<Select disabled={disabled} value={String(val ?? '')} onChange={e=>update(e.target.value)}>{opts.map(([v,n])=><option key={v} value={v}>{n}</option>)}</Select></label>
    const toggle = (label:string,checked:boolean,update:(v:boolean)=>void,disabled=false) =>
      <div className="flex min-h-9 items-center justify-between gap-3 rounded-md bg-muted/35 px-2.5 text-sm"><span>{label}</span><Switch aria-label={label} checked={checked} onCheckedChange={update} disabled={disabled}/></div>
    const section = (title:string, contents:React.ReactNode) => <section className="space-y-2"><h3 className="text-sm font-semibold">{title}</h3><div className="grid gap-3 sm:grid-cols-2">{contents}</div></section>
    return <>
      {section('基本设置', <>
        {select('协议',type,inboundProtocols.map(([v,l])=>[v,l]),v=>{setInForm(f=>({...f,type:v,tls_id:0}));setInOptions(v==='vless'?{flow:'xtls-rprx-vision'}:{})},!!inForm.id)}
        <label className="grid gap-1.5 text-sm font-medium">入站标识 (tag)<Input value={inForm.tag||''} onChange={e=>setInForm(f=>({...f,tag:e.target.value}))}/></label>
        {select('监听地址',inForm.listen||'::',[['::','::（IPv6 + IPv4）'],['0.0.0.0','0.0.0.0（仅 IPv4）'],['127.0.0.1','127.0.0.1（仅本机）'],...(!['::','0.0.0.0','127.0.0.1',''].includes(inForm.listen||'')?[[inForm.listen!,inForm.listen!] as [string,string]]:[])],v=>setInForm(f=>({...f,listen:v})))}
        <label className="grid gap-1.5 text-sm font-medium">监听端口<Input type="number" min={1} max={65535} value={inForm.listen_port ?? ''} onChange={e=>setInForm(f=>({...f,listen_port:e.target.value === '' ? undefined : Number(e.target.value)}))}/></label>
        {select('所属服务器',inForm.server_id||0,[[0,'面板本机'],...servers.map(x=>[x.id,x.name] as [number,string])],v=>setInForm(f=>({...f,server_id:Number(v)})))}
        {toggle('启用',inForm.enabled!==false,v=>setInForm(f=>({...f,enabled:v})))}
        {toggle('TCP Fast Open',!!inOptions.tcp_fast_open,v=>setOpt('tcp_fast_open',v))}
        {toggle('MPTCP',!!inOptions.tcp_multi_path,v=>setOpt('tcp_multi_path',v))}
      </>)}
      {section('出口与 TLS', <>
        {select('落地 / 中转',inForm.upstream_inbound_id||0,[[0,'直接出网'],...landing.map(x=>[x.id,`${x.tag} · ${x.type.toUpperCase()} @ ${serverMap.get(x.server_id)||'面板本机'}`] as [number,string]),...(inForm.upstream_inbound_id&&!landing.some(r=>r.id===inForm.upstream_inbound_id)?[[inForm.upstream_inbound_id,'原落地（不可新选）'] as [number,string]]:[])],v=>setInForm(f=>({...f,upstream_inbound_id:Number(v),...(Number(v)?{egress_id:0}:{})})))}
        {select('代理出口',inForm.egress_id||0,[[0,'不使用代理出口'],...egresses.map(x=>[x.id,`${x.name} (${x.type})`] as [number,string])],v=>setInForm(f=>({...f,egress_id:Number(v),...(Number(v)?{upstream_inbound_id:0}:{})})))}
        {type!=='shadowsocks'&&select('关联 TLS 配置',inForm.tls_id||0,[[0,'不使用 TLS'],...eligibleTls.map(x=>[x.id,`${x.name} (${x.mode})`] as [number,string]),...(inForm.tls_id&&!eligibleTls.some(r=>r.id===inForm.tls_id)?[[inForm.tls_id,'原配置（请核对兼容性）'] as [number,string]]:[])],v=>setInForm(f=>({...f,tls_id:Number(v)})))}
        {type==='vless'&&!!inForm.tls_id&&select('Flow',inOptions.flow||'none',[['xtls-rprx-vision','xtls-rprx-vision'],['none','关闭']],v=>setOpt('flow',v))}
        {blockedUDP&&<p className="text-xs text-muted-foreground sm:col-span-2">所选出口不转发 UDP，依赖 UDP 的应用可能连接失败；HTTP 出口不能透传 UDP。</p>}
        {type==='mixed'&&!inForm.tls_id&&<div className="space-y-2 sm:col-span-2"><p className="text-xs text-muted-foreground">未绑定 TLS 时账号与流量为明文。公网应使用受信任证书，可在证书中心签发后关联；Mixed 不支持 Reality。</p></div>}
        {type==='mixed'&&!!inForm.tls_id&&(inForm.tls_info?.self_signed||tlsList.find(t=>t.id===inForm.tls_id)?.mode==='selfsigned')&&<p className="text-xs text-muted-foreground sm:col-span-2">当前配置使用自签证书；标准 HTTPS 客户端默认不会信任，建议使用受信任证书。</p>}
        {type==='mixed'&&inForm.tls_warning&&<p className="text-xs text-muted-foreground sm:col-span-2">{inForm.tls_warning}</p>}
        {hasTransport&&!inForm.tls_id&&<p className="text-xs text-muted-foreground sm:col-span-2">未配置 TLS，建议核对证书与传输设置。</p>}
      </>)}
      {type==='tuic'&&section('TUIC',<>{select('拥塞控制',inOptions.congestion_control||'bbr',[['bbr','bbr'],['cubic','cubic'],['new_reno','new_reno']],v=>setOpt('congestion_control',v))}{toggle('0-RTT',!!inOptions.zero_rtt_handshake,v=>setOpt('zero_rtt_handshake',v))}</>)}
      {(type==='hysteria2'||type==='hysteria')&&section('带宽',<>{input('上行 Mbps','up_mbps','number')}{input('下行 Mbps','down_mbps','number')}</>)}
      {type==='hysteria2'&&section('Hysteria2',<>
        {select('混淆类型',obfs,[['','关闭'],['salamander','salamander'],['gecko','gecko']],v=>setOpt('obfs',v?{...(inOptions.obfs||{}),type:v}:undefined))}
        {obfs&&input('混淆密码','obfs.password','password')}
        {obfs==='gecko'&&<>{input('gecko 最小包','obfs.min_packet_size','number','512')}{input('gecko 最大包','obfs.max_packet_size','number','1200')}</>}
        {select('BBR 配置',inOptions.bbr_profile||'',[['','默认'],['conservative','conservative'],['standard','standard'],['aggressive','aggressive']],v=>setOpt('bbr_profile',v||undefined))}
        {toggle('关闭 Chrome QUIC 鹦鹉',!!inOptions.disable_chrome_parrot,v=>setOpt('disable_chrome_parrot',v))}
        {input('跳港间隔','hop_interval','text','如 30s')}{input('跳港间隔上限','hop_interval_max','text','如 60s')}{input('伪装 URL','masquerade','text')}
        {toggle('Hysteria Realm',!!realm,v=>setOpt('realm',v?{}:undefined),!realmAllowed&&!realm)}
        <p className="text-xs text-muted-foreground sm:col-span-2">Realm 要求节点 sing-box ≥ {realmMinimum}；当前{realmVersion?'版本 '+realmVersion:'尚未检测到版本'}。开启后请使用支持 Realm 的 sing-box 订阅格式。</p>
        {realm&&<fieldset className="grid gap-3 sm:col-span-2 sm:grid-cols-2" disabled={!realmAllowed}>
          {input('Realm 服务地址','realm.server_url','text','https://realm.example.com')}{input('Realm ID','realm.realm_id')}{input('Token','realm.token','password')}
          <label className="grid gap-1.5 text-sm font-medium">STUN 服务器<Textarea value={Array.isArray(realm.stun_servers)?realm.stun_servers.join('\n'):realm.stun_servers||''} onChange={e=>setOpt('realm.stun_servers',e.target.value)}/></label>
          {select('IP 版本',realm.ip_version||'',[['','自动'],[4,'IPv4'],[6,'IPv6']],v=>setOpt('realm.ip_version',v?Number(v):undefined))}
        </fieldset>}
      </>)}
      {type==='shadowsocks'&&section('Shadowsocks',select('加密方式',inOptions.method||'2022-blake3-aes-128-gcm',['2022-blake3-aes-128-gcm','2022-blake3-aes-256-gcm','2022-blake3-chacha20-poly1305'].map(x=>[x,x]),v=>setOpt('method',v)))}
      {type==='anytls'&&section('AnyTLS',<>{input('空闲检查(秒)','idle_session_check_interval','number','30')}{input('空闲超时(秒)','idle_session_timeout','number','30')}{input('最小空闲会话','min_idle_session','number','0')}</>)}
      {hasTransport&&section('传输与多路复用',<>
        {select('传输层',transport,[['tcp','TCP'],['ws','WebSocket'],['grpc','gRPC'],['httpupgrade','HTTPUpgrade'],...(!['tcp','ws','grpc','httpupgrade'].includes(transport)?[[transport,transport] as [string,string]]:[])],v=>setOpt('transport',v==='tcp'?undefined:{type:v}))}
        {['ws','httpupgrade'].includes(transport)&&<>{input('路径','transport.path','text','/')}{input('Host 头','transport.host')}{input('Early Data','transport.max_early_data','number')}</>}
        {transport==='grpc'&&<>{input('服务名','transport.service_name')}{toggle('Multi Mode',!!inOptions.transport?.multi_mode,v=>setOpt('transport.multi_mode',v))}</>}
        {toggle('多路复用',mux,v=>setOpt('multiplex',v?{...(inOptions.multiplex||{}),enabled:true}:undefined))}
        {mux&&toggle('Brutal',brutal,v=>setOpt('multiplex.brutal',v?{...(inOptions.multiplex?.brutal||{}),enabled:true}:undefined))}
        {mux&&brutal&&<><label className="grid gap-1.5 text-sm font-medium">Brutal 上行<Input type="number" min={0} value={inOptions.multiplex.brutal.up_mbps ?? ''} onChange={e=>setOpt('multiplex.brutal',{...inOptions.multiplex.brutal,up_mbps:Number(e.target.value)})}/></label><label className="grid gap-1.5 text-sm font-medium">Brutal 下行<Input type="number" min={0} value={inOptions.multiplex.brutal.down_mbps ?? ''} onChange={e=>setOpt('multiplex.brutal',{...inOptions.multiplex.brutal,down_mbps:Number(e.target.value)})}/></label></>}
      </>)}
    </>
  }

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
          <Button variant="outline" size="sm" onClick={()=>{setPreviewServer(inboundScope??0);setTab('preview')}}><CheckCircle2 className="h-3.5 w-3.5"/> 校验配置</Button>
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
          <Button variant="outline" size="sm" onClick={()=>setRebuildConfirm(true)}>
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
            <div className="flex flex-wrap items-center gap-2">
              <Input aria-label="搜索入站" placeholder="名称、协议或服务器" value={inboundSearch} onChange={e=>setInboundSearch(e.target.value)} className="w-auto max-w-full"/>
              <Select aria-label="筛选服务器" value={inboundScope===null?'all':String(inboundScope)} onChange={e=>setInboundScope(e.target.value==='all'?null:Number(e.target.value))}><option value="all">所有服务器</option><option value="0">面板本机</option>{servers.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</Select>
            </div>
            <div className="flex items-center gap-2">
              {selectedIds.length > 0 && <><Button size="sm" variant="ghost" onClick={()=>setSelectedIds([])}>清除选择</Button><DropdownMenu><DropdownMenuTrigger asChild><Button size="sm" variant="outline">批量操作（{selectedIds.length}）</Button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem onSelect={()=>askBatch('enable',selectedIds)}>批量启用</DropdownMenuItem><DropdownMenuItem onSelect={()=>askBatch('disable',selectedIds)}>批量停用</DropdownMenuItem><DropdownMenuSeparator/><DropdownMenuItem onSelect={()=>askBatch('remove',selectedIds)}>批量删除</DropdownMenuItem></DropdownMenuContent></DropdownMenu></>}
              <Button size="sm" onClick={() => openInboundDrawer()}>
                <Plus className="h-3.5 w-3.5" /> 新建入站
              </Button>
            </div>
          </div>

          {!!visibleInbounds.length && <label className="flex items-center gap-2 text-sm"><Checkbox checked={visibleInbounds.every(i=>selectedIds.includes(i.id))} onCheckedChange={on=>{const ids=visibleInbounds.map(i=>i.id);setSelectedIds(prev=>on?[...new Set([...prev,...ids])]:prev.filter(id=>!ids.includes(id)))}}/>全选当前结果</label>}
          {visibleInbounds.length === 0 ? (
            <EmptyState
              title={inbounds.length ? "没有符合条件的入站" : "暂无入站配置"}
              action={
                <Button size="sm" onClick={() => openInboundDrawer()}>
                  <Plus className="h-3.5 w-3.5" /> 新建入站
                </Button>
              }
            />
          ) : (
            <div className="space-y-3">
              {visibleServerGroups.map(serverId => (
                <Card role="region" aria-label={inboundServerName(serverId)} key={serverId} className="divide-y divide-border">
                  <div className="flex flex-wrap items-center gap-2 bg-muted/50 px-3 py-2">
                    <h2 className="min-w-0 break-words text-sm font-semibold">{inboundServerName(serverId)}</h2>
                    <Badge variant="outline" className="ml-auto tabular-nums">{inboundByServer.get(serverId)!.length} 个入站</Badge>
                  </div>
              {inboundByServer.get(serverId)!.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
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
                    <Button variant="ghost" size="sm" onClick={()=>{setTopologyId(item.id);setReturnToInbound(true);setTab('topology')}}>查看链路</Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" aria-label={`更多操作 ${item.tag}`}>
                          <MoreHorizontal className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => navigate(`/admin/setup?from=singbox&inbound=${item.id}`)}>
                          <Compass className="h-3.5 w-3.5" /> 打开此入站的配置向导
                        </DropdownMenuItem>
                        {!!item.server_id&&servers.some(s=>s.id===item.server_id)&&<DropdownMenuItem onSelect={()=>navigate(`/admin/setup?from=singbox&inbound=${item.id}`)}>向导编辑</DropdownMenuItem>}
                        <DropdownMenuItem onClick={() => cloneInboundDisabled(item)}>
                          <Copy className="h-3.5 w-3.5" /> 克隆（默认停用）
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onClick={async () => {
                            try {
                              const result=await apiPost<{status:string}>(`/api/admin/sb/inbounds/${item.id}/tls-check`,{})
                              if(result?.status==='ok')toast.success('TLS 探测通过')
                              else if(result?.status==='skipped')toast.error('此入站不适用 TCP TLS 检测，已跳过。')
                              else if(result?.status==='warning')toast.error('TLS 探测完成，但证书或连接存在警告。')
                              else toast.error('TLS 探测未通过。')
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
                          onSelect={()=>askBatch('remove',[item.id])}
                        >
                          <Trash2 className="h-3.5 w-3.5" /> 删除入站
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </div>
              ))}
                </Card>
              ))}
            </div>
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
                      SNI: {tlsSni(t) || '—'}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button variant="outline" size="sm" onClick={() => openTlsDrawer(t)}>
                      {tlsEditable(t)?'编辑':'详情'}
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`删除 TLS ${t.name}`}
                      onClick={()=>setRemoveTls(t)}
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
            <div className="flex flex-wrap items-center gap-2"><Button variant="outline" size="sm" onClick={()=>setDrawerType('import')}>粘贴批量导入</Button><Button size="sm" onClick={() => openEgressDrawer()}>
              <Plus className="h-3.5 w-3.5" /> 新建代理出口
            </Button></div>
          </div>

          <Card className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-sm font-semibold">入口 → 出口链路视图</h2>{returnToInbound&&<Button variant="ghost" size="sm" onClick={()=>{setTab('inbounds');setReturnToInbound(false)}}>返回入站代理</Button>}</div>
            {inbounds.length===0?<EmptyState title="暂无链路"/>:<>
              <Select aria-label="当前入站" value={topologyId&&inbounds.some(i=>i.id===topologyId)?String(topologyId):String(inbounds[0].id)} onChange={e=>setTopologyId(Number(e.target.value))}>
                {inbounds.map(ib=><option key={ib.id} value={ib.id}>{ib.tag}</option>)}
              </Select>
              {(() => {
                const selected = inbounds.find(i=>i.id===topologyId)||inbounds[0]
                const {labels,active} = trace(selected)
                return <ol aria-label={selected.tag+' 链路方向'} className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2.5 text-xs">
                  {labels.map((l,i)=><li key={i} className="flex items-center gap-2">{i>0&&axis(active)}<span className="break-all rounded border border-border bg-card px-2.5 py-1 font-medium">{l}</span></li>)}
                </ol>
              })()}
            </>}
          </Card>

          <Card className="space-y-2 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-sm font-semibold">配置同步状态</h2><Button size="sm" variant="outline" disabled={syncBusy} onClick={refreshSync}>读取同步状态</Button></div>
            <ul className="grid gap-2 text-sm sm:grid-cols-2">
              {[{id:0,name:'面板本机'},...servers].map(server=>{
                const state=syncState[String(server.id)]?.state
                return <li key={server.id} className="flex justify-between gap-2 rounded border px-3 py-2"><span>{server.name}</span><span>{state==='pending'?'待下发':state==='running'?'下发中':state==='ok'?'已同步':state==='failed'?'下发失败':'暂无同步记录'}</span></li>
              })}
            </ul>
          </Card>
          {egresses.length>0 && <div className="flex flex-wrap items-center gap-3 text-sm"><label className="flex items-center gap-2"><Checkbox checked={egresses.every(eg=>selectedEgressIds.includes(eg.id))} onCheckedChange={on=>setSelectedEgressIds(on?egresses.map(eg=>eg.id):[])}/>全选出口</label>{selectedEgressIds.length>0&&<><Button size="sm" variant="ghost" onClick={()=>setSelectedEgressIds([])}>清除出口选择</Button><Button size="sm" variant="outline" onClick={()=>askBatch('egress-remove',selectedEgressIds)}>删除所选出口（{selectedEgressIds.length}）</Button></>}</div>}
          {egresses.length > 0 && (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {egresses.map((eg) => (
                <Card key={eg.id} className="flex flex-wrap items-center justify-between gap-3 p-4 text-xs">
                  <Checkbox aria-label={`选择出口 ${eg.name}`} checked={selectedEgressIds.includes(eg.id)} onCheckedChange={on=>setSelectedEgressIds(prev=>on?[...prev,eg.id]:prev.filter(id=>id!==eg.id))}/>
                  <div className="min-w-0 flex-1 break-all">
                    <div className="font-semibold text-sm">{eg.name}</div>
                    <div className="text-muted-foreground font-mono">
                      {eg.type}://{eg.host}:{eg.port}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button variant="outline" size="sm" onClick={()=>openEgressDrawer(eg)}>编辑</Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label={`${eg.name} 更多操作`}><MoreHorizontal className="h-4 w-4"/></Button></DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={async()=>{
                          try {
                            const result=await apiPost<{ok:boolean;latency_ms?:number}>(`/api/admin/sb/egresses/${eg.id}/test`,{})
                            if(result?.ok===true) toast.success(`出口连通正常${typeof result.latency_ms==='number'?`（${result.latency_ms} 毫秒）`:''}`)
                            else toast.error('出口连通检测未通过。')
                          }catch{toast.error('无法完成出口连通检测。')}
                        }}>连通检测</DropdownMenuItem>
                        <DropdownMenuItem onSelect={async()=>{
                          try {
                            const cloned=await apiPost<{id:number}>(`/api/admin/sb/egresses/${eg.id}/clone`,{})
                            if(!cloned?.id) return toast.error('未确认克隆结果，请刷新列表核对。')
                            toast.success('已克隆出口代理')
                            await load()
                          }catch{toast.error('克隆失败。')}
                        }}>克隆</DropdownMenuItem>
                        <DropdownMenuSeparator/>
                        <DropdownMenuItem destructive onSelect={()=>askBatch('egress-remove',[eg.id])}>删除</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>

        {/* 4. 配置预览 */}
        <TabsContent value="preview">
          <Card className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-xs text-muted-foreground">预览服务器<Select aria-label="预览服务器" value={previewServer} onChange={e=>setPreviewServer(Number(e.target.value))}><option value="0">面板本机</option>{servers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</Select></label>
              <Button variant="outline" size="sm" disabled={previewBusy} onClick={runPreviewCheck}>校验所选服务器</Button>
              <Button variant="outline" size="sm" onClick={loadPreview}>
                <RefreshCw className="h-3.5 w-3.5" /> 重新生成
              </Button>
            </div>
            {previewCheck&&<div role="status" className="space-y-1 text-sm"><p>{previewCheck.stage==='no-binary'?'只完成结构检查，未执行 sing-box 校验。':previewCheck.ok?'所选服务器配置校验通过。':'所选服务器配置未通过校验。'}</p>{previewCheck.warnings?.map((warning,i)=><p key={i}>{warning}</p>)}</div>}
            <p className="text-xs text-muted-foreground">用于查看配置结构，凭据和密钥字段已隐藏。</p>
            <pre className="max-h-[65dvh] overflow-auto rounded-md bg-muted p-3 font-mono text-xs leading-relaxed">
              {previewJson}
            </pre>
          </Card>
        </TabsContent>
      </Tabs>

      <ConfirmDialog open={!!removeTls} onOpenChange={o=>{if(!o&&!submitLock.current)setRemoveTls(null)}} title={`确认删除 TLS「${removeTls?.name||''}」？`} description="已被入站引用的 TLS 配置不会删除。" confirmText="确认删除" destructive loading={saving} onConfirm={async()=>{
        if(!removeTls||submitLock.current)return
        submitLock.current=true;setSaving(true)
        try{await apiDelete(`/api/admin/sb/tls/${removeTls.id}`);setRemoveTls(null);toast.success('已删除 TLS 配置');await load()}
        catch{toast.error('删除失败，请检查是否仍被入站引用。')}
        finally{submitLock.current=false;setSaving(false)}
      }}/>
      <ConfirmDialog open={rebuildConfirm} onOpenChange={open=>{if(!submitLock.current)setRebuildConfirm(open)}} title="确认重建并下发全量配置？" description="此操作影响所有已纳管服务器，可能短暂影响连接。" confirmText="确认重建" loading={rebuildBusy} onConfirm={triggerRebuild}/>
      <ConfirmDialog open={removeIds.length>0} onOpenChange={o=>{if(!o&&!batchLock.current)setRemoveIds([])}} destructive={batchAction.endsWith('remove')} loading={removing}
        title={`确认${batchAction==='enable'?'启用':batchAction==='disable'?'停用':'删除'} ${removeIds.length} 个${batchAction==='egress-remove'?'代理出口':'入站'}？`}
        description={batchAction==='egress-remove'?'正在被入站使用的出口不会删除。':'此操作可能影响所选入站关联的节点或中转，包括其他筛选结果中的选项。'}
        onConfirm={async()=>{
          if(batchLock.current)return
          batchLock.current=true;setRemoving(true)
          const failed:number[]=[]
          const egress=batchAction==='egress-remove'
          const deleting=batchAction.endsWith('remove')
          try{
            for (const id of removeIds) {
              try{
                const path=`/api/admin/sb/${egress?'egresses':'inbounds'}/${id}`
                if(deleting) await apiDelete(path)
                else await apiPut(path,{enabled:batchAction==='enable'})
              }catch{failed.push(id)}
            }
            if(failed.length)toast.error(`已处理 ${removeIds.length-failed.length} 项，失败 ${failed.length} 项。`)
            else toast.success(`已处理 ${removeIds.length} 项`)
            const selection=egress?setSelectedEgressIds:setSelectedIds
            selection(prev=>prev.filter(id=>!removeIds.includes(id)||failed.includes(id)))
            setRemoveIds([]);await load()
          }finally{batchLock.current=false;setRemoving(false)}
        }}/>
      <Sheet open={drawerType !== null} onOpenChange={o=>{if(!o&&!importLock.current)closeDrawer()}}>
        <SheetContent size="lg">
          {drawerType === 'inbound' && (
            <>
              <SheetHeader>
                <SheetTitle>{inForm.id ? `编辑入站：${inForm.tag}` : '新建入站代理'}</SheetTitle>
                <SheetDescription>按协议条件显示对应传输、TLS、Realm 与出口配置</SheetDescription>
              </SheetHeader>
              <SheetBody className="space-y-4">
                {renderInboundFields()}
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
                      readOnly={!!tlsForm.id&&!tlsEditable(tlsForm as SbTls)}
                      value={tlsForm.name || ''}
                      onChange={(e) => setTlsForm({ ...tlsForm, name: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label htmlFor="tl-sni">SNI / 目标域名</Label>
                    <Input
                      id="tl-sni"
                      readOnly={!!tlsForm.id&&!tlsEditable(tlsForm as SbTls)}
                      value={tlsForm.server_name || ''}
                      onChange={(e) => setTlsForm({ ...tlsForm, server_name: e.target.value })}
                    />
                  </div>
                </div>

                {tlsForm.id&&!tlsEditable(tlsForm as SbTls)?<p className="text-sm">这是旧版或高级 TLS 配置。此处只读，避免保存时覆盖现有密钥或自定义参数。</p>:<>
                  <label className="grid gap-1 text-sm">配置归属<Select value={tlsForm.server_id||0} onChange={e=>setTlsForm(x=>({...x,server_id:Number(e.target.value)}))}><option value={0}>全局共享</option>{servers.map(server=><option key={server.id} value={server.id}>{server.name}</option>)}</Select></label>
                  <label className="grid gap-1 text-sm">选择证书中心证书<Select value={tlsForm.cert_id||0} onChange={e=>setTlsForm(x=>({...x,cert_id:Number(e.target.value)}))}><option value={0}>请选择托管证书</option>{certs.filter(c=>!c.decrypt_failed&&c.status!=='expired').map(c=><option key={c.id} value={c.id}>{c.name} ({c.domain})</option>)}</Select></label>
                  <p className="text-sm">保留系统证书验证。{tlsForm.ech_enabled?'已启用 ECH；保存时保留现有服务端密钥。':''}</p>
                </>}
              </SheetBody>
              <SheetFooter>
                <Button variant="outline" onClick={() => setDrawerType(null)}>
                  取消
                </Button>
                <Button onClick={saveTls} disabled={saving||!!tlsForm.id&&!tlsEditable(tlsForm as SbTls)}>
                  {saving ? '保存中…' : '保存 TLS'}
                </Button>
              </SheetFooter>
            </>
          )}

          {drawerType === 'import' && <>
            <SheetHeader><SheetTitle>粘贴导入代理出口</SheetTitle><SheetDescription>先解析，再核对类型和名称。未通过解析的行不会导入。</SheetDescription></SheetHeader>
            <SheetBody className="space-y-3">
              <label className="grid gap-1.5 text-sm">代理出口链接或地址列表<Textarea value={importText} disabled={importBusy} autoComplete="off" onChange={e=>{setImportText(e.target.value);setImportPreview(null)}}/></label>
              <Button variant="outline" disabled={importBusy||!importText.trim()} onClick={parseEgress}>解析</Button>
              {importPreview?.errors.map(x=><p key={x.line} className="text-sm">第 {x.line} 行：无法解析</p>)}
              {!!importPreview?.truncated&&<p className="text-sm">超出的 {importPreview.truncated} 行未解析，请另行导入。</p>}
              {importPreview?.items.map((item,index)=><div key={index} className="space-y-1 rounded-md border p-3 text-sm"><label className="grid gap-1.5">出口名称 · 第 {index+1} 项<Input disabled={importBusy} value={item.name} onChange={e=>setImportPreview(prev=>prev&&({...prev,items:prev.items.map((x,i)=>i===index?{...x,name:e.target.value}:x)}))}/></label><p className="break-all">{item.type}{item.type_guessed?'（推断）':''} · {item.host}:{item.port}{item.tls_enabled?' · TLS':''}</p></div>)}
            </SheetBody>
            <SheetFooter><Button variant="outline" disabled={importBusy} onClick={closeDrawer}>取消</Button><Button disabled={importBusy||!importPreview?.items.length} onClick={importEgress}>确认导入 {importPreview?.items.length||0} 条</Button></SheetFooter>
          </>}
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
                      onChange={(e) => setEgForm({ ...egForm, type: e.target.value, ...(e.target.value==='http'?{udp_mode:egForm.udp_mode==='passthrough'?'':egForm.udp_mode}:{tls_enabled:false,tls_insecure:false}) })}
                    >
                      <option value="socks">SOCKS5</option>
                      <option value="http">HTTP</option>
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
                      min={1}
                      max={65535}
                      value={egForm.port ?? ''}
                      onChange={(e) => setEgForm({ ...egForm, port: e.target.value === '' ? undefined : Number(e.target.value) })}
                    />
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="grid gap-1.5 text-sm">用户名<Input value={egForm.username||''} onChange={e=>setEgForm(f=>({...f,username:e.target.value}))} autoComplete="off"/></label>
                  <label className="grid gap-1.5 text-sm">密码<Input type="password" value={egForm.password||''} onChange={e=>setEgForm(f=>({...f,password:e.target.value}))} autoComplete="new-password"/></label>
                  <label className="grid gap-1.5 text-sm">UDP 策略<Select value={egForm.udp_mode||''} onChange={e=>setEgForm(f=>({...f,udp_mode:e.target.value}))}><option value="">自动（按类型）</option>{egForm.type==='socks'&&<option value="passthrough">透传</option>}<option value="block">阻断 UDP</option></Select></label>
                  <label className="grid gap-1.5 text-sm">连接超时（毫秒）<Input type="number" min={0} max={60000} placeholder="0 使用默认" value={egForm.connect_timeout_ms??''} onChange={e=>setEgForm(f=>({...f,connect_timeout_ms:e.target.value===''?undefined:Number(e.target.value)}))}/></label>
                  {egForm.type==='http'&&<>
                    <div className="flex items-center justify-between gap-2 text-sm">TLS 加密<Switch aria-label="TLS 加密" checked={!!egForm.tls_enabled} onCheckedChange={tls_enabled=>setEgForm(f=>({...f,tls_enabled,...(!tls_enabled?{tls_insecure:false}:{} )}))}/></div>
                    {egForm.tls_enabled&&<>
                      <label className="grid gap-1.5 text-sm">SNI<Input value={egForm.sni||''} onChange={e=>setEgForm(f=>({...f,sni:e.target.value}))}/></label>
                      <label className="grid gap-1.5 text-sm">信任证书<Select value={egForm.tls_cert_id||0} onChange={e=>setEgForm(f=>({...f,tls_cert_id:Number(e.target.value)}))}><option value="0">系统信任库</option>{certs.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</Select></label>
                      {egForm.tls_insecure&&<div className="space-y-1 text-xs"><p>此出口当前跳过 TLS 验证。可恢复验证后保存。</p><Button size="sm" variant="outline" onClick={()=>setEgForm(f=>({...f,tls_insecure:false}))}>恢复证书验证</Button></div>}
                    </>}
                  </>}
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
