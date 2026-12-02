/**
 * [INPUT]: depends on react, @heroui/react Button/Switch, SectionCard/StatusPill, apiDelete/apiPost, fmtDateTime/timeAgo
 * [OUTPUT]: exports NodeItemCard, NodeTopologyPanel, and NodeSourcesPanel for node cards, relay chains, and external sources
 * [POS]: modular card, topology & subscription source views extracted from AdminNodesView
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { Button, Switch } from '@heroui/react'
import { ArrowRight, Edit3, Eye, EyeOff, GripVertical, Trash2 } from 'lucide-react'
import { apiDelete, apiPost } from '@/api/client'
import { SectionCard, StatusPill } from '@/components/ui/ReuiBlocks'
import { appToast } from '@/components/ui/ToastProvider'
import { fmtDateTime, timeAgo } from '@/utils/format'

export function NodeItemCard({
  r,
  chain,
  serverName,
  serverLabel,
  audienceCount,
  onDragStart,
  onDrop,
  onToggleFlag,
  onOpenAudience,
  onOpenEdit,
  onReload,
}: {
  r: any
  chain: { ib: any; segs: any[]; off: boolean }
  serverName: (id: number) => string
  serverLabel: (id: number) => string
  audienceCount: number | string
  onDragStart: () => void
  onDrop: () => void
  onToggleFlag: (r: any, key: 'enabled' | 'output_v4' | 'output_v6', v: boolean) => void
  onOpenAudience: () => void
  onOpenEdit: () => void
  onReload: () => Promise<void>
}) {
  const proto =
    r.protocol?.toUpperCase() ||
    (r.type === 'self_built' && chain.ib ? String(chain.ib.type).toUpperCase() : '—')

  return (
    <div
      draggable
      onDragStart={onDragStart}
      onDragOver={(e) => e.preventDefault()}
      onDrop={onDrop}
      className={`flex flex-col gap-2.5 rounded-2xl border border-border bg-surface-secondary/40 p-3.5 text-xs ${
        !r.enabled ? 'opacity-65' : ''
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <GripVertical className="h-3.5 w-3.5 shrink-0 cursor-grab text-muted" />
          <span className="truncate font-semibold text-foreground">{r.name || '—'}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {r.type === 'self_built' ? (
            <>
              <button
                type="button"
                onClick={() => onToggleFlag(r, 'output_v4', r.output_v4 === false)}
                className={`cursor-pointer rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                  r.output_v4 !== false && r.enabled ? 'bg-success/15 text-success' : 'bg-surface text-muted'
                }`}
              >
                v4
              </button>
              <button
                type="button"
                onClick={() => onToggleFlag(r, 'output_v6', r.output_v6 === false)}
                className={`cursor-pointer rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                  r.output_v6 !== false && r.enabled ? 'bg-success/15 text-success' : 'bg-surface text-muted'
                }`}
              >
                v6
              </button>
            </>
          ) : null}
          <Switch isSelected={Boolean(r.enabled)} onChange={(v) => onToggleFlag(r, 'enabled', v)} aria-label="启用节点" />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
        <StatusPill status={r.type === 'self_built' ? 'info' : 'warning'} label={r.type === 'self_built' ? '自建' : '外部'} />
        <span>
          协议 <strong className="text-foreground">{proto}</strong>
        </span>
        {chain.ib ? (
          <span>
            机器 <strong className="text-foreground">{serverName(chain.ib.server_id)}</strong>
          </span>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-1 rounded-xl bg-surface/65 px-2.5 py-1.5 text-[11px]">
        <span className="font-medium text-accent">
          {r.type === 'external' ? '外部线路' : chain.ib ? serverLabel(chain.ib.server_id) : '入站失效'}
        </span>
        {chain.segs.map((seg: any, idx: number) => (
          <span key={idx} className="inline-flex items-center gap-1">
            <ArrowRight className="h-3 w-3 text-muted" />
            {seg.kind === 'landing' ? (
              <span className="text-amber-600 dark:text-amber-400">{serverLabel(seg.ib.server_id)}</span>
            ) : seg.kind === 'egress' ? (
              <span className="text-purple-600 dark:text-purple-400">{seg.eg.name}</span>
            ) : (
              <span className="text-danger">{seg.kind}</span>
            )}
          </span>
        ))}
        <ArrowRight className="h-3 w-3 text-muted" />
        <span className="text-success">互联网</span>
      </div>

      <div className="mt-auto flex items-center justify-between gap-1 border-t border-separator pt-2">
        <Button size="sm" variant="outline" onPress={onOpenAudience}>
          可用 {audienceCount}
        </Button>
        <div className="flex gap-1">
          <Button size="sm" variant="outline" onPress={onOpenEdit}>
            <Edit3 className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="sm"
            variant="danger-soft"
            onPress={async () => {
              try {
                await apiDelete(`/api/admin/nodes/${r.id}`)
                appToast.success('已删除')
                await onReload()
              } catch (e: any) {
                appToast.error(e?.message || '删除失败')
              }
            }}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
    </div>
  )
}

function maskHost(h: string) {
  if (!h) return h
  const v4 = h.match(/^(\d{1,3})\.\d{1,3}\.\d{1,3}\.(\d{1,3})$/)
  if (v4) return `${v4[1]}.***.***.${v4[2]}`
  if (!/[.:]/.test(h)) return h
  if (h.length <= 6) return '***'
  return `${h.slice(0, 2)}***${h.slice(-2)}`
}

export function NodeTopologyPanel({
  nodesCount,
  groupedView,
  buildChain,
  serverName,
  showTopoIp,
  setShowTopoIp,
  ackingId,
  setAckingId,
  openNode,
  onReload,
}: {
  nodesCount: number
  groupedView: { key: string; name: string; nodes: any[] }[]
  buildChain: (n: any) => { ib: any; segs: any[]; off: boolean }
  serverName: (id: number) => string
  showTopoIp: boolean
  setShowTopoIp: (fn: (v: boolean) => boolean) => void
  ackingId: number | null
  setAckingId: (id: number | null) => void
  openNode: (n: any) => void
  onReload: () => Promise<void>
}) {
  return (
    <SectionCard
      title="全节点出网链路拓扑"
      extra={
        <Button size="sm" variant="outline" onPress={() => setShowTopoIp((v) => !v)}>
          {showTopoIp ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
          {showTopoIp ? '隐藏 IP' : '显示 IP'}
        </Button>
      }
    >
      {nodesCount === 0 ? (
        <div className="py-10 text-center text-xs text-muted">暂无节点</div>
      ) : (
        <div className="space-y-4">
          {groupedView.map((gv) => (
            <div key={gv.key} className="space-y-2 rounded-2xl border border-border bg-surface-secondary/35 p-3.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <span>{gv.name}</span>
                <StatusPill status="info" label={`${gv.nodes.length} 节点`} />
              </div>
              {gv.nodes.map((n: any) => {
                const c = buildChain(n)
                return (
                  <div
                    key={n.id}
                    className={`flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2 text-xs ${
                      c.off ? 'opacity-50' : ''
                    }`}
                  >
                    <span className="rounded-lg bg-surface-secondary px-2 py-1 text-muted">客户端</span>
                    <ArrowRight className="h-3.5 w-3.5 text-muted" />
                    <span className="rounded-lg border border-accent/25 bg-accent-soft/45 px-2.5 py-1 font-medium text-foreground">
                      {n.name}
                      {c.ib ? ` (:${c.ib.listen_port} @ ${serverName(c.ib.server_id)})` : ''}
                    </span>
                    {c.segs.map((seg: any, idx: number) => (
                      <span key={idx} className="inline-flex items-center gap-2">
                        <ArrowRight className="h-3.5 w-3.5 text-muted" />
                        {seg.kind === 'landing' ? (
                          <span className="rounded-lg border border-warning/30 bg-warning/10 px-2.5 py-1 text-foreground">
                            {seg.logical ? '固定落地' : '中转'}: {seg.ib.tag} @ {serverName(seg.ib.server_id)}
                          </span>
                        ) : seg.kind === 'egress' ? (
                          <span className="rounded-lg border border-purple-500/30 bg-purple-500/10 px-2.5 py-1 text-foreground">
                            代理出口: {seg.eg.name} ({showTopoIp ? seg.eg.host : maskHost(seg.eg.host)})
                          </span>
                        ) : (
                          <StatusPill status="offline" label={seg.kind} />
                        )}
                      </span>
                    ))}
                    <ArrowRight className="h-3.5 w-3.5 text-muted" />
                    <span className="rounded-lg bg-success/15 px-2.5 py-1 font-medium text-success">互联网</span>
                    <span className="ml-auto flex gap-1.5">
                      {c.ib?.upstream_broken ? (
                        <Button
                          size="sm"
                          variant="outline"
                          isPending={ackingId === c.ib.id}
                          onPress={async () => {
                            setAckingId(c.ib.id)
                            try {
                              await apiPost(`/api/admin/sb/inbounds/${c.ib.id}/ack-upstream`)
                              await onReload()
                            } catch (e: any) {
                              appToast.error(e?.message || '操作失败')
                            } finally {
                              setAckingId(null)
                            }
                          }}
                        >
                          已知晓
                        </Button>
                      ) : null}
                      <Button size="sm" variant="outline" onPress={() => openNode(n)}>
                        配置
                      </Button>
                    </span>
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      )}
    </SectionCard>
  )
}

export function NodeSourcesPanel({
  sources,
  onAddSource,
  onEditSource,
  onReload,
}: {
  sources: any[]
  onAddSource: () => void
  onEditSource: (s: any) => void
  onReload: () => Promise<void>
}) {
  return (
    <SectionCard
      title="外部订阅源"
      extra={
        <Button size="sm" variant="primary" onPress={onAddSource}>
          添加订阅源
        </Button>
      }
    >
      {sources.length === 0 ? (
        <div className="py-10 text-center text-xs text-muted">暂无订阅源</div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {sources.map((s) => (
            <div key={s.id} className="flex flex-col gap-2 rounded-2xl border border-border bg-surface-secondary/40 p-4 text-xs">
              <div className="flex items-center justify-between gap-2">
                <strong className="text-sm text-foreground">{s.name || '—'}</strong>
                <div className="flex gap-1.5">
                  {!s.enabled ? <StatusPill status="warning" label="已停用" /> : null}
                  <StatusPill status={s.last_error ? 'offline' : 'info'} label={`${s.last_count || 0} 节点`} />
                </div>
              </div>
              <div className="font-mono text-[11px] break-all text-muted">{s.url}</div>
              <div className="text-muted">
                上次拉取：{s.last_fetched ? `${timeAgo(s.last_fetched)} (${fmtDateTime(s.last_fetched)})` : '从未'}
              </div>
              {s.last_error ? <div className="text-danger">拉取失败：{s.last_error}</div> : null}
              <div className="mt-auto flex gap-2 border-t border-separator pt-2">
                <Button
                  size="sm"
                  variant="primary"
                  onPress={async () => {
                    try {
                      await apiPost(`/api/admin/node-sources/${s.id}/fetch`)
                      appToast.success('拉取成功')
                      await onReload()
                    } catch (e: any) {
                      appToast.error(e?.message || '拉取失败')
                    }
                  }}
                >
                  立即拉取
                </Button>
                <Button size="sm" variant="outline" onPress={() => onEditSource(s)}>
                  编辑
                </Button>
                <Button
                  size="sm"
                  variant="danger-soft"
                  onPress={async () => {
                    try {
                      await apiDelete(`/api/admin/node-sources/${s.id}`)
                      appToast.success('已删除')
                      await onReload()
                    } catch (e: any) {
                      appToast.error(e?.message || '删除失败')
                    }
                  }}
                >
                  删除
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </SectionCard>
  )
}
