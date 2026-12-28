import { changedFields } from '@/utils/changedFields'
import { CustomMachineTrafficHistory, MachineProbeHistory } from './MachineProbeHistory'
import { AdminPortCheck } from '@/components/shared/AdminPortCheck'
import { chartDateLabel, HeatTimeAxis, TimeChart } from '@/components/shared/ChartAxes'
import { FilterChoices } from '@/components/shared/FilterChoices'
import { DisclosureSummary } from '@/components/shared/DisclosureSummary'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  Activity,
  ArrowLeft,
  ArrowUp,
  ArrowDown,
  AlertTriangle,
  BellOff,
  History,
  CheckCircle2,
  Compass,
  Edit3,
  Plus,
  RefreshCw,
  Server,
  Terminal,
  Trash2,
} from 'lucide-react'
import { apiDelete, apiGet, apiList, apiPost, apiPut } from '@/api'
import { fmtBytes, fmtDateTime, toLocalDatetimeInput } from '@/utils/format'
import { availabilityLabel, groupHealthCells, healthCellLabel, rangeSeconds, type AvailabilityHeatmap, type HealthTimeline, type TrafficStatus } from '@/utils/monitorTimeline'
import { useToast } from '@/contexts/ToastContext'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input, SecretInput } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Select } from '@/components/ui/select'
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
import { LocalInboundHealth, type InboundSample } from './LocalInboundHealth'
import { MachineAlertHistory } from './MachineAlertHistory'
import { MachineTrafficHistory } from './MachineTrafficHistory'
import { ServerCycleTraffic } from './ServerCycleTraffic'
import { safeMachineFailure } from './machineFailure'

import { compareCoreRelease, coreNeedsUpgrade, runMachineUpgrades, type UpgradeJob, type UpgradeState } from './machineUpgradeQueue'

type MachineUpdateKind = 'core' | 'probe'
const updateTypeLabel = { core: 'sing-box 内核', probe: '资源探针' }
const updateStatusLabel: Record<UpgradeState,string> = { queued:'排队中', running:'等待任务完成', completed:'安装任务完成', failed:'安装失败，已停止队列', unknown:'状态未确认，已停止队列', skipped:'未执行' }

function UpgradeChip({ description }: { description: string }) {
  return <span tabIndex={0} aria-label={description} title={description} className="inline-flex shrink-0 items-center rounded-full border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 font-sans text-[10px] font-medium leading-none text-amber-800 focus-visible:outline-2 focus-visible:outline-offset-2 dark:text-amber-300">可升级</span>
}


type PushState = { state?: 'pending'|'running'|'failed'|'ok'; error?: string; at?: number; revision?: number; recovery?: 'restored' }
function MachineFailure({ title, reason, recovered, at, onRetry, disabled }: { title: string; reason: string; recovered?: boolean; at?: number; onRetry?:()=>void; disabled?:boolean }) {
  return <details className="rounded border border-amber-500/25 bg-amber-500/5 px-2 py-1 text-xs">
    <DisclosureSummary className="cursor-pointer font-medium text-amber-800 dark:text-amber-300">{title}</DisclosureSummary>
    <p className="mt-1">{reason}</p>
    {recovered && <p className="mt-1">已恢复原配置，并确认服务进程运行。</p>}
    {!!at && <p className="mt-1 text-muted-foreground">记录于 {fmtDateTime(at)}</p>}
    {onRetry && <Button className="mt-1" variant="outline" size="sm" disabled={disabled} onClick={onRetry}>重试此项</Button>}
  </details>
}

interface ServerItem {
  id: number
  name: string
  host: string
  port?: number
  domain?: string
  host_v6?: string
  domain_v6?: string
  last_seen?: number
  updated_at?: number
  use_sudo?: boolean
  ssh_key_path?: string
  config_path?: string
  systemd_unit?: string
  sing_box_bin?: string
  v2ray_listen?: string
  ssh_user?: string
  location?: string
  enabled?: boolean
  status?: string
  local?: boolean
  singbox_version?: string
  probe_enabled?: boolean
  probe_token?: string
  probe_version?: string
  probe_target_version?: string
  probe_outdated?: boolean
  probe_upgrading?: boolean
  probe_upgraded_at?: number
  probe_upgrade_error?: string
  public_visible?: boolean
  home_visibility?: 'public' | 'admin' | 'hidden'
  public_show_traffic?: boolean
  public_show_price?: boolean
  provider?: string
  spec?: string
  price?: number
  notes?: string
  expiry_date?: number
  month_traffic?: { total: number; rx: number; tx: number; sample_count: number; calibrated: boolean }
  traffic_limit_bytes?: number
  traffic_reset_day?: number
  traffic_reset_minute?: number
  traffic_accounting_mode?: 'sum' | 'max' | 'rx' | 'tx'
  traffic_alert_percent?: number
  expiry_notify_enabled?: boolean
  expiry_notify_days?: number
  expiry_notify_mode?: 'daily' | 'count'
  expiry_notify_count?: number
  metrics?: {
    cpu_percent?: number
    mem_used?: number
    mem_total?: number
    disk_used?: number
    disk_total?: number
    load1?: number
    uptime?: number
    net_tx?: number
    net_rx?: number
    ts?: number
    tcp_connections?: number
  } | null
}

interface AlertItem {
  id: number
  server_name?: string
  type?: string
  message: string
  ts?: number
  first_ts?: number
  hits?: number
}

type NodeVersion = { server_id: number; name: string; version?: string; checked_at?: number; error?: string; upgrading?: boolean; upgraded_at?: number; upgrade_error?: string; too_old?: boolean; upgradable?: boolean; has_vision_framing_fix?: boolean; has_transport_read_buffer_fix?: boolean; has_trojan_handshake_fix?: boolean }
type TCPResult = { state: 'reachable' | 'unreachable' | 'unavailable'; port?: number; ms?: number; checked_at: number; reason?: string }
const tcpReasons: Record<string, string> = {
  server_disabled: '已停用 · 未检测',
  no_tcp_inbound: '没有支持检测的已启用 TCP 入站',
  target_unavailable: '未取得可检测的公网地址',
  busy: '检测繁忙，请稍后重试',
  connection_failed: '面板无法连通该入站端口',
  timeout: '面板连接超时',
}
const tcpKey = (s: ServerItem) => [s.host, s.updated_at, s.enabled].join('|')
type VersionReport = { local_managed?: boolean; nodes?: NodeVersion[]; min_supported?: string; current_release_version?: string }
type DNSDraft = { s: ServerItem; domain: string; domain_v6: string; sync_v4: boolean; sync_v6: boolean }
type RelayView = { enabled: boolean; per_user_enabled: boolean; cumulative_enabled: boolean }
type MonitoringSummary = { local_inbound_health?: InboundSample; total_servers?: number; online?: number; offline?: number; alerts_unread?: number; summary?: { total_mem_used?: number; total_mem_total?: number; total_disk_used?: number; total_disk_total?: number } }
type AssetsDraft = Pick<ServerItem, 'provider' | 'location' | 'spec' | 'price' | 'notes' | 'expiry_date' | 'traffic_limit_bytes' | 'public_show_price' | 'public_show_traffic' | 'probe_enabled' | 'traffic_reset_day' | 'traffic_reset_minute' | 'traffic_accounting_mode' | 'traffic_alert_percent' | 'expiry_notify_enabled' | 'expiry_notify_days' | 'expiry_notify_mode' | 'expiry_notify_count'>
const isRemoteProbe = (server: ServerItem) => !server.local && Number.isSafeInteger(server.id) && server.id > 0
const probeTaskLabel = (server: ServerItem) => server.probe_outdated ? '升级探针' : (server.probe_version || server.metrics) ? '重装探针' : '安装探针'
const displayBytes = (n?: number) => typeof n === 'number' && Number.isFinite(n) ? fmtBytes(n) : '—'
const displayRate = (n?: number) => typeof n === 'number' && Number.isFinite(n) ? fmtBytes(n) + '/s' : '—'
const displayUptime = (n?: number) => typeof n !== 'number' ? '—' : `${Math.floor(n / 86400)} 天 ${Math.floor(n % 86400 / 3600)} 小时`

function serverExtra(s: ServerItem) {
  return {
    enabled: s.enabled !== false, use_sudo: s.use_sudo ?? false,
    host_v6: s.host_v6 || '', domain: s.domain || '', domain_v6: s.domain_v6 || '',
    ssh_key_path: s.ssh_key_path || '', config_path: s.config_path || '', systemd_unit: s.systemd_unit || '',
    sing_box_bin: s.sing_box_bin || '', v2ray_listen: s.v2ray_listen || '',
  }
}

