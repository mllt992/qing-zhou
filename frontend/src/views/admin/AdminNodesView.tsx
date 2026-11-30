/**
 * [INPUT]: depends on react, @heroui/react Button/Spinner, AdminAudienceModal, NodeModals, NodeTopologyAndSources, ReuiBlocks, apiGet/apiList/apiPost/apiPut/apiDelete
 * [OUTPUT]: exports AdminNodesView grouped node cards, drag-to-reorder, full topology chains, and external subscription sources
 * [POS]: admin route /admin/nodes
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Button, Spinner } from '@heroui/react'
import { Layers, Plus, RefreshCw, Server, Upload, Users } from 'lucide-react'
import { apiDelete, apiGet, apiList, apiPost, apiPut } from '@/api/client'
import { AdminAudienceModal, type AudienceScope } from '@/components/admin/AdminAudienceModal'
import { BentoMetricCard, SectionCard, StatusPill } from '@/components/ui/ReuiBlocks'
import { appToast } from '@/components/ui/ToastProvider'
import {
  NodeEditModal,
  NodeGroupModal,
  NodeImportModal,
  NodeSourceModal,
  ReuseEntryModal,
  type ReuseEntry,
} from './nodes/NodeModals'
import { NodeItemCard, NodeSourcesPanel, NodeTopologyPanel } from './nodes/NodeTopologyAndSources'

const ROUTE_LANDING_TYPES = new Set([
  'vless',
  'vmess',
  'trojan',
  'shadowsocks',
  'hysteria',
  'hysteria2',
  'tuic',
  'anytls',
])

export function AdminNodesView() {
  const [tab, setTab] = useState<'nodes' | 'topology' | 'sources'>('nodes')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [showTopoIp, setShowTopoIp] = useState(false)
  const [ackingId, setAckingId] = useState<number | null>(null)
  const [draggingId, setDraggingId] = useState<number | null>(null)

  const [nodes, setNodes] = useState<any[]>([])
  const [groups, setGroups] = useState<any[]>([])
  const [sources, setSources] = useState<any[]>([])
  const [inbounds, setInbounds] = useState<any[]>([])
  const [servers, setServers] = useState<any[]>([])
  const [egresses, setEgresses] = useState<any[]>([])
  const [egressesLoaded, setEgressesLoaded] = useState(true)
  const [audienceCounts, setAudienceCounts] = useState<any>(null)

  const [audienceState, setAudienceState] = useState<{
    open: boolean
    scope: AudienceScope
    id: number | null
    title: string
  }>({ open: false, scope: 'node', id: null, title: '' })

  const [showReuse, setShowReuse] = useState(false)
  const [reuseTargetGroup, setReuseTargetGroup] = useState<any | null>(null)

  const [showNode, setShowNode] = useState(false)
  const [editingNode, setEditingNode] = useState<any | null>(null)
  const [nodeForm, setNodeForm] = useState({
    name: '',
    remark: '',
    type: 'self_built',
    inbound_tag: '',
    route_upstream_inbound_id: 0,
    route_upstream_broken: false,
    share_link: '',
    group_ids: [] as number[],
    enabled: true,
    output_v4: true,
    output_v6: true,
  })

  const [showImport, setShowImport] = useState(false)
  const [importLinks, setImportLinks] = useState('')
  const [importGroupIds, setImportGroupIds] = useState<number[]>([])

  const [showGroup, setShowGroup] = useState(false)
  const [editingGroup, setEditingGroup] = useState<any | null>(null)
  const [groupForm, setGroupForm] = useState({ name: '', description: '', is_ai: false, sort_order: 0 })

  const [showSource, setShowSource] = useState(false)
  const [editingSource, setEditingSource] = useState<any | null>(null)
  const [sourceForm, setSourceForm] = useState({ name: '', url: '', group_ids: [] as number[], enabled: true })

  const load = useCallback(async () => {
    setLoading(true)
    void apiGet('/api/admin/stats/audience/counts')
      .then((d) => setAudienceCounts(d))
      .catch(() => {})
    let degraded = ''
    try {
      const [n, g, s, i, sv, eg] = await Promise.all([
        apiList('/api/admin/nodes'),
        apiList('/api/admin/node-groups'),
        apiList('/api/admin/node-sources'),
        apiList('/api/admin/inbounds'),
        apiList('/api/admin/servers').catch(() => {
          degraded = '服务器列表'
          return []
        }),
        apiList('/api/admin/sb/egresses').catch(() => {
          degraded = degraded ? `${degraded}、代理出口` : '代理出口'
          return []
        }),
      ])
      setNodes(n)
      setGroups(g)
      setSources(s)
      setInbounds(i)
      setServers(sv)
      setEgresses(eg)
      setEgressesLoaded(!degraded.includes('代理出口'))
      if (degraded) appToast.warning(`${degraded}加载失败，链路拓扑可能不完整`)
    } catch {} finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const groupMap = useMemo(() => new Map(groups.map((g) => [g.id, g.name])), [groups])
  const inboundMap = useMemo(() => new Map(inbounds.map((i) => [i.tag, i])), [inbounds])
  const inboundById = useMemo(() => new Map(inbounds.map((i) => [i.id, i])), [inbounds])
  const egressById = useMemo(() => new Map(egresses.map((e) => [e.id, e])), [egresses])

  const serverName = useCallback(
    (id: number) => {
      if (!id) return '本机'
      return servers.find((s) => s.id === id)?.name || `#${id}`
    },
    [servers],
  )
  const serverLabel = useCallback(
    (id: number) => {
      if (!id) return '本机'
      const s = servers.find((x) => x.id === id)
      return s ? s.location || s.name : `#${id}`
    },
    [servers],
  )

  const chainReaches = useCallback(
    (startId: number, targetId: number) => {
      const seen = new Set<number>()
      let cur = inboundById.get(startId)
      while (cur && !seen.has(cur.id)) {
        if (cur.id === targetId) return true
        seen.add(cur.id)
        cur = cur.upstream_inbound_id ? inboundById.get(cur.upstream_inbound_id) : undefined
      }
      return false
    },
    [inboundById],
  )

  const chainEnabled = useCallback(
    (startId: number) => {
      const seen = new Set<number>()
      let cur = inboundById.get(startId)
      while (cur && !seen.has(cur.id)) {
        if (!cur.enabled) return false
        seen.add(cur.id)
        if (!cur.upstream_inbound_id) return true
        cur = inboundById.get(cur.upstream_inbound_id)
      }
      return false
    },
    [inboundById],
  )

  const landingGroups = useMemo(() => {
    const entry = inboundMap.get(nodeForm.inbound_tag)
    if (entry?.type === 'mixed') return []
    const eligible = inbounds.filter(
      (i) =>
        i.enabled &&
        chainEnabled(i.id) &&
        i.id !== entry?.id &&
        ROUTE_LANDING_TYPES.has(i.type) &&
        !(entry && chainReaches(i.id, entry.id)),
    )
    const byServer = new Map<number, any[]>()
    for (const ib of eligible) {
      const sid = ib.server_id || 0
      const list = byServer.get(sid) || []
      list.push(ib)
      byServer.set(sid, list)
    }
    return [...byServer.entries()].map(([sid, items]) => ({ serverName: serverName(sid), items }))
  }, [inbounds, inboundMap, nodeForm.inbound_tag, chainEnabled, chainReaches, serverName])

  const groupedView = useMemo(() => {
    const out: any[] = []
    const sorted = [...groups].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0) || a.id - b.id)
    for (const g of sorted) {
      out.push({
        key: `g${g.id}`,
        name: g.name,
        description: g.description || '',
        group: g,
        isUngrouped: false,
        nodes: nodes.filter((n) => (n.group_ids || []).includes(g.id)),
      })
    }
    const ungrouped = nodes.filter((n) => !n.group_ids || n.group_ids.length === 0)
    if (ungrouped.length) {
      out.push({ key: 'ungrouped', name: '未分组', description: '', group: null, isUngrouped: true, nodes: ungrouped })
    }
    return out
  }, [groups, nodes])

  const reuseCatalog = useMemo<ReuseEntry[]>(() => {
    const byTag = new Map<string, any>()
    for (const n of nodes) {
      if (n.type !== 'self_built' || !n.inbound_tag) continue
      const ib = inboundMap.get(n.inbound_tag)
      if (!ib || !ib.enabled || !ROUTE_LANDING_TYPES.has(ib.type)) continue
      const sv = ib.server_id ? servers.find((s) => s.id === ib.server_id) : null
      if (ib.server_id && (!sv || !sv.enabled)) continue
      let entry = byTag.get(n.inbound_tag)
      if (!entry) {
        entry = {
          tag: n.inbound_tag,
          protocol: String(ib.type || '').toUpperCase(),
          port: ib.listen_port,
          serverLabel: serverLabel(ib.server_id),
          serverName: serverName(ib.server_id),
          groupIDs: new Set<number>(),
          sourceGroups: new Set<string>(),
          hasUngrouped: false,
          count: 0,
        }
        byTag.set(n.inbound_tag, entry)
      }
      entry.count++
      const gids = n.group_ids || []
      if (!gids.length) entry.hasUngrouped = true
      gids.forEach((gid: number) => {
        entry.groupIDs.add(gid)
        entry.sourceGroups.add(groupMap.get(gid) || `#${gid}`)
      })
    }
    return [...byTag.values()].map((e) => ({
      ...e,
      groupIDs: [...e.groupIDs],
      sourceGroups: [...e.sourceGroups],
    }))
  }, [nodes, inboundMap, servers, serverLabel, serverName, groupMap])

  const buildChain = useCallback(
    (n: any) => {
      if (n.type === 'external') return { kind: 'external' as const, segs: [], off: !n.enabled, ib: null }
      const ib = n.inbound_tag ? inboundMap.get(n.inbound_tag) || null : null
      if (!ib) return { kind: 'broken' as const, segs: [], off: true, ib: null }
      const segs: any[] = []
      if (n.route_upstream_broken) return { kind: 'ok' as const, segs: [{ kind: 'route-broken' }], off: true, ib }
      const seen = new Set<number>([ib.id])
      let cur = ib
      if (n.route_upstream_inbound_id) {
        const sel = inboundById.get(n.route_upstream_inbound_id)
        if (!sel) return { kind: 'ok' as const, segs: [{ kind: 'broken-landing' }], off: true, ib }
        seen.add(sel.id)
        segs.push({ kind: 'landing', ib: sel, off: !sel.enabled, logical: true })
        if (!sel.enabled) {
          segs.push({ kind: 'route-disabled' })
          return { kind: 'ok' as const, segs, off: true, ib }
        }
        cur = sel
      }
      while (cur.upstream_inbound_id) {
        const next = inboundById.get(cur.upstream_inbound_id)
        if (next && seen.has(next.id)) {
          segs.push({ kind: 'loop' })
          break
        }
        if (!next) {
          segs.push({ kind: 'broken-landing' })
          break
        }
        seen.add(next.id)
        segs.push({ kind: 'landing', ib: next, off: !next.enabled })
        cur = next
      }
      if (!n.route_upstream_inbound_id && cur.upstream_broken) segs.push({ kind: 'downgraded' })
      if (cur.egress_id) {
        const eg = egressById.get(cur.egress_id)
        if (eg) segs.push({ kind: 'egress', eg })
        else if (egressesLoaded) segs.push({ kind: 'broken-egress' })
      }
      return { kind: 'ok' as const, segs, off: !n.enabled || !ib.enabled, ib }
    },
    [inboundMap, inboundById, egressById, egressesLoaded],
  )

  function openNode(n?: any, presetGroupId?: number) {
    setEditingNode(n || null)
    if (n) {
      setNodeForm({
        name: n.name || '',
        remark: n.remark || '',
        type: n.type || 'self_built',
        inbound_tag: n.inbound_tag || '',
        route_upstream_inbound_id: n.route_upstream_inbound_id || 0,
        route_upstream_broken: Boolean(n.route_upstream_broken),
        share_link: n.share_link || '',
        group_ids: n.group_ids || [],
        enabled: n.enabled !== false,
        output_v4: n.output_v4 !== false,
        output_v6: n.output_v6 !== false,
      })
    } else {
      setNodeForm({
        name: '',
        remark: '',
        type: 'self_built',
        inbound_tag: '',
        route_upstream_inbound_id: 0,
        route_upstream_broken: false,
        share_link: '',
        group_ids: presetGroupId ? [presetGroupId] : [],
        enabled: true,
        output_v4: true,
        output_v6: true,
      })
    }
    setShowNode(true)
  }

  async function saveNode() {
    const cleanName = nodeForm.name.trim()
    const canFillFromLink = !editingNode && nodeForm.type === 'external' && Boolean(nodeForm.share_link.trim())
    if (!cleanName && !canFillFromLink) {
      appToast.warning('请填写节点名称')
      return
    }
    setSaving(true)
    try {
      const payload = { ...nodeForm, name: cleanName }
      if (editingNode) await apiPut(`/api/admin/nodes/${editingNode.id}`, payload)
      else await apiPost('/api/admin/nodes', payload)
      appToast.success('保存成功')
      setShowNode(false)
      await load()
    } catch (e: any) {
      appToast.error(e?.message || '保存失败')
    } finally {
      setSaving(false)
    }
  }

  async function toggleNodeFlag(n: any, key: 'enabled' | 'output_v4' | 'output_v6', nextVal: boolean) {
    setNodes((prev) => prev.map((x) => (x.id === n.id ? { ...x, [key]: nextVal } : x)))
    try {
      await apiPut(`/api/admin/nodes/${n.id}`, { [key]: nextVal })
      appToast.success('已更新')
    } catch (e: any) {
      setNodes((prev) => prev.map((x) => (x.id === n.id ? { ...x, [key]: !nextVal } : x)))
      appToast.error(e?.message || '更新失败')
    }
  }

  async function handleDrop(targetId: number) {
    if (draggingId === null || draggingId === targetId) return
    const next = [...nodes]
    const fromIdx = next.findIndex((n) => n.id === draggingId)
    const toIdx = next.findIndex((n) => n.id === targetId)
    if (fromIdx < 0 || toIdx < 0) return
    const [moved] = next.splice(fromIdx, 1)
    next.splice(toIdx, 0, moved)
    setNodes(next)
    setDraggingId(null)
    try {
      await apiPost('/api/admin/nodes/reorder', { ids: next.map((x) => x.id) })
    } catch (e: any) {
      appToast.error(e?.message || '排序失败')
      await load()
    }
  }

  const nodeFormHasV6 = useMemo(() => {
    const ib = inboundMap.get(nodeForm.inbound_tag)
    if (!ib?.server_id) return false
    const sv = servers.find((s) => s.id === ib.server_id)
    return Boolean(sv && String(sv.host_v6 || '').trim())
  }, [inboundMap, nodeForm.inbound_tag, servers])

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-foreground">节点管理</h2>
          <p className="mt-0.5 text-xs text-muted">节点分组、物理入口复用、出网链路拓扑与外部订阅源管理。</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" isPending={loading} onPress={() => void load()}>
            <RefreshCw className="h-3.5 w-3.5" />
            刷新
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onPress={() => {
              setEditingGroup(null)
              setGroupForm({ name: '', description: '', is_ai: false, sort_order: 0 })
              setShowGroup(true)
            }}
          >
            添加分组
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onPress={() => {
              setImportLinks('')
              setImportGroupIds([])
              setShowImport(true)
            }}
          >
            <Upload className="h-3.5 w-3.5" />
            批量导入
          </Button>
          <Button size="sm" variant="primary" onPress={() => openNode()}>
            <Plus className="h-3.5 w-3.5" />
            添加节点
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <BentoMetricCard
          label="全部节点"
          value={String(nodes.length)}
          sub={`启用 ${nodes.filter((n) => n.enabled).length} 条`}
          icon={<Server className="h-3.5 w-3.5" />}
          onClick={() => setTab('nodes')}
        />
        <BentoMetricCard
          label="节点分组"
          value={String(groups.length)}
          sub={`AI 路由 ${groups.filter((g) => g.is_ai).length} 组`}
          icon={<Layers className="h-3.5 w-3.5" />}
          onClick={() => setTab('nodes')}
        />
        <BentoMetricCard
          label="订阅源"
          value={String(sources.length)}
          sub={`启用 ${sources.filter((s) => s.enabled).length} 个`}
          onClick={() => setTab('sources')}
        />
        <BentoMetricCard
          label="关联入站 / 出口"
          value={`${inbounds.length} / ${egresses.length}`}
          badge="链路拓扑"
          badgeTone="accent"
          onClick={() => setTab('topology')}
        />
      </div>

      <div className="flex items-center gap-1 rounded-full bg-surface-secondary p-1 text-xs w-fit">
        {(
          [
            ['nodes', '节点与分组'],
            ['topology', '链路拓扑'],
            ['sources', '订阅源'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`cursor-pointer rounded-full px-3.5 py-1.5 font-medium transition-colors ${
              tab === k ? 'bg-segment text-segment-foreground shadow-xs' : 'text-muted hover:text-foreground'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {loading && !nodes.length ? (
        <div className="flex justify-center py-12">
          <Spinner />
        </div>
      ) : tab === 'nodes' ? (
        groupedView.length === 0 ? (
          <div className="rounded-2xl border border-border bg-surface py-12 text-center text-xs text-muted">
            暂无分组或节点
          </div>
        ) : (
          <div className="space-y-4">
            {groupedView.map((gv) => (
              <SectionCard
                key={gv.key}
                title={gv.name}
                subtitle={gv.description || `${gv.nodes.length} 节点`}
                extra={
                  <div className="flex flex-wrap items-center gap-1.5">
                    {gv.group?.is_ai ? <StatusPill status="online" label="AI 路由" /> : null}
                    {gv.group ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onPress={() =>
                          setAudienceState({
                            open: true,
                            scope: 'group',
                            id: gv.group.id,
                            title: `${gv.name} · 可用用户`,
                          })
                        }
                      >
                        <Users className="h-3.5 w-3.5" />
                        可用用户 {audienceCounts?.groups?.[gv.group.id] ?? '—'}
                      </Button>
                    ) : null}
                    <Button size="sm" variant="primary" onPress={() => openNode(undefined, gv.group?.id)}>
                      + 添加节点
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      isDisabled={!reuseCatalog.length}
                      onPress={() => {
                        setReuseTargetGroup(gv.group || null)
                        setShowReuse(true)
                      }}
                    >
                      复用入口
                    </Button>
                    {gv.group ? (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          onPress={() => {
                            setEditingGroup(gv.group)
                            setGroupForm({
                              name: gv.group.name,
                              description: gv.group.description || '',
                              is_ai: Boolean(gv.group.is_ai),
                              sort_order: gv.group.sort_order || 0,
                            })
                            setShowGroup(true)
                          }}
                        >
                          编辑
                        </Button>
                        <Button
                          size="sm"
                          variant="danger-soft"
                          onPress={async () => {
                            try {
                              await apiDelete(`/api/admin/node-groups/${gv.group.id}`)
                              appToast.success('分组已删除')
                              await load()
                            } catch (e: any) {
                              appToast.error(e?.message || '删除失败')
                            }
                          }}
                        >
                          删除
                        </Button>
                      </>
                    ) : null}
                  </div>
                }
              >
                {gv.nodes.length === 0 ? (
                  <div className="py-6 text-center text-xs text-muted">该分组暂无节点</div>
                ) : (
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                    {gv.nodes.map((r: any) => (
                      <NodeItemCard
                        key={r.id}
                        r={r}
                        chain={buildChain(r)}
                        serverName={serverName}
                        serverLabel={serverLabel}
                        audienceCount={audienceCounts?.nodes?.[r.id] ?? '—'}
                        onDragStart={() => setDraggingId(r.id)}
                        onDrop={() => void handleDrop(r.id)}
                        onToggleFlag={(item, key, v) => void toggleNodeFlag(item, key, v)}
                        onOpenAudience={() =>
                          setAudienceState({
                            open: true,
                            scope: 'node',
                            id: r.id,
                            title: `${r.name} · 可用用户`,
                          })
                        }
                        onOpenEdit={() => openNode(r)}
                        onReload={load}
                      />
                    ))}
                  </div>
                )}
              </SectionCard>
            ))}
          </div>
        )
      ) : tab === 'topology' ? (
        <NodeTopologyPanel
          nodesCount={nodes.length}
          groupedView={groupedView}
          buildChain={buildChain}
          serverName={serverName}
          showTopoIp={showTopoIp}
          setShowTopoIp={setShowTopoIp}
          ackingId={ackingId}
          setAckingId={setAckingId}
          openNode={openNode}
          onReload={load}
        />
      ) : (
        <NodeSourcesPanel
          sources={sources}
          onAddSource={() => {
            setEditingSource(null)
            setSourceForm({ name: '', url: '', group_ids: [], enabled: true })
            setShowSource(true)
          }}
          onEditSource={(s) => {
            setEditingSource(s)
            setSourceForm({
              name: s.name || '',
              url: s.url || '',
              group_ids: s.group_ids || [],
              enabled: s.enabled !== false,
            })
            setShowSource(true)
          }}
          onReload={load}
        />
      )}

      <ReuseEntryModal
        open={showReuse}
        onOpenChange={setShowReuse}
        targetName={reuseTargetGroup?.name || '未分组'}
        targetGroupId={reuseTargetGroup?.id || null}
        catalog={reuseCatalog}
        onPick={(entry) => {
          setEditingNode(null)
          setNodeForm({
            name: `${entry.serverLabel} · 新线路`,
            remark: '',
            type: 'self_built',
            inbound_tag: entry.tag,
            route_upstream_inbound_id: 0,
            route_upstream_broken: false,
            share_link: '',
            group_ids: reuseTargetGroup ? [reuseTargetGroup.id] : [],
            enabled: true,
            output_v4: true,
            output_v6: true,
          })
          setShowReuse(false)
          setShowNode(true)
        }}
      />

      <NodeEditModal
        open={showNode}
        onOpenChange={setShowNode}
        editing={Boolean(editingNode)}
        form={nodeForm}
        setForm={setNodeForm}
        inbounds={inbounds}
        groups={groups}
        landingGroups={landingGroups}
        nodeHasV6={nodeFormHasV6}
        saving={saving}
        onSave={() => void saveNode()}
      />

      <NodeImportModal
        open={showImport}
        onOpenChange={setShowImport}
        links={importLinks}
        setLinks={setImportLinks}
        groupIds={importGroupIds}
        setGroupIds={setImportGroupIds}
        groups={groups}
        saving={saving}
        onImport={async () => {
          setSaving(true)
          try {
            await apiPost('/api/admin/nodes/import', { links: importLinks, group_ids: importGroupIds })
            appToast.success('导入成功')
            setShowImport(false)
            await load()
          } catch (e: any) {
            appToast.error(e?.message || '导入失败')
          } finally {
            setSaving(false)
          }
        }}
      />

      <NodeGroupModal
        open={showGroup}
        onOpenChange={setShowGroup}
        editing={Boolean(editingGroup)}
        form={groupForm}
        setForm={setGroupForm}
        saving={saving}
        onSave={async () => {
          setSaving(true)
          try {
            if (editingGroup) await apiPut(`/api/admin/node-groups/${editingGroup.id}`, groupForm)
            else await apiPost('/api/admin/node-groups', groupForm)
            appToast.success('保存成功')
            setShowGroup(false)
            await load()
          } catch (e: any) {
            appToast.error(e?.message || '保存失败')
          } finally {
            setSaving(false)
          }
        }}
      />

      <NodeSourceModal
        open={showSource}
        onOpenChange={setShowSource}
        editing={Boolean(editingSource)}
        form={sourceForm}
        setForm={setSourceForm}
        groups={groups}
        saving={saving}
        onSave={async () => {
          setSaving(true)
          try {
            if (editingSource) await apiPut(`/api/admin/node-sources/${editingSource.id}`, sourceForm)
            else await apiPost('/api/admin/node-sources', sourceForm)
            appToast.success('保存成功')
            setShowSource(false)
            await load()
          } catch (e: any) {
            appToast.error(e?.message || '保存失败')
          } finally {
            setSaving(false)
          }
        }}
      />

      <AdminAudienceModal
        open={audienceState.open}
        onOpenChange={(v) => setAudienceState((s) => ({ ...s, open: v }))}
        scope={audienceState.scope}
        targetId={audienceState.id}
        title={audienceState.title}
      />
    </div>
  )
}
