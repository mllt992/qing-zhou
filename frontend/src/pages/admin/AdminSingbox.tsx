import { AdminPortCheck } from '@/components/shared/AdminPortCheck'
import { safeMachineFailure } from './machineFailure'
import { ArrowUp, ArrowDown } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Workflow,
  CheckCircle2,
  CircleAlert,
  Compass,
  Copy,
  Edit3,
  MoreHorizontal,
  Plus,
  RefreshCw,
  RadioTower,
  Stethoscope,
  ShieldCheck,
  Trash2,
} from 'lucide-react'
import { apiDelete, apiGet, apiGetRaw, apiList, apiPost, apiPut } from '@/api'
import { useToast } from '@/contexts/ToastContext'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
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
import { NodePathDialog } from '@/components/shared/NodePathDialog'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/EmptyState'

function InboundTlsWarning({ warning, tag }: { warning?: string; tag?: string }) {
  if (!warning) return null
  return <Dialog>
    <DialogTrigger asChild>
      <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0 text-amber-700 dark:text-amber-400" aria-label={tag ? `查看 ${tag} 的 TLS 警告` : '查看 TLS 警告'}>
        <CircleAlert aria-hidden="true" className="size-4" />
      </Button>
    </DialogTrigger>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>TLS 警告</DialogTitle>
        <DialogDescription className="whitespace-pre-wrap [overflow-wrap:anywhere]">{warning}</DialogDescription>
      </DialogHeader>
    </DialogContent>
  </Dialog>
}

interface SbInbound {
  revision?: number
  id: number
  tag: string
  type: string
  listen?: string
  options?: string | Record<string, unknown>
  account_count?: number
  credential_count?: number
  user_count?: number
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

const inboundOptions = (raw: SbInbound['options']) => typeof raw === 'string' ? readOptions(raw) : raw && !Array.isArray(raw) ? readOptions(JSON.stringify(raw)) : {}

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
  ech_config?: string
  ech_public_name?: string
  insecure?: boolean
  cert_info?: { expired?: boolean; expiring?: boolean; days_left?: number }
}

