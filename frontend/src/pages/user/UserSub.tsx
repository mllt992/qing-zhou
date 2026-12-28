import { RateFields, rateDraft, rateSummary, parseRate, type Rate } from '@/components/shared/PlanBandwidth'
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import QRCode from 'qrcode'
import {
  Activity,
  ChevronDown,
  CircleCheck,
  CircleMinus,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  GitBranch,
  HelpCircle,
  History,
  Save,
  KeyRound,
  Link2,
  LockKeyhole,
  Pencil,
  QrCode,
  RefreshCw,
  RotateCcw,
  Sailboat,
  Search,
  ShieldAlert,
  ShoppingBag,
  Waypoints,
  Workflow,
  X,
} from 'lucide-react'
import { NodePathDialog } from '@/components/shared/NodePathDialog'
import { apiGet, apiPost, apiPut } from '@/api'
import { copyText } from '@/utils/clipboard'
import { formatBytes, formatDate, toLocalDatetimeInput } from '@/utils/format'
import { useToast } from '@/contexts/ToastContext'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/EmptyState'
import { Pagination } from '@/components/shared/Pagination'

interface UserPlan {
  package_id?: number
  plan_url?: string
  admin_rate?: Rate
  personal_rate?: Rate
  effective_rate?: Rate
  id: number
  name: string
  kind?: string
  status: string
  used: number
  traffic_limit: number
  expiry_at: number
  next_reset_at?: number
  line_end_at?: number
  line_queued?: number
  activate_by?: number
  remaining?: number
  auto_renew?: boolean
  can_manage_auto_renew?: boolean
  auto_renew_retry?: boolean
}

function showPlanCard(plan: UserPlan) {
  return plan.status === 'active' || plan.status === 'queued' || plan.can_manage_auto_renew === true
}

const planStatusText: Record<string, string> = {
  active: '生效中', queued: '待生效', expired: '已过期', exhausted: '已用尽',
  revoked: '已撤销', refunded: '已退款', cancelled: '已取消',
}
const HISTORY_PAGE_SIZE = 20
const NODE_PAGE_SIZE = 20
const planStatusLabel = (status: string) => Object.prototype.hasOwnProperty.call(planStatusText, status) ? planStatusText[status] : '状态未知'

interface SubFormatLinks {
  default?: string
  clash?: string
  singbox?: string
  surge?: string
  base64?: string
}

interface SubInfo {
  url?: string
  formats?: SubFormatLinks
  profiles?: {
    cn_direct?: { url?: string; formats?: SubFormatLinks }
    proxy_all?: { url?: string; formats?: SubFormatLinks }
  }
  creds_reset_enabled?: boolean
}

interface ProxyAccount {
  username?: string
  password?: string
  uuid?: string
  expires_at?: number
  idle?: boolean
  expired?: boolean
}

interface UserProxyItem {
  tag: string
  bucket_id: number
  host: string
  port: number
  username: string
  password: string
  tls: boolean
  sni?: string
  cert_domain?: string
  cert_names?: string[]
  sha256?: string
  host_mismatch?: boolean
  self_signed?: boolean
  account?: boolean
  expires_at?: number
  expired?: boolean
  plan?: (ProxyAccount & { bucket_id: number; name?: string }) | null
}
type ProxyDraft = { bucket?: number; scope: string; username: string; priorPassword: string; password: string; expires: string; permanent: boolean; showPassword: boolean }
const proxyDraft = (p: ProxyAccount | null, scope: string, bucket?: number): ProxyDraft => ({
  bucket, scope, username: p?.username || '', priorPassword: p?.password || '', password: '',
  expires: p?.expires_at ? toLocalDatetimeInput(p.expires_at) : '',
  permanent: !p?.expires_at, showPassword: false,
})

interface UserNode {
  key: string
  name: string
  protocol?: string
  server?: string
  port?: number
  group?: string
  plans?: Array<{ id: number; name: string } | string>
  disabled?: boolean
  latency?: number | null
  probe?: 'udp'|'ok'|'failed'
  topo?: { hops: {kind:string;name:string;location?:string;protocol?:string}[]; warn?: string }
}

type ProfileKey = 'default' | 'cn-direct' | 'proxy-all'
type ConfigFormat = 'singbox' | 'clash' | 'v2ray' | 'surge'
type LinkFormat = keyof SubFormatLinks

const LINK_FORMATS: { key: LinkFormat; label: string }[] = [
  { key: 'default', label: '自动识别' },
  { key: 'clash', label: 'Clash / Mihomo' },
  { key: 'singbox', label: 'sing-box' },
  { key: 'surge', label: 'Surge' },
  { key: 'base64', label: '通用 / v2rayN' },
]

