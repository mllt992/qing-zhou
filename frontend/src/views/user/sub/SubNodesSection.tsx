/**
 * [INPUT]: depends on react, Button/Chip/Spinner from @heroui/react, lucide-react, apiList/apiPost, SectionCard, appToast, sortPlans
 * [OUTPUT]: exports SubNodesSection component with search, protocol filter, ping test, topology hops, and per-plan/bulk toggles
 * [POS]: renders user's available proxy nodes grouped by plan ownership inside UserSubView
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useMemo, useState, type Dispatch, type SetStateAction } from 'react'
import { Button, Chip, Spinner } from '@heroui/react'
import { Activity, Globe, Search } from 'lucide-react'
import { apiList, apiPost } from '@/api/client'
import { SectionCard } from '@/components/ui/ReuiBlocks'
import { appToast } from '@/components/ui/ToastProvider'
import { sortPlans } from './SubPlansSection'

function latencyTone(ms: number): string {
  if (ms < 0) return 'text-muted'
  if (ms < 150) return 'text-success'
  if (ms < 400) return 'text-warning'
  return 'text-danger'
}

const HOP_STYLES: Record<string, string> = {
  entry: 'bg-sky-500/15 text-sky-400',
  relay: 'bg-violet-500/15 text-violet-400',
  egress: 'bg-amber-500/15 text-amber-400',
  ext: 'bg-surface-tertiary text-muted',
}

function TopoChain({ node }: { node: any }) {
  const hops: any[] = node.topo?.hops || []
  const warn: string | undefined = node.topo?.warn
  return (
    <div className="flex flex-wrap items-center gap-1.5 leading-relaxed">
      {!hops.length ? (
        <span className="inline-flex items-center gap-1 rounded-md bg-surface-tertiary px-2 py-0.5 text-[11px] text-muted">
          <strong className="font-semibold text-foreground">外部节点</strong>
          {node.protocol ? <span className="text-[10px] opacity-75">{String(node.protocol).toUpperCase()}</span> : null}
        </span>
      ) : (
        hops.map((hp, i) => (
          <span key={i} className="inline-flex items-center gap-1.5">
            {i > 0 ? (
              <span className="text-[11px] text-muted">{hp.kind === 'egress' ? '⇢ 出口 ⇢' : '⇢ 中转 ⇢'}</span>
            ) : null}
            <span
              title={hp.location || undefined}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] whitespace-nowrap ${
                HOP_STYLES[hp.kind] || HOP_STYLES.ext
              }`}
            >
              <strong className="font-semibold">{hp.name}</strong>
              {hp.protocol ? (
                <span className="text-[10px] opacity-75">{String(hp.protocol).toUpperCase()}</span>
              ) : null}
            </span>
          </span>
        ))
      )}

      {warn ? (
        <span className="text-[11px] font-semibold text-danger">
          {warn === 'egress' ? '⇢ 出口已失效 ⇢' : '⇢ 落地已失效 ⇢'}
        </span>
      ) : (
        <span className="text-[11px] text-muted">→</span>
      )}
      <span className="inline-flex items-center gap-1 text-[11px] text-muted whitespace-nowrap">
        <Globe className="h-3 w-3" />
        互联网
      </span>
    </div>
  )
}

export interface SubNodesSectionProps {
  nodes: any[]
  plans: any[]
  loading: boolean
  onNodesChange: Dispatch<SetStateAction<any[]>>
}

export function SubNodesSection({ nodes, plans, loading, onNodesChange }: SubNodesSectionProps) {
  const [search, setSearch] = useState('')
  const [protoFilter, setProtoFilter] = useState('')
  const [pinging, setPinging] = useState(false)
  const [selectedByPlan, setSelectedByPlan] = useState<Record<string, string[]>>({})

  const sortedPlans = useMemo(() => sortPlans(plans), [plans])

  const protoOptions = useMemo(() => {
    return Array.from(new Set(nodes.map((n) => n.protocol).filter(Boolean))).map(String)
  }, [nodes])

  const filteredNodes = useMemo(() => {
    const q = search.trim().toLowerCase()
    return nodes.filter((n) => {
      if (protoFilter && n.protocol !== protoFilter) return false
      if (!q) return true
      const fields = [n.name, n.server, ...(n.topo?.hops || []).flatMap((h: any) => [h.name, h.location])]
      return fields.some((s) => typeof s === 'string' && s.toLowerCase().includes(q))
    })
  }, [nodes, search, protoFilter])

  const nodeGroups = useMemo(() => {
    const order = new Map<string, number>()
    sortedPlans.forEach((p, i) => order.set(String(p.id), i))
    const byPlan = new Map<string, { planId: string; planName: string; nodes: any[]; offCount: number }>()
    for (const n of filteredNodes) {
      const refs = n.plans?.length ? n.plans : [{ id: 0, name: '未归属套餐' }]
      for (const ref of refs) {
        const id = String(ref.id)
        let g = byPlan.get(id)
        if (!g) {
          g = { planId: id, planName: ref.name, nodes: [], offCount: 0 }
          byPlan.set(id, g)
        }
        g.nodes.push(n)
        if (n.disabled) g.offCount++
      }
    }
    return [...byPlan.values()].sort(
      (a, b) => (order.get(a.planId) ?? Number.MAX_SAFE_INTEGER) - (order.get(b.planId) ?? Number.MAX_SAFE_INTEGER),
    )
  }, [filteredNodes, sortedPlans])

  const selectedKeys = useMemo(
    () => Array.from(new Set(Object.values(selectedByPlan).flat())),
    [selectedByPlan],
  )

  function toggleSelectNode(planId: string, key: string, checked: boolean) {
    setSelectedByPlan((prev) => {
      const cur = prev[planId] || []
      const next = checked ? Array.from(new Set([...cur, key])) : cur.filter((k) => k !== key)
      return { ...prev, [planId]: next }
    })
  }

  function toggleSelectGroup(planId: string, groupNodes: any[], checked: boolean) {
    setSelectedByPlan((prev) => ({
      ...prev,
      [planId]: checked ? groupNodes.map((n) => n.key) : [],
    }))
  }

  async function toggleNode(node: any) {
    const newDisabled = !node.disabled
    try {
      await apiPost('/api/user/nodes/toggle', { key: node.key, disabled: newDisabled })
      onNodesChange((prev) => prev.map((n) => (n.key === node.key ? { ...n, disabled: newDisabled } : n)))
    } catch (err: any) {
      appToast.error(err?.message || '操作失败')
    }
  }

  async function handlePing() {
    setPinging(true)
    try {
      const data = await apiList<any>('/api/user/nodes/ping')
      const m = new Map(data.map((d) => [d.key, d.latency]))
      onNodesChange((prev) => prev.map((n) => ({ ...n, latency: m.get(n.key) ?? null })))
      appToast.success('测速完成')
    } catch (err: any) {
      appToast.error(err?.message || '测速失败')
    } finally {
      setPinging(false)
    }
  }

  async function applyBulk(keys: string[], enable: boolean) {
    if (!keys.length) return
    const body = enable ? { enable: keys, disable: [] } : { enable: [], disable: keys }
    await apiPost('/api/user/nodes/bulk', body)
    const set = new Set(keys)
    onNodesChange((prev) => prev.map((n) => (set.has(n.key) ? { ...n, disabled: !enable } : n)))
  }

  async function handleBulk(enable: boolean) {
    try {
      await applyBulk(selectedKeys, enable)
      setSelectedByPlan({})
      appToast.success(enable ? '已批量启用' : '已批量禁用')
    } catch (err: any) {
      appToast.error(err?.message || '批量操作失败')
    }
  }

  async function handlePlanToggle(planName: string, groupNodes: any[], enable: boolean) {
    try {
      await applyBulk(
        groupNodes.map((n) => n.key),
        enable,
      )
      appToast.success(`「${planName}」已全部${enable ? '启用' : '禁用'}`)
    } catch (err: any) {
      appToast.error(err?.message || '操作失败')
    }
  }

  async function handleToggleAll(enable: boolean) {
    try {
      await apiPost(enable ? '/api/user/nodes/enable-all' : '/api/user/nodes/disable-all')
      onNodesChange(nodes.map((n) => ({ ...n, disabled: !enable })))
      appToast.success(enable ? '已全部启用' : '已全部禁用')
    } catch (err: any) {
      appToast.error(err?.message || '操作失败')
    }
  }

  return (
    <SectionCard
      title="节点列表"
      extra={
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索节点 / 线路"
              className="h-8 w-40 rounded-xl border border-field-border bg-field-background pr-2.5 pl-8 text-xs text-field-foreground outline-none focus:border-accent"
            />
          </div>
          <select
            aria-label="协议筛选"
            value={protoFilter}
            onChange={(e) => setProtoFilter(e.target.value)}
            className="h-8 rounded-xl border border-field-border bg-field-background px-2.5 text-xs text-field-foreground outline-none focus:border-accent"
          >
            <option value="">全部协议</option>
            {protoOptions.map((proto) => (
              <option key={proto} value={proto}>
                {proto.toUpperCase()}
              </option>
            ))}
          </select>
          <Button size="sm" variant="secondary" className="h-8" isPending={pinging} onPress={() => void handlePing()}>
            <Activity className="h-3.5 w-3.5" />
            {pinging ? '测速中' : '测速'}
          </Button>
          <Button size="sm" variant="outline" className="h-8" onPress={() => void handleToggleAll(true)}>
            全启用
          </Button>
          <Button size="sm" variant="outline" className="h-8" onPress={() => void handleToggleAll(false)}>
            全禁用
          </Button>
        </div>
      }
    >
      {loading ? (
        <div className="flex justify-center py-10">
          <Spinner />
        </div>
      ) : nodeGroups.length ? (
        <div className="space-y-5">
          {nodeGroups.map((g) => {
            const selectedInPlan = selectedByPlan[g.planId] || []
            const allChecked = g.nodes.length > 0 && g.nodes.every((n) => selectedInPlan.includes(n.key))
            return (
              <div key={g.planId} className="space-y-2">
                <div className="flex flex-wrap items-center gap-2 px-1">
                  <span className="text-xs font-semibold text-foreground">{g.planName}</span>
                  <span className="text-[11px] text-muted">
                    {g.nodes.length} 个节点{g.offCount ? ` · ${g.offCount} 个禁用` : ''}
                  </span>
                  <div className="ml-auto flex items-center gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs"
                      onPress={() => void handlePlanToggle(g.planName, g.nodes, true)}
                    >
                      全启用
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs"
                      onPress={() => void handlePlanToggle(g.planName, g.nodes, false)}
                    >
                      全禁用
                    </Button>
                  </div>
                </div>

                <div className="overflow-x-auto rounded-2xl border border-separator">
                  <table className="w-full min-w-[680px] border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-separator bg-surface-secondary/75 text-left text-[11px] text-muted">
                        <th className="w-9 px-3 py-2.5">
                          <input
                            type="checkbox"
                            checked={allChecked}
                            onChange={(e) => toggleSelectGroup(g.planId, g.nodes, e.target.checked)}
                            aria-label={`全选 ${g.planName}`}
                            className="h-3.5 w-3.5 rounded border-field-border accent-[var(--accent)]"
                          />
                        </th>
                        <th className="w-40 px-3 py-2.5 font-medium">节点</th>
                        <th className="px-3 py-2.5 font-medium">线路</th>
                        <th className="w-20 px-3 py-2.5 font-medium">延迟</th>
                        <th className="w-20 px-3 py-2.5 font-medium">状态</th>
                        <th className="w-20 px-3 py-2.5 text-right font-medium">操作</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-separator">
                      {g.nodes.map((n) => (
                        <tr key={n.key} className="hover:bg-surface-secondary/45">
                          <td className="px-3 py-2.5">
                            <input
                              type="checkbox"
                              checked={selectedInPlan.includes(n.key)}
                              onChange={(e) => toggleSelectNode(g.planId, n.key, e.target.checked)}
                              aria-label={`选择 ${n.name}`}
                              className="h-3.5 w-3.5 rounded border-field-border accent-[var(--accent)]"
                            />
                          </td>
                          <td className="max-w-[160px] truncate px-3 py-2.5 font-medium text-foreground" title={n.name}>
                            {n.name}
                          </td>
                          <td className="px-3 py-2.5">
                            <TopoChain node={n} />
                          </td>
                          <td className="px-3 py-2.5 tabular-nums">
                            {n.latency == null ? (
                              <span className="text-muted">—</span>
                            ) : n.latency < 0 ? (
                              <Chip size="sm" variant="soft" color="danger">
                                超时
                              </Chip>
                            ) : (
                              <span className={`font-semibold ${latencyTone(n.latency)}`}>{n.latency}ms</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5">
                            <Chip size="sm" variant="soft" color={n.disabled ? 'default' : 'success'}>
                              {n.disabled ? '禁用' : '启用'}
                            </Chip>
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            <Button
                              size="sm"
                              variant={n.disabled ? 'secondary' : 'outline'}
                              className="h-7 px-2.5 text-xs"
                              onPress={() => void toggleNode(n)}
                            >
                              {n.disabled ? '启用' : '禁用'}
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        <div className="py-10 text-center text-xs text-muted">{nodes.length ? '没有匹配的节点' : '暂无节点'}</div>
      )}

      {selectedKeys.length ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-separator bg-surface-secondary/70 px-3 py-2">
          <span className="text-xs text-muted">已选 {selectedKeys.length} 个</span>
          <Button size="sm" variant="primary" className="h-7 px-2.5 text-xs" onPress={() => void handleBulk(true)}>
            批量启用
          </Button>
          <Button size="sm" variant="danger-soft" className="h-7 px-2.5 text-xs" onPress={() => void handleBulk(false)}>
            批量禁用
          </Button>
        </div>
      ) : null}

      <p className="mt-3 text-[11px] text-muted">
        共 {nodes.length} 个节点，{filteredNodes.length} 个匹配，{nodes.filter((n) => n.disabled).length}{' '}
        个禁用。线路一栏从左到右是客户端实际走的路径：入口机 → 中转机 → 出网。
      </p>
    </SectionCard>
  )
}
