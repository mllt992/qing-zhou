import { SubscriptionWatch } from './SubscriptionWatch'
import { PlanChangeForm } from './PlanChangeForm'
import { FilterChoices } from '@/components/shared/FilterChoices'
import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import {
  ArrowRightLeft,
  ChevronDown,
  ChevronRight,
  CreditCard,
  Pencil,
  LayoutGrid,
  Package,
  Plus,
  RefreshCw,
  Table as TableIcon,
  Trash2,
  Users,
} from 'lucide-react'
import { apiDelete, apiGet, apiList, apiPost, apiPut } from '@/api'
import { fmtBytes, fmtDate, fmtDateTime, timeAgo, toLocalDatetimeInput } from '@/utils/format'
import { useToast } from '@/contexts/ToastContext'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input, SecretInput } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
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
import { Pagination } from '@/components/shared/Pagination'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/EmptyState'
import { cn } from '@/lib/utils'
import { AdminUserOrderHistory, OrderSourceTag } from './AdminUserOrderHistory'
import { contacts, diffProfile, isPrivateProfile, type Contacts, type PrivateProfile } from '@/utils/userProfile'
import { UserTrafficTrend } from './UserAnalysis'

function UserTrafficPanel({ userId }: { userId: number }) {
  const [range, setRange] = useState<'7d' | '30d'>('7d')
  return (
    <section aria-label="流量用量趋势" className="min-w-0 space-y-2 rounded-lg bg-muted/35 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">流量用量趋势</h3>
        <div role="group" aria-label="用量统计范围" className="flex flex-wrap gap-1">
          {(['7d', '30d'] as const).map((period) => (
            <Button key={period} type="button" variant={range === period ? 'secondary' : 'outline'}
              size="sm" aria-pressed={range === period} onClick={() => setRange(period)}>
              {period === '7d' ? '近 7 天' : '近 30 天'}
            </Button>
          ))}
        </div>
      </div>
      <UserTrafficTrend key={range} id={userId} range={range} />
    </section>
  )
}

/** 后端 internal/api/users_admin.go adminPlanRollup 结构 */
interface AdminPlanRollup {
  active: number
  queued: number
  finished: number
  active_names: string[]
  next_expiry_at: number
  pool_limit: number
  pool_used: number
  final_expiry_at: number
}

interface AdminUser {
  id: number
  username: string
  nickname?: string
  telegram_bot_bound?: boolean
  email?: string
  role: string
  status: string
  points: number
  online?: boolean
  last_online_at?: number
  sub_last_fetched_at?: number
  sub_last_client?: string
  sub_last_format?: string
  group_ids?: number[]
  remark?: string
  used?: number
  traffic_limit?: number
  traffic?: { used: number; total: number; remaining: number; free_used?: number }
  plan_summary?: AdminPlanRollup
  expiry_at?: number
  created_at?: number
}

const subscriptionClients: Record<string,string> = {
  browser:'浏览器', mihomo:'Mihomo', clash:'Clash', stash:'Stash', 'sing-box':'sing-box',
  surge:'Surge', shadowrocket:'Shadowrocket', v2rayn:'v2rayN', curl:'curl', unknown:'未知客户端',
}
const subscriptionFormats: Record<string,string> = {
  info:'信息页', clash:'Clash', singbox:'sing-box', surge:'Surge', base64:'通用',
}
function SubscriptionActivity({user}: {user:AdminUser}) {
  if (!user.sub_last_fetched_at) return <span>从未拉取</span>
  const client = subscriptionClients[user.sub_last_client ?? ''] || user.sub_last_client || '未知客户端'
  const format = subscriptionFormats[user.sub_last_format ?? ''] || user.sub_last_format || '未知格式'
  return <div className="min-w-0 break-words" title={`记录最多每小时更新一次 · ${fmtDateTime(user.sub_last_fetched_at)}`}>
    <div>{timeAgo(user.sub_last_fetched_at)}</div>
    <div className="text-muted-foreground">{client} · {format}</div>
  </div>
}

