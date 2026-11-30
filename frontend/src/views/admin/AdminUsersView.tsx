/**
 * [INPUT]: depends on react, @heroui/react Button/Input/SearchField/Spinner, PaginationBar, ConfirmModal, RefundModal, UserPlansModal, UserAccountModals, ReuiBlocks, apiList/apiPost/apiPut/apiDelete
 * [OUTPUT]: exports AdminUsersView full user management grid, batch delete, create/edit, points recharge, and orders history
 * [POS]: admin route /admin/users
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Button, Input, SearchField, Spinner } from '@heroui/react'
import { KeyRound, PackageCheck, Plus, Receipt, RefreshCw, Trash2, UserCog, Wallet } from 'lucide-react'
import { apiDelete, apiList, apiPost, apiPut } from '@/api/client'
import { ConfirmModal } from '@/components/ConfirmModal'
import { PaginationBar } from '@/components/PaginationBar'
import { RefundModal } from '@/components/RefundModal'
import { StatusPill } from '@/components/ui/ReuiBlocks'
import { appToast } from '@/components/ui/ToastProvider'
import { daysLeft, fmtBytes, fmtDate, pct, timeAgo, toLocalDatetimeInput } from '@/utils/format'
import { UserAccountModals } from './users/UserAccountModals'
import { UserPlansModal } from './users/UserPlansModal'

const GiB = 1024 * 1024 * 1024

function finalExpiry(s: any) {
  return Math.max(s?.final_expiry_at || 0, s?.next_expiry_at || 0)
}

function hasAnyPlan(u: any) {
  const s = u?.plan_summary
  return Boolean(s && (s.active || s.queued || s.finished))
}

function needsPlan(u: any) {
  if (u?.plan_summary?.active) return false
  return u?.role !== 'admin' || hasAnyPlan(u)
}

function expiringSoon(u: any) {
  const ts = u?.plan_summary?.next_expiry_at ? finalExpiry(u.plan_summary) : 0
  if (!ts) return false
  const d = daysLeft(ts)
  return d !== null && d <= 7
}

export function AdminUsersView() {
  const [users, setUsers] = useState<any[]>([])
  const [userGroups, setUserGroups] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('normal')
  const [sortBy, setSortBy] = useState('default')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(24)
  const [selected, setSelected] = useState<Set<number>>(new Set())

  const [showCreate, setShowCreate] = useState(false)
  const [newUser, setNewUser] = useState({
    username: '',
    email: '',
    password: '',
    points: 0,
    group_ids: [] as number[],
    remark: '',
  })

  const [editUser, setEditUser] = useState<any | null>(null)
  const [editEmail, setEditEmail] = useState('')
  const [editRemark, setEditRemark] = useState('')
  const [manualEnabled, setManualEnabled] = useState(false)
  const [editTrafficGB, setEditTrafficGB] = useState(0)
  const [editExpiry, setEditExpiry] = useState('')
  const [editGroupIDs, setEditGroupIDs] = useState<number[]>([])
  const [editBanned, setEditBanned] = useState(false)
  const [resetPw, setResetPw] = useState('')
  const [resetTraffic, setResetTraffic] = useState(false)

  const [rechargeUser, setRechargeUser] = useState<any | null>(null)
  const [rechargeAmount, setRechargeAmount] = useState(0)
  const [rechargeNote, setRechargeNote] = useState('')

  const [plansUser, setPlansUser] = useState<any | null>(null)
  const [ordersUser, setOrdersUser] = useState<any | null>(null)
  const [userOrders, setUserOrders] = useState<any[]>([])
  const [loadingOrders, setLoadingOrders] = useState(false)
  const [refundId, setRefundId] = useState<number | null>(null)
  const [refundShow, setRefundShow] = useState(false)

  const [confirmState, setConfirmState] = useState<{
    kind: 'delete' | 'batch-delete' | 'reset-creds'
    user?: any
  } | null>(null)
  const [acting, setActing] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [us, gs] = await Promise.all([
        apiList('/api/admin/users'),
        apiList('/api/admin/user-groups').catch(() => []),
      ])
      setUsers(us)
      setUserGroups(gs)
      setPlansUser((prev: any) => (prev ? us.find((x: any) => x.id === prev.id) || prev : null))
    } catch (e: any) {
      appToast.error(e?.message || '读取用户失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    setPage(1)
    setSelected(new Set())
  }, [search, filter, sortBy, pageSize])

  const onlineCount = useMemo(() => users.filter((u) => u.online).length, [users])

  const stats = useMemo(
    () => [
      { key: 'normal', label: '正常用户', value: users.filter((u) => u.status !== 'banned').length },
      { key: 'all', label: '全部用户', value: users.length },
      { key: 'online', label: '在线', value: onlineCount },
      { key: 'unfetched', label: '未拉取订阅', value: users.filter((u) => !u.sub_last_fetched_at).length },
      { key: 'noplan', label: '无生效套餐', value: users.filter(needsPlan).length },
      { key: 'expiring', label: '7天内到期', value: users.filter(expiringSoon).length },
      { key: 'banned', label: '已封禁', value: users.filter((u) => u.status === 'banned').length },
    ],
    [users, onlineCount],
  )

  const filtered = useMemo(() => {
    let list = users
    switch (filter) {
      case 'normal':
        list = list.filter((u) => u.status !== 'banned')
        break
      case 'online':
        list = list.filter((u) => u.online)
        break
      case 'unfetched':
        list = list.filter((u) => !u.sub_last_fetched_at)
        break
      case 'noplan':
        list = list.filter(needsPlan)
        break
      case 'expiring':
        list = list.filter(expiringSoon)
        break
      case 'banned':
        list = list.filter((u) => u.status === 'banned')
        break
    }
    const q = search.trim().toLowerCase()
    if (q) {
      list = list.filter(
        (u) =>
          String(u.username || '').toLowerCase().includes(q) ||
          String(u.email || '').toLowerCase().includes(q) ||
          String(u.remark || '').toLowerCase().includes(q),
      )
    }
    if (sortBy === 'default') return list
    return [...list].sort((a, b) => {
      if (sortBy === 'online') return (b.last_online_at || 0) - (a.last_online_at || 0)
      if (sortBy === 'subfetch') return (b.sub_last_fetched_at || 0) - (a.sub_last_fetched_at || 0)
      if (sortBy === 'usage') {
        const pb = b.traffic?.total ? pct(b.traffic.used, b.traffic.total) : 0
        const pa = a.traffic?.total ? pct(a.traffic.used, a.traffic.total) : 0
        return pb - pa || (b.traffic?.used || 0) - (a.traffic?.used || 0)
      }
      if (sortBy === 'expiry') {
        const ea = a.plan_summary?.next_expiry_at ? finalExpiry(a.plan_summary) : Infinity
        const eb = b.plan_summary?.next_expiry_at ? finalExpiry(b.plan_summary) : Infinity
        return ea - eb
      }
      if (sortBy === 'points') return (b.points || 0) - (a.points || 0)
      return 0
    })
  }, [users, filter, search, sortBy])

  const pagedUsers = useMemo(() => {
    const start = (page - 1) * pageSize
    return filtered.slice(start, start + pageSize)
  }, [filtered, page, pageSize])

  const pageSelectable = useMemo(() => pagedUsers.filter((u) => u.role !== 'admin'), [pagedUsers])
  const allPageSelected =
    pageSelectable.length > 0 && pageSelectable.every((u) => selected.has(u.id))

  function groupNames(ids?: number[]) {
    return (ids || [])
      .map((id) => userGroups.find((g) => g.id === id)?.name)
      .filter(Boolean)
      .join('、')
  }

  async function openEdit(u: any) {
    setEditUser(u)
    setEditBanned(u.status === 'banned')
    setEditRemark(u.remark || '')
    setEditEmail(u.email || '')
    setResetPw('')
    setResetTraffic(false)
    setEditGroupIDs([...(u.group_ids || [])])
    setManualEnabled(false)
    setEditTrafficGB(0)
    setEditExpiry('')
    try {
      const plans = await apiList(`/api/admin/users/${u.id}/plans`)
      const grant = plans.find((p: any) => p.kind === 'plan' && p.package_id === 0)
      if (grant) {
        setManualEnabled(true)
        setEditTrafficGB((grant.traffic_limit || 0) / GiB)
        setEditExpiry(toLocalDatetimeInput(grant.expiry_at))
      }
    } catch {}
  }

  async function handleCreate() {
    setSaving(true)
    try {
      await apiPost('/api/admin/users', newUser)
      appToast.success('用户已创建')
      setShowCreate(false)
      await load()
    } catch (e: any) {
      appToast.error(e?.message || '创建失败')
    } finally {
      setSaving(false)
    }
  }

  async function handleSaveEdit() {
    if (!editUser) return
    setSaving(true)
    try {
      const body: any = {
        status: editBanned ? 'banned' : 'active',
        manual_enabled: manualEnabled,
        manual_traffic: manualEnabled ? Math.round(editTrafficGB * GiB) : 0,
        manual_expiry: manualEnabled && editExpiry ? Math.floor(new Date(editExpiry).getTime() / 1000) : 0,
        group_ids: editGroupIDs,
        remark: editRemark,
      }
      if (resetPw) body.password = resetPw
      if (resetTraffic) body.reset_traffic = true
      if (editEmail.trim() !== (editUser.email || '')) body.email = editEmail.trim()
      await apiPut(`/api/admin/users/${editUser.id}`, body)
      appToast.success('保存成功')
      setEditUser(null)
      await load()
    } catch (e: any) {
      appToast.error(e?.message || '保存失败')
    } finally {
      setSaving(false)
    }
  }

  async function handleRecharge() {
    if (!rechargeUser) return
    setSaving(true)
    try {
      await apiPost(`/api/admin/users/${rechargeUser.id}/points`, {
        amount: rechargeAmount,
        note: rechargeNote,
      })
      appToast.success(rechargeAmount >= 0 ? '充值成功' : '扣除成功')
      setRechargeUser(null)
      await load()
    } catch (e: any) {
      appToast.error(e?.message || '操作失败')
    } finally {
      setSaving(false)
    }
  }

  async function openOrders(u: any) {
    setOrdersUser(u)
    setLoadingOrders(true)
    try {
      setUserOrders(await apiList(`/api/admin/users/${u.id}/orders`))
    } catch {} finally {
      setLoadingOrders(false)
    }
  }

  async function executeConfirm() {
    if (!confirmState) return
    setActing(true)
    try {
      if (confirmState.kind === 'delete' && confirmState.user) {
        await apiDelete(`/api/admin/users/${confirmState.user.id}`)
        appToast.success('已删除用户')
      } else if (confirmState.kind === 'reset-creds' && confirmState.user) {
        await apiPost(`/api/admin/users/${confirmState.user.id}/reset-node-creds`)
        appToast.success('已重置节点凭据并推送到服务器')
      } else if (confirmState.kind === 'batch-delete') {
        const ids = [...selected]
        let ok = 0
        for (const id of ids) {
          try {
            await apiDelete(`/api/admin/users/${id}`)
            ok++
          } catch {}
        }
        setSelected(new Set())
        appToast.success(`已删除 ${ok} 位用户`)
      }
      setConfirmState(null)
      await load()
    } catch (e: any) {
      appToast.error(e?.message || '操作失败')
    } finally {
      setActing(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-foreground">用户管理</h2>
          <p className="mt-0.5 text-xs text-muted">
            共 {users.length} 位用户，{onlineCount} 位在线。支持套餐分桶调整、积分调账与凭据轮换。
          </p>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" isPending={loading} onPress={() => void load()}>
            <RefreshCw className="h-3.5 w-3.5" />
            刷新
          </Button>
          <Button
            size="sm"
            variant="primary"
            onPress={() => {
              setNewUser({ username: '', email: '', password: '', points: 0, group_ids: [], remark: '' })
              setShowCreate(true)
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            创建用户
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        {stats.map((s) => (
          <button
            key={s.key}
            type="button"
            onClick={() => setFilter(s.key)}
            className={`cursor-pointer rounded-2xl border p-3 text-left transition-all ${
              filter === s.key ? 'border-accent bg-accent-soft/45' : 'border-border bg-surface hover:border-accent/40'
            }`}
          >
            <div className="text-lg font-bold tabular-nums text-foreground">{s.value}</div>
            <div className="text-[11px] text-muted">{s.label}</div>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        <SearchField aria-label="搜索用户" value={search} onChange={setSearch} className="w-64">
          <Input placeholder="搜索用户名 / 邮箱 / 备注..." />
        </SearchField>
        <select
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value)}
          className="h-9 rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground"
        >
          <option value="default">默认排序</option>
          <option value="online">最后在线</option>
          <option value="subfetch">最后拉取订阅</option>
          <option value="usage">用量最高</option>
          <option value="expiry">最近到期</option>
          <option value="points">积分最高</option>
        </select>
        {pagedUsers.length ? (
          <div className="flex items-center gap-2 text-xs">
            <label className="flex cursor-pointer items-center gap-1.5 text-muted">
              <input
                type="checkbox"
                checked={allPageSelected}
                onChange={(e) => {
                  const next = new Set(selected)
                  pageSelectable.forEach((u) => (e.target.checked ? next.add(u.id) : next.delete(u.id)))
                  setSelected(next)
                }}
              />
              <span>本页全选</span>
            </label>
            {selected.size ? (
              <Button
                size="sm"
                variant="danger-soft"
                onPress={() => setConfirmState({ kind: 'batch-delete' })}
              >
                <Trash2 className="h-3.5 w-3.5" />
                批量删除 ({selected.size})
              </Button>
            ) : null}
          </div>
        ) : null}
        <span className="ml-auto text-xs text-muted tabular-nums">
          {filtered.length} / {users.length}
        </span>
      </div>

      {loading && !users.length ? (
        <div className="flex justify-center py-12">
          <Spinner />
        </div>
      ) : pagedUsers.length === 0 ? (
        <div className="rounded-2xl border border-border bg-surface py-12 text-center text-xs text-muted">
          暂无符合条件的用户
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {pagedUsers.map((u) => {
            const t = u.traffic || {}
            const metered = (t.total || 0) > 0
            const pVal = metered ? pct(t.used, t.total) : 0
            const ps = u.plan_summary
            return (
              <div
                key={u.id}
                className={`flex flex-col gap-3 rounded-[20px] border bg-surface p-4 shadow-surface ${
                  selected.has(u.id) ? 'border-accent' : 'border-border'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <input
                    type="checkbox"
                    disabled={u.role === 'admin'}
                    checked={selected.has(u.id)}
                    onChange={(e) => {
                      const next = new Set(selected)
                      e.target.checked ? next.add(u.id) : next.delete(u.id)
                      setSelected(next)
                    }}
                    className="mt-1"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-sm font-bold text-foreground">{u.username}</span>
                      {u.online ? <span className="h-2 w-2 rounded-full bg-success" title="在线" /> : null}
                      {u.status === 'banned' ? <StatusPill status="offline" label="封禁" /> : null}
                      {u.role === 'admin' ? <StatusPill status="warning" label="管理员" /> : null}
                    </div>
                    <div className="truncate text-[11px] text-muted">
                      {u.email || '未绑定邮箱'} · {u.online ? '在线' : timeAgo(u.last_online_at)}
                    </div>
                    {u.remark ? <div className="mt-0.5 truncate text-[11px] text-accent">{u.remark}</div> : null}
                  </div>
                </div>

                <div className="space-y-1 rounded-xl bg-surface-secondary/50 p-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-muted">可用流量</span>
                    <span className="font-semibold tabular-nums text-foreground">
                      {metered ? `${fmtBytes(t.used)} / ${fmtBytes(t.total)} (${pVal}%)` : '无可用额度'}
                    </span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-surface">
                    <div
                      className={`h-full rounded-full ${
                        pVal > 90 ? 'bg-danger' : pVal > 70 ? 'bg-warning' : 'bg-success'
                      }`}
                      style={{ width: `${Math.min(100, pVal)}%` }}
                    />
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setPlansUser(u)}
                  className="flex w-full cursor-pointer items-center justify-between rounded-xl border border-separator bg-surface-secondary/35 px-3 py-2 text-left text-xs transition-colors hover:border-accent/40"
                >
                  <div>
                    <div className="font-semibold text-foreground">
                      套餐：生效 {ps?.active || 0} · 排队 {ps?.queued || 0} · 结束 {ps?.finished || 0}
                    </div>
                    <div className="text-[11px] text-muted">
                      {ps?.next_expiry_at ? `到期 ${fmtDate(finalExpiry(ps))}` : '点击查看 / 分配套餐'}
                    </div>
                  </div>
                  <PackageCheck className="h-4 w-4 text-accent" />
                </button>

                <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted">
                  <span>
                    积分 <strong className="text-foreground">{u.points}</strong>
                  </span>
                  <span>订阅 {u.sub_last_fetched_at ? timeAgo(u.sub_last_fetched_at) : '从未拉取'}</span>
                  {u.group_ids?.length ? <span>组：{groupNames(u.group_ids)}</span> : null}
                </div>

                <div className="mt-auto flex flex-wrap items-center gap-1.5 border-t border-separator pt-2.5">
                  <Button size="sm" variant="primary" onPress={() => setPlansUser(u)}>
                    套餐
                  </Button>
                  <Button size="sm" variant="outline" onPress={() => void openEdit(u)}>
                    <UserCog className="h-3.5 w-3.5" />
                    编辑
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onPress={() => {
                      setRechargeUser(u)
                      setRechargeAmount(0)
                      setRechargeNote('')
                    }}
                  >
                    <Wallet className="h-3.5 w-3.5" />
                    积分
                  </Button>
                  <Button size="sm" variant="outline" onPress={() => void openOrders(u)}>
                    <Receipt className="h-3.5 w-3.5" />
                    订单
                  </Button>
                  <span className="flex-1" />
                  <span title="重置节点凭据">
                    <Button
                      isIconOnly
                      size="sm"
                      variant="outline"
                      aria-label="重置节点凭据"
                      onPress={() => setConfirmState({ kind: 'reset-creds', user: u })}
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                    </Button>
                  </span>
                  {u.role !== 'admin' ? (
                    <span title="删除用户">
                      <Button
                        isIconOnly
                        size="sm"
                        variant="danger-soft"
                        aria-label="删除用户"
                        onPress={() => setConfirmState({ kind: 'delete', user: u })}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </span>
                  ) : null}
                </div>
              </div>
            )
          })}
        </div>
      )}

      <PaginationBar
        total={filtered.length}
        page={page}
        pageSize={pageSize}
        pageSizes={[12, 24, 48, 96]}
        unit="位用户"
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
      />

      <UserAccountModals
        showCreate={showCreate}
        setShowCreate={setShowCreate}
        newUser={newUser}
        setNewUser={setNewUser}
        handleCreate={handleCreate}
        userGroups={userGroups}
        saving={saving}
        editUser={editUser}
        setEditUser={setEditUser}
        editEmail={editEmail}
        setEditEmail={setEditEmail}
        editRemark={editRemark}
        setEditRemark={setEditRemark}
        manualEnabled={manualEnabled}
        setManualEnabled={setManualEnabled}
        editTrafficGB={editTrafficGB}
        setEditTrafficGB={setEditTrafficGB}
        editExpiry={editExpiry}
        setEditExpiry={setEditExpiry}
        editGroupIDs={editGroupIDs}
        setEditGroupIDs={setEditGroupIDs}
        editBanned={editBanned}
        setEditBanned={setEditBanned}
        resetPw={resetPw}
        setResetPw={setResetPw}
        resetTraffic={resetTraffic}
        setResetTraffic={setResetTraffic}
        handleSaveEdit={handleSaveEdit}
        rechargeUser={rechargeUser}
        setRechargeUser={setRechargeUser}
        rechargeAmount={rechargeAmount}
        setRechargeAmount={setRechargeAmount}
        rechargeNote={rechargeNote}
        setRechargeNote={setRechargeNote}
        handleRecharge={handleRecharge}
        ordersUser={ordersUser}
        setOrdersUser={setOrdersUser}
        loadingOrders={loadingOrders}
        userOrders={userOrders}
        onOpenRefund={(id) => {
          setRefundId(id)
          setRefundShow(true)
        }}
      />

      <UserPlansModal
        open={Boolean(plansUser)}
        onOpenChange={(v) => !v && setPlansUser(null)}
        user={plansUser}
        onChanged={load}
      />

      <RefundModal
        open={refundShow}
        onOpenChange={setRefundShow}
        orderId={refundId}
        onDone={async () => {
          if (ordersUser) await openOrders(ordersUser)
          await load()
        }}
      />

      <ConfirmModal
        open={confirmState !== null}
        onOpenChange={(v) => !v && setConfirmState(null)}
        title={
          confirmState?.kind === 'reset-creds'
            ? '确认重置节点凭据'
            : confirmState?.kind === 'batch-delete'
              ? '确认批量删除用户'
              : '确认删除用户'
        }
        description={
          confirmState?.kind === 'reset-creds'
            ? `为「${confirmState.user?.username}」重新生成所有节点凭据并推送到服务器（会导致旧订阅链接失效并短暂重载 sing-box）。`
            : confirmState?.kind === 'batch-delete'
              ? `确定删除选中的 ${selected.size} 位用户？其订阅、套餐与设备将一并失效。`
              : `确定删除用户「${confirmState?.user?.username || ''}」？此操作不可撤销。`
        }
        confirmText={confirmState?.kind === 'reset-creds' ? '重置并推送' : '确认删除'}
        tone="danger"
        loading={acting}
        onConfirm={executeConfirm}
      />
    </div>
  )
}