export function AdminServers() {
  const location = useLocation()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const toast = useToast()

  const { id: routeId } = useParams()
  const tab = location.pathname.includes('/monitor') || searchParams.get('tab') === 'monitor' ? 'monitor' : 'servers'
  const selectedId = routeId != null && /^-?\d+$/.test(routeId) ? Number(routeId) : null
  const [range, setRange] = useState<'6h' | '24h' | '7d' | '30d'>('24h')
  const [availableRange, setAvailableRange] = useState<'1h' | '6h' | '24h' | '7d'>('24h')
  const [timeline, setTimeline] = useState<HealthTimeline>()
  const [availability, setAvailability] = useState<AvailabilityHeatmap>()
  const [summary, setSummary] = useState<MonitoringSummary>()
  const [monitorError, setMonitorError] = useState('')
  const [chartError, setChartError] = useState('')
  const [history, setHistory] = useState<TrafficStatus>()
  const [assets, setAssets] = useState<{ id: number; name: string; local?: boolean; original: AssetsDraft; form: AssetsDraft } | null>(null)
  const [assetsSaving, setAssetsSaving] = useState(false)
  const [cycleTarget, setCycleTarget] = useState<{id: number; name: string} | null>(null)
  const [calibration, setCalibration] = useState('')
  const [calibrationConfirm, setCalibrationConfirm] = useState(false)
  const [confirmAlerts, setConfirmAlerts] = useState(false)
  const [localTarget, setLocalTarget] = useState<boolean | null>(null)
  const [confirmBusy, setConfirmBusy] = useState(false)
  const [updateKind,setUpdateKind] = useState<MachineUpdateKind>('core')
  const [updateConfirm,setUpdateConfirm] = useState<{kind:MachineUpdateKind;rows:ServerItem[]} | null>(null)
  const [updateRun,setUpdateRun] = useState<{kind:MachineUpdateKind;rows:ServerItem[];states:Record<number,UpgradeState>} | null>(null)
  const [updateBusy,setUpdateBusy] = useState(false)
  const updateController = useRef<AbortController | null>(null)
  useEffect(()=>()=>updateController.current?.abort(),[])
  const [confirmOp, setConfirmOp] = useState<{ s: ServerItem; kind: 'rebuild' | 'upgrade' | 'retry-push'; retry?: boolean } | null>(null)
  const [refresh, setRefresh] = useState(0)
  const lastLoad = useRef(0)
  const lastChart = useRef(0)
  const [versions, setVersions] = useState<VersionReport>()
  const [relay, setRelay] = useState<RelayView>()
  const [relayConfirm, setRelayConfirm] = useState<boolean | null>(null)
  const [dns, setDNS] = useState<DNSDraft | null>(null)
  const [dnsConfirm, setDNSConfirm] = useState(false)
  const [dnsSaving, setDNSSaving] = useState(false)
  const [dnsZones,setDNSZones]=useState<{name:string}[]>()
  const [dnsZone,setDNSZone]=useState('')
  const [dnsPrefix,setDNSPrefix]=useState('')
  const [dnsZonesError,setDNSZonesError]=useState(false)
  const openDNS = useCallback((server: ServerItem) => {
    setDNSZones(undefined)
    setDNSZonesError(false)
    setDNSZone('')
    setDNSPrefix(server.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 55).replace(/-$/, '') || 'node-' + server.id)
    setDNS({ s:server, domain:server.domain || '', domain_v6:server.domain_v6 || '', sync_v4:false, sync_v6:false })
  }, [])
  const dnsServerId=dns?.s.id
  useEffect(()=>{
    if(!dnsServerId)return
    const ctrl=new AbortController()
    apiGet<{zones:{name:string}[]}>('/api/admin/cf/zones',{signal:ctrl.signal}).then(data=>{
      if(ctrl.signal.aborted)return
      setDNSZones(Array.isArray(data?.zones)?data.zones:[])
    }).catch(()=>{if(!ctrl.signal.aborted){setDNSZones([]);setDNSZonesError(true)}})
    return ()=>ctrl.abort()
  },[dnsServerId])
  const [enableConfirm, setEnableConfirm] = useState<{ s: ServerItem; enabled: boolean } | null>(null)
  const [connections, setConnections] = useState<Record<number, { status: string; ts: number }>>({})
  const [tcpResults, setTCPResults] = useState<Record<number, TCPResult & { configKey: string }>>({})
  const [tcpPending, setTCPPending] = useState<number | null>(null)
  const [tcpConfirm, setTCPConfirm] = useState(false)
  const [tcpBatch, setTCPBatch] = useState(false)
  const tcpController = useRef<AbortController | null>(null)
  useEffect(() => () => tcpController.current?.abort(), [tab])
  const [pushStates,setPushStates]=useState<Record<string,PushState>>({})
  const [pushScopeBlocked,setPushScopeBlocked]=useState<number|null>(null)
  const [pushTickets,setPushTickets]=useState<Record<number,{revision:number;requestedAt:number}>>({})
  const diagnosticEpoch=useRef(0)
  const [servers, setServers] = useState<ServerItem[]>([])
  const [monitorServers, setMonitorServers] = useState<ServerItem[]>([])
  const [probeTarget, setProbeTarget] = useState<ServerItem | null>(null)
  const [probeSubmitting, setProbeSubmitting] = useState(false)
  const [probeJobHints, setProbeJobHints] = useState<Record<number, number>>({})
  const [probePollResult, setProbePollResult] = useState('')
  const probeWriteLock = useRef(false)

  const [alerts, setAlerts] = useState<AlertItem[]>([])
  const [alertHistoryOpen, setAlertHistoryOpen] = useState(false)
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    const requestedServer = searchParams.get('dns_server')
    if (loading || !requestedServer || tab !== 'servers') return
    const next = new URLSearchParams(searchParams)
    next.delete('dns_server')
    const target = servers.find(server => server.id > 0 && String(server.id) === requestedServer)
    if (target) openDNS(target)
    setSearchParams(next, { replace: true })
  }, [loading, openDNS, searchParams, servers, setSearchParams, tab])
  const [error, setError] = useState('')

  const [drawerOpen, setDrawerOpen] = useState(false)
  const [editing, setEditing] = useState<ServerItem | null>(null)
  const [formName, setFormName] = useState('')
  const [formHost, setFormHost] = useState('')
  const [formPort, setFormPort] = useState('22')
  const [formUser, setFormUser] = useState('root')
  const [formPass, setFormPass] = useState('')
  const [formLoc, setFormLoc] = useState('')
  const [formExtra, setFormExtra] = useState<Record<string, string | boolean>>({})
  const [saving, setSaving] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<ServerItem | null>(null)

  const refreshDiagnostics = async (signal?:AbortSignal) => {
    const seq=++diagnosticEpoch.current
    const [push,core]=await Promise.allSettled([
      apiGet<Record<string,PushState>>('/api/admin/sb/sync-status',{signal}),
      apiGet<VersionReport>('/api/admin/nodes/singbox',{signal}),
    ])
    if (signal?.aborted || seq!==diagnosticEpoch.current) return
    if (push.status==='fulfilled') {
      const rows=push.value||{}
      setPushStates(rows)
      setPushTickets(prev=>{
        const pending={...prev}
        for (const [id,ticket] of Object.entries(pending)) {
          if ((rows[id]?.revision ?? 0)>=ticket.revision || Date.now()-ticket.requestedAt>180000) delete pending[Number(id)]
        }
        return pending
      })
    }
    if (core.status==='fulfilled') setVersions(core.value)
  }
  useEffect(()=>{
    const ctl=new AbortController()
    void refreshDiagnostics(ctl.signal)
    const timer=window.setInterval(()=>{
      if (document.visibilityState==='hidden') return
      void refreshDiagnostics(ctl.signal)
    },5000)
    const onVisibility=()=>{
      if (document.visibilityState==='visible') void refreshDiagnostics(ctl.signal)
    }
    document.addEventListener('visibilitychange',onVisibility)
    return ()=>{
      document.removeEventListener('visibilitychange',onVisibility)
      ctl.abort()
      window.clearInterval(timer)
    }
  },[refresh])

  const load = async () => {
    const token = ++lastLoad.current
    setLoading(true)
    setError('')
    setMonitorError('')
    const [sRes, mRes, aRes, dRes, vRes, rRes] = await Promise.allSettled([
      apiList<ServerItem>('/api/admin/servers'),
      apiList<ServerItem>('/api/admin/monitor/servers'),
      apiList<AlertItem>('/api/admin/monitor/alerts?unread=1'),
      apiGet<MonitoringSummary>('/api/admin/monitor/dashboard'),
      apiGet<VersionReport>('/api/admin/nodes/singbox'),
      apiGet<RelayView>('/api/admin/relay-metering'),
    ])
    if (token !== lastLoad.current) return
    if (sRes.status === 'fulfilled') setServers(sRes.value)
    else setError(sRes.reason?.message || '加载服务器失败')
    if (mRes.status === 'fulfilled') setMonitorServers(mRes.value)
    if (aRes.status === 'fulfilled') setAlerts(aRes.value)
    if (dRes.status === 'fulfilled') setSummary(dRes.value)
    if (vRes.status === 'fulfilled') setVersions(vRes.value)
    if (rRes.status === 'fulfilled') setRelay(rRes.value)
    if ([mRes, aRes, dRes].some((r) => r.status === 'rejected')) setMonitorError('部分监控数据暂不可用，可重试。')
    setLoading(false)
  }

  useEffect(() => {
    void load()
    return () => { lastLoad.current += 1 }
  }, [refresh]) // eslint-disable-line react-hooks/exhaustive-deps

  const hasProbeJobs = monitorServers.some(s => isRemoteProbe(s) && s.probe_upgrading) || Object.keys(probeJobHints).length > 0
  useEffect(() => {
    if (tab !== 'monitor' || !hasProbeJobs) return
    const ctrl = new AbortController()
    let timer: number | undefined
    let attempts = 0
    const poll = async () => {
      if (ctrl.signal.aborted) return
      attempts += 1
      try {
        const rows = await apiList<ServerItem>('/api/admin/monitor/servers', { signal: ctrl.signal })
        if (ctrl.signal.aborted) return
        setMonitorServers(rows)
        setProbeJobHints(hints => {
          const next = {...hints}
          for (const row of rows) {
            if (next[row.id] != null && !row.probe_upgrading && row.probe_upgraded_at && row.probe_upgraded_at !== next[row.id]) {
              delete next[row.id]
            }
          }
          return next
        })
        setProbePollResult('')
      } catch {
        if (!ctrl.signal.aborted) setProbePollResult('暂时无法读取探针任务状态，正在重试。')
      }
      if (ctrl.signal.aborted) return
      if (attempts < 150) timer = window.setTimeout(poll, 2000)
      else setProbePollResult('探针任务仍在等待确认，请刷新查看；不要重复提交。')
    }
    timer = window.setTimeout(poll, 1000)
    return () => { ctrl.abort(); if (timer != null) window.clearTimeout(timer) }
  }, [tab, hasProbeJobs, refresh])

  const submitProbe = async () => {
    if (!probeTarget || probeWriteLock.current || updateController.current) return
    const target = monitorServers.find(s => s.id === probeTarget.id)
    if (!target || !isRemoteProbe(target) || target.probe_upgrading || probeJobHints[target.id] != null) return
    probeWriteLock.current = true
    setProbeSubmitting(true)
    try {
      const response = await apiPost<{ started?: boolean }>(`/api/admin/monitor/servers/${target.id}/probe/upgrade`)
      if (response?.started !== true) throw new Error('接口未确认启动探针任务，请刷新核对状态。')
      setProbeJobHints(old => ({ ...old, [target.id]: target.probe_upgraded_at || 0 }))
      setProbePollResult('')
      setProbeTarget(null)
      toast.success(`已提交「${target.name}」探针任务，等待服务器回报`)
    } catch (e: any) { toast.error(safeMachineFailure('probe',e?.message)) }
    finally { probeWriteLock.current = false; setProbeSubmitting(false) }
  }


  useEffect(() => {
    if (tab !== 'monitor') return
    const token = ++lastChart.current
    const end = Math.floor(Date.now() / 1000)
    setChartError('')
    setTimeline(undefined)
    setAvailability(undefined)
    setHistory(undefined)
    Promise.allSettled([
      apiGet<HealthTimeline>(`/api/admin/monitor/health-timeline?from=${end - rangeSeconds[range]}&to=${end}`),
      apiGet<AvailabilityHeatmap>(`/api/admin/monitor/heatmap?range=${availableRange}`),
      selectedId == null ? Promise.resolve(null) : apiGet<TrafficStatus>(`/api/admin/monitor/servers/${selectedId}/traffic-status?from=${end - rangeSeconds[range]}&to=${end}`),
    ]).then(([flow, health, details]) => {
      if (token !== lastChart.current) return
      const flowValid = flow.status === 'fulfilled' && Array.isArray(flow.value?.machines)
      const healthValid = health.status === 'fulfilled' && Array.isArray(health.value?.servers)
      const detailsValid = details.status === 'fulfilled' && (selectedId == null || (Array.isArray(details.value?.points) && Array.isArray(details.value?.gaps)))
      if (flowValid) setTimeline(flow.value)
      if (healthValid) setAvailability(health.value)
      if (detailsValid && details.value) setHistory(details.value)
      if (!flowValid || !healthValid || !detailsValid) setChartError('部分历史采样暂不可用，可重试。')
    })
    return () => { lastChart.current += 1 }
  }, [tab, range, availableRange, selectedId, refresh])

  const [sshKeyFiles,setSSHKeyFiles]=useState<{name:string;readable:boolean;mode_ok:boolean}[]>([])
  const [sshKeyState,setSSHKeyState]=useState<'loading'|'ready'|'unconfigured'|'error'>('loading')
  useEffect(()=>{
    if(!drawerOpen) return
    const ctl=new AbortController()
    setSSHKeyFiles([]);setSSHKeyState('loading')
    apiGet<{configured:boolean;files:{name:string;readable:boolean;mode_ok:boolean}[]}>('/api/admin/ssh-keys',{signal:ctl.signal})
      .then(data=>{if(!ctl.signal.aborted){setSSHKeyFiles(Array.isArray(data?.files)?data.files:[]);setSSHKeyState(data?.configured?'ready':'unconfigured')}})
      .catch(()=>{if(!ctl.signal.aborted)setSSHKeyState('error')})
    return ()=>ctl.abort()
  },[drawerOpen])
  const setExtra = (name: string, value: string | boolean) => setFormExtra((p) => ({ ...p, [name]: value }))
  const openCreate = () => {
    setEditing(null)
    setFormName('')
    setFormHost('')
    setFormPort('22')
    setFormUser('root')
    setFormPass('')
    setFormLoc('')
    setFormExtra({ enabled: true })
    setDrawerOpen(true)
  }

  const openEdit = (s: ServerItem) => {
    setEditing(s)
    setFormName(s.name)
    setFormHost(s.host)
    setFormPort(String(s.port || 22))
    setFormUser(s.ssh_user || 'root')
    setFormPass('')
    setFormLoc(s.location || '')
    setFormExtra(serverExtra(s))
    setDrawerOpen(true)
  }

  const handleSave = async () => {
    const port = Number(formPort)
    if (!formName.trim() || !formHost.trim() || !Number.isInteger(port) || port < 1 || port > 65535) {
      toast.error('请填写名称、主机地址和 1–65535 的 SSH 端口')
      return
    }
    setSaving(true)
    try {
      const payload: Record<string, any> = {
        name: formName.trim(),
        host: formHost.trim(),
        port: Number(formPort) || 22,
        ssh_user: formUser.trim() || 'root',
        location: formLoc.trim(),
        ...formExtra,
      }
      for (const key of ['ssh_key', 'ssh_key_pass', 'sudo_password']) { if (!payload[key]) delete payload[key] }
      if (formPass) payload.ssh_password = formPass
      if (editing) {
        // Compare normalized inputs with the row captured on open. A background
        // refresh may have replaced the live list while the drawer was open.
        const patch = changedFields(payload, {
          name: editing.name.trim(), host: editing.host.trim(), port: editing.port || 22,
          ssh_user: editing.ssh_user?.trim() || 'root', location: editing.location?.trim() || '',
          ...serverExtra(editing),
        })
        if (!Object.keys(patch).length) return toast.info('没有需要保存的修改')
        await apiPut(`/api/admin/servers/${editing.id}`, patch)
        toast.success('服务器资料已更新')
      } else {
        await apiPost('/api/admin/servers', payload)
        toast.success('服务器已添加')
      }
      setDrawerOpen(false)
      load()
    } catch (e: any) {
      toast.error(e?.message || '保存失败')
    } finally {
      setSaving(false)
    }
  }

  if (loading && servers.length === 0) return <LoadingState text="加载服务器与监控…" />
  if (error && servers.length === 0) return <ErrorState message={error} onRetry={load} />

  const monList = selectedId == null ? monitorServers : monitorServers.filter((m) => m.id === selectedId)
  const onlineCount = summary?.online
  const offlineCount = summary?.offline
  const openAssets = (m: ServerItem) => {
    setCalibration('')
    const form: AssetsDraft = {
      provider: m.provider || '', location: m.location || '', spec: m.spec || '', price: m.price ?? 0, notes: m.notes || '',
      expiry_date: m.expiry_date || 0, traffic_limit_bytes: m.traffic_limit_bytes || 0, public_show_traffic: m.public_show_traffic ?? true,
      public_show_price: m.public_show_price ?? true, probe_enabled: m.probe_enabled ?? false,
      traffic_reset_day: m.traffic_reset_day || 1, traffic_reset_minute: m.traffic_reset_minute ?? 0,
      traffic_accounting_mode: m.traffic_accounting_mode ?? 'sum', traffic_alert_percent: m.traffic_alert_percent || 80,
      expiry_notify_enabled: m.expiry_notify_enabled ?? false, expiry_notify_days: m.expiry_notify_days || 3,
      expiry_notify_mode: m.expiry_notify_mode ?? 'count', expiry_notify_count: m.expiry_notify_count || 1,
    }
    setAssets({ id: m.id, name: m.name, local: m.local, form, original: form })
  }
  const applyCalibration = async () => {
    if (!assets || assetsSaving) return
    const bytes = Math.round(Number(calibration) * 1024 ** 3)
    if (!calibration.trim() || !Number.isSafeInteger(bytes) || bytes < 0) return toast.error('请输入有效的已用流量')
    setAssetsSaving(true)
    try {
      await apiPut(`/api/admin/servers/${assets.id}/traffic-calibration`, { used_bytes: bytes })
      setCalibrationConfirm(false)
      setCalibration('')
      toast.success('已校准已保存计费周期的流量')
      void load()
    } catch (e: any) { toast.error(e?.message || '流量校准失败') }
    finally { setAssetsSaving(false) }
  }
  const setAssetField = <K extends keyof AssetsDraft,>(key: K, value: AssetsDraft[K]) => setAssets((draft) => draft && ({ ...draft, form: { ...draft.form, [key]: value } }))
  const saveAssets = async () => {
    if (!assets || assetsSaving) return
    if (assets.form.expiry_notify_enabled && !assets.form.expiry_date) return toast.error('启用到期提醒前请先填写到期时间')
    setAssetsSaving(true)
    try {
      const patch = changedFields(assets.form, assets.original)
      if (assets.local) delete patch.probe_enabled
      if (!Object.keys(patch).length) return toast.info('没有需要保存的修改')
      await apiPut(`/api/admin/servers/${assets.id}/monitor`, patch)
      setAssets(null)
      toast.success('已保存资产')
      void load()
    } catch (e: any) {
      toast.error(e?.message || '资产保存失败')
    } finally { setAssetsSaving(false) }
  }
  const saveVisibility = async (m: ServerItem, v: 'public' | 'admin' | 'hidden' | boolean) => {
    try {
      await apiPut(`/api/admin/servers/${m.id}/monitor`, m.local ? { home_visibility: v } : { public_visible: v })
      setMonitorServers((prev) => prev.map((x) => x.id === m.id ? { ...x, public_visible: v === true || v === 'public', ...(typeof v === 'string' ? { home_visibility: v } : {}) } : x))
      toast.success(v === true || v === 'public' ? '已允许首页公开' : '已从公开首页隐藏')
    } catch (e: any) { toast.error(e?.message || '更新失败') }
  }
  const probeEnabledCount = servers.filter((s) => s.probe_enabled).length

  const coreEligible = (server: ServerItem, version?: NodeVersion, release?: string) =>
    server.enabled !== false && server.status === 'online' && version?.upgradable === true && !version.error && !!version.checked_at && coreNeedsUpgrade(version.version,release)
  const probeEligible = (server: ServerItem) => isRemoteProbe(server) && server.enabled !== false && server.status === 'online' && server.probe_enabled === true && !!server.probe_version && !!server.probe_target_version && server.probe_outdated === true
  const eligibleUpdates = updateKind === 'core'
    ? monitorServers.filter(row=>servers.some(s=>s.id===row.id&&s.enabled!==false)&&coreEligible(row,versions?.nodes?.find(v=>v.server_id===row.id),versions?.current_release_version)&&!versions?.nodes?.find(v=>v.server_id===row.id)?.upgrading)
    : monitorServers.filter(row=>probeEligible(row)&&!row.probe_upgrading&&!probeJobHints[row.id])
  const reportedProbeTargets = [...new Set(monitorServers.filter(isRemoteProbe).map(row=>row.probe_target_version).filter(Boolean))]
  const componentTarget = updateKind === 'core' ? versions?.current_release_version : (reportedProbeTargets.length===1 ? reportedProbeTargets[0] : undefined)
  const executeUpdates = async () => {
    if (!updateConfirm || updateController.current || probeWriteLock.current || confirmBusy) return
    const {kind,rows}=updateConfirm
    const ctrl=new AbortController()
    updateController.current=ctrl
    setUpdateBusy(true);setUpdateConfirm(null)
    setUpdateRun({kind,rows,states:Object.fromEntries(rows.map(row=>[row.id,'queued']))})
    try {
      await runMachineUpgrades({
        rows, signal:ctrl.signal,
        read:async()=>{
          const options={signal:ctrl.signal,timeoutMs:9000}
          const [mon,core]=await Promise.all([apiList<ServerItem>('/api/admin/monitor/servers',options),apiGet<VersionReport>('/api/admin/nodes/singbox',options)])
          const jobs=new Map<number,UpgradeJob>()
          for(const r of mon){
            const v=core?.nodes?.find(n=>n.server_id===r.id)
            jobs.set(r.id,{running:!!(r.probe_upgrading||v?.upgrading),finishedAt:kind==='probe'?r.probe_upgraded_at:v?.upgraded_at,failed:!!(kind==='probe'?r.probe_upgrade_error:v?.upgrade_error),eligible:kind==='probe'?probeEligible(r):coreEligible(r,v,core?.current_release_version)})
          }
          for(const v of core?.nodes||[])if(!jobs.has(v.server_id)&&v.upgrading) jobs.set(v.server_id,{running:true})
          if(!ctrl.signal.aborted){setMonitorServers(mon);setVersions(core)}
          return jobs
        },
        start:async row=>(await apiPost<{started?:boolean}>(kind==='core'?`/api/admin/nodes/${row.id}/singbox/upgrade`:`/api/admin/monitor/servers/${row.id}/probe/upgrade`,undefined,{signal:ctrl.signal,timeoutMs:10000}))?.started===true,
        wait:()=>new Promise(resolve=>window.setTimeout(resolve,5000)),
        report:(id,state)=>setUpdateRun(prev=>prev ? {...prev,states:{...prev.states,[id]:state}} : prev),
      })
    }finally{
      if(updateController.current===ctrl){updateController.current=null;if(!ctrl.signal.aborted)setUpdateBusy(false)}
    }
  }
  const versionFor = (id: number) => versions?.nodes?.find((v) => v.server_id === id)
  const localVersion = versionFor(0)
  const localManaged = versions?.local_managed
  async function changeLocalManagement() {
    if (localTarget === null || confirmBusy) return
    setConfirmBusy(true)
    try {
      const result = await apiPut<VersionReport>('/api/admin/nodes/singbox/local', { enabled: localTarget, confirm: true })
      if (result?.local_managed !== localTarget) throw new Error('请刷新核对本机托管状态')
      setVersions(previous => ({ ...previous, local_managed: localTarget }))
      setLocalTarget(null)
      toast.success(localTarget ? '已开启托管，正在检测并下发配置。' : '已关闭托管，本机服务仍可能运行。')
      void load()
    } catch (e: any) {
      toast.error(e?.message || '保存本机托管状态失败')
    } finally {
      setConfirmBusy(false)
    }
  }
  const saveOrder = async (i: number, delta: number) => {
    const to = i + delta
    if (to < 0 || to >= servers.length) return
    const rows = [...servers]
    ;[rows[i],rows[to]] = [rows[to],rows[i]]
    try {
      await apiPost('/api/admin/servers/reorder', { ids: rows.map((s) => s.id) })
      setServers(rows)
    } catch (e: any) { toast.error(e?.message || '排序保存失败') }
  }
  const refreshVersions = async () => {
    try { await apiPost('/api/admin/nodes/singbox/refresh'); toast.success('已开始检测内核；完成后刷新查看结果。') }
    catch (e: any) { toast.error(e?.message || '内核检测未启动') }
  }
  const checkTCP = async (targets: ServerItem[], batch = false) => {
    if (tcpController.current || !targets.length) return
    const controller = new AbortController()
    tcpController.current = controller
    setTCPConfirm(false)
    setTCPBatch(batch)
    try {
      for (const target of targets) {
        if (controller.signal.aborted) break
        setTCPPending(target.id)
        let result: TCPResult
        try {
          const response = await apiPost<TCPResult>(`/api/admin/servers/${target.id}/tcp-check`, undefined, { signal: controller.signal, timeoutMs: 6500 })
          result = response && ['reachable', 'unreachable', 'unavailable'].includes(response.state)
            ? response : { state: 'unavailable', checked_at: 0, reason: '未取得检测结果' }
        } catch (error: any) {
          result = { state: 'unavailable', checked_at: 0, reason: error?.message || '未取得检测结果，请稍后重试' }
        }
        if (controller.signal.aborted) break
        setTCPResults((previous) => ({ ...previous, [target.id]: { ...result, configKey: tcpKey(target) } }))
      }
    } finally {
      tcpController.current = null
      setTCPPending(null)
      setTCPBatch(false)
    }
  }
  const tcpTargets = servers.filter((server) => server.id > 0 && server.enabled !== false)
  const saveDNS = async () => {
    if (!dns) return
    setDNSSaving(true)
    try {
      const { s, ...body } = dns
      await apiPost(`/api/admin/servers/${s.id}/dns`, body)
      setDNSConfirm(false)
      setDNS(null)
      toast.success('域名已保存')
      void load()
    } catch (e: any) { toast.error(e?.message || '保存域名失败') }
    finally { setDNSSaving(false) }
  }

  return (
    <div className="sv88-board">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">服务器</h1>
          <p className="text-xs text-muted-foreground">服务器资料、探针与告警集中处理</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => navigate('/admin/setup?from=servers')}>
            <Compass className="h-3.5 w-3.5" /> 配置向导
          </Button>
          <Button variant="outline" size="sm" onClick={load}>
            <RefreshCw className="h-3.5 w-3.5" /> 刷新
          </Button>
          <Button size="sm" onClick={openCreate}>
            <Plus className="h-3.5 w-3.5" /> 新增服务器
          </Button>
        </div>
      </div>

      {/* 原型 .sv88-kpis 5 列左侧色条概览 */}
      <section aria-label="服务器概览" className="sv88-kpis">
        <div data-tone="good">
          <strong>{servers.length}</strong>
          <span>服务器总数</span>
        </div>
        <div data-tone="good">
          <strong>{onlineCount ?? '—'}</strong>
          <span>在线节点</span>
        </div>
        <div data-tone={offlineCount == null ? 'neutral' : offlineCount > 0 ? 'warn' : 'good'}>
          <strong>{offlineCount ?? '—'}</strong>
          <span>离线 / 未报</span>
        </div>
        <div data-tone="good">
          <strong>{probeEnabledCount}</strong>
          <span>已启用探针</span>
        </div>
        <div data-tone={alerts.length > 0 ? 'warn' : 'good'}>
          <strong>{summary?.alerts_unread ?? '—'}</strong>
          <span>未读告警</span>
        </div>
      </section>

      <Tabs
        value={tab}
        onValueChange={(v) => {
          if (location.pathname !== '/admin/servers' && v === 'servers') {
            navigate('/admin/servers')
          } else {
            setSearchParams(v === 'monitor' ? { tab: 'monitor' } : {}, { replace: true })
          }
        }}
      >
        <TabsList>
          <TabsTrigger value="servers">服务器 ({servers.length})</TabsTrigger>
          <TabsTrigger value="monitor">
            监控与告警 {alerts.length > 0 && `(${alerts.length})`}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="servers">
          <section className="qzmon-panel mb-3" aria-label="机器更新">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <FilterChoices label="更新组件" value={updateKind} options={[[ 'core', 'sing-box 内核' ], [ 'probe', '资源探针' ]]} disabled={updateBusy} onChange={setUpdateKind} />
              <p className="text-sm text-muted-foreground" role="status">{!componentTarget ? '暂未获取目标版本' : eligibleUpdates.length ? `待升级 ${eligibleUpdates.length} 台` : '暂无待升级机器'}{componentTarget && <span className="ml-2 text-xs">{updateKind==='core'?'内核目标':'探针目标'} {componentTarget}</span>}</p>
              <Button className="shrink-0 sm:ml-auto" disabled={updateBusy||!componentTarget||!eligibleUpdates.length} onClick={()=>setUpdateConfirm({kind:updateKind,rows:eligibleUpdates})}>{updateBusy?'升级中…':'一键升级'}</Button>
            </div>
            {updateRun && <details className="border-t border-border pt-2 text-xs">
              <DisclosureSummary className="cursor-pointer" aria-live="polite">
                {updateTypeLabel[updateRun.kind]}{updateBusy?'升级进度':'升级结果'}：{(['completed','failed','unknown','running','queued','skipped'] as const).map(state=>({state,count:Object.values(updateRun.states).filter(value=>value===state).length})).filter(item=>item.count).map(({state,count})=>`${updateStatusLabel[state]} ${count} 台`).join(' · ')}
              </DisclosureSummary>
              <ul className="mt-1 max-h-48 space-y-1 overflow-auto">{updateRun.rows.map(row=><li key={row.id}>{row.name}：{updateStatusLabel[updateRun.states[row.id]]}</li>)}</ul>
            </details>}
          </section>
          <details className="sv88-disclosure">
            <DisclosureSummary><strong>中转链路计量</strong><small>{relay && typeof relay.per_user_enabled === 'boolean' ? relay.per_user_enabled ? '逐用户统计已启用' : '逐用户统计未启用' : '状态暂不可用'}</small></DisclosureSummary>
            <div className="sv88-disclosed"><p>逐用户统计仅适用于支持的中转协议。机器流量和用户扣量仍分开，不重复计入。{relay && !relay.enabled && ' 启用中转链路计量后可设置逐用户统计。'}</p>
              {typeof relay?.per_user_enabled === 'boolean' && <Switch aria-label="逐用户中转统计" disabled={!relay.enabled} checked={relay.per_user_enabled} onCheckedChange={setRelayConfirm} />}
            </div>
          </details>
          <header className="sv88-toolbar mt-3"><div><h2>服务器列表</h2>{versions?.min_supported && <Badge variant="outline">内核要求 ≥ {versions.min_supported}</Badge>}</div><div className="flex flex-wrap items-center gap-2">
            {tcpBatch ? <Button size="sm" variant="outline" onClick={() => tcpController.current?.abort()}>停止 TCP 检测</Button> : <Button size="sm" variant="outline" disabled={!tcpTargets.length || tcpPending != null} onClick={() => setTCPConfirm(true)}>全部 TCP 检测</Button>}
            <Button size="sm" variant="outline" onClick={() => void refreshVersions()}>重新检测内核</Button>
          </div></header>
          <details className="sv88-disclosure">
            <DisclosureSummary><strong>状态检测说明</strong></DisclosureSummary>
            <div className="sv88-disclosed"><p>TCP 只从面板验证各已启用服务器的一条已配置入站，不验证 SSH、内核或实际用户链路。未取得结果不等于阻断，探针状态单独显示。</p></div>
          </details>
          {versions?.current_release_version && <div className="mb-2 text-xs text-muted-foreground">当前发布内核 {versions.current_release_version}</div>}
          {servers.length === 0 ? (
            <EmptyState
              title="暂无远程服务器"
              action={
                <Button size="sm" onClick={openCreate}>
                  <Plus className="h-3.5 w-3.5" /> 新增服务器
                </Button>
              }
            />
          ) : (
            <div className="sv88-list">
              {servers.map((s, idx) => {
                const version = versionFor(s.id)
                const savedTCP = tcpResults[s.id]
                const tcp = savedTCP?.configKey === tcpKey(s) ? savedTCP : undefined
                const tone = s.enabled === false ? 'neutral' : version?.error || version?.too_old || s.status === 'error' ? 'warn' : connections[s.id]?.status === 'SSH 已连通' ? 'good' : 'neutral'
                return <article
                  key={s.id}
                  className="sv88-server"
                  data-tone={tone}
                >
                  <div className="sv88-asset">
                    <div className="sv88-assethead">
                      <div>
                        <span className="sv88-rank">{idx + 1}</span>
                        <h3>{s.name}</h3>
                        {s.location && <Badge variant="outline">{s.location}</Badge>}
                      </div>
                      <div className="sv88-control">
                        <Button size="sm" variant="ghost" aria-label={'上移 ' + s.name} disabled={idx === 0} onClick={() => void saveOrder(idx, -1)}><ArrowUp size={14} /></Button>
                        <Button size="sm" variant="ghost" aria-label={'下移 ' + s.name} disabled={idx === servers.length - 1} onClick={() => void saveOrder(idx, 1)}><ArrowDown size={14} /></Button>
                        <Switch aria-label={'启用 ' + s.name} checked={s.enabled !== false} onCheckedChange={(enabled) => setEnableConfirm({ s, enabled })} />
                      </div>
                    </div>

                    <dl className="sv88-address">
                      <dt>主机地址</dt>
                      <dd className="font-mono">
                        {s.host.includes(':') ? '[' + s.host + ']' : s.host}:{s.port || 22}
                      </dd>
                      <dt>SSH 用户</dt>
                      <dd className="font-mono">{s.ssh_user || 'root'}</dd>
                      {s.domain && (
                        <>
                          <dt>绑定域名</dt>
                          <dd className="font-mono">{s.domain}</dd>
                        </>
                      )}
                      {s.host_v6 && <><dt>IPv6 接入</dt><dd className="font-mono">{s.host_v6}</dd></>}
                      {s.domain_v6 && <><dt>IPv6 域名</dt><dd className="font-mono">{s.domain_v6}</dd></>}
                    </dl>

                    <div className="sv88-cardactions">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={s.enabled === false}
                        onClick={async () => {
                          setConnections((p) => ({ ...p, [s.id]: { status: '正在检测', ts: Math.floor(Date.now() / 1000) } }))
                          try {
                            await apiPost(`/api/admin/servers/${s.id}/test`)
                            setConnections((p) => ({ ...p, [s.id]: { status: 'SSH 已连通', ts: Math.floor(Date.now() / 1000) } }))
                            toast.success(`「${s.name}」SSH 连通`)
                            void load()
                          } catch (e: any) {
                            setConnections((p) => ({ ...p, [s.id]: { status: 'SSH 检测失败', ts: Math.floor(Date.now() / 1000) } }))
                            toast.error(e?.message || '探测失败')
                          }
                        }}
                      >
                        SSH 检测
                      </Button>
                      <AdminPortCheck serverId={s.id} port={s.port || 22} label="SSH 端口检查" target={s.name} />
                      <Button variant="outline" size="sm" onClick={() => setCycleTarget({ id: s.id, name: s.name })}>流量分析</Button>
                      <Button variant="outline" size="sm" onClick={() => navigate(`/admin/setup?from=servers&server=${s.id}`)}>配置向导</Button>
                      <Button variant="outline" size="sm" onClick={() => openDNS(s)}>子域名</Button>
                      <Button variant="outline" size="sm" onClick={() => setConfirmOp({ s, kind: 'rebuild' })}>下发配置</Button>
                      <Button variant="outline" size="sm" disabled={updateBusy || version?.upgradable === false || version?.upgrading} onClick={() => setConfirmOp({ s, kind: 'upgrade' })}>
                        <Terminal className="h-3.5 w-3.5" /> 托管升级内核
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => openEdit(s)}>
                        <Edit3 className="h-3.5 w-3.5" /> 编辑
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`删除 ${s.name}`}
                        onClick={() => setDeleteTarget(s)}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-[var(--status-danger)]" />
                      </Button>
                    </div>
                  </div>

                  <div className="sv88-runtime">
                    <header>
                      <h4>
                        <Server className="h-3.5 w-3.5" /> 运行信号
                      </h4>
                      <span className="sv88-dottext" data-tone={tone}>
                        {s.enabled === false ? '已停用' : connections[s.id]?.status || (s.status === 'error' ? '连接异常' : '已启用')}
                      </span>
                    </header>
                    <dl>
                      <div>
                        <dt>TCP 连通</dt>
                        <dd className="flex min-w-0 flex-wrap items-center gap-2">
                          <span role="status" className="sv88-dottext" data-tone={tcp?.state === 'reachable' ? 'good' : tcp?.state === 'unreachable' ? 'warn' : 'neutral'} title={tcp?.reason ? tcpReasons[tcp.reason] || tcp.reason : undefined}>
                            {s.enabled === false ? '已停用 · 未检测' : tcpPending === s.id ? '检测中…' : tcp?.state === 'reachable' ? `TCP 可达${typeof tcp.ms === 'number' ? ' · ' + Math.round(tcp.ms) + ' ms' : ''}` : tcp?.state === 'unreachable' ? '面板侧未连通' : tcp ? (tcp.reason && (tcpReasons[tcp.reason] || tcp.reason)) || '未取得检测结果' : '尚未检测'}
                          </span>
                          {tcp?.port ? <small>端口 {tcp.port}</small> : null}
                          {tcp?.checked_at ? <small>{fmtDateTime(tcp.checked_at)}</small> : null}
                          <Button size="sm" variant="ghost" disabled={s.enabled === false || tcpPending != null || tcpBatch} aria-label={`TCP 检测：${s.name}`} onClick={() => void checkTCP([s])}>{tcp ? '重测' : '检测'}</Button>
                        </dd>
                      </div>
                      <div>
                        <dt>SSH 连通</dt>
                        <dd>{s.enabled === false ? '已停用' : connections[s.id]?.status || '尚未检测'}{connections[s.id] && ' · ' + fmtDateTime(connections[s.id].ts)}</dd>
                      </div>
                      <div>
                        <dt>内核</dt>
                        <dd className="flex flex-wrap items-center gap-1.5 font-mono">
                          <span>{version?.version || s.singbox_version || '暂无版本记录'}</span>
                          {version?.upgrading ? <span className="font-sans text-xs">正在安装</span> : s.enabled !== false && !version?.error && !!version?.checked_at && coreNeedsUpgrade(version?.version,versions?.current_release_version) ? <UpgradeChip description={compareCoreRelease(version?.version,versions?.current_release_version) === -1 ? `已检查的 sing-box 内核 ${version?.version} 低于发布目标 ${versions?.current_release_version}` : `已检查的 sing-box 内核 ${version?.version} 与发布目标 ${versions?.current_release_version} 构建不同`}/> : null}
                        </dd>
                      </div>
                      <div>
                        <dt>监控探针</dt>
                        <dd>
                          {s.probe_enabled
                            ? `已启用${s.probe_version ? ` (${s.probe_version})` : ''}`
                            : '未启用'}
                        </dd>
                      </div>
                      <div><dt>内核检测时间</dt><dd>{version?.checked_at ? fmtDateTime(version.checked_at) : '未记录'}</dd></div>
                      <div><dt>发布目标</dt><dd className="font-mono">{versions?.current_release_version || '未记录'}</dd></div>
                      {versions?.min_supported && <div><dt>最低兼容要求</dt><dd>{versions.min_supported}{version?.too_old?' · 低于兼容要求':''}</dd></div>}
                      {version?.error && <div><dt>版本检测</dt><dd><MachineFailure title="版本检测未通过" reason={safeMachineFailure('check',version.error)} at={version.checked_at}/></dd></div>}
                      {version?.version && <div><dt>能力标记</dt><dd>{[version.has_vision_framing_fix && 'Vision', version.has_transport_read_buffer_fix && 'WS / HTTPUpgrade', version.has_trojan_handshake_fix && 'Trojan'].filter(Boolean).join(' · ') || '未记录'}</dd></div>}
                    </dl>
                    {!pushTickets[s.id] && pushStates[String(s.id)]?.state==='failed' && <MachineFailure title="配置下发失败" reason={safeMachineFailure('push',pushStates[String(s.id)].error)} recovered={pushStates[String(s.id)].recovery==='restored'} at={pushStates[String(s.id)].at} disabled={updateBusy||confirmBusy||s.enabled===false||pushScopeBlocked===s.id} onRetry={()=>setConfirmOp({s,kind:'retry-push'})}/>}
                    {pushTickets[s.id] || pushStates[String(s.id)]?.state==='pending' || pushStates[String(s.id)]?.state==='running' ? <p className="text-xs text-muted-foreground" role="status">配置下发处理中，等待结果</p> : null}
                    {pushScopeBlocked===s.id && <p className="text-xs text-muted-foreground">当前配置涉及多台机器，未发起单机重试。请到 <Link to="/admin/singbox">入站配置</Link> 的「出口链路拓扑」核对同步范围。</p>}
                    {version?.upgrade_error && !version.upgrading && <MachineFailure title="内核升级失败" reason={safeMachineFailure('core',version.upgrade_error)} at={version.upgraded_at} disabled={updateBusy||confirmBusy||version.upgradable===false} onRetry={()=>setConfirmOp({s,kind:'upgrade',retry:true})}/>}
                  </div>
                </article>
              })}
            </div>
          )}
          {localVersion && <article className="sv88-local mt-3 flex-wrap gap-3">
            <div>
              <h3>{localVersion.name}<Badge variant="outline">{localManaged === false ? '未托管' : '本机'}</Badge></h3>
              {localManaged === false
                ? <small>仅采集系统资源，跳过本机内核检测、配置下发和流量采集。</small>
                : <small>{localVersion.version || '暂无版本记录'}{localVersion.checked_at ? ' · 检查于 ' + fmtDateTime(localVersion.checked_at) : ''}</small>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {typeof localManaged === 'boolean' && <>
                <Label htmlFor="manage-local-core">托管本机 sing-box</Label>
                <Switch id="manage-local-core" checked={localManaged} disabled={confirmBusy || updateBusy || localVersion.upgrading} onCheckedChange={setLocalTarget} />
              </>}
              <Button size="sm" variant="outline" onClick={() => navigate('/admin/monitor/0')}>本机监控</Button>
              <Button size="sm" variant="outline" disabled={localManaged === false || updateBusy || localVersion.upgradable === false || localVersion.upgrading} onClick={() => setConfirmOp({ s: { id: 0, name: localVersion.name, host: '' }, kind: 'upgrade' })}>托管升级内核</Button>
            </div>
          </article>}
          <ConfirmDialog open={localTarget !== null} loading={confirmBusy} onOpenChange={open => { if (!open && !confirmBusy) setLocalTarget(null) }}
            title={localTarget ? '开启本机 sing-box 托管？' : '关闭本机 sing-box 托管？'}
            description={localTarget ? '将立即检测本机内核并下发配置，可能重启服务并短暂中断现有连接。' : '将停止本机检测、配置下发和流量采集。入站、订阅和历史记录会保留。已启动的服务仍会运行，旧凭据可能继续有效。'}
            confirmText={localTarget ? '确认开启' : '确认关闭'} onConfirm={changeLocalManagement} />
        </TabsContent>

        <TabsContent value="monitor" className="space-y-4">
          {selectedId != null && <div className="flex flex-wrap items-center gap-2"><Button size="sm" variant="outline" onClick={() => navigate('/admin/servers?tab=monitor')}><ArrowLeft size={14} /> 返回监控总览</Button><strong>{monList[0]?.name || '机器详情'}</strong></div>}
          {monitorError && <p role="status" className="qzmon-empty">{monitorError} <Button size="sm" variant="outline" onClick={() => setRefresh((r) => r + 1)}>重试</Button></p>}
          {selectedId == null ? <div className="qzmon-kpis">
            <div className="qzmon-card"><span>服务器</span><strong>{summary?.total_servers ?? '—'}</strong></div>
            <div className="qzmon-card"><span>探针在线 / 离线</span><strong>{summary?.online ?? '—'} / {summary?.offline ?? '—'}</strong></div>
            <div className="qzmon-card"><span>未读告警</span><strong>{summary?.alerts_unread ?? '—'}</strong></div>
            <div className="qzmon-card"><span>内存总量</span><strong>{displayBytes(summary?.summary?.total_mem_used)} / {displayBytes(summary?.summary?.total_mem_total)}</strong></div>
            <div className="qzmon-card"><span>磁盘总量</span><strong>{displayBytes(summary?.summary?.total_disk_used)} / {displayBytes(summary?.summary?.total_disk_total)}</strong></div>
          </div> : null}

          {(selectedId == null || selectedId === 0) && <LocalInboundHealth sample={summary?.local_inbound_health} />}

          <section className="qzmon-panel">
            <div className="qzmon-head">
              <div>
                <h3>
                  <Activity size={16} /> 网络监控
                </h3>
                <p>按统一时间轴展示各机器采样流量深浅；探针中断不补零</p>
              </div>
              <div className="qzmon-range">
                {(['6h', '24h', '7d', '30d'] as const).map((r) => (
                  <Button
                    key={r}
                    size="sm"
                    variant={range === r ? 'default' : 'outline'}
                    onClick={() => setRange(r)}
                  >
                    近 {r}
                  </Button>
                ))}
              </div>
            </div>

            <div className="qzmon-legend">
              <span>
                <i data-kind="flow" /> 探针在报
              </span>
              <span>
                <i data-kind="none" /> 缺采样
              </span>
              <span>
                <i data-kind="gap" /> 探针中断
              </span>
            </div>

            {chartError && <p role="status" className="qzmon-empty">{chartError} <Button size="sm" variant="outline" onClick={() => setRefresh((r) => r + 1)}>重试</Button></p>}
            <HeatTimeAxis times={timeline?.machines?.find(row=>row.cells?.length && (selectedId == null || row.server_id === selectedId))?.cells?.map(cell=>cell.ts*1000) ?? []} />
            {(timeline?.machines || []).filter((row) => selectedId == null || row.server_id === selectedId).map((row) => {
              const cells = groupHealthCells(row.cells || [])
              const maxBytes = Math.max(1, ...cells.map((cell) => cell.bytes ?? 0))
              return <div key={row.server_id} className="qzmon-timeline-row">
                <button type="button" className="text-left hover:underline" onClick={() => navigate(`/admin/monitor/${row.server_id}`)}>{row.name}</button>
                {row.empty || !cells.length ? <span className="text-muted-foreground">该时段暂无采样</span> : (
                  <div className="qzmon-cells" style={{ gridTemplateColumns: `repeat(${cells.length}, minmax(0,1fr))` }}>
                    {cells.map((slot) => {
                      const title = fmtDateTime(slot.first) + (slot.last > slot.first ? ' 至 ' + fmtDateTime(slot.last) : '') + ' · ' + healthCellLabel(slot) + (slot.known ? ' · ' + (slot.partial ? '部分已采样 ' : '') + fmtBytes(slot.bytes ?? 0) : '')
                      const kind = slot.state === 'online' ? 'flow' : slot.state
                      return <span key={slot.ts} role="img" aria-label={title} title={title} className="qzmon-cell" data-kind={kind} style={kind === 'flow' ? { opacity: slot.known ? 0.35 + 0.65 * Math.min(1, (slot.bytes || 0) / maxBytes) : 0.55 } : undefined} />
                    })}
                  </div>
                )}
              </div>
            })}
            {timeline?.machines.length === 0 && <p className="qzmon-empty">暂无网络监控采样</p>}
          </section>
          {selectedId != null && monList.length>0 && <MachineProbeHistory key={`probe-${selectedId}`} serverId={selectedId} />}
          {selectedId != null && history && <MachineTrafficHistory report={history} />}
          {selectedId != null && monList.length>0 && <CustomMachineTrafficHistory key={`traffic-${selectedId}`} serverId={selectedId} />}

          <section className="qzmon-panel" aria-label="机器可用性">
            <div className="qzmon-head"><div><h3>机器可用性</h3><p>负载分级，独立于网络采样和流量。</p></div><div className="qzmon-range">
              {(['1h', '6h', '24h', '7d'] as const).map((r) => <Button key={r} size="sm" variant={r === availableRange ? 'default' : 'outline'} onClick={() => setAvailableRange(r)}>近 {r}</Button>)}
            </div></div>
            {availability?.servers.length === 0 && <p className="qzmon-empty">暂无机器负载记录</p>}
            <HeatTimeAxis times={availability?.buckets?.map(ts=>ts*1000) ?? []} />
            {availability?.servers.map((row, i) => {
              if (selectedId != null && row.id !== selectedId) return null
              const states = availability.matrix[i] || []
              return <div key={row.id} className="qzmon-timeline-row"><b>{row.name}</b><div className="qzmon-cells" style={{ gridTemplateColumns: `repeat(${Math.max(1, availability.buckets.length)},minmax(0,1fr))` }}>
                {availability.buckets.map((ts, n) => <span key={ts} role="img" aria-label={availabilityLabel(states[n])} title={fmtDateTime(ts) + ' · ' + availabilityLabel(states[n])} className="qzmon-cell" style={{ background: ['var(--status-ok)', 'var(--status-warn)', 'var(--status-danger)'][states[n]] || 'var(--muted)' }} />)}
              </div></div>
            })}
            <p className="mt-2 text-xs text-muted-foreground">正常 · 高负载 · 严重负载 · 离线或无数据</p>
          </section>

          {probePollResult && <p role="status" className="text-xs text-muted-foreground">{probePollResult}</p>}
          <div className="qzmon-cards">
            {monList.map((m) => {
              const online = m.status === 'online'
              const trend = selectedId == null ? groupHealthCells((timeline?.machines || []).find(row => row.server_id === m.id)?.cells || [], 28) : []
              const disabled = !m.local && m.probe_enabled === false
              const probePending = isRemoteProbe(m) && (m.probe_upgrading || probeJobHints[m.id] != null)
              const cpu = typeof m.metrics?.cpu_percent === 'number' ? Math.round(m.metrics.cpu_percent) : undefined
              const mem = m.metrics?.mem_total
                ? Math.round(((m.metrics.mem_used || 0) / m.metrics.mem_total) * 100)
                : undefined
              const disk = m.metrics?.disk_total
                ? Math.round(((m.metrics.disk_used || 0) / m.metrics.disk_total) * 100)
                : undefined
              return (
                <article key={m.id} className="qzmon-card">
                  <header className="flex items-start justify-between gap-2">
                    <div className="qzmon-card-head">
                      <h3>{m.name}</h3>
                      <p>{m.location || m.host || (m.local ? '面板本机' : '')}</p>
                    </div>
                    <Badge variant={online ? 'ok' : disabled || !m.last_seen ? 'outline' : 'danger'}>{online ? '在线' : disabled ? '未启用' : !m.last_seen ? '尚未采样' : '离线'}</Badge>
                  </header>

                  {online && m.metrics ? (
                    <div className="qzmon-bars">
                      {[
                        ['CPU', cpu],
                        ['内存', mem],
                        ['磁盘', disk],
                      ].map(([label, val]) => (
                        <div
                          key={label as string}
                          className="qzmon-meter"
                          data-tone={
                            typeof val !== 'number' ? 'neutral' : val >= 85 ? 'danger' : val >= 65 ? 'warn' : 'ok'
                          }
                        >
                          <div>
                            <span>{label}</span>
                            <strong className="tabular-nums">{typeof val === 'number' ? val + '%' : '—'}</strong>
                          </div>
                          <div className="qzmon-meter-track">
                            {typeof val === 'number' && <span style={{ width: `${Math.max(0, Math.min(100, val))}%` }} />}
                          </div>
                        </div>
                      ))}
                      <dl className="grid grid-cols-2 gap-1 text-xs">
                        <div>上行 {displayRate(m.metrics.net_tx)}</div><div>下行 {displayRate(m.metrics.net_rx)}</div>
                        <div>负载 {m.metrics.load1 ?? '—'}</div><div>运行时长 {displayUptime(m.metrics.uptime)}</div>
                      </dl>
                      <div className="qzmon-traffic">
                        <p className="tabular-nums">
                          本周期流量：{m.month_traffic && (m.month_traffic.sample_count > 0 || m.month_traffic.calibrated) ? fmtBytes(m.month_traffic.total) : '暂无有效数据'}
                          {m.traffic_limit_bytes ? ` / ${fmtBytes(m.traffic_limit_bytes)}` : ''}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div><p className="qzmon-empty">{disabled ? '探针未启用' : !m.last_seen ? '尚未收到探针采样' : online ? '暂无有效资源采样' : '探针离线 · 最近上报 ' + fmtDateTime(m.last_seen)}</p>
                    {m.month_traffic && (m.month_traffic.sample_count > 0 || m.month_traffic.calibrated) && <p className="text-xs">周期已计量流量 {fmtBytes(m.month_traffic.total)}</p>}</div>
                  )}

                  {trend.length > 0 && <div className="qzmon-trend">
                    <h4 className="text-xs">整机流量趋势 · 近 {range}</h4>
                    <TimeChart label={`${m.name}整机流量趋势`} xLabel="时间（本地时区）" yLabel="整机流量" unit="bytes" mode="bars" compact
                      step={Math.max(1, (trend[1]?.first ?? trend[0].last+1)-trend[0].first)*1000}
                      formatX={(ts, span)=>chartDateLabel(ts, span)}
                      bands={trend.flatMap(slot=>slot.state==='gap'||!slot.known ? [{from:slot.first*1000,to:slot.last*1000,color:slot.state==='gap'?'color-mix(in srgb,var(--status-danger) 14%,transparent)':'var(--muted)'}]:[])}
                      series={[{name:'流量',color:'var(--primary)',points:trend.map(slot=>({
                        x:slot.first*1000, value:slot.known ? slot.bytes ?? null : null,
                        title:fmtDateTime(slot.first)+' · '+healthCellLabel(slot)+(slot.known ? ' · '+displayBytes(slot.bytes) : ''),
                      }))}]} />
                  </div>}
                  <div className="qzmon-actions justify-between border-t border-border pt-2">
                    <span className="text-xs text-muted-foreground">{m.local ? '本机首页显示' : '首页公开可见'}</span>
                    {m.local ? <Select aria-label="本机首页显示" value={m.home_visibility ?? 'admin'} onChange={(e) => { const v = e.target.value; if (v === 'public' || v === 'admin' || v === 'hidden') void saveVisibility(m, v) }}>
                      <option value="public">公开显示</option><option value="admin">仅管理员</option><option value="hidden">不显示</option>
                    </Select> : <Switch aria-label={m.name + '首页公开可见'} checked={Boolean(m.public_visible)} onCheckedChange={(v) => void saveVisibility(m, v)} />}
                  </div>
                  {m.local && <p className="text-xs text-muted-foreground">资源探针：内置采集，无需独立升级</p>}
                  {isRemoteProbe(m) && <div className="space-y-1 text-xs">
                    <p className="flex flex-wrap items-center gap-1.5">探针上报版本：<span className="font-mono">{m.probe_version || '尚未上报'}</span>{!probePending && probeEligible(m) && <UpgradeChip description={`探针上报版本 ${m.probe_version} 低于探针发布目标 ${m.probe_target_version}`}/>}</p>
                    {m.last_seen && <p>上报于 {fmtDateTime(m.last_seen)}</p>}
                    {m.probe_target_version && <p>探针更新目标：<span className="font-mono">{m.probe_target_version}</span></p>}
                    {probePending ? <p role="status">探针任务已提交，正在等待安装结果。</p> : m.probe_upgrade_error ? <MachineFailure title="探针任务失败" reason={safeMachineFailure('probe',m.probe_upgrade_error)} at={m.probe_upgraded_at} disabled={updateBusy||probeSubmitting} onRetry={()=>setProbeTarget(m)}/> : m.probe_upgraded_at ? <p role="status">探针安装任务已完成，完成时间：{fmtDateTime(m.probe_upgraded_at)}。以最新上报确认版本和在线状态。</p> : null}
                  </div>}
                  <div className="qzmon-actions">
                    {selectedId == null && <Button size="sm" variant="outline" onClick={() => navigate(`/admin/monitor/${m.id}`)}>查看详情</Button>}
                    {isRemoteProbe(m)&&!!m.probe_token&&m.probe_token!=='***'&&<Button size="sm" variant="outline" onClick={async()=>{
                      if(!/^[A-Za-z0-9_-]+$/.test(m.probe_token||'')){toast.error('令牌格式异常，无法创建安装命令');return}
                      try{
                        const command="bash <(curl -fsSL "+new URL('/api/monitor/install.sh',window.location.origin).href+") '"+m.probe_token+"'"
                        await navigator.clipboard.writeText(command)
                        toast.success('已复制安装命令，内含探针令牌，请勿外传。')
                      }catch{toast.error('无法访问剪贴板，未复制安装命令。')}
                    }}>复制探针安装命令</Button>}
                    <Button size="sm" variant="outline" onClick={() => openAssets(m)}>编辑资产</Button>
                    {isRemoteProbe(m) && <Button size="sm" variant="outline" aria-label={`${probeTaskLabel(m)}：${m.name}`} disabled={updateBusy || probePending || probeSubmitting} onClick={() => setProbeTarget(m)}>{probePending ? '探针任务处理中' : probeTaskLabel(m)}</Button>}
                  </div>
                </article>
              )
            })}
          </div>

          {selectedId == null && <section className="qzmon-panel">
            <div className="qzmon-head">
              <h3>
                <AlertTriangle size={16} /> 未读告警 ({alerts.length})
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="outline" onClick={() => setAlertHistoryOpen(true)}><History size={14} /> 告警记录</Button>
                {alerts.length > 0 && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setConfirmAlerts(true)}
                  >
                    <BellOff className="h-3.5 w-3.5" /> 全部忽略
                  </Button>
                )}
              </div>
            </div>
            {alerts.length === 0 ? (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <CheckCircle2 className="h-4 w-4 text-[var(--status-ok)]" /> 当前无未读机器告警
              </div>
            ) : (
              <div>
                {alerts.map((a) => (
                  <div key={a.id} className="qzmon-alert border-b border-border last:border-0">
                    <div>
                      <strong>
                        {a.server_name ? `[${a.server_name}] ` : ''}
                        {a.message}
                      </strong>
                      <small>{fmtDateTime(a.ts || a.first_ts || 0)}</small>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        try {
                          await apiPost(`/api/admin/monitor/alerts/${a.id}/read`)
                          setAlerts((prev) => prev.filter((x) => x.id !== a.id))
                          setSummary((p) => p && { ...p, alerts_unread: Math.max(0, (p.alerts_unread || 0) - 1) })
                        } catch (e: any) { toast.error(e?.message || '忽略告警失败') }
                      }}
                    >
                      忽略
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </section>}
        </TabsContent>
      </Tabs>

      <MachineAlertHistory open={alertHistoryOpen} onOpenChange={setAlertHistoryOpen} serverNames={Object.fromEntries([...servers, ...monitorServers].map(s => [s.id, s.name]))} />

      <Sheet open={!!dns} onOpenChange={(open) => { if (!open) setDNS(null) }}>
        <SheetContent size="md"><SheetHeader><SheetTitle>配置子域名：{dns?.s.name}</SheetTitle><SheetDescription>域名用于客户端接入，不改变服务器 SSH 地址。</SheetDescription></SheetHeader>
          {dns && <SheetBody className="space-y-3">
            <div className="space-y-1.5"><Label htmlFor="sv-dns-v4">主子域名</Label><Input id="sv-dns-v4" value={dns.domain} onChange={(e) => setDNS({ ...dns, domain: e.target.value })} /></div>
            {!!dnsZones?.length&&<fieldset className="grid gap-2 rounded border p-2">
              <legend className="text-sm">从 Cloudflare 根域生成子域名</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="grid gap-1.5 text-sm">根域<Select value={dnsZone} onChange={e=>setDNSZone(e.target.value)}><option value="">请选择根域</option>{dnsZones.map(z=><option key={z.name} value={z.name}>{z.name}</option>)}</Select></label>
                <label className="grid gap-1.5 text-sm">子域名前缀<Input value={dnsPrefix} onChange={e=>setDNSPrefix(e.target.value.toLowerCase())} maxLength={60} /></label>
              </div>
              <Button type="button" size="sm" variant="outline" className="justify-self-start" disabled={!dnsZone||!/^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/.test(dnsPrefix)} onClick={()=>setDNS({...dns,domain:dnsPrefix+'.'+dnsZone,...(dns.s.host_v6?{domain_v6:dnsPrefix+'-v6.'+dnsZone}:{})})}>填入域名</Button>
              <p className="text-xs text-muted-foreground">仅填表，不会同步 DNS。有 IPv6 地址时同时生成 -v6 子域名。</p>
            </fieldset>}
            {dnsZonesError&&<p role="status" className="text-xs text-muted-foreground">无法读取 Cloudflare 根域，仍可手动填写。</p>}
            <div className="space-y-1.5"><Label htmlFor="sv-dns-v6">IPv6 子域名</Label><Input id="sv-dns-v6" value={dns.domain_v6} onChange={(e) => setDNS({ ...dns, domain_v6: e.target.value })} /></div>
            <div className="flex items-center justify-between gap-2"><Label htmlFor="sv-sync-v4">同步 Cloudflare A 记录</Label><Switch id="sv-sync-v4" checked={dns.sync_v4} onCheckedChange={(sync_v4) => setDNS({ ...dns, sync_v4 })} /></div>
            <div className="flex items-center justify-between gap-2"><Label htmlFor="sv-sync-v6">同步 Cloudflare AAAA 记录</Label><Switch id="sv-sync-v6" checked={dns.sync_v6} onCheckedChange={(sync_v6) => setDNS({ ...dns, sync_v6 })} /></div>
          </SheetBody>}
          <SheetFooter><Button variant="outline" onClick={() => setDNS(null)}>取消</Button><Button disabled={dnsSaving} onClick={() => dns?.sync_v4 || dns?.sync_v6 ? setDNSConfirm(true) : void saveDNS()}>{dns?.sync_v4 || dns?.sync_v6 ? '保存并同步 DNS' : '仅保存域名'}</Button></SheetFooter>
        </SheetContent>
      </Sheet>
      <ConfirmDialog open={dnsConfirm} loading={dnsSaving} onOpenChange={setDNSConfirm} title="同步此服务器的 DNS？" description={`目标：${dns?.s.name || ''}。会请求 Cloudflare 更新所选 DNS 记录。`} onConfirm={saveDNS} />
      <ConfirmDialog open={!!enableConfirm} loading={confirmBusy} onOpenChange={(open) => !open && setEnableConfirm(null)} title={enableConfirm?.enabled ? '启用服务器？' : '停用服务器？'} description={`目标：${enableConfirm?.s.name || ''}。可能改变对应节点的订阅输出。`} onConfirm={async () => {
        if (!enableConfirm) return
        setConfirmBusy(true)
        try {
          await apiPut(`/api/admin/servers/${enableConfirm.s.id}`, { enabled: enableConfirm.enabled })
          setEnableConfirm(null); await load()
        } catch (e: any) { toast.error(e?.message || '更新失败') }
        finally { setConfirmBusy(false) }
      }} />
      <ConfirmDialog open={relayConfirm != null} loading={confirmBusy} onOpenChange={(open) => !open && setRelayConfirm(null)} title={relayConfirm ? '开启逐用户中转统计？' : '关闭逐用户中转统计？'} description="此变更可能重新下发节点配置并中断正在使用的连接，不改变套餐与机器分开记账的口径。" onConfirm={async () => {
        if (relayConfirm == null || !relay) return
        setConfirmBusy(true)
        try {
          await apiPut('/api/admin/relay-metering', { enabled: relay.enabled, cumulative_enabled: relay.cumulative_enabled, per_user_enabled: relayConfirm, confirm: true })
          setRelayConfirm(null); toast.success('已保存中转统计设置'); await load()
        } catch (e: any) { toast.error(e?.message || '中转统计设置保存失败') }
        finally { setConfirmBusy(false) }
      }} />

      <ServerCycleTraffic target={cycleTarget} onClose={() => setCycleTarget(null)} />
      <ConfirmDialog open={calibrationConfirm} loading={assetsSaving} onOpenChange={setCalibrationConfirm} title="确认校准机器周期流量？" description="只按当前已保存的计费周期校准，不会保存抽屉中其余修改，也不会改动用户套餐扣量。" onConfirm={applyCalibration} />
      <Sheet open={!!assets} onOpenChange={(open) => { if (!open) setAssets(null) }}>
        <SheetContent size="md">
          <SheetHeader><SheetTitle>编辑资产：{assets?.name}</SheetTitle><SheetDescription>维护机器资料和首页可公开的信息。</SheetDescription></SheetHeader>
          {assets && <SheetBody className="grid grid-cols-1 content-start items-start gap-3 sm:grid-cols-2">
            {(['provider', 'location', 'spec', 'notes'] as const).map((key, idx) => <div key={key} className="space-y-1.5"><Label htmlFor={'asset-'+key}>{['提供商', '地区', '规格', '备注'][idx]}</Label><Input id={'asset-'+key} value={assets.form[key]} onChange={(e) => setAssetField(key, e.target.value)} /></div>)}
            <div className="space-y-1.5"><Label htmlFor="asset-expiry">到期时间</Label><Input id="asset-expiry" type="datetime-local" value={toLocalDatetimeInput(assets.form.expiry_date)} onChange={(e) => setAssetField('expiry_date', e.target.value ? Math.floor(new Date(e.target.value).getTime() / 1000) : 0)} /></div>
            <div className="space-y-1.5"><Label htmlFor="asset-price">月费 (¥)</Label><Input id="asset-price" type="number" min={0} step="0.01" value={assets.form.price} onChange={(e) => setAssetField('price', +e.target.value)} /></div>
            <div className="space-y-1.5"><Label htmlFor="asset-cap">周期流量上限 (GB)</Label><Input id="asset-cap" type="number" min={0} value={(assets.form.traffic_limit_bytes || 0) / 1024 ** 3} onChange={(e) => setAssetField('traffic_limit_bytes', Math.round(+e.target.value * 1024 ** 3))} /></div>
            <div className="space-y-1.5"><Label htmlFor="asset-reset-day">每月流量重置日</Label><Input id="asset-reset-day" type="number" min={1} max={31} value={assets.form.traffic_reset_day} onChange={e=>setAssetField('traffic_reset_day', +e.target.value)} /></div>
            <div className="space-y-1.5"><Label htmlFor="asset-reset-time">流量重置时间（服务器时区）</Label><Input id="asset-reset-time" type="time" value={(() => { const m=assets.form.traffic_reset_minute ?? 0; return String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0') })()} onChange={e=>{const [h,m]=e.target.value.split(':').map(Number);if(Number.isFinite(h)&&Number.isFinite(m))setAssetField('traffic_reset_minute',h*60+m)}} /></div>
            <div className="space-y-1.5"><Label htmlFor="asset-accounting">流量计费口径</Label><Select id="asset-accounting" value={assets.form.traffic_accounting_mode} onChange={e=>setAssetField('traffic_accounting_mode',e.target.value as AssetsDraft['traffic_accounting_mode'])}><option value="sum">入站 + 出站</option><option value="max">入站与出站取较大值</option><option value="rx">仅入站</option><option value="tx">仅出站</option></Select></div>
            <div className="space-y-1.5"><Label htmlFor="asset-alert-percent">流量告警阈值 (%)</Label><Input id="asset-alert-percent" type="number" min={1} max={100} value={assets.form.traffic_alert_percent} onChange={e=>setAssetField('traffic_alert_percent', +e.target.value)} /></div>
            <div className="flex items-center justify-between gap-2 sm:col-span-2"><Label htmlFor="asset-expiry-notify">资产到期提醒</Label><Switch id="asset-expiry-notify" checked={assets.form.expiry_notify_enabled} onCheckedChange={v=>setAssetField('expiry_notify_enabled',v)} /></div>
            {assets.form.expiry_notify_enabled && <>
              <div className="space-y-1.5"><Label htmlFor="asset-notify-days">提前提醒天数</Label><Input id="asset-notify-days" type="number" min={1} max={365} value={assets.form.expiry_notify_days} onChange={e=>setAssetField('expiry_notify_days', +e.target.value)} /></div>
              <div className="space-y-1.5"><Label htmlFor="asset-notify-mode">提醒方式</Label><Select id="asset-notify-mode" value={assets.form.expiry_notify_mode} onChange={e=>setAssetField('expiry_notify_mode',e.target.value === 'daily' ? 'daily' : 'count')}><option value="count">限制次数</option><option value="daily">每日提醒</option></Select></div>
              {assets.form.expiry_notify_mode !== 'daily' && <div className="space-y-1.5"><Label htmlFor="asset-notify-count">最多提醒次数</Label><Input id="asset-notify-count" type="number" min={1} max={365} value={assets.form.expiry_notify_count} onChange={e=>setAssetField('expiry_notify_count', +e.target.value)} /></div>}
            </>}
            <div className="space-y-1.5 border-t pt-2 sm:col-span-2"><Label htmlFor="asset-calibration">校准当前周期已用流量 (GiB)</Label><div className="flex items-center gap-2"><Input id="asset-calibration" type="number" min={0} step="any" value={calibration} onChange={e=>setCalibration(e.target.value)} /><Button size="sm" variant="outline" disabled={assetsSaving || !calibration.trim()} onClick={()=>setCalibrationConfirm(true)}>校准流量</Button></div></div>
            {(['public_show_traffic','public_show_price','probe_enabled'] as const).map((key,i) => assets.local && key === 'probe_enabled' ? null : <div className="flex items-center justify-between gap-2" key={key}><Label htmlFor={'asset-'+key}>{['公开流量', '公开价格', '启用探针'][i]}</Label><Switch id={'asset-'+key} checked={Boolean(assets.form[key])} onCheckedChange={(v) => setAssetField(key, v)} /></div>)}
          </SheetBody>}
          <SheetFooter><Button variant="outline" onClick={() => setAssets(null)}>取消</Button><Button onClick={() => void saveAssets()} disabled={assetsSaving}>{assetsSaving ? '保存中…' : '保存资产'}</Button></SheetFooter>
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={!!probeTarget}
        onOpenChange={open => { if (!open && !probeWriteLock.current) setProbeTarget(null) }}
        loading={probeSubmitting}
        title={probeTarget ? `确认${probeTaskLabel(probeTarget)}？` : '确认探针操作？'}
        description={probeTarget ? `目标：${probeTarget.name}（${probeTarget.host || '已配置的服务器'}）。面板将通过现有 SSH 配置安装内置探针、开启该机器的监控采样，安装时采样可能短暂停顿。` : undefined}
        confirmText="确认提交探针任务"
        onConfirm={submitProbe}
      />

      <ConfirmDialog open={tcpConfirm} onOpenChange={setTCPConfirm} title="检测已启用的服务器？" confirmText="开始检测" description={`依次检测 ${tcpTargets.length} 台已启用服务器的已配置入站，不修改服务器配置；可随时停止剩余检测。`} onConfirm={() => checkTCP(tcpTargets, true)} />
      <ConfirmDialog open={confirmAlerts} onOpenChange={setConfirmAlerts} title="忽略全部未读告警？" loading={confirmBusy} description="只标记已读，不会删除记录，也不会改变机器采样或配置。" onConfirm={async () => {
        setConfirmBusy(true)
        try {
          await apiPost('/api/admin/monitor/alerts/read-all')
          setAlerts([])
          setSummary((p) => p && { ...p, alerts_unread: 0 })
          setConfirmAlerts(false)
          toast.success('已忽略全部未读告警')
        } catch (e: any) { toast.error(e?.message || '操作失败') }
        finally { setConfirmBusy(false) }
      }} />
      <ConfirmDialog open={!!updateConfirm} onOpenChange={open=>{if(!open)setUpdateConfirm(null)}} title={`逐台更新 ${updateConfirm ? updateTypeLabel[updateConfirm.kind] : ''}？`} description={`本次更新全部符合条件的机器：${updateConfirm?.rows.map(row=>row.name).join('、')||''}。每台任务完成后才开始下一台；未确认时停止，可能短时影响连接或采集。`} onConfirm={executeUpdates}/>
      <ConfirmDialog open={!!confirmOp} loading={confirmBusy} onOpenChange={(open) => !open && setConfirmOp(null)} title={confirmOp?.kind === 'retry-push' ? '重试这台机器的配置下发？' : confirmOp?.retry ? '重试这台机器的内核升级？' : confirmOp?.kind === 'rebuild' ? '下发服务器配置？' : '托管升级内核？'} description={`目标：${confirmOp?.s.name ?? ''}。${confirmOp?.kind!=='upgrade'?'只重新读取当前已保存的配置，不回写旧表单。操作可能影响现有连接。':'仅适用于正在运行的默认托管内核，首次安装请使用部署文档中的安装脚本。升级可能短暂影响连接。'}`} onConfirm={async () => {
        if (!confirmOp) return
        setConfirmBusy(true)
        try {
          const { s, kind } = confirmOp
          if (kind === 'retry-push' || kind === 'rebuild') {
            const result=await apiPost<{queued?:number;ticket?:{epoch?:string;revision?:number}}>(`/api/admin/servers/${s.id}/rebuild/retry`,{})
            if(result?.queued!==s.id || !result.ticket?.epoch || !Number.isSafeInteger(result.ticket?.revision) || !result.ticket?.revision) throw new Error('未确认队列')
            setPushTickets(prev=>({...prev,[s.id]:{revision:result.ticket!.revision!,requestedAt:Date.now()}}))
            setPushScopeBlocked(null)
            void refreshDiagnostics()
          } else {
            const result=await apiPost<{started?:boolean}>(`/api/admin/nodes/${s.id}/singbox/upgrade`)
            if(result?.started!==true) throw new Error('未确认启动内核任务，请刷新核对再重试。')
            void load()
          }
          setConfirmOp(null)
          toast.success(`已向「${s.name}」提交请求`)
        } catch (e: any) {
          if (confirmOp.kind!=='upgrade' && e?.status===409) {
            const known=['中转链路联动开启，不能单台重试。请到链路拓扑核对影响范围后重新同步。','该机器已在下发队列中，请等待本次完成。','请先启用这台服务器再重试。']
            if(e?.message===known[0]) setPushScopeBlocked(confirmOp.s.id)
            setConfirmOp(null)
            toast.error(known.includes(e?.message) ? e.message : '无法单独重试该机器。请刷新状态后核对。')
            void refreshDiagnostics()
          } else {
            toast.error(safeMachineFailure(confirmOp.kind==='upgrade'?'core':'push',e?.message))
            void refreshDiagnostics()
          }
        }
        finally { setConfirmBusy(false) }
      }} />
      <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
        <SheetContent size="md">
          <SheetHeader>
            <SheetTitle>{editing ? `编辑服务器：${editing.name}` : '新增服务器'}</SheetTitle>
            <SheetDescription>配置主机地址、SSH 凭据与地区标签</SheetDescription>
          </SheetHeader>
          <SheetBody className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="sv-name">名称</Label>
                <Input id="sv-name" value={formName} onChange={(e) => setFormName(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sv-loc">地区标签</Label>
                <Input id="sv-loc" value={formLoc} onChange={(e) => setFormLoc(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sv-host">主机 IP / 域名</Label>
                <Input id="sv-host" value={formHost} onChange={(e) => setFormHost(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sv-port">SSH 端口</Label>
                <Input id="sv-port" type="number" value={formPort} onChange={(e) => setFormPort(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sv-user">SSH 用户</Label>
                <Input id="sv-user" value={formUser} onChange={(e) => setFormUser(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sv-pass">SSH 密码（留空不修改）</Label>
                <SecretInput id="sv-pass" value={formPass} onChange={(e) => setFormPass(e.target.value)} />
              </div>
              {([['host_v6','IPv6 订阅地址'], ['domain','对外域名'], ['domain_v6','IPv6 对外域名'], ['ssh_key_path','SSH 私钥路径'], ['config_path','配置文件路径'], ['systemd_unit','systemd 单元'], ['sing_box_bin','内核命令路径'], ['v2ray_listen','统计监听地址']] as const).map(([key,label]) => <div key={key} className="space-y-1.5"><Label htmlFor={'sv-'+key}>{label}</Label><Input id={'sv-'+key} value={String(formExtra[key] ?? '')} onChange={(e) => setExtra(key,e.target.value)} /></div>)}
              <div className="flex items-center justify-between gap-2"><Label htmlFor="sv-use-sudo">使用 sudo</Label><Switch id="sv-use-sudo" checked={Boolean(formExtra.use_sudo)} onCheckedChange={(v)=>setExtra('use_sudo',v)} /></div>
              {formExtra.use_sudo && <div className="space-y-1.5"><Label htmlFor="sv-sudo-pass">sudo 密码（留空不修改）</Label><SecretInput id="sv-sudo-pass" value={String(formExtra.sudo_password ?? '')} onChange={(e) => setExtra('sudo_password',e.target.value)} /></div>}
              <div className="space-y-1.5">
                <Label htmlFor="sv-mounted-key">面板已挂载的私钥文件</Label>
                <Select id="sv-mounted-key" value={String(formExtra.ssh_key_path??'')} onChange={e=>setExtra('ssh_key_path',e.target.value)}>
                  <option value="">不使用挂载文件</option>
                  {typeof formExtra.ssh_key_path==='string' && formExtra.ssh_key_path && !sshKeyFiles.some(file=>file.name===formExtra.ssh_key_path) && <option value={formExtra.ssh_key_path}>{formExtra.ssh_key_path}（当前保存值）</option>}
                  {sshKeyFiles.map(file=><option key={file.name} value={file.name} disabled={!file.readable||!file.mode_ok}>{file.name}{!file.readable?'（面板无法读取）':!file.mode_ok?'（权限过松）':''}</option>)}
                </Select>
                <p className="text-xs text-muted-foreground">{sshKeyState==='loading'?'正在读取文件列表…':sshKeyState==='unconfigured'?'未配置私钥文件目录':sshKeyState==='error'?'暂时无法读取列表，已保存文件名不会自动清空。':!sshKeyFiles.length?'目录内无可选文件':'只列出文件名，不读取或显示私钥内容。'}</p>
              </div>
              <div className="space-y-1.5"><Label htmlFor="sv-ssh-key">SSH 私钥（留空不修改）</Label><SecretInput id="sv-ssh-key" value={String(formExtra.ssh_key ?? '')} onChange={(e) => setExtra('ssh_key',e.target.value)} /></div>
              <div className="space-y-1.5"><Label htmlFor="sv-ssh-passphrase">SSH 私钥口令（留空不修改）</Label><SecretInput id="sv-ssh-passphrase" value={String(formExtra.ssh_key_pass ?? '')} onChange={(e) => setExtra('ssh_key_pass',e.target.value)} /></div>
              <div className="flex items-center justify-between gap-2"><Label htmlFor="sv-enabled">启用此服务器</Label><Switch id="sv-enabled" checked={formExtra.enabled !== false} onCheckedChange={(v)=>setExtra('enabled',v)} /></div>
            </div>
          </SheetBody>
          <SheetFooter>
            <Button variant="outline" onClick={() => setDrawerOpen(false)}>
              取消
            </Button>
            <Button onClick={handleSave} disabled={saving}>
              {saving ? '保存中…' : '保存'}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title={`确认删除服务器「${deleteTarget?.name}」？`}
        confirmText="确认删除"
        destructive
        onConfirm={async () => {
          if (!deleteTarget) return
          try {
            await apiDelete(`/api/admin/servers/${deleteTarget.id}`)
            toast.success('已删除服务器')
            setDeleteTarget(null)
            load()
          } catch (e: any) {
            toast.error(e?.message || '删除失败')
          }
        }}
      />
    </div>
  )
}
