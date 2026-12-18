import { useEffect, useMemo, useState } from 'react'
import {
  CreditCard,
  LayoutGrid,
  Package,
  Plus,
  RefreshCw,
  Search,
  Table as TableIcon,
  Trash2,
  UserCheck,
  Users,
} from 'lucide-react'
import { apiDelete, apiGet, apiList, apiPost, apiPut } from '@/api'
import { formatBytes, formatDate, formatDateTime } from '@/utils/format'
import { useToast } from '@/contexts/ToastContext'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input, SecretInput } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select } from '@/components/ui/select'
import { Checkbox } from '@/components/ui/checkbox'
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

interface AdminUser {
  id: number
  username: string
  email?: string
  role: string
  status: string
  points: number
  online?: boolean
  last_seen_at?: number
  last_sub_at?: number
  group_names?: string[]
  current_plan?: string
  plan_expires_at?: number
  plan_expiring?: boolean
  created_at?: number
}

interface UserPlan {
  id: number
  package_id: number
  package_name: string
  status: string
  traffic_used: number
  traffic_limit: number
  expires_at: number
  next_reset_at?: number
}

interface UserGroup {
  id: number
  name: string
  description?: string
  member_count?: number
}

const VIEW_PREF_KEY = 'qz_admin_users_view'

function getInitialViewMode(): 'table' | 'card' {
  try {
    const saved = localStorage.getItem(VIEW_PREF_KEY)
    if (saved === 'table' || saved === 'card') return saved
  } catch {}
  return typeof window !== 'undefined' && window.innerWidth <= 767 ? 'card' : 'table'
}

