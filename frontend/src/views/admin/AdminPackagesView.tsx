/**
 * [INPUT]: depends on react, Button/Card/Chip/Spinner from @heroui/react, ConfirmModal, BentoMetricCard, PackageFormModal, apiList/apiPost/apiDelete, fmtTotal, appToast
 * [OUTPUT]: exports AdminPackagesView (/admin/packages) catalog management page
 * [POS]: admin package CRUD, display order sorting, retire (prorated refund), enable, and deletion
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useCallback, useEffect, useState } from 'react'
import { Button, Card, Chip, Spinner } from '@heroui/react'
import { ArrowLeft, ArrowRight, Pencil, Plus, Trash2 } from 'lucide-react'
import { apiDelete, apiList, apiPost } from '@/api/client'
import { ConfirmModal } from '@/components/ConfirmModal'
import { BentoMetricCard } from '@/components/ui/ReuiBlocks'
import { appToast } from '@/components/ui/ToastProvider'
import { fmtTotal } from '@/utils/format'
import { monthlyOf, PackageFormModal } from './packages/PackageFormModal'

export function AdminPackagesView() {
  const [packages, setPackages] = useState<any[]>([])
  const [groups, setGroups] = useState<any[]>([])
  const [userGroups, setUserGroups] = useState<any[]>([])
  const [loading, setLoading] = useState(false)
  const [reordering, setReordering] = useState(false)

  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<any | null>(null)
  const [confirmState, setConfirmState] = useState<{ mode: 'retire' | 'delete'; pkg: any } | null>(null)
  const [confirmBusy, setConfirmBusy] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [pkgs, g, ug] = await Promise.all([
        apiList('/api/admin/packages'),
        apiList('/api/admin/node-groups').catch(() => []),
        apiList('/api/admin/user-groups').catch(() => []),
      ])
      setPackages(pkgs)
      setGroups(g)
      setUserGroups(ug)
    } catch (err: any) {
      appToast.error(`加载失败：${err?.message || '请稍后重试'}`)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  function userGroupNames(ids: number[]): string {
    return ids
      .map((id) => userGroups.find((g) => g.id === id)?.name)
      .filter(Boolean)
      .join('、')
  }

  function openForm(pkg?: any) {
    setEditing(pkg || null)
    setFormOpen(true)
  }

  async function movePackage(idx: number, dir: -1 | 1) {
    const target = idx + dir
    if (target < 0 || target >= packages.length || reordering) return
    const next = [...packages]
    const [moved] = next.splice(idx, 1)
    next.splice(target, 0, moved)
    setPackages(next)
    setReordering(true)
    try {
      await apiPost('/api/admin/packages/reorder', { ids: next.map((p) => p.id) })
    } catch (err: any) {
      appToast.error(err?.message || '排序失败')
      await load()
    } finally {
      setReordering(false)
    }
  }

  async function handleEnable(id: number) {
    try {
      await apiPost(`/api/admin/packages/${id}/enable`)
      appToast.success('已上架')
      await load()
    } catch (err: any) {
      appToast.error(err?.message || '上架失败')
    }
  }

  async function executeConfirm() {
    if (!confirmState) return
    setConfirmBusy(true)
    try {
      if (confirmState.mode === 'retire') {
        await apiPost(`/api/admin/packages/${confirmState.pkg.id}/retire`)
        appToast.success('已下架')
      } else {
        await apiDelete(`/api/admin/packages/${confirmState.pkg.id}`)
        appToast.success('已删除')
      }
      setConfirmState(null)
      await load()
    } catch (err: any) {
      appToast.error(err?.message || '操作失败')
    } finally {
      setConfirmBusy(false)
    }
  }

  const enabledCount = packages.filter((p) => p.enabled !== false).length
  const planCount = packages.filter((p) => p.type === 'plan').length
  const trafficCount = packages.filter((p) => p.type === 'traffic').length
  const exclusiveCount = packages.filter((p) => p.user_group_ids?.length).length

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-foreground">套餐管理</h1>
          <p className="mt-1 text-xs text-muted">商品规格、时长阶梯、库存、权限与上下架状态</p>
        </div>
        <Button size="sm" variant="primary" onPress={() => openForm()}>
          <Plus className="h-3.5 w-3.5" />
          创建套餐
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <BentoMetricCard label="全部套餐" value={String(packages.length)} />
        <BentoMetricCard label="正在上架" value={String(enabledCount)} badgeTone="success" badge="在售" />
        <BentoMetricCard label="订阅计划" value={String(planCount)} />
        <BentoMetricCard label="流量包" value={String(trafficCount)} sub={`专属 ${exclusiveCount} 个`} />
      </div>

      {loading ? (
        <div className="flex justify-center py-14">
          <Spinner />
        </div>
      ) : packages.length ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {packages.map((p, idx) => (
            <Card
              key={p.id}
              className="flex flex-col rounded-[20px] border border-border bg-surface p-4 shadow-surface"
            >
              <div className="flex items-start justify-between gap-2">
                <h3 className="text-sm font-bold text-foreground">{p.name || '—'}</h3>
                <div className="flex shrink-0 items-center gap-1.5">
                  {p.user_group_ids?.length ? (
                    <Chip size="sm" variant="soft" color="warning">
                      专属
                    </Chip>
                  ) : null}
                  <Chip size="sm" variant="soft" color={p.enabled !== false ? 'success' : 'default'}>
                    {p.enabled !== false ? '上架' : '下架'}
                  </Chip>
                </div>
              </div>

              <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                <Chip size="sm" variant="soft" color={p.type === 'traffic' ? 'accent' : 'success'}>
                  {p.type === 'traffic' ? '流量' : '计划'}
                </Chip>
                <span>
                  积分 <strong className="text-foreground tabular-nums">{p.price_points}</strong>
                </span>
                <span>
                  库存 <strong className="text-foreground tabular-nums">{p.stock < 0 ? '不限' : p.stock}</strong>
                </span>
                <span>
                  订阅 <strong className="text-foreground tabular-nums">{p.subscribers || 0}</strong>
                </span>
              </div>

              <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
                {p.type === 'plan' && p.monthly_reset ? (
                  <span>
                    每月 <strong className="text-foreground">{fmtTotal(monthlyOf(p))}</strong>，每 30 天重置
                  </span>
                ) : (
                  <span>{fmtTotal(p.traffic_bytes)}</span>
                )}
                {p.duration_days ? <span>{p.duration_days}天</span> : null}
                {p.type === 'plan' && p.monthly_reset && p.allow_advance ? <span>可预支</span> : null}
                {p.type === 'plan' && p.queue_key ? (
                  <span>
                    续期组 <strong className="text-foreground">{p.queue_key}</strong>
                  </span>
                ) : null}
              </div>

              {p.options?.length > 1 ? (
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {p.options.map((o: any, i: number) => (
                    <span
                      key={o.days}
                      className={`rounded-full border border-border bg-surface-secondary px-2 py-0.5 text-[11px] tabular-nums ${
                        i === 0 ? 'font-semibold text-foreground' : 'text-muted'
                      }`}
                    >
                      {o.days}天 · {o.price_points}分 ·{' '}
                      {p.monthly_reset ? `每月 ${fmtTotal(monthlyOf(p, o))}` : fmtTotal(o.traffic_bytes)}
                    </span>
                  ))}
                </div>
              ) : null}

              {p.user_group_ids?.length ? (
                <div className="mt-2 text-[11px] text-muted">
                  仅限 <strong className="text-foreground">{userGroupNames(p.user_group_ids)}</strong> 购买
                </div>
              ) : null}

              {p.description ? <p className="mt-2 text-xs text-muted">{p.description}</p> : null}

              {p.highlights?.length ? (
                <div className="mt-2 flex flex-wrap gap-x-2.5 gap-y-1 text-[11px] text-muted">
                  {p.highlights.map((h: string, i: number) => (
                    <span key={i}>✓ {h}</span>
                  ))}
                </div>
              ) : null}

              <div className="mt-auto flex flex-wrap items-center gap-1.5 border-t border-separator pt-3">
                <Button
                  isIconOnly
                  size="sm"
                  variant="ghost"
                  className="h-7 w-7 min-w-7"
                  isDisabled={idx === 0 || reordering}
                  aria-label="前移"
                  onPress={() => void movePackage(idx, -1)}
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                </Button>
                <Button
                  isIconOnly
                  size="sm"
                  variant="ghost"
                  className="h-7 w-7 min-w-7"
                  isDisabled={idx === packages.length - 1 || reordering}
                  aria-label="后移"
                  onPress={() => void movePackage(idx, 1)}
                >
                  <ArrowRight className="h-3.5 w-3.5" />
                </Button>
                <Button size="sm" variant="secondary" className="h-7 px-2.5 text-xs" onPress={() => openForm(p)}>
                  <Pencil className="h-3 w-3" />
                  编辑
                </Button>
                {p.enabled !== false ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-2.5 text-xs text-warning"
                    onPress={() => setConfirmState({ mode: 'retire', pkg: p })}
                  >
                    下架
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-2.5 text-xs text-success"
                    onPress={() => void handleEnable(p.id)}
                  >
                    上架
                  </Button>
                )}
                <Button
                  isIconOnly
                  size="sm"
                  variant="ghost"
                  className="ml-auto h-7 w-7 min-w-7 text-danger"
                  aria-label="删除"
                  onPress={() => setConfirmState({ mode: 'delete', pkg: p })}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <div className="rounded-2xl border border-border bg-surface p-10 text-center shadow-surface">
          <div className="text-xs text-muted">下一步：创建套餐并绑定包含节点的分组，再上架给用户</div>
          <div className="mt-3">
            <Button size="sm" variant="primary" onPress={() => openForm()}>
              创建套餐
            </Button>
          </div>
        </div>
      )}

      <PackageFormModal
        open={formOpen}
        editing={editing}
        groups={groups}
        userGroups={userGroups}
        onOpenChange={setFormOpen}
        onSaved={load}
      />

      <ConfirmModal
        open={confirmState !== null}
        onOpenChange={(v) => !v && setConfirmState(null)}
        title={confirmState?.mode === 'retire' ? '确认下架套餐' : '确认删除套餐'}
        confirmText={confirmState?.mode === 'retire' ? '下架' : '删除'}
        tone={confirmState?.mode === 'retire' ? 'warning' : 'danger'}
        loading={confirmBusy}
        onConfirm={executeConfirm}
        description={
          confirmState
            ? confirmState.mode === 'retire'
              ? (confirmState.pkg.subscribers || 0) > 0
                ? `「${confirmState.pkg.name}」当前有 ${confirmState.pkg.subscribers} 位用户持有。下架会按剩余流量/时间比例给他们退款并清空该套餐，操作不可撤销。确定继续？`
                : `确定下架「${confirmState.pkg.name}」？下架后不可购买（如仍有持有者会被退款并清空）。`
              : `确定永久删除「${confirmState.pkg.name}」？该操作不可撤销。若仍有用户持有，请先下架。`
            : ''
        }
      />
    </div>
  )
}
