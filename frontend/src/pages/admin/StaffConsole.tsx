import { useEffect, useState } from 'react'
import { Check, Power, RefreshCw } from 'lucide-react'
import { Navigate } from 'react-router-dom'
import { apiGet, apiPost, apiPut } from '@/api'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/contexts/AuthContext'
import { useToast } from '@/contexts/ToastContext'
import { fmtDateTime } from '@/utils/format'

type NodeRow = { id: number; name: string; enabled: boolean; protocol: string }
type Alert = { id: number; server_id: number; type: string; ts: number; read: boolean; resolved: boolean }
type Audit = { id: number; tool_name: string; actor_id?: number; actor_role?: string; target_id?: number; status: string; http_status?: number; created_at: number }
type Stats = { total_servers: number; online: number; offline: number; alerts_unread: number }
type Change = { title: string; message: string; submit: () => Promise<unknown> }

export function StaffConsole() {
  const { user } = useAuth()
  const role = user?.staff_role
  if (role !== 'operator' && role !== 'auditor') return <Navigate to="/dashboard" replace />
  return <Console key={String(user?.id) + role} operator={role === 'operator'} />
}

function Console({ operator }: { operator: boolean }) {
  const toast = useToast()
  const [refresh, setRefresh] = useState(0)
  const [page, setPage] = useState(0)
  const [data, setData] = useState<{ stats: Stats; nodes: NodeRow[]; alerts: Alert[]; audit: { total: number; rows: Audit[] } } | null>(null)
  const [loading, setLoading] = useState(true)
  const [change, setChange] = useState<Change | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const ctrl = new AbortController()
    const options = { signal: ctrl.signal }
    setLoading(true)
    Promise.all([
      apiGet<Stats>('/api/admin/monitor/dashboard', options),
      apiGet<NodeRow[]>('/api/admin/nodes', options),
      apiGet<Alert[]>('/api/admin/monitor/alerts', options),
      operator ? Promise.resolve({ total: 0, rows: [] }) : apiGet<{ total: number; rows: Audit[] }>(`/api/admin/mcp/audit-logs?limit=20&offset=${page * 20}`, options),
    ]).then(([stats, nodes, alerts, audit]) => {
      if (ctrl.signal.aborted) return
      if (page && audit.total <= page * 20) setPage(Math.max(0, Math.ceil(audit.total / 20) - 1))
      else setData({ stats, nodes, alerts, audit })
    }).catch(() => { if (!ctrl.signal.aborted) setData(null) })
      .finally(() => { if (!ctrl.signal.aborted) setLoading(false) })
    return () => ctrl.abort()
  }, [operator, refresh, page])

  async function save() {
    if (!change || busy) return
    setBusy(true)
    try {
      await change.submit()
      setChange(null)
      setRefresh(v => v + 1)
      toast.success('已保存变更')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '操作失败，请重试')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="min-w-0 space-y-4 text-sm [overflow-wrap:anywhere]">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">{operator ? '节点运维' : '只读审计'}</h1>
        <Button variant="outline" disabled={loading || busy} onClick={() => setRefresh(x => x + 1)}><RefreshCw size={15} />刷新</Button>
      </header>
      {loading ? <p role="status">正在读取工作台…</p> : !data ? <p role="alert">无法读取工作台，请确认权限后刷新。</p> : <>
        <section className="space-y-2 rounded-lg border bg-card p-4">
          <h2 className="font-semibold">监控与告警</h2>
          <p>共 {data.stats.total_servers} 台服务器，在线 {data.stats.online} 台，离线 {data.stats.offline} 台，未读告警 {data.stats.alerts_unread} 条。</p>
          {data.alerts.map(alert => <div key={alert.id} className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
            <span>服务器 {alert.server_id} · {alert.type} · {fmtDateTime(alert.ts)} · {alert.resolved ? '已恢复' : '未恢复'} · {alert.read ? '已读' : '未读'}</span>
            {operator && !alert.read && <Button size="sm" variant="outline" onClick={() => setChange({
              title: '确认标记为已读？', message: `服务器 ${alert.server_id} 的 ${alert.type} 告警将在管理端标记为已读。`,
              submit: () => apiPost(`/api/admin/monitor/alerts/${alert.id}/read`),
            })}><Check size={15} />标记已读</Button>}
          </div>)}
        </section>
        {!operator && <section className="space-y-2 rounded-lg border bg-card p-4">
          <h2 className="font-semibold">管理与 MCP 操作记录</h2>
          {data.audit.rows.length === 0 && <p>暂无记录</p>}
          {data.audit.rows.map(row => <div className="space-y-1 border-t pt-2" key={row.id}>
            <code>{row.tool_name}</code>
            <p>{fmtDateTime(row.created_at)} · {row.actor_id ? `${row.actor_role} ID ${row.actor_id}` : '历史记录'}{row.target_id ? ' · 对象 ID ' + row.target_id : ''} · {row.status} {row.http_status}</p>
          </div>)}
          {data.audit.total > 20 && <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>上一页</Button>
            第 {page + 1} 页，共 {data.audit.total} 条
            <Button size="sm" variant="outline" disabled={(page + 1) * 20 >= data.audit.total} onClick={() => setPage(page + 1)}>下一页</Button>
          </div>}
        </section>}
        <section className="space-y-2 rounded-lg border bg-card p-4">
          <h2 className="font-semibold">节点状态</h2>
          {data.nodes.length === 0 && <p>暂无节点</p>}
          {data.nodes.map(node => <div key={node.id} className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
            <span className="min-w-0">{node.name}（ID {node.id}） {node.protocol} · {node.enabled ? '已启用' : '已停用'}</span>
            {operator && <Button size="sm" variant="outline" onClick={() => setChange({
              title: node.enabled ? '确认停用节点？' : '确认启用节点？',
              message: `${node.name}（ID ${node.id}）的状态会影响所有关联订阅。保存后系统会安排配置同步。`,
              submit: () => apiPut(`/api/admin/nodes/${node.id}/enabled`, { enabled: !node.enabled }),
            })}><Power size={15} />{node.enabled ? '停用节点' : '启用节点'}</Button>}
          </div>)}
        </section>
      </>}
      <ConfirmDialog open={!!change} title={change?.title || ''} description={change?.message} loading={busy}
        onOpenChange={v => { if (!v && !busy) setChange(null) }} onConfirm={save} />
    </div>
  )
}