function Disclosure({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  const panelId = useId()
  const [open, setOpen] = useState(false)
  return (
    <div className={className}>
      <Button type="button" variant="ghost" className="h-auto min-h-9 w-full justify-between gap-2 px-3 py-2 text-left"
        aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(value => !value)}>
        <span className="min-w-0 whitespace-normal break-words">{title}</span>
        <ChevronDown aria-hidden="true" className={`shrink-0 transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} />
      </Button>
      <div id={panelId} hidden={!open}>{children}</div>
    </div>
  )
}


const PROFILE_LABELS: { key: ProfileKey; label: string }[] = [
  { key: 'default', label: '默认规则' },
  { key: 'cn-direct', label: '国内直连' },
  { key: 'proxy-all', label: '全局代理' },
]

const CONFIG_COPY_ITEMS: { format: ConfigFormat; label: string; desc: string }[] = [
  { format: 'singbox', label: '复制 sing-box 配置', desc: 'JSON 完整配置' },
  { format: 'clash', label: '复制 mihomo 配置', desc: 'Clash Meta YAML' },
  { format: 'v2ray', label: '复制 v2rayN 节点', desc: '明文节点链接列表' },
  { format: 'surge', label: '复制 Surge 配置', desc: '托管配置文件' },
]

/** 代理字段的栅格占位：地址、端口、SNI、证书域名排一行，证书名称与指纹排下一行。 */
function proxyFieldClass(label: string, tls: boolean) {
  switch (label) {
    case '服务器地址': return tls ? 'xl:col-span-4' : 'xl:col-span-8'
    case '端口': return tls ? 'xl:col-span-2' : 'xl:col-span-4'
    case '服务器名称（SNI）': return 'xl:col-span-3'
    case '证书域名': return 'xl:col-span-3'
    case '证书名称': return 'sm:col-span-2 xl:col-span-5'
    case '证书 SHA-256 指纹': return 'sm:col-span-2 xl:col-span-7'
    default: return 'xl:col-span-3'
  }
}

function PlanSpeed({ plan, reload }: { plan: UserPlan; reload: () => Promise<void> }) {
  const toast = useToast()
  const [draft, setDraft] = useState(rateDraft(plan.personal_rate))
  const [saving, setSaving] = useState(false)
  const save = async () => {
    const rate = parseRate(draft, plan.admin_rate)
    if (!rate) return toast.error('请输入非负整数，且不能超过管理员上限')
    setSaving(true)
    try {
      await apiPut(`/api/user/plans/${plan.id}/bandwidth`, rate)
      await reload()
      toast.success('限速已保存，节点同步后生效')
    } catch (e: any) {
      toast.error(e?.message || '保存限速失败')
    } finally { setSaving(false) }
  }
  return <Disclosure title={'限速设置 · ' + rateSummary(plan.effective_rate)} className="qz-plan-speed">
    <div className="space-y-2 p-2">
      <RateFields value={draft} onChange={setDraft} admin={plan.admin_rate} />
      <Button type="button" size="sm" disabled={saving} onClick={save}><Save aria-hidden="true" className="size-4" />保存限速</Button>
    </div>
  </Disclosure>
}

function InlineHelp({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])
  return (
    <>
      <button
        type="button"
        className="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={label}
        aria-expanded={open}
        aria-controls={id}
        title={label}
        onClick={() => setOpen(value => !value)}
      >
        <HelpCircle aria-hidden="true" className="size-4" />
      </button>
      {open && (
        <p id={id} role="note" className="basis-full rounded-md border border-border bg-muted/40 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
          {children}
        </p>
      )}
    </>
  )
}

function planTone(status: string) {
  if (status === 'active') return 'emerald'
  if (status === 'queued') return 'ocean'
  return 'graphite'
}

function PlanCard({ plan: p, renewing, onToggleAutoRenew, reload }: {
  plan: UserPlan
  renewing: boolean
  onToggleAutoRenew: (plan: UserPlan, next: boolean) => void | Promise<void>
  reload: () => Promise<void>
}) {
  const pct =
    p.traffic_limit > 0
      ? Math.max(0, Math.min(100, (p.used / p.traffic_limit) * 100))
      : 0
  const tone = planTone(p.status)
  const artId = 'qz-plan-art-' + useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const showSpeed = p.kind === 'plan' && p.status === 'active' && !!p.package_id && !!p.admin_rate
  const showAutoRenew = p.can_manage_auto_renew ?? (p.kind === 'plan' && p.status === 'active')
  return (
    <div className="qz-plan-card">
      <div className="qz-plan-surface" data-tone={tone}>
        <svg className="qz-plan-art" viewBox="0 0 420 250" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <defs>
            <radialGradient id={`${artId}-glow`} cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse"
              gradientTransform="translate(372 22) rotate(132) scale(170)">
              <stop offset="0%" style={{ stopColor: 'var(--plan-aurora-1)' }} stopOpacity="0.34" />
              <stop offset="100%" style={{ stopColor: 'var(--plan-aurora-1)' }} stopOpacity="0" />
            </radialGradient>
            <linearGradient id={`${artId}-ribbon`} x1="318" y1="-20" x2="246" y2="262" gradientUnits="userSpaceOnUse">
              <stop offset="0%" style={{ stopColor: 'var(--plan-aurora-1)' }} stopOpacity="0" />
              <stop offset="34%" style={{ stopColor: 'var(--plan-aurora-1)' }} stopOpacity="0.52" />
              <stop offset="72%" style={{ stopColor: 'var(--plan-aurora-2)' }} stopOpacity="0.2" />
              <stop offset="100%" style={{ stopColor: 'var(--plan-aurora-2)' }} stopOpacity="0" />
            </linearGradient>
            <linearGradient id={`${artId}-sheen`} x1="430" y1="0" x2="270" y2="260" gradientUnits="userSpaceOnUse">
              <stop offset="0%" style={{ stopColor: 'var(--plan-aurora-1)' }} stopOpacity="0" />
              <stop offset="48%" style={{ stopColor: 'var(--plan-aurora-1)' }} stopOpacity="0.78" />
              <stop offset="100%" style={{ stopColor: 'var(--plan-aurora-2)' }} stopOpacity="0" />
            </linearGradient>
          </defs>
          <circle cx="372" cy="22" r="170" fill={`url(#${artId}-glow)`} />
          <path d="M 448 10 C 370 54 342 86 374 118 C 414 158 392 212 286 268" stroke={`url(#${artId}-ribbon)`} strokeWidth="30" strokeLinecap="round" fill="none" opacity="0.55" />
          <path d="M 322 -20 C 236 34 244 82 300 112 C 362 146 354 196 224 266" stroke={`url(#${artId}-ribbon)`} strokeWidth="46" strokeLinecap="round" fill="none" />
          <path d="M 336 -24 C 250 36 258 84 314 114 C 374 146 366 198 238 262" stroke={`url(#${artId}-sheen)`} strokeWidth="1.3" strokeLinecap="round" fill="none" opacity="0.8" />
          <path d="M 424 8 C 354 52 328 84 358 116 C 398 158 378 212 278 264" stroke={`url(#${artId}-sheen)`} strokeWidth="1.1" strokeLinecap="round" fill="none" opacity="0.65" />
        </svg>
        <div className="qz-plan-top">
          <div className="qz-plan-brand">
            <span className="qz-plan-brandmark"><Sailboat aria-hidden="true" className="size-3.5" /></span>
            <span className="qz-plan-brandname">轻舟<small>QINGZHOU</small></span>
          </div>
          <span className="qz-plan-status">{planStatusLabel(p.status)}</span>
        </div>
        <div className="qz-plan-heading">
          <div className="qz-plan-kicker">MEMBER PASS · 订阅套餐</div>
          <h3 className="qz-plan-name" title={p.name}>{p.name}</h3>
        </div>
        <div className="qz-plan-flow">
          <div className="qz-plan-flow-head">
            <span className="qz-plan-label">流量使用</span>
            <span className="qz-plan-amount tabular-nums">
              已用 <strong>{formatBytes(p.used)}</strong> / {p.traffic_limit > 0 ? formatBytes(p.traffic_limit) : '不限'}
            </span>
          </div>
          {p.traffic_limit > 0 && (
            <div className="qz-plan-track" role="progressbar" aria-label={p.name + '已用流量'}
              aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct * 100) / 100}
              aria-valuetext={`已用 ${formatBytes(p.used)}，总额 ${formatBytes(p.traffic_limit)}`}>
              <div className="qz-plan-track-fill" style={{ width: `${pct}%` }} />
            </div>
          )}
        </div>
        <dl className="qz-plan-meta">
          <div>
            <dt>最终到期</dt>
            <dd>
              {p.line_end_at ? formatDate(p.line_end_at) : p.status === 'queued' ? '尚未生效' : p.expiry_at ? formatDate(p.expiry_at) : '长期'}
            </dd>
            {p.line_queued ? <small>含 {p.line_queued} 份排队</small> : null}
            {p.status === 'queued' && !!p.activate_by && <small>预计最迟 {formatDate(p.activate_by)} 生效</small>}
          </div>
          <div>
            <dt>下次重置</dt>
            <dd>{p.next_reset_at ? formatDate(p.next_reset_at) : '—'}</dd>
          </div>
        </dl>
      </div>
      {(showSpeed || showAutoRenew) && (
        <div className="qz-plan-tray">
          {showSpeed && <PlanSpeed plan={p} reload={reload} />}
          {showAutoRenew && (
            <div className="qz-plan-renew">
              <div className="min-w-0 space-y-0.5">
                <span className="qz-plan-renew-title">到期自动续费</span>
                <p id={`renew-info-${p.id}`} className="qz-plan-renew-desc">
                  {!p.auto_renew ? '已关闭，同一续期组不会自动扣款。'
                    : p.auto_renew_retry ? '已到期，等待重试。余额不足等原因会导致续费失败，补足积分后可能自动扣款。'
                    : '同一续期组最后一份到期后按当时价格扣除积分。扣款失败后将重试，可随时关闭。'}
                </p>
              </div>
              <Switch
                disabled={renewing}
                checked={Boolean(p.auto_renew)}
                onCheckedChange={(v) => onToggleAutoRenew(p, v)}
                aria-label={`${p.name} 自动续费`}
                aria-describedby={`renew-info-${p.id}`}
                className="mt-0.5"
              />
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export function UserSub() {
  const toast = useToast()
  const navigate = useNavigate()

  const [plans, setPlans] = useState<UserPlan[]>([])
  const activePlans = plans.filter(showPlanCard).sort((a,b) => Number(a.status === 'queued') - Number(b.status === 'queued'))
  const pastPlans = plans.filter(plan => !showPlanCard(plan)).sort((a,b) => (b.expiry_at || 0) - (a.expiry_at || 0))
  const [scope, setScope] = useState(0)
  const [issuing, setIssuing] = useState(false)
  const choices = activePlans.filter(p => p.status === 'active' && p.kind === 'plan' && p.package_id)
  const selectedPlan = choices.find(p => p.package_id === scope)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyPage, setHistoryPage] = useState(1)
  const visibleHistoryPage = Math.min(historyPage, Math.max(1, Math.ceil(pastPlans.length / HISTORY_PAGE_SIZE)))
  const historyStart = (visibleHistoryPage - 1) * HISTORY_PAGE_SIZE

  const [sub, setSub] = useState<SubInfo | null>(null)
  const [proxyAcc, setProxyAcc] = useState<ProxyAccount | null>(null)
  const [proxies, setProxies] = useState<UserProxyItem[]>([])
  const [proxyAccountReadable, setProxyAccountReadable] = useState(false)
  const [editProxy, setEditProxy] = useState<ProxyDraft | null>(null)
  const [proxySaving, setProxySaving] = useState(false)
  const proxyWrite = useRef(false)
  const [checkedNodes, setCheckedNodes] = useState<string[]>([])
  const [nodeUpdating, setNodeUpdating] = useState(false)
  const nodeWrite = useRef(false)
  const [nodes, setNodes] = useState<UserNode[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [loadWarnings, setLoadWarnings] = useState<string[]>([])
  const [sectionErrors, setSectionErrors] = useState<{ sub: string; plans: string; nodes: string }>({
    sub: '',
    plans: '',
    nodes: '',
  })
  const [renewing, setRenewing] = useState<number[]>([])
  const [nodePath, setNodePath] = useState<UserNode|null>(null)
  const nodePathTrigger = useRef<HTMLButtonElement | null>(null)

  const [showPass, setShowPass] = useState(false)
  const [showProxyPass, setShowProxyPass] = useState<Record<string, boolean>>({})
  const [openProxy, setOpenProxy] = useState<Record<string, boolean>>({})
  const proxyPanelPrefix = useId()
  const [qrDialogUrl, setQrDialogUrl] = useState('')
  const [qr, setQr] = useState<{ url: string; data?: string; error?: true } | null>(null)
  const [resetSubOpen, setResetSubOpen] = useState(false)
  const [resetCredsOpen, setResetCredsOpen] = useState(false)
  const [pinging, setPinging] = useState(false)
  const [profile, setProfile] = useState<ProfileKey>('default')
  const [linkFormat, setLinkFormat] = useState<LinkFormat>('default')
  const selectedProfile = profile === 'cn-direct' ? sub?.profiles?.cn_direct : profile === 'proxy-all' ? sub?.profiles?.proxy_all : null
  const activeProfile = selectedProfile?.formats ? profile : 'default'
  const [nodeQuery, setNodeQuery] = useState('')
  const [nodeProtocol, setNodeProtocol] = useState('')
  const [nodePages, setNodePages] = useState<Record<string, number>>({})
  const [copyingFmt, setCopyingFmt] = useState<ConfigFormat | null>(null)
  const [previewCfg, setPreviewCfg] = useState<{
    format: ConfigFormat
    filename: string
    content: string
    node_count?: number
  } | null>(null)

  const load = async () => {
    setLoading(true)
    setError('')
    try {
      const [pRes, sRes, aRes, pxRes, nRes] = await Promise.allSettled([
        apiGet<UserPlan[] | { plans?: UserPlan[] }>('/api/user/plans'),
        apiGet<SubInfo>('/api/user/subscription'),
        apiGet<ProxyAccount>('/api/user/proxy-account'),
        apiGet<UserProxyItem[]>('/api/user/proxies'),
        apiGet<UserNode[] | { nodes?: UserNode[] }>('/api/user/nodes'),
      ])
      if (pRes.status === 'fulfilled' && pRes.value) {
        setPlans(Array.isArray(pRes.value) ? pRes.value : pRes.value.plans || [])
      } else setPlans([])
      setSub(sRes.status === 'fulfilled' ? sRes.value||null : null)
      setProxyAccountReadable(aRes.status === 'fulfilled')
      setProxyAcc(aRes.status === 'fulfilled' ? aRes.value||null : null)
      setProxies(pxRes.status === 'fulfilled' && Array.isArray(pxRes.value) ? pxRes.value : [])
      setNodes(nRes.status === 'fulfilled' && nRes.value ? (Array.isArray(nRes.value) ? nRes.value : nRes.value.nodes||[]) : [])
      const requests = [pRes,sRes,nRes,aRes,pxRes] as const
      const names = ['套餐','订阅地址','节点','通用代理凭据','混合代理']
      const rejected = requests.flatMap((r,i)=>r.status==='rejected'?[`${names[i]}：${r.reason?.message||'加载失败'}`]:[])
      setSectionErrors({
        plans: pRes.status === 'rejected' ? (pRes.reason?.message || '套餐列表加载失败，请重试') : '',
        sub: sRes.status === 'rejected' ? (sRes.reason?.message || '订阅地址加载失败，请重试') : '',
        nodes: nRes.status === 'rejected' ? (nRes.reason?.message || '节点列表加载失败，请重试') : '',
      })
      setLoadWarnings(rejected)
      if (requests.every(r=>r.status==='rejected')) setError(rejected.join('；'))
    } catch (e: any) {
      setError(e?.message || '加载订阅信息失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  const doCopy = async (text: string, label: string) => {
    if (!text) return
    if (await copyText(text)) toast.success(`已复制${label}`)
    else toast.error(`无法复制${label}，请检查浏览器剪贴板权限`)
  }

  const activeLinks = useMemo((): { url: string; formats: SubFormatLinks } => {
    if (scope) {
      const url = selectedPlan?.plan_url || ''
      return { url: url && activeProfile !== 'default' ? url + '?profile=' + activeProfile : url,
        formats: { base64: url ? url + '?format=base64' : '' } }
    }
    const base = sub?.url || sub?.formats?.default || sub?.formats?.base64 || ''
    if (activeProfile === 'cn-direct' && sub?.profiles?.cn_direct?.formats) {
      return {
        url: sub.profiles.cn_direct.url || base,
        formats: sub.profiles.cn_direct.formats,
      }
    }
    if (activeProfile === 'proxy-all' && sub?.profiles?.proxy_all?.formats) {
      return {
        url: sub.profiles.proxy_all.url || base,
        formats: sub.profiles.proxy_all.formats,
      }
    }
    return {
      url: base,
      formats: sub?.formats || {},
    }
  }, [sub, activeProfile, scope, selectedPlan])

  const baseSubUrl = activeLinks.url
  const linkQuery = baseSubUrl.includes('?') ? '&' : '?'
  const links: Record<LinkFormat, string> = {
    default: baseSubUrl,
    clash: activeLinks.formats.clash || (baseSubUrl ? `${baseSubUrl}${linkQuery}format=clash` : ''),
    singbox: activeLinks.formats.singbox || (baseSubUrl ? `${baseSubUrl}${linkQuery}format=singbox` : ''),
    surge: activeLinks.formats.surge || (baseSubUrl ? `${baseSubUrl}${linkQuery}format=surge` : ''),
    // Plain links never claim to enforce a routing profile.
    base64: activeLinks.formats.base64 || (!scope && sub?.url ? `${sub.url}${sub.url.includes('?') ? '&' : '?'}format=base64` : ''),
  }
  const selectedUrl = baseSubUrl ? links[linkFormat] || '' : ''
  const currentFormatLabel = LINK_FORMATS.find(item => item.key === linkFormat)?.label || '自动识别'
  const currentQr = qr?.url === selectedUrl ? qr : null

  useEffect(() => {
    if (!selectedUrl) return
    let active = true
    void QRCode.toDataURL(selectedUrl, { width: 240, margin: 2 })
      .then(data => { if (active) setQr({ url: selectedUrl, data }) })
      .catch(() => { if (active) setQr({ url: selectedUrl, error: true }) })
    return () => { active = false }
  }, [selectedUrl])

  const fetchConfigContent = async (format: ConfigFormat, openPreview = false) => {
    setCopyingFmt(format)
    try {
      const params = new URLSearchParams({ format })
      if (scope) params.set('package_id', String(scope))
      if (activeProfile !== 'default' && format !== 'v2ray') {
        params.set('profile', activeProfile)
      }
      const res = await apiGet<{
        format: ConfigFormat
        filename: string
        content: string
        node_count?: number
      }>(`/api/user/subscription/content?${params.toString()}`)
      if (!res?.content) {
        toast.error('当前暂无可导出的节点配置')
        return
      }
      if (openPreview) {
        setPreviewCfg(res)
      } else {
        const label = CONFIG_COPY_ITEMS.find((i) => i.format === format)?.label.replace('复制 ', '') || format
        if (!await copyText(res.content)) {
          toast.error(`无法复制 ${label}，可打开预览后下载`)
          return
        }
        toast.success(
          format === 'v2ray' && typeof res.node_count === 'number'
            ? `已复制 ${label}（${res.node_count} 条节点）`
            : `已复制 ${label}`,
        )
      }
    } catch (e: any) {
      toast.error(e?.message || '获取配置内容失败')
    } finally {
      setCopyingFmt(null)
    }
  }

  const downloadPreview = () => {
    if (!previewCfg) return
    const blob = new Blob([previewCfg.content], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = previewCfg.filename
    a.click()
    URL.revokeObjectURL(url)
  }

  const generateProxyPassword = () => {
    try {
      // A 64-character alphabet permits uniform selection without modulo bias.
      const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
      const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32))
      const password = Array.from(bytes, byte => alphabet[byte & 63]).join('')
      setEditProxy(draft => draft && { ...draft, password, showPassword: true })
    } catch {
      toast.error('无法安全生成密码，请自行输入')
    }
  }

  const saveProxy = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editProxy || proxyWrite.current) return
    const username = editProxy.username.trim()
    const password = editProxy.password || editProxy.priorPassword
    const expires_at = editProxy.permanent ? 0 : Math.floor(new Date(editProxy.expires).getTime()/1000)
    if (!username || password.length < 6 || password.length > 128 || !Number.isFinite(expires_at) || (expires_at !== 0 && expires_at <= Date.now()/1000)) {
      toast.error('请检查账号、6–128 位密码和有效期'); return
    }
    proxyWrite.current = true
    setProxySaving(true)
    try {
      await apiPut(editProxy.bucket ? `/api/user/proxies/${editProxy.bucket}` : '/api/user/proxy-account', { username, password, expires_at })
      setEditProxy(null)
      setShowPass(false)
      setShowProxyPass({})
      toast.success('代理账号已保存')
      await load()
    } catch (e: any) { toast.error(e?.message || '保存代理账号失败') }
    finally { proxyWrite.current = false; setProxySaving(false) }
  }

  const toggleAutoRenew = async (plan: UserPlan, next: boolean) => {
    if (renewing.includes(plan.id)) return
    setRenewing(ids=>[...ids,plan.id])
    try {
      const result=await apiPut<{id:number;auto_renew:boolean}>(`/api/user/plans/${plan.id}/auto-renew`, { enabled: next })
      if (typeof result?.auto_renew !== 'boolean') throw new Error('未确认续订设置')
      setPlans(prev => prev.map(p => p.id === plan.id ? {...p,auto_renew:result.auto_renew} : p))
      await load()
      toast.success(next ? '已开启自动续费' : '已关闭自动续费')
    } catch (e: any) {
      toast.error(e?.message || '更新自动续费失败')
    } finally {setRenewing(ids=>ids.filter(i=>i!==plan.id))}
  }

  const toggleProxyDetails = (key: string) => {
    const willOpen = !openProxy[key]
    setOpenProxy(prev => ({ ...prev, [key]: willOpen }))
    if (!willOpen) setShowProxyPass(prev => ({ ...prev, [key]: false }))
  }

  const handleResetSub = async () => {
    if (issuing || (scope && !selectedPlan)) return
    setIssuing(true)
    try {
      if (selectedPlan) await apiPost(`/api/user/plans/${selectedPlan.id}/subscription`)
      else await apiPost('/api/user/reset-sub')
      toast.success(selectedPlan && !selectedPlan.plan_url ? '专属地址已生成，节点同步后可用' : '订阅地址已重置')
      setResetSubOpen(false)
      await load()
    } catch (e: any) {
      toast.error(e?.message || '重置失败')
    } finally { setIssuing(false) }
  }

  const handleResetCreds = async () => {
    try {
      await apiPost('/api/user/reset-node-creds')
      toast.success('节点凭据已重置，请重新更新订阅')
      setResetCredsOpen(false)
      load()
    } catch (e: any) {
      toast.error(e?.message || '重置节点凭据失败')
    }
  }

  const toggleNode = async (node: UserNode) => {
    if (nodeWrite.current) return
    nodeWrite.current = true
    setNodeUpdating(true)
    const nextDisabled = !node.disabled
    try {
      await apiPost('/api/user/nodes/toggle', { key: node.key, disabled: nextDisabled })
      setNodes((prev) =>
        prev.map((n) => (n.key === node.key ? { ...n, disabled: nextDisabled } : n)),
      )
    } catch (e: any) {
      toast.error(e?.message || '切换节点失败')
    } finally { nodeWrite.current = false; setNodeUpdating(false) }
  }

  const setNodeSubset = async (keys: string[], enable: boolean) => {
    const available = new Set(nodes.map(n=>n.key))
    const target = [...new Set(keys.filter(key=>available.has(key)))]
    if (!target.length || nodeWrite.current) return
    nodeWrite.current = true
    setNodeUpdating(true)
    try {
      await apiPost('/api/user/nodes/bulk', { enable: enable ? target : [], disable: enable ? [] : target })
      const affected = new Set(target)
      setNodes(prev=>prev.map(n=>affected.has(n.key)?{...n,disabled:!enable}:n))
      setCheckedNodes(prev=>prev.filter(key=>!affected.has(key)))
      toast.success(`已${enable?'启用':'停用'} ${target.length} 个节点`)
    } catch (e: any) { toast.error(e?.message || '批量操作失败') }
    finally { nodeWrite.current = false; setNodeUpdating(false) }
  }

  const bulkToggleNodes = async (enableAll: boolean) => {
    if (nodeWrite.current) return
    nodeWrite.current = true
    setNodeUpdating(true)
    try {
      await apiPost(enableAll ? '/api/user/nodes/enable-all' : '/api/user/nodes/disable-all')
      setNodes((prev) => prev.map((n) => ({ ...n, disabled: !enableAll })))
      toast.success(enableAll ? '已启用全部节点' : '已停用全部节点')
    } catch (e: any) {
      toast.error(e?.message || '批量操作失败')
    } finally { nodeWrite.current = false; setNodeUpdating(false) }
  }

  const pingNodes = async () => {
    setPinging(true)
    try {
      const res = await apiGet<Array<{ key: string; latency: number; ok?: boolean; udp?: boolean }> | Record<string, number>>(
        '/api/user/nodes/ping',
      )
      if (Array.isArray(res)) {
        const map = new Map(res.map(r=>[r.key,r]))
        setNodes(prev=>prev.map(n=>{
          const r=map.get(n.key)
          if(!r) return {...n,latency:null,probe:undefined}
          if(r.udp) return {...n,latency:null,probe:'udp'}
          if(r.ok===false) return {...n,latency:null,probe:'failed'}
          return {...n,latency:r.latency,probe:'ok'}
        }))
      } else if (res && typeof res === 'object') {
        setNodes((prev) => prev.map((n) => ({ ...n, latency: res[n.key] ?? n.latency })))
      }
      toast.success('节点探测完成')
    } catch (e: any) {
      toast.error(e?.message || '探测失败')
    } finally {
      setPinging(false)
    }
  }

  const protocols = useMemo(() => [...new Set(nodes.flatMap(n => n.protocol ? [n.protocol] : []))].sort(), [nodes])
  const filteredNodes = useMemo(() => {
    const q = nodeQuery.trim().toLowerCase()
    const protocol = protocols.includes(nodeProtocol) ? nodeProtocol : ''
    return nodes.filter(n => {
      if (protocol && n.protocol !== protocol) return false
      const hops = n.topo?.hops ?? []
      return !q || [n.name, n.protocol, n.group, n.server, ...hops.flatMap(h => [h.name, h.location])]
        .some(value => value?.toLowerCase().includes(q))
    })
  }, [nodes, nodeQuery, nodeProtocol, protocols])

  const nodeGroups = useMemo(() => {
    const groups = new Map<string,{name:string;rows:UserNode[]}>()
    for (const node of filteredNodes) {
      const grants = node.plans?.length ? node.plans : [{id:0,name:'未关联套餐'}]
      for (const p of grants) {
        const key = typeof p === 'string' ? 'name:'+p : 'id:'+p.id
        const name = typeof p === 'string' ? p : p.name
        if (!groups.has(key)) groups.set(key,{name:name || '未命名套餐',rows:[]})
        const rows = groups.get(key)!.rows
        if (!rows.some(row=>row.key===node.key)) rows.push(node)
      }
    }
    return [...groups]
  },[filteredNodes])

  if (loading && !sub && plans.length === 0) return <LoadingState text="加载订阅与节点…" />
  if (error && !sub) return <ErrorState message={error} onRetry={load} />


  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">订阅管理</h1>
          <p className="text-xs text-muted-foreground">管理有效套餐、订阅链接、客户端完整配置、混合代理与节点列表</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => navigate('/routing')}>
            <GitBranch className="h-3.5 w-3.5" /> 分流规则
          </Button>
          <Button variant="outline" size="sm" onClick={load}>
            <RefreshCw className="h-3.5 w-3.5" /> 刷新
          </Button>
        </div>
      </div>

      {loadWarnings.length>0&&<div role="alert" className="rounded-md border border-border bg-muted/40 p-3 text-sm"><strong>部分订阅信息无法读取</strong><ul className="mt-1 list-inside list-disc text-xs">{loadWarnings.map(w=><li key={w}>{w}</li>)}</ul><Button variant="ghost" size="sm" onClick={load}>重新加载</Button></div>}
      <Card className="min-w-0" role="region" aria-label="订阅链接与客户端配置">
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Link2 aria-hidden="true" className="size-4" /> 订阅地址与配置</CardTitle>
          <CardDescription>选择客户端格式和分流模式。复制和扫码使用同一个当前地址。</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {(choices.length > 0 || !!scope) && <div className="max-w-sm space-y-1">
            <label className="text-xs font-medium" htmlFor="subscription-scope">订阅范围</label>
            <Select id="subscription-scope" disabled={issuing || copyingFmt !== null} value={scope} onChange={e => setScope(Number(e.target.value))}>
              <option value={0}>综合订阅（全部可用节点）</option>
              {scope > 0 && !selectedPlan && <option value={scope} disabled>所选套餐暂不可用</option>}
              {choices.map(p => <option key={p.id} value={p.package_id}>{p.name}（专属订阅）</option>)}
            </Select>
          </div>}
          {scope > 0 && !baseSubUrl ? <div className="space-y-2 text-xs">
            {selectedPlan ? <>
              <p>仅提供本套餐的节点与额度。同一套餐续费后可沿用此地址。</p>
              <Button disabled={issuing} onClick={handleResetSub}><Link2 className="size-4" aria-hidden="true" />生成专属订阅地址</Button>
            </> : <p>该套餐当前不可用，请切换订阅范围。</p>}
          </div> : baseSubUrl ? <>
            <div className="grid min-w-0 gap-3 rounded-lg border border-border bg-muted/25 p-3 sm:grid-cols-[minmax(0,1fr)_auto]">
              <div className="min-w-0 space-y-3">
                <div className="grid min-w-0 gap-x-4 gap-y-2 lg:grid-cols-[max-content_minmax(10rem,16rem)] lg:items-end">
                  <div className="min-w-0 space-y-1">
                    <p className="text-xs font-medium" id="subscription-mode-label">分流模式</p>
                    <div role="group" aria-labelledby="subscription-mode-label" className="inline-flex min-h-9 max-w-full flex-wrap items-center gap-1 rounded-md border border-border bg-card px-0.5">
                      {PROFILE_LABELS.map(item => (
                        <Button key={item.key} type="button" size="sm" variant={activeProfile === item.key ? 'secondary' : 'ghost'}
                          aria-pressed={activeProfile === item.key} className="px-2"
                          disabled={(item.key === 'cn-direct' && !sub?.profiles?.cn_direct?.formats) || (item.key === 'proxy-all' && !sub?.profiles?.proxy_all?.formats)}
                          onClick={() => setProfile(item.key)}>{item.label}</Button>
                      ))}
                    </div>
                  </div>
                  <div className="min-w-0 space-y-1">
                    <label htmlFor="subscription-client-format" className="block text-xs font-medium">客户端格式</label>
                    <Select id="subscription-client-format" value={linkFormat} onChange={e => setLinkFormat(e.target.value as LinkFormat)}>
                      {LINK_FORMATS.map(item => <option key={item.key} value={item.key} disabled={!links[item.key]}>{item.label}</option>)}
                    </Select>
                  </div>
                </div>
                <div className="min-w-0">
                  <label htmlFor="subscription-current-url" className="mb-1 block text-xs font-medium">当前订阅地址</label>
                  <div className="flex flex-wrap items-center gap-2">
                    <Input id="subscription-current-url" className="min-w-0 flex-1 basis-48 bg-card font-mono text-xs"
                      readOnly value={selectedUrl} onFocus={e => e.currentTarget.select()} />
                    <Button className="shrink-0" disabled={!selectedUrl} onClick={() => doCopy(selectedUrl, `${currentFormatLabel}订阅地址`)}>
                      <Copy aria-hidden="true" className="size-4" /> 复制地址
                    </Button>
                  </div>
                </div>
                {linkFormat === 'base64' && <p className="text-xs text-muted-foreground">通用格式仅包含节点，分流规则请在客户端设置。</p>}
              </div>
              <div className="flex items-center gap-2 sm:flex-col sm:justify-center">
                {currentQr?.data && <img src={currentQr.data} alt="当前订阅地址二维码"
                  className="size-[104px] shrink-0 rounded-md border border-border bg-white p-1" />}
                {currentQr?.error && <span role="status" className="text-xs text-muted-foreground">二维码暂不可用</span>}
                <Button variant="outline" type="button" size="sm" onClick={() => setQrDialogUrl(selectedUrl)} disabled={!currentQr?.data}>
                  <QrCode aria-hidden="true" className="size-4" /> 放大二维码
                </Button>
              </div>
            </div>

            <Disclosure title="完整配置（预览、复制或下载）" className="rounded-md border border-border">
              <div className="space-y-2 px-3 pb-3">
                <p className="text-xs text-muted-foreground">导出可直接导入客户端的内容，无需订阅拉取。</p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
                  {CONFIG_COPY_ITEMS.map((item) => (
                    <div
                      key={item.format}
                      className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/30 px-2.5 py-2"
                    >
                      <div className="min-w-0">
                        <div className="break-words text-xs font-medium">{item.label.replace('复制 ', '')}</div>
                        <div className="text-[11px] text-muted-foreground">{item.desc}</div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          title="预览/下载"
                          aria-label={`预览 ${item.label.replace('复制 ', '')}`}
                          disabled={copyingFmt !== null}
                          onClick={() => fetchConfigContent(item.format, true)}
                        >
                          <FileCode2 className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          aria-label={item.label}
                          disabled={copyingFmt !== null}
                          onClick={() => fetchConfigContent(item.format, false)}
                        >
                          <Copy className="h-3 w-3" /> {copyingFmt === item.format ? '生成中' : '复制'}
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </Disclosure>

            <div className="flex flex-wrap items-center justify-start gap-2 border-t border-border pt-3">
              {sub?.creds_reset_enabled && (
                <>
                  <Button variant="outline" size="sm" onClick={() => setResetCredsOpen(true)}>
                    <KeyRound className="h-3.5 w-3.5" /> 重置节点凭据
                  </Button>
                  <InlineHelp label="重置节点凭据说明">
                    「重置节点凭据」会更换本账号的节点登录凭据，已下载的旧客户端将停止连接，需要重新导入订阅；操作后需等待节点配置同步，且 30 天内只能重置一次。
                  </InlineHelp>
                </>
              )}
              <Button variant="outline" size="sm" onClick={() => setResetSubOpen(true)}>
                <RotateCcw className="h-3.5 w-3.5" /> 重置订阅地址
              </Button>
              <InlineHelp label="重置订阅地址说明">
                {`「重置订阅地址」只作废当前账号已有的订阅链接，客户端需要重新导入或生成新地址。已下载到客户端的节点配置和节点凭据仍然有效；${sub?.creds_reset_enabled ? '如需让旧节点凭据也立即失效，请再操作「重置节点凭据」。' : '当前站点未开启用户自助「重置节点凭据」，如需让旧节点凭据失效，请联系管理员处理。'}`}
              </InlineHelp>
            </div>
          </> : sectionErrors.sub ? (
            <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/30 p-3 text-xs">
              <span>{sectionErrors.sub}</span>
              <Button variant="outline" size="sm" onClick={load}>重试</Button>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">暂无可用订阅地址，请先开通套餐。</p>
          )}
        </CardContent>
      </Card>

      {/* 套餐卡片 */}
      <section className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">我的套餐</h2>
          {pastPlans.length > 0 && <Sheet open={historyOpen} onOpenChange={open => {
            setHistoryOpen(open)
            if (open) setHistoryPage(1)
          }}>
            <SheetTrigger asChild>
              <Button variant="outline" size="sm"><History aria-hidden="true" className="size-4" /> 历史套餐（{pastPlans.length}）</Button>
            </SheetTrigger>
            <SheetContent size="md">
              <SheetHeader>
                <SheetTitle>历史套餐</SheetTitle>
                <SheetDescription>查看已过期、已用尽或已结束的套餐，不影响正在使用的权益。</SheetDescription>
              </SheetHeader>
              <SheetBody key={visibleHistoryPage}>
                <ul className="divide-y divide-border">
                  {pastPlans.slice(historyStart, historyStart + HISTORY_PAGE_SIZE).map(p => (
                    <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                      <div className="min-w-0 break-words"><strong>{p.name}</strong>
                        <p className="text-xs text-muted-foreground">已用 {formatBytes(p.used)}{p.expiry_at ? ` · 到期 ${formatDate(p.expiry_at)}` : ''}</p>
                      </div>
                      <Badge variant="outline">{planStatusLabel(p.status)}</Badge>
                    </li>
                  ))}
                </ul>
              </SheetBody>
              {pastPlans.length > HISTORY_PAGE_SIZE && <SheetFooter className="justify-start">
                <Pagination page={visibleHistoryPage} pageSize={HISTORY_PAGE_SIZE} total={pastPlans.length} onPageChange={setHistoryPage} />
              </SheetFooter>}
            </SheetContent>
          </Sheet>}
        </div>
        {sectionErrors.plans ? (
          <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/30 p-3 text-xs">
            <span>{sectionErrors.plans}</span>
            <Button variant="outline" size="sm" onClick={load}>重试</Button>
          </div>
        ) : activePlans.length === 0 ? (
          <EmptyState
            title="暂无有效套餐"
            description="前往积分商城开通套餐后，即可获取订阅地址与节点。"
            action={
              <Button size="sm" onClick={() => navigate('/shop')}>
                <ShoppingBag aria-hidden="true" className="size-4" /> 前往积分商城
              </Button>
            }
          />
        ) : (
          <div className="grid grid-cols-1 gap-x-4 gap-y-5 md:grid-cols-2 xl:grid-cols-3 2xl:gap-x-5">
            {activePlans.map((p) => (
              <PlanCard key={p.id} plan={p} renewing={renewing.includes(p.id)} onToggleAutoRenew={toggleAutoRenew} reload={load} />
            ))}
          </div>
        )}
      </section>

      <Card className="min-w-0">
          <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0">
            <div>
              <CardTitle>通用代理凭据</CardTitle>
              <CardDescription>账号与密码分别复制，密码默认遮蔽</CardDescription>
            </div>
            {proxyAccountReadable && <Button variant="outline" size="sm" onClick={() => setEditProxy(proxyDraft(proxyAcc,'通用代理账号'))}>
              <Pencil aria-hidden="true" className="size-4" /> 编辑通用代理账号
            </Button>}
          </CardHeader>
          <CardContent className="space-y-2.5 text-xs">
            {proxyAcc?.expired&&<p className="text-[var(--status-warn)]">代理凭据已过期。</p>}
            {proxyAcc?.idle&&!proxyAcc.expired&&<p className="text-muted-foreground">当前没有可计量的有效套餐，通用代理凭据暂不可用。</p>}
            <div className="grid items-start gap-2 sm:grid-cols-2">
            <div className="flex min-w-0 items-center justify-between gap-2 rounded-md border border-border bg-muted/40 px-3 py-2">
              <div className="min-w-0">
                <div className="text-[11px] text-muted-foreground">账号 / UUID</div>
                <code className="block truncate font-medium">
                  {proxyAcc?.username || proxyAcc?.uuid || '—'}
                </code>
              </div>
              <Button
                variant="outline"
                size="icon"
                className="shrink-0"
                aria-label="复制通用账号"
                title="复制账号"
                disabled={!proxyAcc?.username && !proxyAcc?.uuid}
                onClick={() => doCopy(proxyAcc?.username || proxyAcc?.uuid || '', '通用账号')}
              >
                <Copy className="h-3.5 w-3.5" />
              </Button>
            </div>

            <div className="flex min-w-0 items-center justify-between gap-2 rounded-md border border-border bg-muted/40 px-3 py-2">
              <div className="min-w-0">
                <div className="text-[11px] text-muted-foreground">密码</div>
                <code className="block truncate font-medium">
                  {proxyAcc?.password
                    ? showPass
                      ? proxyAcc.password
                      : '••••••••••••'
                    : '—'}
                </code>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={showPass ? '隐藏密码' : '显示密码'}
                  title={showPass ? '隐藏密码' : '显示密码'}
                  disabled={!proxyAcc?.password}
                  onClick={() => setShowPass((v) => !v)}
                >
                  {showPass ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </Button>
                <Button
                  variant="outline"
                  size="icon"
                  aria-label="复制通用密码"
                  title="复制密码"
                  disabled={!proxyAcc?.password}
                  onClick={() => doCopy(proxyAcc?.password || '', '通用密码')}
                >
                  <Copy className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
            </div>

            {proxies.length > 0 && (
              <div className="space-y-3 border-t border-border pt-4">
                <div className="overflow-hidden rounded-[var(--work-card-radius)] border border-border bg-card shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
                  <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/20 px-4 py-2.5">
                    <div className="flex items-center gap-2 text-[11px] font-semibold tracking-wide text-muted-foreground">
                      <Waypoints aria-hidden="true" className="size-3.5" />
                      混合代理线路
                      <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-muted-foreground">{proxies.length}</span>
                    </div>
                    <span className="hidden items-center gap-1 text-[11px] text-muted-foreground/80 sm:inline-flex">
                      展开右侧箭头查看凭据与证书
                      <ChevronDown aria-hidden="true" className="size-3" />
                    </span>
                  </div>
                  <div className="divide-y divide-border/70">
                    {proxies.map((px, index) => {
                      const scheme = px.tls ? 'https' : 'http'
                      const authPart = px.username ? `${encodeURIComponent(px.username)}:${encodeURIComponent(px.password)}@` : ''
                      const host = px.host.includes(':')&&!px.host.startsWith('[')?`[${px.host}]`:px.host
                      const httpUrl = `${scheme}://${authPart}${host}:${px.port}`
                      const socksUrl = `socks5://${authPart}${host}:${px.port}`
                      const key = `${px.tag}-${px.bucket_id}-${host}-${px.port}`
                      const visible = Boolean(showProxyPass[key])
                      const expanded = Boolean(openProxy[key])
                      const panelId = `${proxyPanelPrefix}-${index}`
                      const hasWarning = px.tls && (px.host_mismatch || px.self_signed)
                      const tlsFields: Array<[string, string | undefined]> = px.tls ? [
                        ['服务器名称（SNI）', px.sni],
                        ['证书域名', px.cert_domain],
                        ['证书名称', px.cert_names?.join('、')],
                        ['证书 SHA-256 指纹', px.sha256],
                      ] : []
                      const copyFields: Array<[string, string | undefined]> = [
                        ['服务器地址', px.host], ['端口', String(px.port)], ...tlsFields,
                      ]
                      const planAccount = px.plan ?? (!px.account && px.bucket_id > 0 ? px : null)
                      const planBucket = px.plan?.bucket_id ?? px.bucket_id
                      return (
                        <article key={key} className="min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2.5 px-3.5 py-3 transition-colors duration-200 hover:bg-muted/20 sm:gap-x-3 sm:px-4">
                            <div className={`flex size-9 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset sm:size-10 ${px.tls ? 'bg-primary/10 text-primary ring-primary/15' : 'bg-muted text-muted-foreground ring-border'}`}>
                              {px.tls ? <LockKeyhole aria-hidden="true" className="size-[18px]" /> : <Waypoints aria-hidden="true" className="size-[18px]" />}
                            </div>
                            <div className="min-w-0 flex-1 basis-40 sm:basis-64">
                              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                                <h4 className="min-w-0 break-words text-[13.5px] font-semibold leading-5 tracking-tight text-foreground">{px.tag}</h4>
                                <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold leading-4 tracking-wide ${px.tls ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground'}`}>
                                  {px.tls ? 'HTTPS' : 'HTTP/SOCKS5'}
                                </span>
                                {hasWarning && (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold leading-4 text-[var(--status-warn)]">
                                    <ShieldAlert aria-hidden="true" className="size-3" /> 证书需核对
                                  </span>
                                )}
                              </div>
                              <div className="mt-1 flex min-w-0 items-baseline gap-0.5 font-mono text-[11px] leading-4 text-muted-foreground sm:text-[11.5px]">
                                <span className="min-w-0 break-all text-foreground/75">{px.host}</span>
                                <span className="shrink-0 text-muted-foreground/60">:</span>
                                <span className="shrink-0 tabular-nums text-foreground/75">{px.port}</span>
                              </div>
                            </div>
                            <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                              <Button variant="secondary" size="sm" className="h-8 gap-1.5 bg-muted/70 px-2.5 text-[11.5px] font-medium text-foreground hover:bg-primary/10 hover:text-primary" onClick={() => doCopy(httpUrl, `${px.tag} ${scheme.toUpperCase()} 地址`)}>
                                <Copy aria-hidden="true" className="size-3.5" /> 复制 {scheme.toUpperCase()}
                              </Button>
                              {!px.tls && (
                                <Button variant="ghost" size="sm" className="h-8 gap-1.5 px-2.5 text-[11.5px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground" onClick={() => doCopy(socksUrl, `${px.tag} SOCKS5 地址`)}>
                                  <Copy aria-hidden="true" className="size-3.5" /> 复制 SOCKS5
                                </Button>
                              )}
                              <Button type="button" variant="ghost" size="icon" aria-expanded={expanded} aria-controls={panelId}
                                aria-label={expanded ? `收起 ${px.tag} 的连接详情` : `展开 ${px.tag} 的连接详情`}
                                title={expanded ? '收起详情' : '展开详情'} onClick={() => toggleProxyDetails(key)}
                                className={`ml-1 size-8 shrink-0 text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary ${expanded ? 'bg-primary/10 text-primary' : ''}`}>
                                <ChevronDown aria-hidden="true" className={`size-4 transition-transform duration-200 motion-reduce:transition-none ${expanded ? 'rotate-180' : ''}`} />
                              </Button>
                            </div>
                          </div>
                          {expanded && (
                            <div id={panelId} className="qz-proxy-reveal border-t border-border/60 bg-muted/25 px-3.5 pb-4 pt-3.5 sm:px-4">
                              <div className="space-y-3.5">
                                {hasWarning && (
                                  <div className="space-y-1 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-xs leading-5 text-[var(--status-warn)]">
                                    {px.host_mismatch && <p className="flex items-start gap-1.5"><ShieldAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" /><span>服务器地址与证书名称不匹配，请向管理员确认正确的连接地址。</span></p>}
                                    {px.self_signed && <p className="flex items-start gap-1.5"><ShieldAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" /><span>使用自签证书。请先向管理员核对证书指纹。</span></p>}
                                  </div>
                                )}
                                <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border border-border/60 bg-card/85 px-3.5 py-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                                  <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-xs">
                                    <span className="shrink-0 text-[11px] font-medium text-muted-foreground">账号</span>
                                    <code className="min-w-0 break-all font-mono text-[12px] font-medium text-foreground">{px.username || '—'}</code>
                                  </div>
                                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                                    <span className="shrink-0 text-[11px] font-medium text-muted-foreground">密码</span>
                                    <code className="min-w-0 break-all font-mono text-[12px] font-medium text-foreground">{visible ? px.password : '••••••••••••'}</code>
                                    <Button type="button" variant="ghost" size="sm" title={visible ? '隐藏密码' : '显示密码'} aria-pressed={visible} disabled={!px.password}
                                      onClick={() => setShowProxyPass((prev) => ({ ...prev, [key]: !prev[key] }))}
                                      className="h-7 px-2 text-[11px] text-muted-foreground hover:bg-primary/10 hover:text-primary">
                                      {visible ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                                      {visible ? '隐藏密码' : '显示密码'}
                                    </Button>
                                  </div>
                                </div>
                                <dl className="grid min-w-0 grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 xl:grid-cols-12">
                                  {copyFields.map(([label, value]) => value && (
                                    <div key={label} className={`min-w-0 ${proxyFieldClass(label, px.tls)}`}>
                                      <dt className="text-[11px] font-medium leading-4 text-muted-foreground">{label}</dt>
                                      <dd className="mt-0.5 flex min-w-0 items-start gap-1">
                                        <code className="min-w-0 flex-1 break-all font-mono text-[12px] leading-5 text-foreground">{value}</code>
                                        <Button type="button" variant="ghost" size="icon" aria-label={`复制${label} · ${px.tag}`}
                                          title={`复制${label}`} onClick={() => doCopy(value, label)}
                                          className="-my-1.5 -mr-2 size-8 shrink-0 text-muted-foreground hover:bg-primary/10 hover:text-primary">
                                          <Copy aria-hidden="true" className="size-3.5" />
                                        </Button>
                                      </dd>
                                    </div>
                                  ))}
                                </dl>
                                {planAccount && planBucket > 0 && (
                                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/60 bg-card/85 px-3.5 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                                    <div className="min-w-0 space-y-1 text-xs">
                                      <div className="flex flex-wrap items-center gap-2">
                                        {px.plan?.name && <span className="break-all text-xs font-semibold text-foreground">{px.plan.name}</span>}
                                        {planAccount.expired && <Badge variant="warn">已过期</Badge>}
                                        {planAccount.username && <span className="text-[11px] text-muted-foreground">有效期：{planAccount.expires_at ? formatDate(planAccount.expires_at) : '长期'}</span>}
                                      </div>
                                      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-[11px] text-muted-foreground">
                                        <span>套餐账号</span>
                                        <code className="min-w-0 break-all font-mono text-xs font-medium text-foreground">{planAccount.username || '未设置'}</code>
                                      </div>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <Button variant="outline" size="sm" title="复制套餐代理账号" aria-label={`复制套餐代理账号 ${px.tag}`}
                                        disabled={!planAccount.username} onClick={() => doCopy(planAccount.username || '', '套餐代理账号')}>
                                        <Copy aria-hidden="true" className="size-3.5" /> 复制账号
                                      </Button>
                                      <Button variant="outline" size="sm" onClick={() => setEditProxy(proxyDraft(planAccount, px.plan?.name || '本份套餐', planBucket))}>
                                        <Pencil aria-hidden="true" className="size-3.5" /> 编辑套餐代理账号
                                      </Button>
                                      {planAccount.password && <Button variant="ghost" size="sm" title="复制套餐代理密码"
                                        aria-label={`复制套餐代理密码 ${px.tag}`} onClick={() => doCopy(planAccount.password || '', '套餐代理密码')}>
                                        <Copy aria-hidden="true" className="size-3.5" /> 复制密码
                                      </Button>}
                                    </div>
                                  </div>
                                )}
                              </div>
                            </div>
                          )}
                        </article>
                      )
                    })}
                  </div>
                </div>
              </div>
            )}
          </CardContent>
      </Card>

      {/* 节点列表 */}
      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0">
          <div>
            <CardTitle>可用节点 ({filteredNodes.length}/{nodes.length})</CardTitle>
            <CardDescription>开启或关闭节点将同步反映到您的订阅与配置导出</CardDescription>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="grid gap-1.5 text-xs">查找节点<div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={nodeQuery}
                onChange={(e) => { setNodeQuery(e.target.value); setNodePages({}) }}
                placeholder="名称、链路或地区"
                className="w-44 pl-8 text-xs"
              />
            </div></label>
            <label className="grid gap-1.5 text-xs">节点协议
              <Select value={protocols.includes(nodeProtocol) ? nodeProtocol : ''} onChange={e => { setNodeProtocol(e.target.value); setNodePages({}) }}>
                <option value="">全部协议</option>
                {protocols.map(protocol => <option key={protocol} value={protocol}>{protocol}</option>)}
              </Select>
            </label>
            <Button variant="outline" size="sm" onClick={pingNodes} disabled={pinging}>
              <Activity className="h-3.5 w-3.5" /> {pinging ? '探测中…' : '测延迟'}
            </Button>
            <Button variant="outline" size="sm" disabled={nodeUpdating || !nodes.length} onClick={() => bulkToggleNodes(true)}>
              <CircleCheck aria-hidden="true" className="size-4" /> 全部启用
            </Button>
            <Button variant="outline" size="sm" disabled={nodeUpdating || !nodes.length} onClick={() => bulkToggleNodes(false)}>
              <CircleMinus aria-hidden="true" className="size-4" /> 全部停用
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {sectionErrors.nodes ? (
            <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/30 p-3 text-xs">
              <span>{sectionErrors.nodes}</span>
              <Button variant="outline" size="sm" onClick={load}>重试</Button>
            </div>
          ) : filteredNodes.length === 0 ? (
            <EmptyState title="暂无匹配节点" description="当前套餐暂无分配节点或筛选条件无匹配。" />
          ) : (
            <div className="space-y-3">
              {checkedNodes.length > 0 && <div className="flex flex-wrap items-center gap-2 rounded-md bg-muted p-2 text-xs">
                <span>已选 {checkedNodes.length} 个节点</span>
                <Button size="sm" variant="outline" disabled={nodeUpdating} onClick={()=>setNodeSubset(checkedNodes,true)}><CircleCheck aria-hidden="true" className="size-4" /> 启用已选</Button>
                <Button size="sm" variant="outline" disabled={nodeUpdating} onClick={()=>setNodeSubset(checkedNodes,false)}><CircleMinus aria-hidden="true" className="size-4" /> 停用已选</Button>
                <Button size="sm" variant="ghost" onClick={()=>setCheckedNodes([])}><X aria-hidden="true" className="size-4" /> 清除选择</Button>
              </div>}
              {nodeGroups.map(([groupKey,group])=>{
                const current = Math.min(nodePages[groupKey] || 1, Math.max(1, Math.ceil(group.rows.length / NODE_PAGE_SIZE)))
                const pageRows = group.rows.slice((current - 1) * NODE_PAGE_SIZE, current * NODE_PAGE_SIZE)
                return <section key={groupKey} aria-label={group.name+'节点'} className="min-w-0 rounded-md border border-border px-3">
                <header className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <h3 className="min-w-0 break-words text-sm font-semibold">{group.name} <small className="text-muted-foreground">（{group.rows.length}）</small></h3>
                  <div className="flex flex-wrap items-center gap-1">
                    <Button size="sm" variant="ghost" disabled={nodeUpdating} onClick={()=>setNodeSubset(group.rows.map(n=>n.key),true)}><CircleCheck aria-hidden="true" className="size-4" /> 启用组内显示节点</Button>
                    <Button size="sm" variant="ghost" disabled={nodeUpdating} onClick={()=>setNodeSubset(group.rows.map(n=>n.key),false)}><CircleMinus aria-hidden="true" className="size-4" /> 停用组内显示节点</Button>
                  </div>
                </header>
                <div className="divide-y divide-border">{pageRows.map((n) => (
                <div
                  key={n.key}
                  className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <input type="checkbox" aria-label={`选择节点 ${n.name}`} checked={checkedNodes.includes(n.key)} onChange={e=>setCheckedNodes(previous=>e.target.checked?[...new Set([...previous,n.key])]:previous.filter(key=>key!==n.key))} />
                    <Switch disabled={nodeUpdating}
                      checked={!n.disabled}
                      onCheckedChange={() => toggleNode(n)}
                      aria-label={`启用节点 ${n.name}`}
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate font-medium">{n.name}</span>
                        {n.protocol && <Badge variant="outline">{n.protocol}</Badge>}
                        {n.group && <Badge variant="default">{n.group}</Badge>}
                        {n.server && (
                          <span className="min-w-0 break-all text-xs text-muted-foreground tabular-nums">
                            {n.server}{n.port ? `:${n.port}` : ''}
                          </span>
                        )}
                      </div>
                      {n.plans && n.plans.length > 0 && (
                        <div className="mt-0.5 text-[11px] text-muted-foreground">
                          来源套餐：{n.plans.map(p=>typeof p==='string'?p:p.name).filter(Boolean).join('、')}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {n.probe==='udp'&&<Badge variant="outline">需客户端测速</Badge>}
                    {n.probe==='failed'&&<Badge variant="warn">TCP 未连通</Badge>}
                    {typeof n.latency === 'number' && (n.probe==='ok'||n.latency > 0) && (
                      <Badge variant={n.latency < 180 ? 'ok' : n.latency < 400 ? 'warn' : 'danger'}>
                        {n.latency} ms
                      </Badge>
                    )}
                    {n.topo?.hops?.length ? <Button variant="ghost" size="sm" onClick={event => { nodePathTrigger.current = event.currentTarget; setNodePath(n) }}><Workflow aria-hidden="true" className="size-4" /> 查看链路</Button> : null}
                  </div>
                </div>
              ))}</div>
                {group.rows.length > NODE_PAGE_SIZE && <Pagination page={current} pageSize={NODE_PAGE_SIZE} total={group.rows.length}
                  onPageChange={page => setNodePages(old => ({ ...old, [groupKey]: page }))} />}
              </section>})}
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={!!editProxy} onOpenChange={open=>{ if(!open&&!proxySaving)setEditProxy(null) }}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>编辑{editProxy?.scope}</DialogTitle>
            <DialogDescription>只修改代理连接凭据，不影响登录账号。修改账号或密码后，已配置的客户端需要更新。</DialogDescription></DialogHeader>
          {editProxy && <form onSubmit={saveProxy} className="space-y-3">
            <label className="grid gap-1.5 text-sm">代理用户名<Input value={editProxy.username} onChange={e=>setEditProxy(prev=>prev&&{...prev,username:e.target.value})} required disabled={proxySaving} /></label>
            <div className="space-y-2">
              <label className="grid gap-1.5 text-sm">新代理密码
                <Input type={editProxy.showPassword ? 'text' : 'password'} autoComplete="new-password" value={editProxy.password}
                  onChange={e=>setEditProxy(prev=>prev&&{...prev,password:e.target.value})}
                  placeholder={editProxy.priorPassword?'留空保留现有密码':'请输入至少 6 位'} disabled={proxySaving} />
              </label>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="outline" aria-pressed={editProxy.showPassword} disabled={proxySaving}
                  onClick={() => setEditProxy(prev => prev && { ...prev, showPassword: !prev.showPassword })}>
                  {editProxy.showPassword ? '隐藏新密码' : '显示新密码'}
                </Button>
                <Button type="button" size="sm" variant="outline" disabled={proxySaving} onClick={generateProxyPassword}>生成密码</Button>
              </div>
            </div>
            <label className="grid gap-1.5 text-sm">有效期
              <Select disabled={proxySaving} value={editProxy.permanent ? 'permanent' : 'expiry'}
                onChange={e=>setEditProxy(prev=>prev&&{...prev,permanent:e.target.value==='permanent'})}>
                <option value="permanent">长期</option><option value="expiry">指定到期时间</option>
              </Select>
            </label>
            {!editProxy.permanent && <label className="grid gap-1.5 text-sm">到期时间
              <Input type="datetime-local" required value={editProxy.expires} onChange={e=>setEditProxy(prev=>prev&&{...prev,expires:e.target.value})} disabled={proxySaving} />
            </label>}
            <DialogFooter><Button type="button" variant="outline" disabled={proxySaving} onClick={()=>setEditProxy(null)}>取消</Button><Button type="submit" disabled={proxySaving}>确认保存</Button></DialogFooter>
          </form>}
        </DialogContent>
      </Dialog>

      <NodePathDialog name={nodePath?.name}
        description="按流量经过的顺序显示链路名称，不公开落地地址。"
        hops={(nodePath?.topo?.hops ?? []).map(hop => hop.location ? `${hop.name} · ${hop.location}` : hop.name)}
        warning={nodePath?.topo?.warn ? `原定${nodePath.topo.warn === 'landing' ? '落地' : '出口'}不可用，实际出口可能不同。` : undefined}
        returnLabel="返回节点列表" onClose={() => setNodePath(null)}
        returnFocus={() => nodePathTrigger.current}
      />

      {/* 配置预览抽屉 */}
      <Sheet open={!!previewCfg} onOpenChange={(o) => !o && setPreviewCfg(null)}>
        <SheetContent size="lg">
          <SheetHeader>
            <SheetTitle>{previewCfg?.filename}</SheetTitle>
            <SheetDescription>
              可直接复制粘贴到客户端，或下载为本地配置文件
            </SheetDescription>
          </SheetHeader>
          <SheetBody className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                onClick={() => previewCfg && doCopy(previewCfg.content, previewCfg.filename)}
              >
                <Copy className="h-3.5 w-3.5" /> 复制全部内容
              </Button>
              <Button variant="outline" size="sm" onClick={downloadPreview}>
                <Download className="h-3.5 w-3.5" /> 下载文件
              </Button>
            </div>
            <pre className="max-h-[68vh] overflow-auto rounded-md border border-border bg-muted/50 p-3 font-mono text-[11px] leading-relaxed">
              {previewCfg?.content}
            </pre>
          </SheetBody>
        </SheetContent>
      </Sheet>

      <Dialog open={!!selectedUrl && qrDialogUrl === selectedUrl && !!currentQr?.data} onOpenChange={open => { if (!open) setQrDialogUrl('') }}>
        <DialogContent className="max-w-xs text-center">
          <DialogHeader>
            <DialogTitle>订阅二维码</DialogTitle>
            <DialogDescription>使用客户端扫码导入订阅</DialogDescription>
          </DialogHeader>
          {currentQr?.data && (
            <img
              src={currentQr.data}
              alt="订阅二维码"
              className="mx-auto rounded-lg border border-border bg-white p-2"
            />
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={resetSubOpen}
        onOpenChange={setResetSubOpen}
        title={selectedPlan ? `确认重置「${selectedPlan.name}」专属订阅地址？` : "确认重置订阅地址？"}
        description="重置后该账号的综合订阅及全部套餐专属订阅旧地址都会失效；重新进入对应范围可获取或生成新地址。已下载的节点凭据不变，如需作废旧节点凭据请使用「重置节点凭据」。"
        confirmText="确认重置"
        destructive
        onConfirm={handleResetSub}
      />

      <ConfirmDialog
        open={resetCredsOpen}
        onOpenChange={setResetCredsOpen}
        title="确认重置节点凭据？"
        description="重置后旧节点凭据将失效，所有客户端需重新更新订阅或配置。"
        confirmText="确认重置"
        destructive
        onConfirm={handleResetCreds}
      />
    </div>
  )
}
