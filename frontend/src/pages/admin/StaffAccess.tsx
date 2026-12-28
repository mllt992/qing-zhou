import { useEffect, useState } from 'react'
import { RefreshCw, Search, Shield } from 'lucide-react'
import { apiGet, apiPut } from '@/api'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { DisclosureSummary } from '@/components/shared/DisclosureSummary'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useToast } from '@/contexts/ToastContext'

const names = { '': '普通用户', auditor: '只读审计', operator: '节点运维' }
type Role = keyof typeof names
type Account = { id: number; username: string; role: Role; status: string }
type Page = { rows: Account[]; more: boolean }

export function StaffAccess() {
  const [open, setOpen] = useState(false)
  return (
    <details className="rounded-md border p-3" onToggle={e => setOpen(e.currentTarget.open)}>
      <DisclosureSummary className="font-semibold">受限管理权限</DisclosureSummary>
      {open && <StaffEditor />}
    </details>
  )
}

function StaffEditor() {
  const toast = useToast()
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [refresh, setRefresh] = useState(0)
  const [data, setData] = useState<Page | null>(null)
  const [error, setError] = useState(false)
  const [change, setChange] = useState<{ user: Account; role: Role } | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const ctrl = new AbortController()
    setData(null)
    setError(false)
    apiGet<Page>(`/api/admin/staff?page=${page}&q=${encodeURIComponent(query)}`, { signal: ctrl.signal })
      .then(result => {
        if (ctrl.signal.aborted) return
        if (page > 1 && result.rows.length === 0) setPage(x => x - 1)
        else setData(result)
      })
      .catch(() => { if (!ctrl.signal.aborted) setError(true) })
    return () => ctrl.abort()
  }, [page, query, refresh])
  async function save() {
    if (!change || busy) return
    setBusy(true)
    try {
      await apiPut('/api/admin/staff/' + change.user.id, { role: change.role, expected_role: change.user.role })
      toast.success('已更新受限权限，该用户需重新登录')
      setChange(null)
      setRefresh(x => x + 1)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '更新失败，请刷新后重试')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="mt-3 space-y-3 text-sm">
      <p>只读审计可查看脱敏操作记录、节点与监控。节点运维可查看节点与监控、启停节点、将告警标记为已读。两者均无财务、系统安全或令牌管理权限。</p>
      <form className="flex flex-wrap items-end gap-2" onSubmit={e => {
        e.preventDefault()
        setPage(1)
        setQuery(search.trim())
        setRefresh(x => x + 1)
      }}>
        <label className="grid min-w-0 gap-1.5">完整用户名或用户 ID
          <Input className="h-9" value={search} onChange={e => setSearch(e.target.value)} />
        </label>
        <Button type="submit" className="h-9"><Search size={15} />查找用户</Button>
        <Button variant="outline" className="h-9" onClick={() => {
          setSearch(''); setPage(1); setQuery(''); setRefresh(x => x + 1)
        }}><RefreshCw size={15} />已授权名单</Button>
      </form>
      {error ? <p role="alert">无法读取名单，请重试</p> : !data ? <p role="status">正在读取名单…</p>
        : data.rows.length === 0 ? <p>{query ? '未找到可授权的普通账号' : '暂无受限管理账号'}</p> :
          data.rows.map(user => <div key={user.id} className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
            <span className="min-w-0 [overflow-wrap:anywhere]">{user.username}（ID {user.id}） 当前为{names[user.role]}</span>
            <div className="flex flex-wrap gap-2">
              {(['auditor', 'operator', ''] as const).filter(role => role !== user.role && (!role || user.status === 'active')).map(role =>
                <Button key={role} size="sm" variant="outline" onClick={() => setChange({ user, role })}>
                  <Shield size={15} />{role ? '授予' + names[role] : '撤销权限'}
                </Button>)}
            </div>
          </div>)}
      {data && (page > 1 || data.more) && <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>上一页</Button>
        第 {page} 页
        <Button size="sm" variant="outline" disabled={!data.more} onClick={() => setPage(page + 1)}>下一页</Button>
      </div>}
      <ConfirmDialog open={!!change} title="确认变更受限权限？"
        description={change && `${change.user.username}（ID ${change.user.id}）将从${names[change.user.role]}改为${names[change.role]}。已有会话将失效，个人订阅和余额保持不变。` || ''}
        loading={busy} onOpenChange={v => { if (!v && !busy) setChange(null) }} onConfirm={save} />
    </div>
  )
}