function TrafficUsageSummary({used, limit, name, remaining}: {used:number; limit:number; name:string; remaining?:number}) {
  if (limit <= 0) return <p className="text-muted-foreground">{used > 0 ? `已用 ${fmtBytes(used)} · 无可用额度` : '无可用额度'}</p>
  const percent = Math.max(0,used / limit * 100)
  const fill = Math.min(100,percent)
  const percentText = percent > 0 && percent < 0.1 ? '<0.1%' : `${Number(percent.toFixed(1))}%`
  return <div className="space-y-1 tabular-nums">
    <div className="flex flex-wrap justify-between gap-x-2"><span>已用 {fmtBytes(used)} / {fmtBytes(limit)}</span><span>{percentText}</span></div>
    <div role="progressbar" aria-label={name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={fill}
      aria-valuetext={`已用 ${percentText}`} className="h-1.5 overflow-hidden rounded-full bg-muted">
      <div aria-hidden="true" className={cn('h-full rounded-full', percent >= 90 ? 'bg-[var(--status-warn)]' : 'bg-primary')} style={{width:`${fill}%`}} />
    </div>
    {remaining != null && <p className="text-muted-foreground">剩余 {fmtBytes(remaining)}</p>}
  </div>
}

function UserIdentity({ user }: { user: AdminUser }) {
  const indicator = user.telegram_bot_bound === true && (
    <span role="img" aria-label="已绑定 Telegram Bot" title="已绑定 Telegram Bot" className="inline-flex shrink-0 text-sky-600 dark:text-sky-400">
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className="size-3.5">
        <path d="M21.8 3.7 2.9 11c-1.3.5-1.2 1.2-.2 1.5l4.8 1.5 1.8 5.5c.2.6.1.8.7.8.4 0 .6-.2.9-.5l2.3-2.2 4.8 3.5c.9.5 1.5.3 1.7-.8l3.1-15c.4-1.4-.5-2-1-1.6ZM8.6 13.7l10.6-6.9c.5-.3 1-.1.6.3l-8.8 8-.4 3.5-2-4.9Z" />
      </svg>
    </span>
  )
  if (!user.nickname) return <span className="inline-flex min-w-0 max-w-full items-center gap-1.5"><strong className="break-all">{user.username}</strong>{indicator}</span>
  return <>
    <strong className="break-all">{user.nickname}</strong>
    <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      <span className="break-all">账号：{user.username}</span>{indicator}
    </div>
  </>
}

interface UserPlan {
  id: number
  package_id: number
  name: string
  kind?: string
  status: string
  used: number
  life_used?: number
  traffic_limit: number
  expiry_at: number
  next_reset_at?: number
  line_end_at?: number
  activate_by?: number
  queue_key?: string
  periodic?: boolean
  period_quota?: number
  advance_override?: number
  order_id?: number
  order_source?: string
  source_operator_id?: number
  manual_editable?: boolean
  duration_days?: number
}
type PlanAction = { userId: number; plan: UserPlan; kind: 'change' | 'remove' | 'quota' | 'monthly' | 'advance' | 'convert' | 'reset-used' | 'expiry'; operationId?: string }
const GB = 1024 ** 3
function bytesFromGiB(raw: string) {
  if (!raw.trim()) return null
  const bytes = Math.round(Number(raw) * GB)
  return Number.isSafeInteger(bytes) ? bytes : null
}
const planStatusLabel: Record<string, string> = { active: '生效中', queued: '排队中', expired: '已到期', exhausted: '额度耗尽' }

const planStatusRank = (status: string) => status === 'active' ? 0 : status === 'queued' ? 1 : 2

function PlanUsageMeter({ plan }: { plan: UserPlan }) {
  const label = plan.periodic ? '本期用量 / 额度' : '已用 / 额度'
  const used = Math.max(0, plan.used)
  const unlimited = plan.kind === 'free'
  const limit = plan.traffic_limit
  const usedText = fmtBytes(used)
  const limitText = unlimited ? '不限' : fmtBytes(limit)
  // A zero regular quota is empty, not unlimited. There is no denominator for either case.
  const percent = !unlimited && limit > 0 ? used / limit * 100 : null
  const fill = percent === null ? 0 : Math.min(100, percent)
  const percentText = percent === null ? '' : percent > 0 && percent < 0.1 ? '<0.1%' : `${Number(percent.toFixed(1))}%`
  const tone = planStatusRank(plan.status) === 2 && plan.status !== 'exhausted'
    ? 'bg-muted-foreground/60' : percent !== null && percent >= 90 ? 'bg-[var(--status-warn)]' : 'bg-primary'

  return (
    <div className="space-y-2 rounded-md bg-muted/35 px-2.5 py-2 tabular-nums">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-medium">{usedText} / {limitText}</span>
      </div>
      {percent !== null ? (
        <div className="flex items-center gap-2">
          <div
            className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-label={`${plan.name}已用流量`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={fill}
            aria-valuetext={`已用 ${usedText}，额度 ${limitText}（${percentText}）`}
          >
            <div aria-hidden="true" className={`h-full rounded-full ${tone}`} style={{ width: `${fill}%` }} />
          </div>
          <span className="shrink-0 text-muted-foreground">已用 {percentText}</span>
        </div>
      ) : !unlimited && <p className="text-muted-foreground">无流量额度</p>}
    </div>
  )
}



interface UserGroup {
  id: number
  name: string
  description?: string
  members?: number
  member_count?: number
  sort_order?: number
}
type GroupProduct = { id: number; name: string; enabled?: boolean; user_group_ids?: number[] }
const productIdsForGroup = (rows: GroupProduct[], groupId: number) =>
  rows.filter(p => (p.user_group_ids ?? []).includes(groupId)).map(p => p.id).sort((a,b) => a-b)
const sameProductIds = (a: number[], b: number[]) =>
  [...a].sort((x,y) => x-y).join(',') === [...b].sort((x,y) => x-y).join(',')
type GroupMember = Pick<AdminUser, 'id' | 'username' | 'email'>
const memberIds = (items: GroupMember[]) => [...new Set(items.map((u) => u.id))].sort((a, b) => a - b)
const sameMemberIds = (a: GroupMember[], b: GroupMember[]) => memberIds(a).join(',') === memberIds(b).join(',')


const USER_GROUP_VIEW_PREF = 'qz_admin_users_grouped'
const botBindingLabel = (bound?: boolean | null) => bound === true ? '已绑定' : bound === false ? '未绑定' : '绑定状态暂不可用'
type EditUserDraft = {
  nickname: string; email: string; remark: string; status: string; groupIds: number[]; password: string; resetTraffic: boolean
  manualEnabled: boolean; manualTraffic: string; manualExpiry: string
}
type ManualBaseline = { enabled: boolean; traffic: string; expiry: string; bytes: number; expiryAt: number }
const sameGroupIds = (a: number[], b: number[]) => [...new Set(a)].sort((x,y)=>x-y).join(",") === [...new Set(b)].sort((x,y)=>x-y).join(",")
type EditUserPatch = Partial<Contacts> & { nickname?: string; email?: string; remark?: string; status?: string; group_ids?: number[]; password?: string; reset_traffic?: true; manual_enabled?: boolean; manual_traffic?: number; manual_expiry?: number }

const STAT_FILTERS = [
  '全部',
  '正常',
  '在线',
  '从未拉取订阅',
  '无有效套餐',
  '7 天内到期',
  '已封禁',
] as const

type StatFilter = (typeof STAT_FILTERS)[number]

const STAT_FILTER_PARAM: Record<StatFilter, string> = {
  '全部': 'all',
  '正常': 'active',
  '在线': 'online',
  '从未拉取订阅': 'no_sub',
  '无有效套餐': 'no_plan',
  '7 天内到期': 'expiring_7d',
  '已封禁': 'banned',
}

interface AdminUsersPageResponse {
  items?: AdminUser[]
  total?: number
  page?: number
  page_size?: number
  counts?: Record<string, number>
}

const VIEW_PREF_KEY = 'qz_admin_users_view'

function getInitialViewMode(): 'table' | 'card' {
  try {
    const saved = localStorage.getItem(VIEW_PREF_KEY)
    if (saved === 'table' || saved === 'card') return saved
  } catch {}
  return typeof window !== 'undefined' && window.innerWidth <= 767 ? 'card' : 'table'
}

function getPlanNames(u: AdminUser): string {
  const s = u.plan_summary
  if (!s) return '无有效套餐'
  if (Array.isArray(s.active_names) && s.active_names.length > 0) {
    return s.active_names.join('、')
  }
  if (s.active > 0) return `${s.active} 份生效中`
  if (s.queued > 0) return `${s.queued} 份排队中`
  if (s.pool_limit > 0) return `流量包 ${fmtBytes(s.pool_limit - s.pool_used)}`
  return '无有效套餐'
}

function hasActivePlan(u: AdminUser): boolean {
  const s = u.plan_summary
  if (!s) return false
  return s.active > 0 || s.queued > 0 || s.pool_limit > s.pool_used
}

function getFinalExpiry(u: AdminUser): number {
  return u.plan_summary?.final_expiry_at || u.plan_summary?.next_expiry_at || u.expiry_at || 0
}

function isExpiringSoon(u: AdminUser): boolean {
  if (!hasActivePlan(u)) return false
  const exp = getFinalExpiry(u)
  if (!exp) return false
  const left = exp - Math.floor(Date.now() / 1000)
  return left > 0 && left <= 7 * 86400
}

function matchesStatFilter(u: AdminUser, f: StatFilter): boolean {
  switch (f) {
    case '全部':
      return true
    case '正常':
      return u.status === 'active'
    case '在线':
      return Boolean(u.online)
    case '从未拉取订阅':
      return !u.sub_last_fetched_at
    case '无有效套餐':
      return !hasActivePlan(u)
    case '7 天内到期':
      return isExpiringSoon(u)
    case '已封禁':
      return u.status === 'banned'
  }
}

export function AdminUsers() {
  const toast = useToast()
  const { pathname } = useLocation()
  const legacyGroups = pathname.replace(/\/$/, '') === '/admin/user-groups'
  const [tab, setTab] = useState<'users' | 'groups'>(() => legacyGroups ? 'groups' : 'users')
  useEffect(() => { setTab(legacyGroups ? 'groups' : 'users') }, [legacyGroups])

  const [users, setUsers] = useState<AdminUser[]>([])
  const [serverTotal, setServerTotal] = useState<number | null>(null)
  const [serverCounts, setServerCounts] = useState<Record<string, number> | null>(null)
  const [groups, setGroups] = useState<UserGroup[]>([])
  const [packages, setPackages] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const usersLoadSeq = useRef(0)

  const [viewMode, setViewMode] = useState<'table' | 'card'>(getInitialViewMode)
  const [manualView, setManualView] = useState<boolean>(() => {
    try {
      return !!localStorage.getItem(VIEW_PREF_KEY)
    } catch {
      return false
    }
  })

  const [grouped, setGrouped] = useState<boolean>(() => {
    try { return localStorage.getItem(USER_GROUP_VIEW_PREF) !== 'flat' } catch { return true }
  })
  const [collapsedGroupKeys, setCollapsedGroupKeys] = useState<Set<string>>(() => new Set())
  const groupDisclosureId = useId()
  const toggleGroup = (key: string) => setCollapsedGroupKeys(old => {
    const next = new Set(old)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    return next
  })
  const selectGrouping = (value: boolean) => {
    setGrouped(value)
    try { localStorage.setItem(USER_GROUP_VIEW_PREF, value ? 'grouped' : 'flat') } catch {}
  }

  const [statFilter, setStatFilter] = useState<StatFilter>('正常')
  const [groupFilter, setGroupFilter] = useState('all')
  const [sortBy, setSortBy] = useState('created')
  const [query, setQuery] = useState('')
  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)

  // 单一抽屉（支持从详情进套餐再回同一用户详情）
  const [drawerMode, setDrawerMode] = useState<null | 'detail' | 'plans' | 'create' | 'recharge' | 'edit' | 'orders'>(null)
  const [activeUser, setActiveUser] = useState<AdminUser | null>(null)
  const [ordersFromDetail, setOrdersFromDetail] = useState(false)
  const [resetCredentials, setResetCredentials] = useState<AdminUser | null>(null)
  const [resetCredentialsBusy, setResetCredentialsBusy] = useState(false)
  const resetCredentialsLock = useRef(false)
  const [periodLogLine, setPeriodLogLine] = useState<string | null>(null)
  const [periodLog, setPeriodLog] = useState<{ items?: {bucket_id: number; reset_at: number; used: number; quota: number; next_quota: number}[]; error?: string } | null>(null)

  const [editDraft, setEditDraft] = useState<EditUserDraft | null>(null)
  const [editManual, setEditManual] = useState<{ owner: number; baseline?: ManualBaseline; error?: string } | null>(null)
  const [editManualRefresh, setEditManualRefresh] = useState(0)
  const [editPending, setEditPending] = useState<{ patch: EditUserPatch; effects: string[] } | null>(null)
  const [editError, setEditError] = useState('')
  const [editBusy, setEditBusy] = useState(false)
  const editLock = useRef(false)
  const editUserId = drawerMode === 'edit' ? activeUser?.id : undefined
  const profileUserId = drawerMode === 'detail' || drawerMode === 'edit' ? activeUser?.id : undefined
  const [profileReload, setProfileReload] = useState(0)
  const [profileRead, setProfileRead] = useState<{ owner: number; saved?: PrivateProfile; error?: string } | null>(null)
  const [contactDraft, setContactDraft] = useState<Contacts | null>(null)
  const activeProfile = profileRead?.owner === profileUserId ? profileRead : null
  useEffect(() => {
    if (profileUserId === undefined) return
    const request = new AbortController()
    setProfileRead({ owner: profileUserId })
    setContactDraft(null)
    void apiGet<unknown>(`/api/admin/users/${profileUserId}/profile`, { signal: request.signal })
      .then(data => {
        if (request.signal.aborted) return
        if (!isPrivateProfile(data)) throw new Error('未收到有效的账号资料')
        setProfileRead({ owner: profileUserId, saved: data })
        setContactDraft({ contact_qq: data.contact_qq, contact_wechat: data.contact_wechat, contact_telegram: data.contact_telegram })
      })
      .catch(err => {
        if (!request.signal.aborted) setProfileRead({ owner: profileUserId, error: err?.message || '读取联系方式失败' })
      })
    return () => request.abort()
  }, [profileUserId, profileReload])


  useEffect(() => {
    if (editUserId == null) return
    const request = new AbortController()
    setEditManual({ owner: editUserId })
    void apiList<UserPlan>(`/api/admin/users/${editUserId}/plans`, { signal: request.signal })
      .then((plans) => {
        if (request.signal.aborted) return
        const grant = plans.find(p => p.kind === 'plan' && p.package_id === 0)
        const baseline = { enabled: !!grant, traffic: grant ? String(grant.traffic_limit / GB) : '', expiry: grant?.expiry_at ? toLocalDatetimeInput(grant.expiry_at) : '', bytes: grant?.traffic_limit || 0, expiryAt: grant?.expiry_at || 0 }
        setEditManual({ owner: editUserId, baseline })
        setEditDraft(d => d ? { ...d, manualEnabled: baseline.enabled, manualTraffic: baseline.traffic, manualExpiry: baseline.expiry } : d)
      })
      .catch(e => { if (!request.signal.aborted) setEditManual({ owner: editUserId, error: e?.message || '读取手动额度失败' }) })
    return () => request.abort()
  }, [editUserId, editManualRefresh])

  const openEditUser = (u: AdminUser) => {
    setActiveUser(u)
    setEditDraft({
      nickname: u.nickname || '', email: u.email || '', remark: u.remark || '', status: u.status, groupIds: [...(u.group_ids || [])],
      password: '', resetTraffic: false, manualEnabled: false, manualTraffic: '', manualExpiry: '',
    })
    setEditManual(null)
    setEditPending(null)
    setEditError('')
    setDrawerMode('edit')
  }
  const updateEdit = (patch: Partial<EditUserDraft>) => {
    setEditDraft(d => d ? { ...d, ...patch } : d)
    setEditError('')
  }

  const saveEditUser = async () => {
    if (!activeUser || !editDraft || editLock.current) return
    const u = activeUser, d = editDraft
    const patch: EditUserPatch = {}
    const effects: string[] = []
    setEditError('')
    const email = d.email.trim(), remark = d.remark.trim(), nickname = d.nickname.trim()
    if (nickname !== (u.nickname || '')) patch.nickname = nickname
    if (activeProfile?.saved && contactDraft) Object.assign(patch, diffProfile(contactDraft, activeProfile.saved))
    if (email !== (u.email || '')) {
      patch.email = email
      effects.push(email ? '直接更改用户的已验证邮箱，不发送验证信' : '解除用户的邮箱绑定')
    }
    if (remark !== (u.remark || '')) patch.remark = remark
    if (d.status !== u.status) {
      patch.status = d.status
      if (d.status === 'banned') effects.push('封禁账号并结束现有登录会话')
    }
    const groupsChanged = !sameGroupIds(d.groupIds, u.group_ids || [])
    if (!groupReadError && groupsChanged) {
      patch.group_ids = d.groupIds
      effects.push('调整用户组会改变其专属套餐购买资格，已购套餐不受影响')
    }
    if (d.password) {
      if (new TextEncoder().encode(d.password).length < 6 || new TextEncoder().encode(d.password).length > 72) { setEditError('新密码长度须为 6 至 72 字节'); return }
      patch.password = d.password
      effects.push('重置密码并结束现有登录会话')
    }
    if (d.resetTraffic) {
      patch.reset_traffic = true
      effects.push('清零该用户所有份的已用流量')
    }
    const manual = editManual?.owner === u.id ? editManual.baseline : undefined
    if (manual && (d.manualEnabled !== manual.enabled || (d.manualEnabled && (d.manualTraffic !== manual.traffic || d.manualExpiry !== manual.expiry)))) {
      patch.manual_enabled = d.manualEnabled
      if (d.manualEnabled) {
        const bytes = d.manualTraffic === manual.traffic ? manual.bytes : Math.round(Number(d.manualTraffic) * GB)
        const expiry = d.manualExpiry === manual.expiry ? manual.expiryAt : (d.manualExpiry ? Math.floor(Date.parse(d.manualExpiry) / 1000) : 0)
        if (!Number.isSafeInteger(bytes) || bytes <= 0) { setEditError('手动额度必须是大于 0 的有效流量'); return }
        if (!Number.isSafeInteger(expiry) || expiry < 0) { setEditError('手动额度到期时间无效'); return }
        patch.manual_traffic = bytes
        patch.manual_expiry = expiry
        effects.push('更新独立手动额度，不改变购买的套餐')
      } else effects.push('移除独立手动额度，不改变购买的套餐')
    }
    if (!Object.keys(patch).length) { setDrawerMode(null); return }
    if (effects.length && !editPending) { setEditPending({ patch, effects }); return }
    const confirmed = editPending?.patch || patch
    editLock.current = true
    setEditBusy(true)
    try {
      if (confirmed.group_ids !== undefined) {
        const live = (await apiList<AdminUser>(`/api/admin/users?q=${encodeURIComponent(u.username)}`)).find(row => row.id === u.id)
        if (!Array.isArray(live?.group_ids) || !sameGroupIds(live.group_ids, u.group_ids || [])) {
          throw new Error('所属用户组已更新或无法核对，请取消并刷新后重新编辑')
        }
      }
      if (confirmed.manual_enabled !== undefined) {
        const live = (await apiList<UserPlan>(`/api/admin/users/${u.id}/plans`)).find(p => p.kind === 'plan' && p.package_id === 0)
        if (!manual || manual.enabled !== !!live || manual.bytes !== (live?.traffic_limit || 0) || manual.expiryAt !== (live?.expiry_at || 0)) {
          throw new Error('手动额度已更新或无法核对，请取消并刷新后重新编辑')
        }
      }
      // This API accepts optional fields. Never send unchanged email, group,
      // quota or reset fields, even when the old create/edit UI did so.
      const saved = await apiPut<AdminUser>(`/api/admin/users/${u.id}`, confirmed)
      if (saved?.id === u.id) setUsers(old => old.map(row => row.id === u.id ? { ...row, ...saved } : row))
      setEditPending(null)
      setDrawerMode(null)
      toast.success('用户已保存')
      void load()
    } catch (e: any) {
      setEditError(e?.message || '保存失败，请刷新核对已生效的字段后再试')
    } finally {
      editLock.current = false
      setEditBusy(false)
    }
  }

  const [plansFromDetail, setPlansFromDetail] = useState(false)
  const [plansRead, setPlansRead] = useState<{ owner: number; items?: UserPlan[]; error?: string } | null>(null)
  const [plansRefresh, setPlansRefresh] = useState(0)
  const [planAction, setPlanAction] = useState<PlanAction | null>(null)
  const [planInput, setPlanInput] = useState('')
  const [planWriteBusy, setPlanWriteBusy] = useState(false)
  const [planWriteError, setPlanWriteError] = useState('')
  const planWriteLock = useRef(false)
  const plansUserId = drawerMode === 'plans' ? activeUser?.id : undefined
  useEffect(() => {
    if (plansUserId === undefined || periodLogLine === null) return
    const ctrl = new AbortController()
    setPeriodLog(null)
    void apiList<NonNullable<NonNullable<typeof periodLog>['items']>[number]>(`/api/admin/users/${plansUserId}/period-resets`, {signal: ctrl.signal})
      .then(items => { if (!ctrl.signal.aborted) setPeriodLog({items}) })
      .catch(e => { if (!ctrl.signal.aborted) setPeriodLog({error: e?.message || '读取重置记录失败'}) })
    return () => ctrl.abort()
  }, [plansUserId, periodLogLine])

  const userPlans = plansRead?.owner === plansUserId ? plansRead?.items ?? [] : []
  const [planFilter, setPlanFilter] = useState('active')
  const [aggregatePlans, setAggregatePlans] = useState(false)
  const [collapsedPlanSections, setCollapsedPlanSections] = useState<Set<string>>(new Set())
  const planSummary = userPlans.reduce((summary, plan) => {
    if (plan.kind !== 'free') summary.used += Math.max(0,plan.life_used ?? plan.used)
    if (plan.kind !== 'pool' && plan.kind !== 'free') {
      const rank = plan.status === 'exhausted' && plan.periodic ? 0 : planStatusRank(plan.status)
      summary.counts[rank]++
    }
    return summary
  },{used:0, counts:[0,0,0]})
  const visiblePlans = userPlans
    .filter(p => planFilter === 'all' || (planFilter === 'finished' ? planStatusRank(p.status) === 2 : p.status === planFilter))
    .sort((a, b) => planStatusRank(a.status) - planStatusRank(b.status))
  const planSections = (() => {
    if (!aggregatePlans) return [{ key: 'all', name: '', rows: visiblePlans }]
    const sections = new Map<string,{key:string;name:string;rows:UserPlan[]}>()
    for (const p of visiblePlans) {
      // Keep all active cards ahead of history, even when the same product occurs in both.
      const rank = planStatusRank(p.status)
      const key = `${rank}:${p.kind}:${p.package_id}`
      const name = planFilter === 'all' ? `${p.name} · ${['生效中', '排队中', '已结束'][rank]}` : p.name
      if (!sections.has(key)) sections.set(key,{key,name,rows:[]})
      sections.get(key)!.rows.push(p)
    }
    return [...sections.values()]
  })()
  const userPlansError = plansRead?.owner === plansUserId ? plansRead?.error : undefined
  const plansLoaded = plansRead?.owner === plansUserId && plansRead?.items !== undefined
  useEffect(() => {
    if (plansUserId === undefined) return
    const request = new AbortController()
    setPlansRead({ owner: plansUserId })
    void apiGet<UserPlan[]>(`/api/admin/users/${plansUserId}/plans`, { signal: request.signal })
      .then((items) => {
        if (!Array.isArray(items)) throw new Error('套餐接口未返回有效列表')
        if (!request.signal.aborted) setPlansRead({ owner: plansUserId, items })
      })
      .catch((e: unknown) => {
        if (!request.signal.aborted) setPlansRead({ owner: plansUserId, error: e instanceof Error ? e.message : '读取套餐失败' })
      })
    return () => request.abort()
  }, [plansUserId, plansRefresh])

  const [assignPkgId, setAssignPkgId] = useState('')
  const [assignDays, setAssignDays] = useState('30')
  const [rechargeAmount, setRechargeAmount] = useState('100')
  const [rechargeNote, setRechargeNote] = useState('')
  const [rechargeBusy, setRechargeBusy] = useState(false)
  const rechargeLock = useRef(false)
  const validRecharge = rechargeAmount.trim() !== '' && Number.isSafeInteger(Number(rechargeAmount)) && Number(rechargeAmount) !== 0

  const [newUsername, setNewUsername] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [newEmail, setNewEmail] = useState('')
  const [newUserPoints, setNewUserPoints] = useState('0')
  const [newUserGroups, setNewUserGroups] = useState<number[]>([])
  const [newUserRemark, setNewUserRemark] = useState('')
  const [createBusy, setCreateBusy] = useState(false)
  const createLock = useRef(false)

  const [deleteTarget, setDeleteTarget] = useState<AdminUser | null>(null)
  const [batchDeleteTargets, setBatchDeleteTargets] = useState<number[]>([])
  const [batchDeleting, setBatchDeleting] = useState(false)
  const batchDeleteLock = useRef(false)

  const [groupName, setGroupName] = useState('')
  const [groupDesc, setGroupDesc] = useState('')
  const [newGroupSort, setNewGroupSort] = useState('0')
  const [groupReadError, setGroupReadError] = useState('')
  const [groupSheet, setGroupSheet] = useState<{ mode: 'edit' | 'members'; group: UserGroup } | null>(null)
  const [groupForm, setGroupForm] = useState({ name: '', description: '', sort_order: 0 })
  const [groupProducts, setGroupProducts] = useState<GroupProduct[] | null>(null)
  const [groupProductIds, setGroupProductIds] = useState<number[]>([])
  const [groupProductError, setGroupProductError] = useState('')
  const [groupProductRetry, setGroupProductRetry] = useState(0)
  const [groupProductQuery, setGroupProductQuery] = useState('')
  const [groupAccessConfirm, setGroupAccessConfirm] = useState(false)
  const [groupDelete, setGroupDelete] = useState<UserGroup | null>(null)
  const [groupBusy, setGroupBusy] = useState(false)
  const groupWriteLock = useRef(false)
  const [groupError, setGroupError] = useState('')
  const [membersBefore, setMembersBefore] = useState<GroupMember[] | null>(null)
  const [membersDraft, setMembersDraft] = useState<GroupMember[]>([])
  const [memberConfirm, setMemberConfirm] = useState(false)
  const [memberAdding, setMemberAdding] = useState(false)
  const [memberSelection, setMemberSelection] = useState<GroupMember[]>([])
  const [memberSearch, setMemberSearch] = useState('')
  const [memberSearchResult, setMemberSearchResult] = useState<{ key: string; data?: { rows: GroupMember[]; total: number; page: number; page_size: number }; error?: string } | null>(null)
  const [memberPackageId, setMemberPackageId] = useState('')
  const [memberCandidatePage, setMemberCandidatePage] = useState(1)
  const [memberCandidateRetry, setMemberCandidateRetry] = useState(0)
  const [memberRefresh, setMemberRefresh] = useState(0)
  const groupEditId = groupSheet?.mode === 'edit' ? groupSheet.group.id : undefined
  const initialProductIds = groupProducts && groupEditId != null ? productIdsForGroup(groupProducts, groupEditId) : []
  const groupProductsChanged = groupProducts != null && !sameProductIds(initialProductIds, groupProductIds)
  const accessChangeProducts = (groupProducts ?? []).filter(p => {
    const original = initialProductIds.includes(p.id)
    const selected = groupProductIds.includes(p.id)
    const count = new Set(p.user_group_ids ?? []).size
    return (original && !selected && count === 1) || (!original && selected && count === 0)
  })
  useEffect(() => {
    if (groupEditId == null) return
    const controller = new AbortController()
    setGroupProducts(null)
    setGroupProductError('')
    setGroupAccessConfirm(false)
    void apiList<GroupProduct>('/api/admin/packages', { signal: controller.signal }).then(rows => {
      if (controller.signal.aborted) return
      if (rows.some(p => !Number.isSafeInteger(p.id) || p.id <= 0 ||
        (p.user_group_ids != null && (!Array.isArray(p.user_group_ids) || p.user_group_ids.some(g => !Number.isSafeInteger(g) || g <= 0))))) {
        throw new Error('商品关联数据无效，无法安全编辑')
      }
      setGroupProducts(rows)
      setGroupProductIds(productIdsForGroup(rows, groupEditId))
    }).catch((e: unknown) => {
      if (!controller.signal.aborted) setGroupProductError(e instanceof Error ? e.message : '读取商品列表失败')
    })
    return () => controller.abort()
  }, [groupEditId, groupProductRetry])
  const groupMemberId = groupSheet?.mode === 'members' ? groupSheet.group.id : undefined
  const confirmedMemberIds = new Set(membersDraft.map((m) => m.id))
  const savedMemberIds = new Set(membersBefore?.map((m) => m.id))
  const pendingMemberAdds = membersDraft.filter((m) => !savedMemberIds.has(m.id))
  const memberAddCount = membersBefore ? pendingMemberAdds.length : 0
  const memberRemoveCount = membersBefore ? membersBefore.filter((b) => !confirmedMemberIds.has(b.id)).length : 0

  useEffect(() => {
    if (groupMemberId == null) return
    const request = new AbortController()
    setMembersBefore(null)
    setMembersDraft([])
    setGroupError('')
    void apiGet<GroupMember[] | null>(`/api/admin/user-groups/${groupMemberId}/members`, { signal: request.signal })
      .then((data) => {
        if (request.signal.aborted) return
        if (data !== null && !Array.isArray(data)) throw new Error('成员接口未返回有效列表')
        const rows = data ?? []
        setMembersBefore(rows)
        setMembersDraft(rows)
        setGroups((value) => value.map((g) => g.id === groupMemberId ? { ...g, members: rows.length } : g))
      })
      .catch((e: unknown) => {
        if (!request.signal.aborted) setGroupError(e instanceof Error ? e.message : '读取组员失败')
      })
    return () => request.abort()
  }, [groupMemberId, memberRefresh])

  const memberQuery = memberSearch.trim()
  const memberCandidateKey = JSON.stringify([groupMemberId, memberQuery, memberPackageId, memberCandidatePage, memberCandidateRetry])
  const memberCandidateResult = memberSearchResult?.key === memberCandidateKey ? memberSearchResult : null
  const candidateMembers = (memberCandidateResult?.data?.rows ?? [])
    .filter((m) => !savedMemberIds.has(m.id) && !confirmedMemberIds.has(m.id))
  const selectedMemberIds = new Set(memberSelection.map((m) => m.id))
  const allVisibleMembersSelected = candidateMembers.length > 0 && candidateMembers.every((m) => selectedMemberIds.has(m.id))
  const adjustCandidateFilters = () => {
    setMemberSelection([])
    setMemberCandidatePage(1)
  }
  const stopAddingMembers = () => {
    setMemberAdding(false)
    setMemberSelection([])
    setMemberSearch('')
    setMemberPackageId('')
    setMemberCandidatePage(1)
    setMemberSearchResult(null)
  }
  const stageMembers = (members: GroupMember[]) => {
    setMembersDraft((old) => {
      const byId = new Map(old.map((m) => [m.id, m]))
      for (const member of members) byId.set(member.id, member)
      return [...byId.values()]
    })
    setMemberSelection((old) => old.filter((m) => !members.some((member) => member.id === m.id)))
  }
  useEffect(() => {
    if (groupMemberId == null || !memberAdding) return
    const request = new AbortController()
    const q = new URLSearchParams({ page: String(memberCandidatePage) })
    if (memberQuery) q.set('q', memberQuery)
    if (memberPackageId) q.set('package_id', memberPackageId)
    const timer = window.setTimeout(() => {
      void apiGet<{ rows: GroupMember[]; total: number; page: number; page_size: number }>(`/api/admin/user-groups/${groupMemberId}/candidates?${q}`, { signal: request.signal })
        .then((data) => {
          if (request.signal.aborted) return
          if (!Array.isArray(data?.rows) || !Number.isSafeInteger(data.total) || data.total < 0 ||
              data.page !== memberCandidatePage || !Number.isSafeInteger(data.page_size) || data.page_size <= 0) {
            throw new Error('候选接口未返回有效列表')
          }
          const lastPage = Math.max(1, Math.ceil(data.total / data.page_size))
          if (memberCandidatePage > lastPage) {
            setMemberSelection([])
            setMemberCandidatePage(lastPage)
            return
          }
          setMemberSearchResult({ key: memberCandidateKey, data })
        })
        .catch((e: unknown) => {
          if (!request.signal.aborted) setMemberSearchResult({ key: memberCandidateKey, error: e instanceof Error ? e.message : '搜索用户失败' })
        })
    }, memberQuery ? 180 : 0)
    return () => { window.clearTimeout(timer); request.abort() }
  }, [groupMemberId, memberAdding, memberQuery, memberPackageId, memberCandidatePage, memberCandidateKey])


  const openGroup = (mode: 'edit' | 'members', group: UserGroup) => {
    setGroupError('')
    setMembersBefore(null)
    setMembersDraft([])
    setMemberConfirm(false)
    stopAddingMembers()
    setGroupProducts(null)
    setGroupProductIds([])
    setGroupProductQuery('')
    setGroupProductError('')
    setGroupAccessConfirm(false)
    setGroupForm({ name: group.name, description: group.description || '', sort_order: group.sort_order ?? 0 })
    setGroupSheet({ mode, group })
  }
  const closeGroup = () => { if (!groupWriteLock.current) setGroupSheet(null) }
  const runGroupWrite = async (fn: () => Promise<void>) => {
    if (groupWriteLock.current) return
    groupWriteLock.current = true
    setGroupBusy(true)
    setGroupError('')
    try { await fn() }
    catch (e: unknown) { const msg = e instanceof Error ? e.message : '分组操作失败'; setGroupError(msg); toast.error(msg) }
    finally { groupWriteLock.current = false; setGroupBusy(false) }
  }
  const submitGroupEdit = () => {
    if (groupSheet?.mode !== 'edit' || !groupForm.name.trim() || !Number.isSafeInteger(groupForm.sort_order) || (accessChangeProducts.length > 0 && !groupAccessConfirm)) return
    const id = groupSheet.group.id
    void runGroupWrite(async () => {
      const body = {
        name: groupForm.name.trim(), description: groupForm.description.trim(), sort_order: groupForm.sort_order,
        ...(groupProductsChanged ? {
          package_ids: groupProductIds,
          expected_package_ids: initialProductIds,
          confirmed_access_change_ids: accessChangeProducts.map(p => p.id),
        } : {}),
      }
      const updated = await apiPut<UserGroup & { package_ids?: number[] }>(`/api/admin/user-groups/${id}`, body)
      if (!updated || updated.id !== id) throw new Error('分组接口未返回已保存的记录，请刷新核对。')
      if (groupProductsChanged && (!Array.isArray(updated.package_ids) || !sameProductIds(updated.package_ids, groupProductIds))) {
        throw new Error('专属商品保存响应与选择不一致，请刷新核对。')
      }
      setGroups((old) => old.map((g) => g.id === id ? { ...g, ...updated, members: g.members } : g))
      if (groupProductsChanged) {
        try { setPackages(await apiList<GroupProduct>('/api/admin/packages')) }
        catch {
          // The server confirmed the transaction. Preserve other group bindings
          // in the current view; explicitly surface the stale refresh.
          setPackages(old => old.map(p => {
            const others = (p.user_group_ids ?? []).filter((g: number) => g !== id)
            return { ...p, user_group_ids: groupProductIds.includes(p.id) ? [...others, id] : others }
          }))
          toast.error('分组已保存，商品列表刷新失败，请手动刷新核对')
        }
      }
      setGroupSheet(null)
      toast.success(groupProductsChanged ? '分组资料及专属商品已保存' : '分组资料已保存')
    })
  }
  const submitGroupMembers = () => {
    if (groupMemberId == null || !membersBefore || !memberConfirm || (!memberAddCount && !memberRemoveCount)) return
    void runGroupWrite(async () => {
      const endpoint = `/api/admin/user-groups/${groupMemberId}/members`
      const fresh = await apiGet<GroupMember[] | null>(endpoint)
      if (fresh !== null && !Array.isArray(fresh)) throw new Error('保存前无法核对当前成员。')
      if (!sameMemberIds(fresh ?? [], membersBefore)) {
        setMemberConfirm(false)
        throw new Error('成员列表已被其他操作更新。请重新读取，核对后再提交。')
      }
      const result = await apiPut<GroupMember[]>(endpoint, { user_ids: memberIds(membersDraft) })
      if (!Array.isArray(result)) throw new Error('保存后未收到有效成员名单，请重新读取核对。')
      const ids = new Set(result.map((u) => u.id))
      setGroups((old) => old.map((g) => g.id === groupMemberId ? { ...g, members: ids.size } : g))
      setUsers((old) => old.map((u) => {
        const group_ids = (u.group_ids || []).filter((id) => id !== groupMemberId)
        return { ...u, group_ids: ids.has(u.id) ? [...group_ids, groupMemberId] : group_ids }
      }))
      setGroupSheet(null)
      toast.success('分组成员已保存')
    })
  }
  const deleteGroup = () => {
    if (!groupDelete) return
    const id = groupDelete.id
    void runGroupWrite(async () => {
      await apiDelete(`/api/admin/user-groups/${id}`)
      setGroups((old) => old.filter((g) => g.id !== id))
      setUsers((old) => old.map((u) => ({ ...u, group_ids: u.group_ids?.filter((g) => g !== id) })))
      setGroupFilter((old) => old === String(id) ? 'all' : old)
      setGroupDelete(null)
      toast.success('已删除分组')
    })
  }


  useEffect(() => {
    if (manualView) return
    const onResize = () => {
      setViewMode(window.innerWidth <= 767 ? 'card' : 'table')
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [manualView])

  const selectViewMode = (mode: 'table' | 'card') => {
    setViewMode(mode)
    setManualView(true)
    try {
      localStorage.setItem(VIEW_PREF_KEY, mode)
    } catch {}
  }

  const buildUsersURL = (targetPage: number, targetPageSize: number) => {
    const params = new URLSearchParams({
      page: String(targetPage),
      page_size: String(targetPageSize),
      stat: STAT_FILTER_PARAM[statFilter],
      group_id: groupFilter,
      sort: sortBy,
      dir: sortBy === 'expiry' ? 'asc' : 'desc',
    })
    if (query.trim()) params.set('q', query.trim())
    return `/api/admin/users?${params.toString()}`
  }

  const applyUsersResponse = (val: AdminUser[] | AdminUsersPageResponse) => {
    if (Array.isArray(val)) {
      setUsers(val)
      setServerTotal(null)
      setServerCounts(null)
    } else if (val && Array.isArray(val.items)) {
      setUsers(val.items)
      setServerTotal(typeof val.total === 'number' ? val.total : val.items.length)
      setServerCounts(val.counts || null)
    } else {
      setUsers([])
      setServerTotal(null)
      setServerCounts(null)
    }
  }

  const load = async (targetPage = page, targetPageSize = pageSize) => {
    const seq = ++usersLoadSeq.current
    setLoading(true)
    setError('')
    try {
      const [uRes, gRes, pRes] = await Promise.allSettled([
        apiGet<AdminUser[] | AdminUsersPageResponse>(buildUsersURL(targetPage, targetPageSize)),
        apiList<UserGroup>('/api/admin/user-groups'),
        apiList<any>('/api/admin/packages'),
      ])
      if (seq !== usersLoadSeq.current) return
      if (gRes.status === 'fulfilled') { setGroups(gRes.value); setGroupReadError('') }
      else setGroupReadError(gRes.reason?.message || '读取分组失败')
      if (uRes.status === 'fulfilled') applyUsersResponse(uRes.value)
      else throw uRes.reason
      if (pRes.status === 'fulfilled') setPackages(pRes.value)
    } catch (e: any) {
      if (seq === usersLoadSeq.current) setError(e?.message || '加载用户列表失败')
    } finally {
      if (seq === usersLoadSeq.current) setLoading(false)
    }
  }

  useEffect(() => {
    void load(page, pageSize)
  }, [page, pageSize, statFilter, groupFilter, sortBy, query]) // eslint-disable-line react-hooks/exhaustive-deps

  const groupMap = useMemo(() => new Map(groups.map((g) => [g.id, g.name])), [groups])

  const getUserGroupLabel = (u: AdminUser) => {
    if (!Array.isArray(u.group_ids) || u.group_ids.length === 0) return '未分组'
    return u.group_ids.map((gid) => groupMap.get(gid) || `#${gid}`).join('、')
  }

  // 先按用户组过滤，供 7 项统计条计数
  const groupScopedUsers = useMemo(() => {
    if (groupFilter === 'all') return users
    if (groupFilter === 'none') return users.filter((u) => !u.group_ids || u.group_ids.length === 0)
    const gid = Number(groupFilter)
    return users.filter((u) => Array.isArray(u.group_ids) && u.group_ids.includes(gid))
  }, [users, groupFilter])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = groupScopedUsers.filter((u) => {
      if (!matchesStatFilter(u, statFilter)) return false
      if (q) {
        const hay = `${u.username} ${u.nickname || ''} ${u.email || ''} ${getPlanNames(u)} ${u.remark || ''}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
    return [...list].sort((a, b) => {
      switch (sortBy) {
        case 'expiry':
          return (getFinalExpiry(a) || Infinity) - (getFinalExpiry(b) || Infinity)
        case 'pull':
          return (b.sub_last_fetched_at || 0) - (a.sub_last_fetched_at || 0)
        case 'online':
          return (b.last_online_at || 0) - (a.last_online_at || 0)
        case 'traffic':
          return (b.traffic?.used || b.used || 0) - (a.traffic?.used || a.used || 0)
        case 'points':
          return (b.points || 0) - (a.points || 0)
        default:
          return (b.created_at || b.id) - (a.created_at || a.id)
      }
    })
  }, [groupScopedUsers, statFilter, query, sortBy]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setPage(1)
  }, [statFilter, groupFilter, query, sortBy])

  const isServerPaged = serverTotal !== null
  const totalFiltered = isServerPaged ? serverTotal : filtered.length
  const lastPage = Math.max(1, Math.ceil(totalFiltered / pageSize))
  const currentPage = Math.min(page, lastPage)
  useEffect(() => { if (page > lastPage) setPage(lastPage) }, [page, lastPage])
  const paged = isServerPaged ? users : filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize)
  const groupSections = useMemo(() => {
    if (!grouped) return [{ key: 'flat', label: '', users: paged }]
    const sections = new Map<number, AdminUser[]>()
    for (const user of paged) {
      const ids = groupFilter !== 'all' && groupFilter !== 'none'
        ? [Number(groupFilter)] : [...new Set(user.group_ids || [])]
      for (const id of ids.length ? ids : [0]) {
        const list = sections.get(id)
        if (list) list.push(user)
        else sections.set(id, [user])
      }
    }
    const order = new Map(groups.map(g => [g.id, g.sort_order ?? 0]))
    return [...sections.entries()].sort(([a], [b]) => {
      if (a === 0) return 1
      if (b === 0) return -1
      return (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity) || a - b
    }).map(([id, users]) => ({ key: String(id), label: id === 0 ? '未分组' : groupMap.get(id) || `分组 #${id}`, users }))
  }, [grouped, paged, groups, groupMap, groupFilter])

  const groupBodyId = (key: string) => `${groupDisclosureId}-users-${key}`
  const groupControl = (section: typeof groupSections[number]) => {
    const expanded = !collapsedGroupKeys.has(section.key)
    return (
      <button type="button" id={`${groupBodyId(section.key)}-heading`} aria-expanded={expanded} aria-controls={groupBodyId(section.key)}
        onClick={() => toggleGroup(section.key)}
        className="flex min-h-8 w-full flex-wrap items-center gap-2 rounded px-1.5 text-left text-sm font-semibold hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring">
        <ChevronDown size={15} className={cn('shrink-0 transition-transform', !expanded && '-rotate-90')} aria-hidden="true" />
        <span className="break-words">{section.label}</span>
        <span className="text-xs font-normal text-muted-foreground">{section.users.length} 人（本页）</span>
      </button>
    )
  }

  const openUserOrders = (u: AdminUser, fromDetail = false) => {
    setActiveUser(u)
    setOrdersFromDetail(fromDetail)
    setDrawerMode('orders')
  }

  const confirmResetCredentials = async () => {
    if (!resetCredentials || resetCredentialsLock.current) return
    resetCredentialsLock.current = true
    setResetCredentialsBusy(true)
    try {
      await apiPost(`/api/admin/users/${resetCredentials.id}/reset-node-creds`)
      toast.success('节点凭据已重置，请让该用户重新导入订阅')
      setResetCredentials(null)
    } catch (e: any) { toast.error(e?.message || '节点凭据重置失败') }
    finally { resetCredentialsLock.current = false; setResetCredentialsBusy(false) }
  }

  const openDetail = (u: AdminUser) => {
    setActiveUser(u)
    setPlansFromDetail(false)
    setDrawerMode('detail')
  }

  const resetPlanAction = () => {
    setPlanAction(null)
    setPlanInput('')
    setPlanWriteError('')
  }

  const openPlans = (u: AdminUser, fromDetail = false) => {
    if (planWriteLock.current) return
    setPlansRead(null)
    setPeriodLogLine(null)
    setPeriodLog(null)
    setPlansRefresh((n) => n + 1)
    setAssignPkgId('')
    setAssignDays('30')
    resetPlanAction()
    setActiveUser(u)
    setPlansFromDetail(fromDetail)
    setPlanFilter('active')
    setCollapsedPlanSections(new Set())
    setDrawerMode('plans')
  }

  const openRecharge = (u: AdminUser) => {
    if (rechargeLock.current) return
    setActiveUser(u)
    setRechargeAmount('100')
    setRechargeNote('')
    setDrawerMode('recharge')
  }

  const handleCreateUser = async () => {
    if (createLock.current || (groupReadError && newUserGroups.length > 0)) return
    const points = Number(newUserPoints)
    if (!newUserPoints.trim() || !Number.isSafeInteger(points) || points < 0) { toast.error('初始积分须为非负整数'); return }
    if (!newUsername.trim() || !newPassword) {
      toast.error('请填写用户名和密码')
      return
    }
    createLock.current = true
    setCreateBusy(true)
    try {
      await apiPost('/api/admin/users', {
        username: newUsername.trim(),
        password: newPassword,
        email: newEmail.trim() || undefined,
        points,
        ...(newUserGroups.length ? {group_ids: newUserGroups} : {}),
        ...(newUserRemark.trim() ? {remark: newUserRemark.trim()} : {}),
      })
      toast.success('用户已创建')
      setDrawerMode(null)
      setNewUsername('')
      setNewPassword('')
      setNewEmail('')
      setNewUserPoints('0')
      setNewUserGroups([])
      setNewUserRemark('')
      load()
    } catch (e: any) {
      toast.error(e?.message || '创建失败')
    } finally { createLock.current = false; setCreateBusy(false) }
  }

  const runPlanWrite = async (action: () => Promise<unknown>, message: string) => {
    if (planWriteLock.current || !plansLoaded || plansUserId === undefined) return
    planWriteLock.current = true
    setPlanWriteBusy(true)
    setPlanWriteError('')
    try {
      await action()
      toast.success(message)
      resetPlanAction()
      setPlansRead(null)
      setPlansRefresh((n) => n + 1)
      void load()
    } catch (e: unknown) {
      setPlanWriteError(e instanceof Error ? e.message : '操作失败，请重试')
    } finally {
      planWriteLock.current = false
      setPlanWriteBusy(false)
    }
  }

  const selectedGrantProduct = packages.find((p) => String(p.id) === assignPkgId)
  const handleAssignPlan = async () => {
    if (plansUserId === undefined || !selectedGrantProduct) return
    const days = selectedGrantProduct.type === 'traffic' ? 0 : Number(assignDays)
    if (selectedGrantProduct.type !== 'traffic' && (!Number.isInteger(days) || days < 1 || days > 3650)) {
      setPlanWriteError('请输入 1–3650 天的整数。')
      return
    }
    await runPlanWrite(() => apiPost(`/api/admin/users/${plansUserId}/assign-plan`, {
      package_id: selectedGrantProduct.id, duration_days: days,
    }), '已发放套餐')
  }

  const selectPlanAction = (plan: UserPlan, kind: PlanAction['kind']) => {
    if (plansUserId === undefined || !plansLoaded || planWriteLock.current) return
    const operationId = kind === 'reset-used' || kind === 'expiry'
      ? Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('') : undefined
    setPlanAction({ userId: plansUserId, plan, kind, operationId })
    setPlanInput(kind === 'monthly' && plan.period_quota ? String(plan.period_quota / GB)
      : kind === 'advance' ? String(plan.advance_override ?? -1) : kind === 'expiry' ? toLocalDatetimeInput(plan.expiry_at) : '')
    setPlanWriteError('')
  }

  const commitPlanAction = async () => {
    if (!planAction || planAction.userId !== plansUserId || !userPlans.some((pl) => pl.id === planAction.plan.id)) return
    const { userId, plan, kind } = planAction
    const base = `/api/admin/users/${userId}`
    if (kind === 'remove') {
      await runPlanWrite(() => apiDelete(`${base}/plans/${plan.id}`), '已撤销套餐')
      return
    }
    if (kind === 'reset-used' || kind === 'expiry') {
      if (!plan.manual_editable || !planAction.operationId) return
      const expiry = planInput ? Math.floor(new Date(planInput).getTime() / 1000) : 0
      if (kind === 'expiry' && planInput && (!Number.isSafeInteger(expiry) || expiry <= Date.now() / 1000)) {
        setPlanWriteError('请输入未来日期；留空代表长期。')
        return
      }
      await runPlanWrite(() => apiPost(`${base}/plans/${plan.id}/entitlement`, {
        expected_used: plan.used, expected_expiry: plan.expiry_at, operation_id: planAction.operationId,
        ...(kind === 'reset-used' ? { reset_used: true } : { expiry_at: expiry }),
      }), kind === 'reset-used' ? '已清零本份管理员额度的已用量' : '已更新本份到期时间')
      return
    }
    if (kind === 'quota' || kind === 'monthly') {
      const bytes = bytesFromGiB(planInput)
      if (!bytes || (kind === 'monthly' && bytes < 0)) {
        setPlanWriteError(kind === 'monthly' ? '请输入大于 0 的有效每月额度。' : '请输入非零的有效额度变动。')
        return
      }
      if (kind === 'quota') {
        await runPlanWrite(() => apiPost(`${base}/plans/${plan.id}/traffic`, { delta_bytes: bytes }), '已调整流量额度')
      } else if (plan.queue_key) {
        await runPlanWrite(() => apiPut(`${base}/plan-lines/monthly`, { queue_key: plan.queue_key, monthly_bytes: bytes }), '已设置每月额度')
      }
      return
    }
    if (!plan.queue_key) return
    if (kind === 'convert') {
      await runPlanWrite(() => apiPost(`${base}/plan-lines/convert`, { queue_key: plan.queue_key }), '已切换为按月重置')
    } else if (['-1', '0', '1'].includes(planInput)) {
      await runPlanWrite(() => apiPut(`${base}/plan-lines/advance`, { queue_key: plan.queue_key, mode: Number(planInput) }), '已保存预支设置')
    }
  }

  const handleRecharge = async () => {
    if (!activeUser || !validRecharge || rechargeLock.current) return
    rechargeLock.current = true
    setRechargeBusy(true)
    try {
      await apiPost(`/api/admin/users/${activeUser.id}/points`, {
        amount: Number(rechargeAmount),
        note: rechargeNote.trim() || '管理员调整',
      })
      toast.success('积分已调整')
      setDrawerMode(null)
      load()
    } catch (e: any) {
      toast.error(e?.message || '调整失败')
    } finally {
      rechargeLock.current = false
      setRechargeBusy(false)
    }
  }

  const handleToggleBan = async (u: AdminUser) => {
    const nextStatus = u.status === 'banned' ? 'active' : 'banned'
    try {
      await apiPut(`/api/admin/users/${u.id}`, { status: nextStatus })
      toast.success(nextStatus === 'banned' ? `已封禁 ${u.username}` : `已解封 ${u.username}`)
      load()
    } catch (e: any) {
      toast.error(e?.message || '操作失败')
    }
  }

  const handleDeleteUser = async () => {
    if (!deleteTarget || deleteTarget.role === 'admin') return
    try {
      await apiDelete(`/api/admin/users/${deleteTarget.id}`)
      toast.success(`已删除用户 ${deleteTarget.username}`)
      setDeleteTarget(null)
      setSelectedIds((prev) => prev.filter((id) => id !== deleteTarget.id))
      load()
    } catch (e: any) {
      toast.error(e?.message || '删除失败')
    }
  }

  const handleBatchDelete = async () => {
    if (batchDeleteLock.current || !batchDeleteTargets.length) return
    batchDeleteLock.current = true
    const targets = batchDeleteTargets
    setBatchDeleting(true)
    const failed: number[] = []
    for (const id of targets) {
      try {
        await apiDelete(`/api/admin/users/${id}`)
      } catch {
        failed.push(id)
      }
    }
    const deleted = targets.length - failed.length
    if (deleted > 0) toast.success(`已删除 ${deleted} 个用户`)
    if (failed.length) toast.error(`${failed.length} 个用户未删除，已保留勾选`)
    setSelectedIds(prev => prev.filter(id => !targets.includes(id) || failed.includes(id)))
    setBatchDeleteTargets([])
    batchDeleteLock.current = false
    setBatchDeleting(false)
    load()
  }

  const selectableFiltered = filtered.filter(u => u.role !== 'admin')
  const toggleSelect = (id: number) => {
    if (users.find(u => u.id === id)?.role === 'admin') return
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  if (loading && users.length === 0 && groups.length === 0) return <LoadingState text="加载用户管理…" />
  if (error && users.length === 0 && tab === 'users' && !groups.length) return <ErrorState message={error} onRetry={load} />

  return (
    <div className="stack">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">用户管理</h1>
          <p className="text-xs text-muted-foreground">
            统一管理账号、套餐与用户组。在线以近 5 分钟活动为准。
          </p>
        </div>
        {tab === 'users' && (
          <Button
            size="sm"
            onClick={() => {
              setActiveUser(null)
              setDrawerMode('create')
            }}
          >
            <Plus className="h-3.5 w-3.5" /> 新增用户
          </Button>
        )}
      </div>

      {tab === 'users' && <SubscriptionWatch clients={subscriptionClients} />}

      <Tabs value={tab} onValueChange={(v) => setTab(v as any)}>
        <TabsList>
          <TabsTrigger value="users">用户</TabsTrigger>
          <TabsTrigger value="groups">分组 ({groups.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="users">
          {/* 原型 .stats83 7 项可点击统计筛选条 */}
          <div className="stats83" aria-label="用户统计">
            {STAT_FILTERS.map((label) => {
              const count = serverCounts
                ? (serverCounts[STAT_FILTER_PARAM[label]] ?? 0)
                : groupScopedUsers.filter((u) => matchesStatFilter(u, label)).length
              const active = statFilter === label
              return (
                <Button
                  key={label}
                  variant={active ? 'secondary' : 'outline'}
                  aria-pressed={active}
                  onClick={() => setStatFilter(label)}
                  className="h-auto min-h-14 flex-col gap-0.5 py-2"
                >
                  <strong className="text-lg leading-none tabular-nums">{count}</strong>
                  <span className="text-xs font-normal">{label}</span>
                </Button>
              )
            })}
          </div>

          {/* 筛选行 + 视图切换 */}
          <div className="my-3 flex flex-wrap items-end gap-2">
            <label className="grid w-48 min-w-0 max-w-full gap-1 text-xs">
              搜索用户
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="账号、昵称、邮箱或套餐"
              />
            </label>

            <label className="grid w-36 min-w-0 max-w-full gap-1 text-xs">
              用户组
              <Select
                value={groupFilter}
                onChange={(e) => setGroupFilter(e.target.value)}
              >
                <option value="all">全部分组</option>
                <option value="none">未分组</option>
                {groups.map((g) => (
                  <option key={g.id} value={String(g.id)}>
                    {g.name}
                  </option>
                ))}
              </Select>
            </label>

            <label className="grid w-40 min-w-0 max-w-full gap-1 text-xs">
              排序
              <Select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
              >
                <option value="created">注册时间 · 新到旧</option>
                <option value="expiry">到期日 · 近到远</option>
                <option value="pull">最近拉取 · 新到旧</option>
                <option value="online">最近在线 · 新到旧</option>
                <option value="traffic">用量 · 高到低</option>
                <option value="points">积分 · 高到低</option>
              </Select>
            </label>

            <div className="qz88-view-field">
              <span>视图</span>
              <div className="qz88-view-switch" role="group" aria-label="视图切换">
                <Button
                  variant="ghost"
                  aria-pressed={viewMode === 'table'}
                  aria-label="表格视图"
                  title="表格视图"
                  onClick={() => selectViewMode('table')}
                >
                  <TableIcon className="h-4 w-4" />
                </Button>
                <Button
                  variant="ghost"
                  aria-pressed={viewMode === 'card'}
                  aria-label="卡片视图"
                  title="卡片视图"
                  onClick={() => selectViewMode('card')}
                >
                  <LayoutGrid className="h-4 w-4" />
                </Button>
              </div>
            </div>

            <Button className="h-9" variant={grouped ? 'secondary' : 'outline'} aria-label="按分组显示" aria-pressed={grouped} onClick={() => selectGrouping(!grouped)}>
              按分组显示
            </Button>
            <Button className="h-9" variant="outline" onClick={() => void load()}>
              <RefreshCw className="h-3.5 w-3.5" /> 刷新
            </Button>
          </div>

          {/* 批量选择条 */}
          <div className="mb-2 flex flex-wrap items-center gap-1.5">
            <Button
              size="sm"
              variant="outline"
              disabled={!selectableFiltered.length}
              onClick={() =>
                setSelectedIds((prev) => Array.from(new Set([...prev, ...selectableFiltered.map((u) => u.id)])))
              }
            >
              选择全部筛选结果
            </Button>
            {selectedIds.length > 0 && (
              <>
                <span className="px-2 text-xs text-muted-foreground">已选 {selectedIds.length} 人</span>
                <Button size="sm" variant="ghost" onClick={() => setSelectedIds([])}>
                  清除选择
                </Button>
                <Button size="sm" variant="destructive" onClick={() => setBatchDeleteTargets([...new Set(selectedIds.filter(id => users.some(u => u.id === id && u.role !== 'admin')))])}>
                  批量删除
                </Button>
              </>
            )}
          </div>

          {paged.length === 0 ? (
            <EmptyState title="暂无符合条件的用户" />
          ) : viewMode === 'table' ? (
            <div className="qz88-user-table" role="region" aria-label="用户列表" tabIndex={0}>
              <table className="users83">
                <thead>
                  <tr>
                    <th>选择</th>
                    <th>账号</th>
                    <th className="hide83">在线状态</th>
                    <th className="hide83">分组</th>
                    <th>有效套餐</th>
                    <th className="hide83">最终到期</th>
                    <th className="hide83">最近拉取</th>
                    <th>积分</th>
                    <th>状态</th>
                    <th>操作</th>
                  </tr>
                </thead>
                {groupSections.map(section => <Fragment key={section.key}>
                  {section.label && <tbody><tr><th role="rowheader" colSpan={10}>{groupControl(section)}</th></tr></tbody>}
                  <tbody id={groupBodyId(section.key)} aria-labelledby={section.label ? `${groupBodyId(section.key)}-heading` : undefined}>
                  {!collapsedGroupKeys.has(section.key) && section.users.map((u) => {
                    const exp = getFinalExpiry(u)
                    const active = hasActivePlan(u)
                    const soon = isExpiringSoon(u)
                    return (
                      <tr key={u.id}>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`选择 ${u.username}`}
                            checked={selectedIds.includes(u.id)}
                            disabled={u.role === 'admin'}
                            onChange={() => toggleSelect(u.id)}
                          />
                        </td>
                        <td>
                          <UserIdentity user={u} />
                          {u.email && <div className="break-all text-xs text-muted-foreground">{u.email}</div>}
                          <div className="mobile83">
                            {u.online ? '在线' : '离线'} · {getUserGroupLabel(u)}
                          </div>
                        </td>
                        <td className="hide83">
                          <span className="inline-flex items-center gap-1.5">
                            <span
                              className={cn(
                                'inline-block size-2 rounded-full',
                                u.online ? 'bg-[#168451]' : 'bg-muted-foreground/40',
                              )}
                            />
                            {u.online ? '在线' : '离线'}
                          </span>
                        </td>
                        <td className="hide83">{getUserGroupLabel(u)}</td>
                        <td>
                          <button
                            type="button"
                            className="qz881-user-plan-button rounded px-1.5 py-0.5 text-xs"
                            onClick={() => openPlans(u, false)}
                          >
                            {getPlanNames(u)}
                            {soon && <span className="qz88-user-expiry ml-1.5">临期</span>}
                          </button>
                        </td>
                        <td className="hide83 tabular-nums">
                          {active && exp ? (
                            fmtDate(exp)
                          ) : exp ? (
                            <span className="qz881-user-expired">已到期 {fmtDate(exp)}</span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="hide83 tabular-nums">
                          <SubscriptionActivity user={u} />
                        </td>
                        <td className="tabular-nums font-medium">{u.points ?? 0}</td>
                        <td>
                          <Badge variant={u.status === 'active' ? 'ok' : 'danger'}>
                            {u.status === 'active' ? '正常' : '已封禁'}
                          </Badge>
                        </td>
                        <td>
                          <div className="qz881-user-actions">
                            <Button variant="outline" size="sm" onClick={() => openPlans(u, false)}>
                              套餐
                            </Button>
                            <Button variant="outline" size="sm" onClick={() => openRecharge(u)}>
                              积分
                            </Button>
                            <Button variant="outline" size="sm" aria-label={`编辑用户 ${u.username}`} onClick={() => openEditUser(u)}>
                              编辑
                            </Button>
                            <Button variant="ghost" size="sm" onClick={() => openUserOrders(u)} aria-label={`查看用户订单 ${u.username}`}>订单</Button>
                            <Button variant="ghost" size="sm" onClick={() => openDetail(u)}>
                              详情
                            </Button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                  </tbody>
                </Fragment>)}
              </table>
            </div>
          ) : (
            <div className="space-y-4">
              {groupSections.map(section => <section key={section.key} aria-label={section.label || '全部用户'} className="space-y-2">
              {section.label && <h3>{groupControl(section)}</h3>}
              <div id={groupBodyId(section.key)} className={!collapsedGroupKeys.has(section.key) ? 'user-tiles82' : undefined}>
              {!collapsedGroupKeys.has(section.key) && section.users.map((u) => {
                const exp = getFinalExpiry(u)
                const active = hasActivePlan(u)
                const soon = isExpiringSoon(u)
                return (
                  <article key={u.id} className="panel qz88-user bg-card">
                    <div className="qz88-user-head">
                      <input
                        type="checkbox"
                        aria-label={`选择 ${u.username}`}
                        checked={selectedIds.includes(u.id)}
                            disabled={u.role === 'admin'}
                        onChange={() => toggleSelect(u.id)}
                      />
                      <span className="qz88-user-avatar inline-flex items-center justify-center rounded-full text-xs font-semibold">
                        {(Array.from(u.nickname || u.username)[0] || '?').toUpperCase()}
                      </span>
                      <div className="qz88-user-name">
                        <UserIdentity user={u} />
                        <small>
                          <i className={cn(u.online && 'is-online')} />
                          {u.online ? '在线' : '离线'}
                        </small>
                      </div>
                      <Badge variant={u.status === 'active' ? 'ok' : 'danger'}>
                        {u.status === 'active' ? '正常' : '已封禁'}
                      </Badge>
                    </div>

                    <button
                      type="button"
                      className="qz88-user-plan qz881-user-plan-button"
                      onClick={() => openPlans(u, false)}
                    >
                      <strong className="text-xs">{getPlanNames(u)}</strong>
                      {soon && <span className="qz88-user-expiry">7 天内到期</span>}
                    </button>

                    {u.email && <p className="break-all text-xs text-muted-foreground">{u.email}</p>}
                    <dl className="qz881-user-facts">
                      <div>
                        <dt>分组</dt>
                        <dd>{getUserGroupLabel(u)}</dd>
                      </div>
                      <div>
                        <dt>积分</dt>
                        <dd>{u.points ?? 0}</dd>
                      </div>
                      <div>
                        <dt>最终到期</dt>
                        <dd>
                          {active && exp ? (
                            fmtDate(exp)
                          ) : exp ? (
                            <span className="qz881-user-expired">已到期</span>
                          ) : (
                            '—'
                          )}
                        </dd>
                      </div>
                      <div>
                        <dt>最近拉取</dt>
                        <dd><SubscriptionActivity user={u} /></dd>
                      </div>
                      <div>
                        <dt>最后在线</dt>
                        <dd title={fmtDateTime(u.last_online_at)}>{timeAgo(u.last_online_at)}</dd>
                      </div>
                      {u.plan_summary && <div><dt>套餐份数</dt><dd>生效 {u.plan_summary.active} · 排队 {u.plan_summary.queued} · 已结束 {u.plan_summary.finished}</dd></div>}
                    </dl>

                    <div className="space-y-1 rounded-md bg-muted/35 p-2 text-xs">
                      <p className="text-muted-foreground">当前流量</p>
                      {u.traffic ? <TrafficUsageSummary used={u.traffic.used} limit={u.traffic.total} name={`${u.username} 当前用量`} remaining={u.traffic.remaining} />
                        : <p className="text-muted-foreground">无法读取可用流量</p>}
                      {!!u.traffic?.free_used && <p className="text-muted-foreground">另有免费分组用量 {fmtBytes(u.traffic.free_used)}</p>}
                    </div>
                    <div className="qz88-user-foot flex-wrap">
                      <Button variant="outline" size="sm" onClick={() => openPlans(u, false)}>
                        <Package className="h-3.5 w-3.5" /> 套餐管理
                      </Button>
                      <Button variant="outline" size="sm" aria-label={`调整积分 ${u.username}`} onClick={() => openRecharge(u)}>
                        <CreditCard className="h-3.5 w-3.5" /> 积分
                      </Button>
                      <Button variant="outline" size="sm" aria-label={`编辑用户 ${u.username}`} onClick={() => openEditUser(u)}>
                        <Pencil size={14} /> 编辑
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => openUserOrders(u)} aria-label={`查看用户订单 ${u.username}`}>订单</Button>
                      <Button variant="ghost" size="sm" onClick={() => openDetail(u)}>
                        详情
                      </Button>
                    </div>
                  </article>
                )
              })}
              </div>
              </section>)}
            </div>
          )}

          <Pagination
            page={currentPage}
            pageSize={pageSize}
            total={totalFiltered}
            onPageChange={setPage}
            onPageSizeChange={(size) => { setPageSize(size); setPage(1) }}
          />
        </TabsContent>

        <TabsContent value="groups" className="space-y-3">
          <div className="panel bg-card">
            <p className="mb-2 text-xs text-muted-foreground">用户组限制哪些用户可购买专属商品；节点分组另行决定套餐可用的节点。</p>
            <div className="flex flex-wrap items-end gap-2">
              <label className="grid w-48 gap-1 text-xs">
                新分组名称
                <Input
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  placeholder="例如：核心团队"
                />
              </label>
              <label className="grid min-w-[180px] flex-1 gap-1 text-xs">
                说明
                <Input
                  value={groupDesc}
                  onChange={(e) => setGroupDesc(e.target.value)}
                  placeholder="可购买专属商品的用户分组"
                />
              </label>
              <label className="grid w-24 gap-1 text-xs">排序<Input type="number" step="1" value={newGroupSort} onChange={e=>setNewGroupSort(e.target.value)} /></label>
              <Button
                className="h-9"
                disabled={groupBusy || !groupName.trim() || !newGroupSort.trim() || !Number.isSafeInteger(Number(newGroupSort))}
                onClick={async () => {
                  if (!groupName.trim()) return
                  await runGroupWrite(async () => {
                    const created = await apiPost<UserGroup>('/api/admin/user-groups', {
                      name: groupName.trim(),
                      description: groupDesc.trim(),
                      sort_order: Number(newGroupSort),
                    })
                    if (!created?.id) throw new Error('创建后未收到有效分组，请刷新核对。')
                    setGroups((old) => [...old, { ...created, members: 0 }])
                    toast.success('用户分组已创建')
                    setGroupName('')
                    setGroupDesc('')
                    setNewGroupSort('0')
                  })
                }}
              >
                <Plus className="h-4 w-4" /> 新建分组
              </Button>
            </div>
          </div>

          {groupReadError && <ErrorState message={groupReadError} onRetry={load} />}
          {!groupReadError && groups.length === 0 ? (
            <EmptyState title="暂无用户分组" />
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
              {[...groups].sort((a,b)=>(a.sort_order ?? 0)-(b.sort_order ?? 0) || a.id-b.id).map((g) => (
                <div key={g.id} className="panel flex min-w-0 flex-col justify-between gap-3 bg-card text-xs">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-sm font-semibold">
                      <Users className="h-4 w-4 shrink-0 text-muted-foreground" />
                      <span className="break-words">{g.name}</span>
                      <Badge variant="outline">{g.members ?? g.member_count ?? 0} 位成员</Badge>
                    </div>
                    {g.description && <p className="mt-1 break-words text-muted-foreground">{g.description}</p>}
                    <p className="mt-1 break-words">专属商品：{packages.filter(p => Array.isArray(p.user_group_ids) && p.user_group_ids.includes(g.id)).map(p => p.name).join('、') || '—'}</p>
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-1.5">
                    <Button variant="outline" size="sm" aria-label={`查看及管理组员 ${g.name}`} onClick={() => openGroup('members', g)}>组员管理</Button>
                    <Button variant="ghost" size="icon" className="size-8" title="编辑分组" aria-label={`编辑分组 ${g.name}`} onClick={() => openGroup('edit', g)}><Pencil size={14} /></Button>
                    <Button variant="ghost" size="icon" className="size-8" title="删除分组" aria-label={`删除分组 ${g.name}`} onClick={() => { setGroupError(''); setGroupDelete(g) }}><Trash2 size={14} className="text-[var(--status-danger)]" /></Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>

      <Sheet open={!!groupSheet} onOpenChange={(open) => { if (!open) closeGroup() }}>
        <SheetContent size="md">
          <SheetHeader backLabel={memberAdding ? '返回组员管理' : undefined} onBack={memberAdding ? stopAddingMembers : undefined}>
            <SheetTitle>{groupSheet?.mode === 'edit' ? '编辑分组' : memberAdding ? '添加组员' : '组员管理'} · {groupSheet?.group.name}</SheetTitle>
            <SheetDescription>{groupSheet?.mode === 'edit' ? '更新分组资料和专属商品，不改变组员或其他分组。' : '成员关系只影响这个组的专属商品购买资格。'}</SheetDescription>
          </SheetHeader>
          {groupSheet?.mode === 'edit' ? <>
            <SheetBody className="space-y-3">
              <div className="grid gap-2"><Label className="leading-normal" htmlFor="edit-group-name">分组名称</Label><Input id="edit-group-name" value={groupForm.name} maxLength={64} disabled={groupBusy} onChange={(e) => setGroupForm((g) => ({ ...g, name: e.target.value }))} /></div>
              <div className="grid gap-2"><Label className="leading-normal" htmlFor="edit-group-description">分组说明</Label><Input id="edit-group-description" value={groupForm.description} disabled={groupBusy} onChange={(e) => setGroupForm((g) => ({ ...g, description: e.target.value }))} /></div>
              <div className="grid gap-2"><Label className="leading-normal" htmlFor="edit-group-sort">排序</Label><Input id="edit-group-sort" type="number" step="1" value={Number.isSafeInteger(groupForm.sort_order) ? groupForm.sort_order : ''} disabled={groupBusy} onChange={e => setGroupForm(g => ({ ...g, sort_order: e.target.value ? Number(e.target.value) : NaN }))} /></div>
              <section aria-label="专属商品" className="grid gap-3 border-t border-border pt-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">专属商品</h3>
                  {groupProducts && <Badge variant="outline">已选 {groupProductIds.length} 项</Badge>}
                </div>
                {groupProductError ? <ErrorState message={groupProductError} onRetry={() => setGroupProductRetry(i => i+1)} /> :
                  !groupProducts ? <LoadingState text="读取商品…" /> :
                  <div className="grid gap-2">
                    <div className="grid gap-2"><Label className="leading-normal" htmlFor="edit-group-product-search">搜索商品</Label>
                      <Input id="edit-group-product-search" value={groupProductQuery} onChange={e => setGroupProductQuery(e.target.value)} placeholder="搜索商品名称" disabled={groupBusy} />
                    </div>
                    <div className="max-h-64 min-w-0 overflow-y-auto rounded-lg border border-border">
                      {groupProducts.filter(p => p.name.toLowerCase().includes(groupProductQuery.trim().toLowerCase())).map(p => {
                        const selected = groupProductIds.includes(p.id)
                        const others = (p.user_group_ids ?? []).filter(g => g !== groupEditId)
                        return <div key={p.id} className="flex min-w-0 items-start gap-2 border-b border-border p-2.5 last:border-0">
                          <Checkbox id={`edit-group-product-${p.id}`} checked={selected} disabled={groupBusy} onCheckedChange={value => {
                            setGroupProductIds(old => value === true ? [...new Set([...old, p.id])] : old.filter(id => id !== p.id))
                            setGroupAccessConfirm(false)
                          }} />
                          <Label htmlFor={`edit-group-product-${p.id}`} className="min-w-0 flex-1 cursor-pointer leading-normal">
                            <span className="block break-words font-medium">{p.name}</span>
                            <span className="mt-1 block text-muted-foreground">{p.enabled === false ? '已下架 · ' : ''}{others.length ? `其他 ${others.length} 个用户组也可购` : initialProductIds.includes(p.id) ? '仅当前分组可购' : '公开商品'}</span>
                          </Label>
                        </div>
                      })}
                      {!groupProducts.some(p => p.name.toLowerCase().includes(groupProductQuery.trim().toLowerCase())) && <p className="p-3 text-xs text-muted-foreground">暂无匹配商品</p>}
                    </div>
                    {accessChangeProducts.length > 0 && <div className="grid gap-2 rounded-md border border-border p-3 text-xs">
                      <p className="font-semibold">购买范围将发生变化</p>
                      <ul className="grid gap-1">{accessChangeProducts.map(p => <li key={p.id}>{p.name}：{groupProductIds.includes(p.id) ? '从公开商品变为本组专属' : '移除最后一个限制后将向所有用户开放'}</li>)}</ul>
                      <div className="flex items-start gap-2"><Checkbox id="confirm-group-product-access" checked={groupAccessConfirm} disabled={groupBusy} onCheckedChange={v => setGroupAccessConfirm(v === true)} /><Label htmlFor="confirm-group-product-access" className="leading-normal">我确认以上商品的购买权限变化</Label></div>
                    </div>}
                  </div>}
              </section>
              {groupError && <p role="alert">{groupError}</p>}
            </SheetBody>
            <SheetFooter><Button size="sm" variant="outline" disabled={groupBusy} onClick={closeGroup}>返回分组列表</Button><Button size="sm" disabled={groupBusy || !groupForm.name.trim() || !Number.isSafeInteger(groupForm.sort_order) || (accessChangeProducts.length > 0 && !groupAccessConfirm)} onClick={submitGroupEdit}>保存分组</Button></SheetFooter>
          </> : groupSheet?.mode === 'members' && <>
            <SheetBody className="space-y-3">
              {groupError && <p role="alert">{groupError}</p>}
              {!membersBefore ? (groupError ? <Button variant="outline" size="sm" disabled={groupBusy} onClick={() => setMemberRefresh((i) => i + 1)}>重新读取组员</Button> : <LoadingState text="读取组员…" />) : memberConfirm ? (
                <section aria-label="确认成员调整" className="grid gap-2 rounded-lg border border-border p-3">
                  <strong>确认更新「{groupSheet.group.name}」的成员？</strong>
                  <p>将添加 {memberAddCount} 人、移除 {memberRemoveCount} 人。保存后共 {membersDraft.length} 位成员。</p>
                  {memberRemoveCount > 0 && <p className="text-sm text-muted-foreground">移除的用户可能失去购买此组专属商品的资格；不会删除用户账号。</p>}
                </section>
              ) : memberAdding ? (
                <section aria-label="候选用户" className="space-y-3">
                  <div>
                    <h3 className="text-sm font-semibold">尚未加入本组的用户</h3>
                    <p className="text-xs text-muted-foreground">可搜索、逐个或批量选择。加入只暂存到本次改动，确认保存后才生效。</p>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="group-member-search">搜索要加入的用户</Label>
                    <Input id="group-member-search" value={memberSearch} placeholder="输入用户名、邮箱或备注" disabled={groupBusy} onChange={(e) => { setMemberSearch(e.target.value); adjustCandidateFilters() }} />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="group-member-package">按生效套餐筛选</Label>
                    <Select id="group-member-package" value={memberPackageId} disabled={groupBusy} onChange={(e) => { setMemberPackageId(e.target.value); adjustCandidateFilters() }}>
                      <option value="">不限套餐</option>
                      {packages.map((p) => <option key={p.id} value={String(p.id)}>{p.name}（#{p.id}）</option>)}
                    </Select>
                    <p className="text-xs text-muted-foreground">不含已到期、排队中或额度用尽的非周期套餐；周期套餐本期用完但仍在有效期内的用户仍会匹配。</p>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p role="status" className="text-xs text-muted-foreground">当前页已勾选 {memberSelection.length} 人{memberAddCount > 0 && ` · 已暂存添加 ${memberAddCount} 人`}</p>
                    {candidateMembers.length > 0 && <Button type="button" variant="ghost" size="sm" onClick={() => setMemberSelection(allVisibleMembersSelected ? [] : candidateMembers)}>{allVisibleMembersSelected ? '取消勾选当前页' : '全选当前页'}</Button>}
                  </div>
                  <ul className="grid gap-1">
                    {!memberCandidateResult ? <li role="status">正在读取候选用户…</li> : memberCandidateResult.error ? <li><p role="alert">{memberCandidateResult.error}</p><Button size="sm" variant="outline" onClick={() => setMemberCandidateRetry((i) => i + 1)}>重试搜索</Button></li> : candidateMembers.length ? candidateMembers.map((m) => (
                      <li className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/40 px-2 py-1.5 text-sm" key={m.id}>
                        <label className="flex min-w-0 flex-1 items-center gap-2">
                          <Checkbox aria-label={`选择候选 ${m.username}`} checked={selectedMemberIds.has(m.id)} disabled={groupBusy}
                            onCheckedChange={(checked) => setMemberSelection((old) => checked ? [...old.filter((u) => u.id !== m.id), m] : old.filter((u) => u.id !== m.id))} />
                          <span className="min-w-0 break-words">{m.username}{m.email && <small className="block text-muted-foreground">{m.email}</small>}</span>
                        </label>
                        <Button size="sm" variant="outline" disabled={groupBusy} onClick={() => stageMembers([m])} aria-label={`添加组员 ${m.username}`}>加入</Button>
                      </li>
                    )) : <li className="text-sm text-muted-foreground">没有可加入的匹配用户。</li>}
                  </ul>
                  {memberCandidateResult?.data && memberCandidateResult.data.total > memberCandidateResult.data.page_size && <Pagination
                    page={memberCandidatePage} pageSize={memberCandidateResult.data.page_size} total={memberCandidateResult.data.total}
                    onPageChange={(page) => { setMemberSelection([]); setMemberCandidatePage(page) }} />}
                </section>
              ) : <>
                <section aria-label="当前组员" className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold">当前组员 · {membersBefore.length} 人</h3>
                    <Button size="sm" variant="outline" disabled={groupBusy || Boolean(groupError)} onClick={() => setMemberAdding(true)}><Plus size={14} /> 添加组员</Button>
                  </div>
                  {membersBefore.length ? <ul className="grid gap-1">{membersBefore.map((m) => {
                    const removing = !confirmedMemberIds.has(m.id)
                    return <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/40 px-2 py-1.5 text-sm">
                      <span className="min-w-0 break-words">{m.username}{m.email && <small className="block text-muted-foreground">{m.email}</small>}</span>
                      <div className="flex items-center gap-2">
                        {removing && <Badge variant="warn">待移除</Badge>}
                        <Button size="sm" variant="ghost" disabled={groupBusy}
                          onClick={() => removing ? stageMembers([m]) : setMembersDraft((old) => old.filter((u) => u.id !== m.id))}
                          aria-label={removing ? `撤销移除 ${m.username}` : `移除组员 ${m.username}`}>{removing ? '撤销' : '移除'}</Button>
                      </div>
                    </li>
                  })}</ul> : <p className="rounded-md border border-dashed border-border p-3 text-sm text-muted-foreground">当前没有组员。点「添加组员」查找并选择用户。</p>}
                </section>
                {memberAddCount > 0 && <section aria-label="待添加组员" className="space-y-1">
                  <h3 className="text-sm font-semibold">待添加 · {memberAddCount} 人（尚未保存）</h3>
                  <ul className="grid gap-1">{pendingMemberAdds.map((m) => <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/40 px-2 py-1.5 text-sm">
                    <span className="min-w-0 break-words">{m.username}</span>
                    <Button size="sm" variant="ghost" disabled={groupBusy} onClick={() => setMembersDraft((old) => old.filter((u) => u.id !== m.id))} aria-label={`取消添加 ${m.username}`}>取消添加</Button>
                  </li>)}</ul>
                </section>}
                {groupError && <Button variant="ghost" size="sm" disabled={groupBusy} onClick={() => setMemberRefresh((i) => i + 1)}>重新读取组员并放弃修改</Button>}
              </>}
            </SheetBody>
            <SheetFooter>
              {memberAdding ? <>
                <Button size="sm" variant="outline" disabled={groupBusy} onClick={stopAddingMembers}>完成选择，返回组员管理</Button>
                {memberSelection.length > 0 && <Button size="sm" disabled={groupBusy} onClick={() => stageMembers(memberSelection)}>加入所选（{memberSelection.length} 人）</Button>}
              </> : <>
              <Button size="sm" variant="outline" disabled={groupBusy} onClick={() => memberConfirm ? setMemberConfirm(false) : closeGroup()}>{memberConfirm ? '返回成员编辑' : '返回分组列表'}</Button>
              {membersBefore && (memberAddCount > 0 || memberRemoveCount > 0) && <Button size="sm" disabled={groupBusy || Boolean(groupError && !memberConfirm)} onClick={() => memberConfirm ? submitGroupMembers() : setMemberConfirm(true)}>{memberConfirm ? '确认保存成员' : '核对成员改动'}</Button>}
              </>}
            </SheetFooter>
          </>}
        </SheetContent>
      </Sheet>
      <ConfirmDialog open={!!groupDelete} title={`删除分组「${groupDelete?.name || ''}」？`} description="此操作不删除用户。若此组是某套餐的唯一购买限制，需先为套餐改绑其他分组。" destructive loading={groupBusy} onOpenChange={(open) => { if (!open && !groupWriteLock.current) setGroupDelete(null) }} onConfirm={deleteGroup} />
      {/* 单一抽屉：详情 / 套餐管理 / 新建 / 积分调整 */}
      <Sheet open={drawerMode !== null} onOpenChange={(o) => { if (!o && !planWriteLock.current && !editLock.current && !createLock.current && !rechargeLock.current) { resetPlanAction(); setDrawerMode(null) } }}>
        <SheetContent size="md">
          {drawerMode === 'edit' && activeUser && editDraft && (
            <>
              <SheetHeader>
                <SheetTitle>编辑用户：{activeUser.username}</SheetTitle>
                <SheetDescription>用户名和角色不可在此修改。仅保存本次改动。</SheetDescription>
              </SheetHeader>
              <SheetBody className="space-y-4 text-sm">
                {editError && <p role="alert" className="text-destructive">{editError}</p>}
                {editPending ? (
                  <section className="space-y-2 rounded-md border border-border p-3" aria-label="确认用户改动">
                    <strong>确认修改 {activeUser.username}？</strong>
                    <ul className="list-disc space-y-1 pl-5">{editPending.effects.map(effect => <li key={effect}>{effect}</li>)}</ul>
                  </section>
                ) : (
                  <fieldset className="space-y-4" disabled={editBusy}>
                    <div className="space-y-1"><Label htmlFor="edit-user-nickname">昵称</Label><Input id="edit-user-nickname" autoComplete="off" value={editDraft.nickname} onChange={e => updateEdit({ nickname: e.target.value })} /><p className="text-xs text-muted-foreground">仅作显示，留空使用用户名。不影响登录。</p></div>
                    <div className="space-y-1"><Label htmlFor="edit-user-email">邮箱</Label><Input id="edit-user-email" type="email" value={editDraft.email} onChange={e => updateEdit({ email: e.target.value })} /><p className="text-xs text-muted-foreground">留空解除绑定，修改前会提示确认。</p></div>
                    <fieldset className="min-w-0 space-y-2 rounded-md border border-border p-3" aria-label="联系方式">
                      <legend className="px-1 font-medium">联系方式</legend>
                      <p className="text-xs text-muted-foreground">仅本人和管理员可见，留空可清除；填写 Telegram 不会绑定通知账户。</p>
                      {activeProfile?.saved && contactDraft ? <div className="grid gap-2 sm:grid-cols-3">
                        {contacts.map(({key, label, placeholder}) => <div className="min-w-0 space-y-1" key={key}>
                          <Label htmlFor={`edit-user-${key}`}>{label}</Label>
                          <Input id={`edit-user-${key}`} autoComplete="off" placeholder={placeholder} value={contactDraft[key]}
                            onChange={e => setContactDraft({ ...contactDraft, [key]: e.target.value })} />
                        </div>)}
                      </div> : activeProfile?.error ? <div className="flex flex-wrap items-center gap-2"><p role="status">{activeProfile.error}</p><Button variant="outline" size="sm" onClick={() => setProfileReload(n => n + 1)}>重试读取联系方式</Button></div>
                        : <p role="status" className="text-xs text-muted-foreground">正在读取联系方式…</p>}
                      {activeProfile?.saved && <dl className="grid gap-x-2 gap-y-1 text-xs sm:grid-cols-[auto_1fr]">
                        <dt className="text-muted-foreground">QQ Bot</dt><dd>当前版本不支持</dd>
                        <dt className="text-muted-foreground">Telegram Bot</dt><dd>{botBindingLabel(activeProfile.saved.telegram_bot_bound)}</dd>
                      </dl>}
                    </fieldset>
                    <div className="space-y-1"><Label htmlFor="edit-user-remark">备注</Label><Textarea id="edit-user-remark" maxLength={200} rows={3} value={editDraft.remark} onChange={e => updateEdit({ remark: e.target.value })} /></div>
                    <div className="space-y-1"><Label htmlFor="edit-user-status">账号状态</Label><Select id="edit-user-status" value={editDraft.status} onChange={e => updateEdit({ status: e.target.value })}><option value="active">正常</option><option value="banned">已封禁</option></Select></div>
                    <fieldset className="space-y-2 rounded-md border border-border p-3" disabled={!!groupReadError} aria-label="所属用户组">
                      <legend className="px-1 font-medium">所属用户组</legend>
                      {groupReadError && <p role="status">用户组暂不可编辑：{groupReadError}</p>}
                      {!groupReadError && !groups.length && <p className="text-xs text-muted-foreground">暂无可分配分组。</p>}
                      <div className="grid max-h-40 gap-2 overflow-y-auto">{groups.map(g => <label key={g.id} className="flex items-center gap-2"><input type="checkbox" checked={editDraft.groupIds.includes(g.id)} onChange={e => updateEdit({ groupIds: e.target.checked ? [...editDraft.groupIds, g.id] : editDraft.groupIds.filter(id => id !== g.id) })} />{g.name}</label>)}</div>
                    </fieldset>
                    <fieldset className="space-y-2 rounded-md border border-border p-3" aria-label="独立手动额度">
                      <legend className="px-1 font-medium">独立手动额度</legend>
                      {editManual?.error && <div className="space-y-2"><p role="status">未能读取原额度，不会修改：{editManual.error}</p><Button type="button" size="sm" variant="outline" onClick={() => setEditManualRefresh(n => n + 1)}>重新读取额度</Button></div>}
                      {editManual?.baseline ? <>
                        <label className="flex items-center gap-2"><input type="checkbox" checked={editDraft.manualEnabled} onChange={e => updateEdit({ manualEnabled: e.target.checked })} />启用手动额度</label>
                        {editDraft.manualEnabled && <div className="grid gap-2 sm:grid-cols-2">
                          <div className="grid gap-2"><Label className="leading-normal" htmlFor="edit-user-manual-traffic">额度（GiB）</Label><Input id="edit-user-manual-traffic" type="number" step="any" min="0" value={editDraft.manualTraffic} onChange={e => updateEdit({ manualTraffic: e.target.value })} /></div>
                          <div className="grid gap-2"><Label className="leading-normal" htmlFor="edit-user-manual-expiry">到期（留空永久）</Label><Input id="edit-user-manual-expiry" type="datetime-local" step="1" value={editDraft.manualExpiry} onChange={e => updateEdit({ manualExpiry: e.target.value })} /></div>
                        </div>}
                      </> : !editManual?.error && <p role="status">读取现有额度…</p>}
                    </fieldset>
                    <div className="space-y-1"><Label htmlFor="edit-user-password">新密码（留空不重置）</Label><Input id="edit-user-password" type="password" autoComplete="new-password" value={editDraft.password} onChange={e => updateEdit({ password: e.target.value })} /></div>
                    <label className="flex items-center gap-2"><input type="checkbox" checked={editDraft.resetTraffic} onChange={e => updateEdit({ resetTraffic: e.target.checked })} />清零所有已用流量</label>
                  </fieldset>
                )}
              </SheetBody>
              <SheetFooter>
                <Button size="sm" variant="outline" disabled={editBusy} onClick={() => { if (editPending) { setEditPending(null); setEditError('') } else setDrawerMode(null) }}>{editPending ? '返回编辑' : '取消'}</Button>
                <Button size="sm" disabled={editBusy} onClick={saveEditUser}>{editBusy ? '保存中…' : editPending ? '确认保存' : '保存用户'}</Button>
              </SheetFooter>
            </>
          )}

          {drawerMode === 'detail' && activeUser && (
            <>
              <SheetHeader>
                <SheetTitle>用户详情：{activeUser.username}</SheetTitle>
                <SheetDescription>{activeUser.email || '未绑定邮箱'}</SheetDescription>
              </SheetHeader>
              <SheetBody className="space-y-4 text-xs">
                <dl className="detail83">
                  <dt>昵称</dt>
                  <dd className="break-all">{activeUser.nickname || '未设置（显示用户名）'}</dd>
                  <dt>角色</dt>
                  <dd>{activeUser.role}</dd>
                  <dt>状态</dt>
                  <dd>{activeUser.status === 'active' ? '正常' : '已封禁'}</dd>
                  <dt>在线状态</dt>
                  <dd>{activeUser.online ? '在线' : '离线'}</dd>
                  {activeProfile?.saved && contacts.map(({key,label}) => <div key={key} className="contents"><dt>{label}</dt><dd className="break-all">{activeProfile.saved?.[key] || '未填写'}</dd></div>)}
                  {activeProfile?.saved && <>
                    <dt>QQ Bot</dt><dd>当前版本不支持</dd>
                    <dt>Telegram Bot</dt><dd>{botBindingLabel(activeProfile.saved.telegram_bot_bound)}</dd>
                  </>}
                  <dt>最后在线</dt>
                  <dd>{activeUser.last_online_at ? fmtDateTime(activeUser.last_online_at) : '—'}</dd>
                  <dt>最近拉取</dt>
                  <dd><SubscriptionActivity user={activeUser} />
                    {!!activeUser.sub_last_fetched_at && <span className="text-muted-foreground">{fmtDateTime(activeUser.sub_last_fetched_at)}</span>}
                  </dd>
                  <dt>分组</dt>
                  <dd>{getUserGroupLabel(activeUser)}</dd>
                  <dt>有效套餐</dt>
                  <dd>{getPlanNames(activeUser)}</dd>
                  <dt>可用积分</dt>
                  <dd className="font-semibold tabular-nums">{activeUser.points ?? 0}</dd>
                  <dt>注册时间</dt>
                  <dd>{activeUser.created_at ? fmtDateTime(activeUser.created_at) : '—'}</dd>
                  {activeUser.remark && (
                    <>
                      <dt>备注</dt>
                      <dd>{activeUser.remark}</dd>
                    </>
                  )}
                </dl>

                <UserTrafficPanel key={activeUser.id} userId={activeUser.id} />

                <div className="flex flex-wrap gap-2 border-t border-border pt-3">
                  <Button size="sm" variant="outline" onClick={() => openUserOrders(activeUser, true)}>用户订单</Button>
                  <Button size="sm" variant="outline" onClick={() => setResetCredentials(activeUser)}>重置节点凭据</Button>
                  <Button size="sm" variant="outline" onClick={() => openEditUser(activeUser)}><Pencil size={14} /> 编辑用户</Button>
                  <Button size="sm" onClick={() => openPlans(activeUser, true)}>
                    <Package className="h-3.5 w-3.5" /> 套餐管理
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => openRecharge(activeUser)}>
                    <CreditCard className="h-3.5 w-3.5" /> 调整积分
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => handleToggleBan(activeUser)}>
                    {activeUser.status === 'banned' ? '解除封禁' : '封禁账号'}
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={activeUser.role === 'admin'}
                    onClick={() => {
                      setDrawerMode(null)
                      setDeleteTarget(activeUser)
                    }}
                  >
                    删除用户
                  </Button>
                </div>
              </SheetBody>
            </>
          )}

          {drawerMode === 'orders' && activeUser && <>
            <SheetHeader backLabel={ordersFromDetail ? '返回用户详情' : undefined} onBack={ordersFromDetail ? () => setDrawerMode('detail') : undefined}>
              <SheetTitle>用户订单：{activeUser.username}</SheetTitle>
              <SheetDescription>仅显示此用户的订单，退款前须重新核对测算结果。</SheetDescription>
            </SheetHeader>
            <SheetBody>
              <AdminUserOrderHistory key={activeUser.id} userId={activeUser.id} onRefunded={() => void load()} />
            </SheetBody>
          </>}

          {drawerMode === 'plans' && activeUser && (
            <>
              <SheetHeader
                backLabel={plansFromDetail ? `返回用户详情（${activeUser.username}）` : undefined}
                onBack={plansFromDetail && !planWriteBusy ? () => { resetPlanAction(); setDrawerMode('detail') } : undefined}
              >
                <SheetTitle>套餐管理：{activeUser.username}</SheetTitle>
                <SheetDescription>查看和管理该用户的套餐权益；撤销套餐不等于退款。</SheetDescription>
              </SheetHeader>
              <SheetBody className="space-y-4">
                {plansLoaded && (() => {
                  const traffic = (users.find(u => u.id === activeUser.id) ?? activeUser).traffic
                  return <div role="group" aria-label="套餐概览" className="grid gap-2 text-xs sm:grid-cols-3">
                    <div className="space-y-1 rounded-md border border-border p-2">
                      <h3 className="font-semibold">当前可用流量</h3>
                      {traffic ? <TrafficUsageSummary used={traffic.used} limit={traffic.total} name="该用户当前用量" remaining={traffic.remaining} /> : <p>无法读取可用流量</p>}
                    </div>
                    <div className="space-y-1 rounded-md border border-border p-2">
                      <h3 className="font-semibold">套餐份数</h3>
                      <p>生效 {planSummary.counts[0]} · 排队 {planSummary.counts[1]} · 已结束 {planSummary.counts[2]}</p>
                      <p className="text-muted-foreground">不含共享流量包</p>
                    </div>
                    <div className="space-y-1 rounded-md border border-border p-2">
                      <h3 className="font-semibold">累计用量</h3>
                      <p>{fmtBytes(planSummary.used)}</p>
                      <p className="text-muted-foreground">含已结束套餐与共享流量包{traffic?.free_used ? `；另有免费分组 ${fmtBytes(traffic.free_used)}` : ''}</p>
                    </div>
                  </div>
                })()}
                <fieldset disabled={planWriteBusy || !plansLoaded} className="@container min-w-0 space-y-3 rounded-md border border-border bg-muted/40 p-3">
                  <legend className="px-1 text-xs font-semibold">发放 / 赠送套餐</legend>
                  <p className="text-xs text-muted-foreground">发放会新增一份额度。为现有套餐升级，请在下方对应套餐中选择「变更套餐」。</p>
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="min-w-0 basis-full space-y-1 @min-[23rem]:grow @min-[23rem]:basis-40">
                      <Label htmlFor="grant-plan-product" className="text-xs">商品套餐</Label>
                      <Select id="grant-plan-product" aria-label="发放的商品套餐" className="truncate" value={assignPkgId} onChange={(e) => {
                        const id = e.target.value
                        const item = packages.find((p) => String(p.id) === id)
                        resetPlanAction()
                        setAssignPkgId(id)
                        setAssignDays(String(item?.duration_days || 30))
                      }}>
                        <option value="">选择商品套餐…</option>
                        {packages.map((p) => (
                          <option key={p.id} value={p.id}>{p.name} ({p.type === 'traffic' ? '流量包' : '订阅'})</option>
                        ))}
                      </Select>
                    </div>
                    {selectedGrantProduct?.type !== 'traffic' && (
                      <div className="w-24 space-y-1">
                        <Label htmlFor="grant-plan-days" className="text-xs">有效期（天）</Label>
                        <Input id="grant-plan-days" type="number" aria-label="发放天数" min={1} max={3650} step={1}
                          value={assignDays} onChange={(e) => setAssignDays(e.target.value)} placeholder="天数" />
                      </div>
                    )}
                    <Button className="shrink-0" disabled={planWriteBusy || !plansLoaded || !selectedGrantProduct || !!planAction} onClick={handleAssignPlan}>
                      {planWriteBusy ? '处理中…' : '确认发放'}
                    </Button>
                  </div>
                  {selectedGrantProduct && selectedGrantProduct.type !== 'traffic' && <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="text-muted-foreground">快捷天数：</span>{[...new Set<number>((selectedGrantProduct.options || []).map((option: {days:number}) => option.days).filter((days:number) => Number.isSafeInteger(days) && days > 0))].map(days => <Button type="button" size="sm" variant={String(days) === assignDays ? 'secondary' : 'outline'} key={days} onClick={() => setAssignDays(String(days))}>{days} 天</Button>)}
                  </div>}
                  {selectedGrantProduct?.type === 'traffic' && <p className="text-xs text-muted-foreground">流量包补入共享池，不单独设置天数。</p>}
                </fieldset>

                <div className="space-y-2" aria-busy={!plansLoaded && !userPlansError}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold">已有套餐{plansLoaded ? `（${userPlans.length}）` : ''}</div>
                    {plansLoaded && userPlans.length > 0 && <div role="group" aria-label="套餐筛选和分组" className="flex flex-wrap items-center gap-2">
                      <FilterChoices label="已有套餐状态" value={planFilter} disabled={planWriteBusy}
                        options={[[ 'all', '全部套餐' ], [ 'active', '生效中' ], [ 'queued', '排队中' ], [ 'finished', '已结束' ]]}
                        onChange={value => { resetPlanAction(); setPlanFilter(value); setCollapsedPlanSections(new Set()) }} />
                      <Button variant={aggregatePlans ? 'secondary' : 'outline'} aria-pressed={aggregatePlans} disabled={planWriteBusy} onClick={() => {setAggregatePlans(v => !v); setCollapsedPlanSections(new Set())}}>聚合同套餐</Button>
                    </div>}
                  </div>
                  {userPlansError ? <ErrorState message={userPlansError} onRetry={() => setPlansRefresh((n) => n + 1)} />
                  : !plansLoaded ? <LoadingState text="正在读取该用户套餐…" />
                  : visiblePlans.length === 0 ? <EmptyState title={userPlans.length ? planFilter === 'active' ? '没有生效中的套餐' : '没有符合筛选的套餐' : '该用户暂无套餐记录'}
                      description={userPlans.length > 0 && planFilter === 'active' ? '可切换到「全部套餐」或「已结束」查看历史。' : undefined} />
                  : planSections.map(section => {
                    const collapsed = collapsedPlanSections.has(section.key)
                    const metered = section.rows.filter(plan => ['active','exhausted'].includes(plan.status) && plan.kind !== 'free' && plan.traffic_limit > 0)
                    const limit = metered.reduce((sum,plan) => sum + plan.traffic_limit, 0)
                    const used = metered.reduce((sum,plan) => sum + plan.used, 0)
                    const cumulative = section.rows.reduce((sum,plan) => sum + Math.max(0,plan.life_used ?? plan.used), 0)
                    return <section key={section.key} className="space-y-2" aria-label={section.name || '套餐明细'}>
                      {section.name && <div className="space-y-2 rounded-md border border-border p-2 text-xs">
                        <h3><Button type="button" variant="ghost" className="h-auto min-h-8 w-full justify-start text-left whitespace-normal"
                          disabled={planWriteBusy || !!planAction} aria-expanded={!collapsed} onClick={() => setCollapsedPlanSections(previous => {
                            const next = new Set(previous)
                            if (next.has(section.key)) next.delete(section.key)
                            else next.add(section.key)
                            return next
                          })}>{collapsed ? <ChevronRight className="size-4" /> : <ChevronDown className="size-4" />}{section.name} · {section.rows.length} 份</Button></h3>
                        {limit > 0 && <TrafficUsageSummary used={used} limit={limit} name={`${section.name} 分组用量`} />}
                        <p className="text-muted-foreground">组内累计用量 {fmtBytes(cumulative)}</p>
                      </div>}
                      {!collapsed && section.rows.map((pl) => (
                    <div key={pl.id} className="space-y-2 rounded-md border border-border p-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                          <strong className="break-words">{pl.name}</strong>
                          {pl.kind === 'plan' && <OrderSourceTag source={pl.order_source} operatorId={pl.source_operator_id} />}
                        </div>
                        <Badge variant={pl.status === 'active' ? 'ok' : 'default'}>{planStatusLabel[pl.status] || pl.status}</Badge>
                      </div>
                      <PlanUsageMeter plan={pl} />
                      <dl className="grid grid-cols-2 gap-2 break-words tabular-nums">
                        <div><dt className="text-muted-foreground">本份到期</dt><dd>{pl.status === 'queued' ? '未开始' : pl.expiry_at ? fmtDateTime(pl.expiry_at) : '无固定到期'}</dd></div>
                        <div><dt className="text-muted-foreground">下次重置</dt><dd>{pl.next_reset_at ? fmtDateTime(pl.next_reset_at) : '—'}</dd></div>
                        {!!pl.line_end_at && <div><dt className="text-muted-foreground">续期线最终到期</dt><dd>{fmtDateTime(pl.line_end_at)}</dd></div>}
                        {pl.status === 'queued' && !!pl.activate_by && <div><dt className="text-muted-foreground">预计最晚生效</dt><dd>{fmtDateTime(pl.activate_by)}</dd></div>}
                      </dl>
                      <div className="flex flex-wrap gap-1.5">
                        {pl.kind === 'plan' && pl.package_id > 0 && !!pl.order_id && !!pl.duration_days && (pl.status === 'active' || pl.status === 'exhausted') &&
                          <Button variant="outline" size="sm" disabled={planWriteBusy} onClick={() => selectPlanAction(pl, 'change')}>
                            <ArrowRightLeft aria-hidden="true" />变更套餐
                          </Button>}
                        {pl.kind !== 'free' && pl.status !== 'expired' && <Button variant="outline" size="sm" disabled={planWriteBusy} onClick={() => selectPlanAction(pl, 'quota')}>调整额度</Button>}
                        {pl.manual_editable && <>
                          <Button variant="outline" size="sm" disabled={planWriteBusy} onClick={() => selectPlanAction(pl, 'expiry')}>调整到期</Button>
                          <Button variant="outline" size="sm" disabled={planWriteBusy || pl.used <= 0} onClick={() => selectPlanAction(pl, 'reset-used')}>清零本份用量</Button>
                        </>}
                        {pl.kind === 'plan' && pl.queue_key && pl.status !== 'expired' && (pl.periodic ? <>
                          <Button variant="outline" size="sm" disabled={planWriteBusy} onClick={() => selectPlanAction(pl, 'monthly')}>每月额度</Button>
                          <Button variant="outline" size="sm" disabled={planWriteBusy} onClick={() => selectPlanAction(pl, 'advance')}>预支设置</Button>
                        </> : <Button variant="outline" size="sm" disabled={planWriteBusy} onClick={() => selectPlanAction(pl, 'convert')}>转为按月重置</Button>)}
                        {pl.periodic && <Button variant="outline" size="sm" onClick={() => setPeriodLogLine(id => id === String(pl.id) ? null : String(pl.id))}>{periodLogLine === String(pl.id) ? '收起重置记录' : '月度重置记录'}</Button>}
                        {pl.kind !== 'free' && <Button variant="outline" size="sm" disabled={planWriteBusy} onClick={() => selectPlanAction(pl, 'remove')}>撤销</Button>}
                      </div>
                      {periodLogLine === String(pl.id) && <section className="space-y-1 rounded border border-border p-2 text-xs" aria-label="月度重置记录">
                        {periodLog?.error ? <p role="alert">{periodLog.error}</p> : !periodLog?.items ? <p role="status">读取重置记录…</p> : (() => {
                          const queue = pl.queue_key || `pkg:${pl.package_id}`
                          const bucketIds = new Set(userPlans.filter(p => (p.queue_key || `pkg:${p.package_id}`) === queue).map(p => p.id))
                          const rows = periodLog.items.filter(r => bucketIds.has(r.bucket_id)).slice(0, 5)
                          return rows.length ? <ul className="space-y-1">{rows.map(r => <li key={`${r.bucket_id}-${r.reset_at}`}>{fmtDateTime(r.reset_at)} · 原用量 {fmtBytes(r.used)} / {fmtBytes(r.quota)} · 新额度 {fmtBytes(r.next_quota)}</li>)}</ul> : <p>暂无月度重置记录</p>
                        })()}
                      </section>}
                      {planAction?.kind === 'change' && planAction.plan.id === pl.id && planAction.userId === activeUser.id &&
                        <PlanChangeForm key={`${activeUser.id}-${pl.id}`} userId={activeUser.id} username={activeUser.username}
                          plan={pl} packages={packages} busy={planWriteBusy} error={planWriteError} cancel={resetPlanAction}
                          clearError={() => setPlanWriteError('')} save={runPlanWrite} />}
                      {planAction?.kind !== 'change' && planAction?.plan.id === pl.id && planAction.userId === activeUser.id && (
                        <section aria-label="确认套餐操作" className="space-y-2 rounded-md border border-border bg-muted/40 p-2.5">
                          {planAction.kind === 'remove' && <p>确认撤销「{activeUser.username}」的「{pl.name}」？权益将移除，可能立即影响可用节点；不退还积分、不改变原订单。</p>}
                          {planAction.kind === 'reset-used' && <p>确认清零「{activeUser.username}」此份管理员额度的已用量？保留历史统计，不修改订单、月度权益或其他套餐。</p>}
                          {planAction.kind === 'expiry' && <label className="grid gap-1">本份到期时间（按本机时区，留空为长期）
                            <Input type="datetime-local" value={planInput} disabled={planWriteBusy} onChange={e => setPlanInput(e.target.value)} />
                          </label>}
                          {planAction.kind === 'convert' && <p>确认将「{activeUser.username}」在此续期线的整期套餐转换为按月重置？本操作影响同一续期线的适用权益。</p>}
                          {(planAction.kind === 'quota' || planAction.kind === 'monthly') && <label className="grid gap-1">
                            {planAction.kind === 'quota' ? '变动额度（GiB，正数增加、负数扣减）' : '每月额度（GiB）'}
                            <Input type="number" step="any" value={planInput} disabled={planWriteBusy} onChange={(e) => setPlanInput(e.target.value)} />
                          </label>}
                          {planAction.kind === 'quota' && pl.periodic && pl.status !== 'queued' && <p className="text-muted-foreground">仅调整当前周期，下次重置恢复原每月额度。</p>}
                          {planAction.kind === 'monthly' && <p className="text-muted-foreground">影响此用户同一续期线的当期及后续月度额度。</p>}
                          {planAction.kind === 'advance' && <label className="grid gap-1">此续期线的预支模式
                            <Select value={planInput} disabled={planWriteBusy} onChange={(e) => setPlanInput(e.target.value)}><option value="-1">跟随套餐</option><option value="0">关闭</option><option value="1">开启</option></Select>
                          </label>}
                          {planWriteError && <p role="alert" className="text-[var(--status-danger)]">{planWriteError}</p>}
                          <div className="flex flex-wrap gap-2">
                            <Button variant="outline" size="sm" disabled={planWriteBusy} onClick={resetPlanAction}>取消</Button>
                            <Button size="sm" disabled={planWriteBusy} variant={planAction.kind === 'remove' || planAction.kind === 'reset-used' ? 'destructive' : 'default'} onClick={commitPlanAction}>
                              {planWriteBusy ? '处理中…' : planAction.kind === 'remove' ? '确认撤销' : planAction.kind === 'convert' ? '确认转换' : planAction.kind === 'reset-used' ? '确认清零' : '确认保存'}
                            </Button>
                          </div>
                        </section>
                      )}
                    </div>
                      ))}
                    </section>
                  })}
                </div>
                {planWriteError && !planAction && <p role="alert" className="text-xs text-[var(--status-danger)]">{planWriteError}</p>}
              </SheetBody>
            </>
          )}

          {drawerMode === 'create' && (
            <>
              <SheetHeader>
                <SheetTitle>新增用户</SheetTitle>
                <SheetDescription>创建一个新的站点账户</SheetDescription>
              </SheetHeader>
              <SheetBody className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="nu-user">用户名</Label>
                  <Input id="nu-user" value={newUsername} onChange={(e) => setNewUsername(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="nu-pass">初始密码</Label>
                  <SecretInput id="nu-pass" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="nu-email">邮箱（可选）</Label>
                  <Input id="nu-email" type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} />
                </div>
                <div className="space-y-1"><Label htmlFor="nu-points">初始积分</Label><Input id="nu-points" type="number" min="0" step="1" value={newUserPoints} onChange={e => setNewUserPoints(e.target.value)} /></div>
                <fieldset className="space-y-2 rounded-md border border-border p-3" disabled={!!groupReadError || createBusy}>
                  <legend className="px-1 text-xs font-semibold">用户组（可选）</legend>
                  {groupReadError && <p role="status">暂无法读取用户组，可先创建不分组的用户。</p>}
                  <div className="grid max-h-40 gap-2 overflow-y-auto">{groups.map(g => <label key={g.id} className="flex items-center gap-2"><input type="checkbox" checked={newUserGroups.includes(g.id)} onChange={e => setNewUserGroups(ids => e.target.checked ? [...ids,g.id] : ids.filter(id => id !== g.id))} />{g.name}</label>)}</div>
                </fieldset>
                <div className="space-y-1"><Label htmlFor="nu-remark">备注（仅管理员可见）</Label><Textarea id="nu-remark" rows={2} maxLength={200} value={newUserRemark} onChange={e => setNewUserRemark(e.target.value)} /></div>

              </SheetBody>
              <SheetFooter>
                <Button variant="outline" disabled={createBusy} onClick={() => setDrawerMode(null)}>
                  取消
                </Button>
                <Button disabled={createBusy || (!!groupReadError && newUserGroups.length > 0)} onClick={handleCreateUser}>{createBusy ? '创建中…' : '保存'}</Button>
              </SheetFooter>
            </>
          )}

          {drawerMode === 'recharge' && activeUser && (
            <>
              <SheetHeader>
                <SheetTitle>调整积分：{activeUser.username}</SheetTitle>
                <SheetDescription>当前积分：{activeUser.points}（正数增加，负数扣减）</SheetDescription>
              </SheetHeader>
              <SheetBody className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="rc-amt">变动积分</Label>
                  <Input
                    id="rc-amt"
                    type="number"
                    value={rechargeAmount}
                    disabled={rechargeBusy}
                    step="1"
                    onChange={(e) => setRechargeAmount(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="rc-note">备注</Label>
                  <Input
                    id="rc-note"
                    value={rechargeNote}
                    disabled={rechargeBusy}
                    onChange={(e) => setRechargeNote(e.target.value)}
                    placeholder="例如：人工充值"
                  />
                </div>
              </SheetBody>
              <SheetFooter>
                <Button variant="outline" disabled={rechargeBusy} onClick={() => setDrawerMode(null)}>
                  取消
                </Button>
                <Button disabled={rechargeBusy || !validRecharge} onClick={handleRecharge}>{rechargeBusy ? '处理中…' : '确认调整'}</Button>
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={!!resetCredentials}
        onOpenChange={open => { if (!open && !resetCredentialsLock.current) setResetCredentials(null) }}
        title={`重置「${resetCredentials?.username || ''}」的节点凭据？`}
        description="此用户以前导出的节点将失效，需重新导入订阅。同步配置可能短暂中断相关服务器上的连接。"
        confirmText="确认重置节点凭据"
        destructive loading={resetCredentialsBusy} onConfirm={confirmResetCredentials}
      />

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title={`确认删除用户「${deleteTarget?.username}」？`}
        description="删除后该用户的订阅、会话与未到期套餐将被清除，此操作不可撤销。"
        confirmText="确认删除"
        destructive
        onConfirm={handleDeleteUser}
      />

      <ConfirmDialog
        open={batchDeleteTargets.length > 0}
        onOpenChange={open => { if (!open && !batchDeleteLock.current) setBatchDeleteTargets([]) }}
        title={`确认批量删除 ${batchDeleteTargets.length} 个用户？`}
        description="此操作将永久删除所选用户及其关联订阅。"
        confirmText="确认批量删除"
        destructive
        loading={batchDeleting}
        onConfirm={handleBatchDelete}
      />
    </div>
  )
}