export function AdminUsers() {
  const toast = useToast()
  const [tab, setTab] = useState<'users' | 'groups'>('users')

  const [users, setUsers] = useState<AdminUser[]>([])
  const [groups, setGroups] = useState<UserGroup[]>([])
  const [packages, setPackages] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  // 视图切换：<=767px 默认卡片，其余表格；手动点选记住在本浏览器且不重置筛选/勾选
  const [viewMode, setViewMode] = useState<'table' | 'card'>(getInitialViewMode)
  const [manualView, setManualView] = useState<boolean>(() => {
    try {
      return !!localStorage.getItem(VIEW_PREF_KEY)
    } catch {
      return false
    }
  })

  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('active')
  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)

  // 单一抽屉状态（详情 / 套餐管理 / 新建用户 / 积分充值），支持「返回用户详情」
  const [drawerMode, setDrawerMode] = useState<null | 'detail' | 'plans' | 'create' | 'recharge'>(null)
  const [activeUser, setActiveUser] = useState<AdminUser | null>(null)
  const [plansFromDetail, setPlansFromDetail] = useState(false)
  const [userPlans, setUserPlans] = useState<UserPlan[]>([])
  const [assignPkgId, setAssignPkgId] = useState('')
  const [assignDays, setAssignDays] = useState('30')
  const [rechargeDelta, setRechargeDelta] = useState('100')
  const [rechargeNote, setRechargeNote] = useState('')

  // 新建用户表单
  const [newUsername, setNewUsername] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [newEmail, setNewEmail] = useState('')

  // 删除确认
  const [deleteTarget, setDeleteTarget] = useState<AdminUser | null>(null)
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false)

  // 分组管理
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

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return users.filter((u) => {
      if (statusFilter !== 'all' && u.status !== statusFilter) return false
      if (
        q &&
        !u.username.toLowerCase().includes(q) &&
        !(u.email || '').toLowerCase().includes(q)
      ) {
        return false
      }
      return true
    })
  }, [users, query, statusFilter])

  useEffect(() => {
    setPage(1)
  }, [query, statusFilter])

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
    setRechargeDelta('100')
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
        days: Number(assignDays) || 30,
      })
      toast.success('已发放套餐')
      openPlans(activeUser, plansFromDetail)
      load()
    } catch (e: any) {
      toast.error(e?.message || '发放失败')
    }
  }

  const handleRemovePlan = async (planId: number) => {
    if (!activeUser) return
    try {
      await apiDelete(`/api/admin/users/${activeUser.id}/plans/${planId}`)
      toast.success('已移除套餐')
      openPlans(activeUser, plansFromDetail)
      load()
    } catch (e: any) {
      toast.error(e?.message || '移除失败')
    }
  }

  const handleRecharge = async () => {
    if (!activeUser) return
    try {
      await apiPost(`/api/admin/users/${activeUser.id}/points`, {
        delta: Number(rechargeDelta),
        note: rechargeNote.trim() || '管理员调整',
      })
      toast.success('积分已调整')
      setDrawerMode(null)
      load()
    } catch (e: any) {
      toast.error(e?.message || '调整失败')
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
    for (const id of selectedIds) {
      try {
        await apiDelete(`/api/admin/users/${id}`)
      } catch {}
    }
    toast.success(`已处理 ${selectedIds.length} 个用户删除请求`)
    setSelectedIds([])
    setBatchDeleteOpen(false)
    load()
  }

  const handleCreateGroup = async () => {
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
  }

  const toggleSelect = (id: number) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  if (loading && users.length === 0) return <LoadingState text="加载用户管理…" />
  if (error && users.length === 0) return <ErrorState message={error} onRetry={load} />

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">用户管理</h1>
          <p className="text-xs text-muted-foreground">管理站点账户、套餐直达、积分与用户分组</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={load}>
            <RefreshCw className="h-3.5 w-3.5" /> 刷新
          </Button>
          <Button
            size="sm"
            onClick={() => {
              setActiveUser(null)
              setDrawerMode('create')
            }}
          >
            <Plus className="h-3.5 w-3.5" /> 新建用户
          </Button>
        </div>
      </div>

      <Tabs value={tab} onValueChange={(v) => setTab(v as any)}>
        <TabsList>
          <TabsTrigger value="users">用户 ({users.length})</TabsTrigger>
          <TabsTrigger value="groups">分组 ({groups.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="users" className="space-y-3">
          {/* 筛选与视图切换条 */}
          <div className="flex flex-wrap items-end justify-between gap-2.5">
            <div className="flex flex-wrap items-end gap-2">
              <div className="relative w-56">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索用户名或邮箱…"
                  aria-label="搜索用户"
                  className="pl-8"
                />
              </div>
              <div className="w-32">
                <Select
                  aria-label="按状态筛选"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                >
                  <option value="active">正常用户</option>
                  <option value="all">全部状态</option>
                  <option value="disabled">已停用</option>
                </Select>
              </div>
              {selectedIds.length > 0 && (
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={() => setBatchDeleteOpen(true)}
                >
                  <Trash2 className="h-3.5 w-3.5" /> 批量删除 ({selectedIds.length})
                </Button>
              )}
            </div>

            {/* 互斥视图并排图标切换（设计规范 §2） */}
            <div
              role="group"
              aria-label="用户列表视图切换"
              className="inline-flex h-9 items-center gap-0.5 rounded-md border border-border bg-card p-0.5"
            >
              <Button
                variant="ghost"
                size="icon"
                aria-pressed={viewMode === 'table'}
                aria-label="表格视图"
                title="表格视图"
                className={cn('h-7 w-8', viewMode === 'table' && 'bg-accent text-foreground')}
                onClick={() => selectViewMode('table')}
              >
                <TableIcon className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-pressed={viewMode === 'card'}
                aria-label="卡片视图"
                title="卡片视图"
                className={cn('h-7 w-8', viewMode === 'card' && 'bg-accent text-foreground')}
                onClick={() => selectViewMode('card')}
              >
                <LayoutGrid className="h-4 w-4" />
              </Button>
            </div>
          </div>

          {filtered.length === 0 ? (
            <EmptyState title="暂无匹配用户" />
          ) : viewMode === 'table' ? (
            <Card className="overflow-x-auto">
              <table className="w-full min-w-[780px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-border bg-muted/60 text-muted-foreground">
                    <th className="w-10 px-3 py-2.5 text-center">
                      <Checkbox
                        aria-label="全选当前页"
                        checked={paged.length > 0 && paged.every((u) => selectedIds.includes(u.id))}
                        onCheckedChange={(checked) => {
                          if (checked) {
                            setSelectedIds((prev) => Array.from(new Set([...prev, ...paged.map((u) => u.id)])))
                          } else {
                            const pageSet = new Set(paged.map((u) => u.id))
                            setSelectedIds((prev) => prev.filter((id) => !pageSet.has(id)))
                          }
                        }}
                      />
                    </th>
                    <th className="px-3 py-2.5 font-medium">用户</th>
                    <th className="px-3 py-2.5 font-medium">当前套餐 / 最终到期</th>
                    <th className="px-3 py-2.5 font-medium text-right">积分</th>
                    <th className="px-3 py-2.5 font-medium text-center">状态</th>
                    <th className="px-3 py-2.5 font-medium text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {paged.map((u) => (
                    <tr key={u.id} className="hover:bg-muted/30">
                      <td className="px-3 py-2.5 text-center">
                        <Checkbox
                          aria-label={`选择 ${u.username}`}
                          checked={selectedIds.includes(u.id)}
                          onCheckedChange={() => toggleSelect(u.id)}
                        />
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-2">
                          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border bg-muted text-xs font-semibold">
                            {u.username.slice(0, 1).toUpperCase()}
                          </span>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 font-medium">
                              <span>{u.username}</span>
                              {u.online && <Badge variant="ok">在线</Badge>}
                            </div>
                            <div className="truncate text-[11px] text-muted-foreground">
                              {u.email || '未绑定邮箱'}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-medium">{u.current_plan || '无有效套餐'}</div>
                        <div className="text-[11px] text-muted-foreground tabular-nums">
                          {u.current_plan && u.plan_expires_at
                            ? `到期：${formatDate(u.plan_expires_at)}`
                            : u.plan_expires_at
                              ? `已到期（${formatDate(u.plan_expires_at)}）`
                              : '—'}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-medium tabular-nums">{u.points}</td>
                      <td className="px-3 py-2.5 text-center">
                        <Badge variant={u.status === 'active' ? 'ok' : 'danger'}>
                          {u.status === 'active' ? '正常' : '停用'}
                        </Badge>
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <Button variant="outline" size="sm" onClick={() => openPlans(u, false)}>
                            <Package className="h-3.5 w-3.5" /> 套餐
                          </Button>
                          <Button variant="outline" size="sm" onClick={() => openRecharge(u)}>
                            积分
                          </Button>
                          <Button variant="ghost" size="sm" onClick={() => openDetail(u)}>
                            详情
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`删除 ${u.username}`}
                            onClick={() => setDeleteTarget(u)}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-[var(--status-danger)]" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          ) : (
            /* 用户卡片视图：头像/昵称/在线优先，当前套餐突出，两列短标签归纳 */
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {paged.map((u) => (
                <Card key={u.id} className="flex flex-col justify-between gap-3 p-4 text-xs">
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Checkbox
                          aria-label={`选择 ${u.username}`}
                          checked={selectedIds.includes(u.id)}
                          onCheckedChange={() => toggleSelect(u.id)}
                        />
                        <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border bg-muted text-xs font-semibold">
                          {u.username.slice(0, 1).toUpperCase()}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 font-semibold text-sm">
                            <span className="truncate">{u.username}</span>
                            {u.online && <Badge variant="ok">在线</Badge>}
                          </div>
                          <div className="truncate text-[11px] text-muted-foreground">
                            {u.email || '未绑定邮箱'}
                          </div>
                        </div>
                      </div>
                      <Badge variant={u.status === 'active' ? 'ok' : 'danger'}>
                        {u.status === 'active' ? '正常' : '停用'}
                      </Badge>
                    </div>

                    <div className="rounded-md bg-muted/60 px-3 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-foreground">
                          {u.current_plan || '无有效套餐'}
                        </span>
                        {u.plan_expiring && <Badge variant="warn">临期</Badge>}
                      </div>
                    </div>

                    <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5">
                      <div>
                        <dt className="text-muted-foreground">分组</dt>
                        <dd className="truncate font-medium">
                          {u.group_names?.length ? u.group_names.join('、') : '默认'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">积分</dt>
                        <dd className="font-medium tabular-nums">{u.points}</dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">最终到期</dt>
                        <dd className="tabular-nums">
                          {u.current_plan && u.plan_expires_at
                            ? formatDate(u.plan_expires_at)
                            : u.plan_expires_at
                              ? '已到期'
                              : '—'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">最近拉取</dt>
                        <dd className="tabular-nums">
                          {u.last_sub_at ? formatDate(u.last_sub_at) : '—'}
                        </dd>
                      </div>
                    </dl>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5">
                    <div className="flex items-center gap-1.5">
                      <Button variant="outline" size="sm" onClick={() => openPlans(u, false)}>
                        <Package className="h-3.5 w-3.5" /> 套餐管理
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => openRecharge(u)}>
                        积分
                      </Button>
                    </div>
                    <Button variant="ghost" size="sm" onClick={() => openDetail(u)}>
                      详情
                    </Button>
                  </div>
                </Card>
              ))}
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

        <TabsContent value="groups" className="space-y-4">
          <Card className="p-4">
            <div className="flex flex-wrap items-end gap-2">
              <div className="grid w-48 gap-1 text-xs">
                <Label htmlFor="ug-name">新分组名称</Label>
                <Input
                  id="ug-name"
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  placeholder="例如：核心团队"
                />
              </div>
              <div className="grid min-w-[180px] flex-1 gap-1 text-xs">
                <Label htmlFor="ug-desc">说明</Label>
                <Input
                  id="ug-desc"
                  value={groupDesc}
                  onChange={(e) => setGroupDesc(e.target.value)}
                  placeholder="可购买专属商品的用户分组"
                />
              </div>
              <Button size="default" onClick={handleCreateGroup}>
                <Plus className="h-4 w-4" /> 新建分组
              </Button>
            </div>
          </Card>

          {groups.length === 0 ? (
            <EmptyState title="暂无用户分组" />
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
              {groups.map((g) => (
                <Card key={g.id} className="flex items-center justify-between gap-3 p-4 text-xs">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 font-semibold text-sm">
                      <Users className="h-4 w-4 text-muted-foreground" />
                      <span className="truncate">{g.name}</span>
                    </div>
                    {g.description && (
                      <p className="mt-1 text-muted-foreground">{g.description}</p>
                    )}
                    <div className="mt-1 text-muted-foreground">成员数：{g.member_count ?? 0}</div>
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
                </Card>
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* 单一对象抽屉（不层叠第二个抽屉；详情 -> 套餐管理可回同一用户详情） */}
      <Sheet open={drawerMode !== null} onOpenChange={(o) => !o && setDrawerMode(null)}>
        <SheetContent size="md">
          {drawerMode === 'detail' && activeUser && (
            <>
              <SheetHeader>
                <SheetTitle>用户详情：{activeUser.username}</SheetTitle>
                <SheetDescription>{activeUser.email || '未绑定邮箱'}</SheetDescription>
              </SheetHeader>
              <SheetBody className="space-y-4 text-xs">
                <dl className="grid grid-cols-2 gap-3 rounded-lg border border-border p-3">
                  <div>
                    <dt className="text-muted-foreground">角色</dt>
                    <dd className="font-medium">{activeUser.role}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">状态</dt>
                    <dd className="font-medium">{activeUser.status}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">可用积分</dt>
                    <dd className="font-semibold tabular-nums">{activeUser.points}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">注册时间</dt>
                    <dd className="tabular-nums">
                      {activeUser.created_at ? formatDateTime(activeUser.created_at) : '—'}
                    </dd>
                  </div>
                </dl>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => openPlans(activeUser, true)}>
                    <Package className="h-3.5 w-3.5" /> 套餐管理
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => openRecharge(activeUser)}>
                    <CreditCard className="h-3.5 w-3.5" /> 调整积分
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
                <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-3">
                  <div className="text-xs font-semibold">发放 / 赠送套餐</div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <div className="sm:col-span-2">
                      <Select value={assignPkgId} onChange={(e) => setAssignPkgId(e.target.value)}>
                        <option value="">选择商品套餐…</option>
                        {packages.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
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
                          <div className="font-medium">{pl.package_name}</div>
                          <div className="text-muted-foreground tabular-nums">
                            用量 {formatBytes(pl.traffic_used)} /{' '}
                            {pl.traffic_limit > 0 ? formatBytes(pl.traffic_limit) : '不限'} · 到期{' '}
                            {pl.expires_at ? formatDate(pl.expires_at) : '长期'}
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
                <SheetTitle>新建用户</SheetTitle>
                <SheetDescription>创建一个新的站点账户</SheetDescription>
              </SheetHeader>
              <SheetBody className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="nu-user">用户名</Label>
                  <Input
                    id="nu-user"
                    value={newUsername}
                    onChange={(e) => setNewUsername(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="nu-pass">初始密码</Label>
                  <SecretInput
                    id="nu-pass"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="nu-email">邮箱（可选）</Label>
                  <Input
                    id="nu-email"
                    type="email"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                  />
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
                  <Label htmlFor="rc-delta">变动积分</Label>
                  <Input
                    id="rc-delta"
                    type="number"
                    value={rechargeDelta}
                    onChange={(e) => setRechargeDelta(e.target.value)}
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
