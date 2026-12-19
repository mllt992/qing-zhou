import { useEffect, useMemo, useState } from 'react'
import {
  CreditCard,
  LayoutGrid,
  Package,
  Plus,
  RefreshCw,
  Table as TableIcon,
  Trash2,
  Users,
} from 'lucide-react'
import { apiDelete, apiList, apiPost, apiPut } from '@/api'
import { fmtBytes, fmtDate, fmtDateTime } from '@/utils/format'
import { useToast } from '@/contexts/ToastContext'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input, SecretInput } from '@/components/ui/input'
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

interface UserPlan {
  id: number
  package_id: number
  name: string
  kind?: string
  status: string
  used: number
  traffic_limit: number
  expiry_at: number
  next_reset_at?: number
}

interface UserGroup {
  id: number
  name: string
  description?: string
  member_count?: number
}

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
  const [tab, setTab] = useState<'users' | 'groups'>('users')

  const [users, setUsers] = useState<AdminUser[]>([])
  const [groups, setGroups] = useState<UserGroup[]>([])
  const [packages, setPackages] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [viewMode, setViewMode] = useState<'table' | 'card'>(getInitialViewMode)
  const [manualView, setManualView] = useState<boolean>(() => {
    try {
      return !!localStorage.getItem(VIEW_PREF_KEY)
    } catch {
      return false
    }
  })

  const [statFilter, setStatFilter] = useState<StatFilter>('全部')
  const [groupFilter, setGroupFilter] = useState('all')
  const [sortBy, setSortBy] = useState('created')
  const [query, setQuery] = useState('')
  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)

  // 单一抽屉（支持从详情进套餐再回同一用户详情）
  const [drawerMode, setDrawerMode] = useState<null | 'detail' | 'plans' | 'create' | 'recharge'>(null)
  const [activeUser, setActiveUser] = useState<AdminUser | null>(null)
  const [plansFromDetail, setPlansFromDetail] = useState(false)
  const [userPlans, setUserPlans] = useState<UserPlan[]>([])
  const [assignPkgId, setAssignPkgId] = useState('')
  const [assignDays, setAssignDays] = useState('30')
  const [rechargeAmount, setRechargeAmount] = useState('100')
  const [rechargeNote, setRechargeNote] = useState('')

  const [newUsername, setNewUsername] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [newEmail, setNewEmail] = useState('')

  const [deleteTarget, setDeleteTarget] = useState<AdminUser | null>(null)
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false)

  const [groupName, setGroupName] = useState('')
  const [groupDesc, setGroupDesc] = useState('')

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

  const load = async () => {
    setLoading(true)
    setError('')
    try {
      const [uRes, gRes, pRes] = await Promise.allSettled([
        apiList<AdminUser>('/api/admin/users'),
        apiList<UserGroup>('/api/admin/user-groups'),
        apiList<any>('/api/admin/packages'),
      ])
      if (uRes.status === 'fulfilled') setUsers(uRes.value)
      else throw uRes.reason
      if (gRes.status === 'fulfilled') setGroups(gRes.value)
      if (pRes.status === 'fulfilled') setPackages(pRes.value)
    } catch (e: any) {
      setError(e?.message || '加载用户列表失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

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
        const hay = `${u.username} ${u.email || ''} ${getPlanNames(u)} ${u.remark || ''}`.toLowerCase()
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

  const paged = filtered.slice((page - 1) * pageSize, page * pageSize)

  const openDetail = (u: AdminUser) => {
    setActiveUser(u)
    setPlansFromDetail(false)
    setDrawerMode('detail')
  }

  const openPlans = async (u: AdminUser, fromDetail = false) => {
    setActiveUser(u)
    setPlansFromDetail(fromDetail)
    setDrawerMode('plans')
    try {
      const list = await apiList<UserPlan>(`/api/admin/users/${u.id}/plans`)
      setUserPlans(list)
    } catch {
      setUserPlans([])
    }
  }

  const openRecharge = (u: AdminUser) => {
    setActiveUser(u)
    setRechargeAmount('100')
    setRechargeNote('')
    setDrawerMode('recharge')
  }

  const handleCreateUser = async () => {
    if (!newUsername.trim() || !newPassword) {
      toast.error('请填写用户名和密码')
      return
    }
    try {
      await apiPost('/api/admin/users', {
        username: newUsername.trim(),
        password: newPassword,
        email: newEmail.trim() || undefined,
      })
      toast.success('用户已创建')
      setDrawerMode(null)
      setNewUsername('')
      setNewPassword('')
      setNewEmail('')
      load()
    } catch (e: any) {
      toast.error(e?.message || '创建失败')
    }
  }

  const handleAssignPlan = async () => {
    if (!activeUser || !assignPkgId) {
      toast.error('请选择要发放的套餐')
      return
    }
    try {
      await apiPost(`/api/admin/users/${activeUser.id}/assign-plan`, {
        package_id: Number(assignPkgId),
        duration_days: Number(assignDays) || 30,
      })
      toast.success('已发放套餐')
      await openPlans(activeUser, plansFromDetail)
      load()
    } catch (e: any) {
      toast.error(e?.message || '发放失败')
    }
  }

  const handleRemovePlan = async (planId: number) => {
    if (!activeUser) return
    try {
      await apiDelete(`/api/admin/users/${activeUser.id}/plans/${planId}`)
      toast.success('已撤销套餐')
      await openPlans(activeUser, plansFromDetail)
      load()
    } catch (e: any) {
      toast.error(e?.message || '撤销失败')
    }
  }

  const handleRecharge = async () => {
    if (!activeUser) return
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
    if (!deleteTarget) return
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
    let okCount = 0
    for (const id of selectedIds) {
      try {
        await apiDelete(`/api/admin/users/${id}`)
        okCount++
      } catch {}
    }
    toast.success(`已删除 ${okCount}/${selectedIds.length} 个用户`)
    setSelectedIds([])
    setBatchDeleteOpen(false)
    load()
  }

  const toggleSelect = (id: number) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  if (loading && users.length === 0) return <LoadingState text="加载用户管理…" />
  if (error && users.length === 0) return <ErrorState message={error} onRetry={load} />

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

      <Tabs value={tab} onValueChange={(v) => setTab(v as any)}>
        <TabsList>
          <TabsTrigger value="users">用户</TabsTrigger>
          <TabsTrigger value="groups">分组 ({groups.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="users">
          {/* 原型 .stats83 7 项可点击统计筛选条 */}
          <div className="stats83" aria-label="用户统计">
            {STAT_FILTERS.map((label) => {
              const count = groupScopedUsers.filter((u) => matchesStatFilter(u, label)).length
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
            <label className="grid gap-1 text-xs">
              搜索用户
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="姓名、邮箱或套餐"
                className="w-48"
              />
            </label>

            <label className="grid gap-1 text-xs">
              用户组
              <Select
                value={groupFilter}
                onChange={(e) => setGroupFilter(e.target.value)}
                className="w-36"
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

            <label className="grid gap-1 text-xs">
              排序
              <Select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
                className="w-40"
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

            <Button className="h-9" variant="outline" onClick={load}>
              <RefreshCw className="h-3.5 w-3.5" /> 刷新
            </Button>
          </div>

          {/* 批量选择条 */}
          <div className="mb-2 flex flex-wrap items-center gap-1.5">
            <Button
              size="sm"
              variant="outline"
              disabled={!filtered.length}
              onClick={() =>
                setSelectedIds((prev) => Array.from(new Set([...prev, ...filtered.map((u) => u.id)])))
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
                <Button size="sm" variant="destructive" onClick={() => setBatchDeleteOpen(true)}>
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
                <tbody>
                  {paged.map((u) => {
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
                            onChange={() => toggleSelect(u.id)}
                          />
                        </td>
                        <td>
                          <strong>{u.username}</strong>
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
                          {u.sub_last_fetched_at ? fmtDate(u.sub_last_fetched_at) : '从未拉取'}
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
                            <Button variant="ghost" size="sm" onClick={() => openDetail(u)}>
                              详情
                            </Button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="user-tiles82">
              {paged.map((u) => {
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
                        onChange={() => toggleSelect(u.id)}
                      />
                      <span className="qz88-user-avatar inline-flex items-center justify-center rounded-full text-xs font-semibold">
                        {(u.username || '?').slice(0, 1).toUpperCase()}
                      </span>
                      <div className="qz88-user-name">
                        <strong>{u.username}</strong>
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
                        <dd>{u.sub_last_fetched_at ? fmtDate(u.sub_last_fetched_at) : '从未拉取'}</dd>
                      </div>
                    </dl>

                    <div className="qz88-user-foot">
                      <Button variant="outline" size="sm" onClick={() => openPlans(u, false)}>
                        <Package className="h-3.5 w-3.5" /> 套餐管理
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => openDetail(u)}>
                        详情
                      </Button>
                    </div>
                  </article>
                )
              })}
            </div>
          )}

          <Pagination
            page={page}
            pageSize={pageSize}
            total={filtered.length}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
          />
        </TabsContent>

        <TabsContent value="groups" className="space-y-3">
          <div className="panel bg-card">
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
              <Button
                className="h-9"
                onClick={async () => {
                  if (!groupName.trim()) return
                  try {
                    await apiPost('/api/admin/user-groups', {
                      name: groupName.trim(),
                      description: groupDesc.trim(),
                    })
                    toast.success('用户分组已创建')
                    setGroupName('')
                    setGroupDesc('')
                    load()
                  } catch (e: any) {
                    toast.error(e?.message || '创建分组失败')
                  }
                }}
              >
                <Plus className="h-4 w-4" /> 新建分组
              </Button>
            </div>
          </div>

          {groups.length === 0 ? (
            <EmptyState title="暂无用户分组" />
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
              {groups.map((g) => (
                <div key={g.id} className="panel flex items-center justify-between gap-3 bg-card text-xs">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-sm font-semibold">
                      <Users className="h-4 w-4 text-muted-foreground" />
                      <span className="truncate">{g.name}</span>
                    </div>
                    {g.description && <p className="mt-1 text-muted-foreground">{g.description}</p>}
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`删除分组 ${g.name}`}
                    onClick={async () => {
                      try {
                        await apiDelete(`/api/admin/user-groups/${g.id}`)
                        toast.success('已删除分组')
                        load()
                      } catch (e: any) {
                        toast.error(e?.message || '删除失败')
                      }
                    }}
                  >
                    <Trash2 className="h-4 w-4 text-[var(--status-danger)]" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* 单一抽屉：详情 / 套餐管理 / 新建 / 积分调整 */}
      <Sheet open={drawerMode !== null} onOpenChange={(o) => !o && setDrawerMode(null)}>
        <SheetContent size="md">
          {drawerMode === 'detail' && activeUser && (
            <>
              <SheetHeader>
                <SheetTitle>用户详情：{activeUser.username}</SheetTitle>
                <SheetDescription>{activeUser.email || '未绑定邮箱'}</SheetDescription>
              </SheetHeader>
              <SheetBody className="space-y-4 text-xs">
                <dl className="detail83">
                  <dt>角色</dt>
                  <dd>{activeUser.role}</dd>
                  <dt>状态</dt>
                  <dd>{activeUser.status === 'active' ? '正常' : '已封禁'}</dd>
                  <dt>在线状态</dt>
                  <dd>{activeUser.online ? '在线' : '离线'}</dd>
                  <dt>最后在线</dt>
                  <dd>{activeUser.last_online_at ? fmtDateTime(activeUser.last_online_at) : '—'}</dd>
                  <dt>最近拉取</dt>
                  <dd>
                    {activeUser.sub_last_fetched_at
                      ? `${fmtDateTime(activeUser.sub_last_fetched_at)}${
                          activeUser.sub_last_client ? ` (${activeUser.sub_last_client})` : ''
                        }`
                      : '从未拉取'}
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

                <div className="flex flex-wrap gap-2 border-t border-border pt-3">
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

          {drawerMode === 'plans' && activeUser && (
            <>
              <SheetHeader
                backLabel={plansFromDetail ? `返回用户详情（${activeUser.username}）` : undefined}
                onBack={plansFromDetail ? () => setDrawerMode('detail') : undefined}
              >
                <SheetTitle>套餐管理：{activeUser.username}</SheetTitle>
                <SheetDescription>查看、发放或撤销该用户的有效权益</SheetDescription>
              </SheetHeader>
              <SheetBody className="space-y-4">
                <div className="space-y-2 rounded-md border border-border bg-muted/40 p-3">
                  <div className="text-xs font-semibold">发放 / 赠送套餐</div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <div className="sm:col-span-2">
                      <Select value={assignPkgId} onChange={(e) => setAssignPkgId(e.target.value)}>
                        <option value="">选择商品套餐…</option>
                        {packages.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.type === 'traffic' ? '流量包' : '订阅'})
                          </option>
                        ))}
                      </Select>
                    </div>
                    <Input
                      type="number"
                      value={assignDays}
                      onChange={(e) => setAssignDays(e.target.value)}
                      placeholder="天数"
                    />
                  </div>
                  <Button size="sm" onClick={handleAssignPlan}>
                    确认发放
                  </Button>
                </div>

                <div className="space-y-2">
                  <div className="text-xs font-semibold">已有套餐 ({userPlans.length})</div>
                  {userPlans.length === 0 ? (
                    <EmptyState title="该用户暂无套餐记录" />
                  ) : (
                    userPlans.map((pl) => (
                      <div
                        key={pl.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-3 text-xs"
                      >
                        <div>
                          <div className="font-medium">{pl.name}</div>
                          <div className="text-muted-foreground tabular-nums">
                            用量 {fmtBytes(pl.used)} /{' '}
                            {pl.traffic_limit > 0 ? fmtBytes(pl.traffic_limit) : '不限'} · 到期{' '}
                            {pl.expiry_at ? fmtDate(pl.expiry_at) : '长期'}
                          </div>
                        </div>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handleRemovePlan(pl.id)}
                        >
                          撤销
                        </Button>
                      </div>
                    ))
                  )}
                </div>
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
              </SheetBody>
              <SheetFooter>
                <Button variant="outline" onClick={() => setDrawerMode(null)}>
                  取消
                </Button>
                <Button onClick={handleCreateUser}>保存</Button>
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
                    onChange={(e) => setRechargeAmount(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="rc-note">备注</Label>
                  <Input
                    id="rc-note"
                    value={rechargeNote}
                    onChange={(e) => setRechargeNote(e.target.value)}
                    placeholder="例如：人工充值"
                  />
                </div>
              </SheetBody>
              <SheetFooter>
                <Button variant="outline" onClick={() => setDrawerMode(null)}>
                  取消
                </Button>
                <Button onClick={handleRecharge}>确认调整</Button>
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>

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
        open={batchDeleteOpen}
        onOpenChange={setBatchDeleteOpen}
        title={`确认批量删除 ${selectedIds.length} 个用户？`}
        description="此操作将永久删除所选用户及其关联订阅。"
        confirmText="确认批量删除"
        destructive
        onConfirm={handleBatchDelete}
      />
    </div>
  )
}