interface SbEgress {
  id: number
  name: string
  type: string
  host?: string
  port?: number
  username?: string
  udp_mode?: string
  udp_mode_effective?: string
  connect_timeout_effective_ms?: number
  inbound_count?: number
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
  const lastRepairNotice = useRef('')
  const [tlsList, setTlsList] = useState<SbTls[]>([])
  const [egresses, setEgresses] = useState<SbEgress[]>([])
  const [servers, setServers] = useState<any[]>([])
  const [certs, setCerts] = useState<any[]>([])
  const [previewJson, setPreviewJson] = useState('')
  const [previewServer, setPreviewServer] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadFailures, setLoadFailures] = useState<string[]>([])
  const loadEpoch = useRef(0)
  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const [showEgressDetails,setShowEgressDetails]=useState(false)
  const [egressChecks,setEgressChecks]=useState<Record<number,string>>({})
  const hiddenEndpoint = (value?: string) => value ? (showEgressDetails ? value : '••••') : '—'
  const [topologyId,setTopologyId] = useState<number | null>(null)
  const [pathInboundID, setPathInboundID] = useState<number | null>(null)
  const pathTrigger = useRef<HTMLButtonElement | null>(null)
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
  const askBatch = (action: BatchAction, ids: number[]) => { setBatchAction(action); setRemoveIds(action.endsWith('remove') ? [...new Set(ids)] : ids) }
  const closeDrawer = () => { if(egressSaveLock.current)return; egressEpoch.current++; setEgressAddress(''); setEgressParsing(false); setEgForm({}); setImportText(''); setImportPreview(null); clearEchPreview(); setDrawerType(null) }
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
  const [tlsCreate, setTlsCreate] = useState<'managed'|'reality'|'selfsigned'>('managed')
  const [tlsNewCert, setTlsNewCert] = useState<{ id:number; sni:string }|null>(null)
  const [replacementShortIds, setReplacementShortIds] = useState('')
  const [echName, setEchName] = useState('')
  const [echPreview,setEchPreview]=useState<{name:string;config:string;token:string}>()
  const [echBusy,setEchBusy]=useState(false)
  const echEpoch=useRef(0)
  const clearEchPreview=()=>{echEpoch.current++;setEchPreview(undefined);setEchBusy(false)}
  const previewECH=async()=>{
    const name=echName.trim()
    if(!name||echBusy)return
    const epoch=++echEpoch.current
    setEchBusy(true);setEchPreview(undefined)
    try{
      const out=await apiPost<{public_name:string;config_base64:string;key_token:string}>('/api/admin/sb/tls/ech-keygen',{public_name:name})
      if(epoch!==echEpoch.current)return
      if (!out?.config_base64 || !out.key_token || out.public_name !== name) throw new Error('未收到与当前名称匹配的 ECH 公共配置')
      setEchPreview({name,config:out.config_base64,token:out.key_token})
    }catch(e:unknown){if(epoch===echEpoch.current)toast.error(e instanceof Error?e.message:'生成 ECH 预览失败')}
    finally{if(epoch===echEpoch.current)setEchBusy(false)}
  }
  const [tlsImport, setTlsImport] = useState(false)
  const [tlsPemFiles, setTlsPemFiles] = useState<{ cert?:File; key?:File }>({})
  const [tlsQuery, setTlsQuery] = useState('')
  const [tlsAdvanced, setTlsAdvanced] = useState({ alpn:'', min:'', max:'', fingerprint:'', handshake:'', port:'443' })
  const [egForm, setEgForm] = useState<Partial<SbEgress>>({})
  const [saving, setSaving] = useState(false)
  const [inOptions, setInOptions] = useState<Record<string, any>>({})
  const [localManaged, setLocalManaged] = useState<boolean>()
  const [observedVersions, setObservedVersions] = useState<Record<number, string>>({})
  const [realmMinimum, setRealmMinimum] = useState('1.14.0')


  const load = async () => {
    const revision = ++loadEpoch.current
    setLoading(true)
    const [iRes, tRes, eRes, sRes, cRes, versionRes] = await Promise.allSettled([
      apiList<SbInbound>('/api/admin/sb/inbounds'),
      apiList<SbTls>('/api/admin/sb/tls'),
      apiList<SbEgress>('/api/admin/sb/egresses'),
      apiList<any>('/api/admin/servers'),
      apiList<any>('/api/admin/certs'),
      apiGet<{ local_managed?: boolean; nodes: { server_id: number; version: string }[]; realm_min_version?: string }>('/api/admin/nodes/singbox'),
    ])
    if (revision !== loadEpoch.current) return
    const failed: string[] = []
    if (iRes.status === 'fulfilled') {
      setInbounds(iRes.value)
      const repairs = iRes.value.filter(item => !item.enabled && item.repair_note?.includes('证书路径'))
      const key = repairs.map(item => item.id).sort((a, b) => a - b).join(',')
      if (key && lastRepairNotice.current !== key) {
        toast.warning(`${repairs.length} 个入站的证书路径不可用，已停用。请核对标有“需修复”的入站。`)
      }
      lastRepairNotice.current = key
    } else failed.push('入站代理')
    if (tRes.status === 'fulfilled') setTlsList(tRes.value)
    else failed.push('TLS 配置')
    if (eRes.status === 'fulfilled') setEgresses(eRes.value)
    else failed.push('代理出口')
    if (sRes.status === 'fulfilled') setServers(sRes.value)
    else failed.push('服务器')
    if (cRes.status === 'fulfilled') setCerts(cRes.value)
    else failed.push('证书中心')
    if (versionRes.status === 'fulfilled') {
      setLocalManaged(versionRes.value?.local_managed)
      setObservedVersions(Object.fromEntries((versionRes.value?.nodes || []).map(n => [n.server_id, n.version])))
      setRealmMinimum(versionRes.value?.realm_min_version || '1.14.0')
    } else {
      setLocalManaged(undefined)
      setObservedVersions({})
      failed.push('节点版本')
    }
    setLoadFailures(failed)
    setLoading(false)
  }

  useEffect(() => {
    void load()
    return () => { loadEpoch.current++ }
  }, [])

  const previewEpoch=useRef(0)
  const [previewCheck,setPreviewCheck]=useState<{ok:boolean;stage?:string;warnings?:string[]}|null>(null)
  const [previewBusy,setPreviewBusy]=useState(false)
  const [rebuildConfirm,setRebuildConfirm]=useState(false)
  const [rebuildBusy,setRebuildBusy]=useState(false)
  const [resyncTarget,setResyncTarget]=useState<number|null>(null)
  const [canaryTarget,setCanaryTarget]=useState<number|null>(null)
  const [checking,setChecking]=useState(false)
  const [reports,setReports]=useState<Record<number,{status:string;message:string}>>({})
  const [resyncBusy,setResyncBusy]=useState(false)
  const [removeTls,setRemoveTls]=useState<SbTls|null>(null)
  const [syncState,setSyncState]=useState<Record<string,{state?:string;at?:number;error?:string}>>({})
  const [syncBusy,setSyncBusy]=useState(false)
  const [syncUnavailable,setSyncUnavailable]=useState(false)
  const syncLock=useRef(false)
  const refreshSync = async () => {
    if(syncLock.current)return
    syncLock.current=true;setSyncBusy(true)
    try{
      setSyncState(await apiGet<Record<string,{state?:string;at?:number;error?:string}>>('/api/admin/sb/sync-status')||{})
      setSyncUnavailable(false)
    }
    catch{setSyncUnavailable(true)}
    finally{syncLock.current=false;setSyncBusy(false)}
  }
  useEffect(()=>{if(tab==='topology')void refreshSync()},[tab])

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

  const [chainSource,setChainSource]=useState<SbInbound|null>(null)
  const [chainLanding,setChainLanding]=useState<SbInbound|null>(null)
  const [chainReview,setChainReview]=useState(false)
  const eligibleSource=(item:SbInbound)=>item.enabled&&!item.upstream_inbound_id&&!item.egress_id&&!item.repair_note&&!item.upstream_broken
  const attachChain=async(source:SbInbound,landing:SbInbound)=>{
    const latest=await apiList<SbInbound>('/api/admin/sb/inbounds')
    const from=latest.find(item=>item.id===source.id)
    const target=latest.find(item=>item.id===landing.id)
    if(from?.upstream_inbound_id===landing.id&&!from.egress_id)return
    if(!from||!eligibleSource(from)||!target?.enabled||target.type==='mixed'||target.upstream_inbound_id||target.egress_id||target.repair_note||target.id===from.id)throw new Error()
    const saved=await apiPut<SbInbound>(`/api/admin/sb/inbounds/${from.id}/landing`,{upstream_inbound_id:target.id})
    if(saved?.id!==from.id||saved.upstream_inbound_id!==target.id)throw new Error()
  }

  const [inboundConflict,setInboundConflict]=useState(false)
  const preferredServer = inboundScope ?? (localManaged === false ? servers.find(s => s.id > 0 && s.enabled !== false)?.id : undefined) ?? 0
  const openInboundDrawer = (item?: SbInbound, groupServer = preferredServer) => {
    setInboundConflict(false)
    setChainSource(null);setChainLanding(null);setChainReview(false)
    setInOptions(item ? inboundOptions(item.options) : { flow: 'xtls-rprx-vision' })
    setInForm(
      item
        ? { ...item }
        : {
            tag: '',
            type: 'vless',
            listen_port: 443,
            enabled: true,
            server_id: groupServer,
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

  const openChain=(item:SbInbound)=>{
    if(!eligibleSource(item))return
    openInboundDrawer(undefined,item.server_id||0)
    setChainSource(item)
    setInForm(draft=>({...draft,tag:item.tag+'-landing',enabled:false}))
  }
  const tlsSni=(item:SbTls)=>String(readOptions(item.server_json).server_name||item.server_name||'')
  const tlsEditable=(item:SbTls)=>{
    if(item.mode!=='tls')return false
    const srv=readOptions(item.server_json),cli=readOptions(item.client_json)
    if(srv.enabled!==true||cli.insecure===true||cli.utls?.enabled===false)return false
    const inline=!item.cert_id && typeof srv.certificate==='string' && !!srv.certificate
    if(!item.cert_id&&!inline)return false
    return Object.keys(srv).every(k=>['enabled','server_name','alpn','min_version','max_version','ech',...(inline?['certificate','key']:[])].includes(k)) &&
      Object.keys(cli).every(k=>['insecure','utls','ech'].includes(k))
  }
  const basicReality = (item:Partial<SbTls>) => {
    const srv=readOptions(item.server_json), cli=readOptions(item.client_json)
    return item.mode==='reality' && !!item.id && srv.reality?.enabled===true &&
      !!srv.reality?.handshake?.server && Object.keys(srv.reality.handshake).every(k=>k==='server'||k==='server_port') &&
      cli.insecure!==true && cli.utls?.enabled!==false && Object.keys(cli.utls||{}).every(k=>k==='enabled'||k==='fingerprint')
  }
  const openTlsDrawer = (item?: SbTls, scope=0, clone=false) => {
    setTlsCreate('managed');setTlsNewCert(null);setTlsImport(false);setTlsPemFiles({})
    const srv=readOptions(item?.server_json),cli=readOptions(item?.client_json)
    setReplacementShortIds('')
    clearEchPreview()
    setEchName(clone?'':item?.ech_public_name||'')
    setTlsAdvanced({
      alpn:Array.isArray(srv.alpn)?srv.alpn.join(', '):'', min:srv.min_version||'', max:srv.max_version||'',
      fingerprint:cli.utls?.fingerprint||'', handshake:srv.reality?.handshake?.server||'', port:String(srv.reality?.handshake?.server_port||443),
    })
    setTlsForm(item?{...item,server_name:tlsSni(item),...(clone?{id:undefined,name:item.name+' 副本'}:{})}:{name:'',mode:'tls',server_name:'',ech_enabled:false,server_id:scope})
    setDrawerType('tls')
  }
  const changeTls = (key:keyof typeof tlsAdvanced, value:string) => setTlsAdvanced(a=>({...a,[key]:value}))
  const tlsCanEdit = (item:Partial<SbTls>) => !item.id || tlsEditable(item as SbTls) || basicReality(item)
  const tlsScopes = [0,...servers.map(s=>Number(s.id)).filter(id=>id>0),...tlsList.map(t=>t.server_id||0)]
  const tlsOwner = (id:number) => id===0?'全局共享 / 本机':servers.find(s=>s.id===id)?.name || `服务器 #${id}`
  const matchedTls = tlsList.filter(t=>[t.name,tlsSni(t),tlsOwner(t.server_id||0)].some(v=>String(v).toLowerCase().includes(tlsQuery.trim().toLowerCase())))
  const moveTls = async (a:number,b:number) => {
    if(submitLock.current||tlsQuery.trim())return
    const selected=tlsList.find(t=>t.id===a)
    if(!selected)return
    const server_id=selected.server_id||0
    const previous_ids=tlsList.filter(t=>(t.server_id||0)===server_id).map(t=>t.id)
    const i=previous_ids.indexOf(a),j=previous_ids.indexOf(b)
    if(i<0||j<0)return
    const ids=[...previous_ids]
    ;[ids[i],ids[j]]=[ids[j],ids[i]]
    submitLock.current=true;setSaving(true)
    try {
      const response=await apiPost<{count:number}>('/api/admin/sb/tls/reorder',{server_id,previous_ids,ids})
      if(response?.count!==ids.length)throw new Error('排序未确认')
      await load()
      toast.success('TLS 排序已保存')
    }
    catch (e) {toast.error(e instanceof Error ? e.message : 'TLS 排序保存失败')}
    finally {submitLock.current=false;setSaving(false)}
  }

  const [egressAddress,setEgressAddress]=useState('')
  const [egressParsing,setEgressParsing]=useState(false)
  const egressEpoch=useRef(0)
  const egressSaveLock=useRef(false)
  const openEgressDrawer = (item?: SbEgress) => {
    egressEpoch.current++
    setEgressParsing(false)
    setEgressAddress('')
    setEgForm(item ? { ...item } : { name: '', type: 'socks', host: '', port: 1080 })
    setDrawerType('egress')
  }
  // Parse only; the admin reviews the preview and explicitly saves it.
  const parseSingleEgress = async () => {
    const text=egressAddress.trim()
    if(!text||egressParsing||/[\r\n]/.test(text))return
    const request=++egressEpoch.current
    setEgressParsing(true)
    try {
      const response=await apiPost<EgressParse>('/api/admin/sb/egresses/parse',{text})
      if(request!==egressEpoch.current)return
      const item=response?.items?.[0]
      if(response?.items?.length!==1||response?.errors?.length||!item?.host||!item.port||!['http','socks'].includes(item.type))throw new Error()
      setEgForm(previous=>({...previous,name:previous.name||item.name,type:item.type,host:item.host,port:item.port,
        username:item.username||'',password:item.password||'',tls_enabled:!!item.tls_enabled,sni:item.sni||'',
        tls_cert_id:0,tls_insecure:false,udp_mode:item.type==='http'&&previous.udp_mode==='passthrough'?'':previous.udp_mode}))
      setEgressAddress('')
      toast.success(item.type_guessed?'已按地址推断类型，请核对后保存。':'已填入表单，请核对后保存。')
    }catch{if(request===egressEpoch.current)toast.error('未能解析这条地址。')}
    finally{if(request===egressEpoch.current)setEgressParsing(false)}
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
  const inboundSaveLock=useRef(false)
  const saveInbound = async () => {
    if(inboundSaveLock.current||inboundConflict)return
    if(chainReview)return
    if(chainSource&&chainLanding){
      if(inboundSaveLock.current)return
      inboundSaveLock.current=true;setSaving(true)
      try{
        await attachChain(chainSource,chainLanding)
        toast.success('落地已串联，等待配置同步。')
        setChainSource(null);setChainLanding(null);setDrawerType(null);await load()
      }catch{toast.error('落地已经保存；未确认串联。请核对入站状态后重试。')}
      finally{inboundSaveLock.current=false;setSaving(false)}
      return
    }
    if(chainSource&&(!inForm.enabled||inForm.type==='mixed'||inForm.upstream_inbound_id||inForm.egress_id))return toast.error('新落地须明确启用、使用支持的协议，且不得绑定其他出口。')
    const tag = inForm.tag?.trim()
    if (!tag || /\s/.test(tag)) return toast.error('入站标识必填，不能包含空格。')
    if (!Number.isInteger(inForm.listen_port) || inForm.listen_port! < 1 || inForm.listen_port! > 65535) return toast.error('监听端口须为 1–65535。')
    if (inForm.type === 'hysteria2' && inOptions.realm) {
      if (!realmAllowed && (!inForm.id || !inbounds.some(row=>row.id===inForm.id&&row.server_id===inForm.server_id&&JSON.stringify(inboundOptions(row.options).realm)===JSON.stringify(inOptions.realm)))) return toast.error('请先核对所属服务器的 sing-box 版本。')
      if (!String(inOptions.realm.server_url || '').trim() || !String(inOptions.realm.realm_id || '').trim()) return toast.error('启用 Realm 时必须填写服务地址和 Realm ID。')
    }
    if (inForm.type === 'hysteria2' && inOptions.obfs?.type && !inOptions.obfs.password) return toast.error('启用混淆时必须填写混淆密码。')
    const original=inbounds.find(row=>row.id===inForm.id)
    const optionsUnchanged=!!original&&JSON.stringify(inboundOptions(original.options))===JSON.stringify(inOptions)
    const payload = {
      ...(inForm.id&&inForm.revision?{revision:inForm.revision}:{}),
      tag, type: inForm.type, server_id: inForm.server_id || 0,
      listen: inForm.listen || '::', listen_port: inForm.listen_port, enabled: inForm.enabled !== false,
      tls_id: inForm.type === 'shadowsocks' ? 0 : inForm.tls_id || 0,
      upstream_inbound_id: inForm.upstream_inbound_id || 0, egress_id: inForm.egress_id || 0,
      ...(!optionsUnchanged?{options:JSON.stringify(normalizeInboundOptions(inForm.type || '', inOptions))}:{}),
    }
    inboundSaveLock.current=true;setSaving(true)
    try {
      const result=inForm.id?await apiPut<SbInbound>(`/api/admin/sb/inbounds/${inForm.id}`,payload):await apiPost<SbInbound>('/api/admin/sb/inbounds',payload)
      if(!result?.id||(inForm.id&&result.id!==inForm.id)){if(chainSource)setChainReview(true);return toast.error('未确认入站保存结果，请刷新列表核对。')}
      if(chainSource){setChainLanding(result);toast.success('新落地已保存。确认串联后才会修改原入站。');return}
      toast.success(inForm.id ? '入站配置已更新' : '入站配置已创建')
      setDrawerType(null)
      await load()
    } catch (e: any) {
      if(inForm.id&&(e?.status===409||e?.status===428))setInboundConflict(true)
      if(chainSource)setChainReview(true)
      toast.error(chainSource?'创建状态未确认，请回列表核对，避免重复创建。':e?.message||'保存失败')
    } finally {
      inboundSaveLock.current=false;setSaving(false)
    }
  }
  const saveTls = async () => {
    if(submitLock.current || echBusy)return
    if(!tlsCanEdit(tlsForm)){
      if(!tlsForm.id||!tlsForm.name?.trim())return toast.error('请填写配置名称。')
      submitLock.current=true;setSaving(true)
      try {
        const result=await apiPut<{id:number}>(`/api/admin/sb/tls/${tlsForm.id}/name`,{name:tlsForm.name.trim()})
        if(result?.id!==tlsForm.id)throw new Error()
        setDrawerType(null);await load();toast.success('TLS 配置名称已更新')
      }catch{toast.error('TLS 配置名称更新失败')}
      finally{submitLock.current=false;setSaving(false)}
      return
    }
    if(!tlsForm.name?.trim()||!tlsForm.server_name?.trim()) return toast.error('请填写 TLS 名称与 SNI。')
    const reality=basicReality(tlsForm)||(!tlsForm.id&&tlsCreate==='reality'), self=!tlsForm.id&&tlsCreate==='selfsigned', port=Number(tlsAdvanced.port)
    const alpn=tlsAdvanced.alpn.split(',').map(x=>x.trim()).filter(Boolean)
    const shortIds=reality&&replacementShortIds.trim()?replacementShortIds.trim().split(/[\s,]+/):[]
    if(shortIds.length>16||shortIds.some(id=>!/^(?:[0-9a-fA-F]{2}){1,8}$/.test(id))||new Set(shortIds.map(id=>id.toLowerCase())).size!==shortIds.length)return toast.error('Short ID 须为 2–16 位偶数长度的十六进制字符，每项唯一，最多 16 项。')

    const inline=!!tlsForm.id&&!tlsForm.cert_id&&tlsForm.mode==='tls'
    if(inline&&!tlsImport&&tlsForm.server_name.trim()!==String(readOptions(tlsForm.server_json).server_name||''))return toast.error('保留原内联证书时不能更改 SNI。')
    const echChanged=echName.trim()!==(tlsForm.ech_public_name||'')
    if(!reality&&tlsForm.ech_enabled&&(tlsAdvanced.max==='1.2'||(!tlsForm.ech_public_name&&!echName.trim())))return toast.error('启用 ECH 需要公开名称及 TLS 1.3。')

    if(reality&&((!!tlsForm.id&&!tlsAdvanced.handshake.trim())||!Number.isInteger(port)||port<1||port>65535))return toast.error('请检查握手目标和端口。')
    if(!reality) {
      const selected=certs.find(c=>c.id===tlsForm.cert_id)
      if(!self&&!inline&&!tlsImport&&(!selected||selected.decrypt_failed||selected.status==='expired'))return toast.error('请选择有效且可读取的证书。')
      if(tlsAdvanced.min&&tlsAdvanced.max&&Number(tlsAdvanced.min)>Number(tlsAdvanced.max))return toast.error('最低 TLS 版本不能高于最高版本。')
    }
    const base={ name:tlsForm.name.trim(),server_name:tlsForm.server_name.trim(),server_id:tlsForm.server_id||0,fingerprint:tlsAdvanced.fingerprint.trim() }
    const payload=reality?{...base,handshake_server:tlsAdvanced.handshake.trim(),handshake_port:port,...(shortIds.length?{short_ids:shortIds.map(id=>id.toLowerCase())}:{})}:{
      ...base,cert_id:tlsForm.cert_id,insecure:false,ech_enabled:!!tlsForm.ech_enabled,...(tlsForm.ech_enabled&&echChanged?{ech_public_name:echName.trim(),...(echPreview?.name===echName.trim()?{ech_key_token:echPreview.token}:{})}:{}),alpn,min_version:tlsAdvanced.min,max_version:tlsAdvanced.max,
    }
    submitLock.current=true;setSaving(true)
    let generatedCert=tlsNewCert
    const importPEM=!reality&&!self&&tlsImport
    try {
      if(importPEM&&(!generatedCert||generatedCert.sni!==base.server_name)){
        const {cert,key}=tlsPemFiles
        if(!cert||!key||cert.size>262144||key.size>262144){toast.error('请选择证书和私钥 PEM 文件（每个不超过 256 KiB）。');return}
        const [certificate,privateKey]=await Promise.all([cert.text(),key.text()])
        const imported=await apiPost<{id:number}>('/api/admin/certs/paste',{name:base.name,domain:base.server_name,certificate,key:privateKey})
        if(!imported?.id)throw new Error()
        generatedCert={id:imported.id,sni:base.server_name};setTlsNewCert(generatedCert);setTlsPemFiles({})
      }
      if(self&&(!generatedCert||generatedCert.sni!==base.server_name)){
        const cert=await apiPost<{id:number}>('/api/admin/certs/self-signed',{name:base.name,server_name:base.server_name,days:365})
        if(!cert?.id)throw new Error('未确认自签证书是否创建')
        generatedCert={id:cert.id,sni:base.server_name};setTlsNewCert(generatedCert)
      }
      const savePayload=(self||importPEM)?{...payload,cert_id:generatedCert!.id}:payload
      const result=tlsForm.id
        ? await apiPut<SbTls>(`/api/admin/sb/tls/${reality?'reality':'cert'}/${tlsForm.id}`,savePayload)
        : await apiPost<SbTls>(`/api/admin/sb/tls/${reality?'reality':'cert'}`,savePayload)
      if(!result?.id||(tlsForm.id&&result.id!==tlsForm.id))return toast.error('未确认保存结果，请刷新 TLS 列表核对。')
      toast.success('TLS 配置已保存')
      setTlsForm({});setDrawerType(null);await load()
    }catch{toast.error((self||importPEM)&&generatedCert?'证书已保存到证书中心，但 TLS 配置未确认保存，可在这里重试。':'保存 TLS 配置失败。请检查证书与 SNI。')}
    finally{submitLock.current=false;setSaving(false)}
  }

  const saveEgress = async () => {
    if(egressSaveLock.current||egressParsing)return
    if (!egForm.name?.trim() || !egForm.host?.trim()) return toast.error('请填写出口名称和目标主机。')
    if (!Number.isInteger(egForm.port) || egForm.port! < 1 || egForm.port! > 65535) return toast.error('端口须为 1–65535。')
    if (egForm.type!=='socks'&&egForm.type!=='http') return toast.error('代理出口只支持 SOCKS5 或 HTTP。')
    if (!Number.isInteger(egForm.connect_timeout_ms ?? 0) || (egForm.connect_timeout_ms ?? 0) < 0 || (egForm.connect_timeout_ms ?? 0) > 60000) return toast.error('连接超时须为 0–60000 毫秒。')
    const tls=egForm.type==='http'&&!!egForm.tls_enabled
    const payload={name:egForm.name.trim(),type:egForm.type,host:egForm.host.trim(),port:egForm.port,
      username:egForm.username||'',password:egForm.password||'',tls_enabled:tls,
      tls_insecure:tls&&egForm.tls_insecure===true,sni:tls?egForm.sni||'':'',tls_cert_id:tls?egForm.tls_cert_id||0:0,
      udp_mode:egForm.udp_mode||'',connect_timeout_ms:egForm.connect_timeout_ms||0}
    egressSaveLock.current=true;setSaving(true)
    try {
      const result=egForm.id
        ? await apiPut<SbEgress>(`/api/admin/sb/egresses/${egForm.id}`,payload)
        : await apiPost<SbEgress>('/api/admin/sb/egresses',payload)
      if (!result?.id||(egForm.id&&result.id!==egForm.id))return toast.error('未确认出口保存结果，请刷新列表核对。')
      toast.success('出口代理已保存')
      setEgForm({});setEgressAddress('');setDrawerType(null);await load()
    } catch {
      toast.error('无法保存出口，请核对地址、端口和证书。')
    } finally {
      egressSaveLock.current=false;setSaving(false)
    }
  }

  const cloneInboundDisabled = (item: SbInbound) => {
    const opts = inboundOptions(item.options)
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

  const triggerResync = async () => {
    if(resyncTarget===null||submitLock.current)return
    submitLock.current=true;setResyncBusy(true)
    try {
      const result=await apiPost<{queued:number}>('/api/admin/sb/resync',{server_id:resyncTarget})
      if(result?.queued!==resyncTarget)throw new Error()
      setResyncTarget(null)
      toast.success('已排队重新下发，请以同步状态为准。')
      await refreshSync()
    } catch {
      toast.error('未能确认重新下发，请先刷新同步状态。')
    } finally {submitLock.current=false;setResyncBusy(false)}
  }
  const runListenerCheck = async (serverID:number, inboundID?:number) => {
    if(submitLock.current)return
    submitLock.current=true
    setChecking(true)
    setReports(prev=>{
      const next={...prev}
      for(const item of inbounds){
        if(item.server_id===serverID && (!inboundID || item.id===inboundID)) delete next[item.id]
      }
      return next
    })
    try {
      const scope=inboundID===undefined ? {server_id:serverID} : {server_id:serverID,inbound_id:inboundID}
      const result=await apiPost<{server_id:number;checks:{inbound_id:number;status:string;message:string}[]}>('/api/admin/sb/listener-check',scope)
      if(result.server_id!==serverID || !result.checks.length)throw new Error('未返回自检结果')
      setReports(prev=>({...prev,...Object.fromEntries(result.checks.map(row=>[row.inbound_id,row]))}))
      if(!inboundID)setTopologyId(null)
    } catch(error) {
      toast.error(safeMachineFailure('check',error instanceof Error ? error.message : undefined))
    } finally {submitLock.current=false;setChecking(false)}
  }
  const triggerCanary = async () => {
    if(canaryTarget===null || submitLock.current)return
    submitLock.current=true
    setResyncBusy(true)
    try{
      const result=await apiPost<{queued:string;canary_id:number}>('/api/admin/sb/canary',{server_id:canaryTarget})
      if(result.queued!=='all' || result.canary_id!==canaryTarget) throw new Error('无法确认灰度任务，请刷新同步状态。')
      setCanaryTarget(null)
      setReports({})
      toast.success('已排队，首台握手验收通过后继续下发其余机器。')
      await refreshSync()
    } catch(error){
      toast.error(safeMachineFailure('push',error instanceof Error ? error.message : undefined))
    } finally {submitLock.current=false;setResyncBusy(false)}
  }
  const triggerRebuild = async () => {
    if(submitLock.current)return
    submitLock.current=true;setRebuildBusy(true)
    try {await apiPost('/api/admin/rebuild');toast.success('已触发配置重建；请核对同步状态。');setRebuildConfirm(false)}
    catch{toast.error('未能确认配置重建。')}
    finally{submitLock.current=false;setRebuildBusy(false)}
  }

  const reorderLock=useRef(false)
  const [reordering,setReordering]=useState(false)
  const reorderInbound=async(id:number, delta:-1|1)=>{
    if(reorderLock.current||inboundSearch.trim())return
    const current=inbounds.find(row=>row.id===id)
    if(!current)return
    const group=inbounds.filter(row=>(row.server_id||0)===(current.server_id||0))
    const neighbor=group[group.findIndex(row=>row.id===id)+delta]
    if(!neighbor)return
    const next=[...group]
    const left=next.indexOf(current),right=next.indexOf(neighbor)
    ;[next[left],next[right]]=[next[right],next[left]]
    reorderLock.current=true;setReordering(true)
    try{
      const response=await apiPost<{count:number}>('/api/admin/sb/inbounds/reorder',{ids:next.map(row=>row.id),server_id:current.server_id||0,previous_ids:group.map(row=>row.id)})
      if(response?.count!==next.length)throw new Error()
      await load()
      toast.success('入站顺序已保存')
    }catch{toast.error('未能确认排序结果，请刷新列表核对。')}
    finally{reorderLock.current=false;setReordering(false)}
  }

  if (loading && inbounds.length === 0 && tlsList.length === 0) {
    return <LoadingState text="加载入站与 TLS 配置…" />
  }

  const serverMap = new Map(servers.map((s) => [s.id, s.name]))
  const inboundServerName = (id: number) => id === 0 ? (localManaged === false ? '面板本机（未托管）' : '面板本机') : serverMap.get(id) || `服务器 #${id}（未找到配置）`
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
  const visibleServerGroups = [...new Set([0, ...servers.map(s => s.id), ...inboundByServer.keys()])].filter(id => (inboundScope===null||inboundScope===id)&&(!inboundSearch.trim()||inboundByServer.has(id)))
  const trace = (ib: SbInbound) => {
    const labels: string[] = ['客户端'], seen=new Set<number>()
    let row:SbInbound|undefined=ib
    while (row) {
      if (seen.has(row.id)) return {labels:[...labels,'检测到循环'],active:false}
      seen.add(row.id)
      labels.push((labels.length===1?'入口：':'中转落地：')+row.tag+' · '+row.type.toUpperCase()+' :'+row.listen_port+' @ '+inboundServerName(row.server_id||0))
      if (!row.enabled) return {labels:[...labels,'入站已停用'],active:false}
      if (row.upstream_broken) return {labels:[...labels,'引用的落地不可用'],active:false}
      if (row.upstream_inbound_id) {
        const nextId: number = row.upstream_inbound_id
        row = inbounds.find(x=>x.id===nextId)
        if (!row) return {labels:[...labels,'落地不可用'],active:false}
      } else if (row.egress_id) {
        const eg=egressMap.get(row.egress_id)
        return eg ? {labels:[...labels,'代理出口：'+eg.name+' · '+eg.type.toUpperCase()+' · '+hiddenEndpoint(eg.host),'互联网'],active:true} : {labels:[...labels,'代理出口','代理出口不可用'],active:false}
      } else return {labels:[...labels,'直连出网','互联网'],active:true}
    }
    return {labels:[...labels,'入口不可用'],active:false}
  }
  const pathInbound = inbounds.find(item => item.id === pathInboundID)
  const pathPreview = pathInbound ? trace(pathInbound) : null

  const topologyTone = (label:string) =>
    label==='客户端' ? 'border-border bg-muted text-muted-foreground' :
    label.startsWith('入口：') ? 'border-sky-500/30 bg-sky-500/10' :
    label.startsWith('中转落地：') ? 'border-violet-500/30 bg-violet-500/10' :
    label.startsWith('代理出口：') ? 'border-amber-500/30 bg-amber-500/10' :
    label==='互联网'||label==='直连出网' ? 'border-emerald-500/30 bg-emerald-500/10' :
    'border-border bg-card'
  const axis = (active:boolean) => <span className="relative inline-flex w-14 items-center justify-center text-muted-foreground" aria-hidden="true">
    <svg viewBox="0 0 56 16" className="h-4 w-14 overflow-visible">
      <line x1="2" y1="8" x2="48" y2="8" stroke="currentColor" strokeWidth="1.5" strokeDasharray={active ? undefined : '3 3'}/>
      <polyline points="44,4 50,8 44,12" fill="none" stroke="currentColor" strokeWidth="1.5"/>
      {active&&<circle r="2.8" fill="var(--status-ok)" className="qz-flow-pulse motion-reduce:hidden" style={{offsetPath:'path("M 2 8 L 48 8")'}}/>}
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
    const obfs = inOptions.obfs?.type || (inOptions.obfs?.password?'salamander':'')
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
        {select('代理出口',inForm.egress_id||0,[[0,'不使用代理出口'],...egresses.map(x=>[x.id,`${x.name} (${x.type})`] as [number,string]),...(inForm.egress_id&&!egresses.some(x=>x.id===inForm.egress_id)?[[inForm.egress_id,`原出口 #${inForm.egress_id}（未找到）`] as [number,string]]:[])],v=>setInForm(f=>({...f,egress_id:Number(v),...(Number(v)?{upstream_inbound_id:0}:{})})))}
        {type!=='shadowsocks'&&select('关联 TLS 配置',inForm.tls_id||0,[[0,'不使用 TLS'],...eligibleTls.map(x=>[x.id,`${x.name} (${x.mode})`] as [number,string]),...(inForm.tls_id&&!eligibleTls.some(r=>r.id===inForm.tls_id)?[[inForm.tls_id,'原配置（请核对兼容性）'] as [number,string]]:[])],v=>setInForm(f=>({...f,tls_id:Number(v)})))}
        {type==='vless'&&!!inForm.tls_id&&select('Flow',inOptions.flow||'none',[['xtls-rprx-vision','xtls-rprx-vision'],['none','关闭']],v=>setOpt('flow',v))}
        {blockedUDP&&<p className="text-xs text-muted-foreground sm:col-span-2">所选出口不转发 UDP，依赖 UDP 的应用可能连接失败；HTTP 出口不能透传 UDP。</p>}
        {type==='mixed'&&!inForm.tls_id&&<div className="space-y-2 sm:col-span-2"><p className="text-xs text-muted-foreground">未绑定 TLS 时账号与流量为明文。公网应使用受信任证书，可在证书中心签发后关联；Mixed 不支持 Reality。</p></div>}
        {type==='mixed'&&!!inForm.tls_id&&(inForm.tls_info?.self_signed||tlsList.find(t=>t.id===inForm.tls_id)?.mode==='selfsigned')&&<p className="text-xs text-muted-foreground sm:col-span-2">当前配置使用自签证书；标准 HTTPS 客户端默认不会信任，建议使用受信任证书。</p>}
        {type==='mixed'&&inForm.tls_warning&&<div className="sm:col-span-2"><InboundTlsWarning warning={inForm.tls_warning} tag={inForm.tag}/></div>}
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
        {input('跳港间隔','hop_interval','text','如 30s')}{input('跳港间隔上限','hop_interval_max','text','如 60s')}
        <label className="grid gap-1.5 text-sm font-medium">伪装 URL<Input value={typeof inOptions.masquerade==='string'?inOptions.masquerade:inOptions.masquerade?.url||''} onChange={e=>setOpt('masquerade',inOptions.masquerade&&typeof inOptions.masquerade==='object'?{...inOptions.masquerade,url:e.target.value}:e.target.value)}/></label>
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

      {loadFailures.length > 0 && (
        <ErrorState
          message={`未能更新：${loadFailures.join('、')}。其他数据仍可查看；失败项目可能为空或暂时显示上次结果。`}
          onRetry={loading ? undefined : load}
        />
      )}
      <Tabs value={tab} onValueChange={(v) => setTab(v as any)}>
        <TabsList>
          <TabsTrigger value="inbounds">入站代理 ({inbounds.length})</TabsTrigger>
          <TabsTrigger value="tls">TLS 配置 ({tlsList.length})</TabsTrigger>
          <TabsTrigger value="topology">出口链路拓扑</TabsTrigger>
          <TabsTrigger value="preview">配置预览</TabsTrigger>
        </TabsList>

        {/* 1. 入站代理 */}
        <TabsContent value="inbounds" className="space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-2 sm:items-center">
            <div role="group" aria-label="入站筛选" className="flex min-w-0 flex-[1_1_14rem] flex-wrap items-center gap-2 sm:flex-1">
              <Input aria-label="搜索入站" placeholder="名称、协议或服务器" value={inboundSearch} onChange={e=>setInboundSearch(e.target.value)} className="w-full sm:w-56"/>
              <Select aria-label="筛选服务器" containerClassName="w-full sm:w-64" value={inboundScope===null?'all':String(inboundScope)} onChange={e=>setInboundScope(e.target.value==='all'?null:Number(e.target.value))}><option value="all">所有服务器</option><option value="0">面板本机</option>{servers.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</Select>
              {!!visibleInbounds.length && <label className="flex h-9 items-center gap-2 whitespace-nowrap text-xs"><Checkbox checked={visibleInbounds.every(i=>selectedIds.includes(i.id))} onCheckedChange={on=>{const ids=visibleInbounds.map(i=>i.id);setSelectedIds(prev=>on?[...new Set([...prev,...ids])]:prev.filter(id=>!ids.includes(id)))}}/>全选当前结果</label>}
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {selectedIds.length > 0 && <><Button variant="ghost" onClick={()=>setSelectedIds([])}>清除选择</Button><DropdownMenu><DropdownMenuTrigger asChild><Button variant="outline">批量操作（{selectedIds.length}）</Button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem onSelect={()=>askBatch('enable',selectedIds)}>批量启用</DropdownMenuItem><DropdownMenuItem onSelect={()=>askBatch('disable',selectedIds)}>批量停用</DropdownMenuItem><DropdownMenuSeparator/><DropdownMenuItem onSelect={()=>askBatch('remove',selectedIds)}>批量删除</DropdownMenuItem></DropdownMenuContent></DropdownMenu></>}
              <Button onClick={() => openInboundDrawer()}>
                <Plus className="h-3.5 w-3.5" /> 新建入站
              </Button>
            </div>
          </div>

          {!visibleServerGroups.length ? (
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
                    <Badge variant="outline" className="tabular-nums">{inbounds.filter(row=>(row.server_id||0)===serverId&&row.enabled).length} / {inbounds.filter(row=>(row.server_id||0)===serverId).length} 已启用</Badge>
                    {(serverId===0||serverMap.has(serverId))&&<div className="ml-auto flex flex-wrap gap-2"><Button size="sm" variant="outline" aria-label={`预览 ${inboundServerName(serverId)} 配置`} onClick={()=>{setPreviewServer(serverId);setTab('preview')}}>预览配置</Button><Button size="sm" variant="outline" aria-label={`在 ${inboundServerName(serverId)} 新建入站`} onClick={()=>openInboundDrawer(undefined,serverId)}><Plus className="h-3.5 w-3.5"/> 新建入站</Button></div>}
                  </div>
                  <div className="grid grid-cols-1 items-stretch gap-3 p-3 md:grid-cols-2">
              {!inboundByServer.get(serverId)?.length&&<p className="text-sm text-muted-foreground">暂无入站</p>}
              {(inboundByServer.get(serverId)||[]).map((item,index,group) => (
                <div
                  key={item.id}
                  className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-card p-3 text-xs"
                >
                  <div className="flex min-w-0 items-start gap-3">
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
                        {!item.enabled&&<Badge variant="warn">已停用</Badge>}
                        {item.repair_note&&<Badge variant="warn">需修复</Badge>}
                      </div>
                      <dl className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-muted-foreground">
                        <div><dt className="inline">账号 </dt><dd className="inline tabular-nums">{item.account_count??'—'}</dd></div>
                        <div><dt className="inline">凭据 </dt><dd className="inline tabular-nums">{item.credential_count??item.user_count??'—'}</dd></div>
                        <div><dt className="inline">TLS </dt><dd className="inline-flex max-w-full flex-wrap items-center gap-1">{item.tls_id?tlsMap.get(item.tls_id)||`#${item.tls_id}`:inboundOptions(item.options).tls?.enabled?'内联 TLS':'未配置'}<InboundTlsWarning warning={item.tls_warning} tag={item.tag}/></dd></div>
                        {!!item.upstream_inbound_id&&<div><dt className="inline">落地 </dt><dd className="inline">{inbounds.find(row=>row.id===item.upstream_inbound_id)?.tag||`#${item.upstream_inbound_id}（未找到）`}</dd></div>}
                        {!!item.egress_id&&<div><dt className="inline">出口 </dt><dd className="inline">{egressMap.get(item.egress_id)?.name||`#${item.egress_id}（未找到）`}</dd></div>}
                      </dl>
                      {item.type==='hysteria2'&&!!inboundOptions(item.options).realm&&<p className="mt-1 text-muted-foreground">Realm 已启用 · 请使用支持 Realm 的 sing-box 订阅</p>}
                      {item.repair_note&&<p className="mt-1 break-words">{item.repair_note}</p>}
                    </div>
                  </div>

                  <div className="mt-auto flex flex-wrap items-center gap-2 border-t pt-2">
                    <Switch
                      checked={item.enabled}
                      onCheckedChange={() => toggleInbound(item)}
                      aria-label={`启停入站 ${item.tag}`}
                    />
                    <AdminPortCheck serverId={item.server_id || 0} port={item.listen_port} label="TCP 端口检查" target={item.tag} />
                    <Button variant="outline" size="sm" onClick={() => openInboundDrawer(item)}>
                      <Edit3 className="h-3.5 w-3.5" /> 编辑
                    </Button>
                    <Button variant="ghost" size="sm" onClick={event => { pathTrigger.current = event.currentTarget; setPathInboundID(item.id) }}><Workflow aria-hidden="true" className="h-3.5 w-3.5" /> 查看链路</Button>
                    <div className="ml-auto flex gap-1">
                      <Button size="sm" variant="ghost" aria-label={`上移 ${item.tag}`} disabled={loading||reordering||!!inboundSearch.trim()||index===0} onClick={()=>reorderInbound(item.id,-1)}><ArrowUp aria-hidden className="size-4" /></Button>
                      <Button size="sm" variant="ghost" aria-label={`下移 ${item.tag}`} disabled={loading||reordering||!!inboundSearch.trim()||index===group.length-1} onClick={()=>reorderInbound(item.id,1)}><ArrowDown aria-hidden className="size-4" /></Button>
                    </div>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" aria-label={`更多操作 ${item.tag}`}>
                          <MoreHorizontal className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={()=>navigate(`/admin/setup?from=singbox&inbound=${item.id}`)}><Compass className="h-3.5 w-3.5" /> 打开此入站的配置向导</DropdownMenuItem>
                        {eligibleSource(item)&&<DropdownMenuItem onSelect={()=>openChain(item)}><Workflow aria-hidden="true" className="h-3.5 w-3.5" /> 串联新落地</DropdownMenuItem>}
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
                  </div>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>

        {/* 2. TLS 配置 */}
        <TabsContent value="tls" className="space-y-3">
          <div className="flex flex-wrap justify-between gap-2">
            <Input className="max-w-xs" aria-label="搜索 TLS 配置" placeholder="搜索名称、SNI 或服务器" value={tlsQuery} onChange={e=>setTlsQuery(e.target.value)} />
            <Button size="sm" onClick={() => openTlsDrawer()}><Plus size={14}/> 新建 TLS 配置</Button>
          </div>
          <p className="text-xs text-muted-foreground">{tlsQuery.trim() ? '清空搜索后可调整排序。' : '在同一归属内点击上移、下移，顺序立即保存。'}</p>
          {tlsQuery && !matchedTls.length && <EmptyState title="没有匹配的 TLS 配置" />}
          {[...new Set(tlsScopes)].map(id=>{
            const rows=matchedTls.filter(t=>(t.server_id||0)===id)
            if(tlsQuery&&!rows.length)return null
            return <section key={id} className="space-y-2" aria-label={tlsOwner(id)}>
              <div className="flex items-center justify-between gap-2"><h3 className="text-sm font-semibold">{tlsOwner(id)} · {rows.length} 项</h3><Button size="sm" variant="outline" aria-label={`在 ${tlsOwner(id)} 新建 TLS`} onClick={()=>openTlsDrawer(undefined,id)}>新建 TLS</Button></div>
              {!rows.length?<p className="text-xs text-muted-foreground">该归属暂无 TLS 配置</p>:<div className="grid gap-2 md:grid-cols-2">{rows.map((t,i)=><Card key={t.id} className="flex flex-col gap-2 p-3 text-xs">
                <div className="flex flex-wrap items-center gap-2"><strong>{t.name}</strong><Badge variant="outline">{t.mode==='reality'?'Reality':'证书 TLS'}</Badge>
                  {t.cert_info&&<Badge variant={t.cert_info.expired?'danger':t.cert_info.expiring?'warn':'ok'}>{t.cert_info.expired?'证书已过期':t.cert_info.days_left!=null?`证书剩 ${t.cert_info.days_left} 天`:'证书状态未知'}</Badge>}
                  {t.ech_enabled&&<Badge variant="info">ECH</Badge>}
                </div>
                <p className="break-all text-muted-foreground">SNI：{tlsSni(t)||'—'} · 入站数：{inbounds.filter(x=>x.tls_id===t.id).length}{t.ech_enabled&&t.ech_public_name?` · ECH 外层：${t.ech_public_name}`:''}</p>
                <div className="mt-auto flex flex-wrap gap-2 border-t pt-2">
                  <Button variant="outline" size="sm" aria-label={`${tlsCanEdit(t)?'编辑':'查看'} TLS ${t.name}`} onClick={()=>openTlsDrawer(t)}>{tlsCanEdit(t)?'编辑':'详情'}</Button>
                  {tlsEditable(t)&&!!t.cert_id&&!t.ech_enabled&&<Button variant="outline" size="sm" onClick={()=>openTlsDrawer(t,0,true)}>克隆</Button>}
                  <Button variant="ghost" size="sm" aria-label={`上移 TLS ${t.name}`} disabled={saving||i===0||!!tlsQuery.trim()} onClick={()=>void moveTls(t.id,rows[i-1].id)}><ArrowUp aria-hidden className="size-4" />上移</Button>
                  <Button variant="ghost" size="sm" aria-label={`下移 TLS ${t.name}`} disabled={saving||i===rows.length-1||!!tlsQuery.trim()} onClick={()=>void moveTls(t.id,rows[i+1].id)}><ArrowDown aria-hidden className="size-4" />下移</Button>
                  <Button variant="ghost" size="icon" aria-label={`删除 TLS ${t.name}`} onClick={()=>setRemoveTls(t)}><Trash2 size={14}/></Button>
                </div>
              </Card>)}</div>}
            </section>
          })}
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
            <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-sm font-semibold">入口至出口链路</h2><Button variant="outline" size="sm" onClick={() => setTab('inbounds')}>返回入站配置</Button></div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              自检仅连接登记服务器上的回环监听。按协议检查 TCP、TLS 证书、HTTP 或 SOCKS5 协商。Reality 只检查监听。结果不代表客户端认证或外部目标可达。
            </p>
            {syncState['-1']?.state && <p role="status" className="text-xs">
              全量任务 {syncState['-1'].state==='ok'?'已完成':syncState['-1'].state==='failed'?'未通过，请核对各机器的下发状态':syncState['-1'].state==='pending'?'排队中':'执行中'}
            </p>}
            <div className="flex flex-wrap items-center justify-between gap-2"><div aria-label="链路图例" className="flex flex-wrap gap-1.5">{[['客户端','客户端'],['入口：','入口'],['中转落地：','落地'],['代理出口：','代理出口'],['互联网','互联网']].map(([key,label])=><span key={key} className={`rounded-md border px-2 py-1 text-xs ${topologyTone(key)}`}>{label}</span>)}</div><div className="flex flex-wrap items-center gap-2"><Button size="sm" variant="outline" aria-pressed={showEgressDetails} onClick={()=>setShowEgressDetails(v=>!v)}>{showEgressDetails?'隐藏连接信息':'显示连接信息'}</Button>{topologyId != null && <Button size="sm" variant="ghost" onClick={()=>setTopologyId(null)}>显示全部链路</Button>}</div></div>
            {inbounds.length===0?<EmptyState title="暂无链路"/>:<>
              <Select aria-label="当前入站" containerClassName="max-w-72" value={topologyId != null && inbounds.some(i=>i.id===topologyId)?String(topologyId):''} onChange={e=>setTopologyId(e.target.value?Number(e.target.value):null)}>
                <option value="">全部入站链路</option>{inbounds.map(ib=><option key={ib.id} value={ib.id}>{ib.tag}</option>)}
              </Select>
              {[...new Set([0,...servers.map(server=>server.id),...inbounds.map(item=>item.server_id||0)])].map(id=>{
                const entries=inbounds.filter(item=>(item.server_id||0)===id && (!inbounds.some(row=>row.id===topologyId) || item.id===topologyId))
                if(!entries.length) return null
                const sync=syncState[String(id)]
                const available=id>0 && servers.some(s=>s.id===id && s.enabled!==false)
                const releaseBusy=resyncBusy || checking || sync?.state==='running' || sync?.state==='pending' || ['running','pending'].includes(syncState['-1']?.state||'')
                return <section key={id} aria-label={inboundServerName(id)} className="space-y-2 rounded-lg border border-border p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold">{inboundServerName(id)}<Badge variant="outline">{id===0?'本机':'远程'}</Badge><small className="text-muted-foreground">{entries.length} 条链路{sync?.state==='failed'?' · 下发失败':sync?.state==='ok'?' · 已同步':sync?.state==='pending'?' · 待下发':sync?.state==='running'?' · 下发中':''}</small></h3>
                    <div className="flex flex-wrap items-center gap-2">
                      {available && <>
                        <Button size="sm" variant="outline" aria-label={`自检机器 ${inboundServerName(id)}`} disabled={releaseBusy}
                          onClick={()=>void runListenerCheck(id)}><Stethoscope className="h-4 w-4" />自检机器</Button>
                        <Button size="sm" variant="outline" aria-label={`以 ${inboundServerName(id)} 灰度下发`} disabled={releaseBusy}
                          onClick={()=>setCanaryTarget(id)}><RadioTower className="h-4 w-4" />灰度下发</Button>
                      </>}
                      {(id===0||serverMap.has(id))&&<Button size="sm" variant="outline" aria-label={`重新下发 ${inboundServerName(id)}`} disabled={(id===0&&localManaged===false)||releaseBusy} onClick={()=>setResyncTarget(id)}>重新下发</Button>}
                    </div>
                  </div>
                  {sync?.state==='failed' && <p className="text-xs text-destructive">{safeMachineFailure('push',sync.error)}</p>}
                  {entries.map(item=>{
                    const {labels,active}=trace(item)
                    return <div key={item.id} className="space-y-1 border-t border-border pt-2">
                      <div className="flex flex-wrap items-center justify-between gap-2"><Badge variant={active?'ok':'default'}>{active?'已配置':'停用或链路不可用'}</Badge><Button size="sm" variant="ghost" onClick={()=>openInboundDrawer(item)}>编辑连接：{item.tag}</Button></div>
                      {available && item.enabled && <div className="flex flex-wrap items-center gap-2">
                        <Button size="sm" variant="ghost" aria-label={`自检入站 ${item.tag}`} disabled={releaseBusy}
                          onClick={()=>void runListenerCheck(id,item.id)}><Stethoscope className="h-4 w-4" />自检入站</Button>
                        {reports[item.id] && <p role="status" className={`min-w-0 break-words text-xs ${reports[item.id]?.status==='failed'?'text-destructive':'text-muted-foreground'}`}>
                          {reports[item.id]?.message}
                        </p>}
                      </div>}
                      <ol aria-label={item.tag+' 链路方向'} className="flex flex-wrap items-center gap-2 text-xs">
                        {labels.map((label,i)=><li key={i} className="flex min-w-0 items-center gap-2">{i>0&&axis(active)}<span className={`break-all rounded border px-2.5 py-1 font-medium ${topologyTone(label)}`}>{label}</span></li>)}
                      </ol>
                    </div>
                  })}
                </section>
              })}
            </>}
          </Card>

          <Card className="space-y-2 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-sm font-semibold">配置同步状态</h2><Button size="sm" variant="outline" disabled={syncBusy} onClick={refreshSync}>{syncBusy?'正在读取…':'刷新同步状态'}</Button></div>
            {syncUnavailable&&<p role="alert" className="text-xs text-muted-foreground">读取同步状态失败，下方保留上次结果。</p>}
            <ul className="grid gap-2 text-sm sm:grid-cols-2">
              {[{id:0,name:'面板本机'},...servers].map(server=>{
                if (server.id === 0 && localManaged === false) return <li key={0} className="flex justify-between gap-2 rounded border px-3 py-2"><span>面板本机</span><span>未托管</span></li>
                const sync=syncState[String(server.id)]
                const state=sync?.state
                return <li key={server.id} className="flex justify-between gap-2 rounded border px-3 py-2"><span>{server.name}</span><span className="text-right">{state==='pending'?'待下发':state==='running'?'下发中':state==='ok'?'已同步':state==='failed'?'下发失败':syncBusy?'正在读取…':'暂无同步记录'}{sync?.at ? <time className="block text-xs text-muted-foreground" dateTime={new Date(sync.at*1000).toISOString()}>{new Date(sync.at*1000).toLocaleString('zh-CN')}</time>:null}</span></li>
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
                      {(eg.type||'').toUpperCase()} · {hiddenEndpoint(eg.host)}:{eg.port??'—'}
                    </div>
                    <div className="mt-1 space-y-0.5 text-muted-foreground">
                      <p>用户名：{hiddenEndpoint(eg.username)} · UDP：{eg.udp_mode_effective==='block'?'阻断':eg.udp_mode_effective==='passthrough'?'透传':'未记录'} · 超时：{eg.connect_timeout_effective_ms != null ? eg.connect_timeout_effective_ms+' ms':'未记录'}</p>
                      <p>{eg.tls_enabled?(eg.tls_insecure?'TLS（未验证证书）':'TLS（验证证书）'):'未启用 TLS'}{eg.tls_enabled&&eg.sni?' · SNI '+hiddenEndpoint(eg.sni):''} · {eg.inbound_count??inbounds.filter(item=>item.egress_id===eg.id).length} 个直接绑定入站</p>
                      {!!inbounds.find(item=>item.egress_id===eg.id) && <p>{inbounds.filter(item=>item.egress_id===eg.id).map(item=>item.tag+' @ '+inboundServerName(item.server_id||0)).join('、')}</p>}
                      {egressChecks[eg.id] && <p role="status">{egressChecks[eg.id]}</p>}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button variant="outline" size="sm" onClick={()=>openEgressDrawer(eg)}>编辑</Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label={`${eg.name} 更多操作`}><MoreHorizontal className="h-4 w-4"/></Button></DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={async()=>{
                          try {
                            setEgressChecks(prev=>({...prev,[eg.id]:'正在检测…'}))
                            const result=await apiPost<{ok:boolean;latency_ms?:number}>(`/api/admin/sb/egresses/${eg.id}/test`,{})
                            setEgressChecks(prev=>({...prev,[eg.id]:result?.ok===true?'上次检测通过'+(typeof result.latency_ms==='number'?' · '+result.latency_ms+' ms':''):'上次检测未通过'}))
                            if(result?.ok===true) toast.success(`出口连通正常${typeof result.latency_ms==='number'?`（${result.latency_ms} 毫秒）`:''}`)
                            else toast.error('出口连通检测未通过。')
                          }catch{setEgressChecks(prev=>({...prev,[eg.id]:'上次检测未取得结果'}));toast.error('无法完成出口连通检测。')}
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
              <label className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-muted-foreground">预览服务器<Select aria-label="预览服务器" containerClassName="max-w-64" value={previewServer} onChange={e=>setPreviewServer(Number(e.target.value))}><option value="0">面板本机</option>{servers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</Select></label>
              <Button variant="outline" disabled={previewBusy} onClick={runPreviewCheck}>校验所选服务器</Button>
              <Button variant="outline" onClick={loadPreview}>
                <RefreshCw className="h-3.5 w-3.5" /> 重新生成
              </Button>
            </div>
            {localManaged === false && <p className="text-sm text-muted-foreground">本机未托管，仅检查配置结构，不执行 sing-box 校验。</p>}
            {previewCheck&&<div role="status" className="space-y-1 text-sm"><p>{previewCheck.stage==='no-binary'||previewCheck.stage==='unmanaged'?'只完成结构检查，未执行 sing-box 校验。':previewCheck.ok?'所选服务器配置校验通过。':'所选服务器配置未通过校验。'}</p>{previewCheck.warnings?.map((warning,i)=><p key={i}>{warning}</p>)}</div>}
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
      <ConfirmDialog open={resyncTarget!==null} onOpenChange={open=>{if(!open&&!submitLock.current)setResyncTarget(null)}} title={`重新下发「${resyncTarget===null?'':inboundServerName(resyncTarget)}」配置？`} description="只下发给这台机器，当前连接可能短暂中断。" confirmText="确认重新下发" loading={resyncBusy} onConfirm={triggerResync}/>
      <ConfirmDialog open={canaryTarget!==null} onOpenChange={open=>{if(!open&&!submitLock.current)setCanaryTarget(null)}}
        title={`先下发「${canaryTarget===null?'':inboundServerName(canaryTarget)}」再全量下发？`}
        description="首台须是无下游依赖的远端落地机，并支持协议握手检查。验收失败会中止本轮，其余机器不会下发。验收通过后将自动下发全部托管机器，可能短暂中断连接。"
        confirmText="确认灰度并全量下发" loading={resyncBusy} onConfirm={triggerCanary}/>
      <ConfirmDialog open={rebuildConfirm} onOpenChange={open=>{if(!submitLock.current)setRebuildConfirm(open)}} title="确认重建并下发全量配置？" description="此操作影响所有已纳管服务器，可能短暂影响连接。" confirmText="确认重建" loading={rebuildBusy} onConfirm={triggerRebuild}/>
      <ConfirmDialog open={removeIds.length>0} onOpenChange={o=>{if(!o&&!batchLock.current)setRemoveIds([])}} destructive={batchAction.endsWith('remove')} loading={removing}
        title={`确认${batchAction==='enable'?'启用':batchAction==='disable'?'停用':'删除'} ${removeIds.length} 个${batchAction==='egress-remove'?'代理出口':'入站'}？`}
        description={batchAction==='egress-remove'?'正在被入站使用的出口不会删除。':'此操作可能影响所选入站关联的节点或中转，包括其他筛选结果中的选项。'}
        confirmText={batchAction.endsWith('remove')?'确认删除':'确认'}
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
      <NodePathDialog name={pathInbound?.tag}
        description="按流量经过的顺序显示此入站的当前配置链路。"
        hops={pathPreview?.labels ?? []}
        warning={pathPreview && !pathPreview.active ? '这条链路当前停用或不可用。' : undefined}
        returnLabel="返回入站配置"
        onClose={() => setPathInboundID(null)}
        returnFocus={() => pathTrigger.current}
      />
      <Sheet open={drawerType !== null} onOpenChange={o=>{if(!o&&!importLock.current)closeDrawer()}}>
        <SheetContent size="lg">
          {drawerType === 'inbound' && (
            <>
              <SheetHeader>
                <SheetTitle>{inForm.id ? `编辑入站：${inForm.tag}` : '新建入站代理'}</SheetTitle>
                <SheetDescription>按协议条件显示对应传输、TLS、Realm 与出口配置</SheetDescription>
              </SheetHeader>
              <SheetBody className="space-y-4">
                {chainSource&&<p className="text-sm">为「{chainSource.tag}」配置新落地。保存新落地后，还需确认串联才会改变源入站的出网路径。</p>}
                {inboundConflict&&<p role="alert">入站已改动，当前草稿保留但不能再保存。请先记下需要的改动，关闭后刷新列表并重新打开。</p>}
                {chainLanding?<p role="status">「{chainLanding.tag}」已保存。点击确认串联；重试不会再建一条落地。</p>:chainReview?<p role="alert">创建状态未确认，请返回列表核对。</p>:renderInboundFields()}
              </SheetBody>
              <SheetFooter>
                <Button variant="outline" onClick={() => setDrawerType(null)}>
                  取消
                </Button>
                <Button onClick={saveInbound} disabled={saving||chainReview||inboundConflict}>
                  {saving?'处理中…':chainLanding?'确认串联':chainSource?'保存新落地':'保存入站'}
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
                      maxLength={120}
                      value={tlsForm.name || ''}
                      onChange={(e) => setTlsForm({ ...tlsForm, name: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label htmlFor="tl-sni">SNI / 目标域名</Label>
                    <Input
                      id="tl-sni"
                      readOnly={!tlsCanEdit(tlsForm)||!!tlsForm.id&&tlsForm.mode==='tls'&&!tlsForm.cert_id&&!tlsImport}
                      value={tlsForm.server_name || ''}
                      onChange={(e) => setTlsForm({ ...tlsForm, server_name: e.target.value })}
                    />
                  </div>
                </div>

                {!tlsCanEdit(tlsForm)?<p className="text-sm">这是旧版或高级 TLS 配置。除名称外，此处只读；保存名称不会重写现有密钥或自定义参数。</p>:<>
                  <label className="grid gap-1 text-sm">配置归属<Select value={tlsForm.server_id||0} onChange={e=>setTlsForm(x=>({...x,server_id:Number(e.target.value)}))}><option value={0}>全局共享</option>{servers.filter(server=>server.id>0).map(server=><option key={server.id} value={server.id}>{server.name}</option>)}{!!tlsForm.server_id&&!servers.some(server=>server.id===tlsForm.server_id)&&<option value={tlsForm.server_id}>原服务器 #{tlsForm.server_id}</option>}</Select></label>
                  {!tlsForm.id&&<label className="grid gap-1 text-sm">创建类型<Select value={tlsCreate} disabled={saving} onChange={e=>{setTlsCreate(e.target.value as typeof tlsCreate);setTlsImport(false);setTlsNewCert(null);setTlsPemFiles({})}}><option value="managed">引用证书中心证书</option><option value="reality">标准 Reality</option><option value="selfsigned">生成受管自签证书</option></Select></label>}
                  {(basicReality(tlsForm)||(!tlsForm.id&&tlsCreate==='reality'))?<>
                    <label className="grid gap-1 text-sm">握手目标<Input value={tlsAdvanced.handshake} onChange={e=>changeTls('handshake',e.target.value)} /></label>
                    <label className="grid gap-1 text-sm">握手端口<Input type="number" min={1} max={65535} value={tlsAdvanced.port} onChange={e=>changeTls('port',e.target.value)} /></label>
                    <label className="grid gap-1 text-sm">新的 Reality Short ID（可选）<Input type="password" autoComplete="off" spellCheck={false} value={replacementShortIds} onChange={e=>setReplacementShortIds(e.target.value)} /></label>
                    <p className="text-sm">{tlsForm.id?'留空保留现有 Short ID；填入新值会替换列表，已导入的客户端需刷新订阅。现有值和密钥不回显。':'留空由服务端生成 Short ID；可填多个，以逗号或空格分隔。握手目标留空时使用 SNI。'}</p>
                  </>:<>
                    {!tlsForm.id&&tlsCreate==='selfsigned'?<p className="text-sm">证书保存到证书中心，客户端须受信任地配置此证书或使用支持证书固定的客户端；不会关闭证书验证。{tlsNewCert?'已生成证书，可重试关联。':''}</p>:<label className="grid gap-1 text-sm">选择证书中心证书<Select value={tlsForm.cert_id||0} onChange={e=>setTlsForm(x=>({...x,cert_id:Number(e.target.value)}))}><option value={0}>{tlsForm.id&&!tlsForm.cert_id?'保留原内联证书':'请选择托管证书'}</option>{certs.filter(c=>!c.decrypt_failed&&c.status!=='expired').map(c=><option key={c.id} value={c.id}>{c.name} ({c.domain})</option>)}{!!tlsForm.cert_id&&!certs.some(c=>c.id===tlsForm.cert_id&&!c.decrypt_failed&&c.status!=='expired')&&<option value={tlsForm.cert_id} disabled>原证书 #{tlsForm.cert_id}（不可用）</option>}</Select></label>}
                    <label className="grid gap-1 text-sm">ALPN（逗号分隔）<Input value={tlsAdvanced.alpn} onChange={e=>changeTls('alpn',e.target.value)} /></label>
                    {(['min','max'] as const).map(k=><label key={k} className="grid gap-1 text-sm">{k==='min'?'最低 TLS 版本':'最高 TLS 版本'}<Select value={tlsAdvanced[k]} onChange={e=>changeTls(k,e.target.value)}><option value="">默认</option><option value="1.2">1.2</option><option value="1.3">1.3</option>{tlsAdvanced[k]&&!['1.2','1.3'].includes(tlsAdvanced[k])&&<option value={tlsAdvanced[k]}>{tlsAdvanced[k]}（现有）</option>}</Select></label>)}
                    {(!!tlsForm.id||tlsCreate==='managed')&&<fieldset disabled={saving} className="space-y-2 rounded border p-2">
                      <label className="flex items-center gap-2"><input type="checkbox" checked={tlsImport} onChange={e=>{setTlsImport(e.target.checked);setTlsNewCert(null);setTlsPemFiles({})}} />从本地 PEM 文件导入并关联证书</label>
                      {tlsImport&&(tlsNewCert?.sni===tlsForm.server_name?.trim()?<p>证书已导入证书中心，可重试关联。</p>:<>
                        <label className="grid gap-1">证书 PEM<Input type="file" accept=".pem,.crt,.cer" onChange={e=>setTlsPemFiles(x=>({...x,cert:e.target.files?.[0]}))} /></label>
                        <label className="grid gap-1">配套私钥 PEM<Input type="file" accept=".pem,.key" onChange={e=>setTlsPemFiles(x=>({...x,key:e.target.files?.[0]}))} /></label>
                      </>)}
                    </fieldset>}
                    {!!tlsForm.id&&!tlsForm.cert_id&&<p className="text-sm">保留已保存的内联证书与私钥。若要更改 SNI，请先选择与目标名称匹配的托管证书。</p>}
                    <p className="text-sm">保留证书验证。</p>
                    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!tlsForm.ech_enabled} onChange={e=>{clearEchPreview();setTlsForm(f=>({...f,ech_enabled:e.target.checked}))}} />启用 ECH</label>
                    {tlsForm.ech_enabled&&<>
                      <label className="grid gap-1 text-sm">ECH 公开名称<Input value={echName} onChange={e=>{clearEchPreview();setEchName(e.target.value)}} /></label>
                      <p className="text-sm">首次启用时由服务器生成密钥。保留现有名称时继续使用原密钥；修改公开名称会更新公开配置，客户端需刷新订阅。</p>
                      {(!tlsForm.ech_config||echName.trim()!==(tlsForm.ech_public_name||''))&&<Button type="button" size="sm" variant="outline" onClick={previewECH} disabled={saving||echBusy||!echName.trim()||tlsAdvanced.max==='1.2'}>{echBusy?'生成中…':'预览 ECH 公共配置'}</Button>}
                      {echPreview?.name===echName.trim()&&<label className="grid gap-1.5 text-sm">待保存 ECH 公共配置<Input readOnly value={echPreview.config} /></label>}
                      {tlsForm.ech_config&&echName.trim()===(tlsForm.ech_public_name||'')&&<label className="grid gap-1 text-sm">已保存 ECH 公共配置<Input readOnly value={tlsForm.ech_config} /></label>}
                    </>}
                  </>}
                  <label className="grid gap-1 text-sm">uTLS 指纹<Select value={tlsAdvanced.fingerprint} onChange={e=>changeTls('fingerprint',e.target.value)}>
                    <option value="">默认（Chrome）</option>{['chrome','firefox','safari','ios','android','edge','360','qq','random','randomized'].map(fp=><option key={fp} value={fp}>{fp}</option>)}
                    {tlsAdvanced.fingerprint&&!['chrome','firefox','safari','ios','android','edge','360','qq','random','randomized'].includes(tlsAdvanced.fingerprint)&&<option value={tlsAdvanced.fingerprint}>{tlsAdvanced.fingerprint}（原值）</option>}
                  </Select></label>
                </>}
              </SheetBody>
              <SheetFooter>
                <Button variant="outline" onClick={closeDrawer}>
                  取消
                </Button>
                <Button onClick={saveTls} disabled={saving || echBusy || !tlsForm.name?.trim()}>
                  {saving ? '保存中…' : tlsCanEdit(tlsForm) ? '保存 TLS' : '仅保存名称'}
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
                <div className="flex flex-wrap items-end gap-2">
                  <label className="grid min-w-0 flex-1 gap-1.5 text-sm">粘贴代理出口地址（可选）<Input type="password" autoComplete="off" value={egressAddress} disabled={egressParsing||saving} onChange={e=>setEgressAddress(e.target.value)}/></label>
                  <Button variant="outline" size="sm" disabled={egressParsing||saving||!egressAddress.trim()} onClick={parseSingleEgress}>{egressParsing?'解析中…':'解析并填入'}</Button>
                </div>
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
                  <label className="grid gap-1.5 text-sm">密码<Input type="password" value={egForm.password==='***'?'':egForm.password||''} placeholder={egForm.password==='***'?'已保存，留空不修改':undefined} onChange={e=>setEgForm(f=>({...f,password:e.target.value || (egresses.find(eg=>eg.id===f.id)?.password==='***'?'***':'')}))} autoComplete="new-password"/></label>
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
                <Button variant="outline" onClick={closeDrawer}>
                  取消
                </Button>
                <Button onClick={saveEgress} disabled={saving||egressParsing}>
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
