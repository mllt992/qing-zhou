/**
 * [INPUT]: depends on react, @heroui/react Modal/Button/Input/Spinner, plan helpers, fmtBytes/fmtDate/fmtDateTime, apiList/apiPost/apiPut/apiDelete, ConfirmModal
 * [OUTPUT]: exports UserPlansModal complete plan bucket manager, package assigner, per-slice traffic adjuster, and monthly reset log inspector
 * [POS]: modular user plan management dialog opened from AdminUsersView
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Button, Input, Modal, Spinner } from '@heroui/react'
import { ChevronDown, ChevronRight, SlidersHorizontal, Trash2 } from 'lucide-react'
import { apiDelete, apiList, apiPost, apiPut } from '@/api/client'
import { ConfirmModal } from '@/components/ConfirmModal'
import { StatusPill } from '@/components/ui/ReuiBlocks'
import { appToast } from '@/components/ui/ToastProvider'
import { fmtBytes, fmtDate, fmtDateTime, pct } from '@/utils/format'
import { planSortKey, planStatusMeta, planUsageText } from '@/utils/plan'

const GiB = 1024 * 1024 * 1024

function bucketOf(p: any): 'active' | 'queued' | 'finished' {
  const label = planStatusMeta(p).label
  return label === '使用中' ? 'active' : label === '排队中' ? 'queued' : 'finished'
}

export interface UserPlansModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  user: any | null
  onChanged: () => Promise<void>
}

export function UserPlansModal({ open, onOpenChange, user, onChanged }: UserPlansModalProps) {
  const [plans, setPlans] = useState<any[]>([])
  const [pkgList, setPkgList] = useState<any[]>([])
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [planFilter, setPlanFilter] = useState<'all' | 'active' | 'queued' | 'finished'>('all')
  const [aggregate, setAggregate] = useState(true)
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set())

  const [assignPkgId, setAssignPkgId] = useState<number>(0)
  const [assignDays, setAssignDays] = useState<number>(30)

  const [removeTarget, setRemoveTarget] = useState<any | null>(null)
  const [adjustTarget, setAdjustTarget] = useState<any | null>(null)
  const [adjustScope, setAdjustScope] = useState<'period' | 'monthly'>('period')
  const [adjustGB, setAdjustGB] = useState<number>(0)
  const [monthlyGB, setMonthlyGB] = useState<number>(0)
  const [advanceMode, setAdvanceMode] = useState<number>(-1)
  const [resetLogs, setResetLogs] = useState<any[]>([])
  const [convertConfirm, setConvertConfirm] = useState(false)

  const loadPlans = useCallback(async () => {
    if (!user?.id) return
    setLoading(true)
    try {
      const [pList, pkgs] = await Promise.all([
        apiList(`/api/admin/users/${user.id}/plans`),
        pkgList.length ? Promise.resolve(pkgList) : apiList('/api/admin/packages').catch(() => []),
      ])
      setPlans(pList)
      if (!pkgList.length) setPkgList(pkgs)
    } catch (e: any) {
      appToast.error(e?.message || '读取套餐失败')
    } finally {
      setLoading(false)
    }
  }, [user?.id, pkgList.length]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (open && user?.id) {
      setPlanFilter('all')
      setOpenGroups(new Set())
      setAssignPkgId(0)
      void loadPlans()
    }
  }, [open, user?.id, loadPlans])

  const visiblePlans = useMemo(() => {
    const list = planFilter === 'all' ? [...plans] : plans.filter((p) => bucketOf(p) === planFilter)
    return list.sort((a, b) => planSortKey(a) - planSortKey(b) || a.id - b.id)
  }, [plans, planFilter])

  const counts = useMemo(() => {
    const c = { active: 0, queued: 0, finished: 0, totalUsed: 0 }
    for (const p of plans) {
      if (p.kind !== 'pool') c[bucketOf(p)]++
      c.totalUsed += p.used || 0
    }
    return c
  }, [plans])

  const groups = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string
        name: string
        kind: string
        items: any[]
        active: number
        queued: number
        finished: number
        availLimit: number
        availUsed: number
        totalUsed: number
        nextExpiry: number
      }
    >()
    for (const p of visiblePlans) {
      const key = p.kind === 'pool' ? 'pool' : `pkg:${p.package_id}`
      let g = map.get(key)
      if (!g) {
        g = {
          key,
          name: p.kind === 'pool' ? p.name || '通用流量' : p.name || `套餐 #${p.id}`,
          kind: p.kind,
          items: [],
          active: 0,
          queued: 0,
          finished: 0,
          availLimit: 0,
          availUsed: 0,
          totalUsed: 0,
          nextExpiry: 0,
        }
        map.set(key, g)
      }
      g.items.push(p)
      g.totalUsed += p.used || 0
      const b = bucketOf(p)
      g[b]++
      if (b === 'active') {
        if (p.traffic_limit > 0) {
          g.availLimit += p.traffic_limit
          g.availUsed += p.used || 0
        }
        if (p.expiry_at > 0 && (g.nextExpiry === 0 || p.expiry_at < g.nextExpiry)) {
          g.nextExpiry = p.expiry_at
        }
      }
    }
    return [...map.values()].sort(
      (a, b) => (b.active ? 2 : b.queued ? 1 : 0) - (a.active ? 2 : a.queued ? 1 : 0) || a.key.localeCompare(b.key),
    )
  }, [visiblePlans])

  const assignPkg = useMemo(() => pkgList.find((p) => p.id === assignPkgId) || null, [pkgList, assignPkgId])
  const assignIsPlan = assignPkg?.type === 'plan'
  const assignWillQueue = useMemo(() => {
    if (!assignPkg || assignPkg.type !== 'plan') return false
    const pkgKey = assignPkg.queue_key || `pkg:${assignPkg.id}`
    return plans.some((p) => p.kind === 'plan' && bucketOf(p) === 'active' && (p.queue_key || `pkg:${p.package_id}`) === pkgKey)
  }, [assignPkg, plans])

  const dayChips = useMemo(() => {
    if (!assignPkg || assignPkg.type !== 'plan') return []
    const opts = assignPkg.options || []
    if (opts.length) return opts.map((o: any) => o.days as number)
    return assignPkg.duration_days > 0 ? [assignPkg.duration_days as number] : []
  }, [assignPkg])

  useEffect(() => {
    if (assignPkg?.type === 'plan') {
      const opts = assignPkg.options || []
      setAssignDays(opts.length ? opts[0].days : assignPkg.duration_days || 30)
    }
  }, [assignPkg])

  async function handleAssign() {
    if (!assignPkgId || !user?.id) return
    setSaving(true)
    try {
      await apiPost(`/api/admin/users/${user.id}/assign-plan`, {
        package_id: assignPkgId,
        duration_days: assignIsPlan ? Math.round(assignDays || 0) : 0,
      })
      appToast.success(assignWillQueue ? '已分配并加入队列' : '分配成功')
      setAssignPkgId(0)
      await loadPlans()
      await onChanged()
    } catch (e: any) {
      appToast.error(e?.message || '分配失败')
    } finally {
      setSaving(false)
    }
  }

  async function confirmRemove() {
    if (!user?.id || !removeTarget) return
    setSaving(true)
    try {
      await apiDelete(`/api/admin/users/${user.id}/plans/${removeTarget.id}`)
      appToast.success(removeTarget.kind === 'pool' ? '流量包已清空' : '套餐已移除')
      setRemoveTarget(null)
      await loadPlans()
      await onChanged()
    } catch (e: any) {
      appToast.error(e?.message || '移除失败')
    } finally {
      setSaving(false)
    }
  }

  async function openAdjust(p: any) {
    setAdjustTarget(p)
    setAdjustScope('period')
    setAdjustGB(0)
    setMonthlyGB(p.periodic ? Math.round(((p.period_quota || 0) / GiB) * 100) / 100 : 0)
    setAdvanceMode(p.advance_override ?? -1)
    setResetLogs([])
    if (p.periodic && user?.id) {
      try {
        const key = p.queue_key || `pkg:${p.package_id}`
        const ids = new Set(plans.filter((x) => (x.queue_key || `pkg:${x.package_id}`) === key).map((x) => x.id))
        const all = await apiList(`/api/admin/users/${user.id}/period-resets`)
        setResetLogs(all.filter((r: any) => ids.has(r.bucket_id)).slice(0, 5))
      } catch {}
    }
  }

  async function saveAdjust() {
    if (!user?.id || !adjustTarget) return
    const key = adjustTarget.queue_key || `pkg:${adjustTarget.package_id}`
    setSaving(true)
    try {
      if (adjustTarget.periodic && adjustScope === 'monthly') {
        await apiPut(`/api/admin/users/${user.id}/plan-lines/monthly`, {
          queue_key: key,
          monthly_bytes: Math.round(monthlyGB * GiB),
        })
        appToast.success('每月流量已修改')
      } else {
        await apiPost(`/api/admin/users/${user.id}/plans/${adjustTarget.id}/traffic`, {
          delta_bytes: Math.round(adjustGB * GiB),
        })
        appToast.success(adjustGB >= 0 ? '已增加流量' : '已扣减流量')
      }
      setAdjustTarget(null)
      await loadPlans()
      await onChanged()
    } catch (e: any) {
      appToast.error(e?.message || '调整失败')
    } finally {
      setSaving(false)
    }
  }

  async function updateAdvance(mode: number) {
    if (!user?.id || !adjustTarget) return
    const key = adjustTarget.queue_key || `pkg:${adjustTarget.package_id}`
    setAdvanceMode(mode)
    setSaving(true)
    try {
      await apiPut(`/api/admin/users/${user.id}/plan-lines/advance`, { queue_key: key, mode })
      appToast.success('预支设置已保存')
      await loadPlans()
      await onChanged()
    } catch (e: any) {
      appToast.error(e?.message || '保存失败')
    } finally {
      setSaving(false)
    }
  }

  async function convertLine() {
    if (!user?.id || !adjustTarget) return
    const key = adjustTarget.queue_key || `pkg:${adjustTarget.package_id}`
    setSaving(true)
    try {
      await apiPost(`/api/admin/users/${user.id}/plan-lines/convert`, { queue_key: key })
      appToast.success('已改为按月重置')
      setConvertConfirm(false)
      setAdjustTarget(null)
      await loadPlans()
      await onChanged()
    } catch (e: any) {
      appToast.error(e?.message || '转换失败')
    } finally {
      setSaving(false)
    }
  }

  function renderPlanRow(p: any) {
    const meta = planStatusMeta(p)
    const statusPill: 'online' | 'info' | 'warning' | 'offline' =
      meta.tone === 'success'
        ? 'online'
        : meta.tone === 'warning'
          ? 'warning'
          : meta.tone === 'danger'
            ? 'offline'
            : 'info'
    return (
      <div
        key={p.id}
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface-secondary/40 px-3 py-2 text-xs"
      >
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-foreground">{p.name || `#${p.id}`}</span>
            <StatusPill status={statusPill} label={meta.label} />
            {p.periodic ? <span className="rounded bg-accent-soft px-1.5 py-0.5 text-[10px] text-accent">按月重置</span> : null}
          </div>
          <div className="text-muted">
            用量 {planUsageText(p, fmtBytes, (n) => (n <= 0 ? '不限' : fmtBytes(n)), fmtDate)} ·{' '}
            {p.expiry_at ? `到期 ${fmtDate(p.expiry_at)}` : '永久有效'}
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <Button size="sm" variant="outline" onPress={() => void openAdjust(p)}>
            <SlidersHorizontal className="h-3.5 w-3.5" />
            调流量
          </Button>
          <Button size="sm" variant="danger-soft" onPress={() => setRemoveTarget(p)}>
            <Trash2 className="h-3.5 w-3.5" />
            移除
          </Button>
        </div>
      </div>
    )
  }

  return (
    <>
      <Modal isOpen={open} onOpenChange={onOpenChange}>
        <Modal.Backdrop variant="blur">
          <Modal.Container size="lg" placement="center">
            <Modal.Dialog className="max-h-[88vh] overflow-hidden border border-border bg-overlay text-overlay-foreground shadow-overlay">
              <Modal.CloseTrigger />
              <Modal.Header className="border-b border-separator pb-3">
                <Modal.Heading className="text-base font-semibold">
                  套餐管理 · {user?.username || ''}
                </Modal.Heading>
              </Modal.Header>
              <Modal.Body className="space-y-4 overflow-y-auto py-4 text-xs">
                {loading ? (
                  <div className="flex justify-center py-10">
                    <Spinner />
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-3 gap-2.5 rounded-2xl border border-border bg-surface-secondary/50 p-3">
                      <div>
                        <div className="text-muted">可用流量</div>
                        <div className="text-sm font-bold text-foreground">
                          {(user?.traffic?.total || 0) > 0
                            ? `${fmtBytes(user.traffic.used)} / ${fmtBytes(user.traffic.total)}`
                            : '无可用额度'}
                        </div>
                      </div>
                      <div>
                        <div className="text-muted">生效 / 排队 / 结束</div>
                        <div className="text-sm font-bold text-foreground tabular-nums">
                          {counts.active} / {counts.queued} / {counts.finished}
                        </div>
                      </div>
                      <div>
                        <div className="text-muted">累计用量</div>
                        <div className="text-sm font-bold text-foreground tabular-nums">{fmtBytes(counts.totalUsed)}</div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1 rounded-full bg-surface-secondary p-0.5">
                        {(
                          [
                            ['all', '全部'],
                            ['active', '生效中'],
                            ['queued', '排队中'],
                            ['finished', '已结束'],
                          ] as const
                        ).map(([k, label]) => (
                          <button
                            key={k}
                            type="button"
                            onClick={() => setPlanFilter(k)}
                            className={`cursor-pointer rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                              planFilter === k ? 'bg-segment text-segment-foreground' : 'text-muted'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                      <label className="flex cursor-pointer items-center gap-1.5 text-muted">
                        <input
                          type="checkbox"
                          checked={aggregate}
                          onChange={(e) => setAggregate(e.target.checked)}
                        />
                        <span>聚合同套餐</span>
                      </label>
                    </div>

                    {visiblePlans.length === 0 ? (
                      <div className="py-6 text-center text-muted">
                        {plans.length ? '没有符合筛选的套餐' : '该用户暂无套餐'}
                      </div>
                    ) : aggregate ? (
                      <div className="space-y-2">
                        {groups.map((g) => {
                          const expanded = openGroups.has(g.key)
                          const pVal = g.availLimit > 0 ? pct(g.availUsed, g.availLimit) : 0
                          return (
                            <div key={g.key} className="rounded-xl border border-border bg-surface-secondary/35 p-3">
                              <button
                                type="button"
                                onClick={() =>
                                  setOpenGroups((prev) => {
                                    const next = new Set(prev)
                                    next.has(g.key) ? next.delete(g.key) : next.add(g.key)
                                    return next
                                  })
                                }
                                className="flex w-full cursor-pointer items-center justify-between gap-2 text-left"
                              >
                                <span className="flex items-center gap-1.5 font-semibold text-foreground">
                                  {expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                                  {g.name}
                                  <span className="text-[11px] font-normal text-muted">({g.items.length} 份)</span>
                                </span>
                                <span className="tabular-nums text-foreground">
                                  {g.availLimit > 0
                                    ? `${fmtBytes(g.availUsed)} / ${fmtBytes(g.availLimit)}`
                                    : g.queued
                                      ? '待启用'
                                      : '已结束'}
                                </span>
                              </button>
                              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface">
                                <div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, pVal)}%` }} />
                              </div>
                              {expanded ? (
                                <div className="mt-2.5 space-y-1.5">{g.items.map((item) => renderPlanRow(item))}</div>
                              ) : null}
                            </div>
                          )
                        })}
                      </div>
                    ) : (
                      <div className="space-y-2">{visiblePlans.map((item) => renderPlanRow(item))}</div>
                    )}

                    <div className="space-y-2 rounded-2xl border border-border bg-surface-secondary/40 p-3.5">
                      <div className="font-semibold text-foreground">分配套餐（不扣积分）</div>
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={assignPkgId}
                          onChange={(e) => setAssignPkgId(Number(e.target.value))}
                          className="h-9 min-w-[200px] flex-1 rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground"
                        >
                          <option value={0}>选择套餐…</option>
                          {pkgList.map((pkg) => (
                            <option key={pkg.id} value={pkg.id}>
                              {pkg.name} ({pkg.type})
                            </option>
                          ))}
                        </select>
                        {assignIsPlan ? (
                          <Input
                            type="number"
                            min={1}
                            max={Math.max(3650, ...dayChips, 0)}
                            value={String(assignDays)}
                            onChange={(e) => setAssignDays(Math.max(1, Number(e.target.value) || 1))}
                            className="w-24"
                          />
                        ) : null}
                        <Button
                          size="sm"
                          variant="primary"
                          isPending={saving}
                          isDisabled={!assignPkgId}
                          onPress={() => void handleAssign()}
                        >
                          {assignWillQueue ? '分配并排队' : '分配'}
                        </Button>
                      </div>
                      {dayChips.length ? (
                        <div className="flex flex-wrap items-center gap-1">
                          <span className="text-muted">快捷天数：</span>
                          {dayChips.map((d: number) => (
                            <button
                              key={d}
                              type="button"
                              onClick={() => setAssignDays(d)}
                              className={`cursor-pointer rounded-md px-2 py-0.5 text-[11px] ${
                                assignDays === d ? 'bg-accent-soft font-semibold text-accent' : 'text-muted hover:text-foreground'
                              }`}
                            >
                              {d} 天
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  </>
                )}
              </Modal.Body>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>

      {/* Adjust Slice Modal */}
      <Modal isOpen={Boolean(adjustTarget)} onOpenChange={(v) => !v && setAdjustTarget(null)}>
        <Modal.Backdrop variant="blur">
          <Modal.Container size="sm" placement="center">
            <Modal.Dialog className="border border-border bg-overlay text-overlay-foreground shadow-overlay">
              <Modal.CloseTrigger />
              <Modal.Header className="border-b border-separator pb-3">
                <Modal.Heading className="text-base font-semibold">调整流量 · {adjustTarget?.name || ''}</Modal.Heading>
              </Modal.Header>
              <Modal.Body className="space-y-3 py-4 text-xs">
                {adjustTarget?.periodic ? (
                  <div className="flex gap-1 rounded-full bg-surface-secondary p-0.5">
                    <button
                      type="button"
                      onClick={() => setAdjustScope('period')}
                      className={`flex-1 cursor-pointer rounded-full py-1 ${
                        adjustScope === 'period' ? 'bg-segment font-semibold text-segment-foreground' : 'text-muted'
                      }`}
                    >
                      只改本月
                    </button>
                    <button
                      type="button"
                      onClick={() => setAdjustScope('monthly')}
                      className={`flex-1 cursor-pointer rounded-full py-1 ${
                        adjustScope === 'monthly' ? 'bg-segment font-semibold text-segment-foreground' : 'text-muted'
                      }`}
                    >
                      改每月流量
                    </button>
                  </div>
                ) : null}

                {adjustTarget?.periodic && adjustScope === 'monthly' ? (
                  <div>
                    <label className="mb-1 block font-medium text-muted">每月流量 (GB)</label>
                    <Input
                      type="number"
                      min={0}
                      step="0.01"
                      value={String(monthlyGB)}
                      onChange={(e) => setMonthlyGB(Math.max(0, Number(e.target.value) || 0))}
                    />
                  </div>
                ) : (
                  <div>
                    <label className="mb-1 block font-medium text-muted">调整 (GB，正增负减)</label>
                    <Input
                      type="number"
                      step="0.1"
                      value={String(adjustGB)}
                      onChange={(e) => setAdjustGB(Number(e.target.value) || 0)}
                    />
                  </div>
                )}

                {adjustTarget && adjustTarget.kind === 'plan' && adjustTarget.package_id > 0 ? (
                  <div className="space-y-2 border-t border-separator pt-3">
                    {adjustTarget.periodic ? (
                      <>
                        <div className="flex items-center justify-between">
                          <span className="text-muted">允许预支下月流量</span>
                          <select
                            value={advanceMode}
                            disabled={saving}
                            onChange={(e) => void updateAdvance(Number(e.target.value))}
                            className="h-8 rounded-lg border border-field-border bg-field-background px-2 text-xs text-field-foreground"
                          >
                            <option value={-1}>跟随套餐设置</option>
                            <option value={1}>允许</option>
                            <option value={0}>不允许</option>
                          </select>
                        </div>
                        {resetLogs.length ? (
                          <div className="rounded-xl bg-surface-secondary/50 p-2 text-[11px] text-muted">
                            <div className="mb-1 font-semibold text-foreground">最近重置记录</div>
                            {resetLogs.map((r, i) => (
                              <div key={i}>
                                {fmtDateTime(r.reset_at)} · 用了 {fmtBytes(r.used)} / {fmtBytes(r.quota)}
                              </div>
                            ))}
                          </div>
                        ) : null}
                      </>
                    ) : (
                      <Button size="sm" variant="secondary" className="w-full" onPress={() => setConvertConfirm(true)}>
                        改为按月重置
                      </Button>
                    )}
                  </div>
                ) : null}
              </Modal.Body>
              <Modal.Footer className="flex justify-end gap-2 border-t border-separator pt-3">
                <Button size="sm" variant="secondary" onPress={() => setAdjustTarget(null)}>
                  取消
                </Button>
                <Button size="sm" variant="primary" isPending={saving} onPress={() => void saveAdjust()}>
                  保存调整
                </Button>
              </Modal.Footer>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>

      <ConfirmModal
        open={Boolean(removeTarget)}
        onOpenChange={(v) => !v && setRemoveTarget(null)}
        title={removeTarget?.kind === 'pool' ? '确认清空流量包' : '确认移除套餐'}
        description={`确定移除「${user?.username || ''}」的「${removeTarget?.name || ''}」吗？此操作不会退还积分，需要退款请前往订单历史。`}
        confirmText="确认移除"
        tone="danger"
        loading={saving}
        onConfirm={confirmRemove}
      />

      <ConfirmModal
        open={convertConfirm}
        onOpenChange={setConvertConfirm}
        title="改为按月重置"
        description="把这条订阅改为每 30 天重置一次（每月流量按原总流量均分），修改后无法还原。确定继续？"
        confirmText="确定修改"
        loading={saving}
        onConfirm={convertLine}
      />
    </>
  )
}
