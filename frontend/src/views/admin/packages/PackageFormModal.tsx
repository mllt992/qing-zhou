/**
 * [INPUT]: depends on react, Button/Modal from @heroui/react, lucide-react, apiPost/apiPut, appToast
 * [OUTPUT]: exports PackageFormModal component for creating and editing subscription/traffic packages
 * [POS]: isolated modal form keeping AdminPackagesView concise and maintainable
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useEffect, useState } from 'react'
import { Button, Modal } from '@heroui/react'
import { Plus, Trash2 } from 'lucide-react'
import { apiPost, apiPut } from '@/api/client'
import { appToast } from '@/components/ui/ToastProvider'

const GB = 1024 * 1024 * 1024
const QUICK_DAYS = [7, 30, 90, 180, 365]

function periodsOf(days: number): number {
  return Math.max(1, Math.ceil((days || 0) / 30))
}

export function monthlyOf(p: any, o?: any): number {
  const src = o || p
  if (src.monthly_bytes > 0) return src.monthly_bytes
  return Math.floor((src.traffic_bytes || 0) / periodsOf(o ? o.days : p.duration_days))
}

interface OptRow {
  days: number
  traffic_gb: number
  price: number
}

function optRowsOf(pkg?: any): OptRow[] {
  const opts = Array.isArray(pkg?.options) ? pkg.options : []
  const monthly = !pkg || Boolean(pkg.monthly_reset)
  const gb = (bytes: number) => Math.round((bytes / GB) * 100) / 100
  if (opts.length) {
    return opts.map((o: any) => ({
      days: Number(o.days) || 30,
      traffic_gb: gb(monthly ? monthlyOf(pkg, o) : o.traffic_bytes || 0),
      price: Number(o.price_points) || 0,
    }))
  }
  return [
    {
      days: Number(pkg?.duration_days) || 30,
      traffic_gb: pkg ? gb(monthly ? monthlyOf(pkg) : pkg.traffic_bytes || 0) : 100,
      price: pkg?.price_points ?? 100,
    },
  ]
}

function toggleNumericId(list: number[], id: number): number[] {
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id]
}

export interface PackageFormModalProps {
  open: boolean
  editing: any | null
  groups: any[]
  userGroups: any[]
  onOpenChange: (open: boolean) => void
  onSaved: () => Promise<void>
}

export function PackageFormModal({
  open,
  editing,
  groups,
  userGroups,
  onOpenChange,
  onSaved,
}: PackageFormModalProps) {
  const [saving, setSaving] = useState(false)
  const [name, setName] = useState('')
  const [pkgType, setPkgType] = useState<'traffic' | 'plan'>('traffic')
  const [queueKey, setQueueKey] = useState('')
  const [description, setDescription] = useState('')
  const [highlights, setHighlights] = useState<string[]>([])
  const [trafficGb, setTrafficGb] = useState(100)
  const [days, setDays] = useState(30)
  const [price, setPrice] = useState(100)
  const [stock, setStock] = useState(-1)
  const [options, setOptions] = useState<OptRow[]>([{ days: 30, traffic_gb: 100, price: 100 }])
  const [groupIds, setGroupIds] = useState<number[]>([])
  const [userGroupIds, setUserGroupIds] = useState<number[]>([])
  const [monthlyReset, setMonthlyReset] = useState(true)
  const [allowAdvance, setAllowAdvance] = useState(false)

  useEffect(() => {
    if (!open) return
    if (editing) {
      setName(editing.name || '')
      setPkgType(editing.type === 'plan' ? 'plan' : 'traffic')
      setQueueKey(editing.queue_key || '')
      setDescription(editing.description || '')
      setHighlights(Array.isArray(editing.highlights) ? [...editing.highlights] : [])
      setTrafficGb((editing.traffic_bytes || 0) / GB)
      setDays(editing.duration_days || 0)
      setPrice(editing.price_points || 0)
      setStock(editing.stock ?? -1)
      setOptions(optRowsOf(editing))
      setGroupIds(Array.isArray(editing.group_ids) ? [...editing.group_ids] : [])
      setUserGroupIds(Array.isArray(editing.user_group_ids) ? [...editing.user_group_ids] : [])
      setMonthlyReset(editing.type === 'plan' ? Boolean(editing.monthly_reset) : true)
      setAllowAdvance(Boolean(editing.allow_advance))
    } else {
      setName('')
      setPkgType('traffic')
      setQueueKey('')
      setDescription('')
      setHighlights([])
      setTrafficGb(100)
      setDays(30)
      setPrice(100)
      setStock(-1)
      setOptions(optRowsOf())
      setGroupIds([])
      setUserGroupIds([])
      setMonthlyReset(true)
      setAllowAdvance(false)
    }
  }, [open, editing])

  function addOption(presetDays?: number) {
    if (options.length >= 8) return
    const first = options[0]
    if (presetDays && first?.days) {
      const k = presetDays / first.days
      setOptions((prev) => [
        ...prev,
        {
          days: presetDays,
          traffic_gb: monthlyReset ? first.traffic_gb : Math.round((first.traffic_gb || 0) * k * 100) / 100,
          price: Math.round((first.price || 0) * k),
        },
      ])
    } else {
      setOptions((prev) => [
        ...prev,
        { days: presetDays || 30, traffic_gb: first?.traffic_gb ?? 100, price: first?.price ?? 0 },
      ])
    }
  }

  async function handleSave() {
    setSaving(true)
    try {
      const isPlan = pkgType === 'plan'
      const opts = isPlan
        ? options.map((o) => {
            const gbBytes = Math.round((o.traffic_gb || 0) * GB)
            return monthlyReset
              ? {
                  days: o.days || 0,
                  price_points: o.price || 0,
                  monthly_bytes: gbBytes,
                  traffic_bytes: gbBytes * periodsOf(o.days || 0),
                }
              : {
                  days: o.days || 0,
                  price_points: o.price || 0,
                  traffic_bytes: gbBytes,
                }
          })
        : []
      const first = opts[0] as any
      const body = {
        name,
        type: pkgType,
        queue_key: isPlan ? queueKey : '',
        description,
        highlights: highlights.map((h) => h.trim()).filter(Boolean),
        stock,
        group_ids: groupIds,
        user_group_ids: userGroupIds,
        options: opts.length > 1 ? opts : [],
        traffic_bytes: isPlan ? first?.traffic_bytes || 0 : Math.round(trafficGb * GB),
        duration_days: isPlan ? first?.days || 0 : days,
        price_points: isPlan ? first?.price_points || 0 : price,
        monthly_reset: isPlan && monthlyReset,
        monthly_bytes: isPlan && monthlyReset ? first?.monthly_bytes || 0 : 0,
        allow_advance: isPlan && monthlyReset && allowAdvance,
      }
      if (editing) await apiPut(`/api/admin/packages/${editing.id}`, body)
      else await apiPost('/api/admin/packages', body)
      appToast.success('保存成功')
      onOpenChange(false)
      await onSaved()
    } catch (err: any) {
      appToast.error(err?.message || '保存失败')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal isOpen={open} onOpenChange={(v) => !saving && onOpenChange(v)}>
      <Modal.Backdrop variant="blur">
        <Modal.Container size="lg" placement="center" className="sm:w-full">
          <Modal.Dialog className="max-h-[90vh] w-full max-w-2xl overflow-hidden border border-border bg-overlay text-overlay-foreground shadow-overlay">
            <Modal.CloseTrigger />
            <Modal.Header className="border-b border-separator pb-3 pr-8">
              <Modal.Heading className="text-base font-semibold text-foreground">
                {editing ? '编辑套餐' : '创建套餐'}
              </Modal.Heading>
            </Modal.Header>

            <Modal.Body className="min-h-0 flex-1 space-y-3.5 overflow-x-hidden overflow-y-auto py-4 pr-1 text-xs">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-medium text-muted">名称</label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="套餐名称"
                    className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">类型</label>
                  <select
                    value={pkgType}
                    onChange={(e) => setPkgType(e.target.value as 'traffic' | 'plan')}
                    className="h-9 w-full rounded-xl border border-field-border bg-field-background px-2.5 text-xs text-field-foreground outline-none focus:border-accent"
                  >
                    <option value="traffic">流量包</option>
                    <option value="plan">订阅计划</option>
                  </select>
                </div>
              </div>

              {pkgType === 'plan' ? (
                <div>
                  <label className="mb-1 block font-medium text-muted">续期组</label>
                  <input
                    type="text"
                    value={queueKey}
                    onChange={(e) => setQueueKey(e.target.value)}
                    placeholder="留空 = 仅与当前套餐续期排队"
                    className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground outline-none focus:border-accent"
                  />
                  <p className="mt-1 text-[11px] text-muted">
                    两个套餐填写相同续期组时互相排队；不同组立即生效。仅限字母、数字、点、下划线和短横线。
                  </p>
                </div>
              ) : null}

              <div>
                <label className="mb-1 block font-medium text-muted">描述</label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="套餐一句话说明"
                  className="w-full rounded-xl border border-field-border bg-field-background px-3 py-2 text-xs text-field-foreground outline-none focus:border-accent"
                />
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="font-medium text-muted">亮点（最多 8 条）</label>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-[11px]"
                    isDisabled={highlights.length >= 8}
                    onPress={() => setHighlights((h) => [...h, ''])}
                  >
                    <Plus className="h-3 w-3" />
                    添加卖点
                  </Button>
                </div>
                <div className="space-y-1.5">
                  {highlights.map((item, idx) => (
                    <div key={idx} className="flex gap-1.5">
                      <input
                        type="text"
                        value={item}
                        onChange={(e) =>
                          setHighlights((prev) => prev.map((v, i) => (i === idx ? e.target.value : v)))
                        }
                        placeholder="如：全球 50+ 节点 / 不限速"
                        className="h-8 min-w-0 flex-1 rounded-lg border border-field-border bg-field-background px-2.5 text-xs text-field-foreground outline-none focus:border-accent"
                      />
                      <Button
                        isIconOnly
                        size="sm"
                        variant="ghost"
                        className="h-8 w-8 min-w-8 text-danger"
                        onPress={() => setHighlights((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  ))}
                </div>
              </div>

              {pkgType === 'plan' ? (
                <div className="space-y-2.5 rounded-xl border border-separator bg-surface-secondary/50 p-3">
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-foreground">
                    <input
                      type="checkbox"
                      checked={monthlyReset}
                      onChange={(e) => setMonthlyReset(e.target.checked)}
                      className="h-4 w-4 rounded border-field-border accent-[var(--accent)]"
                    />
                    每 30 天重置一次流量（关闭则整个有效期共用一份流量）
                  </label>
                  {monthlyReset ? (
                    <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-foreground">
                      <input
                        type="checkbox"
                        checked={allowAdvance}
                        onChange={(e) => setAllowAdvance(e.target.checked)}
                        className="h-4 w-4 rounded border-field-border accent-[var(--accent)]"
                      />
                      允许预支下月流量（本月用完可提前消耗下期额度）
                    </label>
                  ) : null}

                  <div className="pt-1">
                    <div className="mb-1.5 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_32px] gap-1.5 text-[11px] text-muted">
                      <span>天数</span>
                      <span>{monthlyReset ? '每月流量 (GB)' : '流量 (GB)'}</span>
                      <span>积分</span>
                      <span />
                    </div>
                    <div className="space-y-1.5">
                      {options.map((o, idx) => (
                        <div key={idx} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_32px] items-center gap-1.5">
                          <input
                            type="number"
                            min={1}
                            value={o.days}
                            onChange={(e) =>
                              setOptions((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, days: Number(e.target.value) || 0 } : r)),
                              )
                            }
                            className="h-8 w-full min-w-0 rounded-lg border border-field-border bg-field-background px-2 text-xs text-field-foreground outline-none focus:border-accent"
                          />
                          <input
                            type="number"
                            min={0.01}
                            step="0.1"
                            value={o.traffic_gb}
                            onChange={(e) =>
                              setOptions((prev) =>
                                prev.map((r, i) =>
                                  i === idx ? { ...r, traffic_gb: Number(e.target.value) || 0 } : r,
                                ),
                              )
                            }
                            className="h-8 w-full min-w-0 rounded-lg border border-field-border bg-field-background px-2 text-xs text-field-foreground outline-none focus:border-accent"
                          />
                          <input
                            type="number"
                            min={0}
                            value={o.price}
                            onChange={(e) =>
                              setOptions((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, price: Number(e.target.value) || 0 } : r)),
                              )
                            }
                            className="h-8 w-full min-w-0 rounded-lg border border-field-border bg-field-background px-2 text-xs text-field-foreground outline-none focus:border-accent"
                          />
                          <Button
                            isIconOnly
                            size="sm"
                            variant="ghost"
                            className="h-8 w-8 min-w-8"
                            isDisabled={options.length <= 1}
                            onPress={() => setOptions((prev) => prev.filter((_, i) => i !== idx))}
                          >
                            ✕
                          </Button>
                        </div>
                      ))}
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-[11px]"
                        isDisabled={options.length >= 8}
                        onPress={() => addOption()}
                      >
                        + 添加时长
                      </Button>
                      <span className="text-[11px] text-muted">快捷：</span>
                      {QUICK_DAYS.map((d) => (
                        <Button
                          key={d}
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-[11px]"
                          isDisabled={options.length >= 8 || options.some((o) => o.days === d)}
                          onPress={() => addOption(d)}
                        >
                          {d}天
                        </Button>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-2">
                  <div className="min-w-0">
                    <label className="mb-1 block font-medium text-muted">流量 (GB)</label>
                    <input
                      type="number"
                      min={0.01}
                      step="0.1"
                      value={trafficGb}
                      onChange={(e) => setTrafficGb(Number(e.target.value) || 0)}
                      className="h-9 w-full min-w-0 rounded-xl border border-field-border bg-field-background px-2.5 text-xs text-field-foreground outline-none focus:border-accent"
                    />
                  </div>
                  <div className="min-w-0">
                    <label className="mb-1 block font-medium text-muted">天数</label>
                    <input
                      type="number"
                      min={0}
                      value={days}
                      onChange={(e) => setDays(Number(e.target.value) || 0)}
                      className="h-9 w-full min-w-0 rounded-xl border border-field-border bg-field-background px-2.5 text-xs text-field-foreground outline-none focus:border-accent"
                    />
                  </div>
                  <div className="min-w-0">
                    <label className="mb-1 block font-medium text-muted">积分</label>
                    <input
                      type="number"
                      min={0}
                      value={price}
                      onChange={(e) => setPrice(Number(e.target.value) || 0)}
                      className="h-9 w-full min-w-0 rounded-xl border border-field-border bg-field-background px-2.5 text-xs text-field-foreground outline-none focus:border-accent"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="mb-1 block font-medium text-muted">库存（-1 表示不限）</label>
                <input
                  type="number"
                  min={-1}
                  value={stock}
                  onChange={(e) => setStock(Number(e.target.value))}
                  className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground outline-none focus:border-accent"
                />
              </div>

              {pkgType === 'plan' ? (
                <div>
                  <label className="mb-1.5 block font-medium text-muted">节点分组（购买后可用的节点组）</label>
                  {groups.length ? (
                    <div className="flex flex-wrap gap-1.5">
                      {groups.map((g) => {
                        const active = groupIds.includes(g.id)
                        return (
                          <button
                            key={g.id}
                            type="button"
                            onClick={() => setGroupIds((prev) => toggleNumericId(prev, g.id))}
                            className={`cursor-pointer rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                              active
                                ? 'border-accent bg-accent/15 text-accent'
                                : 'border-border bg-surface-secondary text-muted hover:text-foreground'
                            }`}
                          >
                            {g.name}
                          </button>
                        )
                      })}
                    </div>
                  ) : (
                    <p className="text-[11px] text-muted">暂无节点分组</p>
                  )}
                </div>
              ) : null}

              <div>
                <label className="mb-1.5 block font-medium text-muted">可购买用户组（留空 = 所有人可买）</label>
                {userGroups.length ? (
                  <div className="flex flex-wrap gap-1.5">
                    {userGroups.map((ug) => {
                      const active = userGroupIds.includes(ug.id)
                      return (
                        <button
                          key={ug.id}
                          type="button"
                          onClick={() => setUserGroupIds((prev) => toggleNumericId(prev, ug.id))}
                          className={`cursor-pointer rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                            active
                              ? 'border-warning bg-warning/15 text-warning'
                              : 'border-border bg-surface-secondary text-muted hover:text-foreground'
                          }`}
                        >
                          {ug.name}
                        </button>
                      )
                    })}
                  </div>
                ) : (
                  <p className="text-[11px] text-muted">暂无用户组，当前对所有用户公开</p>
                )}
              </div>
            </Modal.Body>

            <Modal.Footer className="flex justify-end gap-2 border-t border-separator pt-3">
              <Button size="sm" variant="secondary" isDisabled={saving} onPress={() => onOpenChange(false)}>
                取消
              </Button>
              <Button size="sm" variant="primary" isPending={saving} onPress={() => void handleSave()}>
                {saving ? '保存中...' : '保存'}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  )
}
